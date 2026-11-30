from decimal import Decimal
from typing import Any, Callable

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.system_policy import SystemPolicy

PolicyResolver = Callable[[str, Any], Any]


def get_policy_value(db: Session | None, key: str, fallback: Any) -> Any:
    if db is None:
        return fallback
    try:
        value = db.scalar(
            select(SystemPolicy.value).where(SystemPolicy.policy_key == key)
        )
    except SQLAlchemyError:
        return fallback
    return fallback if value is None or value == "" else value


def db_policy_resolver(db: Session | None) -> PolicyResolver:
    return lambda key, fallback: get_policy_value(db, key, fallback)


def policy_value(
    resolver: PolicyResolver | None, key: str, fallback: Any
) -> Any:
    try:
        value = resolver(key, fallback) if resolver else fallback
    except (SQLAlchemyError, TypeError, ValueError):
        return fallback
    return fallback if value is None or value == "" else value


def policy_decimal(
    resolver: PolicyResolver | None, key: str, fallback: Any
) -> Decimal:
    value = policy_value(resolver, key, fallback)
    try:
        return Decimal(str(value))
    except Exception:
        return Decimal(str(fallback))


def policy_int(resolver: PolicyResolver | None, key: str, fallback: Any) -> int:
    value = policy_value(resolver, key, fallback)
    try:
        return int(Decimal(str(value)))
    except Exception:
        return int(fallback)


def policy_percent(
    resolver: PolicyResolver | None, key: str, fallback_percent: Any
) -> Decimal:
    return policy_decimal(resolver, key, fallback_percent) / Decimal("100")
