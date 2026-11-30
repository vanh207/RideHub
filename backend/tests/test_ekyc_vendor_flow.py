"""Lát 4 và Lát 8: nối vendor/local_ml vào luồng KYC và kiểm soát fallback."""
from io import BytesIO
from types import SimpleNamespace
from typing import Sequence

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, settings
from app.core.dependencies import get_current_admin, get_current_user
from app.core.kyc_errors import KycBusinessError, kyc_business_error_handler
from app.db.session import Base, get_db
from app.models.user import User
from app.routers import admin_reviews, kyc
from app.services import kyc_service
from app.services.ekyc.contract import (
    FaceMatchResult,
    LivenessOutcome,
    LivenessResult,
    VendorHealth,
    VendorHealthStatus,
)
from app.services.ekyc.errors import FLAG_VENDOR_UNAVAILABLE, VendorTimeout
from app.services.ekyc.local_provider import LocalFaceProvider, LocalFaceScore
from app.services.kyc_file_store import LocalKycFileStore
from app.services.kyc_provider import (
    ManualProvider,
    VendorBackedProvider,
    create_kyc_provider,
    describe_kyc_provider,
)

CONSENT = {
    "consent_text": "Tôi đồng ý xử lý dữ liệu sinh trắc học để xác thực danh tính.",
    "consent_version": "2026-11-v1",
    "document_number": "001230000777",
    "full_name": "Nguyễn Văn A",
    "date_of_birth": "1990-01-01",
    "issued_date": "2020-01-01",
    "expiry_date": "2030-01-01",
    "gender": "nam",
    "address": "Đà Nẵng",
}
LOCAL_VENDOR = "http://127.0.0.1:8791"
SECRET = "khoa-bi-mat-khong-duoc-len-log"


class MemoryStore:
    def read(self, path: str) -> bytes:
        return f"anh:{path}".encode()


class FakeLocalScorer:
    backend = "fake-local"

    def __init__(self) -> None:
        self.trace_id = "local-trace-1"
        self.score: object = 0.81
        self.fail = False

    def match(self, id_face: bytes, selfie: bytes) -> LocalFaceScore:
        if self.fail:
            raise RuntimeError("boom")
        return LocalFaceScore(
            score=self.score,
            quality_flags=("local_ok", "bad flag"),
            trace_id=self.trace_id,
            face_count=1,
        )

    def detect(self, image: bytes) -> int:
        return 1


class FakeVendorClient:
    name = "fake-test"

    def __init__(self, *, fail: bool = False, outcome: LivenessOutcome = LivenessOutcome.PASSED):
        self.fail = fail
        self.outcome = outcome
        self.match_trace = "trace-1"

    def extract_id_card(self, front: bytes, back: bytes) -> object:
        raise AssertionError("Luồng hiện tại không gọi trích xuất CCCD.")

    def compare_faces(self, id_face: bytes, selfie: bytes) -> FaceMatchResult:
        if self.fail:
            raise VendorTimeout(trace_id="trace-fail", http_status=408)
        return FaceMatchResult(
            provider_name=self.name,
            simulated=True,
            trace_id=self.match_trace,
            duration_ms=0,
            score=0.91,
            quality_flags=["ok_flag", "<script>alert(1)</script>"],
            note=None,
        )

    def check_liveness(self, frames: Sequence[bytes], steps: Sequence[str]) -> LivenessResult:
        return LivenessResult(
            provider_name=self.name,
            simulated=True,
            trace_id="trace-liveness",
            duration_ms=0,
            outcome=self.outcome,
            reasons=["ok_reason", "bad reason!"],
        )

    def health(self) -> VendorHealth:
        return VendorHealth(
            provider_name=self.name,
            simulated=True,
            trace_id="trace-health",
            duration_ms=0,
            status=VendorHealthStatus.OK,
        )

    def status(self) -> dict[str, object]:
        return {
            "provider": self.name,
            "adapter": "neutral_json",
            "base_url": LOCAL_VENDOR,
            "simulated": True,
            "circuit": {"state": "closed"},
            "metrics": {},
        }


def config(**overrides: object) -> Settings:
    return Settings(_env_file=None, **overrides)


def image_bytes(width: int, height: int) -> bytes:
    output = BytesIO()
    Image.new("RGB", (width, height), "white").save(output, format="JPEG")
    return output.getvalue()


