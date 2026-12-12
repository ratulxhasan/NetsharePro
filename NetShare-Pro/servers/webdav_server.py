"""WebDAV Server implementation using WsgiDAV + Cheroot."""

from __future__ import annotations

import logging
import threading
import time
from typing import Optional

from core.config_manager import ConfigManager
from core.security import verify_password
from database.database import Database

logger = logging.getLogger("netshare.webdav")


class WebDAVServerService:
    """Confined WebDAV server compatible with Windows, macOS Finder, and Android clients."""

    def __init__(self, config_manager: ConfigManager, db: Database) -> None:
        self.config_manager = config_manager
        self.db = db
        self._server = None
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._started_at: Optional[float] = None
        self._host = "0.0.0.0"
        self._port = 8085

    @property
    def is_running(self) -> bool:
        return self._running

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        from cheroot import wsgi  # type: ignore
        from wsgidav.dc.base_dc import BaseDomainController  # type: ignore
        from wsgidav.wsgidav_app import WsgiDAVApp  # type: ignore
        from core.compat import patch_cheroot_socket_flush

        patch_cheroot_socket_flush()

        cfg = self.config_manager.get("servers", {}).get("webdav", {})
        self._host = host or cfg.get("host", "0.0.0.0")
        self._port = int(port or cfg.get("port", 8085))
        shared_dir = str(self.config_manager.get_shared_dir())
        db_ref = self.db

        class SQLiteDomainController(BaseDomainController):
            def get_domain_realm(self, path_info, environ):
                return "NetShareProWebDAV"

            def require_authentication(self, realm, environ):
                return bool(cfg.get("require_auth", True))

            def basic_auth_user(self, realm, user_name, password, environ):
                user = db_ref.get_user(user_name)
                return bool(user and verify_password(password, user["password_hash"]))

            def supports_http_digest_auth(self):
                return False

        dav_config = {
            "host": self._host,
            "port": self._port,
            "provider_mapping": {"/": shared_dir},
            "http_authenticator": {
                "domain_controller": SQLiteDomainController,
                "accept_basic": True,
                "accept_digest": False,
                "default_to_digest": False,
            },
            "verbose": 0,
        }
        app = WsgiDAVApp(dav_config)
        self._server = wsgi.Server((self._host, self._port), app)
        self._running = True
        self._started_at = time.time()
        self._thread = threading.Thread(target=self._serve, daemon=True, name="NetShareWebDAV")
        self._thread.start()
        logger.info("WebDAV Server started on %s:%s", self._host, self._port)

    def _serve(self) -> None:
        try:
            if self._server:
                self._server.start()
        finally:
            self._running = False

    def stop(self) -> None:
        if not self._running:
            return
        if self._server:
            self._server.stop()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3)
        self._running = False
        self._started_at = None
        logger.info("WebDAV Server stopped")

    def status(self) -> dict:
        return {
            "name": "webdav",
            "running": self._running,
            "host": self._host,
            "port": self._port,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
        }
