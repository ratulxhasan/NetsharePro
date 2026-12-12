"""Browser-based HTTP File Sharing Server powered by Flask + Cheroot (visitor-safe download & media portal)."""

from __future__ import annotations

import html
import logging
import threading
import time
import urllib.parse
from typing import Optional

from core.config_manager import ConfigManager
from core.security import RateLimiter, generate_token, verify_password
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

        def get_client_ip() -> str:
            remote = request.remote_addr or "unknown"
            if remote in {"127.0.0.1", "::1"}:
                cf_ip = (request.headers.get("CF-Connecting-IP") or "").strip()
                if cf_ip:
                    return cf_ip
                xff = (request.headers.get("X-Forwarded-For") or "").strip()
                if xff:
                    return xff.split(",")[0].strip()
            return remote

        def authenticate() -> Optional[str]:
            cfg = self.config_manager.get("servers", {}).get("http", {})
            if not cfg.get("require_auth", True):
                return "visitor"

            token = request.cookies.get("ns_share_token") or request.args.get("token")
            if token:
                sess = self.db.get_session(token)
                if sess:
                    # Confirm user still exists in DB (allows immediate revocation on delete)
                    if self.db.get_user(sess["username"]):
                        return sess["username"]
                    self.db.delete_session(token)

            client_ip = get_client_ip()
            limited, _ = self.rate_limiter.is_limited(client_ip)
            if limited:
                return None

            auth = request.authorization
            if not auth or not auth.username or auth.password is None:
                return None

            uname = auth.username.strip()
            user = self.db.get_user(uname)
            if not user or not verify_password(auth.password, user["password_hash"]):
                self.rate_limiter.record_failure(client_ip)
                self.db.log_access("http_auth_failed", client_ip, uname, "Invalid credentials")
                return None

            self.rate_limiter.reset(client_ip)
            return user["username"]

        def render_login_page(error_msg: str = "", next_url: str = "/", status_code: int = 200) -> Response:
            err_html = (
                f'<div class="err" role="alert">{html.escape(error_msg)}</div>'
                if error_msg
                else ""
            )
            page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>NetShare Pro — Sign In</title>
