"""Bộ đếm quan sát đơn giản, hiển thị qua provider-status (không lộ bí mật)."""
import threading
from datetime import datetime, timezone
from typing import Callable, Optional

from app.services.ekyc.errors import VendorError


class VendorMetrics:
    """Đếm theo tiến trình; không thay thế hệ thống monitor tập trung."""

    def __init__(self, clock: Callable[[], float]) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._calls = 0
        self._successes = 0
        self._failures = 0
        self._total_duration_ms = 0
        self._last_success_at: Optional[float] = None
        self._last_failure_at: Optional[float] = None
        self._last_error_code: Optional[str] = None

    def record_success(self, duration_ms: int) -> None:
        with self._lock:
            self._calls += 1
            self._successes += 1
            self._total_duration_ms += max(0, duration_ms)
            self._last_success_at = self._clock()

    def record_failure(self, error: VendorError, duration_ms: int) -> None:
        with self._lock:
            self._calls += 1
            self._failures += 1
            self._total_duration_ms += max(0, duration_ms)
            self._last_failure_at = self._clock()
            self._last_error_code = error.code.value

    @staticmethod
    def _iso(value: Optional[float]) -> Optional[str]:
        if value is None:
            return None
        return datetime.fromtimestamp(value, tz=timezone.utc).isoformat()

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            average = (
                round(self._total_duration_ms / self._calls, 1) if self._calls else 0.0
            )
            return {
                "calls": self._calls,
                "successes": self._successes,
                "failures": self._failures,
                "average_duration_ms": average,
                "last_success_at": self._iso(self._last_success_at),
                "last_failure_at": self._iso(self._last_failure_at),
                "last_error_code": self._last_error_code,
            }
