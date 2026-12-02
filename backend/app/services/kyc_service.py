"""Nghiệp vụ eKYC: tạo phiên, kiểm tra ảnh, nộp hồ sơ và trạng thái của tôi."""
from datetime import date, datetime, timedelta
from secrets import compare_digest, token_urlsafe
from typing import Optional

from sqlalchemy.orm import Session

from app.core.config import Settings, settings
from app.core.kyc_errors import KycBusinessError, KycErrorCode
from app.core.kyc_status import (
    APPROVED,
    CONSENTED,
    CREATED,
    EXPIRED,
    FACE_UPLOADED,
    ID_UPLOADED,
    NOT_STARTED,
    REJECTED,
    SUBMITTED,
    apply_transition,
    can_transition,
)
from app.models.identity_document import IdentityDocument
from app.models.kyc_session import KycSession, KycSessionFrame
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
from app.services.booking_eligibility import calculate_age
from app.services.kyc_file_store import KycFileStore, kyc_file_store
from app.services.kyc_image import inspect_and_normalize_image
from app.services.kyc_liveness import (
    CENTER,
    content_sha256,
    generate_steps,
    hamming_distance,
    normalize_steps,
    steps_match,
    validate_expected_steps,
)
from app.services.kyc_provider import (
    FaceVerificationProvider,
    create_kyc_provider,
    describe_kyc_provider,
)

_ACTIVE_SESSION_STATUSES = {CREATED, CONSENTED, ID_UPLOADED, FACE_UPLOADED, SUBMITTED}
_REPLACEABLE_LIVENESS_FLAGS = {
    "client_pose_mismatch",
    "frames_too_similar",
    "guided_liveness_skipped",
    "liveness_steps_incomplete",
    "liveness_unverified",
    "manual_review_required",
}


def _dedupe_flags(flags: list[str]) -> list[str]:
    return sorted({flag for flag in flags if flag})


def _apply_vendor_metadata(target: object, result: object) -> None:
    target.vendor_trace_id = getattr(result, "vendor_trace_id", None)
    target.vendor_simulated = bool(getattr(result, "simulated", False))
    target.vendor_fallback_reason = getattr(result, "fallback_reason", None)


def _mask_number(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    return f"{'*' * max(0, len(value) - 4)}{value[-4:]}" if len(value) > 4 else "***"


def _ensure_enabled(config: Settings) -> None:
    if not config.KYC_ENABLED:
        raise KycBusinessError(KycErrorCode.KYC_DISABLED)


def _get_session(db: Session, session_id: int, user_id: Optional[int] = None) -> KycSession:
    query = db.query(KycSession).filter(KycSession.id == session_id)
    if user_id is not None:
        query = query.filter(KycSession.user_id == user_id)
    session = query.first()
    if session is None:
        raise KycBusinessError(KycErrorCode.KYC_SESSION_NOT_FOUND)
    return session


def _ensure_usable(db: Session, session: KycSession) -> None:
    now = datetime.now()
    if session.expires_at and now > session.expires_at:
        if can_transition(session.status, EXPIRED):
            apply_transition(session, EXPIRED)
            db.commit()
        raise KycBusinessError(KycErrorCode.KYC_SESSION_EXPIRED)
    if session.status in {SUBMITTED, APPROVED, REJECTED, EXPIRED}:
        raise KycBusinessError(KycErrorCode.KYC_SESSION_USED)


def _ensure_upload_quota(session: KycSession, config: Settings) -> None:
    if (session.attempt_count or 0) >= config.KYC_MAX_UPLOADS_PER_SESSION:
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_LIMIT_EXCEEDED)


def _session_frames(db: Session, session_id: int) -> list[KycSessionFrame]:
    return (
        db.query(KycSessionFrame)
        .filter(KycSessionFrame.session_id == session_id)
        .order_by(KycSessionFrame.position.asc())
        .all()
    )


def _delete_session_frames(db: Session, frames: list[KycSessionFrame], store: KycFileStore) -> None:
    for frame in frames:
        try:
            store.delete(frame.path)
        except Exception:
            pass
        db.delete(frame)


