from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core import auth_rate_limit
from app.core.config import Settings, settings
from app.core.dependencies import get_current_user
from app.core.kyc_errors import KycBusinessError, KycErrorCode, kyc_business_error_handler
from app.db.session import get_db
from app.routers import kyc
from app.schemas.kyc import (
    KycImageKind,
    KycSessionCreateResponse,
    KycSubmitResponse,
    KycUploadResponse,
)


def _reset_kyc_limit() -> None:
    kyc.kyc_rate_limiter.reset()


def test_daily_limit_only_counts_session_creation(monkeypatch) -> None:
    _reset_kyc_limit()
    monkeypatch.setattr(settings, "KYC_DAILY_SESSION_LIMIT", 1)
    monkeypatch.setattr(settings, "KYC_REQUESTS_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "KYC_ENABLED", True)

    monkeypatch.setattr(
        kyc.kyc_service,
        "create_session",
        lambda *_args, **_kwargs: SimpleNamespace(id=1),
    )
    monkeypatch.setattr(
        kyc.kyc_service,
        "new_session_response",
        lambda _session: KycSessionCreateResponse(
            session_id=1,
            status="CONSENTED",
            challenge="challenge",
            expires_at=datetime.now() + timedelta(minutes=15),
        ),
    )
    monkeypatch.setattr(
        kyc.kyc_service,
        "save_upload",
        lambda *_args, **_kwargs: KycUploadResponse(
            session_id=1,
            status="ID_UPLOADED",
            kind=KycImageKind.FRONT,
            flags=[],
        ),
    )
    monkeypatch.setattr(
        kyc.kyc_service,
        "submit_session",
        lambda *_args, **_kwargs: KycSubmitResponse(
            session_id=1,
            status="SUBMITTED",
            identity_document_id=1,
            flags=[],
        ),
    )

    app = FastAPI()
    app.add_exception_handler(KycBusinessError, kyc_business_error_handler)
    app.include_router(kyc.router)
    app.dependency_overrides[get_db] = lambda: None
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=42)

    payload = {
        "consent_text": "Tôi đồng ý",
        "consent_version": settings.KYC_CONSENT_VERSION,
        "document_number": "079201008899",
        "full_name": "Nguyễn Văn An",
        "date_of_birth": "2000-01-01",
        "expiry_date": "2035-01-01",
    }

    try:
        with TestClient(app) as client:
            assert client.post("/kyc/sessions", json=payload).status_code == 201
            assert (
                client.post(
                    "/kyc/sessions/1/images/front",
                    files={"file": ("front.jpg", b"image", "image/jpeg")},
                ).status_code
                == 201
            )
            assert client.post("/kyc/sessions/1/submit", json={}).status_code == 201
            assert client.post("/kyc/sessions", json=payload).status_code == 429
    finally:
        app.dependency_overrides.clear()
        _reset_kyc_limit()


def test_daily_limit_resets_on_local_day(monkeypatch) -> None:
    _reset_kyc_limit()
    monkeypatch.setattr(settings, "KYC_DAILY_SESSION_LIMIT", 2)
    monkeypatch.setattr(settings, "KYC_REQUESTS_PER_MINUTE", 100)
    monkeypatch.setattr(kyc, "_local_day", lambda: "2026-12-01", raising=False)
    user = SimpleNamespace(id=42)

    try:
        kyc.enforce_kyc_daily_session_limit(user)
        kyc.enforce_kyc_daily_session_limit(user)
        with pytest.raises(KycBusinessError) as exc:
            kyc.enforce_kyc_daily_session_limit(user)
        assert exc.value.code is KycErrorCode.KYC_ATTEMPTS_EXCEEDED

        monkeypatch.setattr(kyc, "_local_day", lambda: "2026-12-02")
        kyc.enforce_kyc_daily_session_limit(user)
    finally:
        _reset_kyc_limit()


def test_legacy_daily_attempt_limit_is_alias(monkeypatch) -> None:
    monkeypatch.delenv("KYC_DAILY_SESSION_LIMIT", raising=False)
    monkeypatch.delenv("KYC_DAILY_ATTEMPT_LIMIT", raising=False)

    legacy = Settings(_env_file=None, KYC_DAILY_ATTEMPT_LIMIT=2)
    assert legacy.KYC_DAILY_SESSION_LIMIT == 2

    both = Settings(
        _env_file=None,
        KYC_DAILY_ATTEMPT_LIMIT=2,
        KYC_DAILY_SESSION_LIMIT=4,
    )
    assert both.KYC_DAILY_SESSION_LIMIT == 4


def test_per_minute_limit_raises_kyc_rate_limited(monkeypatch) -> None:
    _reset_kyc_limit()
    monkeypatch.setattr(settings, "KYC_REQUESTS_PER_MINUTE", 2)
    user = SimpleNamespace(id=42)

    try:
        kyc.enforce_kyc_rate_limit(user)
        kyc.enforce_kyc_rate_limit(user)
        with pytest.raises(KycBusinessError) as exc:
            kyc.enforce_kyc_rate_limit(user)
        assert exc.value.code is KycErrorCode.KYC_RATE_LIMITED
    finally:
        _reset_kyc_limit()


def test_per_minute_window_expires(monkeypatch) -> None:
    _reset_kyc_limit()
    monkeypatch.setattr(settings, "KYC_REQUESTS_PER_MINUTE", 1)
    user = SimpleNamespace(id=42)
    now = 1000.0
    monkeypatch.setattr(auth_rate_limit, "monotonic", lambda: now)

    try:
        kyc.enforce_kyc_rate_limit(user)
        with pytest.raises(KycBusinessError):
            kyc.enforce_kyc_rate_limit(user)
        now = 1060.0
        kyc.enforce_kyc_rate_limit(user)
    finally:
        _reset_kyc_limit()


def test_upload_quota_per_session(monkeypatch) -> None:
    session = SimpleNamespace(attempt_count=3)
    monkeypatch.setattr(settings, "KYC_MAX_UPLOADS_PER_SESSION", 3)

    with pytest.raises(KycBusinessError) as exc:
        kyc.kyc_service._ensure_upload_quota(session, settings)
    assert exc.value.code is KycErrorCode.KYC_UPLOAD_LIMIT_EXCEEDED

    session.attempt_count = 2
    kyc.kyc_service._ensure_upload_quota(session, settings)


def test_upload_quota_uses_configurable_limit(monkeypatch) -> None:
    session = SimpleNamespace(attempt_count=4)
    monkeypatch.setattr(settings, "KYC_MAX_UPLOADS_PER_SESSION", 5)
    kyc.kyc_service._ensure_upload_quota(session, settings)

    session.attempt_count = 5
    with pytest.raises(KycBusinessError):
        kyc.kyc_service._ensure_upload_quota(session, settings)
