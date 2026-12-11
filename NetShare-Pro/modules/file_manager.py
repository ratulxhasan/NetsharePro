"""Confined file management operations inside the configured shared directory."""

from __future__ import annotations

import datetime as dt
import mimetypes
import os
import shutil
from pathlib import Path
from typing import Any, Dict, List

from core.config_manager import ConfigManager
from core.security import resolve_safe_path

_PHOTO_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".bmp", ".avif"}
_VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".3gp", ".m4v"}
_AUDIO_EXTS = {".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac", ".opus"}
_PRIORITY_MEDIA_DIRS = ("DCIM", "Pictures", "Movies", "Download", "Music", "Documents")


def classify_media(filename: str, is_dir: bool) -> str:
    if is_dir:
        return "folder"
    ext = Path(filename).suffix.lower()
    if ext in _PHOTO_EXTS:
        return "photo"
    if ext in _VIDEO_EXTS:
        return "video"
    if ext in _AUDIO_EXTS:
        return "audio"
    return "document"


class FileManager:
    """Provides safe file browsing, upload, download, rename, delete, search, and folder creation."""

    def __init__(self, config_manager: ConfigManager) -> None:
        self.config_manager = config_manager

    @property
    def root(self) -> Path:
        return self.config_manager.get_shared_dir()

    def get_storage_diagnostics(self) -> Dict[str, Any]:
        root = self.root
        exists = root.exists()
        readable = os.access(root, os.R_OK) if exists else False
        entries_count = 0
        if exists and readable:
            try:
                for _ in root.iterdir():
                    entries_count += 1
                    if entries_count >= 1:
                        break
            except (PermissionError, OSError):
                readable = False

        is_android = Path("/data/data/com.termux").exists() or bool(os.environ.get("TERMUX_VERSION"))
        termux_shared = Path.home() / "storage" / "shared"
        hint = ""
        if is_android and (not exists or not readable or entries_count == 0):
            if str(root).endswith("/NetShare"):
                hint = "Currently pointing to the NetShare subfolder. Switch to 'All Phone Storage' or 'DCIM' in Settings to see all photos and videos."
            elif not termux_shared.exists() and not Path("/sdcard").exists():
                hint = "Termux storage is not linked yet. Run 'termux-setup-storage' in Termux and allow storage access."
            else:
                hint = "Directory appears empty or blocked by Android 11-16 Scoped Storage. Grant Termux 'Allow management of all files' in Android Settings -> Apps -> Termux -> Permissions, then tap Refresh."

        return {
            "shared_dir": str(root),
            "exists": exists,
            "readable": readable,
            "is_empty": entries_count == 0,
            "is_android": is_android,
            "hint": hint,
        }

    def _entry_dict(self, item: Path) -> Dict[str, Any]:
        stat = item.stat()
        rel = item.relative_to(self.root).as_posix()
        is_dir = item.is_dir()
        mime, _ = mimetypes.guess_type(item.name)
        return {
            "name": item.name,
            "path": rel,
            "is_dir": is_dir,
            "size": 0 if is_dir else stat.st_size,
            "media_type": classify_media(item.name, is_dir),
            "mime": mime or "application/octet-stream",
            "modified": dt.datetime.fromtimestamp(stat.st_mtime, tz=dt.timezone.utc).isoformat(),
        }

    def list_dir(self, rel_path: str = "", search: str = "", media_filter: str = "all") -> List[Dict[str, Any]]:
        target = resolve_safe_path(self.root, rel_path)
        if not target.exists() or not target.is_dir():
            return []

        query = search.strip().lower()
        m_filter = (media_filter or "all").strip().lower()
        entries: List[Dict[str, Any]] = []

        if query or m_filter in {"photo", "video", "audio"}:
            stack = [target]
            while stack and len(entries) < 500:
                cur = stack.pop()
                try:
                    children = list(cur.iterdir())
                except (PermissionError, OSError):
                    continue

                # Prioritize user media folders first (since stack.pop() pops from the end)
                children.sort(
                    key=lambda p: (
                        p.name in _PRIORITY_MEDIA_DIRS,
                        p.name.lower(),
                    )
                )

                for item in children:
                    # Skip Android scoped-storage system folder and hidden cache directories (.thumbnails, .Trash, etc.)
                    if item.name == "Android" and item.parent == self.root:
                        continue
                    if item.name.startswith("."):
                        continue
                    try:
                        is_dir = item.is_dir()
                        if is_dir:
                            stack.append(item)
                        if query and query not in item.name.lower():
                            continue
                        if m_filter != "all":
                            if is_dir or classify_media(item.name, False) != m_filter:
                                continue
                        entries.append(self._entry_dict(item))
                    except (PermissionError, OSError):
                        continue
        else:
            try:
                children = list(target.iterdir())
            except PermissionError as exc:
                raise PermissionError("Permission denied on this Android directory. Grant Termux 'All files access' in Android Settings.") from exc
            for item in children:
                try:
                    entries.append(self._entry_dict(item))
                except (PermissionError, OSError):
                    continue

        entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
        return entries

    def create_folder(self, rel_parent: str, folder_name: str) -> Dict[str, Any]:
        clean_name = Path(folder_name).name.strip()
        if not clean_name or clean_name in {".", ".."}:
            raise ValueError("Invalid folder name.")
        resolve_safe_path(self.root, rel_parent)
        target = resolve_safe_path(self.root, f"{rel_parent}/{clean_name}" if rel_parent else clean_name)
        target.mkdir(parents=True, exist_ok=True)
        return self._entry_dict(target)

    def save_upload(self, rel_dir: str, filename: str, content: bytes) -> Dict[str, Any]:
        if not self.config_manager.get("allow_uploads", True):
            raise PermissionError("Uploads are disabled in settings.")
        max_bytes = int(self.config_manager.get("max_upload_mb", 250)) * 1024 * 1024
        if len(content) > max_bytes:
            raise ValueError(f"File exceeds upload limit of {self.config_manager.get('max_upload_mb')} MB.")

        safe_name = os.path.basename(filename).strip()
        if not safe_name or safe_name in {".", ".."}:
            raise ValueError("Invalid filename.")

        dest_dir = resolve_safe_path(self.root, rel_dir)
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_file = resolve_safe_path(self.root, f"{rel_dir}/{safe_name}" if rel_dir else safe_name)
        dest_file.write_bytes(content)
        return self._entry_dict(dest_file)

    def get_file_path(self, rel_path: str) -> Path:
        target = resolve_safe_path(self.root, rel_path)
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"File not found: {rel_path}")
        return target

    def rename(self, rel_path: str, new_name: str) -> Dict[str, Any]:
        clean_new = os.path.basename(new_name).strip()
        if not clean_new or clean_new in {".", ".."}:
            raise ValueError("Invalid target name.")
        source = resolve_safe_path(self.root, rel_path)
        if not source.exists():
            raise FileNotFoundError(f"Path not found: {rel_path}")
        parent_rel = source.parent.relative_to(self.root).as_posix()
        dest_rel = clean_new if parent_rel == "." else f"{parent_rel}/{clean_new}"
        dest = resolve_safe_path(self.root, dest_rel)
        source.rename(dest)
        return self._entry_dict(dest)

    def delete(self, rel_path: str) -> None:
        target = resolve_safe_path(self.root, rel_path)
        if target == self.root:
            raise PermissionError("Cannot delete root shared directory.")
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {rel_path}")
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()
