"""Rate limit eKYC dùng chung qua database, có fallback bộ nhớ khi thiếu DB."""
from math import ceil
from time import time
from typing import Callable

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.auth_rate_limit import AuthRateLimiter
from app.models.rate_limit import RateLimitEvent, RateLimitLock


class DatabaseRateLimiter:
    def __init__(self, clock: Callable[[], float] = time) -> None:
        self._fallback = AuthRateLimiter()
        self._clock = clock

    def check(
        self,
        key: str,
        *,
        max_attempts: int,
        window_seconds: int,
        db: Session | None = None,
    ) -> None:
        if db is None:
            self._fallback.check(
                key, max_attempts=max_attempts, window_seconds=window_seconds
            )
            return
        try:
            self._check_database(
                db,
                key,
                max_attempts=max_attempts,
                window_seconds=window_seconds,
            )
        except SQLAlchemyError:
            db.rollback()
            self._fallback.check(
                key, max_attempts=max_attempts, window_seconds=window_seconds
            )

    def reset(self, db: Session | None = None) -> None:
        self._fallback.reset()
        if db is None:
            return
        try:
            db.query(RateLimitEvent).delete(synchronize_session=False)
            db.query(RateLimitLock).delete(synchronize_session=False)
            db.commit()
        except SQLAlchemyError:
            db.rollback()

    def _check_database(
        self,
        db: Session,
        key: str,
        *,
        max_attempts: int,
        window_seconds: int,
    ) -> None:
        now = self._clock()
        cutoff = now - window_seconds
        self._ensure_lock(db, key)
        db.query(RateLimitEvent).filter(
            RateLimitEvent.scope_key == key,
            RateLimitEvent.occurred_at <= cutoff,
        ).delete(synchronize_session=False)

        events = db.query(RateLimitEvent).filter(
            RateLimitEvent.scope_key == key,
            RateLimitEvent.occurred_at > cutoff,
        )
        count = events.count()
        if count >= max_attempts:
            oldest = db.query(func.min(RateLimitEvent.occurred_at)).filter(
                RateLimitEvent.scope_key == key,
                RateLimitEvent.occurred_at > cutoff,
            ).scalar()
            db.commit()
            retry_after = max(1, ceil(window_seconds - (now - (oldest or now))))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Quá nhiều yêu cầu ({max_attempts} lần/{window_seconds}s). "
                    f"Vui lòng thử lại sau {retry_after} giây."
                ),
                headers={"Retry-After": str(retry_after)},
            )

        db.add(RateLimitEvent(scope_key=key, occurred_at=now))
        db.commit()

    def _ensure_lock(self, db: Session, key: str) -> None:
        if self._locked_row(db, key) is not None:
            return
        db.add(RateLimitLock(scope_key=key))
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            if self._locked_row(db, key) is None:
                raise

    def _locked_row(self, db: Session, key: str) -> RateLimitLock | None:
        return (
            db.query(RateLimitLock)
            .filter(RateLimitLock.scope_key == key)
            .with_for_update()
            .one_or_none()
        )
