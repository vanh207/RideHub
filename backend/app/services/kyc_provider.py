"""Cổng so khớp khuôn mặt, bộ chuyển đổi mặc định và factory eKYC.

Không nhúng trọng số mô hình vào ứng dụng chính. Manual là mặc định; Mock chỉ dùng
cho test/demo. ``vendor`` là khung legacy chưa gọi mạng; ``vendor_http`` dùng hợp
đồng trung lập. ``local_ml`` chạy mô hình ONNX có sẵn trên máy, không gọi mạng và
luôn rơi về manual nếu dependency/model/cấu hình chưa đạt.
"""
import hashlib
import logging
import re
import threading
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Optional, Sequence
from urllib.parse import urlsplit

from app.core.config import Settings, settings
from app.core.kyc_errors import KycBusinessError, KycErrorCode
from app.services.ekyc.errors import (
    FLAG_VENDOR_BAD_RESPONSE,
    FLAG_VENDOR_UNAVAILABLE,
    VendorError,
    flags_for_vendor_error,
)
from app.services.ekyc.http_provider import HttpEkycVendorProvider
from app.services.ekyc.redaction import redact_text

logger = logging.getLogger("ridehub.ekyc.factory")

FLAG_VENDOR_SIMULATED = "vendor_simulated"
FLAG_VENDOR_SHARING_NOT_CONFIRMED = "vendor_sharing_not_confirmed"
FLAG_VENDOR_CONFIG_INCOMPLETE = "vendor_config_incomplete"
FLAG_VENDOR_CONFIG_INVALID = "vendor_config_invalid"
FLAG_VENDOR_NO_SCORE = "vendor_no_score"
FLAG_VENDOR_LIVENESS_FAILED = "vendor_liveness_failed"
FLAG_VENDOR_LIVENESS_UNKNOWN = "vendor_liveness_unknown"
FLAG_LOCAL_CONFIG_INCOMPLETE = "local_config_incomplete"
FLAG_LOCAL_CONFIG_INVALID = "local_config_invalid"
FLAG_LOCAL_MODEL_UNAVAILABLE = "local_model_unavailable"

_SAFE_VENDOR_FLAG = re.compile(r"^[a-z0-9_]{1,40}$")
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


@dataclass
class FaceDetectionResult:
    face_count: Optional[int] = None
    flags: list[str] = field(default_factory=list)


@dataclass
class FaceComparisonResult:
    score: Optional[float] = None
    flags: list[str] = field(default_factory=list)
    provider: str = "manual"
    vendor_trace_id: Optional[str] = None
    simulated: bool = False
    fallback_reason: Optional[str] = None


@dataclass
class LivenessResult:
    result: str = "manual_review"
    flags: list[str] = field(default_factory=list)
    vendor_trace_id: Optional[str] = None
    simulated: bool = False
    fallback_reason: Optional[str] = None


class FaceVerificationProvider(ABC):
    """Hợp đồng duy nhất để backend gọi, bất kể nhà cung cấp bên dưới."""

    name = "base"

    @abstractmethod
    def detect_face(self, image_path: str) -> FaceDetectionResult:
        """Đếm số khuôn mặt trong ảnh; trả None nếu không tự đánh giá được."""

    @abstractmethod
    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        """So khớp ảnh CCCD với selfie; không nhận điểm do client gửi."""

    @abstractmethod
    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        """Đánh giá liveness dựa trên challenge do server sinh."""

    def check_liveness_frames(
        self, frame_paths: list[str], steps: Sequence[str]
    ) -> LivenessResult:
        """Hợp đồng mở rộng cho chuỗi động tác; mặc định tương thích legacy."""
        return self.check_liveness(frame_paths, "|".join(steps))


class ManualProvider(FaceVerificationProvider):
    """Mặc định: không tự chấm điểm, để admin xem xét."""

    name = "manual"

    def __init__(
        self,
        fallback_reason: Optional[str] = None,
        extra_flags: Sequence[str] = (),
    ) -> None:
        self.fallback_reason = fallback_reason
        self.extra_flags = tuple(extra_flags)

    def _flags(self) -> list[str]:
        flags = ["manual_review_required", *self.extra_flags]
        return sorted(set(flag for flag in flags if flag))

    def detect_face(self, image_path: str) -> FaceDetectionResult:
        return FaceDetectionResult(face_count=None, flags=self._flags())

    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        return FaceComparisonResult(
            score=None,
            flags=self._flags(),
            provider=self.name,
            fallback_reason=self.fallback_reason,
        )

    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        return LivenessResult(
            result="manual_review",
            flags=self._flags(),
            fallback_reason=self.fallback_reason,
        )


