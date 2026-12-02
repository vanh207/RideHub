"""Điểm khởi động của backend.

Chạy:  uvicorn app.main:app --reload
Tài liệu API tự sinh: http://127.0.0.1:8000/docs
"""
import os
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Depends
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from app.db.session import get_db
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import OperationalError

from app import models  # noqa: F401 - import để SQLAlchemy biết các bảng
from app.core.config import Settings, settings
from app.core.kyc_errors import KycBusinessError, kyc_business_error_handler
from app.core.store_errors import (
    StoreAPIError,
    store_api_error_handler,
    store_http_exception_handler,
)
from app.core.firebase import init_firebase
from app.db.seed_data import seed_default_accounts
from app.db.session import Base, engine
from app.middleware.audit_log import AuditLogMiddleware
from app.jobs.booking_expiry_job import start_expiry_job, stop_expiry_job
from app.jobs.kyc_cleanup_job import start_cleanup_job, stop_cleanup_job
from app.routers import (
    admin_reviews,
    audit_logs,
    bookings,
    chat,
    delivery,
    faq,
    handover,
    health,
    items,
    kyc,
    login,
    notifications,
    payment,
    policies,
    reports,
    store_staff,
    stores,
    vehicles,
    vehicle_schedules,
)

logger = logging.getLogger("ridehub.startup")


def warn_ephemeral_secret_configuration(config: Settings) -> None:
    ephemeral_fields = config.ephemeral_secret_fields
    if ephemeral_fields:
        logger.warning(
            "[SECURITY] %s use random per-process values; set stable secrets "
            "for production or multi-worker deployments. Secret values are not logged.",
            ", ".join(ephemeral_fields),
        )


def validate_production_secret_configuration(config: Settings) -> None:
    if config.APP_ENV.strip().lower() != "production":
        return
    ephemeral_fields = config.ephemeral_secret_fields
    if ephemeral_fields:
        raise RuntimeError(
            "Production startup requires stable values for: "
            + ", ".join(ephemeral_fields)
        )


def _ensure_collateral_columns() -> None:
    """Tự động bổ sung cột deposit_type, collateral_info, collateral_status nếu DB đã tạo từ trước."""
    from sqlalchemy import inspect, text

    alter_statements = {
        "bookings": {
            "deposit_type": "ALTER TABLE bookings ADD COLUMN deposit_type VARCHAR(30) NOT NULL DEFAULT 'CASH'",
            "collateral_info": "ALTER TABLE bookings ADD COLUMN collateral_info TEXT NULL",
        },
        "handover_protocols": {
            "deposit_type": "ALTER TABLE handover_protocols ADD COLUMN deposit_type VARCHAR(30) NOT NULL DEFAULT 'CASH'",
            "collateral_info": "ALTER TABLE handover_protocols ADD COLUMN collateral_info TEXT NULL",
            "collateral_status": "ALTER TABLE handover_protocols ADD COLUMN collateral_status VARCHAR(30) NULL",
            "collateral_handler_name": "ALTER TABLE handover_protocols ADD COLUMN collateral_handler_name VARCHAR(100) NULL",
            "collateral_handled_at": "ALTER TABLE handover_protocols ADD COLUMN collateral_handled_at TIMESTAMP NULL",
            "collateral_customer_confirmed": "ALTER TABLE handover_protocols ADD COLUMN collateral_customer_confirmed BOOLEAN NOT NULL DEFAULT FALSE",
        },
    }
    try:
        inspector = inspect(engine)
        existing_tables = set(inspector.get_table_names())
        with engine.begin() as conn:
            for table, cols in alter_statements.items():
                if table not in existing_tables:
                    continue
                existing_cols = {c["name"] for c in inspector.get_columns(table)}
                for col_name, ddl in cols.items():
                    if col_name not in existing_cols:
                        conn.execute(text(ddl))
                        logger.info("[DB] Added missing column %s.%s", table, col_name)
    except Exception as exc:
        logger.warning("[DB] Auto-migration collateral columns skipped: %s", exc)


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_production_secret_configuration(settings)
    warn_ephemeral_secret_configuration(settings)
    # Khởi tạo Firebase Admin SDK
    init_firebase()
    
    # Tự tạo các bảng còn thiếu khi server khởi động (bảng đã có thì bỏ qua).
    # Lưu ý: create_all KHÔNG sửa bảng đã tồn tại. Đổi cột -> sửa bằng SQL hoặc xoá bảng tạo lại.
    try:
        Base.metadata.create_all(bind=engine)
        _ensure_collateral_columns()
        logger.info(
            "[DB] Connected to MySQL %s:%s/%s",
            settings.DB_HOST,
            settings.DB_PORT,
            settings.DB_NAME,
        )
        # Tự động nạp dữ liệu mẫu (3 tài khoản đại diện: Khách thuê, Chủ cửa hàng, Admin)
        seed_default_accounts()
    except OperationalError as error:
        logger.error(
            "[DB] MySQL connection failed. Check that MySQL is running and "
            "backend/.env contains the correct connection settings."
        )
        if "Unknown database" in str(error.orig):
            logger.error(
                "[DB] The database does not exist; create it using "
                "backend/sql/init.sql."
            )
        logger.error("[DB] Connection detail: %s", error.orig)

    await start_expiry_job()
    await start_cleanup_job()
    try:
        yield
    finally:
        await stop_cleanup_job()
        await stop_expiry_job()


