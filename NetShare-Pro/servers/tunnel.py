"""Cloudflare Quick Tunnel manager for temporary HTTPS public access to HTTP File Sharing only."""

from __future__ import annotations

import logging
import re
import shutil
import subprocess
import threading
import time
from typing import Optional

from core.config_manager import ConfigManager
from core.security import generate_token

logger = logging.getLogger("netshare.tunnel")

_TRYCF_URL_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


class CloudflareQuickTunnel:
    """Manages `cloudflared tunnel --url http://127.0.0.1:<port>` safely."""

    def __init__(self, config_manager: ConfigManager) -> None:
        self.config_manager = config_manager
        self._proc: Optional[subprocess.Popen] = None
        self._thread: Optional[threading.Thread] = None
        self._public_url: Optional[str] = None
        self._access_token: Optional[str] = None
        self._started_at: Optional[float] = None
        self._last_error: Optional[str] = None

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    @staticmethod
    def is_cloudflared_installed() -> bool:
        return shutil.which("cloudflared") is not None

    def start(self, target_port: int = 8080) -> str:
        if self.is_running and self._public_url:
            return self._public_url

        if not self.is_cloudflared_installed():
            self._last_error = "cloudflared binary not found in PATH. Install via `pkg install cloudflared`."
            raise FileNotFoundError(self._last_error)

        # Security requirement: Tunnel only connects to localhost HTTP file server
        origin = f"http://127.0.0.1:{int(target_port)}"
        self._public_url = None
        self._last_error = None
        self._access_token = generate_token(16)
        self._started_at = time.time()

        self._proc = subprocess.Popen(
            ["cloudflared", "tunnel", "--no-autoupdate", "--url", origin],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        found_event = threading.Event()

        def _reader():
            assert self._proc and self._proc.stdout
            for line in self._proc.stdout:
                match = _TRYCF_URL_RE.search(line)
                if match:
                    self._public_url = match.group(0)
                    found_event.set()

        self._thread = threading.Thread(target=_reader, daemon=True, name="CloudflaredReader")
        self._thread.start()
        found_event.wait(timeout=15)

        if not self._public_url:
            self._last_error = "Timed out waiting for temporary Cloudflare URL."
            logger.warning(self._last_error)
            return ""

        logger.info("Cloudflare Quick Tunnel active: %s -> %s", self._public_url, origin)
        return self._public_url

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None
        self._public_url = None
        self._access_token = None
        self._started_at = None
        logger.info("Cloudflare Quick Tunnel stopped")

    def status(self) -> dict:
        return {
            "installed": self.is_cloudflared_installed(),
            "running": self.is_running,
            "public_url": self._public_url,
            "access_token": self._access_token,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
            "last_error": self._last_error,
        }
