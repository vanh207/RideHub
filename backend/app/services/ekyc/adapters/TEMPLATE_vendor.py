"""KHUNG cho lớp ánh xạ khi có hợp đồng thật — KHÔNG dùng khi chưa có hợp đồng.

TODO khi có hợp đồng:
1. Điền đường dẫn, tham số và định dạng ảnh THEO TÀI LIỆU ĐƯỢC CẤP, không đoán.
2. Ánh xạ từng trường phản hồi của nhà cung cấp sang DTO trung lập (contract.py).
3. Đảm bảo không đưa khóa API, ảnh hay số CCCD vào exception/log.
4. Viết test hợp đồng với sandbox do nhà cung cấp cấp (không dùng tài khoản thật khi chưa có).

File này cố tình không chứa đường dẫn/định dạng mẫu của bất kỳ nhà cung cấp nào.
"""
from typing import Sequence

from app.services.ekyc.adapters.base import AdapterRequest
from app.services.ekyc.contract import (
    FaceMatchResult,
    IdCardExtraction,
    LivenessResult,
    VendorHealth,
)
from app.services.ekyc.errors import VendorUnavailable


class TemplateVendorAdapter:
    """Bản sao mẫu: mọi phương thức đều chưa sẵn sàng cho production."""

    name = "template_vendor"
    simulated = False

    def _not_ready(self) -> VendorUnavailable:
        return VendorUnavailable()

    def extract_request(self, front: bytes, back: bytes) -> AdapterRequest:
        raise self._not_ready()

    def compare_request(self, id_face: bytes, selfie: bytes) -> AdapterRequest:
        raise self._not_ready()

    def liveness_request(
        self, frames: Sequence[bytes], steps: Sequence[str]
    ) -> AdapterRequest:
        raise self._not_ready()

    def health_request(self) -> AdapterRequest:
        raise self._not_ready()

    def parse_extraction(self, body: bytes, trace_id: str) -> IdCardExtraction:
        raise self._not_ready()

    def parse_match(self, body: bytes, trace_id: str) -> FaceMatchResult:
        raise self._not_ready()

    def parse_liveness(self, body: bytes, trace_id: str) -> LivenessResult:
        raise self._not_ready()

    def parse_health(self, body: bytes, trace_id: str) -> VendorHealth:
        raise self._not_ready()
