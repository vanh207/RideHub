from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.routers import kyc


def test_kyc_rate_limit_respects_config_and_resets_new_day(monkeypatch) -> None:
    user = SimpleNamespace(id=42)
    kyc.kyc_rate_limiter.reset()
    monkeypatch.setattr(settings, "KYC_DAILY_ATTEMPT_LIMIT", 2)
    monkeypatch.setattr(kyc, "_utc_day", lambda: "2026-11-30", raising=False)

    try:
        kyc.enforce_kyc_rate_limit(user)
        kyc.enforce_kyc_rate_limit(user)
        with pytest.raises(HTTPException) as exc:
            kyc.enforce_kyc_rate_limit(user)
        assert exc.value.status_code == 429

        monkeypatch.setattr(kyc, "_utc_day", lambda: "2026-12-01")
        kyc.enforce_kyc_rate_limit(user)
    finally:
        kyc.kyc_rate_limiter.reset()