def create_session(
    db: Session,
    user_id: int,
    payload: KycConsentRequest,
    consent_ip: Optional[str] = None,
    config: Settings | None = None,
) -> KycSession:
    config = config or settings
    _ensure_enabled(config)
    if not payload.consent_text.strip():
        raise KycBusinessError(KycErrorCode.KYC_CONSENT_REQUIRED)
    if payload.consent_version != config.KYC_CONSENT_VERSION:
        raise KycBusinessError(KycErrorCode.KYC_CONSENT_VERSION_INVALID)
    if calculate_age(payload.date_of_birth, date.today()) < 18:
        raise KycBusinessError(KycErrorCode.KYC_AGE_BELOW_MINIMUM)
    if payload.expiry_date < date.today():
        raise KycBusinessError(KycErrorCode.KYC_ID_EXPIRED)

    existing = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.document_number == payload.document_number)
        .first()
    )
    if existing and existing.user_id != user_id:
        raise KycBusinessError(KycErrorCode.KYC_DUPLICATE_ID)

    active = (
        db.query(KycSession)
        .filter(
            KycSession.user_id == user_id,
            KycSession.status.in_(_ACTIVE_SESSION_STATUSES),
        )
        .first()
    )
    if active:
        raise KycBusinessError(KycErrorCode.KYC_SESSION_ACTIVE)

    now = datetime.now()
    expires_at = now + timedelta(minutes=config.KYC_SESSION_TTL_MINUTES)
    liveness_mode = config.KYC_LIVENESS_MODE
    liveness_steps = (
        generate_steps(config.KYC_GUIDED_MAX_FRAMES)
        if liveness_mode == "guided"
        else []
    )
    session = KycSession(
        user_id=user_id,
        status=CONSENTED,
        challenge=token_urlsafe(18),
        challenge_expires_at=expires_at,
        expires_at=expires_at,
        liveness_mode=liveness_mode,
        liveness_steps=liveness_steps,
        attempt_count=0,
        consent_version=payload.consent_version,
        consented_at=now,
        consent_ip=consent_ip,
        document_number=payload.document_number,
        full_name=payload.full_name,
        date_of_birth=payload.date_of_birth,
        issued_date=payload.issued_date,
        expiry_date=payload.expiry_date,
        gender=payload.gender,
        address=payload.address,
        flags=[],
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def new_session_response(session: KycSession) -> KycSessionCreateResponse:
    return KycSessionCreateResponse(
        session_id=session.id,
        status=session.status,
        challenge=session.challenge or "",
        expires_at=session.expires_at,
        liveness_mode=session.liveness_mode or "single",
        liveness_steps=normalize_steps(session.liveness_steps),
    )


def get_active_session(
    db: Session,
    user_id: int,
    config: Settings | None = None,
) -> KycSession:
    """Trả phiên đang dở để client tiếp tục sau khi tải lại trang.

    Chỉ trả phiên còn hiệu lực; phiên hết hạn được chuyển ``EXPIRED`` và báo lỗi
    để client tạo phiên mới. Phiên đã nộp không được dùng lại.
    """
    config = config or settings
    _ensure_enabled(config)
    session = (
        db.query(KycSession)
        .filter(
            KycSession.user_id == user_id,
            KycSession.status.in_(_ACTIVE_SESSION_STATUSES),
        )
        .order_by(KycSession.id.desc())
        .first()
    )
    if session is None:
        raise KycBusinessError(KycErrorCode.KYC_SESSION_NOT_FOUND)
    _ensure_usable(db, session)
    return session


def save_upload(
    db: Session,
    user_id: int,
    session_id: int,
    kind: KycImageKind,
    content: bytes,
    extension: str,
    challenge: Optional[str] = None,
    config: Settings | None = None,
    file_store: KycFileStore | None = None,
    provider: FaceVerificationProvider | None = None,
) -> KycUploadResponse:
    config = config or settings
    store = file_store or kyc_file_store
    _ensure_enabled(config)
    session = _get_session(db, session_id, user_id)
    _ensure_usable(db, session)
    _ensure_upload_quota(session, config)

    kind_value = kind.value if isinstance(kind, KycImageKind) else str(kind).lower()
    guided = config.KYC_LIVENESS_MODE == "guided" or session.liveness_mode == "guided"
    guided_frames: list[KycSessionFrame] = []
    if kind_value == KycImageKind.SELFIE.value:
        valid_challenge = bool(
            session.challenge
            and challenge
            and compare_digest(str(challenge), str(session.challenge))
            and session.challenge_expires_at
            and datetime.now() <= session.challenge_expires_at
        )
        if not valid_challenge:
            raise KycBusinessError(KycErrorCode.KYC_CHALLENGE_INVALID)
        if guided:
            guided_frames = _session_frames(db, session.id)
            if guided_frames:
                raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)
        allowed = {ID_UPLOADED, FACE_UPLOADED}
    else:
        allowed = {CONSENTED, ID_UPLOADED}
    if session.status not in allowed:
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)

    if not extension.lower() in {".jpg", ".jpeg", ".png"}:
        raise KycBusinessError(KycErrorCode.KYC_IMAGE_INVALID_FORMAT)

    inspection = inspect_and_normalize_image(content, kind, config=config, consent=session)
    path_attribute = f"{kind_value}_path"
    old_path = getattr(session, path_attribute, None)
    relative_path = store.save(kind_value, inspection.content, inspection.extension)
    setattr(session, path_attribute, relative_path)
    if old_path and old_path != relative_path:
        try:
            store.delete(old_path)
        except Exception:
            pass

    flags = list(session.flags or [])
    flags.extend(inspection.flags)
    if kind_value in {KycImageKind.FRONT.value, KycImageKind.BACK.value}:
        session.qr_payload_hash = inspection.qr_payload_hash
        session.qr_consistent = inspection.qr_consistent
        if session.status == CONSENTED:
            apply_transition(session, ID_UPLOADED)
    else:
        if guided:
            flags.extend(["guided_liveness_skipped", "liveness_steps_incomplete"])
        verifier = provider or create_kyc_provider(settings_obj=config)
        liveness = verifier.check_liveness([relative_path], challenge or "")
        session.liveness_result = liveness.result
        flags.extend(liveness.flags)
        _apply_vendor_metadata(session, liveness)
        if session.status == ID_UPLOADED:
            apply_transition(session, FACE_UPLOADED)

    session.flags = _dedupe_flags(flags)
    session.attempt_count = (session.attempt_count or 0) + 1
    db.commit()
    db.refresh(session)
    return KycUploadResponse(
        session_id=session.id,
        status=session.status,
        kind=kind,
        flags=list(session.flags or []),
        qr_consistent=session.qr_consistent,
    )


