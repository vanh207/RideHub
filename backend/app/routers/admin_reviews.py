from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin
from app.core.kyc_status import APPROVED, REJECTED, SUBMITTED, apply_transition
from app.db.session import get_db
from app.models.driver_license import DriverLicense
from app.models.identity_document import IdentityDocument
from app.models.kyc_session import KycSession, KycSessionFrame
from app.models.notification import Notification
from app.models.role import Role, UserRole
from app.models.store import Store
from app.models.user import User
from app.services.kyc_file_store import LocalKycFileStore

router = APIRouter(prefix="/admin/reviews", tags=["Admin Reviews"])


class ReviewDecision(BaseModel):
    status: Literal["approved", "rejected"]
    reason: str | None = Field(default=None, max_length=1000)
    allow_override: bool = False


def _is_pending(status: str | None) -> bool:
    return (status or "").lower() == "pending"


def _is_reviewable_customer_role(role: str | None) -> bool:
    return (role or "customer").strip().lower() in {"customer", "store_owner"}


def _matches_review_status(status: str | None, review_status: str) -> bool:
    if review_status == "all":
        return True
    return (status or "").strip().lower() == review_status


def _linked_kyc_session(db: Session | None, document_id: int) -> KycSession | None:
    if db is None:
        return None
    return (
        db.query(KycSession)
        .filter(KycSession.identity_document_id == document_id)
        .order_by(KycSession.id.desc())
        .first()
    )


def _sync_kyc_session_after_review(
    db: Session, document_id: int, decision_status: str, allow_override: bool = False
) -> None:
    session = _linked_kyc_session(db, document_id)
    if session is None:
        return
    if session.status == SUBMITTED:
        apply_transition(session, APPROVED if decision_status == "approved" else REJECTED)
    elif allow_override and session.status in {APPROVED, REJECTED}:
        session.status = APPROVED if decision_status == "approved" else REJECTED
    else:
        return
    session.flags = sorted(set(list(session.flags or []) + ["admin_review"]))


def _store_data(store: Store) -> dict:
    owner = store.owner
    license_file = getattr(store, "business_license_file", None)
    return {
        "id": store.id,
        "name": store.name,
        "description": store.description,
        "phone": store.phone,
        "email": store.email,
        "address": store.address,
        "city": store.city,
        "district": store.district,
        "ward": store.ward,
        "address_detail": store.address_detail,
        "business_license": store.business_license,
        "business_license_url": (
            f"/api/stores/{store.id}/business-license" if license_file else None
        ),
        "business_license_is_pdf": str(license_file or "").lower().endswith(".pdf"),
        "status": store.status,
        "reject_reason": store.reject_reason,
        "created_at": store.created_at,
        "owner": {
            "id": owner.id,
            "full_name": owner.full_name,
            "email": owner.email,
            "phone": owner.phone,
        } if owner else None,
    }


_kyc_file_store = LocalKycFileStore()


def _has_kyc_media(val: str | None) -> bool:
    if not val:
        return False
    s = str(val).strip()
    if not s:
        return False
    if s.startswith(("http://", "https://", "/", "data:")):
        return True
    return _kyc_file_store.exists(s)


