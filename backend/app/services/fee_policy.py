"""Tính và kiểm tra phí vận hành theo SystemPolicy."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from app.core.config import settings
from app.services.policy import PolicyResolver, policy_decimal

MONEY_QUANT = Decimal("0.01")


class FeePolicyValidationError(ValueError):
    """Phí client gửi lên không khớp với chính sách backend đang áp dụng."""


@dataclass(frozen=True)
class HandoverFeeResult:
    overtime_hours: Decimal
    excess_km: int
    fee_overtime: Decimal
    fee_excess_km: Decimal
    fee_cleaning: Decimal


def _money(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)


def _fee_rate(policy: PolicyResolver | None, key: str, fallback) -> Decimal:
    return _money(policy_decimal(policy, key, fallback))


def calculate_late_return_fee(hours, rate) -> Decimal:
    return _money(max(Decimal("0"), _money(hours)) * _money(rate))


def calculate_over_mileage_km(odo_checkout, odo_checkin, free_km_limit) -> int:
    if odo_checkout is None or odo_checkin is None:
        return 0
    raw_diff = int(odo_checkin) - int(odo_checkout)
    return max(0, raw_diff - max(0, int(free_km_limit or 0)))


def calculate_over_mileage_fee(
    odo_checkout, odo_checkin, free_km_limit, rate
) -> Optional[Decimal]:
    if odo_checkout is None or odo_checkin is None:
        return None
    excess_km = calculate_over_mileage_km(odo_checkout, odo_checkin, free_km_limit)
    return _money(excess_km * _money(rate))


def calculate_cleaning_fee(applied: bool, rate) -> Decimal:
    return _money(rate) if applied else Decimal("0.00")


def _validate_provided_fee(label: str, provided, expected: Decimal) -> None:
    provided_money = _money(provided)
    if provided_money > 0 and provided_money != expected:
        raise FeePolicyValidationError(
            f"{label} không khớp chính sách: hệ thống tính {expected}, nhận {provided_money}."
        )


def resolve_handover_fees(
    policy: PolicyResolver | None,
    *,
    odo_checkout,
    odo_checkin,
    free_km_limit,
    overtime_hours,
    cleaning_fee_applied: Optional[bool],
    provided_fee_overtime,
    provided_fee_excess_km,
    provided_fee_cleaning,
) -> HandoverFeeResult:
    """Tính phí từ ODO/giờ trả trễ và đối chiếu giá trị client gửi lên."""
    late_rate = _fee_rate(
        policy,
        "late_return_fee_per_hour_vnd",
        settings.LATE_RETURN_FEE_PER_HOUR_VND,
    )
    mileage_rate = _fee_rate(
        policy,
        "over_mileage_fee_per_km_vnd",
        settings.OVER_MILEAGE_FEE_PER_KM_VND,
    )
    cleaning_rate = _fee_rate(
        policy,
        "cleaning_fee_vnd",
        settings.CLEANING_FEE_VND,
    )

    overtime_hours = _money(overtime_hours)
    fee_overtime = calculate_late_return_fee(overtime_hours, late_rate)
    excess_km = calculate_over_mileage_km(odo_checkout, odo_checkin, free_km_limit)
    fee_excess_km = calculate_over_mileage_fee(
        odo_checkout, odo_checkin, free_km_limit, mileage_rate
    )
    if fee_excess_km is None:
        fee_excess_km = _money(provided_fee_excess_km)

    applied_cleaning = (
        bool(cleaning_fee_applied)
        if cleaning_fee_applied is not None
        else _money(provided_fee_cleaning) > 0
    )
    fee_cleaning = calculate_cleaning_fee(applied_cleaning, cleaning_rate)

    _validate_provided_fee("Phí trả xe trễ", provided_fee_overtime, fee_overtime)
    _validate_provided_fee("Phí vượt quãng đường", provided_fee_excess_km, fee_excess_km)
    _validate_provided_fee("Phí vệ sinh", provided_fee_cleaning, fee_cleaning)

    return HandoverFeeResult(
        overtime_hours=overtime_hours,
        excess_km=excess_km,
        fee_overtime=fee_overtime,
        fee_excess_km=fee_excess_km,
        fee_cleaning=fee_cleaning,
    )


def get_platform_service_fee_percent(policy: PolicyResolver | None) -> Decimal:
    return _fee_rate(
        policy,
        "platform_service_fee_percent",
        settings.PLATFORM_SERVICE_FEE_PERCENT,
    )


def calculate_platform_service_fee(amount, percent) -> Decimal:
    return _money(_money(amount) * _money(percent) / Decimal("100"))
