"""Kiểm tra DTO hợp đồng trung lập: nghiêm ngặt, thiếu/sai kiểu, cấu trúc lạ."""
from typing import Sequence

import pytest
from pydantic import ValidationError

from app.services.ekyc.contract import (
    EkycVendorClient,
    ExtractedField,
    FaceMatchResult,
    IdCardExtraction,
    LivenessOutcome,
    LivenessResult,
    VendorHealth,
    VendorHealthStatus,
)


def metadata(**overrides: object) -> dict[str, object]:
    data: dict[str, object] = {
        "provider_name": "fake-local",
        "simulated": True,
        "trace_id": "trace-001",
        "duration_ms": 12,
    }
    data.update(overrides)
    return data


class _Client:
    def extract_id_card(self, front: bytes, back: bytes) -> IdCardExtraction:
        raise NotImplementedError

    def compare_faces(self, id_face: bytes, selfie: bytes) -> FaceMatchResult:
        raise NotImplementedError

    def check_liveness(self, frames: Sequence[bytes], steps: Sequence[str]) -> LivenessResult:
        raise NotImplementedError

    def health(self) -> VendorHealth:
        raise NotImplementedError


def test_face_match_result_chap_nhan_diem_va_truong_tuy_chon() -> None:
    result = FaceMatchResult.model_validate(
        metadata(score=0.87, quality_flags=["sharp", "sharp"], note="nhà cung cấp báo khớp")
    )
    assert result.score == 0.87
    assert result.quality_flags == ["sharp"]
    assert result.simulated is True
    assert result.duration_ms == 12
    assert result.trace_id == "trace-001"


def test_dto_tu_choi_thieu_truong_bat_buoc() -> None:
    with pytest.raises(ValidationError) as exc:
        FaceMatchResult.model_validate({"simulated": True, "trace_id": "t", "duration_ms": 0})
    assert "provider_name" in str(exc.value)


def test_dto_tu_choi_sai_kieu_va_gia_tri_ngoai_doan() -> None:
    for payload in (
        metadata(score="0.8"),
        metadata(score=1.2),
        metadata(score=-0.1),
        metadata(quality_flags=["ok", ""]),
        metadata(duration_ms="12"),
    ):
        with pytest.raises(ValidationError):
            FaceMatchResult.model_validate(payload)


def test_dto_tu_choi_truong_la() -> None:
    with pytest.raises(ValidationError) as exc:
        FaceMatchResult.model_validate(metadata(approved=True))
    assert "Extra inputs are not permitted" in str(exc.value)


def test_liveness_chi_nhan_ba_outcome() -> None:
    for outcome in LivenessOutcome:
        result = LivenessResult.model_validate(metadata(outcome=outcome.value, reasons=["motion"]))
        assert result.outcome is outcome
    with pytest.raises(ValidationError):
        LivenessResult.model_validate(metadata(outcome="verified"))


def test_trich_xuat_cccd_moi_truong_deu_co_do_tin_cay_tuy_chon() -> None:
    extraction = IdCardExtraction.model_validate(
        metadata(
            document_number={"value": "*****123", "confidence": 0.7},
            full_name={"confidence": 0.4},
        )
    )
    assert extraction.document_number.value == "*****123"
    assert extraction.document_number.confidence == 0.7
    assert extraction.full_name.value is None
    assert extraction.address == ExtractedField()
    with pytest.raises(ValidationError):
        ExtractedField.model_validate({"value": "abc", "confidence": 1.5})
    with pytest.raises(ValidationError):
        ExtractedField.model_validate({"value": 123})


def test_health_dto_va_protocol() -> None:
    health = VendorHealth.model_validate(metadata(status="ok"))
    assert health.status is VendorHealthStatus.OK
    assert isinstance(_Client(), EkycVendorClient)

    class _ThieuPhuongThuc:
        def health(self) -> VendorHealth:
            return health

    assert not isinstance(_ThieuPhuongThuc(), EkycVendorClient)