def _customer_data(
    document: IdentityDocument | DriverLicense,
    resource_type: str,
    db: Session | None = None,
) -> dict:
    user = document.user
    kyc_session = (
        _linked_kyc_session(db, document.id) if isinstance(document, IdentityDocument) else None
    )
    submitted_name = (
        ((kyc_session.full_name or "").strip() if kyc_session else "")
        or ((user.full_name or "").strip() if user else "")
        or None
    )
    data = {
        "id": document.id,
        "resource_type": resource_type,
        "user_id": document.user_id,
        "full_name": submitted_name,
        "account_name": user.full_name if user else None,
        "email": user.email if user else None,
        "phone": user.phone if user else None,
        "status": document.status,
        "reject_reason": document.reject_reason,
        "created_at": document.created_at,
    }
    if isinstance(document, IdentityDocument):
        def _resolve_doc_img(val: str | None, kind: str) -> str | None:
            if not val:
                return None
            if val.startswith(("http://", "https://", "/", "data:")):
                return val
            if not _kyc_file_store.exists(val):
                return None
            return f"/api/admin/kyc/identity-documents/{document.id}/images/{kind}"

        front_url = _resolve_doc_img(document.front_image_url, "front")
        back_url = _resolve_doc_img(document.back_image_url, "back")
        selfie_url = _resolve_doc_img(getattr(document, "selfie_path", None), "selfie")

        data.update({
            "document_type": document.document_type,
            "document_number": document.document_number,
            "cccd_name": submitted_name,
            "address": user.address if user else None,
            "date_of_birth": user.date_of_birth if user else None,
            "front_image_url": front_url,
            "back_image_url": back_url,
            "selfie_image_url": selfie_url,
            "issued_date": document.issued_date,
            "expiry_date": document.expiry_date,
            "match_score": getattr(document, "match_score", None),
            "liveness_result": getattr(document, "liveness_result", None),
            "kyc_flags": getattr(document, "kyc_flags", None) or [],
            "kyc_provider": getattr(document, "kyc_provider", None),
            "vendor_trace_id": getattr(document, "vendor_trace_id", None),
            "vendor_simulated": bool(getattr(document, "vendor_simulated", False)),
            "vendor_fallback_reason": getattr(document, "vendor_fallback_reason", None),
        })
        if kyc_session is not None:
            sess_front = getattr(kyc_session, "front_path", None)
            sess_back = getattr(kyc_session, "back_path", None)
            sess_selfie = getattr(kyc_session, "selfie_path", None)
            data.update({
                "kyc_session_id": kyc_session.id,
                "cccd_name": (kyc_session.full_name or "").strip() or data["cccd_name"],
                "address": (kyc_session.address or "").strip() or data["address"],
                "date_of_birth": kyc_session.date_of_birth or data["date_of_birth"],
                "gender": kyc_session.gender,
                "front_image_url": (
                    f"/api/admin/kyc/{kyc_session.id}/images/front"
                    if _has_kyc_media(sess_front)
                    else data["front_image_url"]
                ),
                "back_image_url": (
                    f"/api/admin/kyc/{kyc_session.id}/images/back"
                    if _has_kyc_media(sess_back)
                    else data["back_image_url"]
                ),
                "selfie_image_url": (
                    f"/api/admin/kyc/{kyc_session.id}/images/selfie"
                    if _has_kyc_media(sess_selfie)
                    else data["selfie_image_url"]
                ),
                "vendor_trace_id": data["vendor_trace_id"] or getattr(
                    kyc_session, "vendor_trace_id", None
                ),
                "vendor_simulated": data["vendor_simulated"] or bool(
                    getattr(kyc_session, "vendor_simulated", False)
                ),
                "vendor_fallback_reason": data["vendor_fallback_reason"] or getattr(
                    kyc_session, "vendor_fallback_reason", None
                ),
            })
    else:
        raw_img = (document.image_url or "").strip()
        front_part, back_part = (
            [p.strip() for p in raw_img.split("|", 1)]
            if "|" in raw_img
            else (raw_img, "")
        )
        lic_front_url = (
            front_part
            if front_part.startswith(("http://", "https://", "/", "data:"))
            else (
                f"/api/admin/kyc/driver-licenses/{document.id}/images/front"
                if front_part and _kyc_file_store.exists(front_part)
                else None
            )
        )
        lic_back_url = (
            back_part
            if back_part.startswith(("http://", "https://", "/", "data:"))
            else (
                f"/api/admin/kyc/driver-licenses/{document.id}/images/back"
                if back_part and _kyc_file_store.exists(back_part)
                else None
            )
        )
        data.update({
            "license_class": document.license_class,
            "license_number": document.license_number,
            "image_url": lic_front_url or None,
            "front_image_url": lic_front_url,
            "back_image_url": lic_back_url,
            "issued_date": document.issued_date,
            "expiry_date": document.expiry_date,
        })
    return data


