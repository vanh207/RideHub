from pathlib import Path
from typing import Optional

from datetime import date
from app.schemas.store_revenue import StoreRevenueReportResponse
from app.crud.store_revenue import get_store_revenue_report

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.controllers.store_controller import register_store_controller
from app.core.dependencies import get_current_user, get_current_user_optional
from app.core.store_rate_limit import limit_store_registration
from app.core.store_errors import StoreAPIError
from app.crud.booking_cancellation import (
    BookingCancellationError,
    BookingNotFoundError,
    BookingPermissionError,
    BookingStateError,
)
from app.crud.store_order_review import (
    BookingValidationError,
    get_store_orders_list,
    store_confirm_booking,
    store_reject_booking,
)
from app.db.session import get_db
from app.middleware.store_upload import resolve_private_upload
from app.models.store import Store
from app.models.user import User
from app.schemas.booking import (
    StoreOrderConfirmRequest,
    StoreOrderConfirmResponse,
    StoreOrderListResponse,
    StoreOrderRejectRequest,
    StoreOrderRejectResponse,
)

router = APIRouter(prefix="/stores", tags=["Stores"])



@router.post("/register", status_code=201)
async def register_store_endpoint(
    request: Request,
    name: str | None = Form(None),
    description: str | None = Form(None),
    phone: str | None = Form(None),
    email: str | None = Form(None),
    province: str | None = Form(None),
    district: str | None = Form(None),
    ward: str | None = Form(None),
    address_detail: str | None = Form(None),
    business_license_number: str | None = Form(None),
    business_license_file: UploadFile | None = File(None),
    logo: UploadFile | None = File(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    _: None = Depends(limit_store_registration),
):
    content_type = request.headers.get("content-type", "").lower()
    if not content_type.startswith("multipart/form-data"):
        raise StoreAPIError(415, "Yêu cầu phải sử dụng multipart/form-data.")

    store = await register_store_controller(
        db=db,
        owner_id=current_user.id,
        fields={
            "name": name,
            "description": description,
            "phone": phone,
            "email": email,
            "province": province,
            "district": district,
            "ward": ward,
            "address_detail": address_detail,
            "business_license_number": business_license_number,
        },
        business_license_file=business_license_file,
        logo_file=logo,
    )
    return {
        "success": True,
        "message": "Đăng ký cửa hàng thành công, vui lòng chờ duyệt",
        "data": {
            "id": store.id,
            "name": store.name,
            "status": store.status,
            "created_at": store.created_at.isoformat(),
        },
    }


@router.get("/{store_id}/business-license")
def get_business_license(
    store_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    store = db.query(Store).filter(Store.id == store_id).first()
    if store is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy cửa hàng.")
    if current_user.role != "admin" and store.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Bạn không có quyền xem giấy phép của cửa hàng này.")

    file_path = resolve_private_upload(store.business_license_file)
    if file_path is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp giấy phép kinh doanh.")
    allowed_extensions = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".png": "image/png"}
    media_type = allowed_extensions.get(Path(file_path).suffix.lower())
    if media_type is None:
        raise HTTPException(status_code=415, detail="Định dạng giấy phép được lưu không hợp lệ.")
    return FileResponse(
        file_path,
        media_type=media_type,
        filename=f"business-license-{store.id}{Path(file_path).suffix.lower()}",
    )


# ==============================================================================
# QUẢN LÝ ĐƠN HÀNG CỬA HÀNG (TF1A595)
# ==============================================================================

@router.get(
    "/{store_id}/orders",
    response_model=StoreOrderListResponse,
    summary="Danh sách đơn đặt xe của cửa hàng theo store_id (TF1A595)",
)
def get_store_orders_by_id(
    store_id: int,
    status: str = Query("all", description="Bộ lọc trạng thái: all, pending, approved, cancelled, in_progress"),
    search: Optional[str] = Query(None, description="Từ khóa tìm kiếm"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return get_store_orders_list(
            db,
            user=current_user,
            store_id=store_id,
            status_filter=status,
            search=search,
            page=page,
            page_size=page_size,
        )
    except BookingPermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.post(
    "/{store_id}/orders/{booking_id}/confirm",
    response_model=StoreOrderConfirmResponse,
    summary="Cửa hàng duyệt xác nhận đơn đặt xe theo store_id (TF1A595)",
)
def confirm_store_order(
    store_id: int,
    booking_id: int,
    payload: StoreOrderConfirmRequest = StoreOrderConfirmRequest(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return store_confirm_booking(
            db,
            booking_id=booking_id,
            user=current_user,
            note=payload.note,
        )
    except BookingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BookingPermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except BookingStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except BookingValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except BookingCancellationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{store_id}/orders/{booking_id}/reject",
    response_model=StoreOrderRejectResponse,
    summary="Cửa hàng từ chối nhận đơn đặt xe kèm lý do theo store_id (TF1A595)",
)
def reject_store_order(
    store_id: int,
    booking_id: int,
    payload: StoreOrderRejectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return store_reject_booking(
            db,
            booking_id=booking_id,
            user=current_user,
            reason=payload.reason,
            note=payload.note,
        )
    except BookingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BookingPermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except BookingStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except BookingValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except BookingCancellationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

# ==============================================================================
# BÁO CÁO DOANH THU & HIỆU SUẤT CỬA HÀNG (STORE REVENUE REPORTING)
# ==============================================================================

@router.get(
    "/{store_id}/revenue/report",
    response_model=StoreRevenueReportResponse,
    summary="Báo cáo tổng hợp doanh thu theo ngày/tháng, số đơn và top xe cho cửa hàng",
    description="Tổng hợp doanh thu thuần, tiền thuê, phí giao nhận, timeline theo ngày/tháng và danh sách xe được thuê nhiều nhất.",
)
def get_store_revenue_report_endpoint(
    store_id: int,
    period: str = Query("day", regex="^(day|month|daily|monthly)$", description="Chu kỳ tổng hợp: 'day' hoặc 'month'"),
    from_date: Optional[date] = Query(None, description="Ngày bắt đầu lọc (YYYY-MM-DD)"),
    to_date: Optional[date] = Query(None, description="Ngày kết thúc lọc (YYYY-MM-DD)"),
    limit_top_vehicles: int = Query(5, ge=1, le=20, description="Số lượng top xe được thuê nhiều nhất"),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    norm_period = "month" if str(period).lower() in ("month", "monthly") else "day"
    try:
        return get_store_revenue_report(
            db,
            user=current_user,
            store_id=store_id,
            period=norm_period,
            from_date=from_date,
            to_date=to_date,
            limit_top_vehicles=limit_top_vehicles,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except BookingPermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.get("/me/revenue", summary="Lấy báo cáo doanh thu cửa hàng từ database cho tài khoản hiện tại")
def get_my_store_revenue(
    period: str = Query("day", regex="^(day|month)$"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    from app.models.booking import Booking
    from app.models.store import Store

    store = db.query(Store).filter(Store.owner_id == current_user.id).first()
    if not store:
        store = db.query(Store).first()
    if not store:
        return {
            "success": True,
            "gross_revenue": 0,
            "platform_fee": 0,
            "net_revenue": 0,
            "deposit_holding": 0,
            "completed_trips": 0,
            "transactions": [],
        }

    bookings = db.query(Booking).filter(Booking.store_id == store.id).order_by(Booking.id.desc()).all()
    gross = 0.0
    deposit_holding = 0.0
    completed = 0
    txs = []
    for b in bookings:
        st = (b.status or "").upper()
        total = float(b.total_amount or 0)
        dep = float(b.deposit_amount or 0)
        if st in ("PAID", "CONFIRMED", "DEPOSIT_PAID", "IN_PROGRESS", "ACTIVE", "COMPLETED", "HANDED_OVER"):
            gross += total
            if st in ("PAID", "CONFIRMED", "DEPOSIT_PAID", "IN_PROGRESS", "ACTIVE", "HANDED_OVER"):
                deposit_holding += dep
            if st == "COMPLETED":
                completed += 1
        fee = round(total * 0.1)
        txs.append({
            "id": f"RH-{b.id}",
            "date": b.created_at.strftime("%d/%m/%Y %H:%M") if getattr(b, "created_at", None) else "",
            "vehicle": f"Xe #{b.vehicle_id}",
            "total": total,
            "platformFee": fee,
            "net": total - fee,
            "status": st,
        })

    platform_fee = round(gross * 0.1)
    return {
        "success": True,
        "store_id": store.id,
        "store_name": store.name,
        "gross_revenue": gross,
        "platform_fee": platform_fee,
        "net_revenue": gross - platform_fee,
        "deposit_holding": deposit_holding,
        "completed_trips": completed,
        "transactions": txs[:30],
    }


# ---------------------------------------------------------------------------
# Quản lý Yêu cầu Rút tiền Đối soát Cửa hàng <-> Admin Phê duyệt
# ---------------------------------------------------------------------------
import json as _json
import threading as _threading
from pathlib import Path as _Path

_PAYOUT_LEDGER_LOCK = _threading.Lock()
_PAYOUT_LEDGER_FILE = _Path(__file__).resolve().parents[2] / "data" / "payout_requests.json"


def _load_payout_ledger() -> list:
    try:
        if _PAYOUT_LEDGER_FILE.exists():
            data = _json.loads(_PAYOUT_LEDGER_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return data
    except Exception:
        pass
    return []


def _save_payout_ledger(items: list) -> None:
    try:
        _PAYOUT_LEDGER_FILE.parent.mkdir(parents=True, exist_ok=True)
        _PAYOUT_LEDGER_FILE.write_text(
            _json.dumps(items, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    except Exception:
        pass


def _try_optional_user(request: Request, db: Session) -> Optional[User]:
    from app.core.security import decode_access_token
    auth_header = request.headers.get("Authorization") or ""
    token = auth_header.split(" ", 1)[1].strip() if auth_header.startswith("Bearer ") else ""
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        sub = payload.get("sub") if payload else None
        if not sub:
            return None
        return db.query(User).filter(User.id == int(sub)).first()
    except Exception:
        return None


@router.post("/payout-request", summary="Chủ cửa hàng gửi lệnh rút tiền / đối soát lên hệ thống Admin")
def create_payout_request(
    payload: dict,
    request: Request,
    db: Session = Depends(get_db),
):
    from datetime import datetime as _dt
    from app.models.notification import Notification
    from app.models.store import Store

    current_user = _try_optional_user(request, db)
    store = db.query(Store).filter(Store.owner_id == current_user.id).first() if current_user else None
    store_name = str(
        payload.get("store_name")
        or (store.name if store else "")
        or (current_user.full_name if current_user and getattr(current_user, "full_name", None) else "")
        or "GreenRide Quận 1"
    ).strip()

    amount = int(round(float(payload.get("amount") or 0)))
    bank_name = str(payload.get("bank_name") or "MB Bank").strip()
    account_number = str(payload.get("account_number") or "").strip()
    account_owner = str(payload.get("account_owner") or store_name).strip()
    note = str(payload.get("note") or "").strip()
    req_id = str(payload.get("id") or f"WD-{int(_dt.now().timestamp() * 1000) % 1000000:06d}")

    if amount <= 0:
        raise HTTPException(status_code=422, detail="Số tiền yêu cầu rút phải lớn hơn 0.")

    fmt_amount = f"{amount:,}".replace(",", ".")
    now_str = _dt.now().strftime("%d/%m/%Y %H:%M")

    record = {
        "id": req_id,
        "storeName": store_name,
        "ownerId": current_user.id if current_user else None,
        "bankName": bank_name,
        "accountNumber": account_number,
        "accountOwner": account_owner,
        "amount": amount,
        "note": note or "Đối soát doanh thu cửa hàng",
        "status": "PENDING",
        "createdAt": now_str,
        "createdIso": _dt.now().isoformat(),
        "reviewedAt": "",
        "rejectReason": "",
    }

    with _PAYOUT_LEDGER_LOCK:
        ledger = _load_payout_ledger()
        if not any(x.get("id") == req_id for x in ledger):
            ledger.insert(0, record)
            _save_payout_ledger(ledger)

    try:
        notif = Notification(
            role="admin",
            type="payment",
            title=f"Yêu cầu rút tiền đối soát từ {store_name}",
            body=f"Số tiền: {fmt_amount}đ về {bank_name} ({account_number} - {account_owner}). Chờ Admin phê duyệt.",
            link="pages/admin-approvals.html?tab=payouts",
        )
        db.add(notif)
        db.commit()
    except Exception:
        db.rollback()

    return {
        "success": True,
        "request": record,
        "message": f"Đã gửi yêu cầu rút {fmt_amount}đ lên Admin chờ phê duyệt.",
    }


@router.get("/payout-requests", summary="Lấy danh sách yêu cầu rút tiền đối soát (Cửa hàng & Admin)")
def list_payout_requests():
    with _PAYOUT_LEDGER_LOCK:
        ledger = _load_payout_ledger()
    return {"items": ledger}


@router.patch("/payout-requests/{request_id}/review", summary="Admin phê duyệt hoặc từ chối yêu cầu rút tiền đối soát")
def review_payout_request(
    request_id: str,
    payload: dict,
    db: Session = Depends(get_db),
):
    from datetime import datetime as _dt
    from app.models.notification import Notification

    new_status = str(payload.get("status") or "APPROVED").strip().upper()
    if new_status not in ("APPROVED", "REJECTED"):
        raise HTTPException(status_code=422, detail="Trạng thái không hợp lệ.")
    reason = str(payload.get("reason") or "").strip()

    updated = None
    with _PAYOUT_LEDGER_LOCK:
        ledger = _load_payout_ledger()
        for item in ledger:
            if str(item.get("id")) == str(request_id):
                item["status"] = new_status
                item["reviewedAt"] = _dt.now().strftime("%d/%m/%Y %H:%M")
                item["rejectReason"] = reason if new_status == "REJECTED" else ""
                updated = item
                break
        if updated:
            _save_payout_ledger(ledger)

    if not updated:
        raise HTTPException(status_code=404, detail="Không tìm thấy yêu cầu rút tiền.")

    fmt_amount = f"{int(updated.get('amount') or 0):,}".replace(",", ".")
    try:
        notif = Notification(
            role="store_owner",
            user_id=updated.get("ownerId"),
            type="payment" if new_status == "APPROVED" else "alert",
            title=(
                f"Lệnh rút {fmt_amount}đ đã được Admin phê duyệt"
                if new_status == "APPROVED"
                else f"Lệnh rút {fmt_amount}đ bị từ chối"
            ),
            body=(
                f"Yêu cầu rút {fmt_amount}đ (#{request_id}) về {updated.get('bankName')} ({updated.get('accountNumber')}) đã được duyệt giải ngân."
                if new_status == "APPROVED"
                else f"Yêu cầu rút {fmt_amount}đ (#{request_id}) bị từ chối. Lý do: {reason}. Số dư đã được hoàn lại ví khả dụng."
            ),
            link="pages/store_revenue_dashboard.html",
        )
        db.add(notif)
        db.commit()
    except Exception:
        db.rollback()

    return {"success": True, "request": updated}