"""Kiểm tra provider eKYC: manual/mock/vendor/local_ml và việc bỏ qua điểm client."""
import pytest

from app.core.config import Settings
from app.core.kyc_errors import KycBusinessError, KycErrorCode
from app.services import kyc_file_store as kyc_file_store_module
from app.services import kyc_provider as kyc_provider_module
from app.services.ekyc.local_provider import LocalFaceProvider, LocalFaceScore
from app.services.kyc_provider import (
    FaceVerificationProvider,
    ManualProvider,
    MockProvider,
    VendorProvider,
    create_kyc_provider,
    describe_kyc_provider,
)


class FakeLocalScorer:
    backend = "fake-local"

    def __init__(
        self,
        score: object = 0.73,
        *,
        fail: bool = False,
        flags: tuple[str, ...] = ("local_ok", "bad flag"),
        trace_id: str = "local-trace",
    ) -> None:
        self.score = score
        self.fail = fail
        self.flags = flags
        self.trace_id = trace_id

    def match(self, id_face: bytes, selfie: bytes) -> LocalFaceScore:
        if self.fail:
            raise RuntimeError("boom")
        return LocalFaceScore(
            score=self.score,
            quality_flags=self.flags,
            trace_id=self.trace_id,
            face_count=1,
        )

    def detect(self, image: bytes) -> int:
        return 1


class LocalMemoryStore:
    def read(self, path: str) -> bytes:
        return f"anh:{path}".encode()


def config(**overrides: object) -> Settings:
    return Settings(_env_file=None, **overrides)


def test_manual_provider_never_scores() -> None:
    provider = ManualProvider()
    result = provider.compare("front.jpg", "selfie.jpg")
    assert result.score is None
    assert result.provider == "manual"
    assert "manual_review_required" in result.flags
    assert provider.check_liveness(["a.jpg"], "quay-trai").result == "manual_review"


def test_mock_provider_is_deterministic() -> None:
    provider = MockProvider(score=0.73)
    assert provider.compare("a.jpg", "b.jpg").score == 0.73
    assert provider.detect_face("a.jpg").face_count == 1
    assert provider.check_liveness(["a.jpg"], "challenge").result == "pass"


def test_provider_does_not_accept_client_score() -> None:
    provider: FaceVerificationProvider = MockProvider()
    with pytest.raises(TypeError):
        provider.compare("a.jpg", "b.jpg", score=0.99)


def test_vendor_provider_is_only_a_framework() -> None:
    provider = VendorProvider("https://vendor.example", "khoa-khong-that")
    assert provider.compare("a.jpg", "b.jpg").score is None
    assert "vendor_not_implemented" in provider.compare("a.jpg", "b.jpg").flags
    with pytest.raises(KycBusinessError) as exc:
        VendorProvider("", "")
    assert exc.value.code == KycErrorCode.KYC_VENDOR_CONFIG_INVALID


def test_factory_uses_configuration() -> None:
    assert isinstance(create_kyc_provider(settings_obj=config()), ManualProvider)
    assert isinstance(
        create_kyc_provider(settings_obj=config(KYC_FACE_PROVIDER="mock")),
        MockProvider,
    )
    assert isinstance(
        create_kyc_provider(
            settings_obj=config(
                KYC_FACE_PROVIDER="vendor",
                KYC_VENDOR_BASE_URL="https://vendor.example",
                KYC_VENDOR_API_KEY="khoa-khong-that",
            )
        ),
        VendorProvider,
    )


def test_factory_rejects_unknown_provider() -> None:
    with pytest.raises(KycBusinessError) as exc:
        create_kyc_provider("unknown", settings_obj=config())
    assert exc.value.code == KycErrorCode.KYC_PROVIDER_UNAVAILABLE


def test_local_provider_scores_without_accepting_client_input() -> None:
    provider = LocalFaceProvider(
        FakeLocalScorer(), LocalMemoryStore(), model_sha256="a" * 64
    )
    result = provider.compare("front.jpg", "selfie.jpg")
    assert result.score == 0.73
    assert result.provider == "local_ml"
    assert result.vendor_trace_id == "local-trace"
    assert "manual_review_required" in result.flags
    assert "local_ok" in result.flags
    assert "bad flag" not in result.flags
    assert provider.check_liveness(["a.jpg"], "challenge").result == "manual_review"
    status = provider.status()
    assert "local" in status["model_name"]
    assert status["model_sha256"] == "a" * 12
    assert "path" not in str(status).lower()


def test_local_provider_falls_back_on_invalid_or_failed_score() -> None:
    invalid = LocalFaceProvider(
        FakeLocalScorer(score=2.0), LocalMemoryStore()
    ).compare("a.jpg", "b.jpg")
    assert invalid.score is None
    assert invalid.provider == "manual"
    assert "local_no_score" in invalid.flags

    failed = LocalFaceProvider(
        FakeLocalScorer(fail=True), LocalMemoryStore()
    ).compare("a.jpg", "b.jpg")
    assert failed.score is None
    assert failed.provider == "manual"
    assert "local_scorer_error" in failed.flags


def test_local_factory_falls_back_when_model_is_not_configured() -> None:
    provider = create_kyc_provider(settings_obj=config(KYC_FACE_PROVIDER="local_ml"))
    assert isinstance(provider, ManualProvider)
    assert provider.fallback_reason == "local_config_incomplete"
    info = describe_kyc_provider(config(KYC_FACE_PROVIDER="local_ml"))
    assert info["provider"] == "manual"
    assert info["fallback_reason"] == "local_config_incomplete"
    assert "local_model_unavailable" in info["flags"]


def test_local_factory_rejects_remote_model_path_and_bad_hash() -> None:
    remote = create_kyc_provider(
        settings_obj=config(
            KYC_FACE_PROVIDER="local_ml",
            KYC_LOCAL_BACKEND="onnx",
            KYC_LOCAL_MODEL_PATH="https://example.com/model.onnx",
            KYC_LOCAL_MODEL_SHA256="a" * 64,
        )
    )
    assert isinstance(remote, ManualProvider)
    assert remote.fallback_reason == "local_config_invalid"

    bad_hash = create_kyc_provider(
        settings_obj=config(
            KYC_FACE_PROVIDER="local_ml",
            KYC_LOCAL_BACKEND="onnx",
            KYC_LOCAL_MODEL_PATH="/models/local.onnx",
            KYC_LOCAL_MODEL_SHA256="khong-phai-hash",
        )
    )
    assert isinstance(bad_hash, ManualProvider)
    assert bad_hash.fallback_reason == "local_config_invalid"


def test_local_factory_uses_injected_scorer(monkeypatch) -> None:
    scorer = FakeLocalScorer()
    monkeypatch.setattr(kyc_provider_module, "_get_local_scorer", lambda _config: scorer)
    monkeypatch.setattr(kyc_file_store_module, "kyc_file_store", LocalMemoryStore())
    local_config = config(
        KYC_FACE_PROVIDER="local_ml",
        KYC_LOCAL_BACKEND="onnx",
        KYC_LOCAL_MODEL_PATH="/models/local.onnx",
        KYC_LOCAL_MODEL_SHA256="a" * 64,
        KYC_LOCAL_MODEL_NAME="arcface-demo",
    )
    provider = create_kyc_provider(settings_obj=local_config)
    assert isinstance(provider, LocalFaceProvider)
    assert provider.compare("front.jpg", "selfie.jpg").score == 0.73
    info = describe_kyc_provider(local_config)
    assert info["provider"] == "local_ml"
    assert info["model_name"] == "arcface-demo"
    assert "/models" not in str(info)
