"""Browser-based HTTP File Sharing Server powered by Flask + Cheroot (pure Python for Termux)."""

from __future__ import annotations

import html
import logging
import threading
import time
from typing import Optional

from core.config_manager import ConfigManager
from core.security import RateLimiter, verify_password
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.transfer_history import TransferHistory

logger = logging.getLogger("netshare.http")


class HTTPFileServer:
    """Manages a Cheroot-hosted Flask file sharing portal."""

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

    def _build_app(self):
        from flask import Flask, Response, abort, redirect, request, send_file  # type: ignore

        app = Flask("netshare_http")

        def authenticate() -> Optional[str]:
            cfg = self.config_manager.get("servers", {}).get("http", {})
            if not cfg.get("require_auth", True):
                return "guest"

            client_ip = request.remote_addr or "unknown"
            token = request.cookies.get("ns_share_token") or request.args.get("token")
            if token:
                sess = self.db.get_session(token)
                if sess:
                    return sess["username"]

            limited, _ = self.rate_limiter.is_limited(client_ip)
            if limited:
                return None

            auth = request.authorization
            if not auth or not auth.username or auth.password is None:
                return None

            user = self.db.get_user(auth.username)
            if not user or not verify_password(auth.password, user["password_hash"]):
                self.rate_limiter.record_failure(client_ip)
                self.db.log_access("http_auth_failed", client_ip, auth.username, "Invalid credentials")
                return None

            self.rate_limiter.reset(client_ip)
            return user["username"]

        def auth_challenge() -> Response:
            client_ip = request.remote_addr or "unknown"
            limited, retry_after = self.rate_limiter.is_limited(client_ip)
            if limited:
                return Response(f"Too many failed logins. Retry in {retry_after}s.", status=429)
            return Response(
                "Authentication required.",
                status=401,
                headers={"WWW-Authenticate": 'Basic realm="NetShare Pro"'},
            )

        @app.get("/")
        def browse():
            username = authenticate()
            if not username:
                return auth_challenge()

            path = request.args.get("path", "")
            q = request.args.get("q", "")
            try:
                items = self.file_manager.list_dir(path, q)
            except FileNotFoundError:
                abort(404, "Directory not found")
            except PermissionError:
                abort(403, "Access denied")

            rows_html = []
            for item in items:
                icon = "📁" if item["is_dir"] else "📄"
                safe_name = html.escape(item["name"])
                safe_path = html.escape(item["path"])
                href = f"/?path={safe_path}" if item["is_dir"] else f"/download?path={safe_path}"
                size_str = "-" if item["is_dir"] else f"{item['size']} B"
                rows_html.append(
                    f"<tr><td>{icon} <a href='{href}'>{safe_name}</a></td>"
                    f"<td>{size_str}</td><td>{html.escape(item['modified'][:19])}</td></tr>"
                )

            safe_q = html.escape(q)
            safe_cur = html.escape(path)
            body = f"""<!doctype html>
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
<h1>NetShare Pro · Files ({html.escape(username)})</h1>
<form method="get" action="/"><input type="hidden" name="path" value="{safe_cur}">
<input type="search" name="q" value="{safe_q}" placeholder="Search files..."><button type="submit">Search</button></form>
<form method="post" action="/upload" enctype="multipart/form-data">
<input type="hidden" name="path" value="{safe_cur}"><input type="file" name="file" required>
<button type="submit">Upload</button></form>
<table><thead><tr><th>Name</th><th>Size</th><th>Modified</th></tr></thead>
<tbody>{''.join(rows_html) or '<tr><td colspan="3">Empty folder</td></tr>'}</tbody></table>
</div></body></html>"""
            return Response(body, mimetype="text/html")

        @app.get("/download")
        def download():
            username = authenticate()
            if not username:
                return auth_challenge()
            rel = request.args.get("path", "")
            try:
                file_path = self.file_manager.get_file_path(rel)
            except (FileNotFoundError, PermissionError) as exc:
                abort(404, str(exc))

            size = file_path.stat().st_size
            client_ip = request.remote_addr or "unknown"
            self.bandwidth.record_download(size)
            self.history.log("HTTP", "download", file_path.name, size, client_ip)
            self.db.log_access("http_download", client_ip, username, file_path.name)
            return send_file(str(file_path), as_attachment=True, download_name=file_path.name)

        @app.post("/upload")
        def upload():
            username = authenticate()
            if not username:
                return auth_challenge()
            uploaded = request.files.get("file")
            rel = request.form.get("path", "")
            if not uploaded:
                abort(400, "No file uploaded")
            content = uploaded.read()
            try:
                saved = self.file_manager.save_upload(rel, uploaded.filename or "upload.bin", content)
            except (PermissionError, ValueError) as exc:
                abort(400, str(exc))

            client_ip = request.remote_addr or "unknown"
            self.bandwidth.record_upload(len(content))
            self.history.log("HTTP", "upload", saved["name"], len(content), client_ip)
            self.db.log_access("http_upload", client_ip, username, saved["name"])
            return redirect(f"/?path={rel}", code=303)

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        from cheroot import wsgi  # type: ignore

        cfg = self.config_manager.get("servers", {}).get("http", {})
        self._bind_host = host or cfg.get("host", "0.0.0.0")
        self._bind_port = int(port or cfg.get("port", 8080))

        self._server = wsgi.Server((self._bind_host, self._bind_port), self._build_app())
        self._running = True
        self._started_at = time.time()
        self._thread = threading.Thread(target=self._run_loop, daemon=True, name="NetShareHTTP")
        self._thread.start()
        logger.info("HTTP File Server started on %s:%s", self._bind_host, self._bind_port)

    def _run_loop(self) -> None:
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
        logger.info("HTTP File Server stopped")

    def status(self) -> dict:
        return {
            "name": "http",
            "running": self._running,
            "host": self._bind_host,
            "port": self._bind_port,
            "uptime_sec": int(time.time() - self._started_at) if self._started_at else 0,
        }
