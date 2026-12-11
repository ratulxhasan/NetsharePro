"""Flask Web Dashboard for NetShare Pro (authorized local administration)."""

from __future__ import annotations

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
            return self.db.get_session(token) if token else None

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
            self.rate_limiter.reset(ip)
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            self.db.create_session(token, username, ip, ttl)
            self.db.log_access("dash_login", ip, username, "Login OK")
            resp = jsonify({"ok": True, "token": token, "csrf": self.csrf.create(token)})
            resp.set_cookie("ns_dash_token", token, httponly=True, samesite="Lax")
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
                }
            )

        @app.post("/api/servers/<name>/<action>")
        def server_action(name: str, action: str):
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            if action == "start":
                if name == "tunnel":
                    url = self.server_manager.start_public_tunnel()
                    return jsonify({"ok": True, "public_url": url, "qr": generate_qr_data_url(url) if url else None})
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

        @app.get("/api/files")
        def list_files():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            rel = request.args.get("path", "")
            q = request.args.get("q", "")
            return jsonify({"items": self.file_manager.list_dir(rel, q), "root": str(self.file_manager.root)})

        @app.post("/api/files/upload")
        def upload_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            uploaded = request.files.get("file")
            if not uploaded:
                return jsonify({"detail": "Missing file"}), 400
            data = uploaded.read()
            rel = request.form.get("path", "")
            saved = self.file_manager.save_upload(rel, uploaded.filename or "upload.bin", data)
            ip = request.remote_addr or "127.0.0.1"
            self.bandwidth.record_upload(len(data))
            self.history.log("Dashboard", "upload", saved["name"], len(data), ip)
            return jsonify({"ok": True, "file": saved})

        @app.get("/api/files/download")
        def download_file():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            rel = request.args.get("path", "")
            fp = self.file_manager.get_file_path(rel)
            size = fp.stat().st_size
            ip = request.remote_addr or "127.0.0.1"
            self.bandwidth.record_download(size)
            self.history.log("Dashboard", "download", fp.name, size, ip)
            return send_file(str(fp), as_attachment=True, download_name=fp.name)

        @app.get("/api/analyzer/dns")
        def dns_lookup():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            domain = request.args.get("domain", "")
            return jsonify(NetworkAnalyzer.dns_lookup(domain))

        @app.get("/api/analyzer/tcp")
        def tcp_test():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            host = request.args.get("host", "")
            port = int(request.args.get("port", 443))
            return jsonify(NetworkAnalyzer.tcp_connect_test(host, port))

        @app.get("/api/history")
        def history_list():
            if not require_session():
                return jsonify({"detail": "Authentication required."}), 401
            protocol = request.args.get("protocol", "all")
            return jsonify({"items": self.history.list(limit=100, protocol=protocol)})

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        from cheroot import wsgi  # type: ignore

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
