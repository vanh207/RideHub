"""API eKYC của khách và API xem ảnh bảo mật cho admin.

Rate limit mặc định dùng bảng trong database để chia sẻ giữa các worker và máy chủ.
Có thể đặt KYC_RATE_LIMIT_BACKEND=memory cho môi trường thử nghiệm đơn tiến trình.
"""
import base64
from datetime import datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dependencies import get_current_admin, get_current_user
from app.core.kyc_errors import KycBusinessError, KycErrorCode
from app.core.kyc_status import SUBMITTED
from app.core.auth_rate_limit import AuthRateLimiter
from app.core.db_rate_limit import DatabaseRateLimiter
from app.db.session import get_db
from app.models.driver_license import DriverLicense
from app.models.identity_document import IdentityDocument
from app.models.kyc_session import KycSession
from app.models.notification import Notification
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
    ProfileDriverLicenseSubmitRequest,
    ProfileIdentitySubmitRequest,
)
from app.services import kyc_service
from app.services.kyc_file_store import kyc_file_store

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


def _save_profile_image_if_data_url(
    raw_value: Optional[str],
    kind: Literal["front", "back", "selfie"],
    existing_value: Optional[str] = None,
) -> Optional[str]:
    if not raw_value:
        return existing_value
    value = raw_value.strip()
    if not value:
        return existing_value
    if not value.startswith("data:image/"):
        if value.startswith("/api/"):
            return existing_value
        return value[:500]
    try:
        header, b64_data = value.split(",", 1)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Định dạng ảnh tải lên không hợp lệ.") from exc
    if "image/" not in header.lower():
        raise HTTPException(status_code=422, detail="Chỉ hỗ trợ tệp hình ảnh JPG hoặc PNG.")
    try:
        raw_bytes = base64.b64decode(b64_data, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=422, detail="Dữ liệu ảnh base64 không hợp lệ.") from exc
    if len(raw_bytes) > settings.KYC_MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Dung lượng ảnh vượt quá giới hạn cho phép.")
    try:
        with Image.open(BytesIO(raw_bytes)) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
            out = BytesIO()
            image.save(out, format="JPEG", quality=88, optimize=True)
            normalized = out.getvalue()
    except UnidentifiedImageError as exc:
        raise HTTPException(status_code=422, detail="Không thể đọc dữ liệu ảnh.") from exc
    saved_rel = kyc_file_store.save(kind, normalized, ".jpg")
    if existing_value and existing_value != saved_rel and "/" in existing_value and not existing_value.startswith(("http", "/")):
        try:
            kyc_file_store.delete(existing_value)
        except Exception:
            pass
    return saved_rel


def _split_license_images(image_url: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    if not image_url:
        return None, None
    if "|" in image_url:
        front_part, back_part = image_url.split("|", 1)
        return front_part.strip() or None, back_part.strip() or None
    return image_url.strip() or None, None


@router.post("/profile/identity")
def submit_profile_identity(
    payload: ProfileIdentitySubmitRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    doc_num = payload.document_number.strip()
    existing_other = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.document_number == doc_num, IdentityDocument.user_id != user.id)
        .first()
    )
    if existing_other:
        raise HTTPException(status_code=409, detail="Số CCCD này đã được đăng ký bởi tài khoản khác.")

    document = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.user_id == user.id)
        .order_by(IdentityDocument.id.desc())
        .first()
    )
    if document is None:
        document = IdentityDocument(user_id=user.id, document_type="CCCD")
        db.add(document)

    front_path = _save_profile_image_if_data_url(payload.front_image, "front", document.front_image_url)
    back_path = _save_profile_image_if_data_url(payload.back_image, "back", document.back_image_url)
    selfie_path = _save_profile_image_if_data_url(payload.selfie_image, "selfie", document.selfie_path)

    document.document_type = "CCCD"
    document.document_number = doc_num
    document.front_image_url = front_path
    document.back_image_url = back_path
    document.selfie_path = selfie_path
    document.issued_date = payload.issued_date
    document.expiry_date = payload.expiry_date
    document.status = "pending"
    document.reject_reason = None
    document.verified_by = None
    document.verified_at = None

    if payload.full_name and payload.full_name.strip():
        clean_full = payload.full_name.strip()
        cur_full = (user.full_name or "").strip().lower()
        if not cur_full or "(khách thuê)" in cur_full or cur_full.startswith("khách"):
            user.full_name = clean_full
    if payload.address and payload.address.strip() and not (user.address or "").strip():
        user.address = payload.address.strip()
    if payload.date_of_birth and not user.date_of_birth:
        user.date_of_birth = payload.date_of_birth

    db.flush()

    now = datetime.now()
    session = (
        db.query(KycSession)
        .filter(KycSession.identity_document_id == document.id)
        .order_by(KycSession.id.desc())
        .first()
    )
    if session is None:
        session = KycSession(
            user_id=user.id,
            identity_document_id=document.id,
            status=SUBMITTED,
            consent_version=settings.KYC_CONSENT_VERSION,
            consented_at=now,
            expires_at=now + timedelta(minutes=settings.KYC_SESSION_TTL_MINUTES),
            flags=[],
        )
        db.add(session)
    else:
        session.status = SUBMITTED

    session.document_number = doc_num
    session.full_name = payload.full_name.strip()
    session.date_of_birth = payload.date_of_birth
    session.issued_date = payload.issued_date
    session.expiry_date = payload.expiry_date
    session.gender = payload.gender
    session.address = payload.address
    session.front_path = front_path
    session.back_path = back_path
    session.selfie_path = selfie_path

    db.add(
        Notification(
            role="admin",
            type="system",
            title="Hồ sơ CCCD eKYC mới chờ duyệt",
            body=f"Khách hàng {user.full_name or user.email or user.phone} vừa gửi hồ sơ CCCD ({doc_num}) chờ xét duyệt.",
            link="pages/admin-approvals.html?tab=customers",
        )
    )
    db.commit()
    db.refresh(document)
    db.refresh(session)

    return {
        "success": True,
        "message": "Đã lưu hồ sơ CCCD lên hệ thống chờ Admin xét duyệt.",
        "data": {
            "id": document.id,
            "kyc_session_id": session.id,
            "status": document.status,
            "document_number": document.document_number,
            "front_image_url": "/api/kyc/profile/identity/images/front" if document.front_image_url else None,
            "back_image_url": "/api/kyc/profile/identity/images/back" if document.back_image_url else None,
            "selfie_image_url": "/api/kyc/profile/identity/images/selfie" if document.selfie_path else None,
        },
    }