class MockProvider(FaceVerificationProvider):
    """Kết quả xác định cho test/demo; không phải mô hình thật."""

    name = "mock"

    def __init__(self, score: float = 0.82) -> None:
        self.score = score

    def detect_face(self, image_path: str) -> FaceDetectionResult:
        return FaceDetectionResult(face_count=1, flags=["mock_provider"])

    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        return FaceComparisonResult(
            score=self.score,
            flags=["mock_provider", "score_not_calibrated"],
            provider=self.name,
        )

    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        passed = bool(frame_paths) and bool(challenge)
        return LivenessResult(
            result="pass" if passed else "manual_review",
            flags=["mock_provider", "score_not_calibrated"],
        )


class VendorProvider(FaceVerificationProvider):
    """Bộ khung legacy cho eKYC bên ngoài; chưa thực hiện gọi mạng."""

    name = "vendor"

    def __init__(self, base_url: str, api_key: str, timeout_seconds: int = 10) -> None:
        if not base_url or not api_key:
            raise KycBusinessError(KycErrorCode.KYC_VENDOR_CONFIG_INVALID)
        self.base_url = base_url
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds

    def detect_face(self, image_path: str) -> FaceDetectionResult:
        return FaceDetectionResult(face_count=None, flags=["vendor_not_implemented"])

    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        return FaceComparisonResult(
            score=None,
            flags=["vendor_not_implemented"],
            provider=self.name,
        )

    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        return LivenessResult(result="manual_review", flags=["vendor_not_implemented"])


class VendorBackedProvider(FaceVerificationProvider):
    """Cầu nối từ ``EkycVendorClient`` sang hợp đồng nghiệp vụ hiện hữu.

    Chuyển đường dẫn ảnh thành bytes qua ``KycFileStore``, chỉ đưa các flag đã
    làm sạch vào hồ sơ. Mọi lỗi nhà cung cấp đều rơi về manual, không chặn user.
    """

    name = "vendor_http"

    def __init__(self, client: object, file_store: object, simulated: bool = False) -> None:
        self.client = client
        self.file_store = file_store
        self.simulated = bool(simulated)
        self.name = str(getattr(client, "name", self.name))

    def _read(self, path: Optional[str]) -> bytes:
        if not path:
            raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED)
        return self.file_store.read(path)

    @staticmethod
    def _clean_flags(values: Sequence[str]) -> list[str]:
        return sorted(
            {
                value
                for value in values
                if isinstance(value, str) and _SAFE_VENDOR_FLAG.fullmatch(value)
            }
        )

    def _manual_flags(self, error: VendorError) -> list[str]:
        return sorted({"manual_review_required", *flags_for_vendor_error(error)})

    def _fallback_match(self, error: VendorError) -> FaceComparisonResult:
        return FaceComparisonResult(
            score=None,
            flags=self._manual_flags(error),
            provider="manual",
            vendor_trace_id=error.trace_id,
            simulated=self.simulated,
            fallback_reason=error.code.value,
        )

    def _fallback_liveness(self, error: VendorError) -> LivenessResult:
        return LivenessResult(
            result="manual_review",
            flags=self._manual_flags(error),
            vendor_trace_id=error.trace_id,
            simulated=self.simulated,
            fallback_reason=error.code.value,
        )

    def detect_face(self, image_path: str) -> FaceDetectionResult:
        return FaceDetectionResult(
            face_count=None,
            flags=["manual_review_required", "vendor_detect_not_used"],
        )

    def compare(self, id_photo_path: str, selfie_path: str) -> FaceComparisonResult:
        try:
            result = self.client.compare_faces(
                self._read(id_photo_path), self._read(selfie_path)
            )
        except VendorError as exc:
            return self._fallback_match(exc)

        flags = ["manual_review_required"]
        if result.simulated:
            flags.append(FLAG_VENDOR_SIMULATED)
        if result.score is None:
            flags.append(FLAG_VENDOR_NO_SCORE)
        flags.extend(f"vendor_quality_{flag}" for flag in self._clean_flags(result.quality_flags))
        return FaceComparisonResult(
            score=result.score,
            flags=sorted(set(flags)),
            provider=self.name,
            vendor_trace_id=result.trace_id,
            simulated=result.simulated,
        )

    def check_liveness(self, frame_paths: list[str], challenge: str) -> LivenessResult:
        return self.check_liveness_frames(
            frame_paths, [challenge] if challenge else []
        )

    def check_liveness_frames(
        self, frame_paths: list[str], steps: Sequence[str]
    ) -> LivenessResult:
        try:
            frames = [self._read(path) for path in frame_paths]
            result = self.client.check_liveness(frames, list(steps))
        except VendorError as exc:
            return self._fallback_liveness(exc)

        outcome = result.outcome.value
        legacy_result = {
            "passed": "pass",
            "failed": "fail",
            "unknown": "manual_review",
        }.get(outcome, "manual_review")
        flags = ["manual_review_required"]
        if result.simulated:
            flags.append(FLAG_VENDOR_SIMULATED)
        if outcome == "failed":
            flags.append(FLAG_VENDOR_LIVENESS_FAILED)
        elif outcome == "unknown":
            flags.append(FLAG_VENDOR_LIVENESS_UNKNOWN)
        flags.extend(f"vendor_reason_{flag}" for flag in self._clean_flags(result.reasons))
        return LivenessResult(
            result=legacy_result,
            flags=sorted(set(flags)),
            vendor_trace_id=result.trace_id,
            simulated=result.simulated,
        )

    def health(self) -> object:
        health = getattr(self.client, "health", None)
        return health() if callable(health) else None

    def status(self) -> dict[str, object]:
        status = getattr(self.client, "status", None)
        return dict(status()) if callable(status) else {}