def save_liveness_frames(
    db: Session,
    user_id: int,
    session_id: int,
    frames: list[tuple[bytes, str]],
    steps: list[str],
    captured_at_ms: list[int],
    config: Settings | None = None,
    file_store: KycFileStore | None = None,
    provider: FaceVerificationProvider | None = None,
) -> KycLivenessFramesResponse:
    """Nhận tối đa 4 khung theo đúng chuỗi động tác server đã cấp."""
    config = config or settings
    store = file_store or kyc_file_store
    _ensure_enabled(config)
    session = _get_session(db, session_id, user_id)
    if session.liveness_mode != "guided":
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)
    _ensure_usable(db, session)
    if session.status not in {ID_UPLOADED, FACE_UPLOADED}:
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)
    _ensure_upload_quota(session, config)

    expected = validate_expected_steps(
        session.liveness_steps, config.KYC_GUIDED_MAX_FRAMES
    )
    provided = normalize_steps(steps)
    if (
        not expected
        or not steps_match(expected, provided)
        or not session.challenge_expires_at
        or datetime.now() > session.challenge_expires_at
    ):
        raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)

    max_frames = min(config.KYC_GUIDED_MAX_FRAMES, len(expected))
    if not 1 <= len(frames) <= max_frames:
        raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)
    if len(frames) != len(expected) or len(captured_at_ms) != len(expected):
        raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)

    timestamps: list[int] = []
    for value in captured_at_ms:
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)
        timestamps.append(value)
    for previous, current in zip(timestamps, timestamps[1:]):
        if current - previous < config.KYC_GUIDED_MIN_STEP_GAP_MS:
            raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)
    if timestamps[-1] - timestamps[0] > config.KYC_GUIDED_MAX_TOTAL_MS:
        raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)

    prepared: list[dict[str, object]] = []
    flags: list[str] = [
        flag
        for flag in (session.flags or [])
        if flag not in _REPLACEABLE_LIVENESS_FLAGS
    ]
    for index, (step, (content, extension)) in enumerate(zip(expected, frames)):
        if extension.lower() not in {".jpg", ".jpeg", ".png"}:
            raise KycBusinessError(KycErrorCode.KYC_IMAGE_INVALID_FORMAT)
        inspection = inspect_and_normalize_image(
            content,
            KycImageKind.SELFIE,
            config=config,
            consent=session,
            min_width=config.KYC_GUIDED_MIN_FRAME_WIDTH,
            min_height=config.KYC_GUIDED_MIN_FRAME_HEIGHT,
            compute_dhash=True,
        )
        if max(inspection.width, inspection.height) < config.KYC_GUIDED_MIN_FRAME_LONG_EDGE:
            raise KycBusinessError(KycErrorCode.KYC_IMAGE_LOW_RESOLUTION)
        flags.extend(inspection.flags)
        prepared.append(
            {
                "step": step,
                "position": index,
                "content": inspection.content,
                "extension": inspection.extension,
                "content_sha256": content_sha256(content),
                "dhash": inspection.dhash,
                "width": inspection.width,
                "height": inspection.height,
                "byte_size": len(inspection.content),
                "client_captured_ms": timestamps[index],
            }
        )

    hashes = [str(item["content_sha256"]) for item in prepared]
    dhases = [str(item["dhash"]) for item in prepared if item["dhash"]]
    if len(set(hashes)) != len(hashes):
        flags.append("frames_too_similar")
    for left, right in zip(dhases, dhases[1:]):
        distance = hamming_distance(left, right)
        if distance is not None and distance <= config.KYC_GUIDED_SIMILAR_DHASH_DISTANCE:
            flags.append("frames_too_similar")
            break

    old_frames = _session_frames(db, session.id)
    old_selfie_path = session.selfie_path
    saved_paths: list[str] = []
    try:
        for item in prepared:
            path = store.save(
                "liveness", item["content"], str(item["extension"])
            )
            item["path"] = path
            saved_paths.append(path)
    except Exception:
        for path in saved_paths:
            try:
                store.delete(path)
            except Exception:
                pass
        raise

    _delete_session_frames(db, old_frames, store)
    if old_selfie_path and old_selfie_path not in saved_paths:
        try:
            store.delete(old_selfie_path)
        except Exception:
            pass

    center_path = ""
    for item in prepared:
        frame = KycSessionFrame(
            session_id=session.id,
            step=str(item["step"]),
            position=int(item["position"]),
            path=str(item["path"]),
            content_sha256=str(item["content_sha256"]),
            dhash=item["dhash"],
            width=int(item["width"]),
            height=int(item["height"]),
            byte_size=int(item["byte_size"]),
            client_captured_ms=int(item["client_captured_ms"]),
        )
        db.add(frame)
        if item["step"] == CENTER:
            center_path = str(item["path"])
    if not center_path:
        raise KycBusinessError(KycErrorCode.KYC_LIVENESS_INCOMPLETE)

    session.selfie_path = center_path
    verifier = provider or create_kyc_provider(settings_obj=config)
    checker = getattr(verifier, "check_liveness_frames", None)
    if callable(checker):
        liveness = checker([str(item["path"]) for item in prepared], expected)
    else:
        liveness = verifier.check_liveness(
            [str(item["path"]) for item in prepared], "|".join(expected)
        )
    session.liveness_result = liveness.result
    flags.extend(liveness.flags)
    _apply_vendor_metadata(session, liveness)
    if session.status == ID_UPLOADED:
        apply_transition(session, FACE_UPLOADED)
    session.flags = _dedupe_flags(flags)
    session.attempt_count = (session.attempt_count or 0) + 1
    db.commit()
    db.refresh(session)
    return KycLivenessFramesResponse(
        session_id=session.id,
        status=session.status,
        steps=expected,
        frame_count=len(prepared),
        flags=list(session.flags or []),
    )


