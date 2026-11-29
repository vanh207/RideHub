"""Kiểm tra bộ chuyển đổi HTTP: timeout, thử lại, ngắt mạch, redirect, che bí mật.

Mọi test dùng transport giả và đồng hồ giả: KHÔNG sleep thật, KHÔNG gọi mạng ngoài.
Fixture ``no_external_network`` vá socket để phát hiện lỡ gọi ra ngoài localhost.
"""
import http.client
import json
import socket
import ssl
from typing import Any

import pytest

from app.core.config import Settings
from app.services.ekyc.contract import FaceMatchResult
from app.services.ekyc.errors import (
    VendorAuthError,
    VendorBadRequest,
    VendorRateLimited,
    VendorTimeout,
    VendorUnexpectedResponse,
    VendorUnavailable,
)
from app.services.ekyc.http_provider import HttpEkycVendorProvider
from app.services.ekyc.transport import (
    RawResponse,
    ResponseTooLarge,
    StdlibVendorTransport,
    TransportTimeout,
    is_loopback_host,
    same_origin,
)

SECRET = "khoa-bi-mat-khong-duoc-lo-123456"


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


class FakeTransport:
    def __init__(self, *items: Any) -> None:
        self.items = list(items)
        self.calls: list[dict[str, Any]] = []

    def request(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        item = self.items[min(len(self.calls) - 1, len(self.items) - 1)]
        if isinstance(item, BaseException):
            raise item
        if isinstance(item, FakeResponse):
            return RawResponse(
                status=item.status,
                body=item.body,
                headers={str(k).lower(): str(v) for k, v in item.headers.items()},
            )
        return item


class FakeResponse:
    def __init__(self, status: int, body: bytes = b"{}", headers: Any = None) -> None:
        self.status = status
        self.body = body
        self.headers = headers or {}

    def read(self, _limit: int) -> bytes:
        return self.body

    def getheaders(self) -> list[tuple[str, str]]:
        return list(self.headers.items())


class FakeConnection:
    instances: list["FakeConnection"] = []
    response: FakeResponse | None = None

    def __init__(self, host: str, port: int, **kwargs: Any) -> None:
        self.host = host
        self.port = port
        self.kwargs = kwargs
        self.sock = None
        self.requests: list[tuple[str, str]] = []
        FakeConnection.instances.append(self)

    def request(self, method: str, path: str, **kwargs: Any) -> None:
        self.requests.append((method, path))

    def getresponse(self) -> FakeResponse:
        return FakeConnection.response or FakeResponse(200)

    def close(self) -> None:
        return None


@pytest.fixture(autouse=True)
def no_external_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """Chặn mọi kết nối/độ phân giải tới máy không phải localhost."""
    real_connect = socket.socket.connect
    real_getaddrinfo = socket.getaddrinfo

    def guard_connect(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) else address
        if isinstance(host, str) and not is_loopback_host(host):
            raise AssertionError(f"Không được gọi mạng ngoài localhost: {host}")
        return real_connect(self, address)

    def guard_getaddrinfo(host: Any, *args: Any, **kwargs: Any) -> Any:
        if isinstance(host, str) and host and not is_loopback_host(host):
            raise AssertionError(f"Không được phân giải tên ngoài localhost: {host}")
        return real_getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", guard_connect)
    monkeypatch.setattr(socket, "getaddrinfo", guard_getaddrinfo)


def match_body(score: float = 0.88) -> bytes:
    return json.dumps(
        {
            "provider_name": "fake-local",
            "simulated": True,
            "trace_id": "trace-tu-fake",
            "duration_ms": 3,
            "score": score,
            "quality_flags": ["sharp"],
            "note": None,
        }
    ).encode("utf-8")


def config(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "KYC_VENDOR_BASE_URL": "http://127.0.0.1:8791",
        "KYC_VENDOR_API_KEY": SECRET,
        "KYC_VENDOR_CONNECT_TIMEOUT": 1.0,
        "KYC_VENDOR_READ_TIMEOUT": 1.0,
        "KYC_VENDOR_TOTAL_TIMEOUT_SECONDS": 10.0,
        "KYC_VENDOR_MAX_RETRIES": 2,
        "KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD": 3,
        "KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS": 10.0,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


def make_provider(
    transport: FakeTransport,
    clock: FakeClock,
    **overrides: object,
) -> HttpEkycVendorProvider:
    return HttpEkycVendorProvider(
        settings_obj=config(**overrides),
        transport=transport,
        clock=clock,
        sleep=clock.sleep,
        jitter=lambda: 0.0,
    )


def test_gui_dung_anh_can_va_co_khoa_idempotency_trace_id() -> None:
    clock = FakeClock()
    transport = FakeTransport(
        FakeResponse(200, match_body()), FakeResponse(200, match_body(0.5))
    )
    provider = make_provider(transport, clock)

    first = provider.compare_faces(b"anh-cccd", b"anh-selfie")
    second = provider.compare_faces(b"anh-cccd", b"anh-selfie")
    assert isinstance(first, FaceMatchResult)
    assert first.score == 0.88
    assert second.score == 0.5

    assert len(transport.calls) == 2
    first_call, second_call = transport.calls
    assert first_call["headers"]["X-API-Key"] == SECRET
    assert first_call["headers"]["X-Request-ID"]
    assert first_call["headers"]["Idempotency-Key"]
    assert (
        first_call["headers"]["Idempotency-Key"]
        != second_call["headers"]["Idempotency-Key"]
    )
    payload = json.loads(first_call["body"].decode("utf-8"))
    assert set(payload) == {"id_face", "selfie"}
    assert "full_name" not in payload
    assert "date_of_birth" not in payload
    import base64

    assert base64.b64decode(payload["id_face"]) == b"anh-cccd"
    assert SECRET not in repr(provider)
    assert SECRET not in str(provider.status())


def test_timeout_thu_lai_bang_dong_ho_gia_khong_ngu_thuc() -> None:
    clock = FakeClock()
    transport = FakeTransport(TransportTimeout())
    provider = make_provider(transport, clock)

    with pytest.raises(VendorTimeout):
        provider.compare_faces(b"a", b"b")
    assert len(transport.calls) == 3
    assert clock.sleeps == pytest.approx([0.05, 0.1])


def test_loi_4xx_khong_thu_lai() -> None:
    clock = FakeClock()
    bad = make_provider(FakeTransport(FakeResponse(400, b"{}")), clock)
    with pytest.raises(VendorBadRequest):
        bad.compare_faces(b"a", b"b")
    assert len(bad.status()["metrics"]) > 0

    transport = FakeTransport(FakeResponse(403, b"{}"))
    auth = make_provider(transport, clock)
    with pytest.raises(VendorAuthError):
        auth.compare_faces(b"a", b"b")
    assert len(transport.calls) == 1
    assert clock.sleeps == []


def test_429_ton_trong_retry_after() -> None:
    clock = FakeClock()
    transport = FakeTransport(
        FakeResponse(429, b"{}", {"Retry-After": "2"}), FakeResponse(200, match_body())
    )
    provider = make_provider(transport, clock)
    result = provider.compare_faces(b"a", b"b")
    assert result.score == 0.88
    assert len(transport.calls) == 2
    assert clock.sleeps[0] >= 2.0


def test_loi_retry_after_khong_hieu_khong_bi_ep_kieu() -> None:
    clock = FakeClock()
    transport = FakeTransport(FakeResponse(429, b"{}", {"Retry-After": "mai"}))
    provider = make_provider(transport, clock)
    with pytest.raises(VendorRateLimited) as exc:
        provider.compare_faces(b"a", b"b")
    assert exc.value.retry_after_seconds is None


def test_phan_hoi_sai_cau_truc_khong_thu_lai_va_khong_lo_noi_dung() -> None:
    clock = FakeClock()
    transport = FakeTransport(FakeResponse(200, b'{"score":"khong-hop-le"}'))
    provider = make_provider(transport, clock)
    with pytest.raises(VendorUnexpectedResponse) as exc:
        provider.compare_faces(b"a", b"b")
    assert "khong-hop-le" not in str(exc.value)
    assert len(transport.calls) == 1
    assert clock.sleeps == []


def test_phan_hoi_vuot_gioi_han_kich_thuoc() -> None:
    clock = FakeClock()
    provider = make_provider(FakeTransport(ResponseTooLarge()), clock)
    with pytest.raises(VendorUnexpectedResponse):
        provider.health()
    assert len(provider.status()["metrics"]) > 0


def test_ngat_mach_mo_va_nua_mo() -> None:
    clock = FakeClock()
    transport = FakeTransport(FakeResponse(500, b"{}"))
    provider = make_provider(
        transport,
        clock,
        KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD=2,
        KYC_VENDOR_MAX_RETRIES=0,
    )
    for _ in range(2):
        with pytest.raises(VendorUnavailable):
            provider.compare_faces(b"a", b"b")
    assert provider.status()["circuit"]["state"] == "open"
    # Khi mở, không được gọi mạng thêm lần nào.
    with pytest.raises(VendorUnavailable):
        provider.compare_faces(b"a", b"b")
    assert len(transport.calls) == 2

    clock.now += 10
    assert provider.status()["circuit"]["state"] == "half_open"
    transport.items = [FakeResponse(200, match_body())]
    result = provider.compare_faces(b"a", b"b")
    assert result.score == 0.88
    assert provider.status()["circuit"]["state"] == "closed"


def test_tong_ngan_sach_thoi_gian_chat_khi_thu_lai() -> None:
    clock = FakeClock()
    transport = FakeTransport(TransportTimeout())
    provider = make_provider(transport, clock, KYC_VENDOR_TOTAL_TIMEOUT_SECONDS=0.1)
    with pytest.raises(VendorTimeout):
        provider.compare_faces(b"a", b"b")
    assert len(transport.calls) == 2
    assert len(clock.sleeps) == 1


def test_redirect_sang_may_khac_bi_chan(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeConnection.instances = []
    FakeConnection.response = FakeResponse(
        302, b"{}", {"Location": "https://khac.example/v1/ekyc"}
    )
    monkeypatch.setattr(http.client, "HTTPConnection", FakeConnection)
    transport = StdlibVendorTransport()
    with pytest.raises(ConnectionError):
        transport.request(
            base_url="http://127.0.0.1:8791",
            path="/v1/ekyc/faces/compare",
            method="POST",
            headers={},
            body=b"{}",
            connect_timeout=1,
            read_timeout=1,
            max_response_bytes=1024,
        )
    assert len(FakeConnection.instances) == 1


def test_tls_luon_xac_thuc_va_http_chi_cho_localhost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    FakeConnection.instances = []
    FakeConnection.response = FakeResponse(200, b"{}")
    monkeypatch.setattr(http.client, "HTTPSConnection", FakeConnection)
    transport = StdlibVendorTransport()
    transport.request(
        base_url="https://127.0.0.1:8791",
        path="/health",
        method="POST",
        headers={},
        body=b"",
        connect_timeout=1,
        read_timeout=1,
        max_response_bytes=1024,
    )
    context = FakeConnection.instances[0].kwargs["context"]
    assert isinstance(context, ssl.SSLContext)
    assert context.check_hostname is True
    assert context.verify_mode is ssl.CERT_REQUIRED

    with pytest.raises(ValueError):
        transport.request(
            base_url="http://vendor.example",
            path="/health",
            method="POST",
            headers={},
            body=b"",
            connect_timeout=1,
            read_timeout=1,
            max_response_bytes=1024,
        )


def test_so_sanh_origin_va_loopback() -> None:
    assert same_origin("http://127.0.0.1:8791/a", "http://127.0.0.1:8791/b")
    assert not same_origin("http://127.0.0.1:8791/a", "https://127.0.0.1:8791/b")
    assert not same_origin("http://127.0.0.1:8791/a", "http://khac.example/a")
    assert is_loopback_host("localhost") and is_loopback_host("127.0.0.1")
    assert not is_loopback_host("vendor.example")
