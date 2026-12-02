"""Kiểm thử các lớp bảo mật cốt lõi của RideHub:
1. Không hardcode secret trong mã nguồn & cấu hình .gitignore
2. Cấu hình CORS an toàn (cho phép localhost/127.0.0.1, chặn domain lạ, không trả '*' khi allow_credentials=True)
3. Giới hạn tần suất đăng nhập (Rate Limiting chống Brute-force trả HTTP 429)
"""
import logging
import re
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.auth_rate_limit import auth_rate_limiter
from app.core.config import Settings, settings
from app.core.security import hash_password
from app.db.session import Base, get_db
from app.main import app
from app.models.user import User


class SecurityControlsTests(unittest.TestCase):
    def setUp(self):
        auth_rate_limiter.reset()
        self.engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.session_factory = sessionmaker(bind=self.engine, autoflush=False, autocommit=False)

        db = self.session_factory()
        db.add(User(
            id=1,
            email="customer@ridehub.vn",
            phone="0901234567",
            full_name="Customer Test",
            hashed_password=hash_password("password123"),
            status="active",
        ))
        db.commit()
        db.close()

        def override_get_db():
            session = self.session_factory()
            try:
                yield session
            finally:
                session.close()

        app.dependency_overrides[get_db] = override_get_db
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        auth_rate_limiter.reset()
        app.dependency_overrides.clear()
        self.engine.dispose()

    # 1. KIỂM TRA SECRET KHÔNG NẰM TRONG CODE
    def test_no_hardcoded_api_keys_in_frontend_config_and_gitignore(self):
        repo_root = Path(__file__).resolve().parents[2]
        fe_config = (repo_root / "frontend" / "js" / "config.js").read_text(encoding="utf-8")
        self.assertIsNone(
            re.search(r"AIza[0-9A-Za-z_-]{20,}", fe_config),
            "Phát hiện Firebase API Key hardcode trong frontend/js/config.js",
        )

        gitignore_text = (repo_root / "backend" / ".gitignore").read_text(encoding="utf-8")
        self.assertIn(".env", gitignore_text)
        self.assertIn("serviceAccountKey.json", gitignore_text)

        # Kiểm tra validator tự thay thế placeholder secret bằng chuỗi ngẫu nhiên mạnh
        generated = Settings.replace_placeholder_secrets("CHANGE_ME_replace_with_a_strong_random_key")
        self.assertNotEqual(generated, "CHANGE_ME_replace_with_a_strong_random_key")
        self.assertGreaterEqual(len(generated), 40)

    def test_env_example_uses_reserved_sample_email_domains(self):
        repo_root = Path(__file__).resolve().parents[2]
        env_example = (repo_root / "backend" / ".env.example").read_text(
            encoding="utf-8"
        )
        sample_emails = re.findall(
            r"(?mi)^[A-Z0-9_]*EMAIL=([^#\s]+)",
            env_example,
        )

        assert sample_emails
        assert all(
            email.rsplit("@", 1)[-1].lower()
            in {"example.com", "example.org", "example.net"}
            for email in sample_emails
        )

    # 2. KIỂM TRA CẤU HÌNH CORS
    def test_cors_allows_dev_origins_and_blocks_untrusted_origin(self):
        # Không trả về wildcard "*" khi allow_credentials=True
        self.assertNotIn("*", settings.cors_origin_list)

        # Origin hợp lệ (Live Server 5501)
        res_ok = self.client.options(
            "/api/health",
            headers={
                "Origin": "http://localhost:5501",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.headers.get("access-control-allow-origin"), "http://localhost:5501")
        self.assertEqual(res_ok.headers.get("access-control-allow-credentials"), "true")

        # Origin lạ không đáng tin cậy
        res_evil = self.client.options(
            "/api/health",
            headers={
                "Origin": "https://evil-attacker.com",
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertIsNone(res_evil.headers.get("access-control-allow-origin"))

    # 3. KIỂM TRA GIỚI HẠN TẦN SUẤT ĐĂNG NHẬP (RATE LIMITING)
    def test_login_rate_limiting_blocks_brute_force_with_429(self):
        max_attempts = settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS

        # Gửi các lần sai mật khẩu trong ngưỡng cho phép
        for i in range(max_attempts):
            res = self.client.post(
                "/api/auth/login",
                json={"email": "customer@ridehub.vn", "password": f"wrong_pass_{i}"},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            self.assertEqual(res.status_code, 401, f"Lần {i + 1} phải trả 401 chứ không bị chặn sớm")

        # Lần vượt ngưỡng -> bị chặn với HTTP 429 & header Retry-After
        res_blocked = self.client.post(
            "/api/auth/login",
            json={"email": "customer@ridehub.vn", "password": "password123"},
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        self.assertEqual(res_blocked.status_code, 429)
        self.assertIn("Retry-After", res_blocked.headers)

        # IP khác vẫn đăng nhập bình thường
        res_other_ip = self.client.post(
            "/api/auth/login",
            json={"email": "customer@ridehub.vn", "password": "password123"},
            headers={"X-Forwarded-For": "203.0.113.99"},
        )
        self.assertEqual(res_other_ip.status_code, 200)

    def test_login_aliases_remain_available_but_duplicate_route_is_hidden(self):
        auth_rate_limiter.reset()
        for path in ("/auth/login", "/api/auth/login"):
            response = self.client.post(
                path,
                json={"email": "customer@ridehub.vn", "password": "wrong"},
            )
            self.assertEqual(response.status_code, 401, path)

        documented_paths = app.openapi()["paths"]
        self.assertIn("/api/auth/login", documented_paths)
        self.assertNotIn("/auth/login", documented_paths)

    def test_ephemeral_secret_warning_avoids_values_and_respects_configured_keys(self):
        from app.main import warn_ephemeral_secret_configuration

        missing_settings = Settings(_env_file=None)
        with self.assertLogs("ridehub.startup", level=logging.WARNING) as captured:
            warn_ephemeral_secret_configuration(missing_settings)
        warning = "\n".join(captured.output)
        self.assertIn("JWT_SECRET_KEY", warning)
        self.assertIn("PAYMENT_GATEWAY_SECRET", warning)
        self.assertNotIn(missing_settings.JWT_SECRET_KEY, warning)
        self.assertNotIn(missing_settings.PAYMENT_GATEWAY_SECRET, warning)

        placeholder_settings = Settings(
            _env_file=None,
            JWT_SECRET_KEY="your_strong_random_jwt_secret_here",
            PAYMENT_GATEWAY_SECRET="your_mock_webhook_secret_here",
        )
        with self.assertLogs("ridehub.startup", level=logging.WARNING):
            warn_ephemeral_secret_configuration(placeholder_settings)

        configured_settings = Settings(
            _env_file=None,
            JWT_SECRET_KEY="fixed-test-jwt-key",
            PAYMENT_GATEWAY_SECRET="fixed-test-payment-key",
        )
        with self.assertNoLogs("ridehub.startup", level=logging.WARNING):
            warn_ephemeral_secret_configuration(configured_settings)

    def test_production_requires_stable_secrets_but_demo_does_not(self):
        from app.main import validate_production_secret_configuration

        demo_settings = Settings(_env_file=None, APP_ENV="development")
        validate_production_secret_configuration(demo_settings)

        production_settings = Settings(_env_file=None, APP_ENV="production")
        with self.assertRaisesRegex(RuntimeError, "JWT_SECRET_KEY"):
            validate_production_secret_configuration(production_settings)

        configured_production_settings = Settings(
            _env_file=None,
            APP_ENV="production",
            JWT_SECRET_KEY="fixed-test-jwt-key",
            PAYMENT_GATEWAY_SECRET="fixed-test-payment-key",
        )
        validate_production_secret_configuration(configured_production_settings)


if __name__ == "__main__":
    unittest.main()
