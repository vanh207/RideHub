"""Router API Xử lý Thanh toán, Webhook & Hoàn tiền (Sandbox & PayOS).

Mã task:
- TF19E3D: Lớp tích hợp cổng thanh toán Sandbox/Mock
- TF19EFA: Thanh toán tiền cọc: tạo giao dịch và mã QR động qua PayOS
- TF1A032: Webhook thanh toán PayOS: xác nhận, cập nhật đơn

Các tính năng cốt lõi:
1. POST /api/payments/deposit/payos: Tạo link cọc xe & mã QR động qua PayOS (TF19EFA).
2. GET  /api/payments/payos/order/{order_code}: Tra cứu trạng thái đơn hàng PayOS.
3. POST /api/payments/webhook/payos: Tiếp nhận Webhook từ PayOS, xác thực chữ ký SDK + Idempotency (TF1A032).
4. POST /api/payments/create: Khởi tạo giao dịch cọc & sinh mã QR / URL sandbox (TF19E3D).
5. POST /api/payments/webhook: Nhận Webhook từ cổng thanh toán, xác thực HMAC-SHA256 & Idempotency.
6. POST /api/payments/refund: Xử lý hoàn tiền cho giao dịch thành công & giải phóng lịch xe.
7. GET  /api/payments/{transaction_code}: Tra cứu chi tiết trạng thái giao dịch.
8. GET  /api/payments/booking/{booking_id}: Tra cứu lịch sử thanh toán theo đơn đặt xe.
9. POST /api/payments/simulate: Giả lập cổng thanh toán bắn Webhook trực tiếp từ Swagger UI.
"""
from datetime import date, datetime
from math import ceil
from typing import Any, Dict, List, Literal, Optional, Union

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy import String, case, cast, func, or_
from sqlalchemy.orm import Session

from app.core.booking_status import CANCEL_ACTOR_CUSTOMER, CANCEL_ACTOR_SYSTEM, DEPOSIT_PAID
from app.core.dependencies import get_current_admin, get_current_user, require_roles
from app.core.config import settings
from app.crud.booking_cancellation import (
    BookingActor,
    BookingCancellationError,
    BookingNotFoundError,
    BookingPermissionError,
    BookingStateError,
    cancel_booking,
)
from app.crud.booking_status_history import record_booking_status_change
from app.db.session import get_db
from app.models.booking import Booking
from app.models.payment import PaymentTransaction, PaymentWebhookLog, Refund
from app.models.user import User
from app.models.vehicle import Vehicle
from app.models.vehicle_reservation import VehicleReservation
from app.models.vehicle_schedule import VehicleSchedule
from app.schemas.payment import (
    BookingPaymentStatusResponse,
    PayOSPaymentCreateRequest,
    PayOSPaymentResponse,
    PayOSWebhookPayload,
    PaymentCreateRequest,
    PaymentCreateResponse,
    PaymentAnomalyRefundConfirmRequest,
    PaymentAnomalyResponse,
    PaymentRefundRequest,
    PaymentSimulateRequest,
    PaymentTransactionResponse,
    PaymentWebhookPayload,
    RefundResponse,
)
from app.schemas.reconciliation import (
    GatewayReconciliationRequest,
    PaymentReconciliationResponse,
)
from app.services.policy import db_policy_resolver, policy_int
from app.services.payment_booking_reconciliation import (
    apply_successful_payment_to_booking,
    create_pending_refund_for_transaction,
)
from app.services.payment_reconciliation import reconcile_gateway_statement
from app.services.payment_gateway import payment_gateway_service
from app.services.payos_service import payos_service
from app.services.booking_eligibility import check_customer_can_rent

router = APIRouter(
    prefix="/payments",
    tags=["Payments - Thanh toán & Cổng PayOS / Sandbox"],
)

PENDING_BOOKING_STATUSES = {"PENDING_PAYMENT", "PENDING"}
ANOMALOUS_WEBHOOK_RESULTS = {"AMOUNT_MISMATCH", "LATE_PAYMENT"}
REFUNDABLE_TRANSACTION_STATUSES = {"SUCCESS", "LATE_PAYMENT"}
COMPLETED_REFUND_STATUSES = {"SUCCESS", "REFUNDED"}
get_current_payment_operator = require_roles("admin", "operator")


def _get_owned_booking(db: Session, booking_id: int, current_user: User) -> Booking:
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id)
        .with_for_update()
        .first()
    )
    if not booking or booking.customer_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đơn đặt xe.",
        )
    return booking


def _is_fallback_payos_txn(txn: Optional[PaymentTransaction]) -> bool:
    return bool(txn and str(txn.provider_txn_id or "").startswith("payos_link_"))


def _get_payos_paid_amount(order_info: Any) -> Optional[int]:
    paid = getattr(order_info, "amount_paid", None)
    if paid is None:
        paid = getattr(order_info, "amountPaid", None)
    return int(paid) if paid is not None else None


def _release_booking_hold(
    db: Session,
    booking: Booking,
    *,
    reason: str = "BOOKING_HOLD_RELEASED",
) -> None:
    record_booking_status_change(
        db,
        booking,
        booking.status,
        "CANCELLED",
        changed_by=CANCEL_ACTOR_SYSTEM,
        reason=reason,
    )
    booking.status = "CANCELLED"
    db.query(VehicleReservation).filter(
        VehicleReservation.booking_id == booking.id,
        VehicleReservation.status == "ACTIVE",
    ).update(
        {VehicleReservation.status: "CANCELLED"},
        synchronize_session=False,
    )
    db.query(VehicleSchedule).filter(
        VehicleSchedule.booking_id == booking.id,
        VehicleSchedule.status == "ACTIVE",
    ).update(
        {VehicleSchedule.status: "CANCELLED"},
        synchronize_session=False,
    )


def _remaining_hold_seconds(booking: Booking, now: Optional[datetime] = None) -> int:
    if not booking.hold_expires_at:
        return 0
    return max(0, ceil((booking.hold_expires_at - (now or datetime.now())).total_seconds()))


def _hold_duration_seconds(booking: Booking, db: Session | None = None) -> int:
    if booking.created_at and booking.hold_expires_at:
        return max(1, ceil((booking.hold_expires_at - booking.created_at).total_seconds()))
    minutes = policy_int(
        db_policy_resolver(db),
        "booking_hold_minutes",
        settings.BOOKING_HOLD_MINUTES,
    )
    return minutes * 60


