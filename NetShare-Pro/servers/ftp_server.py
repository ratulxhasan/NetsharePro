"""FTP Server implementation using pyftpdlib with scrypt-authenticated users."""

from __future__ import annotations

import logging
import threading
import time
from typing import Optional

from core.config_manager import ConfigManager
from core.security import verify_password
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.transfer_history import TransferHistory

logger = logging.getLogger("netshare.ftp")


class FTPServerService:
    """Confined FTP server for local LAN usage (never exposed to public tunnel)."""

    def __init__(
        self,
        config_manager: ConfigManager,
        db: Database,
        bandwidth: BandwidthMonitor,
        history: TransferHistory,
    ) -> None:
        self.config_manager = config_manager
        self.db = db
        self.bandwidth = bandwidth
        self.history = history
        self._server = None
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._started_at: Optional[float] = None
        self._host = "0.0.0.0"
        self._port = 2121

    @property
    def is_running(self) -> bool:
        return self._running

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return

        from pyftpdlib.authorizers import AuthenticationFailed, DummyAuthorizer  # type: ignore
        from pyftpdlib.handlers import FTPHandler  # type: ignore
        from pyftpdlib.servers import ThreadedFTPServer  # type: ignore

        cfg = self.config_manager.get("servers", {}).get("ftp", {})
        self._host = host or cfg.get("host", "0.0.0.0")
        self._port = int(port or cfg.get("port", 2121))
        shared_dir = str(self.config_manager.get_shared_dir())
        db_ref = self.db
        bw_ref = self.bandwidth
        hist_ref = self.history

        class SQLiteAuthorizer(DummyAuthorizer):
            def validate_authentication(self, username, password, handler):
                user = db_ref.get_user(username)
                if not user or not verify_password(password, user["password_hash"]):
                    db_ref.log_access("ftp_auth_failed", handler.remote_ip, username, "Invalid password")
                    raise AuthenticationFailed("Invalid credentials")
                perm = "elr" if user.get("role") == "viewer" else "elradfmwMT"
                if self.has_user(username):
                    self.remove_user(username)
                self.add_user(username, "*", shared_dir, perm=perm)

        class NetShareFTPHandler(FTPHandler):
            def on_file_sent(self, file):
                import os

                size = os.path.getsize(file) if os.path.exists(file) else 0
                bw_ref.record_download(size)
                hist_ref.log("FTP", "download", os.path.basename(file), size, self.remote_ip)

            def on_file_received(self, file):
                import os

                size = os.path.getsize(file) if os.path.exists(file) else 0
                bw_ref.record_upload(size)
                hist_ref.log("FTP", "upload", os.path.basename(file), size, self.remote_ip)

        authorizer = SQLiteAuthorizer()
        handler = NetShareFTPHandler
        handler.authorizer = authorizer
        passive_range = cfg.get("passive_ports", [60000, 60100])
        handler.passive_ports = range(int(passive_range[0]), int(passive_range[1]) + 1)

        self._server = ThreadedFTPServer((self._host, self._port), handler)
        self._running = True
        self._started_at = time.time()
        self._thread = threading.Thread(target=self._serve, daemon=True, name="NetShareFTP")
        self._thread.start()
        logger.info("FTP Server started on %s:%s (LAN only)", self._host, self._port)

    def _serve(self) -> None:
        try:
            if self._server:
                self._server.serve_forever(timeout=1.0)
        finally:
            self._running = False

    def stop(self) -> None:
        if not self._running:
            return
        if self._server:
            self._server.close_all()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3)
        self._running = False
        self._started_at = None
        logger.info("FTP Server stopped")

    def status(self) -> dict:
        return {
            "name": "ftp",
            "running": self._running,
            "host": self._host,
            "port": self._port,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
        }
