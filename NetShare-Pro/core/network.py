"""Non-root Termux-safe local network discovery utilities."""

from __future__ import annotations

import ipaddress
import os
import platform
import shutil
import socket
import subprocess
from typing import Any, Dict, List


def get_primary_local_ip() -> str:
    """Detect active LAN IPv4 address without requiring root."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def is_private_or_loopback(host: str) -> bool:
    """Return True if host resolves or parses to loopback, private, or link-local IP."""
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
    except ValueError:
        try:
            resolved = socket.gethostbyname(host)
            ip = ipaddress.ip_address(resolved)
            return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
        except OSError:
            return False


def get_network_interfaces() -> List[Dict[str, Any]]:
    """Enumerate network interfaces using psutil when available, falling back to `ip addr`."""
    interfaces: List[Dict[str, Any]] = []
    try:
        import psutil  # type: ignore

        addrs = psutil.net_if_addrs()
        stats = psutil.net_if_stats()
        for iface, addr_list in addrs.items():
            ipv4 = [a.address for a in addr_list if a.family == socket.AF_INET]
            ipv6 = [a.address for a in addr_list if a.family == socket.AF_INET6]
            is_up = bool(stats.get(iface).isup) if iface in stats else False
            interfaces.append(
                {
                    "name": iface,
                    "is_up": is_up,
                    "ipv4": ipv4,
                    "ipv6": ipv6,
                }
            )
        return interfaces
    except Exception:
        pass

    if shutil.which("ip"):
        try:
            out = subprocess.check_output(["ip", "-o", "addr"], text=True, stderr=subprocess.DEVNULL, timeout=3)
            by_name: Dict[str, Dict[str, Any]] = {}
            for line in out.splitlines():
                parts = line.split()
                if len(parts) >= 4:
                    iface = parts[1]
                    family = parts[2]
                    addr = parts[3].split("/")[0]
                    entry = by_name.setdefault(iface, {"name": iface, "is_up": True, "ipv4": [], "ipv6": []})
                    if family == "inet":
                        entry["ipv4"].append(addr)
                    elif family == "inet6":
                        entry["ipv6"].append(addr)
            return list(by_name.values())
        except Exception:
            pass

    return [{"name": "primary", "is_up": True, "ipv4": [get_primary_local_ip()], "ipv6": []}]


def get_dns_servers() -> List[str]:
    """Read DNS servers from /etc/resolv.conf or Termux getprop."""
    servers: List[str] = []
    resolv = "/etc/resolv.conf"
    if os.path.exists(resolv):
        try:
            with open(resolv, "r", encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if line.startswith("nameserver "):
                        servers.append(line.split()[1])
        except OSError:
            pass

    if not servers and shutil.which("getprop"):
        for prop in ("net.dns1", "net.dns2"):
            try:
                val = subprocess.check_output(["getprop", prop], text=True, timeout=2).strip()
                if val:
                    servers.append(val)
            except Exception:
                pass
    return servers


def get_default_gateway() -> str:
    """Detect default gateway via `ip route` (non-root friendly) or /proc/net/route."""
    if shutil.which("ip"):
        try:
            out = subprocess.check_output(["ip", "route", "show", "default"], text=True, stderr=subprocess.DEVNULL, timeout=2)
            for token in out.splitlines():
                parts = token.split()
                if "via" in parts:
                    idx = parts.index("via")
                    if idx + 1 < len(parts):
                        return parts[idx + 1]
        except Exception:
            pass
    return "Unavailable (non-root restriction)"


def get_environment_info() -> Dict[str, str]:
    return {
        "os": platform.system(),
        "machine": platform.machine(),
        "python": platform.python_version(),
        "is_termux": "Yes" if "com.termux" in os.environ.get("PREFIX", "") else "No",
        "is_non_root": "Yes" if os.geteuid() != 0 else "No (root)",
    }