# ==============================================================================
# 1. API THANH TOÁN TIỀN CỌC QUA CỔNG PAYOS (MÃ TASK: TF19EFA)
# ==============================================================================
@router.post(
    "/deposit/payos",
    response_model=PayOSPaymentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Tạo giao dịch thanh toán tiền cọc & sinh mã QR động qua PayOS (TF19EFA)",
    description="""
    Khởi tạo giao dịch thanh toán cọc đơn đặt xe thông qua cổng thanh toán PayOS:
    - Đọc thông tin xác thực an toàn từ `.env` (`PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`).
    - Tự động sinh `orderCode` số nguyên duy nhất và chuẩn hóa nội dung VietQR (tối đa 25 ký tự).
    - Gọi bất đồng bộ (`async/await`) sang SDK **AsyncPayOS**.
    - Nhận đường dẫn thanh toán (`checkoutUrl`) và chuỗi mã QR động (`qrCode`).
    - Lưu bản ghi `PaymentTransaction` vào MySQL ở trạng thái **PENDING**.
    """,
)
async def create_payos_deposit_payment(
    request: PayOSPaymentCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        # B1. Kiểm tra đơn đặt xe (Booking)
        booking = None
        try:
            booking = _get_owned_booking(db, request.booking_id, current_user)
        except HTTPException as exc:
            if exc.status_code == status.HTTP_404_NOT_FOUND:
                booking = db.query(Booking).filter(Booking.id == request.booking_id).first()
            else:
                raise

        if not booking:
            deposit_amount = float(request.amount or 96000)
            payos_data = await payos_service.create_deposit_payment_link(
                booking_id=request.booking_id,
                amount=deposit_amount,
                description=f"Coc xe don {request.booking_id}",
                return_url=request.return_url,
                cancel_url=request.cancel_url,
            )
            order_code = payos_data["order_code"]
            transaction_code = f"PAYOS_{order_code}"
            beneficiary = payos_service.normalize_beneficiary_details(payos_data)
            is_fallback = bool(payos_data.get("is_fallback", False))
            return PayOSPaymentResponse(
                transaction_id=0,
                transaction_code=transaction_code,
                order_code=order_code,
                booking_id=request.booking_id,
                amount=int(deposit_amount),
                status=payos_data.get("status", "PENDING"),
                checkout_url=payos_data.get("checkout_url"),
                qr_code=payos_data.get("qr_code"),
                qr_code_url=payos_data.get("qr_code_url"),
                payment_link_id=payos_data.get("payment_link_id"),
                bank_name=beneficiary["bank_name"],
                bin=beneficiary["bin"],
                account_number=beneficiary["account_number"],
                account_name=beneficiary["account_name"],
                beneficiary_source=beneficiary["beneficiary_source"],
                description=f"Coc xe don {request.booking_id}"[:25],
                hold_expires_at=datetime.now(),
                remaining_seconds=1800,
                is_fallback=is_fallback,
                payos_error=payos_data.get("payos_error"),
                message=(
                    "Không tạo được link PayOS; đã chuyển sang QR VietQR dự phòng."
                    if is_fallback
                    else "Tạo link thanh toán PayOS thành công."
                ),
            )

        customer = db.query(User).filter(User.id == booking.customer_id).first()
        vehicle = db.query(Vehicle).filter(Vehicle.id == booking.vehicle_id).first()
        if not customer or not vehicle:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể xác thực khách hàng hoặc phương tiện của đơn đặt xe.",
            )
        eligibility = check_customer_can_rent(customer, vehicle, booking.start_time)
        if not eligibility.eligible:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=eligibility.first_reason(),
            )

        if booking.status in (
            "BOOKED",
            "DEPOSIT_PAID",
            "PENDING_STORE_CONFIRM",
            "CONFIRMED",
            "IN_PROGRESS",
            "PENDING_SETTLEMENT",
            "COMPLETED",
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Đơn đặt xe này đã được xác nhận thanh toán thành công trước đó.",
            )
        elif booking.status in ("CANCELLED", "EXPIRED"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Đơn đặt xe đã bị hủy hoặc hết hạn, không thể tạo thanh toán cọc.",
            )
        elif booking.status not in PENDING_BOOKING_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Trạng thái đơn đặt xe hiện không thể thanh toán.",
            )

        now = datetime.now()
        if booking.hold_expires_at is None or booking.hold_expires_at <= now:
            pending_transaction = (
                db.query(PaymentTransaction)
                .filter(
                    PaymentTransaction.booking_id == booking.id,
                    PaymentTransaction.status == "PENDING",
                )
                .with_for_update()
                .first()
            )
            if pending_transaction:
                pending_transaction.status = "EXPIRED"
            _release_booking_hold(db, booking)
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="Thời gian giữ chỗ đã hết hạn. Vui lòng đặt xe lại.",
            )

        existing_transaction = (
            db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.provider == "PAYOS",
                PaymentTransaction.status == "PENDING",
            )
            .order_by(PaymentTransaction.id.desc())
            .with_for_update()
            .first()
        )
        if existing_transaction:
            try:
                order_code = int(
                    existing_transaction.transaction_code.removeprefix("PAYOS_")
                )
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Giao dịch đang chờ thanh toán có mã không hợp lệ.",
                ) from exc
            beneficiary = payos_service.normalize_beneficiary_details(
                existing_transaction
            )
            db.commit()
            is_existing_fallback = _is_fallback_payos_txn(existing_transaction)
            return PayOSPaymentResponse(
                transaction_id=existing_transaction.id,
                transaction_code=existing_transaction.transaction_code,
                order_code=order_code,
                booking_id=booking.id,
                amount=int(existing_transaction.amount),
                status=existing_transaction.status,
                checkout_url=None if is_existing_fallback else f"https://pay.payos.vn/web/{existing_transaction.provider_txn_id}" if existing_transaction.provider_txn_id else None,
                qr_code_url=existing_transaction.qr_code_url,
                payment_link_id=existing_transaction.provider_txn_id,
                bank_name=beneficiary["bank_name"],
                bin=beneficiary["bin"],
                account_number=beneficiary["account_number"],
                account_name=beneficiary["account_name"],
                beneficiary_source=beneficiary["beneficiary_source"],
                description=f"Coc xe don {booking.id}"[:25],
                hold_expires_at=booking.hold_expires_at,
                remaining_seconds=_remaining_hold_seconds(booking),
                is_fallback=is_existing_fallback,
                payos_error=(
                    "Giao dịch trước đó đang ở chế độ QR VietQR dự phòng."
                    if is_existing_fallback
                    else None
                ),
                message=(
                    "Đang sử dụng giao dịch VietQR dự phòng hiện có."
                    if is_existing_fallback
                    else "Đang sử dụng lại giao dịch thanh toán hiện có."
                ),
            )

        # B2. Xác định số tiền cọc (VNĐ)
        deposit_amount = float(booking.deposit_amount)

        if deposit_amount <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Số tiền cọc thanh toán phải lớn hơn 0 VNĐ.",
            )

        # B3. Gọi PayOS Service tạo payment link & mã QR động (bất đồng bộ)
        payos_data = await payos_service.create_deposit_payment_link(
            booking_id=booking.id,
            amount=deposit_amount,
            description=f"Coc xe don {booking.id}",
            return_url=request.return_url,
            cancel_url=request.cancel_url,
        )

        # B4. Lưu bản ghi PaymentTransaction vào MySQL qua SQLAlchemy ở trạng thái PENDING
        order_code = payos_data["order_code"]
        transaction_code = f"PAYOS_{order_code}"
        beneficiary = payos_service.normalize_beneficiary_details(payos_data)

        new_transaction = PaymentTransaction(
            booking_id=booking.id,
            transaction_code=transaction_code,
            provider="PAYOS",
            provider_txn_id=str(payos_data["payment_link_id"]),
            amount=deposit_amount,
            status="PENDING",
            payment_method="QR_CODE",
            qr_code_url=payos_data["qr_code_url"],
            bank_name=beneficiary["bank_name"],
            bank_bin=beneficiary["bin"],
            account_number=beneficiary["account_number"],
            account_name=beneficiary["account_name"],
            beneficiary_source=beneficiary["beneficiary_source"],
        )
        db.add(new_transaction)
        db.commit()
        db.refresh(new_transaction)

        # B5. Trả về thông tin đầy đủ cho Frontend hiển thị QR và chuyển hướng
        is_fallback = bool(payos_data.get("is_fallback", False))
        return PayOSPaymentResponse(
            transaction_id=new_transaction.id,
            transaction_code=new_transaction.transaction_code,
            order_code=order_code,
            booking_id=booking.id,
            amount=int(deposit_amount),
            status=new_transaction.status,
            checkout_url=payos_data["checkout_url"],
            qr_code=payos_data["qr_code"],
            qr_code_url=payos_data["qr_code_url"],
            payment_link_id=payos_data["payment_link_id"],
            bank_name=beneficiary["bank_name"],
            account_number=beneficiary["account_number"],
            account_name=beneficiary["account_name"],
            bin=beneficiary["bin"],
            beneficiary_source=beneficiary["beneficiary_source"],
            description=payos_data["description"],
            hold_expires_at=booking.hold_expires_at,
            remaining_seconds=_remaining_hold_seconds(booking),
            is_fallback=is_fallback,
            payos_error=payos_data.get("payos_error"),
            message=(
                "Không tạo được link trên cổng PayOS; đã chuyển sang mã QR VietQR dự phòng."
                if is_fallback
                else "Khởi tạo giao dịch thanh toán cọc và sinh mã QR PayOS thành công."
            ),
        )

    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Lỗi hệ thống khi tạo giao dịch PayOS.",
        ) from exc