def _submit_response(session: KycSession, document: IdentityDocument) -> KycSubmitResponse:
    return KycSubmitResponse(
        session_id=session.id,
        status=session.status,
        identity_document_id=document.id,
        match_score=session.match_score,
        liveness_result=document.liveness_result,
        flags=list(session.flags or []),
        provider=session.provider,
        vendor_trace_id=session.vendor_trace_id,
        vendor_simulated=bool(session.vendor_simulated),
    )


def submit_session(
    db: Session,
    user_id: int,
    session_id: int,
    config: Settings | None = None,
    file_store: KycFileStore | None = None,
    provider: FaceVerificationProvider | None = None,
) -> KycSubmitResponse:
    config = config or settings
    store = file_store or kyc_file_store
    _ensure_enabled(config)
    session = _get_session(db, session_id, user_id)
    if session.status == SUBMITTED and session.identity_document_id:
        document = db.get(IdentityDocument, session.identity_document_id)
        if document is not None:
            return _submit_response(session, document)
    _ensure_usable(db, session)
    if session.status != FACE_UPLOADED:
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)

    required_paths = (session.front_path, session.back_path, session.selfie_path)
    if not all(required_paths) or not all(store.exists(path) for path in required_paths):
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED)

    if session.liveness_mode == "guided":
        frame_rows = _session_frames(db, session.id)
        expected = normalize_steps(session.liveness_steps)
        submit_flags = list(session.flags or [])
        if not frame_rows or len(frame_rows) < len(expected):
            submit_flags.extend(
                ["guided_liveness_skipped", "liveness_steps_incomplete"]
            )
        elif not all(store.exists(frame.path) for frame in frame_rows):
            submit_flags.append("liveness_unverified")
        session.flags = _dedupe_flags(submit_flags)

    existing = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.document_number == session.document_number)
        .first()
    )
    if existing and existing.user_id != user_id:
        raise KycBusinessError(KycErrorCode.KYC_DUPLICATE_ID)

    snapshot = {
        "document_number": session.document_number,
        "front_path": session.front_path,
        "back_path": session.back_path,
        "selfie_path": session.selfie_path,
        "issued_date": session.issued_date,
        "expiry_date": session.expiry_date,
        "liveness_result": session.liveness_result,
        "flags": list(session.flags or []),
        "attempt_count": session.attempt_count or 0,
    }
    db.commit()

    verifier = provider or create_kyc_provider(settings_obj=config)
    comparison = verifier.compare(snapshot["front_path"], snapshot["selfie_path"])
    provider_name = getattr(comparison, "provider", None) or getattr(verifier, "name", "manual")
    flags = list(snapshot["flags"])
    flags.extend(comparison.flags)
    if comparison.score is not None and config.KYC_MATCH_THRESHOLD is not None:
        flag = (
            "score_below_threshold"
            if comparison.score < config.KYC_MATCH_THRESHOLD
            else "score_above_threshold"
        )
        flags.append(flag)
    flags = _dedupe_flags(flags)
    vendor_trace_id = getattr(comparison, "vendor_trace_id", None)
    vendor_simulated = bool(getattr(comparison, "simulated", False))
    vendor_fallback_reason = getattr(comparison, "fallback_reason", None)

    claimed = (
        db.query(KycSession)
        .filter(
            KycSession.id == session_id,
            KycSession.user_id == user_id,
            KycSession.status == FACE_UPLOADED,
        )
        .update(
            {
                KycSession.status: SUBMITTED,
                KycSession.match_score: comparison.score,
                KycSession.provider: provider_name,
                KycSession.flags: flags,
                KycSession.vendor_trace_id: vendor_trace_id,
                KycSession.vendor_simulated: vendor_simulated,
                KycSession.vendor_fallback_reason: vendor_fallback_reason,
                KycSession.attempt_count: snapshot["attempt_count"] + 1,
            },
            synchronize_session=False,
        )
    )
    if claimed != 1:
        db.rollback()
        fresh = _get_session(db, session_id, user_id)
        if fresh.status == SUBMITTED and fresh.identity_document_id:
            document = db.get(IdentityDocument, fresh.identity_document_id)
            if document is not None:
                return _submit_response(fresh, document)
        if fresh.status in {SUBMITTED, APPROVED, REJECTED, EXPIRED}:
            raise KycBusinessError(KycErrorCode.KYC_SESSION_USED)
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)

    document = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.document_number == snapshot["document_number"])
        .first()
    )
    if document and document.user_id != user_id:
        db.rollback()
        raise KycBusinessError(KycErrorCode.KYC_DUPLICATE_ID)
    if document:
        document.status = "pending"
        document.reject_reason = None
        document.verified_by = None
        document.verified_at = None
    else:
        document = IdentityDocument(
            user_id=user_id,
            document_type="CCCD",
            status="pending",
        )
        db.add(document)

    document.document_number = snapshot["document_number"]
    document.front_image_url = snapshot["front_path"]
    document.back_image_url = snapshot["back_path"]
    document.issued_date = snapshot["issued_date"]
    document.expiry_date = snapshot["expiry_date"]
    document.selfie_path = snapshot["selfie_path"]
    document.match_score = comparison.score
    document.liveness_result = snapshot["liveness_result"]
    document.kyc_flags = flags
    document.kyc_provider = provider_name
    document.vendor_trace_id = vendor_trace_id
    document.vendor_simulated = vendor_simulated
    document.vendor_fallback_reason = vendor_fallback_reason
    db.flush()

    db.query(KycSession).filter(
        KycSession.id == session_id,
        KycSession.user_id == user_id,
    ).update(
        {KycSession.identity_document_id: document.id},
        synchronize_session=False,
    )
    db.commit()
    fresh = _get_session(db, session_id, user_id)
    db.refresh(document)
    return _submit_response(fresh, document)


