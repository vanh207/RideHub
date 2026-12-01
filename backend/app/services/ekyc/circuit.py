"""Ngắt mạch trong bộ nhớ cho bộ chuyển đổi eKYC.

Giới hạn đã biết: mỗi tiến trình có một bộ đếm riêng; chạy nhiều worker thì trạng
thái không đồng bộ giữa các tiến trình. Công tắt dừng khẩn cấp vẫn là đổi
``KYC_FACE_PROVIDER=manual``.
"""
import threading
from enum import Enum
from typing import Callable, Optional

from app.services.ekyc.errors import VendorUnavailable


class CircuitState(str, Enum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


class CircuitOpen(VendorUnavailable):
    """Lỗi nội bộ: đang mở mạch, không gọi mạng."""

    message = "Mạch nhà cung cấp đang mở; hồ sơ chuyển sang duyệt thủ công."


class CircuitBreaker:
    """Cổng đóng/mở/nửa mở đơn giản, đồng hồ có thể thay trong test."""

    def __init__(
        self,
        failure_threshold: int,
        cooldown_seconds: float,
        clock: Callable[[], float],
    ) -> None:
        self._threshold = max(1, failure_threshold)
        self._cooldown = max(0.0, cooldown_seconds)
        self._clock = clock
        self._state = CircuitState.CLOSED
        self._failures = 0
        self._opened_at: Optional[float] = None
        self._probe_in_flight = False
        self._lock = threading.Lock()

    def _refresh(self, now: float) -> None:
        if self._state is CircuitState.OPEN and self._opened_at is not None:
            if now - self._opened_at >= self._cooldown:
                self._state = CircuitState.HALF_OPEN
                self._probe_in_flight = False

    def state(self) -> CircuitState:
        with self._lock:
            self._refresh(self._clock())
            return self._state

    def acquire(self) -> None:
        """Chặn trước khi gọi mạng; nửa mở chỉ cho đúng một lượt thăm dò."""
        with self._lock:
            now = self._clock()
            self._refresh(now)
            if self._state is CircuitState.OPEN:
                raise CircuitOpen()
            if self._state is CircuitState.HALF_OPEN:
                if self._probe_in_flight:
                    raise CircuitOpen()
                self._probe_in_flight = True

    def record_success(self) -> None:
        with self._lock:
            self._state = CircuitState.CLOSED
            self._failures = 0
            self._opened_at = None
            self._probe_in_flight = False

    def record_failure(self) -> None:
        with self._lock:
            now = self._clock()
            self._failures += 1
            self._probe_in_flight = False
            if self._failures >= self._threshold or self._state is CircuitState.HALF_OPEN:
                self._state = CircuitState.OPEN
                self._opened_at = now

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            self._refresh(self._clock())
            return {
                "state": self._state.value,
                "consecutive_failures": self._failures,
                "cooldown_seconds": self._cooldown,
            }