def test_vendor_http_without_credentials_falls_back_to_manual() -> None:
    provider = create_kyc_provider(settings_obj=config(KYC_FACE_PROVIDER="vendor_http"))
    assert isinstance(provider, ManualProvider)
    result = provider.compare("front.jpg", "selfie.jpg")
    assert result.score is None
    assert "vendor_config_incomplete" in result.flags
    assert result.fallback_reason == "vendor_config_incomplete"


def test_non_local_vendor_is_blocked_without_data_sharing_confirmation() -> None:
    base = config(
        KYC_FACE_PROVIDER="vendor_http",
        KYC_VENDOR_BASE_URL="https://vendor.example",
        KYC_VENDOR_API_KEY=SECRET,
    )
    provider = create_kyc_provider(settings_obj=base)
    assert isinstance(provider, ManualProvider)
    assert provider.fallback_reason == "vendor_sharing_not_confirmed"

    confirmed = config(
        KYC_FACE_PROVIDER="vendor_http",
        KYC_VENDOR_BASE_URL="https://vendor.example",
        KYC_VENDOR_API_KEY=SECRET,
        KYC_VENDOR_DATA_SHARING_CONFIRMED=True,
    )
    assert isinstance(create_kyc_provider(settings_obj=confirmed), VendorBackedProvider)


def test_local_vendor_status_is_simulated_without_secret() -> None:
    info = describe_kyc_provider(
        config(
            KYC_FACE_PROVIDER="vendor_http",
            KYC_VENDOR_BASE_URL=LOCAL_VENDOR,
            KYC_VENDOR_API_KEY=SECRET,
        )
    )
    assert info["provider"] == "vendor_http"
    assert info["simulated"] is True
    assert info["base_url"] == LOCAL_VENDOR
    assert SECRET not in str(info)


def test_vendor_error_falls_back_to_manual_with_safe_flag_and_trace() -> None:
    provider = VendorBackedProvider(FakeVendorClient(fail=True), MemoryStore())
    result = provider.compare("front/a.jpg", "selfie/b.jpg")
    assert result.score is None
    assert result.provider == "manual"
    assert result.vendor_trace_id == "trace-fail"
    assert FLAG_VENDOR_UNAVAILABLE in result.flags
    assert result.fallback_reason == "VENDOR_TIMEOUT"


def test_vendor_flags_are_sanitized_before_reaching_kyc() -> None:
    provider = VendorBackedProvider(FakeVendorClient(), MemoryStore(), simulated=True)
    result = provider.compare("front/a.jpg", "selfie/b.jpg")
    assert "vendor_quality_ok_flag" in result.flags
    assert "script" not in str(result.flags)
    assert result.vendor_trace_id == "trace-1"
    assert result.simulated is True


def test_failed_liveness_is_informational_only() -> None:
    client = FakeVendorClient(outcome=LivenessOutcome.FAILED)
    result = VendorBackedProvider(client, MemoryStore()).check_liveness(
        ["selfie/a.jpg"], "quay-trai"
    )
    assert result.result == "fail"
    assert "vendor_liveness_failed" in result.flags
    assert "manual_review_required" in result.flags


@pytest.fixture()
def kyc_env(tmp_path, monkeypatch):
    store = LocalKycFileStore(root=tmp_path / "private-kyc")
    fake = FakeVendorClient()
    monkeypatch.setattr(settings, "KYC_QR_CHECK_ENABLED", False)
    monkeypatch.setattr(settings, "KYC_MATCH_THRESHOLD", None)
    monkeypatch.setattr(kyc_service, "kyc_file_store", store)
    monkeypatch.setattr(
        kyc_service,
        "create_kyc_provider",
        lambda *args, **kwargs: VendorBackedProvider(fake, store, simulated=True),
    )
    kyc.kyc_rate_limiter.reset()

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    testing_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    Base.metadata.create_all(engine)
    with testing_session() as seed_db:
        seed_db.add(User(id=1, phone="0900000777", status="active"))
        seed_db.commit()

    app = FastAPI()
    app.add_exception_handler(KycBusinessError, kyc_business_error_handler)
    app.include_router(kyc.router, prefix="/api")
    app.include_router(kyc.admin_router, prefix="/api")
    app.include_router(admin_reviews.router, prefix="/api")

    def override_get_db():
        db = testing_session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1, role="customer")
    app.dependency_overrides[get_current_admin] = lambda: SimpleNamespace(id=99, role="admin")

    with TestClient(app) as client:
        yield client, testing_session, app, fake

    app.dependency_overrides.clear()
    engine.dispose()