app = FastAPI(title=settings.APP_NAME, lifespan=lifespan)
app.add_exception_handler(StoreAPIError, store_api_error_handler)
app.add_exception_handler(HTTPException, store_http_exception_handler)
app.add_exception_handler(KycBusinessError, kyc_business_error_handler)


# CORS: cho phép trang FE (khác cổng/khác domain) gọi được API này kèm Cookie
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:[0-9]+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Audit Log Middleware: Ghi vết kiểm toán cho các thao tác duyệt, đổi trạng thái, hoàn tiền
app.add_middleware(AuditLogMiddleware)

# Mọi API đều bắt đầu bằng /api. Thêm router mới thì include ở đây.
app.include_router(health.router, prefix="/api")
app.include_router(items.router, prefix="/api")
app.include_router(bookings.router, prefix="/api")
app.include_router(payment.router, prefix="/api")
app.include_router(payment.router)

# PayOS Webhook Aliases (Hỗ trợ cấu hình mọi định dạng URL trên PayOS Dashboard)
@app.get("/webhook/payos")
@app.post("/webhook/payos")
@app.get("/api/webhook/payos")
@app.post("/api/webhook/payos")
async def payos_webhook_direct_alias(request: Request, db: Session = Depends(get_db)):
    if request.method == "GET":
        return {"status": "ok", "message": "PayOS Webhook URL active"}
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not body or "signature" not in body:
        return {"status": "ok", "message": "PayOS Webhook URL verified"}
    return await payment.process_payos_webhook(payload=payment.PayOSWebhookPayload(**body), db=db)

app.include_router(reports.router, prefix="/api")

app.include_router(chat.router, prefix="/api")
app.include_router(faq.router, prefix="/api")
app.include_router(handover.router, prefix="/api")
app.include_router(handover.booking_handover_router, prefix="/api")
app.include_router(notifications.router, prefix="/api")
app.include_router(vehicles.router, prefix="/api")
app.include_router(delivery.router, prefix="/api")
app.include_router(store_staff.router, prefix="/api")
app.include_router(stores.router, prefix="/api")
app.include_router(admin_reviews.router, prefix="/api")
app.include_router(kyc.router, prefix="/api")
app.include_router(kyc.admin_router, prefix="/api")
app.include_router(audit_logs.router, prefix="/api")
app.include_router(policies.router, prefix="/api")
app.include_router(policies.public_router, prefix="/api")
# Keep the legacy /auth alias available for existing clients without duplicating
# every authentication operation in the generated OpenAPI schema.
app.include_router(login.router, include_in_schema=False)
app.include_router(login.router, prefix="/api")
app.include_router(vehicle_schedules.router, prefix="/api")

# Phục vụ toàn bộ giao diện Frontend tĩnh qua HTTP (hỗ trợ Google OAuth & tránh lỗi file:///)
frontend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend"))
if os.path.exists(frontend_dir):
    app.mount("/frontend", StaticFiles(directory=frontend_dir, html=True), name="frontend")

@app.get("/favicon.ico", include_in_schema=False)
def root_favicon():
    ico_path = os.path.join(frontend_dir, "favicon.ico")
    png_path = os.path.join(frontend_dir, "assets", "favicon-rh.png")
    if os.path.exists(ico_path):
        return FileResponse(ico_path, media_type="image/x-icon")
    if os.path.exists(png_path):
        return FileResponse(png_path, media_type="image/png")
    return FileResponse(os.path.join(frontend_dir, "assets", "logo-rh.png"), media_type="image/png")

@app.get("/")
def root():
    return {"message": f"{settings.APP_NAME} đang chạy. Xem tài liệu API tại /docs"}