def get_provider_status(config: Settings | None = None) -> dict[str, object]:
    """Trạng thái an toàn của provider cho admin (không có khóa hay ảnh)."""
    return describe_kyc_provider(config)


def reverify_session(
    db: Session,
    session_id: int,
    config: Settings | None = None,
    file_store: KycFileStore | None = None,
    provider: FaceVerificationProvider | None = None,
) -> KycSubmitResponse:
    """Chạy lại so khớp theo yêu cầu admin; không đổi quyết định duyệt."""
    config = config or settings
    store = file_store or kyc_file_store
    _ensure_enabled(config)
    session = _get_session(db, session_id)
    if session.status != SUBMITTED:
        raise KycBusinessError(KycErrorCode.KYC_INVALID_TRANSITION)

    paths = (session.front_path, session.selfie_path)
    if not all(paths) or not all(store.exists(path) for path in paths):
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED)

    document = None
    if session.identity_document_id:
        document = (
            db.query(IdentityDocument)
            .filter(IdentityDocument.id == session.identity_document_id)
            .first()
        )
    if document is None:
        raise KycBusinessError(
            KycErrorCode.KYC_SESSION_NOT_FOUND, "Không tìm thấy hồ sơ định danh liên kết."
        )

    verifier = provider or create_kyc_provider(settings_obj=config)
    comparison = verifier.compare(session.front_path, session.selfie_path)
    flags = _dedupe_flags(
        [*(session.flags or []), *comparison.flags, "admin_reverify"]
    )
    provider_name = getattr(comparison, "provider", None) or getattr(verifier, "name", "manual")

    document.match_score = comparison.score
    document.kyc_flags = flags
    document.kyc_provider = provider_name
    _apply_vendor_metadata(document, comparison)

    session.match_score = comparison.score
    session.flags = flags
    session.provider = provider_name
    _apply_vendor_metadata(session, comparison)

    db.commit()
    db.refresh(session)
    db.refresh(document)
    return KycSubmitResponse(
        session_id=session.id,
        status=session.status,
        identity_document_id=document.id,
        match_score=session.match_score,
        liveness_result=session.liveness_result,
        flags=list(session.flags or []),
        provider=session.provider,
        vendor_trace_id=session.vendor_trace_id,
        vendor_simulated=bool(session.vendor_simulated),
    )


