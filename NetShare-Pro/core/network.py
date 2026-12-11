"""Non-root Termux-safe local network, Wi-Fi, and Mobile Hotspot discovery utilities."""

from __future__ import annotations

import ipaddress
import os
import platform
import shutil
import socket
import subprocess
from typing import Any, Dict, List

_CELLULAR_PREFIXES = ("rmnet", "ccmni", "pdp", "wwan", "ppp")
_HOTSPOT_PREFIXES = ("ap", "swlan", "softap", "wlan1", "rndis", "usb", "ncm")
_WIFI_PREFIXES = ("wlan", "eth", "en", "wl")


def _classify_interface(name: str) -> str:
    low = name.lower()
    if low == "lo" or low.startswith("lo:"):
        return "loopback"
    if low.startswith(("tun", "tap", "wg")):
        return "vpn"
    if low.startswith(_CELLULAR_PREFIXES):
        return "cellular"
    if low.startswith(_HOTSPOT_PREFIXES):
        return "hotspot"
    if low.startswith(_WIFI_PREFIXES):
        return "wifi"
    return "other"


def get_network_interfaces() -> List[Dict[str, Any]]:
    """Enumerate network interfaces using `ip -o addr` (non-root Termux safe) or fallback."""
    interfaces: List[Dict[str, Any]] = []
    if shutil.which("ip"):
        try:
            out = subprocess.check_output(
                ["ip", "-o", "addr"],
                text=True,
                stderr=subprocess.DEVNULL,
                timeout=3,
            )
            by_name: Dict[str, Dict[str, Any]] = {}
            for line in out.splitlines():
                parts = line.split()
                if len(parts) >= 4:
                    iface = parts[1].rstrip(":")
                    family = parts[2]
                    addr = parts[3].split("/")[0]
                    entry = by_name.setdefault(
                        iface,
                        {
                            "name": iface,
                            "kind": _classify_interface(iface),
                            "is_up": True,
                            "ipv4": [],
                            "ipv6": [],
                        },
                    )
                    if family == "inet" and addr not in entry["ipv4"]:
                        entry["ipv4"].append(addr)
                    elif family == "inet6" and addr not in entry["ipv6"]:
                        entry["ipv6"].append(addr)
            if by_name:
                return list(by_name.values())
        except Exception:
            pass

    # Fallback via UDP probe
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    ip = "127.0.0.1"
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
    except OSError:
        pass
    finally:
        sock.close()
    return [{"name": "primary", "kind": "wifi", "is_up": True, "ipv4": [ip], "ipv6": []}]


def get_lan_addresses() -> List[Dict[str, str]]:
    """Return all reachable LAN / Wi-Fi / Mobile Hotspot / USB tether IPv4 addresses."""
    results: List[Dict[str, str]] = []
    for iface in get_network_interfaces():
        kind = iface.get("kind", _classify_interface(iface["name"]))
        if kind in {"loopback", "cellular", "vpn"}:
            continue
        for ip in iface.get("ipv4", []):
            try:
                ip_obj = ipaddress.ip_address(ip)
                if ip_obj.is_loopback or ip_obj.is_link_local:
                    continue
                if ip_obj.is_private:
                    label = (
                        "Wi-Fi Hotspot / Tether"
                        if kind == "hotspot"
                        else "Wi-Fi / LAN"
                        if kind == "wifi"
                        else "LAN Interface"
                    )
                    results.append({"interface": iface["name"], "kind": kind, "label": label, "ip": ip})
            except ValueError:
                continue

    # Prioritize hotspot/wifi 192.168.x.x addresses first
    priority = {"hotspot": 0, "wifi": 1, "other": 2}
    results.sort(key=lambda item: (priority.get(item["kind"], 9), not item["ip"].startswith("192.168."), item["ip"]))
    return results


def get_primary_local_ip() -> str:
    """Detect best LAN/Wi-Fi/Hotspot IPv4 address even when offline (no internet required)."""
    lan_addrs = get_lan_addresses()
    if lan_addrs:
        return lan_addrs[0]["ip"]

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
    """Detect default gateway via `ip route` (non-root friendly)."""
    if shutil.which("ip"):
        try:
            out = subprocess.check_output(
                ["ip", "route", "show", "default"],
                text=True,
                stderr=subprocess.DEVNULL,
                timeout=2,
            )
            for token in out.splitlines():
                parts = token.split()
                if "via" in parts:
                    idx = parts.index("via")
                    if idx + 1 < len(parts):
                        return parts[idx + 1]
        except Exception:
            pass
    return "Unavailable (Hotspot host / non-root)"


def get_environment_info() -> Dict[str, str]:
    return {
        "os": platform.system(),
        "machine": platform.machine(),
        "python": platform.python_version(),
        "is_termux": "Yes" if "com.termux" in os.environ.get("PREFIX", "") else "No",
        "is_non_root": "Yes" if os.geteuid() != 0 else "No (root)",
    }
