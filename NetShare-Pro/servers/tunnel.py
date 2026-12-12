"""Public HTTPS Tunnel manager for temporary public access to HTTP File Sharing only."""

from __future__ import annotations

import logging
import os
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
_SSH_URL_RE = re.compile(r"https://(?!www\.|admin\.)[a-zA-Z0-9-]+\.(?:lhr\.life|localhost\.run)")


class CloudflareQuickTunnel:
    """Manages `cloudflared` (and optional OpenSSH mobile-data fallback) with clear diagnostics."""

    def __init__(self, config_manager: ConfigManager) -> None:
        self.config_manager = config_manager
        self._proc: Optional[subprocess.Popen] = None
        self._thread: Optional[threading.Thread] = None
        self._public_url: Optional[str] = None
        self._access_token: Optional[str] = None
        self._started_at: Optional[float] = None
        self._registered = False
        self._provider: str = "cloudflared"
        self._last_error: Optional[str] = None
        self._logs: Deque[str] = deque(maxlen=80)

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    @staticmethod
    def is_cloudflared_installed() -> bool:
        return shutil.which("cloudflared") is not None

    @staticmethod
    def is_ssh_installed() -> bool:
        return shutil.which("ssh") is not None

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

    def _terminate_proc(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None

    @staticmethod
    def _diagnose_error(raw_logs: List[str], fallback: str) -> str:
        joined = "\n".join(raw_logs).lower()
        if "8.8.8.8:53" in joined and ("i/o timeout" in joined or "connection refused" in joined):
            return (
                "Cloudflare Tunnel DNS timed out (8.8.8.8:53 blocked on mobile data). "
                "Turn on Wi-Fi Hotspot for direct local sharing, connect to Wi-Fi, "
                "or click 'SSH Fallback Tunnel' (uses Android system DNS)."
            )
        if "[::1]:53" in joined and "connection refused" in joined:
            return (
                "Cloudflare Tunnel DNS failed on Termux ([::1]:53 refused). "
                "Use Wi-Fi Hotspot for direct LAN sharing or try 'SSH Fallback Tunnel'."
            )
        return fallback

    def start(self, target_port: int = 8080, provider: str = "cloudflared") -> str:
        chosen = "ssh" if provider == "ssh" else "cloudflared"
        if self.is_running and self._public_url and self._registered and self._provider == chosen:
            return self._public_url

        if chosen == "cloudflared" and not self.is_cloudflared_installed():
            self._last_error = "cloudflared binary not found in PATH. Install via `pkg install cloudflared`."
            raise FileNotFoundError(self._last_error)

        if chosen == "ssh" and not self.is_ssh_installed():
            self._last_error = "OpenSSH client not found in PATH. Install via `pkg install openssh`."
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
        self._provider = chosen
        self._logs.clear()
        self._access_token = generate_token(16)
        self._started_at = time.time()

        env = os.environ.copy()
        if chosen == "cloudflared":
            # Prefer Android libc DNS if CGO is enabled and allow auto IPv4/IPv6 edge routing
            # over HTTP/2 so cellular IPv6-only networks (464XLAT) are not locked out.
            env.setdefault("GODEBUG", "netdns=cgo")
            cmd = [
                "cloudflared",
                "tunnel",
                "--no-autoupdate",
                "--protocol",
                "http2",
                "--edge-ip-version",
                "auto",
                "--ha-connections",
                "1",
                "--url",
                origin,
            ]
            url_pattern = _TRYCF_URL_RE
        else:
            cmd = [
                "ssh",
                "-T",
                "-o",
                "StrictHostKeyChecking=accept-new",
                "-o",
                "ExitOnForwardFailure=yes",
                "-o",
                "ConnectTimeout=15",
                "-o",
                "ServerAliveInterval=30",
                "-o",
                "BatchMode=yes",
                "-R",
                f"80:127.0.0.1:{port_num}",
                "nokey@localhost.run",
            ]
            url_pattern = _SSH_URL_RE

        self._proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            env=env,
        )

        url_event = threading.Event()
        reg_event = threading.Event()
        exit_event = threading.Event()

        def _reader() -> None:
            assert self._proc and self._proc.stdout
            for raw_line in self._proc.stdout:
                line = raw_line.strip()
                if line:
                    self._logs.append(line)
                match = url_pattern.search(line)
                if match and not self._public_url:
                    self._public_url = match.group(0)
                    if chosen == "ssh":
                        self._registered = True
                        reg_event.set()
                    url_event.set()
                if chosen == "cloudflared" and "Registered tunnel connection" in line:
                    self._registered = True
                    reg_event.set()
                if "ERR " in line and ("failed" in line.lower() or "timeout" in line.lower()):
                    if "ping_group_range" not in line:
                        self._last_error = line
            exit_event.set()
            url_event.set()
            reg_event.set()

        self._thread = threading.Thread(target=_reader, daemon=True, name="TunnelReader")
        self._thread.start()

        # Wait up to 28s because cloudflared spends ~10s before timing out cfd-features DNS on mobile data.
        url_event.wait(timeout=28)
        if not self._public_url:
            raw_logs = list(self._logs)
            if not self.is_running:
                fallback = f"{chosen} exited before obtaining a public URL. Check internet connectivity."
            else:
                fallback = f"Timed out waiting for {chosen} public HTTPS URL."
            self._terminate_proc()
            self._started_at = None
            self._registered = False
            self._last_error = self._diagnose_error(raw_logs, self._last_error or fallback)
            logger.warning(self._last_error)
            return ""

        if chosen == "cloudflared":
            reg_event.wait(timeout=15)
            if not self.is_running:
                raw_logs = list(self._logs)
                self._terminate_proc()
                self._public_url = None
                self._started_at = None
                self._registered = False
                self._last_error = self._diagnose_error(
                    raw_logs, "cloudflared terminated during tunnel registration."
                )
                return ""

        # Allow DNS for the generated public subdomain to propagate
        self._wait_for_dns(self._public_url, timeout_sec=10.0)

        logger.info(
            "Public HTTPS Tunnel [%s] active (%s): %s -> %s",
            chosen,
            "registered" if self._registered else "pending",
            self._public_url,
            origin,
        )
        return self._public_url

    def stop(self) -> None:
        self._terminate_proc()
        self._public_url = None
        self._access_token = None
        self._started_at = None
        self._registered = False
        logger.info("Public HTTPS Tunnel stopped")

    def get_logs(self) -> List[str]:
        return list(self._logs)

    def status(self) -> dict:
        return {
            "installed": self.is_cloudflared_installed(),
            "ssh_installed": self.is_ssh_installed(),
            "provider": self._provider,
            "running": self.is_running,
            "registered": self._registered,
            "public_url": self._public_url,
            "access_token": self._access_token,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
            "last_error": self._last_error,
            "logs": self.get_logs()[-20:],
        }
