"""Bộ chuyển đổi trung lập, dùng trực tiếp với nhà cung cấp mô phỏng.

Các đường dẫn dưới đây là của HỢP ĐỒNG TRUNG LẬP do RideHub định nghĩa, không phải
đường dẫn của nhà cung cấp thương mại nào. Khi có hợp đồng thật, viết lớp ánh xạ
mới theo TEMPLATE_vendor.py; không sửa nghiệp vụ KYC.
"""
import base64
import json
from typing import Sequence

from app.services.ekyc.adapters.base import AdapterRequest, parse_strict
from app.services.ekyc.contract import (
    FaceMatchResult,
    IdCardExtraction,
    LivenessResult,
    VendorHealth,
)
from app.services.ekyc.errors import VendorBadRequest


class NeutralJsonAdapter:
    """Ánh xạ trực tiếp: JSON, ảnh dạng base64, DTO theo hợp đồng trung lập."""

    name = "neutral_json"
    simulated = True

    EXTRACT_PATH = "/v1/ekyc/id-card/extract"
    COMPARE_PATH = "/v1/ekyc/faces/compare"
    LIVENESS_PATH = "/v1/ekyc/liveness/check"
    HEALTH_PATH = "/health"

    @staticmethod
    def _encode(image: bytes) -> str:
        if not isinstance(image, (bytes, bytearray)) or not image:
            raise VendorBadRequest()
        return base64.b64encode(bytes(image)).decode("ascii")

    def extract_request(self, front: bytes, back: bytes) -> AdapterRequest:
        # Chỉ gửi 2 mặt CCCD; không gửi họ tên/ngày sinh vì hợp đồng không cần.
        body = {
            "front_image": self._encode(front),
            "back_image": self._encode(back),
        }
        return AdapterRequest(self.EXTRACT_PATH, json.dumps(body).encode("utf-8"))

    def compare_request(self, id_face: bytes, selfie: bytes) -> AdapterRequest:
        body = {
            "id_face": self._encode(id_face),
            "selfie": self._encode(selfie),
        }
        return AdapterRequest(self.COMPARE_PATH, json.dumps(body).encode("utf-8"))

    def liveness_request(
        self, frames: Sequence[bytes], steps: Sequence[str]
    ) -> AdapterRequest:
        if not frames or not steps:
            raise VendorBadRequest()
        body = {
            "frames": [self._encode(frame) for frame in frames],
            "steps": list(steps),
        }
        return AdapterRequest(self.LIVENESS_PATH, json.dumps(body).encode("utf-8"))

    def health_request(self) -> AdapterRequest:
        return AdapterRequest(self.HEALTH_PATH, b"", method="GET")

    def parse_extraction(self, body: bytes, trace_id: str) -> IdCardExtraction:
        result = parse_strict(body, IdCardExtraction, trace_id)
        assert isinstance(result, IdCardExtraction)
        return result

    def parse_match(self, body: bytes, trace_id: str) -> FaceMatchResult:
        result = parse_strict(body, FaceMatchResult, trace_id)
        assert isinstance(result, FaceMatchResult)
        return result

    def parse_liveness(self, body: bytes, trace_id: str) -> LivenessResult:
        result = parse_strict(body, LivenessResult, trace_id)
        assert isinstance(result, LivenessResult)
        return result

    def parse_health(self, body: bytes, trace_id: str) -> VendorHealth:
        result = parse_strict(body, VendorHealth, trace_id)
        assert isinstance(result, VendorHealth)
        return result
