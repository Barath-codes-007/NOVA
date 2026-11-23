"""Network guards: LAN-only, Host/Origin checks (DNS-rebinding and cross-site protection)."""
import ipaddress
import socket
from urllib.parse import urlparse


def _ip(host: str):
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return None
    return ip.ipv4_mapped or ip if getattr(ip, "ipv4_mapped", None) else ip


def is_loopback(host: str) -> bool:
    ip = _ip(host)
    return host == "localhost" or bool(ip and ip.is_loopback)


def is_lan(host: str) -> bool:
    ip = _ip(host)
    return bool(ip and (ip.is_loopback or ip.is_private or ip.is_link_local))


def host_header_ok(header: str, extra=()) -> bool:
    h = header.strip().lower()
    if h.startswith("["):
        h = h[1:h.find("]")]
    else:
        h = h.rsplit(":", 1)[0] if h.count(":") == 1 else h
    if not h:
        return False
    if h == "localhost" or _ip(h) is not None or h.endswith(".local") or h in extra:
        return True
    try:
        return h == socket.gethostname().lower()
    except OSError:
        return False


def origin_ok(origin: str | None, host_header: str) -> bool:
    """Browsers always send Origin on cross-site requests; it must match the Host we were addressed as."""
    if not origin:
        return True
    return urlparse(origin).netloc.lower() == host_header.lower()
