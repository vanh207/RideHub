"""Router quản lý Phương tiện (Xe máy & Ô tô) thuộc cửa hàng
Hỗ trợ: Thêm mới, xem danh sách, xem chi tiết, cập nhật thông tin xe.
Validate: Định dạng biển số xe VN, trùng biển số, giá sàn theo loại xe.
"""
import re
from datetime import datetime
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user_optional
from app.crud import vehicle as vehicle_crud
from app.crud.store_order_review import get_user_store_ids
from app.crud.vehicle import (
    ALLOWED_VEHICLE_TYPES,
    MIN_RENTAL_DURATION,
    get_max_rental_duration,
)
from app.db.session import get_db
from app.models.user import User
from app.models.vehicle import Vehicle, VehicleStatusHistory
from app.schemas.vehicle import VehicleCreate, VehicleResponse,VehicleSearchResponse, VehicleUpdate, VehicleStatusChangeRequest, VehicleStatusHistoryResponse
from app.services.policy import db_policy_resolver
from app.services.vehicle_state_machine import validate_and_transition_status, TRANSITION_RULES

router = APIRouter(prefix="/vehicles", tags=["Vehicles Management"])


def _enforce_store_vehicle_scope(db: Session, current_user: Optional[User], target_store_id: Optional[int]) -> Optional[int]:
    if not current_user:
        return target_store_id
    role = (current_user.role or "").lower()
    if role in ("admin", "operator"):
        return target_store_id
    allowed_ids = get_user_store_ids(db, current_user)
    if not allowed_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản chưa được liên kết với cửa hàng nào.",
        )
    if target_store_id is not None and target_store_id in allowed_ids:
        return target_store_id
    if target_store_id is None:
        return allowed_ids[0]
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Bạn không có quyền thao tác trên xe của cửa hàng khác.",
    )


def _to_local_naive(value: datetime) -> datetime:
    """Chuyển datetime có timezone về giờ địa phương dạng naive.

    MySQL TIMESTAMP đang lưu giờ Việt Nam, nên bỏ timezone trước khi so sánh.
    """
    if value.tzinfo is not None:
        return value.astimezone().replace(tzinfo=None)
    return value

