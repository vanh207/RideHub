from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, settings
from app.core.db_rate_limit import DatabaseRateLimiter
from app.core.kyc_errors import KycBusinessError
from app.db.session import Base
from app.models.rate_limit import RateLimitEvent
from app.routers import kyc


def _session_factory():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)


def test_database_limiter_is_shared_between_instances() -> None:
    session_factory = _session_factory()
    first = DatabaseRateLimiter()
    second = DatabaseRateLimiter()

    with session_factory() as db:
        first.check("kyc:minute:7", max_attempts=2, window_seconds=60, db=db)
    with session_factory() as db:
        second.check("kyc:minute:7", max_attempts=2, window_seconds=60, db=db)
    with session_factory() as db:
        with pytest.raises(HTTPException) as exc:
            second.check("kyc:minute:7", max_attempts=2, window_seconds=60, db=db)
        assert exc.value.status_code == 429
        assert exc.value.headers["Retry-After"]


def test_database_limiter_expires_old_events() -> None:
    now = [1000.0]
    session_factory = _session_factory()
    limiter = DatabaseRateLimiter(clock=lambda: now[0])

    with session_factory() as db:
        limiter.check("kyc:daily:7:2026-12-01", max_attempts=1, window_seconds=60, db=db)
        with pytest.raises(HTTPException):
            limiter.check(
                "kyc:daily:7:2026-12-01", max_attempts=1, window_seconds=60, db=db
            )
        now[0] = 1061.0
        limiter.check("kyc:daily:7:2026-12-01", max_attempts=1, window_seconds=60, db=db)
        assert db.query(RateLimitEvent).count() == 1


def test_database_limiter_falls_back_when_no_session() -> None:
    limiter = DatabaseRateLimiter()

    limiter.check("kyc:minute:fallback", max_attempts=1, window_seconds=60)
    with pytest.raises(HTTPException):
        limiter.check("kyc:minute:fallback", max_attempts=1, window_seconds=60)
    limiter.reset()


def test_database_limiter_falls_back_on_missing_table() -> None:
    engine = create_engine("sqlite://")
    session_factory = sessionmaker(bind=engine)
    limiter = DatabaseRateLimiter()

    with session_factory() as db:
        limiter.check("kyc:minute:missing", max_attempts=1, window_seconds=60, db=db)
        with pytest.raises(HTTPException):
            limiter.check("kyc:minute:missing", max_attempts=1, window_seconds=60, db=db)
    limiter.reset()


def test_enforce_kyc_rate_limit_uses_database(monkeypatch) -> None:
    session_factory = _session_factory()
    monkeypatch.setattr(settings, "KYC_RATE_LIMIT_BACKEND", "database")
    monkeypatch.setattr(settings, "KYC_REQUESTS_PER_MINUTE", 1)
    user = SimpleNamespace(id=7)

    with session_factory() as db:
        kyc.kyc_db_rate_limiter.reset(db)
        kyc.enforce_kyc_rate_limit(user, db)
        with pytest.raises(KycBusinessError):
            kyc.enforce_kyc_rate_limit(user, db)


def test_rate_limit_backend_is_validated() -> None:
    normalized = Settings(_env_file=None, KYC_RATE_LIMIT_BACKEND="MEMORY")
    assert normalized.KYC_RATE_LIMIT_BACKEND == "memory"

    with pytest.raises(ValidationError):
        Settings(_env_file=None, KYC_RATE_LIMIT_BACKEND="redis")
