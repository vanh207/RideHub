"""Nhà cung cấp eKYC MÔ PHỎNG, chạy cục bộ, không nhận diện thật.

Mọi kết quả được chọn theo "kịch bản" qua header ``X-Fake-Scenario`` hoặc biến
``FAKE_EKYC_SCENARIO`` (chỉ dùng ở dev/test). Không gọi mạng ra ngoài, không lưu
ảnh, không ghi nội dung ảnh/số CCCD vào log. Chỉ chạy với host 127.0.0.1.
"""
import asyncio
import os
import sys
import time
from pathlib import Path
from secrets import compare_digest, token_hex

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

# Dùng chung hợp đồng trung lập của RideHub; không định nghĩa lại DTO ở đây.
_BACKEND_DIR = Path(__file__).resolve().parents[2] / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app.services.ekyc.adapters.neutral_json import NeutralJsonAdapter  # noqa: E402
from app.services.ekyc.contract import (  # noqa: E402
    FAKE_SCENARIO_HEADER,
    LivenessOutcome,
    VendorHealthStatus,
)

PROVIDER_NAME = "fake-local"
GENERIC_SCENARIOS = {
    "slow",
    "timeout",
    "error_500",
    "rate_limited",
    "quota_exceeded",
    "auth_error",
    "malformed",
}
SCENARIOS = GENERIC_SCENARIOS | {
    "match_high",
    "match_low",
    "no_face",
    "liveness_pass",
    "liveness_fail",
    "liveness_unknown",
}


class _StrictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ExtractRequest(_StrictRequest):
    front_image: str = Field(min_length=1)
    back_image: str = Field(min_length=1)


class CompareRequest(_StrictRequest):
    id_face: str = Field(min_length=1)
    selfie: str = Field(min_length=1)


class LivenessRequest(_StrictRequest):
    frames: list[str] = Field(min_length=1)
    steps: list[str] = Field(min_length=1)