def finish_kyc_flow(client) -> dict:
    created = client.post("/api/kyc/sessions", json=CONSENT)
    assert created.status_code == 201
    session_data = created.json()
    session_id = session_data["session_id"]

    for kind in ("front", "back"):
        upload = client.post(
            f"/api/kyc/sessions/{session_id}/images/{kind}",
            files={"file": (f"{kind}.jpg", image_bytes(800, 500), "image/jpeg")},
        )
        assert upload.status_code == 201

    selfie = client.post(
        f"/api/kyc/sessions/{session_id}/images/selfie",
        data={"challenge": session_data["challenge"]},
        files={"file": ("selfie.jpg", image_bytes(700, 900), "image/jpeg")},
    )
    assert selfie.status_code == 201

    submitted = client.post(f"/api/kyc/sessions/{session_id}/submit", json={})
    assert submitted.status_code == 201
    return {"session_id": session_id, **submitted.json()}


def test_vendor_result_is_saved_and_visible_to_admin(kyc_env) -> None:
    client, _, _, _ = kyc_env
    result = finish_kyc_flow(client)

    assert result["provider"] == "fake-test"
    assert result["vendor_trace_id"] == "trace-1"
    assert result["vendor_simulated"] is True
    assert "vendor_quality_ok_flag" in result["flags"]
    assert "script" not in str(result["flags"])

    queue = client.get("/api/admin/reviews/queue")
    assert queue.status_code == 200
    customers = queue.json()["data"]["customers"]
    item = next(row for row in customers if row["id"] == result["identity_document_id"])
    assert item["kyc_provider"] == "fake-test"
    assert item["vendor_trace_id"] == "trace-1"
    assert item["vendor_simulated"] is True


def test_admin_reverify_updates_trace_without_deciding(kyc_env) -> None:
    client, _, _, fake = kyc_env
    result = finish_kyc_flow(client)
    fake.match_trace = "trace-2"

    reverify = client.post(f"/api/admin/kyc/{result['session_id']}/reverify")
    assert reverify.status_code == 201
    body = reverify.json()
    assert body["status"] == "SUBMITTED"
    assert body["vendor_trace_id"] == "trace-2"
    assert "admin_reverify" in body["flags"]


def test_provider_status_hides_secret(kyc_env, monkeypatch) -> None:
    client, _, _, _ = kyc_env
    monkeypatch.setattr(settings, "KYC_FACE_PROVIDER", "vendor_http")
    monkeypatch.setattr(settings, "KYC_VENDOR_BASE_URL", LOCAL_VENDOR)
    monkeypatch.setattr(settings, "KYC_VENDOR_API_KEY", SECRET)

    response = client.get("/api/admin/kyc/provider-status")
    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "vendor_http"
    assert body["simulated"] is True
    assert SECRET not in response.text


def test_local_ml_result_is_saved_and_reverified(kyc_env, monkeypatch) -> None:
    client, _, _, _ = kyc_env
    scorer = FakeLocalScorer()
    monkeypatch.setattr(
        kyc_service,
        "create_kyc_provider",
        lambda *args, **kwargs: LocalFaceProvider(
            scorer,
            kyc_service.kyc_file_store,
            model_name="arcface-demo",
            model_sha256="a" * 64,
        ),
    )

    result = finish_kyc_flow(client)
    assert result["provider"] == "local_ml"
    assert result["vendor_trace_id"] == "local-trace-1"
    assert result["vendor_simulated"] is False
    assert "local_ok" in result["flags"]
    assert "local_liveness_not_supported" in result["flags"]
    assert "bad flag" not in result["flags"]

    queue = client.get("/api/admin/reviews/queue")
    assert queue.status_code == 200
    customers = queue.json()["data"]["customers"]
    item = next(row for row in customers if row["id"] == result["identity_document_id"])
    assert item["kyc_provider"] == "local_ml"
    assert item["vendor_trace_id"] == "local-trace-1"

    scorer.trace_id = "local-trace-2"
    reverify = client.post(f"/api/admin/kyc/{result['session_id']}/reverify")
    assert reverify.status_code == 201
    body = reverify.json()
    assert body["status"] == "SUBMITTED"
    assert body["provider"] == "local_ml"
    assert body["vendor_trace_id"] == "local-trace-2"
    assert "admin_reverify" in body["flags"]

    scorer.fail = True
    fallback = client.post(f"/api/admin/kyc/{result['session_id']}/reverify")
    assert fallback.status_code == 201
    body = fallback.json()
    assert body["status"] == "SUBMITTED"
    assert body["provider"] == "manual"
    assert body["match_score"] is None
    assert "local_scorer_error" in body["flags"]
