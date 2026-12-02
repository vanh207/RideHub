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

router = APIRouter(prefix="/admin/reviews", tags=["Admin Reviews"])


class ReviewDecision(BaseModel):
    status: Literal["approved", "rejected"]
    reason: str | None = Field(default=None, max_length=1000)


def _is_pending(status: str | None) -> bool:
    return (status or "").lower() == "pending"


def _linked_kyc_session(db: Session | None, document_id: int) -> KycSession | None:
    if db is None:
        return None
    return (
        db.query(KycSession)
        .filter(KycSession.identity_document_id == document_id)
        .order_by(KycSession.id.desc())
        .first()
    )


def _sync_kyc_session_after_review(db: Session, document_id: int, decision_status: str) -> None:
    session = _linked_kyc_session(db, document_id)
    if session is None or session.status != SUBMITTED:
        return
    apply_transition(session, APPROVED if decision_status == "approved" else REJECTED)
    session.flags = sorted(set(list(session.flags or []) + ["admin_review"]))


def _store_data(store: Store) -> dict:
    owner = store.owner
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
        "business_license_url": f"/api/stores/{store.id}/business-license",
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


def _customer_data(
    document: IdentityDocument | DriverLicense,
    resource_type: str,
    db: Session | None = None,
) -> dict:
    user = document.user
    kyc_session = (
        _linked_kyc_session(db, document.id) if isinstance(document, IdentityDocument) else None
    )
    data = {
        "id": document.id,
        "resource_type": resource_type,
        "user_id": document.user_id,
        "full_name": user.full_name if user else None,
        "email": user.email if user else None,
        "phone": user.phone if user else None,
        "status": document.status,
        "reject_reason": document.reject_reason,
        "created_at": document.created_at,
    }
    if isinstance(document, IdentityDocument):
        data.update({
            "document_type": document.document_type,
            "document_number": document.document_number,
            "front_image_url": document.front_image_url,
            "back_image_url": document.back_image_url,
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
            frames = []
            if db is not None:
                frames = (
                    db.query(KycSessionFrame)
                    .filter(KycSessionFrame.session_id == kyc_session.id)
                    .order_by(KycSessionFrame.position.asc())
                    .all()
                )
            data.update({
                "kyc_session_id": kyc_session.id,
                "liveness_mode": getattr(kyc_session, "liveness_mode", "single"),
                "liveness_steps": list(getattr(kyc_session, "liveness_steps", None) or []),
                "liveness_frames": [
                    {
                        "id": frame.id,
                        "step": frame.step,
                        "position": frame.position,
                        "url": f"/api/admin/kyc/{kyc_session.id}/frames/{frame.id}",
                    }
                    for frame in frames
                ],
                "front_image_url": f"/api/admin/kyc/{kyc_session.id}/images/front",
                "back_image_url": f"/api/admin/kyc/{kyc_session.id}/images/back",
                "selfie_image_url": f"/api/admin/kyc/{kyc_session.id}/images/selfie",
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
        data.update({
            "license_class": document.license_class,
            "license_number": document.license_number,
            "image_url": document.image_url,
            "issued_date": document.issued_date,
            "expiry_date": document.expiry_date,
        })
    return data


@router.get("/queue")
def get_review_queue(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    stores = db.query(Store).filter(func.lower(Store.status) == "pending").order_by(
        Store.created_at.asc(), Store.id.asc()
    ).all()
    identity_documents = db.query(IdentityDocument).filter(
        func.lower(IdentityDocument.status) == "pending"
    ).order_by(IdentityDocument.created_at.asc(), IdentityDocument.id.asc()).all()
    driver_licenses = db.query(DriverLicense).filter(
        func.lower(DriverLicense.status) == "pending"
    ).order_by(DriverLicense.created_at.asc(), DriverLicense.id.asc()).all()

    return {
        "success": True,
        "data": {
            "stores": [_store_data(item) for item in stores if _is_pending(item.status)],
            "customers": [
                _customer_data(item, "identity_document", db)
                for item in identity_documents
                if _is_pending(item.status) and item.user and item.user.role == "customer"
            ] + [
                _customer_data(item, "driver_license", db)
                for item in driver_licenses
                if _is_pending(item.status) and item.user and item.user.role == "customer"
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
    if resource_type != "stores" and (not record.user or record.user.role != "customer"):
        raise HTTPException(status_code=404, detail="Không tìm thấy hồ sơ khách hàng.")
    if not _is_pending(record.status):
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
        _sync_kyc_session_after_review(db, record.id, decision.status)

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
