"""Ranh giới giữa bộ chuyển đổi HTTP và lớp ánh xạ của từng nhà cung cấp."""
from dataclasses import dataclass, field
from typing import Protocol, Sequence

from pydantic import BaseModel, ValidationError

from app.services.ekyc.contract import (
    FaceMatchResult,
    IdCardExtraction,
    LivenessResult,
    VendorHealth,
)
from app.services.ekyc.errors import VendorUnexpectedResponse


@dataclass(frozen=True)
class AdapterRequest:
    """Yêu cầu đã được ánh xạ: chỉ chứa ảnh cần thiết, không có thông tin cá nhân."""

    path: str
    body: bytes
    method: str = "POST"
    headers: dict[str, str] = field(default_factory=dict)


class EkycVendorAdapter(Protocol):
    """Lớp ánh xạ tùy nhà cung cấp; nghiệp vụ KYC không gọi trực tiếp."""

    name: str
    simulated: bool

    def extract_request(self, front: bytes, back: bytes) -> AdapterRequest: ...

    def compare_request(self, id_face: bytes, selfie: bytes) -> AdapterRequest: ...

    def liveness_request(
        self, frames: Sequence[bytes], steps: Sequence[str]
    ) -> AdapterRequest: ...

    def health_request(self) -> AdapterRequest: ...

    def parse_extraction(self, body: bytes, trace_id: str) -> IdCardExtraction: ...

    def parse_match(self, body: bytes, trace_id: str) -> FaceMatchResult: ...

    def parse_liveness(self, body: bytes, trace_id: str) -> LivenessResult: ...

    def parse_health(self, body: bytes, trace_id: str) -> VendorHealth: ...


def parse_strict(body: bytes, model: type[BaseModel], trace_id: str) -> BaseModel:
    """Parse nghiêm ngặt; mọi sai cấu trúc đều thành VendorUnexpectedResponse."""
    try:
        return model.model_validate_json(body)
    except (ValidationError, ValueError):
        # Không đưa nội dung phản hồi vào thông báo lỗi để tránh lọt ảnh/số CCCD.
        raise VendorUnexpectedResponse(trace_id=trace_id) from None
