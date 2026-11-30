"""Kiểm tra bộ che dữ liệu: log eKYC không chứa khóa API, ảnh hay số CCCD."""
import json
import logging

import pytest

from app.services.ekyc.redaction import log_vendor_event, redact_fields, redact_text

SECRET = "khoa-api-bi-mat-999999"
IMAGE = "data:image/jpeg;base64," + "QUJD" * 40
ID_NUMBER = "123456789012"


def test_che_khoa_va_thong_tin_nhay_cam_trong_chuoi() -> None:
    text = f"api_key={SECRET} image={IMAGE} cccd={ID_NUMBER}"
    result = redact_text(text, secrets=(SECRET,))
    assert SECRET not in result
    assert "QUJD" not in result
    assert ID_NUMBER not in result
    assert "REDACTED" in result


def test_bo_hoan_toan_field_nhay_cam() -> None:
    safe = redact_fields(
        {
            "api_key": SECRET,
            "authorization": "Bearer abc",
            "front_image": IMAGE,
            "document_number": ID_NUMBER,
            "full_name": "Nguyễn Văn A",
            "date_of_birth": "2000-01-01",
            "trace_id": "trace-1234abcd",
            "duration_ms": 12,
            "nested": {"api_key": SECRET, "safe": "ok"},
        },
        secrets=(SECRET,),
    )
    assert set(safe) == {"trace_id", "duration_ms", "nested"}
    assert safe["nested"] == {"safe": "ok"}
    assert SECRET not in json.dumps(safe, ensure_ascii=False)


def test_log_vendor_event_khong_lo_du_lieu_vao_caplog(
    caplog: pytest.LogCaptureFixture,
) -> None:
    logger = logging.getLogger("ridehub.ekyc.vendor")
    with caplog.at_level(logging.INFO, logger=logger.name):
        log_vendor_event(
            logger,
            "vendor_call",
            secrets=(SECRET,),
            api_key=SECRET,
            operation="compare_faces",
            trace_id="trace-abc",
            status="error",
            error_code="VENDOR_TIMEOUT",
            note=f"cccd={ID_NUMBER} {IMAGE}",
            raw_image=b"anh-nhi-phan",
        )
    message = caplog.text
    assert "vendor_call" in message
    assert SECRET not in message
    assert ID_NUMBER not in message
    assert "QUJD" not in message
    assert "anh-nhi-phan" not in message
    payload = json.loads(caplog.records[0].getMessage())
    assert payload["operation"] == "compare_faces"
    assert payload["trace_id"] == "trace-abc"