_http_clients: dict[tuple[object, ...], HttpEkycVendorProvider] = {}
_http_clients_lock = threading.Lock()


def _safe_base_url(value: str) -> Optional[str]:
    try:
        parts = urlsplit(value.strip())
        if not parts.scheme or not parts.hostname:
            return "<hidden>"
        host = parts.hostname
        if ":" in host:
            host = f"[{host}]"
        netloc = host if parts.port is None else f"{host}:{parts.port}"
        return f"{parts.scheme}://{netloc}{parts.path}".rstrip("/")
    except ValueError:
        return "<hidden>"


def _is_local_vendor_url(value: str) -> bool:
    try:
        host = (urlsplit(value.strip()).hostname or "").lower().strip("[]")
    except ValueError:
        return False
    return host in _LOCAL_HOSTS


def _client_key(config: Settings) -> tuple[object, ...]:
    return (
        config.KYC_VENDOR_BASE_URL.rstrip("/"),
        hashlib.sha256(config.KYC_VENDOR_API_KEY.encode("utf-8")).hexdigest(),
        config.KYC_VENDOR_ADAPTER,
        config.KYC_VENDOR_CONNECT_TIMEOUT,
        config.KYC_VENDOR_READ_TIMEOUT,
        config.KYC_VENDOR_TOTAL_TIMEOUT_SECONDS,
        config.KYC_VENDOR_MAX_RETRIES,
        config.KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD,
        config.KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS,
        config.KYC_VENDOR_MAX_RESPONSE_BYTES,
        config.KYC_VENDOR_BACKOFF_BASE_SECONDS,
        config.KYC_VENDOR_BACKOFF_MAX_SECONDS,
        config.KYC_VENDOR_JITTER_SECONDS,
    )


def _get_http_client(config: Settings) -> HttpEkycVendorProvider:
    key = _client_key(config)
    with _http_clients_lock:
        client = _http_clients.get(key)
        if client is None:
            client = HttpEkycVendorProvider(settings_obj=config)
            if len(_http_clients) >= 8:
                _http_clients.clear()
            _http_clients[key] = client
        return client


_local_scorers: dict[tuple[object, ...], object] = {}
_local_scorers_lock = threading.Lock()


def _is_local_model_path(value: str) -> bool:
    raw = value.strip()
    if not raw or "\x00" in raw:
        return False
    lower = raw.lower()
    if lower.startswith(("http://", "https://", "ftp://", "s3://", "gs://", "file://", "data:")):
        return False
    if "://" in raw:
        return False
    try:
        parts = urlsplit(raw)
    except ValueError:
        return False
    if parts.netloc or (parts.scheme and not re.fullmatch(r"[A-Za-z]", parts.scheme)):
        return False
    return True


def _local_scorer_key(config: Settings) -> tuple[object, ...]:
    return (
        config.KYC_LOCAL_MODEL_PATH.strip(),
        config.KYC_LOCAL_MODEL_SHA256.strip().lower(),
        config.KYC_LOCAL_BACKEND.strip().lower(),
        config.KYC_LOCAL_INPUT_LAYOUT.strip().lower(),
        config.KYC_LOCAL_INPUT_RANGE.strip().lower(),
        config.KYC_LOCAL_INPUT_SIZE,
    )


