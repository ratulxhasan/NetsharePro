"""Browser-based HTTP File Sharing Server powered by FastAPI + Uvicorn."""

from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials

from core.config_manager import ConfigManager
from core.security import RateLimiter, generate_token, verify_password
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.transfer_history import TransferHistory

logger = logging.getLogger("netshare.http")


class HTTPFileServer:
    """Manages a Uvicorn-hosted FastAPI file sharing portal."""

    def __init__(
        self,
        config_manager: ConfigManager,
        db: Database,
        file_manager: FileManager,
        bandwidth: BandwidthMonitor,
        history: TransferHistory,
    ) -> None:
        self.config_manager = config_manager
        self.db = db
        self.file_manager = file_manager
        self.bandwidth = bandwidth
        self.history = history
        self.rate_limiter = RateLimiter(
            max_attempts=int(config_manager.get("login_rate_limit_max", 5)),
            window_seconds=int(config_manager.get("login_rate_limit_window_sec", 900)),
        )
        self._server = None
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._started_at: Optional[float] = None
        self._bind_host = "0.0.0.0"
        self._bind_port = 8080

    @property
    def is_running(self) -> bool:
        return self._running

    def _build_app(self) -> FastAPI:
        app = FastAPI(title="NetShare Pro HTTP File Sharing", docs_url=None, redoc_url=None)
        security = HTTPBasic(auto_error=False)

        def require_auth(request: Request, creds: Optional[HTTPBasicCredentials] = Depends(security)) -> str:
            cfg = self.config_manager.get("servers", {}).get("http", {})
            if not cfg.get("require_auth", True):
                return "guest"

            client_ip = request.client.host if request.client else "unknown"
            token = request.cookies.get("ns_share_token") or request.query_params.get("token")
            if token:
                sess = self.db.get_session(token)
                if sess:
                    return sess["username"]

            limited, retry_after = self.rate_limiter.is_limited(client_ip)
            if limited:
                raise HTTPException(status_code=429, detail=f"Too many failed logins. Retry in {retry_after}s.")

            if not creds:
                raise HTTPException(
                    status_code=401,
                    detail="Authentication required",
                    headers={"WWW-Authenticate": 'Basic realm="NetShare Pro"'},
                )

            user = self.db.get_user(creds.username)
            if not user or not verify_password(creds.password, user["password_hash"]):
                self.rate_limiter.record_failure(client_ip)
                self.db.log_access("http_auth_failed", client_ip, creds.username, "Invalid credentials")
                raise HTTPException(
                    status_code=401,
                    detail="Invalid credentials",
                    headers={"WWW-Authenticate": 'Basic realm="NetShare Pro"'},
                )

            self.rate_limiter.reset(client_ip)
            return user["username"]

        @app.get("/", response_class=HTMLResponse)
        def browse(request: Request, path: str = "", q: str = "", username: str = Depends(require_auth)):
            try:
                items = self.file_manager.list_dir(path, q)
            except FileNotFoundError:
                raise HTTPException(status_code=404, detail="Directory not found")
            except PermissionError:
                raise HTTPException(status_code=403, detail="Access denied")

            rows_html = []
            for item in items:
                icon = "📁" if item["is_dir"] else "📄"
                href = f"/?path={item['path']}" if item["is_dir"] else f"/download?path={item['path']}"
                size_str = "-" if item["is_dir"] else f"{item['size']} B"
                rows_html.append(
                    f"<tr><td>{icon} <a href='{href}'>{item['name']}</a></td>"
                    f"<td>{size_str}</td><td>{item['modified'][:19]}</td></tr>"
                )

            html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetShare Pro — Shared Files</title>
<style>
body{{font-family:system-ui,sans-serif;background:#090d16;color:#e2e8f0;margin:0;padding:16px}}
.wrap{{max-width:960px;margin:0 auto}}
h1{{font-size:1.25rem;margin-bottom:12px}}
form{{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}}
input,button{{padding:8px 12px;border-radius:8px;border:1px solid #334155;background:#111827;color:#f8fafc}}
button{{background:#4f46e5;border-color:#4f46e5;cursor:pointer}}
table{{width:100%;border-collapse:collapse;background:#111827;border:1px solid #1e293b;border-radius:8px}}
th,td{{padding:10px 12px;text-align:left;border-bottom:1px solid #1e293b;font-size:.9rem}}
a{{color:#818cf8;text-decoration:none}}
</style></head><body><div class="wrap">
<h1>NetShare Pro · Files ({username})</h1>
<form method="get" action="/"><input type="hidden" name="path" value="{path}">
<input type="search" name="q" value="{q}" placeholder="Search files..."><button type="submit">Search</button></form>
<form method="post" action="/upload" enctype="multipart/form-data">
<input type="hidden" name="path" value="{path}"><input type="file" name="file" required>
<button type="submit">Upload</button></form>
<table><thead><tr><th>Name</th><th>Size</th><th>Modified</th></tr></thead>
<tbody>{''.join(rows_html) or '<tr><td colspan="3">Empty folder</td></tr>'}</tbody></table>
</div></body></html>"""
            return HTMLResponse(html)

        @app.get("/download")
        def download(request: Request, path: str, username: str = Depends(require_auth)):
            try:
                file_path = self.file_manager.get_file_path(path)
            except (FileNotFoundError, PermissionError) as exc:
                raise HTTPException(status_code=404, detail=str(exc))

            size = file_path.stat().st_size
            client_ip = request.client.host if request.client else "unknown"
            self.bandwidth.record_download(size)
            self.history.log("HTTP", "download", file_path.name, size, client_ip)
            self.db.log_access("http_download", client_ip, username, file_path.name)
            return FileResponse(str(file_path), filename=file_path.name)

        @app.post("/upload")
        async def upload(
            request: Request,
            file: UploadFile = File(...),
            path: str = Form(""),
            username: str = Depends(require_auth),
        ):
            content = await file.read()
            try:
                saved = self.file_manager.save_upload(path, file.filename or "upload.bin", content)
            except (PermissionError, ValueError) as exc:
                raise HTTPException(status_code=400, detail=str(exc))

            client_ip = request.client.host if request.client else "unknown"
            self.bandwidth.record_upload(len(content))
            self.history.log("HTTP", "upload", saved["name"], len(content), client_ip)
            self.db.log_access("http_upload", client_ip, username, saved["name"])
            return RedirectResponse(url=f"/?path={path}", status_code=303)

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        import uvicorn  # type: ignore

        cfg = self.config_manager.get("servers", {}).get("http", {})
        self._bind_host = host or cfg.get("host", "0.0.0.0")
        self._bind_port = int(port or cfg.get("port", 8080))

        uvi_config = uvicorn.Config(
            self._build_app(),
            host=self._bind_host,
            port=self._bind_port,
            log_level="warning",
            access_log=False,
        )
        self._server = uvicorn.Server(uvi_config)
        self._running = True
        self._started_at = time.time()
        self._thread = threading.Thread(target=self._run_loop, daemon=True, name="NetShareHTTP")
        self._thread.start()
        logger.info("HTTP File Server started on %s:%s", self._bind_host, self._bind_port)

    def _run_loop(self) -> None:
        try:
            if self._server:
                self._server.run()
        finally:
            self._running = False

    def stop(self) -> None:
        if not self._running:
            return
        if self._server:
            self._server.should_exit = True
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3)
        self._running = False
        self._started_at = None
        logger.info("HTTP File Server stopped")

    def status(self) -> dict:
        return {
            "name": "http",
            "running": self._running,
            "host": self._bind_host,
            "port": self._bind_port,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
        }
