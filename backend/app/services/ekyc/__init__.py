"""Gói hợp đồng eKYC trung lập, không phụ thuộc nhà cung cấp cụ thể."""
from app.services.ekyc.contract import (
    EkycVendorClient,
    ExtractedField,
    FaceMatchResult,
    IdCardExtraction,
    LivenessOutcome,
    LivenessResult,
    VendorHealth,
    VendorHealthStatus,
    VendorResponseMetadata,
)

__all__ = [
    "EkycVendorClient",
    "ExtractedField",
    "FaceMatchResult",
    "IdCardExtraction",
    "LivenessOutcome",
    "LivenessResult",
    "VendorHealth",
    "VendorHealthStatus",
    "VendorResponseMetadata",
]