def _get_local_scorer(config: Settings) -> object:
    from app.services.ekyc.local_provider import OnnxLocalScorer

    key = _local_scorer_key(config)
    with _local_scorers_lock:
        scorer = _local_scorers.get(key)
        if scorer is None:
            scorer = OnnxLocalScorer(
                config.KYC_LOCAL_MODEL_PATH.strip(),
                config.KYC_LOCAL_MODEL_SHA256.strip().lower(),
                input_layout=config.KYC_LOCAL_INPUT_LAYOUT,
                input_range=config.KYC_LOCAL_INPUT_RANGE,
                input_size=config.KYC_LOCAL_INPUT_SIZE,
            )
            if len(_local_scorers) >= 4:
                _local_scorers.clear()
            _local_scorers[key] = scorer
        return scorer


def local_readiness(
    config: Optional[Settings] = None,
    provider_name: Optional[str] = None,
) -> tuple[str, bool, Optional[str], tuple[str, ...], bool]:
    config = config or settings
    name = (provider_name or config.KYC_FACE_PROVIDER).strip().lower()
    if name != "local_ml":
        return name, True, None, (), False

    backend = config.KYC_LOCAL_BACKEND.strip().lower()
    model_path = config.KYC_LOCAL_MODEL_PATH.strip()
    digest = config.KYC_LOCAL_MODEL_SHA256.strip().lower()
    layout = config.KYC_LOCAL_INPUT_LAYOUT.strip().lower()
    value_range = config.KYC_LOCAL_INPUT_RANGE.strip().lower()
    if not backend or not model_path or not digest:
        return (
            "manual",
            False,
            FLAG_LOCAL_CONFIG_INCOMPLETE,
            (FLAG_LOCAL_CONFIG_INCOMPLETE, FLAG_LOCAL_MODEL_UNAVAILABLE),
            False,
        )
    if (
        backend != "onnx"
        or not _is_local_model_path(model_path)
        or not re.fullmatch(r"[0-9a-f]{64}", digest)
        or layout not in {"nchw", "nhwc"}
        or value_range not in {"0_1", "minus1_1", "raw"}
        or not 32 <= config.KYC_LOCAL_INPUT_SIZE <= 512
    ):
        return (
            "manual",
            False,
            FLAG_LOCAL_CONFIG_INVALID,
            (FLAG_LOCAL_CONFIG_INVALID, FLAG_LOCAL_MODEL_UNAVAILABLE),
            False,
        )
    try:
        _get_local_scorer(config)
    except Exception as exc:
        from app.services.ekyc.local_provider import LocalScorerUnavailable

        reason = exc.code if isinstance(exc, LocalScorerUnavailable) else FLAG_LOCAL_CONFIG_INVALID
        return (
            "manual",
            False,
            reason,
            (reason, FLAG_LOCAL_MODEL_UNAVAILABLE),
            False,
        )
    return name, True, None, (), False


def vendor_readiness(
    config: Optional[Settings] = None,
    provider_name: Optional[str] = None,
) -> tuple[str, bool, Optional[str], tuple[str, ...], bool]:
    """Trả `(provider hiệu lực, sẵn sàng, lý do fallback, cờ, simulated)`."""
    config = config or settings
    name = (provider_name or config.KYC_FACE_PROVIDER).strip().lower()
    if name != "vendor_http":
        return name, True, None, (), False

    base = config.KYC_VENDOR_BASE_URL.strip()
    api_key = config.KYC_VENDOR_API_KEY.strip()
    if not base or not api_key:
        return (
            "manual",
            False,
            FLAG_VENDOR_CONFIG_INCOMPLETE,
            (FLAG_VENDOR_CONFIG_INCOMPLETE, FLAG_VENDOR_UNAVAILABLE),
            False,
        )
    if not _is_local_vendor_url(base) and not config.KYC_VENDOR_DATA_SHARING_CONFIRMED:
        return (
            "manual",
            False,
            FLAG_VENDOR_SHARING_NOT_CONFIRMED,
            (FLAG_VENDOR_SHARING_NOT_CONFIRMED, FLAG_VENDOR_UNAVAILABLE),
            False,
        )
    try:
        client = _get_http_client(config)
    except Exception:
        logger.warning("Không khởi tạo được vendor_http; dùng manual.", exc_info=False)
        return (
            "manual",
            False,
            FLAG_VENDOR_CONFIG_INVALID,
            (FLAG_VENDOR_CONFIG_INVALID, FLAG_VENDOR_BAD_RESPONSE),
            False,
        )
    simulated = bool(client.status().get("simulated"))
    return name, True, None, (), simulated


