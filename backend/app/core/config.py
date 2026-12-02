"""Đọc cấu hình từ file .env (hoặc biến môi trường).

Muốn thêm cấu hình mới: thêm 1 dòng vào class Settings + thêm vào .env.example.
"""
import secrets
from decimal import Decimal
from typing import Optional
from urllib.parse import quote_plus
from pydantic import Field, PrivateAttr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


_EPHEMERAL_SECRET_SENTINEL = "__RIDEHUB_GENERATE_EPHEMERAL_SECRET__"
_SECRET_PLACEHOLDERS = {
    "",
    "change_me_replace_with_a_strong_random_key",
    "your_strong_random_jwt_secret_here",
    "your_mock_webhook_secret_here",
}


class Settings(BaseSettings):
    _ephemeral_secret_fields: set[str] = PrivateAttr(default_factory=set)

    model_config = SettingsConfigDict(
        env_file=(".env", "backend/.env", "../backend/.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="before")
    @classmethod
    def mark_ephemeral_secrets(cls, values: object) -> object:
        if not isinstance(values, dict):
            return values
        prepared = dict(values)
        for field_name in ("JWT_SECRET_KEY", "PAYMENT_GATEWAY_SECRET"):
            value = prepared.get(field_name)
            if (
                not isinstance(value, str)
                or value.strip().lower() in _SECRET_PLACEHOLDERS
            ):
                prepared[field_name] = _EPHEMERAL_SECRET_SENTINEL
        return prepared
    
    APP_NAME: str = "RideHub API"
    APP_ENV: str = "development"

    DB_HOST: str = "127.0.0.1"
    DB_PORT: int = 3306
    DB_USER: str = "root"
    DB_PASSWORD: str = ""
    DB_NAME: str = "app_db"

    # Chuỗi các origin cách nhau bằng dấu phẩy, hoặc "*"
    CORS_ORIGINS: str = "*"

    # Cổng thanh toán Sandbox (Mock Payment Gateway - TF19E3D)
    PAYMENT_GATEWAY_SECRET: str = Field(
        default_factory=lambda: secrets.token_urlsafe(48)
    )
    PAYMENT_MOCK_BASE_URL: str = "https://sandbox.ridehub.vn"

    # ---- Cổng thanh toán PayOS (Thanh toán tiền cọc - TF19EFA) ----
    PAYOS_CLIENT_ID: str = ""
    PAYOS_API_KEY: str = ""
    PAYOS_CHECKSUM_KEY: str = ""
    PAYOS_RETURN_URL: str = "http://127.0.0.1:8000/frontend/payment-result.html"
    PAYOS_CANCEL_URL: str = "http://127.0.0.1:8000/frontend/payment-result.html"
    PAYOS_BANK_NAME: str = ""
    PAYOS_ACCOUNT_NUMBER: str = ""
    PAYOS_ACCOUNT_NAME: str = ""

    # ---- Cấu hình Email (SMTP hoặc Mock) ----
    EMAIL_BACKEND: str = "mock"
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "no-reply@ridehub.vn"
    SMTP_FROM_NAME: str = "RideHub Notification"
    SMTP_TLS: bool = True

    # ---- JWT & Giới hạn tần suất đăng nhập ----
    JWT_SECRET_KEY: str = Field(default_factory=lambda: secrets.token_urlsafe(48))
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    LOGIN_RATE_LIMIT_MAX_ATTEMPTS: int = 5
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: int = 60

    # ---- Firebase Admin SDK & Web API Key (Được đọc hoàn toàn từ .env) ----
    FIREBASE_CREDENTIALS_PATH: str = "serviceAccountKey.json"
    FIREBASE_WEB_API_KEY: str = ""
    FIREBASE_PROJECT_ID: str = ""
    FIREBASE_AUTH_DOMAIN: str = ""
    FIREBASE_STORAGE_BUCKET: str = ""

    # ---- Đặt xe & giữ chỗ (TF197DE) ----
    # FR-30: giữ chỗ mặc định 30 phút.
    BOOKING_HOLD_MINUTES: int = 30
    # BR-07: đệm 60 phút trước/sau mỗi lượt thuê.
    BOOKING_BUFFER_MINUTES: int = 60
    # BR-02: thời lượng thuê tối thiểu 4 giờ, tối đa 30 ngày.
    BOOKING_MIN_DURATION_HOURS: int = 4
    BOOKING_MAX_DURATION_DAYS: int = 30
    # BR-03: cọc 30% tiền thuê, tối thiểu 200.000đ, tối đa 1.000.000đ.
    BOOKING_DEPOSIT_RATE: Decimal = Decimal("0.30")
    BOOKING_DEPOSIT_MIN: Decimal = Decimal("200000")
    BOOKING_DEPOSIT_MAX: Decimal = Decimal("1000000")
    # SRS không nêu khoảng tối thiểu trước giờ nhận; đặt 0 phút.
    BOOKING_MIN_START_LEAD_MINUTES: int = 0
    # Thuê dưới 24 giờ thì dùng giá giờ nếu xe có cấu hình.
    BOOKING_HOURLY_MAX_HOURS: int = 24
    # Thử lại khi MySQL báo deadlock (1213) hoặc lock wait timeout (1205).
    BOOKING_LOCK_RETRY_ATTEMPTS: int = 3
    BOOKING_LOCK_RETRY_BASE_DELAY_SECONDS: float = 0.05

    # ---- Hủy đơn & hoàn tiền ----
    BOOKING_CANCEL_FREE_HOURS: int = 24
    BOOKING_CANCEL_PARTIAL_HOURS: int = 6
    BOOKING_CANCEL_PARTIAL_RATE: Decimal = Decimal("0.5")
    BOOKING_CANCEL_STORE_FAULT_RATE: Decimal = Decimal("1.0")

    LATE_RETURN_FEE_PER_HOUR_VND: int = 50000
    OVER_MILEAGE_FEE_PER_KM_VND: int = 3000
    CLEANING_FEE_VND: int = 50000
    PLATFORM_SERVICE_FEE_PERCENT: Decimal = Decimal("10")

    # ---- Job tự hủy đơn hết hạn giữ chỗ ----
    BOOKING_EXPIRY_JOB_ENABLED: bool = True
    BOOKING_EXPIRY_JOB_INTERVAL_SECONDS: int = 60
    BOOKING_EXPIRY_JOB_BATCH_SIZE: int = 100

    # ---- Cấu hình Chatbot AI & Kho tri thức (Knowledge Base) ----
    AI_PROVIDER: str = "auto"  # "auto" | "gemini" | "openai" | "mock"
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    AI_MODEL_NAME: str = ""  # Để trống sẽ tự chọn theo provider (vd: gemini-2.5-flash / gpt-4o-mini)
    CHATBOT_RATE_LIMIT_PER_MINUTE: int = 20  # Tối đa 20 tin nhắn/phút mỗi session/IP
    CHATBOT_RATE_LIMIT_PER_DAY: int = 100    # Tối đa 100 tin nhắn/ngày mỗi session/IP
    CHATBOT_MAX_CONTEXT_MESSAGES: int = 10   # Số tin nhắn lịch sử gần nhất nạp vào prompt AI

    # ---- eKYC / xác thực danh tính (TASK_BONUS_FACECHECK) ----
    # Bật luồng eKYC ở dev; KYC_REQUIRED_FOR_BOOKING mặc định TẮT để không vỡ demo/test cũ.
    KYC_ENABLED: bool = True
    KYC_REQUIRED_FOR_BOOKING: bool = False

    KYC_FACE_PROVIDER: str = "manual"  # manual | mock | vendor | vendor_http | local_ml
    KYC_MOCK_SCORE: float = 0.82       # Điểm cố định cho MockProvider, chưa hiệu chỉnh.
    KYC_MATCH_THRESHOLD: Optional[float] = None  # Chưa đặt: cần hiệu chỉnh trước khi dùng.
    # Bộ chuyển đổi HTTP: chỉ gửi ảnh khi cấu hình hợp lệ và (nếu ra ngoài máy)
    # đã xác nhận chia sẻ dữ liệu. Thiếu cấu hình -> factory rơi về manual.
    KYC_VENDOR_BASE_URL: str = ""
    KYC_VENDOR_API_KEY: str = ""
    KYC_VENDOR_TIMEOUT_SECONDS: int = 10  # Tổng thời gian tối đa cho một thao tác (legacy).
    KYC_VENDOR_CONNECT_TIMEOUT: float = 2.0
    KYC_VENDOR_READ_TIMEOUT: float = 5.0
    KYC_VENDOR_TOTAL_TIMEOUT_SECONDS: float = 12.0
    KYC_VENDOR_MAX_RETRIES: int = 2
    KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD: int = 3
    KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS: float = 30.0
    KYC_VENDOR_ADAPTER: str = "neutral_json"
    KYC_VENDOR_DATA_SHARING_CONFIRMED: bool = False
    KYC_VENDOR_MAX_RESPONSE_BYTES: int = 1024 * 1024
    KYC_VENDOR_BACKOFF_BASE_SECONDS: float = 0.05
    KYC_VENDOR_BACKOFF_MAX_SECONDS: float = 0.50
    KYC_VENDOR_JITTER_SECONDS: float = 0.02

    KYC_LOCAL_BACKEND: str = ""
    KYC_LOCAL_MODEL_PATH: str = ""
    KYC_LOCAL_MODEL_SHA256: str = ""
    KYC_LOCAL_MODEL_NAME: str = ""
    KYC_LOCAL_INPUT_LAYOUT: str = "nchw"
    KYC_LOCAL_INPUT_RANGE: str = "minus1_1"
    KYC_LOCAL_INPUT_SIZE: int = 112

    KYC_CONSENT_VERSION: str = "2026-12-v3"
    KYC_PRIVACY_CONTACT_EMAIL: str = "vietanh282007@gmail.com"
    KYC_LEGAL_REVIEWER: str = "Đỗ Việt Anh"

    KYC_LIVENESS_MODE: str = "guided"
    KYC_GUIDED_MAX_FRAMES: int = 4
    KYC_GUIDED_MIN_FRAME_WIDTH: int = 480
    KYC_GUIDED_MIN_FRAME_HEIGHT: int = 480
    KYC_GUIDED_MIN_FRAME_LONG_EDGE: int = 640
    KYC_GUIDED_MIN_STEP_GAP_MS: int = 250
    KYC_GUIDED_MAX_TOTAL_MS: int = 45_000
    KYC_GUIDED_SIMILAR_DHASH_DISTANCE: int = 2

    KYC_SESSION_TTL_MINUTES: int = 15
    KYC_DAILY_SESSION_LIMIT: int = 5
    KYC_DAILY_ATTEMPT_LIMIT: Optional[int] = None
    KYC_REQUESTS_PER_MINUTE: int = 10
    KYC_RATE_LIMIT_BACKEND: str = "database"
    KYC_MAX_UPLOADS_PER_SESSION: int = 10
    KYC_MAX_UPLOAD_BYTES: int = 5 * 1024 * 1024
    KYC_MIN_IMAGE_WIDTH: int = 640
    KYC_MIN_IMAGE_HEIGHT: int = 480
    KYC_MAX_IMAGE_PIXELS: int = 20_000_000  # Chống decompression bomb.
    KYC_ID_ASPECT_MIN: float = 1.20
    KYC_ID_ASPECT_MAX: float = 2.00
    KYC_SELFIE_ASPECT_MIN: float = 0.50
    KYC_SELFIE_ASPECT_MAX: float = 2.00
    KYC_BLUR_CHECK_ENABLED: bool = True
    KYC_QR_CHECK_ENABLED: bool = True

    KYC_FACE_RETENTION_DAYS: int = 30
    KYC_ID_RETENTION_DAYS: int = 180
    KYC_PRIVATE_UPLOAD_DIR: str = "private_uploads/kyc"
    KYC_CLEANUP_JOB_ENABLED: bool = True
    KYC_CLEANUP_JOB_INTERVAL_SECONDS: int = 3600
    KYC_CLEANUP_BATCH_SIZE: int = 100

    @field_validator("KYC_FACE_PROVIDER", mode="before")
    @classmethod
    def normalize_kyc_provider(cls, value: object) -> str:
        return str(value or "manual").strip().lower()

    @field_validator("KYC_RATE_LIMIT_BACKEND", mode="before")
    @classmethod
    def normalize_kyc_rate_limit_backend(cls, value: object) -> str:
        return str(value or "database").strip().lower()

    @field_validator("KYC_LIVENESS_MODE", mode="before")
    @classmethod
    def normalize_kyc_liveness_mode(cls, value: object) -> str:
        return str(value or "guided").strip().lower()

    @field_validator("KYC_MATCH_THRESHOLD", mode="before")
    @classmethod
    def normalize_empty_kyc_match_threshold(cls, value: object) -> object:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        return value

    @field_validator("PAYMENT_GATEWAY_SECRET", "JWT_SECRET_KEY", mode="before")
    @classmethod
    def replace_placeholder_secrets(cls, value: str) -> str:
        if (
            not isinstance(value, str)
            or value.strip().lower() in _SECRET_PLACEHOLDERS
        ):
            return secrets.token_urlsafe(48)
        return value

    @model_validator(mode="after")
    def generate_ephemeral_secrets(self) -> "Settings":
        for field_name in ("JWT_SECRET_KEY", "PAYMENT_GATEWAY_SECRET"):
            if getattr(self, field_name) == _EPHEMERAL_SECRET_SENTINEL:
                self._ephemeral_secret_fields.add(field_name)
                setattr(self, field_name, secrets.token_urlsafe(48))
        return self

    @property
    def ephemeral_secret_fields(self) -> tuple[str, ...]:
        return tuple(
            field_name
            for field_name in ("JWT_SECRET_KEY", "PAYMENT_GATEWAY_SECRET")
            if field_name in self._ephemeral_secret_fields
        )

    @model_validator(mode="after")
    def validate_kyc_settings(self) -> "Settings":
        if self.KYC_RATE_LIMIT_BACKEND not in {"database", "memory"}:
            raise ValueError(
                "KYC_RATE_LIMIT_BACKEND chỉ nhận database hoặc memory. "
                f"Giá trị hiện tại: {self.KYC_RATE_LIMIT_BACKEND}"
            )
        if self.KYC_LIVENESS_MODE not in {"single", "guided"}:
            raise ValueError(
                "KYC_LIVENESS_MODE chỉ nhận single hoặc guided. "
                f"Giá trị hiện tại: {self.KYC_LIVENESS_MODE}"
            )
        if not 2 <= self.KYC_GUIDED_MAX_FRAMES <= 4:
            raise ValueError("KYC_GUIDED_MAX_FRAMES phải nằm trong đoạn [2, 4].")
        if self.KYC_GUIDED_MIN_STEP_GAP_MS < 0:
            raise ValueError("KYC_GUIDED_MIN_STEP_GAP_MS không được âm.")
        if self.KYC_GUIDED_MAX_TOTAL_MS <= 0:
            raise ValueError("KYC_GUIDED_MAX_TOTAL_MS phải lớn hơn 0.")
        if self.KYC_GUIDED_SIMILAR_DHASH_DISTANCE < 0:
            raise ValueError("KYC_GUIDED_SIMILAR_DHASH_DISTANCE không được âm.")
        if self.KYC_FACE_PROVIDER not in {
            "manual",
            "mock",
            "vendor",
            "vendor_http",
            "local_ml",
        }:
            raise ValueError(
                "KYC_FACE_PROVIDER chỉ nhận manual, mock, vendor, vendor_http "
                f"hoặc local_ml. Giá trị hiện tại: {self.KYC_FACE_PROVIDER}"
            )
        if (
            "KYC_DAILY_ATTEMPT_LIMIT" in self.model_fields_set
            and "KYC_DAILY_SESSION_LIMIT" not in self.model_fields_set
            and self.KYC_DAILY_ATTEMPT_LIMIT is not None
        ):
            self.KYC_DAILY_SESSION_LIMIT = self.KYC_DAILY_ATTEMPT_LIMIT
        # vendor_http cố tình KHÔNG ném lỗi khi thiếu URL/khóa: factory sẽ cảnh báo
        # và rơi về manual để không làm sập server (xem Lát 4).
        if self.KYC_FACE_PROVIDER == "vendor" and (
            not self.KYC_VENDOR_BASE_URL.strip() or not self.KYC_VENDOR_API_KEY.strip()
        ):
            raise ValueError(
                "Đã chọn KYC_FACE_PROVIDER=vendor nhưng thiếu KYC_VENDOR_BASE_URL "
                "hoặc KYC_VENDOR_API_KEY. Vui lòng cấu hình lại hoặc đổi về manual."
            )
        positive_fields = {
            "KYC_SESSION_TTL_MINUTES": self.KYC_SESSION_TTL_MINUTES,
            "KYC_DAILY_SESSION_LIMIT": self.KYC_DAILY_SESSION_LIMIT,
            "KYC_REQUESTS_PER_MINUTE": self.KYC_REQUESTS_PER_MINUTE,
            "KYC_MAX_UPLOADS_PER_SESSION": self.KYC_MAX_UPLOADS_PER_SESSION,
            "KYC_MAX_UPLOAD_BYTES": self.KYC_MAX_UPLOAD_BYTES,
            "KYC_MIN_IMAGE_WIDTH": self.KYC_MIN_IMAGE_WIDTH,
            "KYC_MIN_IMAGE_HEIGHT": self.KYC_MIN_IMAGE_HEIGHT,
            "KYC_GUIDED_MIN_FRAME_WIDTH": self.KYC_GUIDED_MIN_FRAME_WIDTH,
            "KYC_GUIDED_MIN_FRAME_HEIGHT": self.KYC_GUIDED_MIN_FRAME_HEIGHT,
            "KYC_GUIDED_MIN_FRAME_LONG_EDGE": self.KYC_GUIDED_MIN_FRAME_LONG_EDGE,
            "KYC_MAX_IMAGE_PIXELS": self.KYC_MAX_IMAGE_PIXELS,
            "KYC_FACE_RETENTION_DAYS": self.KYC_FACE_RETENTION_DAYS,
            "KYC_ID_RETENTION_DAYS": self.KYC_ID_RETENTION_DAYS,
        }
        for name, value in positive_fields.items():
            if value <= 0:
                raise ValueError(f"{name} phải lớn hơn 0.")
        http_timeouts = {
            "KYC_VENDOR_CONNECT_TIMEOUT": self.KYC_VENDOR_CONNECT_TIMEOUT,
            "KYC_VENDOR_READ_TIMEOUT": self.KYC_VENDOR_READ_TIMEOUT,
            "KYC_VENDOR_TOTAL_TIMEOUT_SECONDS": self.KYC_VENDOR_TOTAL_TIMEOUT_SECONDS,
            "KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS": self.KYC_VENDOR_CIRCUIT_COOLDOWN_SECONDS,
            "KYC_VENDOR_MAX_RESPONSE_BYTES": self.KYC_VENDOR_MAX_RESPONSE_BYTES,
            "KYC_VENDOR_BACKOFF_BASE_SECONDS": self.KYC_VENDOR_BACKOFF_BASE_SECONDS,
            "KYC_VENDOR_BACKOFF_MAX_SECONDS": self.KYC_VENDOR_BACKOFF_MAX_SECONDS,
            "KYC_VENDOR_JITTER_SECONDS": self.KYC_VENDOR_JITTER_SECONDS,
        }
        for name, value in http_timeouts.items():
            if value <= 0:
                raise ValueError(f"{name} phải lớn hơn 0.")
        if self.KYC_VENDOR_MAX_RETRIES < 0:
            raise ValueError("KYC_VENDOR_MAX_RETRIES không được âm.")
        if self.KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD < 1:
            raise ValueError("KYC_VENDOR_CIRCUIT_FAILURE_THRESHOLD phải ít nhất là 1.")
        if not self.KYC_VENDOR_ADAPTER.strip():
            raise ValueError("KYC_VENDOR_ADAPTER không được để trống.")
        if not self.KYC_CONSENT_VERSION.strip():
            raise ValueError("KYC_CONSENT_VERSION không được để trống.")
        if self.KYC_MATCH_THRESHOLD is not None and not 0 <= self.KYC_MATCH_THRESHOLD <= 1:
            raise ValueError("KYC_MATCH_THRESHOLD phải nằm trong đoạn [0, 1] hoặc để trống.")
        return self

    @property
    def database_url(self) -> str:
        # mysql+pymysql://user:password@host:port/database
        return (
            f"mysql+pymysql://{self.DB_USER}:{quote_plus(self.DB_PASSWORD)}"
            f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset=utf8mb4"
        )

    @property
    def cors_origin_list(self) -> list[str]:
        raw = [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]
        if "*" in raw or not raw:
            return [
                "http://localhost:5500",
                "http://127.0.0.1:5500",
                "http://localhost:5501",
                "http://127.0.0.1:5501",
                "http://localhost:5502",
                "http://127.0.0.1:5502",
                "http://localhost:3000",
                "http://localhost:8000",
                "http://127.0.0.1:8000",
                "http://localhost:5173",
            ]
        return raw


settings = Settings()
