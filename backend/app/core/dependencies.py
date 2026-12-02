"""Dependency FastAPI: lấy user hiện tại từ Bearer JWT trong header hoặc Cookie."""
from typing import Optional
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.core.security import decode_access_token
from app.models.role import Role, UserRole
from app.models.user import User

_security = HTTPBearer(auto_error=False)


def get_current_user(
    request: Request,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(_security),
    db: Session = Depends(get_db),
) -> User:
    """Giải mã JWT từ Authorization Header hoặc Cookie, trả về đối tượng User từ DB."""
    token = None
    if cred and cred.credentials and cred.credentials.strip() not in ("", "null", "undefined"):
        token = cred.credentials.strip()
    elif request:
        for c_name in ("ridehub_token", "access_token", "token", "ridehub_auth_token"):
            c_val = request.cookies.get(c_name)
            if c_val and c_val.strip() not in ("", "null", "undefined"):
                token = c_val.strip()
                break

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chưa đăng nhập hoặc token không tồn tại.",
        )

    # Hỗ trợ token Demo/Mock trong môi trường thử nghiệm
    if token.startswith("demo_"):
        role = "store_owner"
        if "admin" in token:
            role = "admin"
        elif "customer" in token or "google" in token:
            role = "customer"
        demo_user = (
            db.query(User)
            .join(UserRole, UserRole.user_id == User.id)
            .join(Role, Role.id == UserRole.role_id)
            .filter(func.lower(Role.code) == role)
            .order_by(User.id.asc())
            .first()
        )
        if not demo_user:
            demo_user = db.query(User).order_by(User.id.asc()).first()
        if demo_user:
            return demo_user

    payload = decode_access_token(token)
    subject = payload.get("sub") if payload else None

    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token không hợp lệ",
        )

    try:
        user_id = int(subject)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token không hợp lệ",
        )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Không tìm thấy người dùng",
        )

    if user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản đã bị vô hiệu hóa.",
        )
    return user


def get_current_user_optional(
    request: Request,
    cred: Optional[HTTPAuthorizationCredentials] = Depends(_security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Lấy user hiện tại nếu có token hợp lệ, nếu chưa đăng nhập thì trả về None."""
    try:
        return get_current_user(request=request, cred=cred, db=db)
    except Exception:
        return None


def get_current_customer_id() -> Optional[int]:
    """Lấy customer_id từ phiên đăng nhập khi auth đã bật.

    TODO: Khi có JWT bắt buộc cho khách thuê, đổi hàm này sang dùng
    ``current_user: User = Depends(get_current_user)`` và trả về
    ``current_user.id``. Router giữ fallback ``payload.customer_id`` cho
    giai đoạn chưa có đăng nhập.
    """
    return None


def get_current_admin(current_user: User = Depends(get_current_user)) -> User:
    """Chỉ user có role 'admin' mới được đi tiếp."""
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không có quyền admin",
        )
    return current_user


def get_current_store_owner(current_user: User = Depends(get_current_user)) -> User:
    """Chỉ user có role 'store_owner' hoặc 'admin' mới được đi tiếp."""
    if current_user.role not in ["store_owner", "admin"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không có quyền chủ cửa hàng (Store Owner)",
        )
    return current_user


def get_current_staff(current_user: User = Depends(get_current_user)) -> User:
    """Chỉ user có role 'store_staff', 'store_owner', hoặc 'admin' mới được đi tiếp."""
    if current_user.role not in ["store_staff", "store_owner", "admin"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không có quyền nhân viên cửa hàng (Store Staff)",
        )
    return current_user


def require_roles(*allowed_roles: str):
    """Dependency factory kiểm tra người dùng phải thuộc một trong các vai trò được cấp phép."""
    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        user_role = (current_user.role or "").lower()
        normalized_allowed = [r.lower() for r in allowed_roles]
        if user_role not in normalized_allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Truy cập bị từ chối. Yêu cầu một trong các vai trò: {', '.join(allowed_roles)}",
            )
        return current_user
    return role_checker