@router.get("/queue")
def get_review_queue(
    review_status: Literal["pending", "approved", "rejected", "all"] = "pending",
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    store_query = db.query(Store)
    id_query = db.query(IdentityDocument)
    lic_query = db.query(DriverLicense)
    if review_status != "all":
        store_query = store_query.filter(func.lower(Store.status) == review_status)
        id_query = id_query.filter(func.lower(IdentityDocument.status) == review_status)
        lic_query = lic_query.filter(func.lower(DriverLicense.status) == review_status)

    stores = store_query.order_by(Store.created_at.desc(), Store.id.desc()).all()
    identity_documents = id_query.order_by(IdentityDocument.created_at.desc(), IdentityDocument.id.desc()).all()
    driver_licenses = lic_query.order_by(DriverLicense.created_at.desc(), DriverLicense.id.desc()).all()

    return {
        "success": True,
        "data": {
            "stores": [
                _store_data(item)
                for item in stores
                if _matches_review_status(item.status, review_status)
            ],
            "customers": [
                _customer_data(item, "identity_document", db)
                for item in identity_documents
                if _matches_review_status(item.status, review_status)
                and item.user
                and _is_reviewable_customer_role(item.user.role)
            ] + [
                _customer_data(item, "driver_license", db)
                for item in driver_licenses
                if _matches_review_status(item.status, review_status)
                and item.user
                and _is_reviewable_customer_role(item.user.role)
            ],
        },
    }


@router.patch("/{resource_type}/{item_id}")
def decide_review(
    resource_type: Literal["stores", "identity-documents", "driver-licenses"],
    item_id: int,
    decision: ReviewDecision,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    reason = decision.reason.strip() if decision.reason else None
    if decision.status == "rejected" and not reason:
        raise HTTPException(status_code=422, detail="Vui lòng nhập lý do từ chối.")

    model = {
        "stores": Store,
        "identity-documents": IdentityDocument,
        "driver-licenses": DriverLicense,
    }[resource_type]
    record = db.query(model).filter(model.id == item_id).with_for_update().first()
    if record is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ.")
    if resource_type != "stores" and (not record.user or not _is_reviewable_customer_role(record.user.role)):
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ khách hàng.")
    if not decision.allow_override and not _is_pending(record.status):
        raise HTTPException(status_code=409, detail="Hồ sơ này đã được xử lý.")

    is_store = resource_type == "stores"
    record.status = decision.status.upper() if is_store else decision.status
    record.reject_reason = reason if decision.status == "rejected" else None
    if is_store:
        record.approved_by = admin.id
        record.approved_at = datetime.now()
        if decision.status == "approved" and record.owner_id:
            store_role = db.query(Role).filter(Role.code == "store_owner").first()
            if not store_role:
                store_role = Role(code="store_owner", name="Chủ cửa hàng")
                db.add(store_role)
                db.flush()
            db.query(UserRole).filter(UserRole.user_id == record.owner_id).delete(synchronize_session=False)
            db.add(UserRole(user_id=record.owner_id, role_id=store_role.id))
            db.add(
                Notification(
                    role="store_owner",
                    user_id=record.owner_id,
                    type="system",
                    title="Đăng ký cửa hàng đã được phê duyệt",
                    body=f"Hồ sơ cửa hàng '{record.name}' đã được Admin phê duyệt. Tài khoản của bạn đã được nâng cấp lên Chủ cửa hàng.",
                    link="pages/store-orders.html",
                )
            )
        elif decision.status == "rejected" and record.owner_id:
            db.add(
                Notification(
                    role="customer",
                    user_id=record.owner_id,
                    type="alert",
                    title="Đăng ký cửa hàng bị từ chối",
                    body=f"Hồ sơ cửa hàng '{record.name}' chưa được duyệt. Lý do: {reason}",
                    link="profile.html#store",
                )
            )
    else:
        record.verified_by = admin.id
        record.verified_at = datetime.now()
        doc_label = "CCCD eKYC" if resource_type == "identity-documents" else "Giấy phép lái xe (GPLX)"
        if record.user_id:
            db.add(
                Notification(
                    role="customer",
                    user_id=record.user_id,
                    type="system" if decision.status == "approved" else "alert",
                    title=f"Hồ sơ {doc_label} {'đã được duyệt' if decision.status == 'approved' else 'bị từ chối'}",
                    body=(
                        f"{doc_label} của bạn đã được Admin phê duyệt."
                        if decision.status == "approved"
                        else f"{doc_label} của bạn chưa đạt yêu cầu. Lý do: {reason}"
                    ),
                    link="profile.html",
                )
            )

    if resource_type == "identity-documents":
        _sync_kyc_session_after_review(
            db, record.id, decision.status, allow_override=decision.allow_override
        )

    db.commit()
    db.refresh(record)
    return {
        "success": True,
        "message": "Đã cập nhật kết quả duyệt hồ sơ.",
        "data": {
            "id": record.id,
            "status": record.status,
            "reject_reason": record.reject_reason,
        },
    }


@router.delete("/{resource_type}/{item_id}")
def delete_review_record(
    resource_type: Literal["stores", "identity-documents", "driver-licenses"],
    item_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    """Xóa vĩnh viễn hồ sơ cửa hàng / CCCD / GPLX kèm phiên eKYC và tệp ảnh liên quan (Admin)."""
    model = {
        "stores": Store,
        "identity-documents": IdentityDocument,
        "driver-licenses": DriverLicense,
    }[resource_type]
    record = db.query(model).filter(model.id == item_id).first()
    if record is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ cần xóa.")

    file_store = LocalKycFileStore()
    if resource_type == "identity-documents":
        for attr in ("front_image_url", "back_image_url", "selfie_path"):
            rel = getattr(record, attr, None)
            if rel and "/" in rel and not rel.startswith(("http", "/")):
                try:
                    file_store.delete(rel)
                except Exception:
                    pass
        sessions = db.query(KycSession).filter(KycSession.identity_document_id == record.id).all()
        for sess in sessions:
            for attr in ("front_image_path", "back_image_path", "selfie_image_path", "front_path", "back_path", "selfie_path"):
                rel_path = getattr(sess, attr, None)
                if rel_path:
                    try:
                        file_store.delete(rel_path)
                    except Exception:
                        pass
            db.delete(sess)
    elif resource_type == "driver-licenses":
        raw_img = getattr(record, "image_url", None) or ""
        for part in raw_img.split("|"):
            rel = part.strip()
            if rel and "/" in rel and not rel.startswith(("http", "/")):
                try:
                    file_store.delete(rel)
                except Exception:
                    pass

    db.delete(record)
    db.commit()
    return {"success": True, "message": "Đã xóa hồ sơ thành công."}
