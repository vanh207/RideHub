"""Hợp đồng trung lập của RideHub cho nhà cung cấp eKYC.

Các DTO ở đây là ranh giới giữa nghiệp vụ KYC và bên ngoài. Không có đường dẫn,
định dạng hay tên trường của nhà cung cấp thật nào được nhúng vào module này.
Mọi câu trả lời đều mang thông tin "nhà cung cấp báo ...", không phải mệnh lệnh
duyệt/từ chối. Dùng ``extra="forbid"`` và ``strict=True`` để sai cấu trúc bị từ chối.
"""
from enum import Enum
from typing import Optional, Protocol, Sequence, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field, field_validator


VENDOR_ERROR_HEADER = "x-vendor-error"
"""Header trung lập để nhà cung cấp báo mã lỗi không thể suy từ HTTP status."""

FAKE_SCENARIO_HEADER = "x-fake-scenario"
"""Chỉ dùng cho nhà cung cấp mô phỏng ở dev/test."""


class LivenessOutcome(str, Enum):
    """Ba kết quả được phép; ``unknown`` không được hiểu là thất bại."""

    PASSED = "passed"
    FAILED = "failed"
    UNKNOWN = "unknown"


class VendorHealthStatus(str, Enum):
    OK = "ok"
    DEGRADED = "degraded"
    UNAVAILABLE = "unavailable"


class _StrictModel(BaseModel):
    """Cha chung: không nhận trường lạ, không ép kiểu ngầm."""

    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)

    @staticmethod
    def _validate_text_list(values: list[str]) -> list[str]:
        if any(not isinstance(value, str) or not value.strip() for value in values):
            raise ValueError("Danh sách không được chứa chuỗi rỗng.")
        return sorted(set(values))


class VendorResponseMetadata(_StrictModel):
    """Thông tin quan sát được của mọi phản hồi (không chứa dữ liệu cá nhân)."""

    provider_name: str = Field(min_length=1, max_length=80)
    simulated: bool
    trace_id: str = Field(min_length=1, max_length=80)
    duration_ms: int = Field(ge=0, le=600_000)


class ExtractedField(_StrictModel):
    """Một trường được trích xuất kèm độ tin cậy; cả giá trị và độ tin cậy đều tùy chọn."""

    value: Optional[str] = Field(default=None, max_length=300)
    confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)


class IdCardExtraction(VendorResponseMetadata):
    """Thông tin đọc được từ ảnh CCCD. Ngày dùng chuỗi ISO ``YYYY-MM-DD``."""

    document_number: ExtractedField = Field(default_factory=ExtractedField)
    full_name: ExtractedField = Field(default_factory=ExtractedField)
    date_of_birth: ExtractedField = Field(default_factory=ExtractedField)
    issued_date: ExtractedField = Field(default_factory=ExtractedField)
    expiry_date: ExtractedField = Field(default_factory=ExtractedField)
    gender: ExtractedField = Field(default_factory=ExtractedField)
    address: ExtractedField = Field(default_factory=ExtractedField)


class FaceMatchResult(VendorResponseMetadata):
    """Điểm so khớp 0..1 hoặc None; chỉ là thông tin tham khảo."

    score=None nghĩa là nhà cung cấp không chấm điểm. Không được tự duyệt/từ chối.
    """

    score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    quality_flags: list[str] = Field(default_factory=list)
    note: Optional[str] = Field(default=None, max_length=500)

    @field_validator("quality_flags")
    @classmethod
    def validate_quality_flags(cls, values: list[str]) -> list[str]:
        return cls._validate_text_list(values)


class LivenessResult(VendorResponseMetadata):
    """Kết quả liveness do nhà cung cấp báo, kèm lý do (không chứa ảnh)."""

    outcome: LivenessOutcome
    score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    reasons: list[str] = Field(default_factory=list)

    @field_validator("outcome", mode="before")
    @classmethod
    def parse_outcome(cls, value: object) -> object:
        """Chấp nhận chuỗi JSON hợp lệ; giá trị lạ vẫn bị strict mode từ chối."""
        if isinstance(value, str):
            try:
                return LivenessOutcome(value)
            except ValueError:
                return value
        return value

    @field_validator("reasons")
    @classmethod
    def validate_reasons(cls, values: list[str]) -> list[str]:
        return cls._validate_text_list(values)


class VendorHealth(VendorResponseMetadata):
    """Trạng thái sẵn sàng của nhà cung cấp, dùng cho ``provider-status``."""

    status: VendorHealthStatus
    message: Optional[str] = Field(default=None, max_length=500)

    @field_validator("status", mode="before")
    @classmethod
    def parse_status(cls, value: object) -> object:
        if isinstance(value, str):
            try:
                return VendorHealthStatus(value)
            except ValueError:
                return value
        return value


@runtime_checkable
class EkycVendorClient(Protocol):
    """Cổng duy nhất mà bộ chuyển đổi phải cài đặt.

    Ảnh được truyền dưới dạng ``bytes`` (không truyền đường dẫn máy). ``steps`` là
    các bước thử thách do server sinh; luồng hiện tại chỉ có một bước/selfie.
    """

    def extract_id_card(self, front: bytes, back: bytes) -> IdCardExtraction: ...

    def compare_faces(self, id_face: bytes, selfie: bytes) -> FaceMatchResult: ...

    def check_liveness(self, frames: Sequence[bytes], steps: Sequence[str]) -> LivenessResult: ...

    def health(self) -> VendorHealth: ...
