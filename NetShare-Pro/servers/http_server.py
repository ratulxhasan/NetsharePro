"""Browser-based HTTP File Sharing Server powered by Flask + Cheroot (visitor-safe download & media portal)."""

from __future__ import annotations

import html
import logging
import threading
import time
import urllib.parse
from typing import Optional

from core.config_manager import ConfigManager
from core.security import RateLimiter, verify_password
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.transfer_history import TransferHistory

logger = logging.getLogger("netshare.http")


def _fmt_size(size: int) -> str:
    val = float(size)
    for unit in ("B", "KB", "MB", "GB"):
        if val < 1024.0:
            return f"{val:.1f} {unit}" if unit != "B" else f"{int(val)} B"
        val /= 1024.0
    return f"{val:.1f} TB"


class HTTPFileServer:
    """Manages a Cheroot-hosted Flask visitor file & media sharing portal (no File Manager admin controls)."""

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
                return "visitor"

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
            media = request.args.get("media", "all")
            read_only = bool(self.config_manager.get("visitor_read_only", True))
            allow_uploads = bool(self.config_manager.get("allow_uploads", True)) and not read_only

            try:
                items = self.file_manager.list_dir(path, q, media)
            except FileNotFoundError:
                abort(404, "Directory not found")
            except PermissionError:
                abort(403, "Access denied")

            parent_href = ""
            if path:
                parent_path = path.rsplit("/", 1)[0] if "/" in path else ""
                parent_href = f"/?path={urllib.parse.quote(parent_path)}&media={urllib.parse.quote(media)}"

            rows_html = []
            for item in items:
                mtype = item.get("media_type", "document")
                icon = "📁" if item["is_dir"] else ("🖼️" if mtype == "photo" else ("🎬" if mtype == "video" else ("🎵" if mtype == "audio" else "📄")))
                safe_name = html.escape(item["name"])
                encoded_path = urllib.parse.quote(item["path"])
                if item["is_dir"]:
                    name_cell = f"{icon} <a href='/?path={encoded_path}&media={urllib.parse.quote(media)}'>{safe_name}</a>"
                    action_cell = f"<a class='btn-link' href='/?path={encoded_path}'>Open</a>"
                else:
                    preview_link = (
                        f"<a class='btn-link' href='/preview?path={encoded_path}' target='_blank'>View</a> "
                        if mtype in {"photo", "video", "audio"}
                        else ""
                    )
                    name_cell = f"{icon} <a href='/download?path={encoded_path}'>{safe_name}</a>"
                    action_cell = f"{preview_link}<a class='btn-dl' href='/download?path={encoded_path}'>Download</a>"

                size_str = "Folder" if item["is_dir"] else _fmt_size(int(item["size"]))
                rows_html.append(
                    f"<tr><td>{name_cell}</td>"
                    f"<td class='mono'>{size_str}</td>"
                    f"<td class='mono'>{html.escape(item['modified'][:16].replace('T', ' '))}</td>"
                    f"<td style='text-align:right;white-space:nowrap'>{action_cell}</td></tr>"
                )

            filter_links = []
            for key, label in (("all", "All Files"), ("photo", "Photos"), ("video", "Videos"), ("audio", "Audio")):
                active = "active" if media == key else ""
                filter_links.append(
                    f"<a class='tab {active}' href='/?path={urllib.parse.quote(path)}&media={key}&q={urllib.parse.quote(q)}'>{label}</a>"
                )

            upload_form = (
                f"""<form method="post" action="/upload" enctype="multipart/form-data" class="row">
                <input type="hidden" name="path" value="{html.escape(path)}">
                <input type="file" name="file" required>
                <button type="submit">Upload</button></form>"""
                if allow_uploads
                else ""
            )

            empty_msg = "No matching files or folders found."
            if not items and not path and not q:
                diag = self.file_manager.get_storage_diagnostics()
                if diag.get("hint"):
                    empty_msg = diag["hint"]

            body = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetShare Pro — Shared Media & Files</title>
<style>
body{{font-family:system-ui,-apple-system,sans-serif;background:#090d16;color:#e2e8f0;margin:0;padding:16px}}
.wrap{{max-width:980px;margin:0 auto}}
h1{{font-size:1.25rem;margin:0 0 4px}}
.sub{{font-size:.82rem;color:#94a3b8;margin-bottom:14px}}
.bar{{display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;align-items:center;margin-bottom:14px}}
.row{{display:flex;gap:8px;flex-wrap:wrap;align-items:center}}
.tabs{{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}}
.tab{{padding:7px 12px;border-radius:8px;background:#111827;border:1px solid #1e293b;color:#94a3b8;text-decoration:none;font-size:.82rem}}
.tab.active{{background:#4f46e5;border-color:#4f46e5;color:#fff}}
input,button{{padding:8px 12px;border-radius:8px;border:1px solid #334155;background:#111827;color:#f8fafc}}
button{{background:#4f46e5;border-color:#4f46e5;cursor:pointer;font-weight:600}}
.table-wrap{{overflow-x:auto;background:#111827;border:1px solid #1e293b;border-radius:10px}}
table{{width:100%;border-collapse:collapse}}
th,td{{padding:10px 12px;text-align:left;border-bottom:1px solid #1e293b;font-size:.88rem}}
th{{color:#94a3b8;font-size:.78rem}}
a{{color:#a5b4fc;text-decoration:none}}
.mono{{font-family:ui-monospace,monospace;font-size:.82rem}}
.btn-dl{{display:inline-block;padding:5px 10px;background:#4f46e5;color:#fff;border-radius:6px;font-size:.78rem}}
.btn-link{{display:inline-block;padding:5px 10px;background:#1e293b;color:#e2e8f0;border-radius:6px;font-size:.78rem}}
</style></head><body><div class="wrap">
<h1>NetShare Pro · Shared Files & Media</h1>
<div class="sub">Download-ready visitor view ({html.escape(username)}) · {html.escape(path or '/')}</div>
<div class="tabs">{''.join(filter_links)}</div>
<div class="bar">
<form method="get" action="/" class="row"><input type="hidden" name="path" value="{html.escape(path)}"><input type="hidden" name="media" value="{html.escape(media)}">
<input type="search" name="q" value="{html.escape(q)}" placeholder="Search photos, videos, files..."><button type="submit">Search</button>
{f"<a class='btn-link' href='{parent_href}'>Back</a>" if parent_href else ""}
</form>
{upload_form}
</div>
<div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Modified</th><th style="text-align:right">Action</th></tr></thead>
<tbody>{''.join(rows_html) or f'<tr><td colspan="4">{html.escape(empty_msg)}</td></tr>'}</tbody></table></div>
</div></body></html>"""
            return Response(body, mimetype="text/html")

        @app.get("/preview")
        def preview():
            username = authenticate()
            if not username:
                return auth_challenge()
            rel = request.args.get("path", "")
            try:
                file_path = self.file_manager.get_file_path(rel)
            except (FileNotFoundError, PermissionError) as exc:
                abort(404, str(exc))
            return send_file(str(file_path), as_attachment=False, conditional=True)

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
            return send_file(str(file_path), as_attachment=True, download_name=file_path.name, conditional=True)

        @app.post("/upload")
        def upload():
            username = authenticate()
            if not username:
                return auth_challenge()
            user_rec = self.db.get_user(username)
            if bool(self.config_manager.get("visitor_read_only", True)) or (user_rec and user_rec.get("role") == "viewer"):
                abort(403, "Visitor read-only mode is enabled.")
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
            return redirect(f"/?path={urllib.parse.quote(rel)}", code=303)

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
