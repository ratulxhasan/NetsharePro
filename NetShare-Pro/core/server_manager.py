"""Unified lifecycle manager for all NetShare Pro servers and public tunnel."""

from __future__ import annotations

from typing import Any, Dict

from core.config_manager import ConfigManager
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.transfer_history import TransferHistory
from servers.ftp_server import FTPServerService
from servers.http_server import HTTPFileServer
from servers.sftp_server import SFTPServerService
from servers.tunnel import CloudflareQuickTunnel
from servers.webdav_server import WebDAVServerService


class ServerManager:
    """Coordinates HTTP, FTP, SFTP, WebDAV, and Cloudflare Quick Tunnel services."""

    def __init__(
        self,
        config_manager: ConfigManager,
        db: Database,
        file_manager: FileManager,
        bandwidth: BandwidthMonitor,
        history: TransferHistory,
    ) -> None:
        self.config_manager = config_manager
        self.http = HTTPFileServer(config_manager, db, file_manager, bandwidth, history)
        self.ftp = FTPServerService(config_manager, db, bandwidth, history)
        self.sftp = SFTPServerService(config_manager, db, bandwidth, history)
        self.webdav = WebDAVServerService(config_manager, db)
        self.tunnel = CloudflareQuickTunnel(config_manager)

    def start_server(self, name: str) -> None:
        key = name.lower()
        if key == "http":
            self.http.start(host="0.0.0.0")
        elif key == "ftp":
            self.ftp.start(host="0.0.0.0")
        elif key == "sftp":
            self.sftp.start(host="0.0.0.0")
        elif key == "webdav":
            self.webdav.start(host="0.0.0.0")
        else:
            raise ValueError(f"Unknown server: {name}")

    def stop_server(self, name: str) -> None:
        key = name.lower()
        if key == "http":
            self.tunnel.stop()
            self.http.stop()
        elif key == "ftp":
            self.ftp.stop()
        elif key == "sftp":
            self.sftp.stop()
        elif key == "webdav":
            self.webdav.stop()
        else:
            raise ValueError(f"Unknown server: {name}")

    def restart_server(self, name: str) -> None:
        self.stop_server(name)
        self.start_server(name)

    def start_all(self) -> None:
        for name in ("http", "ftp", "sftp", "webdav"):
            self.start_server(name)

    def stop_all(self) -> None:
        self.tunnel.stop()
        for name in ("http", "ftp", "sftp", "webdav"):
            self.stop_server(name)

    def start_public_tunnel(self, localhost_only: bool = True, provider: str = "cloudflared") -> str:
        http_port = int(self.config_manager.get("servers", {}).get("http", {}).get("port", 8080))
        desired_host = "127.0.0.1" if localhost_only else "0.0.0.0"
        if self.http.is_running and self.http.status().get("host") != desired_host:
            self.http.stop()
        if not self.http.is_running:
            self.http.start(host=desired_host, port=http_port)
        return self.tunnel.start(target_port=http_port, provider=provider)

    def stop_public_tunnel(self) -> None:
        self.tunnel.stop()

    def get_all_statuses(self) -> Dict[str, Any]:
        return {
            "http": self.http.status(),
            "ftp": self.ftp.status(),
            "sftp": self.sftp.status(),
            "webdav": self.webdav.status(),
            "tunnel": self.tunnel.status(),
        }
