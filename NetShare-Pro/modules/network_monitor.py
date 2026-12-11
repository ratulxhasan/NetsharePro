"""LAN & Mobile Hotspot network monitor for non-root Android Termux."""

from __future__ import annotations

import shutil
import subprocess
from typing import Any, Dict, List

from core.network import (
    get_default_gateway,
    get_dns_servers,
    get_environment_info,
    get_lan_addresses,
    get_network_interfaces,
    get_primary_local_ip,
)
from database.database import Database


class NetworkMonitor:
    """Provides local Wi-Fi/Hotspot IP, gateway, DNS, interface stats, and authorized client monitoring."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def get_snapshot(self) -> Dict[str, Any]:
        return {
            "local_ip": get_primary_local_ip(),
            "lan_addresses": get_lan_addresses(),
            "gateway": get_default_gateway(),
            "dns_servers": get_dns_servers(),
            "interfaces": get_network_interfaces(),
            "environment": get_environment_info(),
            "authorized_clients": self.get_authorized_clients(),
        }

    def get_authorized_clients(self) -> List[Dict[str, Any]]:
        """Return unique client IPs from recent authorized transfer/access activity."""
        logs = self.db.list_access_logs(limit=50)
        seen: Dict[str, Dict[str, Any]] = {}
        for item in logs:
            ip = item.get("client_ip") or "unknown"
            if ip not in seen:
                seen[ip] = {
                    "client_ip": ip,
                    "username": item.get("username") or "-",
                    "last_event": item.get("event"),
                    "last_seen": item.get("created_at"),
                }
        return list(seen.values())

    def get_arp_neighbors(self) -> List[Dict[str, str]]:
        """Read kernel neighbor table when accessible in non-root Termux (`ip neigh`)."""
        if not shutil.which("ip"):
            return []
        try:
            out = subprocess.check_output(["ip", "neigh"], text=True, stderr=subprocess.DEVNULL, timeout=2)
            rows: List[Dict[str, str]] = []
            for line in out.splitlines():
                parts = line.split()
                if parts:
                    rows.append({"ip": parts[0], "raw": line})
            return rows
        except Exception:
            return []
