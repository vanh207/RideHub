"""Bộ chuyển đổi HTTP: cổng ``EkycVendorClient`` cho nhà cung cấp eKYC.

Mọi chi tiết mạng, thử lại, ngắt mạch và ánh xạ nằm ở đây. Nghiệp vụ KYC chỉ thấy
các DTO trung lập của ``contract.py``. Bí mật (khóa API) không bao giờ xuất hiện
trong log, exception, status hay ``repr``.
"""
import logging
import random
import secrets
import time
from collections.abc import Callable, Mapping, Sequence
from email.utils import parsedate_to_datetime
from typing import Optional

from app.core.config import Settings, settings
from app.services.ekyc.adapters import build_adapter
from app.services.ekyc.adapters.base import AdapterRequest, EkycVendorAdapter
from app.services.ekyc.circuit import CircuitBreaker, CircuitOpen
from app.services.ekyc.contract import (
    VENDOR_ERROR_HEADER,
    EkycVendorClient,
    FaceMatchResult,
    IdCardExtraction,
    LivenessResult,
    VendorHealth,
)
from app.services.ekyc.errors import (
    VendorAuthError,
    VendorBadRequest,
    VendorError,
    VendorQuotaExceeded,
    VendorRateLimited,
    VendorTimeout,
    VendorUnexpectedResponse,
    VendorUnavailable,
)
from app.services.ekyc.metrics import VendorMetrics
from app.services.ekyc.redaction import log_vendor_event
from app.services.ekyc.transport import (
    RawResponse,
    ResponseTooLarge,
    StdlibVendorTransport,
    TransportTimeout,
    VendorTransport,
)

logger = logging.getLogger("ridehub.ekyc.vendor")


def _parse_retry_after(value: Optional[str]) -> Optional[float]:
    """Chấp nhận giây hoặc HTTP-date; trả None nếu không hiểu (không đoán)."""
    if not value:
        return None
    text = value.strip()
    if text.isdigit():
        return float(text)
    try:
        from datetime import datetime, timezone

        parsed = parsedate_to_datetime(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0.0, (parsed - datetime.now(timezone.utc)).total_seconds())
    except (TypeError, ValueError, OverflowError):
        return None