def create_app() -> FastAPI:
    """Tạo app đọc cấu hình tại thời điểm gọi, tiện cho test ASGI."""
    api_key = os.getenv("FAKE_EKYC_API_KEY", "fake-local-key")
    dev_mode = os.getenv("FAKE_EKYC_DEV_MODE", "true").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    default_scenario = os.getenv("FAKE_EKYC_SCENARIO", "").strip().lower()
    slow_seconds = float(os.getenv("FAKE_EKYC_SLOW_SECONDS", "0.2"))
    retry_after = os.getenv("FAKE_EKYC_RETRY_AFTER_SECONDS", "1")

    application = FastAPI(title="RideHub Fake eKYC Vendor (MÔ PHỎNG)")

    @application.exception_handler(RequestValidationError)
    async def validation_error(_: Request, __: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={"simulated": True, "provider_name": PROVIDER_NAME, "error": "bad_request"},
        )

    def meta(request: Request, started: float) -> dict[str, object]:
        return {
            "provider_name": PROVIDER_NAME,
            "simulated": True,
            "trace_id": request.headers.get("x-request-id") or token_hex(8),
            "duration_ms": int(max(0.0, time.perf_counter() - started) * 1000),
        }

    def error_response(
        request: Request,
        started: float,
        status: int,
        scenario: str,
        *,
        headers: dict[str, str] | None = None,
    ) -> JSONResponse:
        payload: dict[str, object] = {
            **meta(request, started),
            "error": scenario,
        }
        return JSONResponse(status_code=status, content=payload, headers=headers)

    def authorized(request: Request, started: float) -> JSONResponse | None:
        if not compare_digest(request.headers.get("x-api-key", ""), api_key):
            return error_response(request, started, 401, "auth_error")
        return None

    def scenario_for(
        request: Request, endpoint_default: str, allowed: set[str]
    ) -> str:
        chosen = endpoint_default
        if dev_mode:
            header = request.headers.get(FAKE_SCENARIO_HEADER, "").strip().lower()
            chosen = header or default_scenario or endpoint_default
        if chosen in GENERIC_SCENARIOS:
            return chosen
        return chosen if chosen in allowed else endpoint_default

    async def apply_generic(
        request: Request, started: float, scenario: str
    ) -> JSONResponse | None:
        if scenario == "slow":
            await asyncio.sleep(max(0.0, slow_seconds))
            return None
        if scenario == "timeout":
            return error_response(request, started, 408, "timeout")
        if scenario == "error_500":
            return error_response(request, started, 500, "error_500")
        if scenario == "rate_limited":
            return error_response(
                request, started, 429, "rate_limited", headers={"Retry-After": retry_after}
            )
        if scenario == "quota_exceeded":
            return error_response(
                request,
                started,
                429,
                "quota_exceeded",
                headers={"X-Vendor-Error": "quota_exceeded", "Retry-After": retry_after},
            )
        if scenario == "auth_error":
            return error_response(request, started, 401, "auth_error")
        if scenario == "malformed":
            # Cố tình sai kiểu DTO để kiểm tra phân tích nghiêm ngặt.
            return JSONResponse(
                status_code=200,
                content={
                    "provider_name": 123,
                    "simulated": True,
                    "trace_id": request.headers.get("x-request-id") or token_hex(8),
                    "duration_ms": 0,
                },
            )
        return None

    @application.get(NeutralJsonAdapter.HEALTH_PATH)
    async def health(request: Request) -> JSONResponse:
        started = time.perf_counter()
        denied = authorized(request, started)
        if denied:
            return denied
        scenario = scenario_for(request, "ok", set())
        generic = await apply_generic(request, started, scenario)
        if generic:
            return generic
        payload = {
            **meta(request, started),
            "status": VendorHealthStatus.OK.value,
            "message": "Mô phỏng, không phải dịch vụ nhận diện thật.",
        }
        return JSONResponse(content=payload)

    @application.post(NeutralJsonAdapter.EXTRACT_PATH)
    async def extract(request: Request) -> JSONResponse:
        started = time.perf_counter()
        denied = authorized(request, started)
        if denied:
            return denied
        try:
            ExtractRequest.model_validate(await request.json())
        except (ValueError, TypeError):
            return error_response(request, started, 422, "bad_request")
        scenario = scenario_for(request, "extract_ok", set())
        generic = await apply_generic(request, started, scenario)
        if generic:
            return generic
        if scenario == "slow":
            scenario = "extract_ok"
        payload: dict[str, object] = {
            **meta(request, started),
            "document_number": {"value": "*****0001", "confidence": 0.8},
            "full_name": {"value": "NGUYEN VAN A", "confidence": 0.7},
            "date_of_birth": {"value": "2000-01-01", "confidence": 0.6},
            "issued_date": {"value": "2021-01-01", "confidence": 0.6},
            "expiry_date": {"value": "2031-01-01", "confidence": 0.6},
            "gender": {"value": "nam", "confidence": 0.5},
            "address": {"value": "Dia chi mo phong", "confidence": 0.4},
        }
        return JSONResponse(content=payload)

    @application.post(NeutralJsonAdapter.COMPARE_PATH)
    async def compare(request: Request) -> JSONResponse:
        started = time.perf_counter()
        denied = authorized(request, started)
        if denied:
            return denied
        try:
            CompareRequest.model_validate(await request.json())
        except (ValueError, TypeError):
            return error_response(request, started, 422, "bad_request")
        scenario = scenario_for(
            request, "match_high", {"match_high", "match_low", "no_face"}
        )
        generic = await apply_generic(request, started, scenario)
        if generic:
            return generic
        if scenario == "slow":
            scenario = "match_high"
        score = 0.93 if scenario == "match_high" else 0.21
        flags = [] if scenario != "no_face" else ["no_face_detected"]
        note = (
            "Khong thay khuon mat tren anh CCCD."
            if scenario == "no_face"
            else "Diem so mo phong, chua hieu chinh."
        )
        payload: dict[str, object] = {
            **meta(request, started),
            "score": None if scenario == "no_face" else score,
            "quality_flags": flags,
            "note": note,
        }
        return JSONResponse(content=payload)

    @application.post(NeutralJsonAdapter.LIVENESS_PATH)
    async def liveness(request: Request) -> JSONResponse:
        started = time.perf_counter()
        denied = authorized(request, started)
        if denied:
            return denied
        try:
            LivenessRequest.model_validate(await request.json())
        except (ValueError, TypeError):
            return error_response(request, started, 422, "bad_request")
        scenario = scenario_for(
            request,
            LivenessOutcome.PASSED.value,
            {"liveness_pass", "liveness_fail", "liveness_unknown", "no_face"},
        )
        generic = await apply_generic(request, started, scenario)
        if generic:
            return generic
        if scenario == "slow":
            scenario = "liveness_pass"
        outcome_map = {
            "liveness_pass": LivenessOutcome.PASSED.value,
            "liveness_fail": LivenessOutcome.FAILED.value,
            "liveness_unknown": LivenessOutcome.UNKNOWN.value,
        }
        outcome = (
            LivenessOutcome.UNKNOWN.value
            if scenario == "no_face"
            else outcome_map.get(scenario, LivenessOutcome.UNKNOWN.value)
        )
        payload: dict[str, object] = {
            **meta(request, started),
            "outcome": outcome,
            "score": None,
            "reasons": ["ket qua mo phong, khong phai chong gia mao that."],
        }
        return JSONResponse(content=payload)

    return application


app = create_app()