def resolve_current_status(
    db: Session, user_id: int
) -> tuple[str, Optional[KycSession], Optional[IdentityDocument]]:
    """Trả trạng thái eKYC hiện hiệu lực kèm bản ghi mới nhất liên quan."""
    latest_session = (
        db.query(KycSession)
        .filter(KycSession.user_id == user_id)
        .order_by(KycSession.id.desc())
        .first()
    )
    latest_document = (
        db.query(IdentityDocument)
        .filter(IdentityDocument.user_id == user_id)
        .order_by(IdentityDocument.id.desc())
        .first()
    )

    document_status = (latest_document.status or "").upper() if latest_document else ""
    session_status = (latest_session.status or "").upper() if latest_session else ""
    if session_status in {APPROVED, REJECTED}:
        status = session_status
    elif document_status in {APPROVED, REJECTED}:
        status = document_status
    elif session_status:
        status = session_status
    else:
        status = NOT_STARTED
    return status, latest_session, latest_document


def get_me(db: Session, user_id: int) -> KycMeResponse:
    status, latest_session, latest_document = resolve_current_status(db, user_id)

    flags = list(
        getattr(latest_document, "kyc_flags", None)
        or (latest_session.flags if latest_session else [])
        or []
    )
    return KycMeResponse(
        status=status,
        document_number_masked=_mask_number(
            getattr(latest_document, "document_number", None)
            or (latest_session.document_number if latest_session else None)
        ),
        reject_reason=(
            latest_document.reject_reason if status == REJECTED and latest_document else None
        ),
        identity_document_id=latest_document.id if latest_document else None,
        match_score=(
            getattr(latest_document, "match_score", None)
            if latest_document and latest_document.match_score is not None
            else (latest_session.match_score if latest_session else None)
        ),
        liveness_result=(
            getattr(latest_document, "liveness_result", None)
            or (latest_session.liveness_result if latest_session else None)
        ),
        flags=_dedupe_flags(flags),
        expires_at=(
            latest_session.expires_at
            if latest_session and latest_session.status not in {APPROVED, REJECTED, EXPIRED}
            else None
        ),
    )


