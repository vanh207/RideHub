"""Sinh và kiểm tra chuỗi động tác quét mặt do máy chủ cấp."""
from __future__ import annotations

import hashlib
import secrets
from collections.abc import Sequence
from typing import Optional

CENTER = "CENTER"
TURN_LEFT = "TURN_LEFT"
TURN_RIGHT = "TURN_RIGHT"
LOOK_UP = "LOOK_UP"
BLINK = "BLINK"

GUIDED_STEP_POOL = (TURN_LEFT, TURN_RIGHT, LOOK_UP, BLINK)
GUIDED_STEPS = frozenset({CENTER, *GUIDED_STEP_POOL})


def normalize_steps(steps: object) -> list[str]:
    if not isinstance(steps, (list, tuple)):
        return []
    return [str(step).strip().upper() for step in steps if str(step).strip()]


def generate_steps(max_frames: int, rng: Optional[secrets.SystemRandom] = None) -> list[str]:
    """Luôn bắt đầu bằng CENTER, sau đó 2-3 động tác ngẫu nhiên không lặp."""
    chooser = rng or secrets.SystemRandom()
    max_actions = max(1, min(int(max_frames) - 1, len(GUIDED_STEP_POOL)))
    min_actions = min(2, max_actions)
    count = chooser.randint(min_actions, max_actions)
    actions = chooser.sample(GUIDED_STEP_POOL, count)
    return [CENTER, *actions]


def validate_expected_steps(steps: object, max_frames: int) -> list[str]:
    normalized = normalize_steps(steps)
    if not normalized or len(normalized) > max_frames:
        return []
    if normalized[0] != CENTER or len(set(normalized)) != len(normalized):
        return []
    if any(step not in GUIDED_STEPS for step in normalized):
        return []
    return normalized


def steps_match(expected: Sequence[str], provided: Sequence[str]) -> bool:
    if len(expected) != len(provided):
        return False
    left = "|".join(str(step) for step in expected)
    right = "|".join(str(step) for step in provided)
    return secrets.compare_digest(left, right)


def content_sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def hamming_distance(left: Optional[str], right: Optional[str]) -> Optional[int]:
    if not left or not right:
        return None
    try:
        value = int(left, 16) ^ int(right, 16)
    except ValueError:
        return None
    return value.bit_count()