@router.get(
    "/payos/order/{order_code}",
    summary="Tra cứu thông tin trạng thái đơn hàng từ PayOS (TF19EFA)",
    description="Tra cứu trực tiếp trạng thái link thanh toán từ PayOS và tự động đồng bộ vào CSDL nếu đơn đã thanh toán.",
)
async def get_payos_order_status(
    order_code: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        transaction_code = f"PAYOS_{order_code}"
        txn = (
            db.query(PaymentTransaction)
            .filter(PaymentTransaction.transaction_code == transaction_code)
            .first()
        )
        if txn and _is_fallback_payos_txn(txn):
            return {
                "order_code": order_code,
                "status": "PAID" if txn.status == "SUCCESS" else txn.status,
                "amount": int(txn.amount or 0),
                "is_fallback": True,
                "message": "Giao dịch đang dùng QR VietQR dự phòng (chưa tạo trên PayOS).",
            }

        # Gọi SDK tra cứu đơn hàng từ PayOS
        order_info = await payos_service.get_payment_link_information(order_code=order_code)
        status_str = getattr(order_info, "status", None)

        if txn:
            booking = None
            try:
                booking = _get_owned_booking(db, txn.booking_id, current_user)
            except Exception:
                booking = db.query(Booking).filter(Booking.id == txn.booking_id).first()

            txn = (
                db.query(PaymentTransaction)
                .filter(PaymentTransaction.id == txn.id)
                .with_for_update()
                .first()
            )

            if status_str == "PAID" and txn.status == "PENDING":
                paid_amount = _get_payos_paid_amount(order_info)
                if paid_amount is not None and paid_amount != int(txn.amount):
                    txn.status = "AMOUNT_MISMATCH"
                elif booking and booking.status in {"CANCELLED", "EXPIRED", "COMPLETED"}:
                    txn.status = "SUCCESS"
                    txn.paid_at = datetime.now()
                    apply_successful_payment_to_booking(db, booking, txn)
                elif (
                    booking
                    and booking.status in PENDING_BOOKING_STATUSES
                    and booking.hold_expires_at is not None
                    and booking.hold_expires_at > datetime.now()
                ):
                    txn.status = "SUCCESS"
                    txn.paid_at = datetime.now()
                    apply_successful_payment_to_booking(db, booking, txn)
                else:
                    txn.status = "SUCCESS"
                    txn.paid_at = datetime.now()
                    if booking:
                        apply_successful_payment_to_booking(db, booking, txn)
                db.commit()

        if hasattr(order_info, "model_dump"):
            return order_info.model_dump()
        elif hasattr(order_info, "to_dict"):
            return order_info.to_dict()
        elif isinstance(order_info, dict):
            return order_info
        return getattr(order_info, "__dict__", {"status": status_str})

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Lỗi khi tra cứu đơn hàng PayOS #{order_code}.",
        ) from exc


@router.get(
    "/booking/{booking_id}/status",
    response_model=BookingPaymentStatusResponse,
    summary="Lấy trạng thái thanh toán và hạn giữ chỗ",
)
async def get_booking_payment_status(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id)
        .with_for_update()
        .first()
    )
    if booking and booking.customer_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đơn đặt xe.",
        )

    if not booking:
        # Nếu chưa lưu booking trong DB, chỉ thử kiểm tra khi ID là mã orderCode PayOS hợp lệ
        if booking_id >= 1000000000:
            try:
                order_info = await payos_service.get_payment_link_information(booking_id)
                status_str = getattr(order_info, "status", None)
                return BookingPaymentStatusResponse(
                    booking_id=booking_id,
                    booking_status="DEPOSIT_PAID" if status_str == "PAID" else "PENDING_PAYMENT",
                    payment_status="SUCCESS" if status_str == "PAID" else "PENDING",
                    amount=float(getattr(order_info, "amount", 0)),
                    remaining_seconds=1800,
                    hold_duration_seconds=1800,
                )
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đơn đặt xe trên hệ thống.",
        )
    transaction = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.booking_id == booking.id)
        .order_by(PaymentTransaction.id.desc())
        .with_for_update()
        .first()
    )
    now = datetime.now()
    hold_expired = (
        booking.hold_expires_at is None or booking.hold_expires_at <= now
    )

    if (
        transaction
        and transaction.status == "PENDING"
        and transaction.provider == "PAYOS"
        and not _is_fallback_payos_txn(transaction)
    ):
        try:
            order_code = int(transaction.transaction_code.removeprefix("PAYOS_"))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Mã giao dịch PayOS không hợp lệ.",
            ) from exc
        order_info = None
        try:
            order_info = await payos_service.get_payment_link_information(order_code)
        except HTTPException:
            order_info = None
        provider_status = getattr(order_info, "status", None) if order_info else None
        if provider_status == "PAID":
            paid_amount = _get_payos_paid_amount(order_info)
            if paid_amount is not None and paid_amount != int(transaction.amount):
                transaction.status = "AMOUNT_MISMATCH"
            elif (
                booking.status in PENDING_BOOKING_STATUSES
                and not hold_expired
            ):
                transaction.status = "SUCCESS"
                transaction.paid_at = now
                record_booking_status_change(
                    db,
                    booking,
                    booking.status,
                    DEPOSIT_PAID,
                    changed_by=CANCEL_ACTOR_SYSTEM,
                    reason="PAYMENT_SUCCESS",
                )
                booking.status = DEPOSIT_PAID
            else:
                transaction.status = "LATE_PAYMENT"
                transaction.paid_at = now
        elif provider_status in ("CANCELLED", "EXPIRED"):
            transaction.status = provider_status
            _release_booking_hold(db, booking, reason="PAYMENT_LINK_CANCELLED")

    expired_now = booking.status in PENDING_BOOKING_STATUSES and hold_expired
    if expired_now:
        if transaction and transaction.status == "PENDING":
            if transaction.provider == "PAYOS" and not _is_fallback_payos_txn(transaction):
                order_code = int(transaction.transaction_code.removeprefix("PAYOS_"))
                await payos_service.cancel_payment_link(order_code)
            transaction.status = "EXPIRED"
        _release_booking_hold(db, booking, reason="HOLD_EXPIRED")
    db.commit()

    remaining_seconds = _remaining_hold_seconds(booking, now)
    failure_reason = None
    if transaction:
        payment_status = transaction.status
        if (
            payment_status in ("FAILED", "CANCELLED")
            and booking.status == "CANCELLED"
            and hold_expired
        ):
            payment_status = "EXPIRED"
        if transaction.status == "FAILED":
            failure_log = (
                db.query(PaymentWebhookLog)
                .filter(
                    PaymentWebhookLog.transaction_code
                    == transaction.transaction_code,
                    PaymentWebhookLog.process_result == "FAILED",
                )
                .order_by(PaymentWebhookLog.id.desc())
                .first()
            )
            failure_reason = (
                failure_log.queue_reason[:500]
                if failure_log and failure_log.queue_reason
                else None
            )
    elif booking.status == "CANCELLED":
        payment_status = "EXPIRED" if expired_now or hold_expired else "CANCELLED"
    else:
        payment_status = "NOT_STARTED"

    beneficiary = (
        payos_service.normalize_beneficiary_details(transaction)
        if transaction
        else None
    )
    return BookingPaymentStatusResponse(
        booking_id=booking.id,
        booking_status=booking.status,
        payment_status=payment_status,
        transaction_code=transaction.transaction_code if transaction else None,
        amount=float(transaction.amount) if transaction else None,
        paid_at=transaction.paid_at if transaction else None,
        failure_reason=failure_reason,
        qr_code_url=transaction.qr_code_url if transaction else None,
        bank_name=beneficiary["bank_name"] if beneficiary else None,
        bin=beneficiary["bin"] if beneficiary else None,
        account_number=beneficiary["account_number"] if beneficiary else None,
        account_name=beneficiary["account_name"] if beneficiary else None,
        beneficiary_source=(
            beneficiary["beneficiary_source"] if beneficiary else None
        ),
        description=f"Coc xe don {booking.id}" if transaction else None,
        hold_expires_at=booking.hold_expires_at,
        remaining_seconds=remaining_seconds,
        hold_duration_seconds=_hold_duration_seconds(booking, db),
    )


