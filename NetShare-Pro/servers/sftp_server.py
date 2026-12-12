"""SSH/SFTP Server powered by Paramiko for encrypted file transfer."""

from __future__ import annotations

import logging
import os
import socket
import threading
import time
from pathlib import Path
from typing import Optional

from core.config_manager import ConfigManager
from core.security import resolve_safe_path, verify_password
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.transfer_history import TransferHistory

logger = logging.getLogger("netshare.sftp")


class SFTPServerService:
    """Non-root Paramiko SFTP server confined to the shared directory."""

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
        self._sock: Optional[socket.socket] = None
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._started_at: Optional[float] = None
        self._host = "0.0.0.0"
        self._port = 2222

    @property
    def is_running(self) -> bool:
        return self._running

    def _ensure_host_key(self, key_path: Path):
        import paramiko  # type: ignore

        key_path.parent.mkdir(parents=True, exist_ok=True)
        if key_path.exists():
            return paramiko.RSAKey.from_private_key_file(str(key_path))
        key = paramiko.RSAKey.generate(2048)
        key.write_private_key_file(str(key_path))
        os.chmod(key_path, 0o600)
        return key

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        import paramiko  # type: ignore

        cfg = self.config_manager.get("servers", {}).get("sftp", {})
        self._host = host or cfg.get("host", "0.0.0.0")
        self._port = int(port or cfg.get("port", 2222))
        host_key = self._ensure_host_key(Path(cfg.get("host_key_path", "data/ssh_host_rsa_key")))

        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.settimeout(1.0)
        self._sock.bind((self._host, self._port))
        self._sock.listen(16)

        self._running = True
        self._started_at = time.time()
        self._thread = threading.Thread(target=self._accept_loop, args=(host_key,), daemon=True, name="NetShareSFTP")
        self._thread.start()
        logger.info("SFTP Server started on %s:%s", self._host, self._port)

    def _accept_loop(self, host_key) -> None:
        import paramiko  # type: ignore

        db_ref = self.db
        root_dir = self.config_manager.get_shared_dir()

        class NetShareSSHInterface(paramiko.ServerInterface):
            def __init__(self, client_ip: str):
                self.client_ip = client_ip
                self.event = threading.Event()
                self.role = "viewer"

            def check_channel_request(self, kind, chanid):
                return paramiko.OPEN_SUCCEEDED if kind == "session" else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

            def check_auth_password(self, username, password):
                user = db_ref.get_user(username)
                if user and verify_password(password, user["password_hash"]):
                    self.role = user.get("role", "viewer")
                    db_ref.log_access("sftp_login", self.client_ip, username, f"Authenticated ({self.role})")
                    return paramiko.AUTH_SUCCESSFUL
                db_ref.log_access("sftp_auth_failed", self.client_ip, username, "Invalid password")
                return paramiko.AUTH_FAILED

        class ConfinedSFTPHandle(paramiko.SFTPHandle):
            def stat(self):
                try:
                    return paramiko.SFTPAttributes.from_stat(os.fstat(self.readfile.fileno()))
                except OSError as exc:
                    return paramiko.SFTPServer.convert_errno(exc.errno)

        def make_sftp_cls(ssh_iface: NetShareSSHInterface):
            class ConfinedSFTPServer(paramiko.SFTPServerInterface):
                def _real(self, path: str) -> Path:
                    return resolve_safe_path(root_dir, path)

                def list_folder(self, path):
                    try:
                        real = self._real(path)
                        out = []
                        for entry in real.iterdir():
                            attr = paramiko.SFTPAttributes.from_stat(entry.stat())
                            attr.filename = entry.name
                            out.append(attr)
                        return out
                    except Exception:
                        return paramiko.SFTP_PERMISSION_DENIED

                def stat(self, path):
                    try:
                        return paramiko.SFTPAttributes.from_stat(self._real(path).stat())
                    except Exception:
                        return paramiko.SFTP_NO_SUCH_FILE

                def open(self, path, flags, attr):
                    try:
                        is_write = bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND))
                        if is_write and ssh_iface.role == "viewer":
                            return paramiko.SFTP_PERMISSION_DENIED
                        real = self._real(path)
                        mode = "rb"
                        if flags & os.O_WRONLY:
                            mode = "wb"
                        elif flags & os.O_RDWR:
                            mode = "r+b" if real.exists() else "w+b"
                        fh = open(real, mode)
                        handle = ConfinedSFTPHandle(flags)
                        handle.filename = str(real)
                        handle.readfile = fh
                        handle.writefile = fh
                        return handle
                    except Exception:
                        return paramiko.SFTP_PERMISSION_DENIED

                def remove(self, path):
                    if ssh_iface.role == "viewer":
                        return paramiko.SFTP_PERMISSION_DENIED
                    try:
                        self._real(path).unlink()
                        return paramiko.SFTP_OK
                    except Exception:
                        return paramiko.SFTP_PERMISSION_DENIED

                def mkdir(self, path, attr):
                    if ssh_iface.role == "viewer":
                        return paramiko.SFTP_PERMISSION_DENIED
                    try:
                        self._real(path).mkdir(parents=True, exist_ok=True)
                        return paramiko.SFTP_OK
                    except Exception:
                        return paramiko.SFTP_PERMISSION_DENIED

            return ConfinedSFTPServer

        while self._running and self._sock:
            try:
                client, addr = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break

            ssh_iface = NetShareSSHInterface(addr[0])
            transport = paramiko.Transport(client)
            transport.add_server_key(host_key)
            transport.set_subsystem_handler("sftp", paramiko.SFTPServer, make_sftp_cls(ssh_iface))
            try:
                transport.start_server(server=ssh_iface)
            except Exception:
                transport.close()

    def stop(self) -> None:
        if not self._running:
            return
        self._running = False
        if self._sock:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3)
        self._started_at = None
        logger.info("SFTP Server stopped")

    def status(self) -> dict:
        return {
            "name": "sftp",
            "running": self._running,
            "host": self._host,
            "port": self._port,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
        }
