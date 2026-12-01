"""Đăng ký bộ chuyển đổi. Chỉ các lớp đã được kiểm tra hợp đồng mới được đăng ký."""
from app.services.ekyc.adapters.base import EkycVendorAdapter
from app.services.ekyc.adapters.neutral_json import NeutralJsonAdapter

_REGISTRY: dict[str, type[EkycVendorAdapter]] = {
    NeutralJsonAdapter.name: NeutralJsonAdapter,
}


def build_adapter(name: str) -> EkycVendorAdapter:
    """Tạo adapter theo tên; lỗi cấu hình không lộ khóa hay dữ liệu cá nhân."""
    adapter_class = _REGISTRY.get((name or "").strip().lower())
    if adapter_class is None:
        raise ValueError("Không tìm thấy bộ chuyển đổi eKYC đã cấu hình.")
    return adapter_class()