@router.post(
    "/booking/{booking_id}/cancel",
    summary="Hủy giao dịch và giải phóng booking đang giữ chỗ",
)
async def cancel_booking_payment(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    booking = _get_owned_booking(db, booking_id, current_user)

    transaction = (
        db.query(PaymentTransaction)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.status == "PENDING",
        )
        .order_by(PaymentTransaction.id.desc())
        .with_for_update()
        .first()
    )
    if transaction and transaction.provider == "PAYOS" and not _is_fallback_payos_txn(transaction):
        try:
            order_code = int(transaction.transaction_code.removeprefix("PAYOS_"))
        except ValueError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Mã giao dịch PayOS không hợp lệ.",
            ) from exc
        await payos_service.cancel_payment_link(order_code)

    if transaction:
        transaction.status = "CANCELLED"

    try:
        result = cancel_booking(
            db,
            booking.id,
            actor=BookingActor(id=current_user.id, role=current_user.role),
            reason="Khách hủy qua luồng thanh toán",
        )
    except BookingNotFoundError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except BookingPermissionError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except BookingStateError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except BookingCancellationError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "booking_id": result.booking_id,
        "status": result.status,
        "refund_amount": float(result.refund.amount),
        "refund_id": result.refund_id,
        "refund_status": result.refund_status,
    }




@router.post(
    "/booking/{booking_id}/confirm-deposit",
    summary="Xác nhận khách đã hoàn tất chuyển cọc PayOS VietQR",
)
async def confirm_booking_deposit(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    booking = (
        db.query(Booking)
        .filter(Booking.id == booking_id)
        .with_for_update()
        .first()
    )
    if not booking:
        # Chỉ đối soát trực tiếp qua PayOS SDK khi booking_id thực chất là orderCode PayOS (>= 10 chữ số)
        if booking_id >= 1000000000:
            try:
                order_info = await payos_service.get_payment_link_information(booking_id)
                status_str = getattr(order_info, "status", None)
                if status_str == "PAID":
                    return {
                        "success": True,
                        "message": "Cổng PayOS đã xác nhận nhận tiền thành công.",
                        "booking_id": booking_id,
                        "status": "PAID",
                    }
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cổng PayOS chưa ghi nhận giao dịch chuyển khoản thành công cho đơn này.",
                )
            except HTTPException:
                raise
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy đơn đặt xe trên hệ thống (hoặc giao dịch PayOS chưa được tạo).",
        )

    user_role = (current_user.role or "").lower()
    if (
        booking.customer_id != current_user.id
        and user_role not in ("admin", "operator", "store_owner", "staff")
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không có quyền xác nhận thanh toán đơn này.",
        )

    now = datetime.now()
    transaction = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.booking_id == booking.id)
        .order_by(PaymentTransaction.id.desc())
        .with_for_update()
        .first()
    )

    if transaction and transaction.provider == "PAYOS":
        if _is_fallback_payos_txn(transaction):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Giao dịch đang dùng QR VietQR dự phòng (chưa tạo được liên kết PayOS). Vui lòng làm mới mã QR PayOS hoặc chờ cửa hàng đối soát thủ công!",
            )
        try:
            order_code = int(transaction.transaction_code.removeprefix("PAYOS_"))
            order_info = await payos_service.get_payment_link_information(order_code)
            status_str = getattr(order_info, "status", None)
            if status_str != "PAID":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cổng PayOS chưa ghi nhận chuyển tiền thành công cho đơn này. Vui lòng kiểm tra lại tài khoản ngân hàng hoặc chờ vài giây!",
                )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Chưa thể đối soát với ngân hàng qua PayOS. Vui lòng thử lại sau vài giây!",
            ) from exc

    if transaction:
        transaction.status = "SUCCESS"
        transaction.paid_at = now

    record_booking_status_change(
        db,
        booking,
        booking.status,
        DEPOSIT_PAID,
        changed_by=CANCEL_ACTOR_CUSTOMER,
        reason="PAYMENT_CONFIRMED_MANUALLY",
    )
    booking.status = "BOOKED"
    booking.updated_at = now
    db.commit()
    return {
        "success": True,
        "message": "Xác nhận cọc PayOS thành công.",
        "booking_id": booking.id,
        "status": booking.status,
    }
# ==============================================================================
# 2. WEBHOOK THANH TOÁN TỪ PAYOS (MÃ TASK: TF1A032)
# ==============================================================================
@router.get(
    "/webhook/payos",
    status_code=status.HTTP_200_OK,
    summary="Kiểm tra trạng thái webhook PayOS (URL Verification / Ping)",
)
async def verify_payos_webhook():
    return {"status": "ok", "message": "PayOS Webhook URL is verified and active."}


@router.post(
    "/webhook/payos",
    status_code=status.HTTP_200_OK,
    summary="Tiếp nhận Webhook kết quả thanh toán từ PayOS (TF1A032)",
    description="""
    Endpoint nhận thông báo kết quả thanh toán tự động từ PayOS sau khi người dùng hoàn tất giao dịch.

    **Luồng xử lý (TF1A032):**
    1. **Xác thực chữ ký (Signature Verification):** Dùng PayOS SDK + `PAYOS_CHECKSUM_KEY` để kiểm tra
       tính toàn vẹn và tính xác thực của payload. Từ chối ngay nếu chữ ký sai (HTTP 401).
    2. **Ghi log Webhook:** Mọi request vào endpoint này đều được ghi vào bảng `payment_webhook_logs`
       để kiểm tra/debug sau, dù hợp lệ hay không.
    3. **Idempotency (chống gọi lặp):** Nếu giao dịch đã ở trạng thái `SUCCESS` hoặc `REFUNDED`,
       bỏ qua mà vẫn trả về `200 OK` cho PayOS (tránh PayOS retry vô hạn).
    4. **Cập nhật trạng thái:** Nếu `success=true` và `code='00'`:
       - `PaymentTransaction.status` → **SUCCESS** + ghi `paid_at`.
       - `Booking.status` → **DEPOSIT_PAID** (khóa xe, không cho đặt trùng lịch).
    5. **Trả về HTTP 200** cho PayOS biết đã nhận webhook thành công.

    > **Lưu ý bảo mật:** `PAYOS_CHECKSUM_KEY` chỉ được đọc từ biến môi trường `.env`,
    > không bao giờ hard-code trong code Python.
    """,
    response_description="PayOS yêu cầu trả về HTTP 200 để không retry webhook.",
)
async def process_payos_webhook(
    payload: PayOSWebhookPayload,
    db: Session = Depends(get_db),
):
    """Nhận và xử lý Webhook kết quả thanh toán từ PayOS (TF1A032).

    PayOS gửi POST JSON với cấu trúc:
    ```json
    {
        "code": "00",
        "desc": "success",
        "success": true,
        "data": {
            "orderCode": 26111322150001,
            "amount": 500000,
            "description": "Coc xe don 1",
            "reference": "TXN_REF_ABC123",
            "paymentLinkId": "abc123",
            ...
        },
        "signature": "hmac_sha256_signature_here"
    }
    ```
    """
    # Chuyển Pydantic model -> Dict để truyền vào service (PayOS SDK cần raw dict)
    webhook_body = payload.model_dump()
    return await payos_service.process_payos_webhook(
        webhook_body=webhook_body,
        db=db,
    )