# thêm 
@router.post("", response_model=VehicleResponse, status_code=status.HTTP_201_CREATED)
def create_vehicle(
    payload: VehicleCreate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Thêm phương tiện mới vào cửa hàng, validate biển số và giá thuê."""
    if current_user and (current_user.role or "").lower() not in ("admin", "operator"):
        allowed_ids = get_user_store_ids(db, current_user)
        if not allowed_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tài khoản chưa có cửa hàng được duyệt để thêm xe.",
            )
        if payload.store_id not in allowed_ids:
            payload.store_id = allowed_ids[0]
    
    plate = re.sub(r"\s+", " ", payload.plate_number.strip().upper())
    payload.plate_number = plate

    pattern = r"^[0-9]{2}[A-Z0-9]{1,2}[- ]?[0-9]{4,5}(\.[0-9]{2})?$"
    if not re.match(pattern, plate):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Biển số xe không đúng định dạng chuẩn Việt Nam (VD: 30A-123.45 hoặc 29B1-123.45)!"
        )

    existing = db.query(Vehicle).filter(Vehicle.plate_number == plate).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Biển số xe '{plate}' đã được đăng ký trên hệ thống!"
        )

    v_type = payload.vehicle_type.upper()
    if v_type not in ["MOTORBIKE", "CAR"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Loại phương tiện (vehicle_type) chỉ được là 'MOTORBIKE' hoặc 'CAR'!"
        )

    if payload.price_per_day <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giá thuê ngày phải lớn hơn 0!"
        )

    if v_type == "CAR" and payload.price_per_day < 300000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giá thuê ô tô theo ngày tối thiểu từ 300.000 VNĐ!"
        )
    if v_type == "MOTORBIKE" and payload.price_per_day < 50000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giá thuê xe máy theo ngày tối thiểu từ 50.000 VNĐ!"
        )

    vehicle = Vehicle(**payload.model_dump())
    db.add(vehicle)
    db.commit()
    db.refresh(vehicle)
    return vehicle

# xem danh sách xe
@router.get("", response_model=List[VehicleResponse])
def list_vehicles(
    store_id: Optional[int] = Query(None, description="Lọc theo mã cửa hàng"),
    mine: bool = Query(False, description="Chỉ lấy danh sách xe thuộc các cửa hàng của tài khoản đang đăng nhập"),
    vehicle_type: Optional[str] = Query(None, description="Lọc loại: MOTORBIKE hoặc CAR"),
    status: Optional[str] = Query(None, description="Lọc trạng thái: AVAILABLE, RENTED, MAINTENANCE"),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Lấy danh sách xe, hỗ trợ lọc theo cửa hàng, loại xe và trạng thái hoạt động."""
    query = db.query(Vehicle)
    if mine:
        if not current_user:
            raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để xem xe của cửa hàng.")
        if (current_user.role or "").lower() not in ("admin", "operator"):
            allowed_ids = get_user_store_ids(db, current_user)
            if not allowed_ids:
                return []
            if store_id is not None:
                if store_id not in allowed_ids:
                    raise HTTPException(status_code=403, detail="Bạn không có quyền xem kho xe của cửa hàng khác.")
                query = query.filter(Vehicle.store_id == store_id)
            else:
                query = query.filter(Vehicle.store_id.in_(allowed_ids))
        elif store_id is not None:
            query = query.filter(Vehicle.store_id == store_id)
    elif store_id is not None:
        query = query.filter(Vehicle.store_id == store_id)
    if vehicle_type is not None:
        query = query.filter(Vehicle.vehicle_type == vehicle_type.upper())
    if status is not None:
        query = query.filter(Vehicle.current_status == status.upper())
    
    return query.order_by(Vehicle.id.desc()).all()

@router.get(
    "/search",
    response_model=VehicleSearchResponse,
    summary="Tìm xe công khai theo khu vực, loại, giá và thời gian trống",
    tags=["Vehicles (Public)"],
)
def search_public_vehicles(
    area: Optional[str] = Query(
        None,
        description=(
            "Khu vực cần tìm. Khớp không phân biệt hoa thường với "
            "stores.city hoặc delivery_points.area đang hoạt động. "
            "Ví dụ: Hà Nội, Quận Cầu Giấy."
        ),
    ),
    vehicle_type: Optional[str] = Query(
        None,
        description="Loại xe: MOTORBIKE hoặc CAR. Giá trị khác trả 422.",
    ),
    min_price: Optional[float] = Query(
        None,
        ge=0,
        description="Giá thuê ngày tối thiểu (VNĐ/ngày). Ví dụ: 100000.",
    ),
    max_price: Optional[float] = Query(
        None,
        ge=0,
        description="Giá thuê ngày tối đa (VNĐ/ngày). Ví dụ: 800000.",
    ),
    brand: Optional[str] = Query(None, max_length=100),
    eco_only: bool = Query(False, description="Chỉ xe điện hoặc xe hybrid."),
    transmission: Optional[str] = Query(
        None,
        max_length=100,
        description="Loại hộp số: automatic, manual hoặc cả hai, phân tách bằng dấu phẩy.",
    ),
    start_time: Optional[datetime] = Query(
        None,
        description=(
            "Thời gian bắt đầu thuê dạng ISO 8601. "
            "Ví dụ: 2026-12-20T09:00:00."
        ),
    ),
    end_time: Optional[datetime] = Query(
        None,
        description=(
            "Thời gian kết thúc thuê dạng ISO 8601. "
            "Ví dụ: 2026-12-20T13:00:00."
        ),
    ),
    sort: Literal["price_asc", "price_desc", "newest"] = Query(
        "price_asc",
        description="Sắp xếp: price_asc (mặc định), price_desc, newest.",
    ),
    page: int = Query(1, ge=1, description="Trang hiện tại, bắt đầu từ 1."),
    page_size: int = Query(
        12, ge=1, le=50, description="Số xe mỗi trang, từ 1 đến 50."
    ),
    db: Session = Depends(get_db),
):
    """Tìm xe công khai theo khu vực, loại, giá và khoảng thời gian trống.

    API không yêu cầu đăng nhập và chỉ đọc dữ liệu.

    Ví dụ tham số:
    - Không lọc thời gian: ``/api/vehicles/search?area=Hà Nội``
    - Lọc theo giá: ``/api/vehicles/search?min_price=100000&max_price=800000``
    - Lọc theo thời gian: ``/api/vehicles/search?start_time=2026-12-20T09:00:00&end_time=2026-12-20T13:00:00``

    Khi có thời gian, hệ thống áp dụng BR-02 (tối thiểu 4 giờ, tối đa 30 ngày)
    và BR-07 (đệm 60 phút ở cả hai đầu). Kết quả chỉ gồm xe còn trống theo
    booking, giữ chỗ còn hiệu lực và lịch chặn đang hoạt động.
    """
    if (
        min_price is not None
        and max_price is not None
        and min_price > max_price
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="min_price không được lớn hơn max_price.",
        )

    if (start_time is None) != (end_time is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phải truyền đủ cả start_time và end_time.",
        )

    policy = db_policy_resolver(db)
    if start_time is not None and end_time is not None:
        start_time = _to_local_naive(start_time)
        end_time = _to_local_naive(end_time)
        if end_time <= start_time:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="end_time phải lớn hơn start_time.",
            )

        duration = end_time - start_time
        if duration < MIN_RENTAL_DURATION:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Thời gian thuê tối thiểu là 4 giờ theo BR-02.",
            )
        max_duration = get_max_rental_duration(policy)
        if duration > max_duration:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Thời gian thuê tối đa là {max_duration.days} ngày theo BR-02.",
            )

    normalized_vehicle_type = None
    if vehicle_type is not None:
        normalized_vehicle_type = vehicle_type.strip().upper()
        if normalized_vehicle_type not in ALLOWED_VEHICLE_TYPES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="vehicle_type chỉ hỗ trợ MOTORBIKE hoặc CAR.",
            )

    normalized_transmission = None
    if transmission is not None:
        normalized_transmission = {
            value.strip().lower()
            for value in transmission.split(",")
            if value.strip()
        }
        if not normalized_transmission.issubset({"automatic", "manual"}):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="transmission chỉ hỗ trợ automatic hoặc manual.",
            )

    normalized_area = area.strip() if area is not None else None
    if normalized_area == "":
        normalized_area = None

    items, total = vehicle_crud.search_public_vehicles(
        db,
        area=normalized_area,
        vehicle_type=normalized_vehicle_type,
        min_price=min_price,
        max_price=max_price,
        brand=brand.strip() if brand and brand.strip() else None,
        eco_only=eco_only,
        transmission=normalized_transmission,
        start_time=start_time,
        end_time=end_time,
        sort=sort,
        page=page,
        page_size=page_size,
        policy=policy,
    )

    return VehicleSearchResponse(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
    )


