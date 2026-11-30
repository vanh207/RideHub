"""Test hợp đồng với nhà cung cấp mô phỏng chạy ASGI trong bộ nhớ.

Không mở cổng, không sleep thật (scenario slow có delay = 0), không gọi mạng ngoài.
"""
import importlib.util
import json
from pathlib import Path
from typing import Any

import anyio
import httpx
import pytest

from app.core.config import Settings
from app.services.ekyc.contract import FAKE_SCENARIO_HEADER, LivenessOutcome
from app.services.ekyc.errors import (
    VendorAuthError,
    VendorQuotaExceeded,
    VendorRateLimited,
    VendorTimeout,
    VendorUnexpectedResponse,
    VendorUnavailable,
)
from app.services.ekyc.http_provider import HttpEkycVendorProvider
from app.services.ekyc.transport import RawResponse, VendorTransport

_FAKE_KEY = "fake-local-key"
_FAKE_PATH = (
    Path(__file__).resolve().parents[2] / "tools" / "fake_ekyc_vendor" / "app.py"
)
_spec = importlib.util.spec_from_file_location("fake_ekyc_vendor_app", _FAKE_PATH)
assert _spec is not None and _spec.loader is not None
fake_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fake_module)


class AsgiTransport(VendorTransport):
    """Chạy FastAPI app qua ASGITransport, nhưng giữ giao diện đồng bộ."""

    def __init__(self, portal: Any, client: httpx.AsyncClient) -> None:
        self.portal = portal
        self.client = client
        self.scenario: str | None = None
        self.api_key_override: str | None = None
        self.calls = 0

    def request(self, **kwargs: Any) -> RawResponse:
        self.calls += 1
        headers = dict(kwargs["headers"])
        if self.scenario:
            headers[FAKE_SCENARIO_HEADER] = self.scenario
        if self.api_key_override is not None:
            headers["X-API-Key"] = self.api_key_override

        async def _send() -> httpx.Response:
            return await self.client.request(
                kwargs["method"],
                kwargs["path"],
                content=kwargs["body"],
                headers=headers,
            )

        response = self.portal.call(_send)
        return RawResponse(
            status=response.status_code,
            body=response.content,
            headers=dict(response.headers),
        )


@pytest.fixture
def asgi(monkeypatch: pytest.MonkeyPatch) -> Any:
    monkeypatch.setenv("FAKE_EKYC_API_KEY", _FAKE_KEY)
    monkeypatch.setenv("FAKE_EKYC_DEV_MODE", "true")
    monkeypatch.setenv("FAKE_EKYC_SLOW_SECONDS", "0")
    monkeypatch.setenv("FAKE_EKYC_RETRY_AFTER_SECONDS", "0")
    fake_app = fake_module.create_app()

    def build_client() -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=fake_app),
            base_url="http://fake.local",
        )

    with anyio.from_thread.start_blocking_portal() as portal:
        client = portal.call(build_client)
        transport = AsgiTransport(portal, client)
        try:
            yield transport
        finally:
            portal.call(client.aclose)


def make_provider(transport: VendorTransport) -> HttpEkycVendorProvider:
    config = Settings(
        _env_file=None,
        KYC_VENDOR_BASE_URL="http://127.0.0.1:8791",
        KYC_VENDOR_API_KEY=_FAKE_KEY,
        KYC_VENDOR_MAX_RETRIES=0,
        KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD=999,
        KYC_VENDOR_TOTAL_TIMEOUT_SECONDS=10.0,
    )
    return HttpEkycVendorProvider(settings_obj=config, transport=transport)


def test_moi_kich_ban_deu_co_dau_hieu_simulated(asgi: AsgiTransport) -> None:
    for scenario in sorted(fake_module.SCENARIOS):
        asgi.scenario = scenario
        response = asgi.request(
            base_url="http://127.0.0.1:8791",
            path="/v1/ekyc/faces/compare",
            method="POST",
            headers={"X-API-Key": _FAKE_KEY, "X-Request-ID": f"trace-{scenario}"},
            body=json.dumps({"id_face": "YQ==", "selfie": "Yg=="}).encode(),
            connect_timeout=1,
            read_timeout=1,
            max_response_bytes=1024,
        )
        payload = json.loads(response.body)
        assert payload.get("simulated") is True, scenario


@pytest.mark.parametrize(
    ("scenario", "expected"),
    [
        ("match_high", "high"),
        ("match_low", "low"),
        ("no_face", "none"),
        ("slow", "high"),
        ("timeout", VendorTimeout),
        ("error_500", VendorUnavailable),
        ("rate_limited", VendorRateLimited),
        ("quota_exceeded", VendorQuotaExceeded),
        ("auth_error", VendorAuthError),
        ("malformed", VendorUnexpectedResponse),
    ],
)
def test_kich_ban_so_khớp_qua_hop_dong(
    asgi: AsgiTransport, scenario: str, expected: object
) -> None:
    asgi.scenario = scenario
    provider = make_provider(asgi)
    if isinstance(expected, type) and issubclass(expected, Exception):
        with pytest.raises(expected):
            provider.compare_faces(b"anh-cccd", b"selfie")
        return
    result = provider.compare_faces(b"anh-cccd", b"selfie")
    if expected == "high":
        assert result.score is not None and result.score >= 0.9
    elif expected == "low":
        assert result.score is not None and result.score <= 0.3
    else:
        assert result.score is None
        assert "no_face_detected" in result.quality_flags


@pytest.mark.parametrize(
    ("scenario", "expected"),
    [
        ("liveness_pass", LivenessOutcome.PASSED),
        ("liveness_fail", LivenessOutcome.FAILED),
        ("liveness_unknown", LivenessOutcome.UNKNOWN),
        ("no_face", LivenessOutcome.UNKNOWN),
    ],
)
def test_kich_ban_liveness_qua_hop_dong(
    asgi: AsgiTransport, scenario: str, expected: LivenessOutcome
) -> None:
    asgi.scenario = scenario
    result = make_provider(asgi).check_liveness([b"selfie"], ["quay-trai"])
    assert result.outcome is expected


def test_sai_khoa_api_bi_tu_choi(asgi: AsgiTransport) -> None:
    asgi.api_key_override = "sai"
    with pytest.raises(VendorAuthError):
        make_provider(asgi).compare_faces(b"a", b"b")


def test_trace_id_duoc_chuyen_vao_phan_hoi(asgi: AsgiTransport) -> None:
    response = asgi.request(
        base_url="http://127.0.0.1:8791",
        path="/health",
        method="GET",
        headers={"X-API-Key": _FAKE_KEY, "X-Request-ID": "trace-abc-123"},
        body=b"",
        connect_timeout=1,
        read_timeout=1,
        max_response_bytes=1024,
    )
    payload = json.loads(response.body)
    assert payload["trace_id"] == "trace-abc-123"
    assert payload["provider_name"] == "fake-local"


def test_health_qua_provider(asgi: AsgiTransport) -> None:
    health = make_provider(asgi).health()
    assert health.status.value == "ok"
    assert health.simulated is True
