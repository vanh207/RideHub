"""Che dữ liệu nhạy cảm trước khi đưa vào log hoặc thông báo.

Không có hàm nào trong module này trả về giá trị gốc của khóa API, ảnh/base64
hay số CCCD. Log eKYC luôn đi qua ``log_vendor_event``.
"""
import json
import re
from collections.abc import Iterable, Mapping
from typing import Any

_SENSITIVE_KEY_PARTS = (
    "api_key",
    "apikey",
    "authorization",
    "secret",
    "password",
    "token",
    "image",
    "base64",
    "document_number",
    "full_name",
    "date_of_birth",
    "address",
)
_CREDENTIAL_PATTERN = re.compile(
    r"(?i)\b(api[_-]?key|authorization|token|secret)\b\s*[:=]\s*[^\s,;]+"
)
_DATA_URI_PATTERN = re.compile(r"(?i)data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+")
_LONG_BASE64_PATTERN = re.compile(r"\b[A-Za-z0-9+/]{120,}={0,2}\b")
_LONG_DIGITS_PATTERN = re.compile(r"\b\d{9,}\b")


def redact_text(text: str, secrets: Iterable[str] = ()) -> str:
    """Thay khóa bí mật biết trước và các dạng dữ liệu nhạy cảm thường gặp."""
    result = str(text)
    for secret in secrets:
        if secret and len(secret) >= 4:
            result = result.replace(secret, "<REDACTED>")
    result = _CREDENTIAL_PATTERN.sub(r"\1=<REDACTED>", result)
    result = _DATA_URI_PATTERN.sub("<REDACTED_IMAGE>", result)
    result = _LONG_BASE64_PATTERN.sub("<REDACTED_IMAGE>", result)
    result = _LONG_DIGITS_PATTERN.sub("<REDACTED_NUMBER>", result)
    return result


def redact_fields(
    fields: Mapping[str, Any], secrets: Iterable[str] = ()
) -> dict[str, Any]:
    """Bỏ hẳn field nhạy cảm, che giá trị còn lại; không đệ sâu vào ảnh."""
    safe: dict[str, Any] = {}
    for key, value in fields.items():
        lowered = str(key).lower()
        if any(part in lowered for part in _SENSITIVE_KEY_PARTS):
            continue
        if isinstance(value, (bytes, bytearray, memoryview)):
            safe[key] = "<REDACTED_IMAGE>"
        elif isinstance(value, str):
            safe[key] = redact_text(value, secrets)
        elif isinstance(value, Mapping):
            safe[key] = redact_fields(value, secrets)
        else:
            safe[key] = value
    return safe


def log_vendor_event(
    logger: Any,
    event: str,
    *,
    secrets: Iterable[str] = (),
    **fields: Any,
) -> None:
    """Ghi sự kiện có cấu trúc dạng JSON, đã che dữ liệu cá nhân và bí mật."""
    payload = {"event": event, **redact_fields(fields, secrets)}
    logger.info("%s", json.dumps(payload, ensure_ascii=False, default=str))