# xem chi tiết xe
@router.get("/{vehicle_id}", response_model=VehicleResponse)
def get_vehicle(vehicle_id: int, db: Session = Depends(get_db)):
    """Xem chi tiết thông số một chiếc xe theo ID."""
    vehicle = db.query(Vehicle).filter(Vehicle.id == vehicle_id).first()
    if not vehicle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phương tiện với ID={vehicle_id}!"
        )
    return vehicle

# cập nhật thông tin xe
@router.put("/{vehicle_id}", response_model=VehicleResponse)
@router.patch("/{vehicle_id}", response_model=VehicleResponse)
def update_vehicle(
    vehicle_id: int,
    payload: VehicleUpdate,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Sửa thông tin xe (giá thuê, trạng thái, mô tả...)."""
    vehicle = db.query(Vehicle).filter(Vehicle.id == vehicle_id).first()
    if not vehicle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phương tiện với ID={vehicle_id}!"
        )
    _enforce_store_vehicle_scope(db, current_user, vehicle.store_id)

    if payload.price_per_day is not None and payload.price_per_day <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Giá thuê ngày phải lớn hơn 0!"
        )

    for field, value in payload.model_dump(exclude_unset=True).items():
        if field == "store_id":
            _enforce_store_vehicle_scope(db, current_user, value)
        setattr(vehicle, field, value)

    db.commit()
    db.refresh(vehicle)
    return vehicle

# chuyển đổi trạng thái xe kèm ghi Audit Log
@router.post("/{vehicle_id}/status", response_model=VehicleResponse)
def change_vehicle_status(
    vehicle_id: int,
    payload: VehicleStatusChangeRequest,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Đổi trạng thái xe qua máy trạng thái (State Machine) và lưu Audit Log."""
    vehicle = db.query(Vehicle).filter(Vehicle.id == vehicle_id).first()
    if not vehicle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phương tiện với ID={vehicle_id}!"
        )
    _enforce_store_vehicle_scope(db, current_user, vehicle.store_id)

    validate_and_transition_status(
        vehicle=vehicle,
        new_status=payload.new_status,
        changed_by=payload.changed_by,
        reason=payload.reason,
        note=payload.note,
        db=db
    )

    db.commit()
    db.refresh(vehicle)
    return vehicle