class HttpEkycVendorProvider(EkycVendorClient):
    """Adapter HTTP theo hợp đồng trung lập của RideHub."""

    name = "vendor_http"

    def __init__(
        self,
        settings_obj: Optional[Settings] = None,
        adapter: Optional[EkycVendorAdapter] = None,
        transport: Optional[VendorTransport] = None,
        clock: Optional[Callable[[], float]] = None,
        sleep: Optional[Callable[[float], None]] = None,
        jitter: Optional[Callable[[], float]] = None,
    ) -> None:
        config = settings_obj or settings
        if not config.KYC_VENDOR_BASE_URL.strip() or not config.KYC_VENDOR_API_KEY.strip():
            raise ValueError("Thiếu URL hoặc khóa API của nhà cung cấp eKYC.")
        self._base_url = config.KYC_VENDOR_BASE_URL.rstrip("/")
        self._api_key = config.KYC_VENDOR_API_KEY
        self._adapter = adapter or build_adapter(config.KYC_VENDOR_ADAPTER)
        self._transport = transport or StdlibVendorTransport()
        self._clock = clock or time.monotonic
        self._sleep = sleep or time.sleep
        randomizer = random.Random()
        self._jitter = jitter or (lambda: randomizer.uniform(0, config.KYC_VENDOR_JITTER_SECONDS))
        self._connect_timeout = config.KYC_VENDOR_CONNECT_TIMEOUT
        self._read_timeout = config.KYC_VENDOR_READ_TIMEOUT
        self._total_timeout = config.KYC_VENDOR_TOTAL_TIMEOUT_SECONDS
        self._max_retries = max(0, config.KYC_VENDOR_MAX_RETRIES)
        self._max_response_bytes = config.KYC_VENDOR_MAX_RESPONSE_BYTES
        self._backoff_base = config.KYC_VENDOR_BACKOFF_BASE_SECONDS
        self._backoff_max = config.KYC_VENDOR_BACKOFF_MAX_SECONDS
        self._breaker = CircuitBreaker(
            failure_threshold=config.KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD,
            cooldown_seconds=config.KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS,
            clock=self._clock,
        )
        self._metrics = VendorMetrics(clock=lambda: time.time())

    def __repr__(self) -> str:
        # Không bao giờ in khóa API, dù là khi debug hay trong traceback.
        return (
            f"<HttpEkycVendorProvider adapter={self._adapter.name} "
            f"base={self._base_url!r}>"
        )

    def status(self) -> dict[str, object]:
        """Trạng thái an toàn để admin xem; không có khóa hay dữ liệu cá nhân."""
        return {
            "provider": self.name,
            "adapter": self._adapter.name,
            "base_url": self._base_url,
            "simulated": bool(getattr(self._adapter, "simulated", False)),
            "circuit": self._breaker.snapshot(),
            "metrics": self._metrics.snapshot(),
        }

    def extract_id_card(self, front: bytes, back: bytes) -> IdCardExtraction:
        return self._execute(
            "extract_id_card",
            lambda: self._adapter.extract_request(front, back),
            self._adapter.parse_extraction,
        )

    def compare_faces(self, id_face: bytes, selfie: bytes) -> FaceMatchResult:
        return self._execute(
            "compare_faces",
            lambda: self._adapter.compare_request(id_face, selfie),
            self._adapter.parse_match,
        )

    def check_liveness(
        self, frames: Sequence[bytes], steps: Sequence[str]
    ) -> LivenessResult:
        return self._execute(
            "check_liveness",
            lambda: self._adapter.liveness_request(frames, steps),
            self._adapter.parse_liveness,
        )

    def health(self) -> VendorHealth:
        return self._execute(
            "health", self._adapter.health_request, self._adapter.parse_health
        )

    @staticmethod
    def _is_transient(error: VendorError) -> bool:
        return isinstance(
            error, (VendorTimeout, VendorRateLimited)
        ) or (isinstance(error, VendorUnavailable) and not isinstance(error, CircuitOpen))

    def _delay(self, attempt: int, error: VendorError) -> float:
        backoff = min(self._backoff_base * (2**attempt), self._backoff_max)
        if isinstance(error, VendorRateLimited) and error.retry_after_seconds is not None:
            backoff = max(backoff, error.retry_after_seconds)
        return backoff + max(0.0, self._jitter())

    def _normalize(self, exc: Exception, trace_id: str) -> VendorError:
        if isinstance(exc, VendorError):
            return exc
        if isinstance(exc, TransportTimeout):
            return VendorTimeout(trace_id=trace_id)
        if isinstance(exc, ResponseTooLarge):
            return VendorUnexpectedResponse(trace_id=trace_id)
        # ConnectionError/ValueError từ transport đã được viết lại thành thông điệp cố định.
        return VendorUnavailable(trace_id=trace_id)

    def _raise_for_status(self, raw: RawResponse, trace_id: str) -> None:
        status = raw.status
        if 200 <= status < 300:
            return
        if raw.header(VENDOR_ERROR_HEADER) == "quota_exceeded":
            raise VendorQuotaExceeded(trace_id=trace_id, http_status=status)
        if status == 408:
            raise VendorTimeout(trace_id=trace_id, http_status=status)
        if status == 429:
            raise VendorRateLimited(
                trace_id=trace_id,
                http_status=status,
                retry_after_seconds=_parse_retry_after(raw.header("retry-after")),
            )
        if status in {401, 403}:
            raise VendorAuthError(trace_id=trace_id, http_status=status)
        if 400 <= status < 500:
            raise VendorBadRequest(trace_id=trace_id, http_status=status)
        if 500 <= status < 600:
            raise VendorUnavailable(trace_id=trace_id, http_status=status)
        if 300 <= status < 400:
            raise VendorUnavailable(trace_id=trace_id, http_status=status)
        raise VendorUnexpectedResponse(trace_id=trace_id, http_status=status)

    def _execute(
        self,
        operation: str,
        request_factory: Callable[[], AdapterRequest],
        parser: Callable[[bytes, str], object],
    ) -> object:
        trace_id = secrets.token_hex(8)
        started = self._clock()
        deadline = started + self._total_timeout
        attempt = 0
        while True:
            if self._clock() >= deadline:
                error: VendorError = VendorTimeout(trace_id=trace_id)
                self._metrics.record_failure(error, int(max(0.0, self._clock() - started) * 1000))
                log_vendor_event(
                    logger,
                    "vendor_call",
                    secrets=(self._api_key,),
                    operation=operation,
                    trace_id=trace_id,
                    status="timeout",
                    error_code=error.code.value,
                    provider=self.name,
                )
                raise error
            try:
                self._breaker.acquire()
            except CircuitOpen as exc:
                duration = int(max(0.0, self._clock() - started) * 1000)
                self._metrics.record_failure(exc, duration)
                log_vendor_event(
                    logger,
                    "vendor_call",
                    secrets=(self._api_key,),
                    operation=operation,
                    trace_id=trace_id,
                    status="circuit_open",
                    error_code=exc.code.value,
                    provider=self.name,
                    duration_ms=duration,
                )
                raise
            try:
                request = request_factory()
                raw = self._transport.request(
                    base_url=self._base_url,
                    path=request.path,
                    method=request.method,
                    headers={
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                        "X-API-Key": self._api_key,
                        "X-Request-ID": trace_id,
                        "Idempotency-Key": secrets.token_hex(12),
                        **request.headers,
                    },
                    body=request.body,
                    connect_timeout=self._connect_timeout,
                    read_timeout=self._read_timeout,
                    max_response_bytes=self._max_response_bytes,
                )
                self._raise_for_status(raw, trace_id)
                result = parser(raw.body, trace_id)
                duration = int(max(0.0, self._clock() - started) * 1000)
                self._breaker.record_success()
                self._metrics.record_success(duration)
                log_vendor_event(
                    logger,
                    "vendor_call",
                    secrets=(self._api_key,),
                    operation=operation,
                    trace_id=trace_id,
                    status="ok",
                    duration_ms=duration,
                    provider=self.name,
                    adapter=self._adapter.name,
                )
                return result
            except Exception as exc:  # noqa: BLE001 - chuẩn hóa mọi lỗi từ transport/parser
                error = self._normalize(exc, trace_id)
                if not isinstance(error, CircuitOpen) and self._is_transient(error):
                    self._breaker.record_failure()
                can_retry = (
                    not isinstance(error, CircuitOpen)
                    and self._is_transient(error)
                    and attempt < self._max_retries
                )
                if not can_retry:
                    duration = int(max(0.0, self._clock() - started) * 1000)
                    self._metrics.record_failure(error, duration)
                    log_vendor_event(
                        logger,
                        "vendor_call",
                        secrets=(self._api_key,),
                        operation=operation,
                        trace_id=trace_id,
                        status="error",
                        error_code=error.code.value,
                        http_status=error.http_status,
                        duration_ms=duration,
                        provider=self.name,
                    )
                    raise error from None
                delay = self._delay(attempt, error)
                if self._clock() + delay >= deadline:
                    deadline_error = VendorTimeout(trace_id=trace_id)
                    duration = int(max(0.0, self._clock() - started) * 1000)
                    self._metrics.record_failure(deadline_error, duration)
                    log_vendor_event(
                        logger,
                        "vendor_call",
                        secrets=(self._api_key,),
                        operation=operation,
                        trace_id=trace_id,
                        status="timeout",
                        error_code=deadline_error.code.value,
                        duration_ms=duration,
                        provider=self.name,
                    )
                    raise deadline_error from None
                self._sleep(delay)
                attempt += 1
