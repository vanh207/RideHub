"""Bảng phiên eKYC: lưu trạng thái, challenge, đường dẫn ảnh riêng và kết quả máy.

Không lưu ảnh/base64 trực tiếp trong bảng này; chỉ lưu đường dẫn tương đối do
KycFileStore cấp. Quyết định cuối cùng vẫn do admin duyệt.
"""
from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    UniqueConstraint,
    func,
)
from app.db.session import Base


class KycSession(Base):
    __tablename__ = "kyc_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    status = Column(String(30), nullable=False, default="CREATED", index=True)

    challenge = Column(String(64), nullable=True)
    challenge_expires_at = Column(DateTime, nullable=True)
    liveness_mode = Column(String(20), nullable=True, default="single")
    liveness_steps = Column(JSON, nullable=False, default=list)

    attempt_count = Column(Integer, nullable=False, default=0)
    consent_version = Column(String(30), nullable=True)
    consented_at = Column(DateTime, nullable=True)
    consent_ip = Column(String(45), nullable=True)

    document_number = Column(String(50), nullable=True)
    full_name = Column(String(150), nullable=True)
    date_of_birth = Column(Date, nullable=True)
    issued_date = Column(Date, nullable=True)
    expiry_date = Column(Date, nullable=True)
    gender = Column(String(20), nullable=True)
    address = Column(String(300), nullable=True)

    front_path = Column(String(500), nullable=True)
    back_path = Column(String(500), nullable=True)
    selfie_path = Column(String(500), nullable=True)

    qr_payload_hash = Column(String(64), nullable=True)
    qr_consistent = Column(Boolean, nullable=True)

    match_score = Column(Float, nullable=True)
    liveness_result = Column(String(30), nullable=True)
    provider = Column(String(30), nullable=True)
    vendor_trace_id = Column(String(80), nullable=True)
    vendor_simulated = Column(Boolean, nullable=False, default=False)
    vendor_fallback_reason = Column(String(80), nullable=True)
    flags = Column(JSON, nullable=False, default=list)

    identity_document_id = Column(
        Integer,
        ForeignKey("identity_documents.id", ondelete="SET NULL"),
        nullable=True,
    )

    created_at = Column(DateTime, nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime, nullable=False, server_default=func.now(), onupdate=func.now()
    )
    expires_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("idx_kyc_sessions_user_status", "user_id", "status"),
        Index("idx_kyc_sessions_expires_at", "expires_at"),
    )


class KycSessionFrame(Base):
    """Một khung quét mặt đã chuẩn hóa; chỉ lưu metadata và đường dẫn riêng."""

    __tablename__ = "kyc_session_frames"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(
        Integer,
        ForeignKey("kyc_sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    step = Column(String(30), nullable=False)
    position = Column(Integer, nullable=False)
    path = Column(String(500), nullable=False)
    content_sha256 = Column(String(64), nullable=False)
    dhash = Column(String(16), nullable=True)
    width = Column(Integer, nullable=False)
    height = Column(Integer, nullable=False)
    byte_size = Column(Integer, nullable=False)
    client_captured_ms = Column(BigInteger, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=func.now())

    __table_args__ = (
        UniqueConstraint("session_id", "position", name="uq_kyc_session_frame_position"),
        Index("idx_kyc_session_frames_session_step", "session_id", "step"),
    )
