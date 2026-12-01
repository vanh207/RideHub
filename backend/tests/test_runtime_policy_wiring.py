from datetime import datetime, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.auth_rate_limit import AuthRateLimiter
from app.core.config import settings
from app.crud.booking import calculate_deposit_amount
from app.db.session import Base
from app.models.system_policy import SystemPolicy
from app.services.cancellation_policy import calculate_refund_quote

NOW = datetime(2026, 1, 1, 12, 0, 0)


def _resolver(db):
    def resolve(key, fallback):
        value = db.scalar(
            select(SystemPolicy.value).where(SystemPolicy.policy_key == key)
        )
        return fallback if value is None else value

    return resolve


def _seed_policies(db, values):
    for key, value in values.items():
        db.add(
            SystemPolicy(
                policy_key=key,
                category="TEST",
                label=key,
                value=str(value),
                value_type="number",
            )
        )
    db.commit()


@pytest.fixture()
def policy_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, autoflush=False, autocommit=False)()
    yield db
    db.close()
    engine.dispose()


def test_cancel_policy_from_db_overrides_settings(policy_db, monkeypatch):
    monkeypatch.setattr(settings, "BOOKING_CANCEL_FREE_HOURS", 24)
    _seed_policies(
        policy_db,
        {
            "cancel_free_hours": 48,
            "cancel_partial_hours": 12,
            "cancel_partial_refund_percent": 25,
        },
    )

    quote = calculate_refund_quote(
        booking_status="DEPOSIT_PAID",
        start_time=NOW + timedelta(hours=36),
        deposit_amount=Decimal("1500000"),
        paid_amount=Decimal("1500000"),
        cancelled_at=NOW,
        now=NOW,
        cancelled_by="CUSTOMER",
        policy=_resolver(policy_db),
    )

    assert quote.policy_code == "PARTIAL_CANCEL"
    assert quote.amount == Decimal("375000.00")


def test_deposit_policy_from_db_overrides_settings(policy_db, monkeypatch):
    monkeypatch.setattr(settings, "BOOKING_DEPOSIT_RATE", Decimal("0.30"))
    _seed_policies(
        policy_db,
        {
            "booking_deposit_rate_percent": 40,
            "booking_deposit_min_vnd": 100000,
            "booking_deposit_max_vnd": 500000,
        },
    )

    amount = calculate_deposit_amount(
        Decimal("1000000"),
        policy=_resolver(policy_db),
    )

    assert amount == Decimal("400000.00")


def test_login_rate_limit_policy_from_db_overrides_settings(policy_db, monkeypatch):
    monkeypatch.setattr(settings, "LOGIN_RATE_LIMIT_MAX_ATTEMPTS", 5)
    _seed_policies(
        policy_db,
        {
            "login_rate_limit_max_attempts": 2,
            "login_rate_limit_window_seconds": 60,
        },
    )
    limiter = AuthRateLimiter()

    limiter.check("login:test", policy=_resolver(policy_db))
    limiter.check("login:test", policy=_resolver(policy_db))
    with pytest.raises(HTTPException) as exc:
        limiter.check("login:test", policy=_resolver(policy_db))

    assert exc.value.status_code == 429


FEE_POLICY_KEYS = {
    "late_return_fee_per_hour_vnd",
    "over_mileage_fee_per_km_vnd",
    "cleaning_fee_vnd",
    "platform_service_fee_percent",
}


def test_fee_policies_are_serialized_as_not_applied():
    from app.models.system_policy import SystemPolicy
    from app.routers.policies import DEFAULT_POLICIES, _serialize_policy

    defaults = {item["policy_key"]: item for item in DEFAULT_POLICIES}
    assert FEE_POLICY_KEYS <= defaults.keys()

    for key in FEE_POLICY_KEYS:
        serialized = _serialize_policy(SystemPolicy(**defaults[key]))
        assert serialized["applied"] is False

    for key, item in defaults.items():
        if key not in FEE_POLICY_KEYS:
            assert _serialize_policy(SystemPolicy(**item))["applied"] is True