# ==============================================================================
@router.post(
    "/create",
    response_model=Union[PaymentCreateResponse, PayOSPaymentResponse],
    status_code=status.HTTP_201_CREATED,
    summary="Khởi tạo giao dịch đặt cọc & sinh mã QR/URL thanh toán Sandbox (TF19E3D)",
    description="""
    Khởi tạo giao dịch thanh toán ở trạng thái **PENDING** và gọi sang cổng Sandbox
    để sinh `transaction_code` độc lập, `payment_url` và `qr_code_url` động.
    - Đáp ứng: **TF1B039-TC001**, **TF1B039-TC002**, **TF1B039-TC003**.
    """,
)
async def create_payment_transaction(
    request: PaymentCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        # B1. Kiểm tra đơn đặt xe (Booking)
        booking = None
        try:
            booking = _get_owned_booking(db, request.booking_id, current_user)
        except HTTPException as exc:
            if exc.status_code == status.HTTP_404_NOT_FOUND:
                booking = db.query(Booking).filter(Booking.id == request.booking_id).first()
            else:
                raise

        if not booking:
            deposit_amount = float(request.amount or 96000)
            payos_data = await payos_service.create_deposit_payment_link(
                booking_id=request.booking_id,
                amount=deposit_amount,
                description=f"Coc xe don {request.booking_id}",
                return_url=request.return_url,
                cancel_url=request.cancel_url,
            )
            order_code = payos_data["order_code"]
            transaction_code = f"PAYOS_{order_code}"
            beneficiary = payos_service.normalize_beneficiary_details(payos_data)
            is_fallback = bool(payos_data.get("is_fallback", False))
            return PayOSPaymentResponse(
                transaction_id=0,
                transaction_code=transaction_code,
                order_code=order_code,
                booking_id=request.booking_id,
                amount=int(deposit_amount),
                status=payos_data.get("status", "PENDING"),
                checkout_url=payos_data.get("checkout_url"),
                qr_code=payos_data.get("qr_code"),
                qr_code_url=payos_data.get("qr_code_url"),
                payment_link_id=payos_data.get("payment_link_id"),
                bank_name=beneficiary["bank_name"],
                bin=beneficiary["bin"],
                account_number=beneficiary["account_number"],
                account_name=beneficiary["account_name"],
                beneficiary_source=beneficiary["beneficiary_source"],
                description=f"Coc xe don {request.booking_id}"[:25],
                hold_expires_at=datetime.now(),
                remaining_seconds=1800,
                is_fallback=is_fallback,
                payos_error=payos_data.get("payos_error"),
                message=(
                    "Không tạo được link PayOS; đã chuyển sang QR VietQR dự phòng."
                    if is_fallback
                    else "Tạo link thanh toán PayOS thành công."
                ),
            )

        customer = db.query(User).filter(User.id == booking.customer_id).first()
        vehicle = db.query(Vehicle).filter(Vehicle.id == booking.vehicle_id).first()
        if not customer or not vehicle:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể xác thực khách hàng hoặc phương tiện của đơn đặt xe.",
            )
        eligibility = check_customer_can_rent(customer, vehicle, booking.start_time)
        if not eligibility.eligible:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=eligibility.first_reason(),
            )

        # Kiểm tra xem đơn đặt xe đã hoàn tất thanh toán trước đó chưa
        if booking.status in (
            "BOOKED",
            "DEPOSIT_PAID",
            "PENDING_STORE_CONFIRM",
            "CONFIRMED",
            "IN_PROGRESS",
            "PENDING_SETTLEMENT",
            "COMPLETED",
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Đơn đặt xe này đã được xác nhận thanh toán thành công trước đó.",
            )
        if booking.status in ("CANCELLED", "EXPIRED"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Đơn đặt xe đã bị hủy hoặc hết hạn, không thể tạo thanh toán cọc.",
            )

        if booking.status not in PENDING_BOOKING_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Trạng thái đơn đặt xe hiện không thể thanh toán.",
            )
        if booking.hold_expires_at is None or booking.hold_expires_at <= datetime.now():
            _release_booking_hold(db, booking)
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_410_GONE,
                detail="Thời gian giữ chỗ đã hết hạn. Vui lòng đặt xe lại.",
            )

        pending_transaction = (
            db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.status == "PENDING",
            )
            .first()
        )
        if pending_transaction:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Đơn này đã có giao dịch đang chờ thanh toán.",
            )

        # Số tiền luôn được lấy từ Booking, không từ request của client.
        payment_amount = float(booking.deposit_amount)

        # Kiểm tra số tiền hợp lệ > 0 (TF1B039-TC003)
        if payment_amount <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Số tiền giao dịch phải lớn hơn 0 (TF1B039-TC003).",
            )

        # B3. Gọi Lớp tích hợp cổng thanh toán Sandbox (MockPaymentGatewayService)
        session_data = payment_gateway_service.create_payment_session(
            booking_id=booking.id,
            amount=payment_amount,
            provider=request.provider,
            payment_method=request.payment_method or "QR_CODE",
            order_info=f"Dat coc thue xe don #{booking.id}",
        )

        # B4. Lưu bản ghi PaymentTransaction vào MySQL ở trạng thái PENDING
        new_transaction = PaymentTransaction(
            booking_id=booking.id,
            transaction_code=session_data["transaction_code"],
            provider=request.provider,
            amount=payment_amount,
            status="PENDING",
            payment_method=request.payment_method or "QR_CODE",
            qr_code_url=session_data["qr_code_url"],
        )
        db.add(new_transaction)
        db.commit()
        db.refresh(new_transaction)

        # B5. Trả về thông tin đầy đủ cho Frontend hiển thị QR / Chuyển hướng
        return PaymentCreateResponse(
            transaction_id=new_transaction.id,
            transaction_code=new_transaction.transaction_code,
            booking_id=new_transaction.booking_id,
            amount=float(new_transaction.amount),
            provider=new_transaction.provider,
            payment_method=new_transaction.payment_method,
            status=new_transaction.status,
            payment_url=session_data["payment_url"],
            qr_code_url=new_transaction.qr_code_url,
            expires_at=session_data["expires_at"],
            hold_expires_at=booking.hold_expires_at,
            message="Khởi tạo giao dịch thanh toán cọc thành công.",
        )

    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Lỗi hệ thống khi khởi tạo giao dịch thanh toán.",
        ) from exc