@router.post("/profile/driver-license")
def submit_profile_driver_license(
    payload: ProfileDriverLicenseSubmitRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    lic_num = payload.license_number.strip()
    existing_other = (
        db.query(DriverLicense)
        .filter(DriverLicense.license_number == lic_num, DriverLicense.user_id != user.id)
        .first()
    )
    if existing_other:
        raise HTTPException(status_code=409, detail="Số GPLX này đã được đăng ký bởi tài khoản khác.")

    license_rec = (
        db.query(DriverLicense)
        .filter(DriverLicense.user_id == user.id)
        .order_by(DriverLicense.id.desc())
        .first()
    )
    if license_rec is None:
        license_rec = DriverLicense(user_id=user.id)
        db.add(license_rec)

    old_front, old_back = _split_license_images(license_rec.image_url)
    front_path = _save_profile_image_if_data_url(payload.front_image, "front", old_front)
    back_path = _save_profile_image_if_data_url(payload.back_image, "back", old_back)
    combined_images = f"{front_path or ''}|{back_path or ''}" if (front_path or back_path) else None

    license_rec.license_number = lic_num
    license_rec.license_class = (payload.license_class or "").strip().split()[0][:10]
    license_rec.image_url = combined_images
    license_rec.issued_date = payload.issued_date
    license_rec.expiry_date = payload.expiry_date
    license_rec.status = "pending"
    license_rec.reject_reason = None
    license_rec.verified_by = None
    license_rec.verified_at = None

    db.flush()
    db.add(
        Notification(
            role="admin",
            type="system",
            title="Hồ sơ Giấy phép lái xe (GPLX) mới chờ duyệt",
            body=f"Khách hàng {user.full_name or user.email or user.phone} vừa gửi GPLX ({lic_num} - Hạng {license_rec.license_class}) chờ xét duyệt.",
            link="pages/admin-approvals.html?tab=customers",
        )
    )
    db.commit()
    db.refresh(license_rec)

    return {
        "success": True,
        "message": "Đã lưu hồ sơ GPLX lên hệ thống chờ Admin xét duyệt.",
        "data": {
            "id": license_rec.id,
            "status": license_rec.status,
            "license_number": license_rec.license_number,
            "license_class": license_rec.license_class,
            "front_image_url": "/api/kyc/profile/driver-license/images/front" if front_path else None,
            "back_image_url": "/api/kyc/profile/driver-license/images/back" if back_path else None,
        },
    }


@router.get("/profile/me")
def get_profile_kyc_documents(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    doc = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.user_id == user.id)
        .order_by(IdentityDocument.id.desc())
        .first()
    )
    sess = (
        db.query(KycSession)
        .filter(KycSession.identity_document_id == doc.id)
        .order_by(KycSession.id.desc())
        .first()
    ) if doc else None
    lic = (
        db.query(DriverLicense)
        .filter(DriverLicense.user_id == user.id)
        .order_by(DriverLicense.id.desc())
        .first()
    )
    lic_front, lic_back = _split_license_images(lic.image_url) if lic else (None, None)
    front_ok = bool(
        (doc and doc.front_image_url and kyc_file_store.exists(doc.front_image_url))
        or (sess and sess.front_path and kyc_file_store.exists(sess.front_path))
    )
    back_ok = bool(
        (doc and doc.back_image_url and kyc_file_store.exists(doc.back_image_url))
        or (sess and sess.back_path and kyc_file_store.exists(sess.back_path))
    )
    selfie_ok = bool(
        (doc and doc.selfie_path and kyc_file_store.exists(doc.selfie_path))
        or (sess and sess.selfie_path and kyc_file_store.exists(sess.selfie_path))
    )
    return {
        "success": True,
        "data": {
            "identity_document": {
                "id": doc.id,
                "document_number": doc.document_number,
                "full_name": (sess.full_name if sess and sess.full_name else user.full_name),
                "date_of_birth": sess.date_of_birth.isoformat() if (sess and sess.date_of_birth) else (user.date_of_birth.isoformat() if user.date_of_birth else None),
                "gender": sess.gender if sess else None,
                "address": (sess.address if sess and sess.address else user.address),
                "issued_date": doc.issued_date.isoformat() if doc.issued_date else None,
                "expiry_date": doc.expiry_date.isoformat() if doc.expiry_date else None,
                "status": (doc.status or "pending").lower(),
                "reject_reason": doc.reject_reason,
                "front_image_url": "/api/kyc/profile/identity/images/front" if front_ok else None,
                "back_image_url": "/api/kyc/profile/identity/images/back" if back_ok else None,
                "selfie_image_url": "/api/kyc/profile/identity/images/selfie" if selfie_ok else None,
            } if doc else None,
            "driver_license": {
                "id": lic.id,
                "license_number": lic.license_number,
                "license_class": lic.license_class,
                "issued_date": lic.issued_date.isoformat() if lic.issued_date else None,
                "expiry_date": lic.expiry_date.isoformat() if lic.expiry_date else None,
                "status": (lic.status or "pending").lower(),
                "reject_reason": lic.reject_reason,
                "front_image_url": "/api/kyc/profile/driver-license/images/front" if lic_front and kyc_file_store.exists(lic_front) else None,
                "back_image_url": "/api/kyc/profile/driver-license/images/back" if lic_back and kyc_file_store.exists(lic_back) else None,
            } if lic else None,
        },
    }