def load_admin_image(
    db: Session,
    session_id: int,
    kind: KycImageKind,
    file_store: KycFileStore | None = None,
) -> tuple[bytes, str]:
    store = file_store or kyc_file_store
    session = _get_session(db, session_id)
    kind_value = kind.value if isinstance(kind, KycImageKind) else str(kind).lower()
    relative_path = getattr(session, f"{kind_value}_path", None)
    if not relative_path or not store.exists(relative_path):
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED, "Không tìm thấy ảnh đã nộp.")
    content = store.read(relative_path)
    media_type = "image/png" if relative_path.lower().endswith(".png") else "image/jpeg"
    return content, media_type


def list_admin_frames(db: Session, session_id: int) -> list[KycAdminFrameInfo]:
    _get_session(db, session_id)
    return [
        KycAdminFrameInfo(
            id=frame.id,
            step=frame.step,
            position=frame.position,
            width=frame.width,
            height=frame.height,
            created_at=frame.created_at,
            url=f"/admin/kyc/{session_id}/frames/{frame.id}",
        )
        for frame in _session_frames(db, session_id)
    ]


def load_admin_frame(
    db: Session,
    session_id: int,
    frame_id: int,
    file_store: KycFileStore | None = None,
) -> tuple[bytes, str]:
    _get_session(db, session_id)
    frame = (
        db.query(KycSessionFrame)
        .filter(
            KycSessionFrame.id == frame_id,
            KycSessionFrame.session_id == session_id,
        )
        .first()
    )
    if frame is None:
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED, "Không tìm thấy khung quét.")
    store = file_store or kyc_file_store
    if not frame.path or not store.exists(frame.path):
        raise KycBusinessError(KycErrorCode.KYC_UPLOAD_REQUIRED, "Không tìm thấy khung quét.")
    content = store.read(frame.path)
    media_type = "image/png" if frame.path.lower().endswith(".png") else "image/jpeg"
    return content, media_type