# xem lịch sử đổi trạng thái và audit log của một chiếc xe
@router.get("/{vehicle_id}/history", response_model=List[VehicleStatusHistoryResponse])
def get_vehicle_status_history(vehicle_id: int, db: Session = Depends(get_db)):
    """Lấy toàn bộ lịch sử thay đổi trạng thái (Audit Log) của một phương tiện."""
    vehicle = db.query(Vehicle).filter(Vehicle.id == vehicle_id).first()
    if not vehicle:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy phương tiện với ID={vehicle_id}!"
        )

    logs = (
        db.query(VehicleStatusHistory)
        .filter(VehicleStatusHistory.vehicle_id == vehicle_id)
        .order_by(VehicleStatusHistory.created_at.desc(), VehicleStatusHistory.id.desc())
        .all()
    )
    return logs


# lấy danh sách quy tắc chuyển trạng thái (để Frontend hiển thị nút)
@router.get("/state-machine/transitions")
def get_state_machine_rules():
    """Trả về ma trận trạng thái hợp lệ của hệ thống."""
    return {
        "status_rules": TRANSITION_RULES,
        "description": "Danh sách các trạng thái và các bước chuyển tiếp hợp lệ"
    }


@router.get("/{vehicle_id}/reviews", summary="Lấy danh sách đánh giá của một phương tiện")
def get_vehicle_reviews(vehicle_id: int, db: Session = Depends(get_db)):
    from app.models.booking import Booking
    from app.models.feedback import Review
    from app.models.user import User

    rows = (
        db.query(Review, User.full_name)
        .join(Booking, Review.booking_id == Booking.id)
        .outerjoin(User, Review.reviewer_id == User.id)
        .filter(Booking.vehicle_id == vehicle_id)
        .order_by(Review.id.desc())
        .all()
    )
    items = [
        {
            "id": r.id,
            "booking_id": r.booking_id,
            "rating": r.rating,
            "comment": r.comment or "",
            "reviewer_name": full_name or "Khách thuê RideHub",
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r, full_name in rows
    ]
    avg = round(sum(i["rating"] for i in items) / len(items), 1) if items else 0.0
    return {"success": True, "total": len(items), "average_rating": avg, "items": items}