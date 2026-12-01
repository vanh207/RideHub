"""Transport HTTP bằng thư viện chuẩn (không thêm dependency runtime).

Có thể thay bằng transport khác trong test (ví dụ ASGI) qua giao diện
``VendorTransport``. Không có redirect sang máy chủ khác, TLS luôn xác thực chứng
chỉ và phản hồi bị giới hạn kích thước.
"""
import http.client
import ipaddress
import socket
import ssl
from dataclasses import dataclass, field
from typing import Mapping, Optional, Protocol
from urllib.parse import urljoin, urlsplit


class TransportTimeout(Exception):
    """Báo hiệu hết hạn ở tầng transport để bộ chuyển đổi phân loại lại."""


class ResponseTooLarge(Exception):
    """Phản hồi vượt ngưỡng cấu hình; không được parse hay ghi log nội dung."""


@dataclass(frozen=True)
class RawResponse:
    status: int
    body: bytes
    headers: dict[str, str] = field(default_factory=dict)

    def header(self, name: str) -> Optional[str]:
        target = name.lower()
        for key, value in self.headers.items():
            if key.lower() == target:
                return value
        return None


class VendorTransport(Protocol):
    def request(
        self,
        *,
        base_url: str,
        path: str,
        method: str,
        headers: Mapping[str, str],
        body: bytes,
        connect_timeout: float,
        read_timeout: float,
        max_response_bytes: int,
    ) -> RawResponse: ...


def is_loopback_host(host: str) -> bool:
    """Chỉ chấp nhận localhost/127.0.0.1 (và ::1) cho luồng không cần chia sẻ."""
    value = (host or "").strip().lower()
    if value in {"localhost", "127.0.0.1", "::1", "[::1]"}:
        return True
    try:
        return ipaddress.ip_address(value).is_loopback
    except ValueError:
        return False


def same_origin(left: str, right: str) -> bool:
    """So sánh scheme/host/port; dùng để chặn redirect sang máy chủ khác."""
    a, b = urlsplit(left), urlsplit(right)
    a_port = a.port or (443 if a.scheme == "https" else 80)
    b_port = b.port or (443 if b.scheme == "https" else 80)
    return (
        a.scheme.lower() == b.scheme.lower()
        and (a.hostname or "").lower() == (b.hostname or "").lower()
        and a_port == b_port
    )


class StdlibVendorTransport:
    """HTTP/1.1 bằng ``http.client``: timeout connect/read riêng biệt."""

    _MAX_REDIRECTS = 3

    def __init__(self) -> None:
        # TLS luôn bật: không có tham số tắt verify, không nhận CA do người dùng truyền.
        self._ssl_context = ssl.create_default_context()
        self._ssl_context.check_hostname = True
        self._ssl_context.verify_mode = ssl.CERT_REQUIRED

    def _connection(self, url: str, connect_timeout: float) -> http.client.HTTPConnection:
        parts = urlsplit(url)
        if parts.scheme not in {"http", "https"} or not parts.hostname:
            raise ValueError("URL nhà cung cấp không hợp lệ.")
        if "@" in parts.netloc:
            raise ValueError("URL nhà cung cấp không được chứa thông tin xác thực.")
        if parts.scheme == "http" and not is_loopback_host(parts.hostname):
            raise ValueError("Chỉ dùng HTTP cho localhost/127.0.0.1.")
        port = parts.port or (443 if parts.scheme == "https" else 80)
        if parts.scheme == "https":
            return http.client.HTTPSConnection(
                parts.hostname, port, timeout=connect_timeout, context=self._ssl_context
            )
        return http.client.HTTPConnection(parts.hostname, port, timeout=connect_timeout)

    @staticmethod
    def _full_path(base_url: str, path: str) -> str:
        prefix = urlsplit(base_url).path.rstrip("/")
        return f"{prefix}{path}" if path.startswith("/") else f"{prefix}/{path}"

    def _read_once(
        self,
        *,
        base_url: str,
        path: str,
        method: str,
        headers: Mapping[str, str],
        body: bytes,
        connect_timeout: float,
        read_timeout: float,
        max_response_bytes: int,
    ) -> tuple[RawResponse, str]:
        connection = self._connection(base_url, connect_timeout)
        try:
            connection.request(method, path, body=body, headers=dict(headers))
            if connection.sock is not None:
                connection.sock.settimeout(read_timeout)
            response = connection.getresponse()
            payload = response.read(max_response_bytes + 1)
            if len(payload) > max_response_bytes:
                raise ResponseTooLarge()
            raw = RawResponse(
                status=response.status,
                body=payload,
                headers={str(k).lower(): str(v) for k, v in response.getheaders()},
            )
            return raw, base_url
        except (socket.timeout, TimeoutError):
            raise TransportTimeout() from None
        except (OSError, http.client.HTTPException):
            raise ConnectionError("Không kết nối được nhà cung cấp.") from None
        finally:
            connection.close()

    def request(
        self,
        *,
        base_url: str,
        path: str,
        method: str,
        headers: Mapping[str, str],
        body: bytes,
        connect_timeout: float,
        read_timeout: float,
        max_response_bytes: int,
    ) -> RawResponse:
        current_base = base_url.rstrip("/")
        current_path = self._full_path(current_base, path)
        for _ in range(self._MAX_REDIRECTS + 1):
            raw, current_url = self._read_once(
                base_url=current_base,
                path=current_path,
                method=method,
                headers=headers,
                body=body,
                connect_timeout=connect_timeout,
                read_timeout=read_timeout,
                max_response_bytes=max_response_bytes,
            )
            location = raw.header("location")
            if raw.status not in {301, 302, 303, 307, 308} or not location:
                return raw
            target = urljoin(current_url, location)
            # Chặn chuyển hướng sang máy chủ khác, kể cả http -> https khác host.
            if not same_origin(current_url, target):
                raise ConnectionError("Nhà cung cấp chuyển hướng sang máy chủ khác.")
            current_path = urlsplit(target).path or "/"
        raise ConnectionError("Nhà cung cấp chuyển hướng quá nhiều lần.")
