"""Kiểm tra bảng ánh xạ lỗi nhà cung cấp -> cờ và hành vi fail-safe."""
import pytest

from app.services.ekyc.errors import (
    FLAG_VENDOR_BAD_RESPONSE,
    FLAG_VENDOR_RATE_LIMITED,
    FLAG_VENDOR_UNAVAILABLE,
    VENDOR_ERROR_CLASSES,
    VENDOR_ERROR_POLICY,
    VendorAuthError,
    VendorBadRequest,
    VendorErrorCode,
    VendorError,
    VendorQuotaExceeded,
    VendorRateLimited,
    VendorTimeout,
    VendorUnexpectedResponse,
    VendorUnavailable,
    flags_for_vendor_error,
)


@pytest.mark.parametrize(
    ("error_class", "expected_flag"),
    [
        (VendorTimeout, FLAG_VENDOR_UNAVAILABLE),
        (VendorUnavailable, FLAG_VENDOR_UNAVAILABLE),
        (VendorAuthError, FLAG_VENDOR_UNAVAILABLE),
        (VendorBadRequest, FLAG_VENDOR_BAD_RESPONSE),
        (VendorRateLimited, FLAG_VENDOR_RATE_LIMITED),
        (VendorQuotaExceeded, FLAG_VENDOR_UNAVAILABLE),
        (VendorUnexpectedResponse, FLAG_VENDOR_BAD_RESPONSE),
    ],
)
def test_moi_loi_co_ma_flag_va_bang_anh_xa(
    error_class: type[VendorError], expected_flag: str
) -> None:
    error = error_class(trace_id="trace-001", http_status=503)
    assert expected_flag in flags_for_vendor_error(error)
    assert error.flag == expected_flag or expected_flag in VENDOR_ERROR_POLICY[error.code]["flags"]
    assert error.code in VENDOR_ERROR_POLICY
    details = error.safe_details()
    assert details["trace_id"] == "trace-001"
    assert "api_key" not in str(details).lower()
    assert "khoa-bi-mat" not in str(error)


def test_bang_anh_xa_phu_toan_bo_ma_loi() -> None:
    assert {error.code for error in VENDOR_ERROR_CLASSES} == set(VENDOR_ERROR_POLICY)
    assert set(VendorErrorCode) == set(VENDOR_ERROR_POLICY)
    for policy in VENDOR_ERROR_POLICY.values():
        assert policy["fallback"] == "manual"
        assert policy["block_user"] is False
        assert policy["auto_decide"] is False


def test_rate_limited_giu_retry_after_va_khong_lo_bi_mat() -> None:
    error = VendorRateLimited(
        trace_id="trace-002", http_status=429, retry_after_seconds=2.5
    )
    assert error.retry_after_seconds == 2.5
    assert error.safe_details()["retry_after_seconds"] == 2.5
    assert "khoa-api" not in str(error.safe_details())


def test_loi_khong_nhan_thong_diep_tuy_y_tu_vendor() -> None:
    with pytest.raises(TypeError):
        VendorUnavailable("khoa-api-bi-mat")


def test_unknown_error_code_ve_unavailable() -> None:
    class _Error(VendorError):
        code = "KHONG_CO_TRONG_BANG"  # type: ignore[assignment]

    assert flags_for_vendor_error(_Error()) == [FLAG_VENDOR_UNAVAILABLE]