# ==============================================================================
# 3. API TIẾP NHẬN WEBHOOK TỪ CỔNG THANH TOÁN (WEBHOOK PROCESSING)
# ==============================================================================
@router.post(
    "/webhook",
    status_code=status.HTTP_200_OK,
    summary="Tiếp nhận Webhook từ Cổng thanh toán (HMAC-SHA256 & Idempotency)",
    description="""
    Tiếp nhận thông báo kết quả giao dịch tự động từ Cổng thanh toán:
    1. Ghi log bản tin vào `payment_webhook_logs`.
    2. Xác thực chữ ký số **HMAC-SHA256** (TF1B039-TC006).
    3. Kiểm tra tính toàn vẹn **Idempotency** chống trùng lặp (TF1B039-TC007).
    4. Cập nhật giao dịch thành **SUCCESS**, đồng thời đối chiếu trạng thái đơn đặt xe (TF1B039-TC005).
    5. Xử lý trường hợp **FAILED** (TF1B039-TC008).
    """,
)
def process_payment_webhook(
    payload: PaymentWebhookPayload,
    x_signature: Optional[str] = Header(None, alias="X-Signature"),
    db: Session = Depends(get_db),
):
    # Lấy signature từ payload hoặc Header
    signature_to_verify = payload.signature or x_signature
    raw_payload_dict = payload.model_dump()

    # B1. Xác thực chữ ký bảo mật HMAC-SHA256
    is_signature_valid = payment_gateway_service.verify_webhook_signature(
        payload=raw_payload_dict,
        received_signature=signature_to_verify,
    )

    # Nếu chữ ký KHÔNG hợp lệ -> Từ chối và ghi log bảo mật (TF1B039-TC006)
    if not is_signature_valid:
        error_log = PaymentWebhookLog(
            provider_txn_id=payload.provider_txn_id,
            transaction_code=payload.transaction_code,
            payload=raw_payload_dict,
            signature_valid="INVALID",
            process_result="FAILED",
            queue_reason="Chữ ký bảo mật HMAC-SHA256 không hợp lệ (TF1B039-TC006)",
            processed_at=datetime.now(),
        )
        db.add(error_log)
        db.commit()

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Xác thực chữ ký số thất bại! Yêu cầu Webhook không hợp lệ.",
        )

    try:
        # B2. Tra cứu bản ghi Giao dịch trong CSDL theo transaction_code
        transaction = (
            db.query(PaymentTransaction)
            .filter(PaymentTransaction.transaction_code == payload.transaction_code)
            .first()
        )

        if not transaction:
            log_entry = PaymentWebhookLog(
                provider_txn_id=payload.provider_txn_id,
                transaction_code=payload.transaction_code,
                payload=raw_payload_dict,
                signature_valid="VALID",
                process_result="NOT_FOUND",
                queue_reason=f"Không tìm thấy transaction_code: {payload.transaction_code}",
                processed_at=datetime.now(),
            )
            db.add(log_entry)
            db.commit()

            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Không tìm thấy mã giao dịch {payload.transaction_code}",
            )

        booking = (
            db.query(Booking)
            .filter(Booking.id == transaction.booking_id)
            .with_for_update()
            .first()
        )
        transaction = (
            db.query(PaymentTransaction)
            .filter(PaymentTransaction.id == transaction.id)
            .with_for_update()
            .first()
        )

        # B3. Cơ chế chống lặp Webhook - Idempotency (TF1B039-TC007)
        if transaction.status in (
            "SUCCESS",
            "REFUNDED",
            "FAILED",
            "CANCELLED",
            "EXPIRED",
            "LATE_PAYMENT",
            "AMOUNT_MISMATCH",
        ):
            idempotent_log = PaymentWebhookLog(
                provider_txn_id=payload.provider_txn_id,
                transaction_code=payload.transaction_code,
                payload=raw_payload_dict,
                signature_valid="VALID",
                process_result="IDEMPOTENT_IGNORED",
                queue_reason="Giao dịch đã được xử lý trước đó. Bỏ qua cập nhật lặp lại (TF1B039-TC007).",
                processed_at=datetime.now(),
            )
            db.add(idempotent_log)
            db.commit()

            return {
                "status": "OK",
                "message": "Giao dịch đã được ghi nhận thành công trước đó (Idempotent success).",
                "transaction_code": transaction.transaction_code,
                "current_status": transaction.status,
            }

        # B4. Kiểm tra tính toàn vẹn số tiền thanh toán
        if abs(float(transaction.amount) - float(payload.amount)) > 0.01:
            mismatch_log = PaymentWebhookLog(
                provider_txn_id=payload.provider_txn_id,
                transaction_code=payload.transaction_code,
                payload=raw_payload_dict,
                signature_valid="VALID",
                process_result="AMOUNT_MISMATCH",
                queue_reason=f"Số tiền không khớp: Hệ thống={transaction.amount}, Webhook={payload.amount}",
                processed_at=datetime.now(),
            )
            db.add(mismatch_log)
            db.commit()

            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Số tiền trong Webhook không khớp với số tiền của giao dịch gốc.",
            )

        # B5. Phân nhánh xử lý trạng thái Webhook
        if payload.status == "SUCCESS" and payload.response_code == "00":
            transaction.provider_txn_id = payload.provider_txn_id

            if (
                booking
                and (
                    booking.status not in PENDING_BOOKING_STATUSES
                    or booking.hold_expires_at is None
                    or booking.hold_expires_at <= datetime.now()
                )
            ):
                transaction.status = "LATE_PAYMENT"
                transaction.paid_at = datetime.now()
                create_pending_refund_for_transaction(
                    db,
                    booking,
                    transaction,
                    "LATE_PAYMENT: thanh toán đến sau khi giữ chỗ hết hạn hoặc đơn đã đóng.",
                )
                late_log = PaymentWebhookLog(
                    provider_txn_id=payload.provider_txn_id,
                    transaction_code=payload.transaction_code,
                    payload=raw_payload_dict,
                    signature_valid="VALID",
                    process_result="LATE_PAYMENT",
                    queue_reason="Thanh toán nhận được sau khi booking hết hạn hoặc bị hủy; đã tạo refund PENDING.",
                    processed_at=datetime.now(),
                )
                db.add(late_log)
                db.commit()
                return {
                    "status": "OK",
                    "message": "Thanh toán đến sau khi giữ chỗ hết hạn; đã tạo refund PENDING.",
                    "transaction_code": transaction.transaction_code,
                    "booking_id": transaction.booking_id,
                    "booking_status": booking.status,
                }

            transaction.status = "SUCCESS"
            transaction.paid_at = datetime.now()
            if booking:
                apply_successful_payment_to_booking(db, booking, transaction)

            # Ghi log thành công
            success_log = PaymentWebhookLog(
                provider_txn_id=payload.provider_txn_id,
                transaction_code=payload.transaction_code,
                payload=raw_payload_dict,
                signature_valid="VALID",
                process_result="SUCCESS",
                queue_reason="Xác thực hợp lệ. Đã cập nhật giao dịch SUCCESS và khóa lịch xe.",
                processed_at=datetime.now(),
            )
            db.add(success_log)
            db.commit()

            return {
                "status": "OK",
                "message": "Xử lý Webhook thành công: Giao dịch SUCCESS, trạng thái đơn đặt xe đã được đối chiếu.",
                "transaction_code": transaction.transaction_code,
                "booking_id": transaction.booking_id,
                "booking_status": booking.status if booking else None,
            }

        else:
            # === Giao dịch thất bại / Bị hủy (TF1B039-TC008) ===
            transaction.status = "FAILED"
            transaction.provider_txn_id = payload.provider_txn_id

            fail_log = PaymentWebhookLog(
                provider_txn_id=payload.provider_txn_id,
                transaction_code=payload.transaction_code,
                payload=raw_payload_dict,
                signature_valid="VALID",
                process_result="FAILED",
                queue_reason=payload.message or "Cổng thanh toán báo giao dịch thất bại.",
                processed_at=datetime.now(),
            )
            db.add(fail_log)
            db.commit()

            return {
                "status": "OK",
                "message": "Đã ghi nhận giao dịch thanh toán thất bại (FAILED).",
                "transaction_code": transaction.transaction_code,
                "reason": payload.message,
            }

    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Lỗi hệ thống khi xử lý dữ liệu Webhook.",
        ) from exc


# ==============================================================================
# 4. API HOÀN TIỀN (REFUND FLOW)
# ==============================================================================
@router.post(
    "/operations/reconciliation",
    response_model=PaymentReconciliationResponse,
    summary="Đối soát sao kê cổng thanh toán với giao dịch nội bộ",
    description=(
        "Đối chiếu read-only sao kê do vận hành cung cấp với giao dịch cùng provider "
        "trong RideHub. Không tự cập nhật trạng thái thanh toán, booking hay refund."
    ),
)
def reconcile_payment_transactions(
    request: GatewayReconciliationRequest,
    from_date: date = Query(..., description="Ngày bắt đầu, bao gồm ngày này"),
    to_date: date = Query(..., description="Ngày kết thúc, bao gồm ngày này"),
    reconciliation_status: Optional[
        Literal["MATCHED", "MISMATCHED", "MISSING_GATEWAY", "MISSING_LOCAL"]
    ] = Query(None, alias="status"),
    q: Optional[str] = Query(
        None,
        min_length=1,
        max_length=150,
        description="Lọc theo transaction_code hoặc provider_txn_id",
    ),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_payment_operator),
):
    if from_date > to_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="from_date phải nhỏ hơn hoặc bằng to_date.",
        )
    if (to_date - from_date).days > 366:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Khoảng thời gian đối soát không được vượt quá 367 ngày.",
        )
    return reconcile_gateway_statement(
        db,
        request,
        from_date=from_date,
        to_date=to_date,
        status_filter=reconciliation_status,
        search=q,
    )


