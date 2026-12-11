"""Cloudflare Quick Tunnel manager for temporary HTTPS public access to HTTP File Sharing only."""

from __future__ import annotations

import logging
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse
from collections import deque
from typing import Deque, List, Optional

from core.config_manager import ConfigManager
from core.security import generate_token

logger = logging.getLogger("netshare.tunnel")

_TRYCF_URL_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


class CloudflareQuickTunnel:
    """Manages `cloudflared tunnel` with HTTP/2 + IPv4 reliability and DNS readiness verification."""

    def __init__(self, config_manager: ConfigManager) -> None:
        self.config_manager = config_manager
        self._proc: Optional[subprocess.Popen] = None
        self._thread: Optional[threading.Thread] = None
        self._public_url: Optional[str] = None
        self._access_token: Optional[str] = None
        self._started_at: Optional[float] = None
        self._registered = False
        self._last_error: Optional[str] = None
        self._logs: Deque[str] = deque(maxlen=60)

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    @staticmethod
    def is_cloudflared_installed() -> bool:
        return shutil.which("cloudflared") is not None

    @staticmethod
    def _wait_for_local_origin(port: int, timeout_sec: float = 5.0) -> bool:
        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(0.5)
            try:
                if sock.connect_ex(("127.0.0.1", port)) == 0:
                    return True
            finally:
                sock.close()
            time.sleep(0.2)
        return False

    @staticmethod
    def _wait_for_dns(url: str, timeout_sec: float = 10.0) -> bool:
        host = urllib.parse.urlparse(url).hostname
        if not host:
            return False
        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            try:
                socket.getaddrinfo(host, 443)
                return True
            except socket.gaierror:
                time.sleep(0.5)
        return False

    def start(self, target_port: int = 8080) -> str:
        if self.is_running and self._public_url and self._registered:
            return self._public_url

        if not self.is_cloudflared_installed():
            self._last_error = "cloudflared binary not found in PATH. Install via `pkg install cloudflared`."
            raise FileNotFoundError(self._last_error)

        self.stop()

        port_num = int(target_port)
        if not self._wait_for_local_origin(port_num):
            self._last_error = f"Local HTTP File Server is not listening on 127.0.0.1:{port_num}."
            raise RuntimeError(self._last_error)

        origin = f"http://127.0.0.1:{port_num}"
        self._public_url = None
        self._last_error = None
        self._registered = False
        self._logs.clear()
        self._access_token = generate_token(16)
        self._started_at = time.time()

        # Use --protocol http2 and --edge-ip-version 4 so Android Termux & cellular networks
        # do not stall or fail registration on blocked QUIC UDP 7844 or broken IPv6.
        self._proc = subprocess.Popen(
            [
                "cloudflared",
                "tunnel",
                "--no-autoupdate",
                "--protocol",
                "http2",
                "--edge-ip-version",
                "4",
                "--url",
                origin,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        url_event = threading.Event()
        reg_event = threading.Event()

        def _reader() -> None:
            assert self._proc and self._proc.stdout
            for raw_line in self._proc.stdout:
                line = raw_line.strip()
                if line:
                    self._logs.append(line)
                match = _TRYCF_URL_RE.search(line)
                if match and not self._public_url:
                    self._public_url = match.group(0)
                    url_event.set()
                if "Registered tunnel connection" in line:
                    self._registered = True
                    reg_event.set()
                if "ERR " in line and "failed" in line.lower():
                    self._last_error = line

        self._thread = threading.Thread(target=_reader, daemon=True, name="CloudflaredReader")
        self._thread.start()

        # Wait for both the URL and edge tunnel registration so browser doesn't hit Error 1033 / unresolved host
        url_event.wait(timeout=18)
        if not self._public_url:
            if not self.is_running:
                self._last_error = "cloudflared exited before obtaining a public URL. Check internet connectivity."
            else:
                self._last_error = "Timed out waiting for temporary Cloudflare URL."
            logger.warning(self._last_error)
            return ""

        reg_event.wait(timeout=12)
        if not self.is_running:
            self._last_error = "cloudflared terminated during tunnel registration."
            self._public_url = None
            return ""

        # Allow Cloudflare edge DNS for the generated trycloudflare.com subdomain to propagate
        self._wait_for_dns(self._public_url, timeout_sec=10.0)

        logger.info(
            "Cloudflare Quick Tunnel active (%s): %s -> %s",
            "registered" if self._registered else "pending",
            self._public_url,
            origin,
        )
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
        self._registered = False
        logger.info("Cloudflare Quick Tunnel stopped")

    def get_logs(self) -> List[str]:
        return list(self._logs)

    def status(self) -> dict:
        return {
            "installed": self.is_cloudflared_installed(),
            "running": self.is_running,
            "registered": self._registered,
            "public_url": self._public_url,
            "access_token": self._access_token,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
            "last_error": self._last_error,
            "logs": self.get_logs()[-10:],
        }
