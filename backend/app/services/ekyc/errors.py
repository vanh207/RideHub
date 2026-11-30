"""Phân loại lỗi nhà cung cấp và bảng ánh xạ sang hành vi eKYC.

Nguyên tắc: mọi lỗi đều rơi về ``ManualProvider``, KHÔNG chặn người nộp hồ sơ và
KHÔNG tự duyệt/từ chối. Thông điệp là hằng số tiếng Việt, không nhận chuỗi tùy ý
từ phản hồi bên ngoài để tránh lọt khóa API, ảnh hay số CCCD vào log/API.
"""
from enum import Enum
from typing import Optional


class VendorErrorCode(str, Enum):
    TIMEOUT = "VENDOR_TIMEOUT"
    UNAVAILABLE = "VENDOR_UNAVAILABLE"
    AUTH = "VENDOR_AUTH_ERROR"
    BAD_REQUEST = "VENDOR_BAD_REQUEST"
    RATE_LIMITED = "VENDOR_RATE_LIMITED"
    QUOTA_EXCEEDED = "VENDOR_QUOTA_EXCEEDED"
    UNEXPECTED_RESPONSE = "VENDOR_UNEXPECTED_RESPONSE"


FLAG_VENDOR_UNAVAILABLE = "vendor_unavailable"
FLAG_VENDOR_BAD_RESPONSE = "vendor_bad_response"
FLAG_VENDOR_RATE_LIMITED = "vendor_rate_limited"


class VendorError(Exception):
    """Lỗi an toàn khi gửi cho luồng nghiệp vụ: đã được che dữ liệu nhạy cảm."""

    code: VendorErrorCode = VendorErrorCode.UNAVAILABLE
    flag: str = FLAG_VENDOR_UNAVAILABLE
    message: str = "Nhà cung cấp báo không thể xử lý; hồ sơ chuyển sang duyệt thủ công."

    def __init__(
        self,
        *,
        trace_id: Optional[str] = None,
        http_status: Optional[int] = None,
        retry_after_seconds: Optional[float] = None,
    ) -> None:
        self.trace_id = trace_id
        self.http_status = http_status
        self.retry_after_seconds = retry_after_seconds
        super().__init__(self.message)

    def safe_details(self) -> dict[str, object]:
        """Chỉ trả mã máy, không có dữ liệu cá nhân hay bí mật."""
        details: dict[str, object] = {
            "code": self.code.value,
            "flag": self.flag,
            "trace_id": self.trace_id,
        }
        if self.http_status is not None:
            details["http_status"] = self.http_status
        if self.retry_after_seconds is not None:
            details["retry_after_seconds"] = self.retry_after_seconds
        return details


class VendorTimeout(VendorError):
    code = VendorErrorCode.TIMEOUT
    message = "Nhà cung cấp phản hồi quá chậm; hồ sơ chuyển sang duyệt thủ công."


class VendorUnavailable(VendorError):
    code = VendorErrorCode.UNAVAILABLE
    message = "Nhà cung cấp hiện không sẵn sàng; hồ sơ chuyển sang duyệt thủ công."


class VendorAuthError(VendorError):
    code = VendorErrorCode.AUTH
    message = "Thông tin xác thực với nhà cung cấp không hợp lệ; hồ sơ chuyển sang duyệt thủ công."


class VendorBadRequest(VendorError):
    code = VendorErrorCode.BAD_REQUEST
    flag = FLAG_VENDOR_BAD_RESPONSE
    message = "Nhà cung cấp từ chối yêu cầu; hồ sơ chuyển sang duyệt thủ công."


class VendorRateLimited(VendorError):
    code = VendorErrorCode.RATE_LIMITED
    flag = FLAG_VENDOR_RATE_LIMITED
    message = "Nhà cung cấp báo quá tải; hồ sơ chuyển sang duyệt thủ công."


class VendorQuotaExceeded(VendorError):
    code = VendorErrorCode.QUOTA_EXCEEDED
    message = "Nhà cung cấp báo hết hạn mức; hồ sơ chuyển sang duyệt thủ công."


class VendorUnexpectedResponse(VendorError):
    code = VendorErrorCode.UNEXPECTED_RESPONSE
    flag = FLAG_VENDOR_BAD_RESPONSE
    message = "Phản hồi của nhà cung cấp sai hợp đồng; hồ sơ chuyển sang duyệt thủ công."


VENDOR_ERROR_CLASSES: tuple[type[VendorError], ...] = (
    VendorTimeout,
    VendorUnavailable,
    VendorAuthError,
    VendorBadRequest,
    VendorRateLimited,
    VendorQuotaExceeded,
    VendorUnexpectedResponse,
)


# Bảng ánh xạ duy nhất: lỗi -> cờ cho admin. Mọi dòng đều có fallback manual,
# không chặn người dùng và không tự động phê duyệt/từ chối.
VENDOR_ERROR_POLICY: dict[VendorErrorCode, dict[str, object]] = {
    VendorErrorCode.TIMEOUT: {
        "flags": (FLAG_VENDOR_UNAVAILABLE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.UNAVAILABLE: {
        "flags": (FLAG_VENDOR_UNAVAILABLE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.AUTH: {
        "flags": (FLAG_VENDOR_UNAVAILABLE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.BAD_REQUEST: {
        "flags": (FLAG_VENDOR_BAD_RESPONSE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.RATE_LIMITED: {
        "flags": (FLAG_VENDOR_RATE_LIMITED, FLAG_VENDOR_UNAVAILABLE),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.QUOTA_EXCEEDED: {
        "flags": (FLAG_VENDOR_UNAVAILABLE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
    VendorErrorCode.UNEXPECTED_RESPONSE: {
        "flags": (FLAG_VENDOR_BAD_RESPONSE,),
        "fallback": "manual",
        "block_user": False,
        "auto_decide": False,
    },
}


def flags_for_vendor_error(error: VendorError) -> list[str]:
    """Trả danh sách cờ đã sắp xếp, dùng để gắn vào hồ sơ chờ admin."""
    policy = VENDOR_ERROR_POLICY.get(error.code)
    if policy is None:
        return [FLAG_VENDOR_UNAVAILABLE]
    return sorted(set(policy["flags"]))  # type: ignore[arg-type]