<style>
*{{box-sizing:border-box}}
body{{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#090d16;color:#f1f5f9;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}}
.card{{width:100%;max-width:420px;background:#111827;border:1px solid rgba(148,163,184,0.16);border-radius:16px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.45)}}
.brand{{display:flex;align-items:center;gap:12px;margin-bottom:10px}}
.ico{{width:40px;height:40px;border-radius:10px;background:rgba(99,102,241,0.16);border:1px solid rgba(99,102,241,0.35);color:#a5b4fc;display:grid;place-items:center;flex-shrink:0}}
h1{{font-size:1.25rem;margin:0}}
.sub{{font-size:.86rem;color:#94a3b8;margin:8px 0 20px;line-height:1.5}}
label{{display:block;font-size:.82rem;color:#94a3b8;margin-bottom:14px}}
input{{width:100%;margin-top:6px;padding:11px 13px;min-height:44px;border-radius:10px;border:1px solid rgba(148,163,184,0.24);background:#090d16;color:#f8fafc;font-size:.95rem;outline:none}}
input:focus{{border-color:#6366f1}}
button{{width:100%;padding:12px 16px;min-height:46px;border-radius:10px;border:0;background:#4f46e5;color:#fff;font-weight:600;font-size:.95rem;cursor:pointer;margin-top:4px;transition:background-color .15s}}
button:hover:not(:disabled){{background:#6366f1}}
button:disabled{{opacity:.65;cursor:not-allowed}}
.err{{background:rgba(127,29,29,0.32);border:1px solid rgba(244,63,94,0.45);color:#fecdd3;padding:10px 12px;border-radius:10px;font-size:.84rem;margin-bottom:16px}}
</style></head><body>
<div class="card">
  <div class="brand">
    <div class="ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div>
    <h1>NetShare Pro · File Access</h1>
  </div>
  <div class="sub">Sign in with your authorized username and password to browse, preview, and download shared files.</div>
  {err_html}
  <form method="post" action="/login" onsubmit="var b=document.getElementById('loginBtn');if(b){{b.disabled=true;b.textContent='Signing In...';}}">
    <input type="hidden" name="next" value="{html.escape(next_url)}">
    <label>Username<input type="text" name="username" autocomplete="username" required autofocus></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button id="loginBtn" type="submit">Sign In</button>
  </form>
</div></body></html>"""
            return Response(page, status=status_code, mimetype="text/html")

        def auth_challenge() -> Response:
            client_ip = get_client_ip()
            limited, retry_after = self.rate_limiter.is_limited(client_ip)
            if limited:
                return render_login_page(
                    f"Too many failed attempts. Try again in {retry_after}s.",
                    request.full_path if request.query_string else request.path,
                    status_code=429,
                )
            # If request looks like a browser navigation, show HTML login page instead of basic-auth popup
            accept = request.headers.get("Accept", "")
            if "text/html" in accept and not request.authorization:
                next_target = request.full_path if request.query_string else request.path
                return render_login_page("", next_target or "/", status_code=401)
            return Response(
                "Authentication required.",
                status=401,
                headers={"WWW-Authenticate": 'Basic realm="NetShare Pro"'},
            )

        @app.get("/login")
        def login_form():
            next_url = request.args.get("next", "/")
            if not next_url.startswith("/") or next_url.startswith("//"):
                next_url = "/"
            return render_login_page("", next_url, status_code=200)

        @app.post("/login")
        def login_submit():
            client_ip = get_client_ip()
            next_url = request.form.get("next", "/")
            if not next_url.startswith("/") or next_url.startswith("//"):
                next_url = "/"
            limited, retry_after = self.rate_limiter.is_limited(client_ip)
            if limited:
                return render_login_page(
                    f"Too many failed attempts. Retry in {retry_after}s.",
                    next_url,
                    status_code=429,
                )
            username = (request.form.get("username") or "").strip()
            password = request.form.get("password") or ""
            user = self.db.get_user(username)
            if not user or not verify_password(password, user["password_hash"]):
                self.rate_limiter.record_failure(client_ip)
                self.db.log_access("http_auth_failed", client_ip, username, "Invalid credentials")
                return render_login_page("Invalid username or password.", next_url, status_code=401)

            self.rate_limiter.reset(client_ip)
            token = generate_token()
            ttl = int(self.config_manager.get("session_ttl_minutes", 120)) * 60
            self.db.create_session(token, user["username"], client_ip, ttl)
            self.db.log_access("http_login", client_ip, user["username"], f"Portal login ({user.get('role', 'viewer')})")
            resp = redirect(next_url, code=303)
            resp.set_cookie("ns_share_token", token, httponly=True, samesite="Lax", max_age=ttl)
            return resp

        @app.get("/logout")
        def logout_portal():
            token = request.cookies.get("ns_share_token")
            if token:
                self.db.delete_session(token)
            resp = redirect("/login", code=303)
            resp.delete_cookie("ns_share_token")
            return resp

        @app.get("/")
        def browse():
            username = authenticate()
            if not username:
                return auth_challenge()

            path = request.args.get("path", "")
            q = request.args.get("q", "")
            media = request.args.get("media", "all")
            user_rec = self.db.get_user(username) if username != "visitor" else None
            read_only = bool(self.config_manager.get("visitor_read_only", True)) or (
                user_rec is not None and user_rec.get("role") == "viewer"
            )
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

            crumbs = [f"<a class='crumb' href='/?media={urllib.parse.quote(media)}'>Root</a>"]
            if path:
                acc = []
                for seg in [s for s in path.split("/") if s]:
                    acc.append(seg)
                    crumbs.append(
                        f"<span class='crumb-sep'>/</span><a class='crumb' href='/?path={urllib.parse.quote('/'.join(acc))}&media={urllib.parse.quote(media)}'>{html.escape(seg)}</a>"
                    )

            rows_html = []
            cards_html = []
            for item in items:
                mtype = item.get("media_type", "document")
                icon = "📁" if item["is_dir"] else ("🖼️" if mtype == "photo" else ("🎬" if mtype == "video" else ("🎵" if mtype == "audio" else "📄")))
                safe_name = html.escape(item["name"])
                encoded_path = urllib.parse.quote(item["path"])
                size_str = "Folder" if item["is_dir"] else _fmt_size(int(item["size"]))
                mod_str = html.escape(item["modified"][:16].replace("T", " "))

                if item["is_dir"]:
                    folder_href = f"/?path={encoded_path}&media={urllib.parse.quote(media)}"
                    name_cell = (
                        f"<a class='item-link' href='{folder_href}'>{icon} <span>{safe_name}</span></a>"
                        f"<div class='mob-meta'>Folder</div>"
                    )
                    action_cell = f"<a class='btn-link' href='{folder_href}'>Open</a>"
                    cards_html.append(
                        f"<div class='grid-card'>"
                        f"<a class='thumb-box' href='{folder_href}'><span class='thumb-ico'>📁</span></a>"
                        f"<div class='card-body'><a class='card-title' href='{folder_href}'>{safe_name}</a>"
                        f"<div class='card-meta'>Folder</div>"
                        f"<div class='card-actions'><a class='btn-link full' href='{folder_href}'>Open Folder</a></div></div></div>"
                    )
                else:
                    dl_href = f"/download?path={encoded_path}"
                    pv_href = f"/preview?path={encoded_path}"
                    js_name = html.escape(item["name"], quote=True)
                    preview_link = (
                        f"<button type='button' class='btn-link' onclick=\"openPreview('{pv_href}','{mtype}','{dl_href}',this.dataset.name)\" data-name=\"{js_name}\">View</button> "
                        if mtype in {"photo", "video", "audio"}
                        else ""
                    )
                    name_cell = (
                        f"<a class='item-link' href='{dl_href}'>{icon} <span>{safe_name}</span></a>"
                        f"<div class='mob-meta mono'>{size_str} · {mod_str}</div>"
                    )
                    action_cell = f"{preview_link}<a class='btn-dl' href='{dl_href}'>Download</a>"

                    if mtype == "photo":
                        thumb = f"<button type='button' class='thumb-box thumb-btn' onclick=\"openPreview('{pv_href}','photo','{dl_href}',this.dataset.name)\" data-name=\"{js_name}\"><img loading='lazy' src='{pv_href}' alt='{safe_name}'></button>"
                    elif mtype == "video":
                        thumb = f"<button type='button' class='thumb-box thumb-btn' onclick=\"openPreview('{pv_href}','video','{dl_href}',this.dataset.name)\" data-name=\"{js_name}\"><span class='thumb-ico'>🎬</span><span class='thumb-tag'>VIDEO</span></button>"
                    elif mtype == "audio":
                        thumb = f"<button type='button' class='thumb-box thumb-btn' onclick=\"openPreview('{pv_href}','audio','{dl_href}',this.dataset.name)\" data-name=\"{js_name}\"><span class='thumb-ico'>🎵</span><span class='thumb-tag'>AUDIO</span></button>"
                    else:
                        thumb = f"<a class='thumb-box' href='{dl_href}'><span class='thumb-ico'>📄</span></a>"

                    cards_html.append(
                        f"<div class='grid-card'>{thumb}"
                        f"<div class='card-body'><div class='card-title' title='{safe_name}'>{safe_name}</div>"
                        f"<div class='card-meta mono'>{size_str}</div>"
                        f"<div class='card-actions'>{preview_link}<a class='btn-dl' href='{dl_href}'>Download</a></div></div></div>"
                    )

                rows_html.append(
                    f"<tr><td>{name_cell}</td>"
                    f"<td class='mono col-hide-mob'>{size_str}</td>"
                    f"<td class='mono col-hide-tab'>{mod_str}</td>"
                    f"<td style='text-align:right;white-space:nowrap'><div class='row-actions'>{action_cell}</div></td></tr>"
                )

            filter_links = []
            for key, label in (("all", "All Files"), ("photo", "Photos"), ("video", "Videos"), ("audio", "Audio")):
                active = "active" if media == key else ""
                filter_links.append(
                    f"<a class='tab {active}' href='/?path={urllib.parse.quote(path)}&media={key}&q={urllib.parse.quote(q)}'>{label}</a>"
                )

            upload_form = (
                f"""<form method="post" action="/upload" enctype="multipart/form-data" class="row upload-form" onsubmit="var b=this.querySelector('button');if(b){{b.disabled=true;b.textContent='Uploading...';}}">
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

            cfg = self.config_manager.get("servers", {}).get("http", {})
            logout_btn = "<a class='btn-link' href='/logout'>Sign Out</a>" if cfg.get("require_auth", True) else ""

            body = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>NetShare Pro — Shared Media & Files</title>
<style>
*{{box-sizing:border-box}}
body{{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#090d16;color:#e2e8f0;margin:0;line-height:1.5}}
.topbar{{position:sticky;top:0;z-index:20;background:rgba(11,16,27,0.92);backdrop-filter:blur(10px);border-bottom:1px solid rgba(148,163,184,0.14);padding:12px 16px}}
.wrap{{max-width:1600px;width:100%;margin:0 auto}}
.hdr{{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}}
h1{{font-size:1.12rem;margin:0}}
.sub{{font-size:.8rem;color:#94a3b8;margin-top:2px}}
.main{{padding:16px;display:flex;flex-direction:column;gap:14px}}
.crumbs{{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:.82rem;color:#94a3b8}}
.crumb{{color:#a5b4fc;font-weight:500;padding:4px 6px;border-radius:6px;background:rgba(99,102,241,0.1)}}
.crumb-sep{{color:#475569}}
.controls-row{{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}}
.tabs{{display:flex;gap:6px;flex-wrap:wrap}}
.tab,.view-btn{{padding:8px 14px;min-height:38px;display:inline-flex;align-items:center;border-radius:9px;background:#111827;border:1px solid rgba(148,163,184,0.16);color:#94a3b8;text-decoration:none;font-size:.82rem;font-weight:500;cursor:pointer}}
.tab.active,.view-btn.active{{background:#4f46e5;border-color:#4f46e5;color:#fff}}
.view-switch{{display:inline-flex;gap:4px}}
.bar{{display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;align-items:center}}
.row{{display:flex;gap:8px;flex-wrap:wrap;align-items:center}}
.search-form{{flex:1;min-width:240px}}
.search-form input[type="search"]{{flex:1;min-width:160px;max-width:420px}}
input,button{{padding:9px 13px;min-height:42px;border-radius:9px;border:1px solid rgba(148,163,184,0.22);background:#111827;color:#f8fafc;font-size:.88rem}}
button{{background:#4f46e5;border-color:#4f46e5;cursor:pointer;font-weight:600}}
button:disabled{{opacity:.6;cursor:not-allowed}}
a{{color:#a5b4fc;text-decoration:none}}
.mono{{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;font-size:.8rem}}
.btn-dl,.btn-link{{display:inline-flex;align-items:center;justify-content:center;padding:7px 12px;min-height:36px;border-radius:8px;font-size:.78rem;font-weight:600;border:0;cursor:pointer}}
.btn-dl{{background:#4f46e5;color:#fff}}
.btn-link{{background:#1e293b;color:#e2e8f0}}
.full{{width:100%}}
.row-actions{{display:inline-flex;gap:6px;align-items:center}}
.table-wrap{{overflow-x:auto;background:#111827;border:1px solid rgba(148,163,184,0.15);border-radius:12px}}
table{{width:100%;border-collapse:collapse}}
th,td{{padding:12px 14px;text-align:left;border-bottom:1px solid rgba(148,163,184,0.12);font-size:.88rem}}
th{{color:#94a3b8;font-size:.78rem;font-weight:600}}
tr:last-child td{{border-bottom:0}}
.item-link{{display:inline-flex;align-items:center;gap:8px;font-weight:500;word-break:break-word}}
.mob-meta{{display:none;color:#94a3b8;font-size:.74rem;margin-top:3px}}
.grid-wrap{{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:14px}}
.grid-card{{background:#111827;border:1px solid rgba(148,163,184,0.15);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}}
.thumb-box{{height:148px;background:#0b101b;display:flex;flex-direction:column;align-items:center;justify-content:center;position:relative;border:0;width:100%;padding:0;overflow:hidden}}
.thumb-btn{{cursor:pointer}}
.thumb-box img{{width:100%;height:100%;object-fit:cover;display:block}}
.thumb-ico{{font-size:2.4rem}}
.thumb-tag{{margin-top:6px;font-size:.68rem;font-weight:700;letter-spacing:.06em;color:#94a3b8}}
.card-body{{padding:12px;display:flex;flex-direction:column;gap:8px;flex:1}}
.card-title{{font-size:.84rem;font-weight:600;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.card-meta{{font-size:.76rem;color:#94a3b8}}
.card-actions{{margin-top:auto;display:flex;gap:6px}}
.card-actions .btn-dl,.card-actions .btn-link{{flex:1}}
.empty-box{{background:#111827;border:1px solid rgba(148,163,184,0.15);border-radius:12px;padding:32px 16px;text-align:center;color:#94a3b8;font-size:.88rem}}
.modal{{position:fixed;inset:0;z-index:50;background:rgba(2,6,23,0.88);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:16px}}
.modal.open{{display:flex}}
.modal-card{{width:100%;max-width:1100px;max-height:92vh;background:#111827;border:1px solid rgba(148,163,184,0.22);border-radius:14px;display:flex;flex-direction:column;overflow:hidden}}
.modal-hdr{{padding:12px 16px;border-bottom:1px solid rgba(148,163,184,0.15);display:flex;align-items:center;justify-content:space-between;gap:12px}}
.modal-title{{font-size:.9rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
.modal-body{{padding:16px;display:flex;align-items:center;justify-content:center;overflow:auto;background:#090d16;min-height:220px}}
.modal-body img,.modal-body video{{max-width:100%;max-height:72vh;border-radius:8px}}
.modal-body audio{{width:100%;max-width:520px}}
@media (min-width:1200px){{.main{{padding:22px 28px}}.topbar{{padding:14px 28px}}}}
@media (max-width:860px){{.col-hide-tab{{display:none}}}}
@media (max-width:640px){{
  .col-hide-mob{{display:none}}
  .mob-meta{{display:block}}
  .grid-wrap{{grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px}}
  .thumb-box{{height:120px}}
  .search-form{{width:100%}}
  .btn-dl,.btn-link{{min-height:40px;padding:8px 11px}}
}}
</style></head><body>
<header class="topbar"><div class="wrap hdr">
  <div>
    <h1>NetShare Pro · Shared Files &amp; Media</h1>
    <div class="sub">Signed in as <strong>{html.escape(username)}</strong> · {len(items)} items</div>
  </div>
  <div class="row">{f"<a class='btn-link' href='{parent_href}'>Up Folder</a>" if parent_href else ""}{logout_btn}</div>
</div></header>
<main class="wrap main">
  <div class="crumbs">{''.join(crumbs)}</div>
  <div class="controls-row">
    <div class="tabs">{''.join(filter_links)}</div>
    <div class="view-switch">
      <button type="button" id="viewListBtn" class="view-btn" onclick="setView('list')">List</button>
      <button type="button" id="viewGridBtn" class="view-btn" onclick="setView('grid')">Grid</button>
    </div>
  </div>
  <div class="bar">
    <form method="get" action="/" class="row search-form" onsubmit="var b=this.querySelector('button');if(b){{b.disabled=true;b.textContent='Searching...';}}">
      <input type="hidden" name="path" value="{html.escape(path)}"><input type="hidden" name="media" value="{html.escape(media)}">
      <input type="search" name="q" value="{html.escape(q)}" placeholder="Search photos, videos, files..."><button type="submit">Search</button>
    </form>
    {upload_form}
  </div>
  <div id="listView" class="table-wrap"><table><thead><tr><th>Name</th><th class="col-hide-mob">Size</th><th class="col-hide-tab">Modified</th><th style="text-align:right">Action</th></tr></thead>
  <tbody>{''.join(rows_html) or f'<tr><td colspan="4">{html.escape(empty_msg)}</td></tr>'}</tbody></table></div>
  <div id="gridView" class="grid-wrap" style="display:none">{''.join(cards_html) or f'<div class="empty-box" style="grid-column:1/-1">{html.escape(empty_msg)}</div>'}</div>
</main>
<div id="previewModal" class="modal" onclick="if(event.target===this)closePreview()">
  <div class="modal-card">
    <div class="modal-hdr">
      <div id="pvTitle" class="modal-title">Preview</div>
      <div class="row"><a id="pvDl" class="btn-dl" href="#">Download</a><button type="button" class="btn-link" onclick="closePreview()">Close</button></div>
    </div>
    <div id="pvBody" class="modal-body"></div>
  </div>
</div>
<script>
function setView(mode){{
  try{{localStorage.setItem('ns_share_view',mode);}}catch(e){{}}
  var isGrid=(mode==='grid');
  document.getElementById('listView').style.display=isGrid?'none':'block';
  document.getElementById('gridView').style.display=isGrid?'grid':'none';
  document.getElementById('viewGridBtn').classList.toggle('active',isGrid);
  document.getElementById('viewListBtn').classList.toggle('active',!isGrid);
}}
function openPreview(url,type,dlUrl,name){{
  var m=document.getElementById('previewModal'),b=document.getElementById('pvBody'),t=document.getElementById('pvTitle'),d=document.getElementById('pvDl');
  t.textContent=name||'Preview'; d.href=dlUrl; b.innerHTML='';
  if(type==='photo'){{var img=document.createElement('img');img.src=url;img.alt=name||'';b.appendChild(img);}}
  else if(type==='video'){{var v=document.createElement('video');v.src=url;v.controls=true;v.playsInline=true;v.autoplay=true;b.appendChild(v);}}
  else if(type==='audio'){{var a=document.createElement('audio');a.src=url;a.controls=true;a.autoplay=true;b.appendChild(a);}}
  m.classList.add('open');
}}
function closePreview(){{
  var m=document.getElementById('previewModal'),b=document.getElementById('pvBody');
  m.classList.remove('open'); b.innerHTML='';
}}
document.addEventListener('keydown',function(e){{if(e.key==='Escape')closePreview();}});
(function(){{
  var saved=null; try{{saved=localStorage.getItem('ns_share_view');}}catch(e){{}}
  var defaultMode=(saved==='grid'||saved==='list')?saved:({ 'True' if media in ('photo', 'video') else 'False' }?'grid':'list');
  setView(defaultMode);
}})();
</script></body></html>"""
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
            client_ip = get_client_ip()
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
            if bool(self.config_manager.get("visitor_read_only", True)) or (
                user_rec and user_rec.get("role") == "viewer"
            ):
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

            client_ip = get_client_ip()
            self.bandwidth.record_upload(len(content))
            self.history.log("HTTP", "upload", saved["name"], len(content), client_ip)
            self.db.log_access("http_upload", client_ip, username, saved["name"])
            return redirect(f"/?path={urllib.parse.quote(rel)}", code=303)

        return app

    def start(self, host: Optional[str] = None, port: Optional[int] = None) -> None:
        if self._running:
            return
        from cheroot import wsgi  # type: ignore
        from core.compat import patch_cheroot_socket_flush

        patch_cheroot_socket_flush()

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