def create_kyc_provider(
    provider_name: Optional[str] = None,
    settings_obj: Optional[Settings] = None,
) -> FaceVerificationProvider:
    """Tạo provider theo cấu hình; vendor_http thiếu điều kiện thì về manual."""
    config = settings_obj or settings
    configured = (provider_name or config.KYC_FACE_PROVIDER).strip().lower()
    local_name, local_ready, local_reason, local_flags, _ = local_readiness(
        config, provider_name
    )
    if configured == "local_ml":
        if not local_ready:
            return ManualProvider(fallback_reason=local_reason, extra_flags=local_flags)
        from app.services.ekyc.local_provider import LocalFaceProvider
        from app.services.kyc_file_store import kyc_file_store

        return LocalFaceProvider(
            _get_local_scorer(config),
            kyc_file_store,
            model_name=config.KYC_LOCAL_MODEL_NAME,
            model_sha256=config.KYC_LOCAL_MODEL_SHA256,
        )

    name, ready, reason, extra_flags, simulated = vendor_readiness(config, provider_name)

    if not ready:
        return ManualProvider(fallback_reason=reason, extra_flags=extra_flags)
    if name == "manual":
        return ManualProvider()
    if name == "mock":
        return MockProvider(score=config.KYC_MOCK_SCORE)
    if name == "vendor":
        return VendorProvider(
            base_url=config.KYC_VENDOR_BASE_URL,
            api_key=config.KYC_VENDOR_API_KEY,
            timeout_seconds=config.KYC_VENDOR_TIMEOUT_SECONDS,
        )
    if name == "vendor_http":
        from app.services.kyc_file_store import kyc_file_store

        return VendorBackedProvider(
            _get_http_client(config),
            kyc_file_store,
            simulated=simulated,
        )
    raise KycBusinessError(
        KycErrorCode.KYC_PROVIDER_UNAVAILABLE,
        f"Nhà cung cấp xác thực '{name}' không được hỗ trợ.",
    )


def describe_kyc_provider(
    config: Optional[Settings] = None,
    provider_name: Optional[str] = None,
) -> dict[str, object]:
    """Thông tin an toàn cho admin; không có khóa API hay dữ liệu cá nhân."""
    config = config or settings
    configured = (provider_name or config.KYC_FACE_PROVIDER).strip().lower()
    local_name, local_ready, local_reason, local_flags, _ = local_readiness(
        config, provider_name
    )
    if configured == "local_ml":
        name, ready, reason, extra_flags, simulated = (
            local_name,
            local_ready,
            local_reason,
            local_flags,
            False,
        )
    else:
        name, ready, reason, extra_flags, simulated = vendor_readiness(
            config, provider_name
        )
    data: dict[str, object] = {
        "provider": name,
        "configured_provider": configured,
        "simulated": simulated if ready else False,
        "base_url": _safe_base_url(config.KYC_VENDOR_BASE_URL) if configured == "vendor_http" else None,
        "data_sharing_confirmed": bool(config.KYC_VENDOR_DATA_SHARING_CONFIRMED),
        "fallback_reason": reason,
        "flags": list(extra_flags),
        "circuit": {},
        "metrics": {},
    }
    if ready and name == "vendor_http":
        status = _get_http_client(config).status()
        data["adapter"] = status.get("adapter")
        data["circuit"] = status.get("circuit", {})
        data["metrics"] = status.get("metrics", {})
        data["base_url"] = redact_text(str(status.get("base_url", "")))
    if configured == "local_ml":
        data["backend"] = config.KYC_LOCAL_BACKEND.strip().lower()
        data["model_name"] = config.KYC_LOCAL_MODEL_NAME.strip() or "local"
        data["model_sha256"] = config.KYC_LOCAL_MODEL_SHA256.strip().lower()[:12] or None
        data["input_layout"] = config.KYC_LOCAL_INPUT_LAYOUT.strip().lower()
        data["input_range"] = config.KYC_LOCAL_INPUT_RANGE.strip().lower()
        data["input_size"] = config.KYC_LOCAL_INPUT_SIZE
    return data