def _resolve_doc_kind_path(db: Session, doc: IdentityDocument, kind: KycImageKind) -> Optional[str]:
    attr_map = {
        KycImageKind.FRONT: doc.front_image_url,
        KycImageKind.BACK: doc.back_image_url,
        KycImageKind.SELFIE: doc.selfie_path,
    }
    candidate = attr_map.get(kind)
    if candidate and (candidate.startswith("data:image/") or kyc_file_store.exists(candidate)):
        return candidate
    sess = (
        db.query(KycSession)
        .filter(KycSession.identity_document_id == doc.id)
        .order_by(KycSession.id.desc())
        .first()
    )
    if sess is not None:
        sess_attr = {
            KycImageKind.FRONT: sess.front_path,
            KycImageKind.BACK: sess.back_path,
            KycImageKind.SELFIE: sess.selfie_path,
        }.get(kind)
        if sess_attr and kyc_file_store.exists(sess_attr):
            return sess_attr
    return candidate


@router.get("/profile/identity/images/{kind}")
def get_own_identity_document_image(
    kind: KycImageKind,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    doc = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.user_id == user.id)
        .order_by(IdentityDocument.id.desc())
        .first()
    )
    if doc is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ CCCD.")
    return _serve_kyc_stored_image(_resolve_doc_kind_path(db, doc, kind))


@router.get("/profile/driver-license/images/{side}")
def get_own_driver_license_image(
    side: Literal["front", "back"],
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    lic = (
        db.query(DriverLicense)
        .filter(DriverLicense.user_id == user.id)
        .order_by(DriverLicense.id.desc())
        .first()
    )
    if lic is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ GPLX.")
    front_path, back_path = _split_license_images(lic.image_url)
    target = front_path if side == "front" else back_path
    return _serve_kyc_stored_image(target)


def _serve_kyc_stored_image(relative_path: Optional[str]) -> Response:
    if relative_path and relative_path.strip().startswith("data:image/"):
        try:
            header, b64_data = relative_path.strip().split(",", 1)
            raw = base64.b64decode(b64_data, validate=True)
            media_type = "image/png" if "png" in header.lower() else "image/jpeg"
            return Response(
                content=raw,
                media_type=media_type,
                headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
            )
        except Exception:
            pass
    if not relative_path or not kyc_file_store.exists(relative_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh hồ sơ.")
    content = kyc_file_store.read(relative_path)
    media_type = "image/png" if relative_path.lower().endswith(".png") else "image/jpeg"
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@admin_router.get("/identity-documents/{doc_id}/images/{kind}")
def get_identity_document_image_for_admin(
    doc_id: int,
    kind: KycImageKind,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> Response:
    doc = db.query(IdentityDocument).filter(IdentityDocument.id == doc_id).first()
    if doc is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ CCCD.")
    return _serve_kyc_stored_image(_resolve_doc_kind_path(db, doc, kind))


@admin_router.get("/driver-licenses/{license_id}/images/{side}")
def get_driver_license_image_for_admin(
    license_id: int,
    side: Literal["front", "back"],
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
) -> Response:
    lic = db.query(DriverLicense).filter(DriverLicense.id == license_id).first()
    if lic is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ GPLX.")
    front_path, back_path = _split_license_images(lic.image_url)
    target = front_path if side == "front" else back_path
    return _serve_kyc_stored_image(target)
