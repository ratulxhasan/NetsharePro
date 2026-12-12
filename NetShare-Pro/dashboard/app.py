"""Flask Web Dashboard for NetShare Pro (authorized local administration)."""

from __future__ import annotations

import tempfile
import threading
from pathlib import Path
from typing import Optional

from config import APP_NAME, APP_TAGLINE, APP_VERSION
from core.config_manager import ConfigManager
from core.logger import get_recent_logs
from core.security import CSRFManager, RateLimiter, generate_token, hash_password, verify_password
from core.server_manager import ServerManager
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.network_analyzer import NetworkAnalyzer
from modules.network_monitor import NetworkMonitor
from modules.qr_generator import generate_qr_data_url
from modules.transfer_history import TransferHistory

DASHBOARD_DIR = Path(__file__).resolve().parent


class DashboardService:
    """Hosts the authenticated Flask + Jinja2 administration dashboard."""

    def __init__(
        self,
        config_manager: ConfigManager,
        db: Database,
        server_manager: ServerManager,
        file_manager: FileManager,
        net_monitor: NetworkMonitor,
        bandwidth: BandwidthMonitor,
        history: TransferHistory,
    ) -> None:
        self.config_manager = config_manager
        self.db = db
        self.server_manager = server_manager
        self.file_manager = file_manager
        self.net_monitor = net_monitor
        self.bandwidth = bandwidth
        self.history = history
        self.csrf = CSRFManager()
        self.rate_limiter = RateLimiter(
            max_attempts=int(config_manager.get("login_rate_limit_max", 5)),
            window_seconds=int(config_manager.get("login_rate_limit_window_sec", 900)),
        )
        self._server = None
        self._thread: Optional[threading.Thread] = None
        self._running = False

    def build_app(self):
        from flask import Flask, jsonify, render_template, request, send_file  # type: ignore

        app = Flask(
            "netshare_dashboard",
            template_folder=str(DASHBOARD_DIR / "templates"),
            static_folder=str(DASHBOARD_DIR / "static"),
            static_url_path="/static",
        )

        def require_session() -> Optional[dict]:
            auth_header = request.headers.get("Authorization", "")
            token = ""
            if auth_header.startswith("Bearer "):
                token = auth_header[7:].strip()
            else:
                token = request.cookies.get("ns_dash_token", "")
            if not token:
                return None
            sess = self.db.get_session(token)
            if not sess:
                return None
            user = self.db.get_user(sess["username"])
            if not user or user.get("role") != "admin":
                return None
            return sess

        @app.get("/")
        def index():
            if not self.db.has_any_user():
                return render_template(
                    "login.html",
                    app_name=APP_NAME,
                    tagline=APP_TAGLINE,
                    needs_setup=True,
                )
            token = request.cookies.get("ns_dash_token", "")
            if not token or not self.db.get_session(token):
                return render_template(
                    "login.html",
                    app_name=APP_NAME,
                    tagline=APP_TAGLINE,
                    needs_setup=False,
                )
            return render_template(
                "dashboard.html",
                app_name=APP_NAME,
                version=APP_VERSION,
                csrf_token=self.csrf.create(token),
            )

        @app.post("/api/auth/setup")
        def setup_admin():
            if self.db.has_any_user():
                return jsonify({"detail": "Admin already configured."}), 403
            username = (request.form.get("username") or "admin").strip() or "admin"
            password = request.form.get("password") or ""
            if len(password) < 4:
                return jsonify({"detail": "Password must be at least 4 characters."}), 400
            self.db.upsert_user(username, hash_password(password), "admin")
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            ip = request.remote_addr or "127.0.0.1"
            self.db.create_session(token, username, ip, ttl)
            resp = jsonify({"ok": True, "token": token})
            resp.set_cookie("ns_dash_token", token, httponly=True, samesite="Lax")
            return resp

        @app.post("/api/auth/login")
        def login():
            ip = request.remote_addr or "127.0.0.1"
            limited, retry = self.rate_limiter.is_limited(ip)
            if limited:
                return jsonify({"detail": f"Too many attempts. Retry in {retry}s."}), 429
            username = request.form.get("username") or ""
            password = request.form.get("password") or ""
            user = self.db.get_user(username)
            if not user or not verify_password(password, user["password_hash"]):
                self.rate_limiter.record_failure(ip)
                self.db.log_access("dash_login_failed", ip, username, "Invalid credentials")
                return jsonify({"detail": "Invalid username or password."}), 401
            if user.get("role") != "admin":
                self.db.log_access("dash_login_denied", ip, username, "Non-admin role denied dashboard login")
                return jsonify({"detail": "Only administrators can sign in to the dashboard. Share users can log in to HTTP/FTP/SFTP/WebDAV."}), 403
            self.rate_limiter.reset(ip)
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            self.db.create_session(token, username, ip, ttl)
            self.db.log_access("dash_login", ip, username, "Login OK")
            resp = jsonify({"ok": True, "token": token, "csrf": self.csrf.create(token)})
            resp.set_cookie("ns_dash_token", token, httponly=True, samesite="Lax")
            return resp

        @app.post("/api/auth/logout")
        def logout():
            token = request.cookies.get("ns_dash_token", "")
            if token:
                self.db.delete_session(token)
            resp = jsonify({"ok": True})
            resp.delete_cookie("ns_dash_token")
            return resp

        @app.get("/api/overview")
        def overview():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            return jsonify(
                {
                    "servers": self.server_manager.get_all_statuses(),
                    "bandwidth": self.bandwidth.sample(),
                    "network": self.net_monitor.get_snapshot(),
                    "logs": get_recent_logs(60),
                    "config": self.config_manager.get_all(),
                }
            )

        @app.post("/api/servers/<name>/<action>")
        def server_action(name: str, action: str):
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            try:
                if name == "all" and action == "start":
                    self.server_manager.start_all()
                elif name == "all" and action == "stop":
                    self.server_manager.stop_all()
                elif action == "start":
                    if name == "tunnel":
                        body = request.get_json(silent=True) or {}
                        localhost_only = bool(body.get("localhost_only", False))
                        provider = str(body.get("provider") or "cloudflared")
                        url = self.server_manager.start_public_tunnel(
                            localhost_only=localhost_only, provider=provider
                        )
                        statuses = self.server_manager.get_all_statuses()
                        if not url:
                            detail = statuses.get("tunnel", {}).get("last_error") or "Failed to obtain public tunnel URL."
                            return jsonify({"ok": False, "detail": detail, "servers": statuses}), 502
                        qr = generate_qr_data_url(url)
                        return jsonify(
                            {
                                "ok": True,
                                "public_url": url,
                                "qr": qr,
                                "servers": statuses,
                            }
                        )
                    self.server_manager.start_server(name)
                elif action == "stop":
                    if name == "tunnel":
                        self.server_manager.stop_public_tunnel()
                    else:
                        self.server_manager.stop_server(name)
                elif action == "restart":
                    self.server_manager.restart_server(name)
                else:
                    return jsonify({"detail": "Unsupported action"}), 400
                return jsonify({"ok": True, "servers": self.server_manager.get_all_statuses()})
            except Exception as exc:
                return jsonify({"detail": str(exc), "servers": self.server_manager.get_all_statuses()}), 400

        @app.post("/api/servers/<name>/config")
        def update_server_config(name: str):
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            body = request.get_json(silent=True) or {}
            key = name.lower()
            if key not in {"http", "ftp", "sftp", "webdav"}:
                return jsonify({"detail": "Invalid server name"}), 400
            patch = {}
            if "port" in body:
                port = int(body["port"])
                if not (1024 <= port <= 65535):
                    return jsonify({"detail": "Non-root port must be between 1024 and 65535"}), 400
                patch["port"] = port
            if "require_auth" in body:
                patch["require_auth"] = bool(body["require_auth"])
            self.config_manager.update({"servers": {key: patch}})
            return jsonify({"ok": True, "config": self.config_manager.get_all()})

        @app.get("/api/files")
        def list_files():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            from config import STORAGE_PRESETS

            rel = request.args.get("path", "")
            q = request.args.get("q", "")
            try:
                return jsonify(
                    {
                        "items": self.file_manager.list_dir(rel, q),
                        "root": str(self.file_manager.root),
                        "diagnostics": self.file_manager.get_storage_diagnostics(),
                        "storage_presets": STORAGE_PRESETS,
                    }
                )
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400

        @app.post("/api/files/folder")
        def create_folder():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            body = request.get_json(silent=True) or {}
            try:
                entry = self.file_manager.create_folder(body.get("path", ""), body.get("name", ""))
                return jsonify({"ok": True, "folder": entry})
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400

        @app.post("/api/files/upload")
        def upload_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            uploaded = request.files.get("file")
            if not uploaded:
                return jsonify({"detail": "Missing file"}), 400
            data = uploaded.read()
            rel = request.form.get("path", "")
            try:
                saved = self.file_manager.save_upload(rel, uploaded.filename or "upload.bin", data)
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400
            ip = request.remote_addr or "127.0.0.1"
            self.bandwidth.record_upload(len(data))
            self.history.log("Dashboard", "upload", saved["name"], len(data), ip)
            return jsonify({"ok": True, "file": saved})

        @app.get("/api/files/download")
        def download_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            rel = request.args.get("path", "")
            try:
                fp = self.file_manager.get_file_path(rel)
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 404
            size = fp.stat().st_size
            ip = request.remote_addr or "127.0.0.1"
            self.bandwidth.record_download(size)
            self.history.log("Dashboard", "download", fp.name, size, ip)
            return send_file(str(fp), as_attachment=True, download_name=fp.name)

        @app.post("/api/files/rename")
        def rename_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            body = request.get_json(silent=True) or {}
            try:
                updated = self.file_manager.rename(body.get("path", ""), body.get("new_name", ""))
                return jsonify({"ok": True, "item": updated})
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400

        @app.delete("/api/files")
        def delete_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            rel = request.args.get("path", "")
            try:
                self.file_manager.delete(rel)
                return jsonify({"ok": True})
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400

        @app.get("/api/qr")
        def qr_code():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            url = request.args.get("url", "").strip()
            if not url:
                return jsonify({"detail": "Missing url"}), 400
            return jsonify({"data_url": generate_qr_data_url(url)})

        @app.get("/api/network/monitor")
        def net_monitor():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            return jsonify(self.net_monitor.get_snapshot())

        @app.post("/api/analyzer/<tool>")
        def run_analyzer(tool: str):
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            try:
                if tool == "pcap":
                    up = request.files.get("pcap")
                    if not up:
                        return jsonify({"detail": "Missing .pcap file"}), 400
                    with tempfile.NamedTemporaryFile(suffix=".pcap") as tmp:
                        tmp.write(up.read())
                        tmp.flush()
                        return jsonify(NetworkAnalyzer.analyze_pcap(Path(tmp.name)))
                body = request.get_json(silent=True) or {}
                if tool == "dns":
                    return jsonify(NetworkAnalyzer.dns_lookup(body.get("domain", "")))
                if tool == "ping":
                    return jsonify(NetworkAnalyzer.ping(body.get("host", ""), int(body.get("count", 4))))
                if tool == "headers":
                    return jsonify(NetworkAnalyzer.check_http_headers(body.get("url", "")))
                if tool == "ssl":
                    return jsonify(NetworkAnalyzer.inspect_ssl(body.get("host", ""), int(body.get("port", 443))))
                if tool == "tcp":
                    return jsonify(NetworkAnalyzer.tcp_connect_test(body.get("host", ""), int(body.get("port", 443))))
                return jsonify({"detail": "Unknown analyzer tool"}), 400
            except Exception as exc:
                return jsonify({"detail": str(exc)}), 400

        @app.get("/api/bandwidth")
        def bandwidth_stats():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            return jsonify(self.bandwidth.sample())

        @app.get("/api/history")
        def history_list():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            protocol = request.args.get("protocol", "all")
            return jsonify({"items": self.history.list(limit=150, protocol=protocol)})

        @app.get("/api/settings")
        def get_settings():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            from config import STORAGE_PRESETS

            cfg = self.config_manager.get_all()
            cfg["storage_presets"] = STORAGE_PRESETS
            return jsonify(cfg)

        @app.post("/api/settings")
        def save_settings():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            body = request.get_json(silent=True) or {}
            patch = {}
            if "shared_dir" in body and str(body["shared_dir"]).strip():
                patch["shared_dir"] = str(body["shared_dir"]).strip()
            if "allow_uploads" in body:
                patch["allow_uploads"] = bool(body["allow_uploads"])
            if "visitor_read_only" in body:
                patch["visitor_read_only"] = bool(body["visitor_read_only"])
            if "max_upload_mb" in body:
                patch["max_upload_mb"] = max(1, min(int(body["max_upload_mb"]), 2048))
            if "session_ttl_minutes" in body:
                patch["session_ttl_minutes"] = max(5, min(int(body["session_ttl_minutes"]), 1440))
            updated = self.config_manager.update(patch)
            return jsonify({"ok": True, "config": updated})

        @app.post("/api/settings/password")
        def change_password():
            sess = require_session()
            if not sess:
                return jsonify({"detail": "Authentication required."}), 401
            body = request.get_json(silent=True) or {}
            new_pw = str(body.get("new_password", ""))
            if len(new_pw) < 4:
                return jsonify({"detail": "Password must be at least 4 characters."}), 400
            self.db.upsert_user(sess["username"], hash_password(new_pw), "admin")
            return jsonify({"ok": True})

        @app.get("/api/users")
        def get_users():
            sess = require_session()
            if not sess:
                return jsonify({"detail": "Authentication required."}), 401
            return jsonify(
                {
                    "users": self.db.list_users(),
                    "current_user": sess["username"],
                    "db_path": str(self.db.db_path),
                }
            )

        @app.post("/api/users")
        def create_or_update_user():
            sess = require_session()
            if not sess:
                return jsonify({"detail": "Authentication required."}), 401
            import re

            body = request.get_json(silent=True) or {}
            username = str(body.get("username", "")).strip()
            password = str(body.get("password", ""))
            role = str(body.get("role", "viewer")).strip().lower()
            if not re.fullmatch(r"[A-Za-z0-9._-]{2,32}", username):
                return jsonify({"detail": "Username must be 2-32 chars (letters, numbers, ., _, -)."}), 400
            if len(password) < 4:
                return jsonify({"detail": "Password must be at least 4 characters."}), 400
            if role not in {"viewer", "user", "admin"}:
                return jsonify({"detail": "Role must be viewer, user, or admin."}), 400
            if username == sess["username"] and role != "admin" and self.db.count_admins() <= 1:
                return jsonify({"detail": "Cannot downgrade the only admin account."}), 400

            self.db.upsert_user(username, hash_password(password), role)
            ip = request.remote_addr or "127.0.0.1"
            self.db.log_access("user_saved", ip, sess["username"], f"User '{username}' ({role})")
            return jsonify({"ok": True, "users": self.db.list_users()})

        @app.delete("/api/users/<username>")
        def remove_user(username: str):
            sess = require_session()
            if not sess:
                return jsonify({"detail": "Authentication required."}), 401
            clean = username.strip()
            if clean == sess["username"]:
                return jsonify({"detail": "You cannot delete the currently signed-in account."}), 400
            target = self.db.get_user(clean)
            if not target:
                return jsonify({"detail": "User not found."}), 404
            if target.get("role") == "admin" and self.db.count_admins() <= 1:
                return jsonify({"detail": "Cannot delete the last administrator account."}), 400
            self.db.delete_user(clean)
            ip = request.remote_addr or "127.0.0.1"
            self.db.log_access("user_deleted", ip, sess["username"], f"Deleted user '{clean}'")
            return jsonify({"ok": True, "users": self.db.list_users()})

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        from cheroot import wsgi  # type: ignore
        from core.compat import patch_cheroot_socket_flush

        patch_cheroot_socket_flush()

        cfg = self.config_manager.get("servers", {}).get("dashboard", {})
        bind_host = host or cfg.get("host", "127.0.0.1")
        bind_port = int(port or cfg.get("port", 8090))
        self._server = wsgi.Server((bind_host, bind_port), self.build_app())
        self._running = True
        self._thread = threading.Thread(target=self._server.start, daemon=True, name="NetShareDashboard")
        self._thread.start()

    def stop(self) -> None:
        if self._server:
            self._server.stop()
        self._running = False
