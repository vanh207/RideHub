"""Bảng khóa và sự kiện dùng chung cho rate limit eKYC giữa các worker."""
from sqlalchemy import Column, DateTime, Float, Index, Integer, String, func

from app.db.session import Base


class RateLimitLock(Base):
    __tablename__ = "rate_limit_locks"

    scope_key = Column(String(255), primary_key=True)
    updated_at = Column(
        DateTime, nullable=False, server_default=func.now(), onupdate=func.now()
    )


class RateLimitEvent(Base):
    __tablename__ = "rate_limit_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    scope_key = Column(String(255), nullable=False)
    occurred_at = Column(Float, nullable=False)

    __table_args__ = (
        Index("idx_rate_limit_events_key_time", "scope_key", "occurred_at"),
    )
