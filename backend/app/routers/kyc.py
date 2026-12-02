"""API eKYC của khách và API xem ảnh bảo mật cho admin.

Rate limit mặc định dùng bảng trong database để chia sẻ giữa các worker và máy chủ.
Có thể đặt KYC_RATE_LIMIT_BACKEND=memory cho môi trường thử nghiệm đơn tiến trình.
"""
from datetime import datetime
from pathlib import Path
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dependencies import get_current_admin, get_current_user
from app.core.kyc_errors import KycBusinessError, KycErrorCode
from app.core.auth_rate_limit import AuthRateLimiter
from app.core.db_rate_limit import DatabaseRateLimiter
from app.db.session import get_db
from app.models.user import User
from app.schemas.kyc import (
    KycAdminFrameInfo,
    KycConsentRequest,
    KycImageKind,
    KycLivenessFramesResponse,
    KycMeResponse,
    KycSessionCreateResponse,
    KycSubmitResponse,
    KycUploadResponse,
)
from app.services import kyc_service

router = APIRouter(prefix="/kyc", tags=["eKYC"])
admin_router = APIRouter(prefix="/admin/kyc", tags=["Admin eKYC"])

def _local_day() -> str:
    return datetime.now().date().isoformat()


kyc_rate_limiter = AuthRateLimiter()
kyc_db_rate_limiter = DatabaseRateLimiter()


def _check_kyc_limit(
    key: str,
    max_attempts: int,
    window_seconds: int,
    error_code: KycErrorCode,
    db: Session | None = None,
) -> None:
    try:
        if settings.KYC_RATE_LIMIT_BACKEND == "database" and db is not None:
            kyc_db_rate_limiter.check(
                key,
                max_attempts=max_attempts,
                window_seconds=window_seconds,
                db=db,
            )
        else:
            kyc_rate_limiter.check(
                key,
                max_attempts=max_attempts,
                window_seconds=window_seconds,
            )
    except HTTPException as exc:
        raise KycBusinessError(error_code) from exc


def enforce_kyc_rate_limit(
    user: User = Depends(get_current_user),
    db: Annotated[Session | None, Depends(get_db)] = None,
) -> None:
    """Giới hạn số yêu cầu eKYC mỗi phút cho từng người dùng."""
    _check_kyc_limit(
        f"kyc:minute:{user.id}",
        settings.KYC_REQUESTS_PER_MINUTE,
        60,
        KycErrorCode.KYC_RATE_LIMITED,
        db,
    )


def enforce_kyc_daily_session_limit(
    user: User = Depends(get_current_user),
    db: Annotated[Session | None, Depends(get_db)] = None,
) -> None:
    """Chỉ giới hạn số phiên eKYC được tạo mỗi ngày theo giờ địa phương."""
    _check_kyc_limit(
        f"kyc:daily:{user.id}:{_local_day()}",
        settings.KYC_DAILY_SESSION_LIMIT,
        86400,
        KycErrorCode.KYC_ATTEMPTS_EXCEEDED,
        db,
    )


@router.post("/sessions", response_model=KycSessionCreateResponse, status_code=201)
def create_kyc_session(
    payload: KycConsentRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(enforce_kyc_rate_limit),
    __: None = Depends(enforce_kyc_daily_session_limit),
) -> KycSessionCreateResponse:
    client_ip = request.client.host if request.client else None
    session = kyc_service.create_session(db, user.id, payload, client_ip)
    return kyc_service.new_session_response(session)


@router.get("/sessions/active", response_model=KycSessionCreateResponse)
def get_active_kyc_session(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(enforce_kyc_rate_limit),
) -> KycSessionCreateResponse:
    """Lấy phiên eKYC đang dở để quét tiếp sau khi tải lại trang."""
    session = kyc_service.get_active_session(db, user.id)
    return kyc_service.new_session_response(session)


@router.post(
    "/sessions/{session_id}/images/{kind}",
    response_model=KycUploadResponse,
    status_code=201,
)
def upload_kyc_image(
    session_id: int,
    kind: KycImageKind,
    file: UploadFile = File(...),
    challenge: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(enforce_kyc_rate_limit),
) -> KycUploadResponse:
    content = file.file.read(settings.KYC_MAX_UPLOAD_BYTES + 1)
    if len(content) > settings.KYC_MAX_UPLOAD_BYTES:
        raise KycBusinessError(KycErrorCode.KYC_IMAGE_TOO_LARGE)
    extension = Path(file.filename or "").suffix.lower()
    return kyc_service.save_upload(
        db,
        user.id,
        session_id,
        kind,
        content,
        extension,
        challenge=challenge,
    )


@router.post(
    "/sessions/{session_id}/liveness-frames",
    response_model=KycLivenessFramesResponse,
    status_code=201,
)
def upload_kyc_liveness_frames(
    session_id: int,
    frames: list[UploadFile] = File(...),
    steps: list[str] = Form(...),
    captured_at_ms: list[int] = Form(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(enforce_kyc_rate_limit),
) -> KycLivenessFramesResponse:
    contents: list[tuple[bytes, str]] = []
    for file in frames:
        content = file.file.read(settings.KYC_MAX_UPLOAD_BYTES + 1)
        if len(content) > settings.KYC_MAX_UPLOAD_BYTES:
            raise KycBusinessError(KycErrorCode.KYC_IMAGE_TOO_LARGE)
        contents.append((content, Path(file.filename or "").suffix.lower()))
    return kyc_service.save_liveness_frames(
        db,
        user.id,
        session_id,
        contents,
        steps,
        captured_at_ms,
    )


@router.post("/sessions/{session_id}/submit", response_model=KycSubmitResponse, status_code=201)
def submit_kyc_session(
    session_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(enforce_kyc_rate_limit),
) -> KycSubmitResponse:
    return kyc_service.submit_session(db, user.id, session_id)


@router.get("/me", response_model=KycMeResponse)
def get_my_kyc_status(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> KycMeResponse:
    return kyc_service.get_me(db, user.id)


@admin_router.get("/provider-status")
def get_kyc_provider_status(
    _: User = Depends(get_current_admin),
) -> dict:
    """Trạng thái provider/cầu dao/ngắt mạch; không trả khóa hay ảnh."""
    return kyc_service.get_provider_status()


@admin_router.post(
    "/{session_id}/reverify", response_model=KycSubmitResponse, status_code=201
)
def reverify_kyc_session(
    session_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> KycSubmitResponse:
    """Chạy lại so khớp; quyết định cuối cùng vẫn do admin."""
    return kyc_service.reverify_session(db, session_id)


@admin_router.get("/{session_id}/frames", response_model=list[KycAdminFrameInfo])
def list_kyc_frames_for_admin(
    session_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> list[KycAdminFrameInfo]:
    return kyc_service.list_admin_frames(db, session_id)


@admin_router.get("/{session_id}/frames/{frame_id}")
def get_kyc_frame_for_admin(
    session_id: int,
    frame_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> Response:
    content, media_type = kyc_service.load_admin_frame(db, session_id, frame_id)
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_router.get("/{session_id}/images/{kind}")
def get_kyc_image_for_admin(
    session_id: int,
    kind: KycImageKind,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> Response:
    content, media_type = kyc_service.load_admin_image(db, session_id, kind)
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
