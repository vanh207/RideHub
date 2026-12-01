from __future__ import annotations

from typing import Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.identity_document import IdentityDocument
from app.models.user import User


def get_approved_identity_document(
    db: Session, customer_id: Optional[int]
) -> Optional[IdentityDocument]:
    if not customer_id:
        return None
    return (
        db.query(IdentityDocument)
        .filter(
            IdentityDocument.user_id == customer_id,
            func.lower(IdentityDocument.status) == "approved",
        )
        .order_by(IdentityDocument.id.desc())
        .first()
    )


def get_customer_by_id(db: Session, customer_id: Optional[int]) -> Optional[User]:
    if not customer_id:
        return None
    return db.query(User).filter(User.id == customer_id).first()
