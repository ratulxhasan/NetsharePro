"""FastAPI Web Dashboard for NetShare Pro (authorized local administration)."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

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
    """Hosts the authenticated FastAPI + Jinja2 administration dashboard."""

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

    def build_app(self) -> FastAPI:
        app = FastAPI(title=APP_NAME, version=APP_VERSION, docs_url=None, redoc_url=None)
        templates = Jinja2Templates(directory=str(DASHBOARD_DIR / "templates"))
        app.mount("/static", StaticFiles(directory=str(DASHBOARD_DIR / "static")), name="static")

        def current_session(request: Request) -> dict:
            auth_header = request.headers.get("Authorization", "")
            token = ""
            if auth_header.startswith("Bearer "):
                token = auth_header[7:].strip()
            else:
                token = request.cookies.get("ns_dash_token", "")
            sess = self.db.get_session(token) if token else None
            if not sess:
                raise HTTPException(status_code=401, detail="Authentication required.")
            return sess

        @app.get("/", response_class=HTMLResponse)
        def index(request: Request):
            if not self.db.has_any_user():
                return templates.TemplateResponse(
                    "login.html",
                    {"request": request, "app_name": APP_NAME, "tagline": APP_TAGLINE, "needs_setup": True},
                )
            token = request.cookies.get("ns_dash_token", "")
            if not token or not self.db.get_session(token):
                return templates.TemplateResponse(
                    "login.html",
                    {"request": request, "app_name": APP_NAME, "tagline": APP_TAGLINE, "needs_setup": False},
                )
            return templates.TemplateResponse(
                "dashboard.html",
                {
                    "request": request,
                    "app_name": APP_NAME,
                    "version": APP_VERSION,
                    "csrf_token": self.csrf.create(token),
                },
            )

        @app.post("/api/auth/setup")
        def setup_admin(request: Request, username: str = Form("admin"), password: str = Form(...)):
            if self.db.has_any_user():
                raise HTTPException(status_code=403, detail="Admin already configured.")
            pw_hash = hash_password(password)
            self.db.upsert_user(username.strip() or "admin", pw_hash, "admin")
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            ip = request.client.host if request.client else "127.0.0.1"
            self.db.create_session(token, username.strip() or "admin", ip, ttl)
            resp = JSONResponse({"ok": True, "token": token})
            resp.set_cookie("ns_dash_token", token, httponly=True, samesite="lax")
            return resp

        @app.post("/api/auth/login")
        def login(request: Request, response: Response, username: str = Form(...), password: str = Form(...)):
            ip = request.client.host if request.client else "127.0.0.1"
            limited, retry = self.rate_limiter.is_limited(ip)
            if limited:
                raise HTTPException(status_code=429, detail=f"Too many attempts. Retry in {retry}s.")
            user = self.db.get_user(username)
            if not user or not verify_password(password, user["password_hash"]):
                self.rate_limiter.record_failure(ip)
                self.db.log_access("dash_login_failed", ip, username, "Invalid credentials")
                raise HTTPException(status_code=401, detail="Invalid username or password.")
            self.rate_limiter.reset(ip)
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            self.db.create_session(token, username, ip, ttl)
            self.db.log_access("dash_login", ip, username, "Login OK")
            resp = JSONResponse({"ok": True, "token": token, "csrf": self.csrf.create(token)})
            resp.set_cookie("ns_dash_token", token, httponly=True, samesite="lax")
            return resp

        @app.get("/api/overview")
        def overview(sess: dict = Depends(current_session)):
            return {
                "servers": self.server_manager.get_all_statuses(),
                "bandwidth": self.bandwidth.sample(),
                "network": self.net_monitor.get_snapshot(),
                "logs": get_recent_logs(60),
            }

        @app.post("/api/servers/{name}/{action}")
        def server_action(name: str, action: str, sess: dict = Depends(current_session)):
            if action == "start":
                if name == "tunnel":
                    url = self.server_manager.start_public_tunnel()
                    return {"ok": True, "public_url": url, "qr": generate_qr_data_url(url) if url else None}
                self.server_manager.start_server(name)
            elif action == "stop":
                if name == "tunnel":
                    self.server_manager.stop_public_tunnel()
                else:
                    self.server_manager.stop_server(name)
            elif action == "restart":
                self.server_manager.restart_server(name)
            else:
                raise HTTPException(status_code=400, detail="Unsupported action")
            return {"ok": True, "servers": self.server_manager.get_all_statuses()}

        @app.get("/api/files")
        def list_files(path: str = "", q: str = "", sess: dict = Depends(current_session)):
            return {"items": self.file_manager.list_dir(path, q), "root": str(self.file_manager.root)}

        @app.post("/api/files/upload")
        async def upload_file(
            request: Request,
            file: UploadFile = File(...),
            path: str = Form(""),
            sess: dict = Depends(current_session),
        ):
            data = await file.read()
            saved = self.file_manager.save_upload(path, file.filename or "upload.bin", data)
            ip = request.client.host if request.client else "127.0.0.1"
            self.bandwidth.record_upload(len(data))
            self.history.log("Dashboard", "upload", saved["name"], len(data), ip)
            return {"ok": True, "file": saved}

        @app.get("/api/files/download")
        def download_file(request: Request, path: str, sess: dict = Depends(current_session)):
            fp = self.file_manager.get_file_path(path)
            size = fp.stat().st_size
            ip = request.client.host if request.client else "127.0.0.1"
            self.bandwidth.record_download(size)
            self.history.log("Dashboard", "download", fp.name, size, ip)
            return FileResponse(str(fp), filename=fp.name)

        @app.get("/api/analyzer/dns")
        def dns_lookup(domain: str, sess: dict = Depends(current_session)):
            return NetworkAnalyzer.dns_lookup(domain)

        @app.get("/api/analyzer/tcp")
        def tcp_test(host: str, port: int, sess: dict = Depends(current_session)):
            return NetworkAnalyzer.tcp_connect_test(host, port)

        @app.get("/api/history")
        def history_list(protocol: str = "all", sess: dict = Depends(current_session)):
            return {"items": self.history.list(limit=100, protocol=protocol)}

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        import uvicorn  # type: ignore

        cfg = self.config_manager.get("servers", {}).get("dashboard", {})
        bind_host = host or cfg.get("host", "127.0.0.1")
        bind_port = int(port or cfg.get("port", 8090))
        self._server = uvicorn.Server(
            uvicorn.Config(self.build_app(), host=bind_host, port=bind_port, log_level="warning")
        )
        self._running = True
        self._thread = threading.Thread(target=self._server.run, daemon=True, name="NetShareDashboard")
        self._thread.start()

    def stop(self) -> None:
        if self._server:
            self._server.should_exit = True
        self._running = False