@router.get(
    "/operations/anomalies",
    response_model=List[PaymentAnomalyResponse],
    summary="Danh sách hàng chờ giao dịch bất thường (Admin/Operator)",
    responses={
        200: {
            "description": "Danh sách giao dịch; metadata phân trang được trả trong headers.",
            "headers": {
                "X-Total-Count": {
                    "description": "Tổng số kết quả sau khi áp dụng bộ lọc.",
                    "schema": {"type": "integer"},
                },
                "X-Page": {
                    "description": "Trang hiện tại, bắt đầu từ 1.",
                    "schema": {"type": "integer"},
                },
                "X-Page-Size": {
                    "description": "Số kết quả tối đa trong trang.",
                    "schema": {"type": "integer"},
                },
                "X-Total-Pages": {
                    "description": "Tổng số trang.",
                    "schema": {"type": "integer"},
                },
            },
        }
    },
)
def list_payment_anomalies(
    response: Response,
    page: int = Query(1, ge=1, description="Trang bắt đầu từ 1"),
    page_size: int = Query(200, ge=1, le=500, description="Số kết quả mỗi trang"),
    limit: Optional[int] = Query(
        None,
        ge=1,
        le=500,
        deprecated=True,
        description="Tham số tương thích ngược; thay thế page_size",
    ),
    refund_status: Optional[Literal["PENDING", "SUCCESS", "REFUNDED", "FAILED"]] = None,
    transaction_status: Optional[
        Literal["PENDING", "SUCCESS", "FAILED", "REFUNDED", "LATE_PAYMENT", "CANCELLED", "EXPIRED"]
    ] = None,
    anomaly_type: Optional[
        Literal["AMOUNT_MISMATCH", "LATE_PAYMENT", "PENDING_REFUND"]
    ] = None,
    q: Optional[str] = Query(
        None,
        min_length=1,
        max_length=200,
        description="Tìm mã giao dịch, mã đơn, khách hàng, xe hoặc lý do",
    ),
    sort_by: Literal["occurred_at", "amount", "transaction_code", "booking_id"] = "occurred_at",
    sort_order: Literal["asc", "desc"] = "desc",
    db: Session = Depends(get_db),
    _: User = Depends(get_current_payment_operator),
):
    """Trả về hàng chờ đã lọc, giữ body dạng danh sách và trả metadata trang qua headers."""
    if limit is not None:
        if page_size != 200 and page_size != limit:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Chỉ dùng một trong hai tham số page_size hoặc limit.",
            )
        page_size = limit

    latest_log = (
        db.query(
            PaymentWebhookLog.transaction_code.label("transaction_code"),
            func.max(PaymentWebhookLog.id).label("log_id"),
        )
        .filter(PaymentWebhookLog.transaction_code.isnot(None))
        .group_by(PaymentWebhookLog.transaction_code)
        .subquery()
    )
    latest_refund = (
        db.query(
            Refund.payment_transaction_id.label("transaction_id"),
            func.max(Refund.id).label("refund_id"),
        )
        .filter(Refund.payment_transaction_id.isnot(None))
        .group_by(Refund.payment_transaction_id)
        .subquery()
    )
    anomaly_type_expression = case(
        (
            PaymentWebhookLog.process_result.in_(ANOMALOUS_WEBHOOK_RESULTS),
            PaymentWebhookLog.process_result,
        ),
        (Refund.status == "PENDING", "PENDING_REFUND"),
        else_=PaymentTransaction.status,
    )
    occurred_at_expression = func.coalesce(
        PaymentWebhookLog.processed_at,
        Refund.created_at,
        PaymentTransaction.created_at,
    )
    query = (
        db.query(
            PaymentTransaction,
            Booking,
            User,
            Vehicle,
            PaymentWebhookLog,
            Refund,
        )
        .join(Booking, Booking.id == PaymentTransaction.booking_id)
        .outerjoin(User, User.id == Booking.customer_id)
        .outerjoin(Vehicle, Vehicle.id == Booking.vehicle_id)
        .outerjoin(
            latest_log,
            latest_log.c.transaction_code == PaymentTransaction.transaction_code,
        )
        .outerjoin(PaymentWebhookLog, PaymentWebhookLog.id == latest_log.c.log_id)
        .outerjoin(
            latest_refund,
            latest_refund.c.transaction_id == PaymentTransaction.id,
        )
        .outerjoin(Refund, Refund.id == latest_refund.c.refund_id)
        .filter(
            or_(
                PaymentWebhookLog.process_result.in_(ANOMALOUS_WEBHOOK_RESULTS),
                Refund.status == "PENDING",
                PaymentTransaction.status == "LATE_PAYMENT",
            )
        )
    )

    if refund_status:
        query = query.filter(Refund.status == refund_status)
    if transaction_status:
        query = query.filter(PaymentTransaction.status == transaction_status)
    if anomaly_type:
        query = query.filter(anomaly_type_expression == anomaly_type)
    if q:
        search_pattern = f"%{q.strip()}%"
        if q.strip():
            query = query.filter(
                or_(
                    PaymentTransaction.transaction_code.ilike(search_pattern),
                    PaymentTransaction.provider_txn_id.ilike(search_pattern),
                    cast(Booking.id, String).ilike(search_pattern),
                    User.full_name.ilike(search_pattern),
                    Vehicle.brand.ilike(search_pattern),
                    Vehicle.model.ilike(search_pattern),
                    Vehicle.plate_number.ilike(search_pattern),
                    PaymentWebhookLog.queue_reason.ilike(search_pattern),
                    Refund.reason.ilike(search_pattern),
                )
            )

    total = query.count()
    sort_columns = {
        "occurred_at": occurred_at_expression,
        "amount": PaymentTransaction.amount,
        "transaction_code": PaymentTransaction.transaction_code,
        "booking_id": Booking.id,
    }
    sort_column = sort_columns[sort_by]
    ordering = sort_column.asc() if sort_order == "asc" else sort_column.desc()
    offset = (page - 1) * page_size
    rows = (
        query.order_by(ordering, PaymentTransaction.id.desc())
        .offset(offset)
        .limit(page_size)
        .all()
    )

    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Page"] = str(page)
    response.headers["X-Page-Size"] = str(page_size)
    response.headers["X-Total-Pages"] = str((total + page_size - 1) // page_size)

    transaction_ids = [transaction.id for transaction, *_ in rows]
    completed_refund_transaction_ids = {
        transaction_id
        for (transaction_id,) in (
            db.query(Refund.payment_transaction_id)
            .filter(
                Refund.payment_transaction_id.in_(transaction_ids),
                Refund.status.in_(COMPLETED_REFUND_STATUSES),
            )
            .all()
        )
    } if transaction_ids else set()

    anomalies = []
    for transaction, booking, customer, vehicle, webhook_log, refund in rows:
        log_result = webhook_log.process_result if webhook_log else None
        anomaly_type = (
            log_result
            if log_result in ANOMALOUS_WEBHOOK_RESULTS
            else "PENDING_REFUND"
            if refund and refund.status == "PENDING"
            else transaction.status
        )
        refund_is_pending = bool(refund and refund.status == "PENDING")
        can_refund = (
            refund_is_pending
            and transaction.status in REFUNDABLE_TRANSACTION_STATUSES
            and refund.amount > 0
            and refund.amount <= transaction.amount
            and transaction.id not in completed_refund_transaction_ids
        )
        anomalies.append(
            PaymentAnomalyResponse(
                id=transaction.id,
                transaction_code=transaction.transaction_code,
                provider_txn_id=transaction.provider_txn_id,
                booking_id=booking.id,
                customer_name=customer.full_name if customer else None,
                customer_phone=customer.phone if customer else None,
                booking_status=booking.status,
                vehicle_name=(
                    f"{vehicle.brand} {vehicle.model}".strip() if vehicle else None
                ),
                vehicle_plate=vehicle.plate_number if vehicle else None,
                amount=float(transaction.amount),
                transaction_status=transaction.status,
                refund_id=refund.id if refund else None,
                refund_status=refund.status if refund else None,
                anomaly_type=anomaly_type,
                reason=(
                    refund.reason
                    if refund and refund.status == "PENDING"
                    else webhook_log.queue_reason
                    if webhook_log
                    else refund.reason if refund else None
                ),
                occurred_at=(
                    webhook_log.processed_at or webhook_log.created_at
                    if webhook_log
                    else refund.created_at
                    if refund
                    else transaction.created_at
                ),
                can_refund=can_refund,
            )
        )
    return anomalies


@router.post(
    "/operations/refunds/{refund_id}/confirm",
    response_model=RefundResponse,
    summary="Xác nhận xử lý hoàn tiền đang chờ (Admin/Operator)",
)
def confirm_pending_payment_refund(
    refund_id: int,
    request: PaymentAnomalyRefundConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_payment_operator),
):
    """Gọi gateway và chốt Refund PENDING; các lần xác nhận sau bị từ chối."""
    try:
        refund = (
            db.query(Refund)
            .filter(Refund.id == refund_id)
            .with_for_update()
            .first()
        )
        if not refund:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy yêu cầu hoàn tiền.",
            )
        if refund.status != "PENDING":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Yêu cầu hoàn tiền đã được xử lý (trạng thái: {refund.status}).",
            )
        if not refund.payment_transaction_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Yêu cầu hoàn tiền chưa liên kết với giao dịch thanh toán.",
            )

        transaction = (
            db.query(PaymentTransaction)
            .filter(PaymentTransaction.id == refund.payment_transaction_id)
            .with_for_update()
            .first()
        )
        if not transaction:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Không tìm thấy giao dịch thanh toán liên kết với yêu cầu hoàn tiền.",
            )
        if transaction.status not in REFUNDABLE_TRANSACTION_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Giao dịch hiện không đủ điều kiện hoàn tiền "
                    f"(trạng thái: {transaction.status})."
                ),
            )
        completed_refund = (
            db.query(Refund)
            .filter(
                Refund.payment_transaction_id == transaction.id,
                Refund.id != refund.id,
                Refund.status.in_(COMPLETED_REFUND_STATUSES),
            )
            .first()
        )
        if completed_refund:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Giao dịch này đã có một khoản hoàn tiền thành công.",
            )
        if refund.amount <= 0 or refund.amount > transaction.amount:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Số tiền hoàn không hợp lệ so với số tiền giao dịch.",
            )

        reason = (
            request.reason.strip()
            if request.reason and request.reason.strip()
            else refund.reason or "Hoàn tiền giao dịch bất thường"
        )
        gateway_result = payment_gateway_service.process_refund(
            transaction_code=transaction.transaction_code,
            amount=float(refund.amount),
            reason=reason,
        )
        if gateway_result.get("status") != "SUCCESS":
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Cổng thanh toán chưa xác nhận hoàn tiền. Vui lòng thử lại sau.",
            )

        refund.reason = reason
        refund.status = "SUCCESS"
        refund.processed_by = current_user.id
        refund.processed_at = datetime.now()
        if refund.amount >= transaction.amount:
            transaction.status = "REFUNDED"
        db.commit()
        db.refresh(refund)
        return refund
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Lỗi hệ thống khi xác nhận hoàn tiền.",
        ) from exc


@router.post(
    "/refund",
    response_model=RefundResponse,
    status_code=status.HTTP_200_OK,
    summary="Yêu cầu hoàn tiền giao dịch cọc (Refund)",
    description="""
    Xử lý hoàn tiền cho giao dịch đã thanh toán thành công:
    - Kiểm tra điều kiện: giao dịch phải ở trạng thái **SUCCESS** (TF1B039-TC011).
    - Gọi API hoàn tiền giả lập sang Cổng thanh toán (TF1B039-TC009).
    - Cập nhật giao dịch sang **REFUNDED**, giải phóng xe sang **CANCELLED** và lưu log bảng `refunds` (TF1B039-TC010).
    """,
)
def process_payment_refund(
    request: PaymentRefundRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    try:
        # B1. Tìm kiếm giao dịch cần hoàn tiền
        query = db.query(PaymentTransaction)
        if request.transaction_code:
            transaction = (
                query.filter(
                    PaymentTransaction.transaction_code == request.transaction_code
                )
                .first()
            )
        elif request.booking_id:
            transaction = (
                query.filter(PaymentTransaction.booking_id == request.booking_id)
                .order_by(PaymentTransaction.id.desc())
                .first()
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cần cung cấp ít nhất transaction_code hoặc booking_id để hoàn tiền.",
            )

        if not transaction:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Không tìm thấy thông tin giao dịch thanh toán.",
            )

        booking = (
            db.query(Booking)
            .filter(Booking.id == transaction.booking_id)
            .with_for_update()
            .first()
        )
        transaction = (
            db.query(PaymentTransaction)
            .filter(PaymentTransaction.id == transaction.id)
            .with_for_update()
            .first()
        )

        # B2. Kiểm tra điều kiện hoàn tiền (TF1B039-TC011)
        if transaction.status != "SUCCESS":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Giao dịch không hợp lệ để hoàn tiền (Trạng thái hiện tại: {transaction.status}). "
                       f"Chỉ có thể hoàn tiền cho giao dịch đã SUCCESS (TF1B039-TC011).",
            )

        # Kiểm tra xem giao dịch đã được hoàn trước đó chưa
        existing_refund = (
            db.query(Refund)
            .filter(
                Refund.payment_transaction_id == transaction.id,
                Refund.status.in_(("PENDING", "SUCCESS", "REFUNDED")),
            )
            .first()
        )
        if existing_refund:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Giao dịch này đã có yêu cầu hoàn tiền (trạng thái: {existing_refund.status}).",
            )

        # B3. Xác định số tiền hoàn
        refund_amount = request.amount if request.amount is not None else float(transaction.amount)
        if refund_amount <= 0 or refund_amount > float(transaction.amount):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Số tiền hoàn ({refund_amount}) không hợp lệ (Số tiền gốc: {transaction.amount}).",
            )

        # B4. Gọi dịch vụ Mock Gateway để thực hiện hoàn tiền sandbox
        gateway_refund_res = payment_gateway_service.process_refund(
            transaction_code=transaction.transaction_code,
            amount=refund_amount,
            reason=request.reason or "Khách hàng hủy chuyến hợp lệ",
        )
        if gateway_refund_res.get("status") != "SUCCESS":
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Cổng thanh toán chưa xác nhận hoàn tiền. Vui lòng thử lại sau.",
            )

        # B5. Tạo bản ghi Refund trong CSDL
        refund_record = Refund(
            booking_id=transaction.booking_id,
            payment_transaction_id=transaction.id,
            amount=refund_amount,
            reason=request.reason or "Khách hàng hủy lịch hợp lệ",
            status="SUCCESS",
            processed_by=current_user.id,
            processed_at=datetime.now(),
        )
        db.add(refund_record)

        # B6. Cập nhật trạng thái giao dịch sang REFUNDED và giải phóng xe
        transaction.status = "REFUNDED"

        if booking:
            _release_booking_hold(db, booking)

        db.commit()
        db.refresh(refund_record)

        return RefundResponse(
            id=refund_record.id,
            booking_id=refund_record.booking_id,
            payment_transaction_id=refund_record.payment_transaction_id,
            amount=float(refund_record.amount),
            reason=refund_record.reason,
            status=refund_record.status,
            processed_by=refund_record.processed_by,
            processed_at=refund_record.processed_at,
            created_at=refund_record.created_at,
        )

    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Lỗi hệ thống khi xử lý hoàn tiền.",
        ) from exc


# ==============================================================================
# 5. API TRA CỨU THÔNG TIN GIAO DỊCH (QUERY APIs)
# ==============================================================================
@router.get(
    "/{transaction_code}",
    response_model=PaymentTransactionResponse,
    summary="Tra cứu chi tiết giao dịch theo mã giao dịch",
)
def get_payment_by_code(
    transaction_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Lấy thông tin chi tiết một giao dịch thanh toán để Frontend kiểm tra trạng thái."""
    transaction = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.transaction_code == transaction_code)
        .first()
    )
    if not transaction:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy giao dịch với mã {transaction_code}",
        )
    _get_owned_booking(db, transaction.booking_id, current_user)
    return transaction


@router.get(
    "/booking/{booking_id}",
    response_model=List[PaymentTransactionResponse],
    summary="Lấy danh sách các giao dịch của một đơn đặt xe",
)
def get_payments_by_booking(
    booking_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Liệt kê toàn bộ lịch sử các giao dịch thanh toán phát sinh từ một đơn đặt xe."""
    _get_owned_booking(db, booking_id, current_user)
    transactions = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.booking_id == booking_id)
        .order_by(PaymentTransaction.id.desc())
        .all()
    )
    return transactions


# ==============================================================================
# 6. API MÔ PHỎNG TEST NHANH TRÊN SWAGGER UI (SANDBOX SIMULATOR)
# ==============================================================================
@router.post(
    "/simulate",
    summary="[Sandbox Tool] Mô phỏng cổng thanh toán gửi Webhook nhanh",
    description="""
    Công cụ tiện ích cho Developer & QA:
    Tự động sinh chữ ký bảo mật HMAC-SHA256 hợp lệ và kích hoạt luồng Webhook
    ngay lập tức mà không cần phần mềm bên thứ 3 (như Postman hay Ngrok).
    """,
)
def simulate_payment_webhook(
    request: PaymentSimulateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_admin),
):
    # 1. Tìm giao dịch
    transaction = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.transaction_code == request.transaction_code)
        .first()
    )
    if not transaction:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy transaction_code: {request.transaction_code}",
        )

    # 2. Tạo Webhook Payload giả lập có chữ ký HMAC-SHA256 hợp lệ
    mock_payload_dict = payment_gateway_service.create_mock_webhook_payload(
        transaction_code=transaction.transaction_code,
        amount=float(transaction.amount),
        status=request.status.upper(),
        response_code="00" if request.status.upper() == "SUCCESS" else "99",
        message=request.message,
    )

    # 3. Tạo Pydantic model và gọi trực tiếp vào hàm xử lý Webhook
    payload_obj = PaymentWebhookPayload(**mock_payload_dict)
    webhook_result = process_payment_webhook(payload=payload_obj, db=db)

    return {
        "simulator_note": "Mô phỏng Webhook thành công qua Mock Payment Gateway Service.",
        "simulated_payload": mock_payload_dict,
        "webhook_result": webhook_result,
    }
