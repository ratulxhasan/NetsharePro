"""Confined file management operations inside the configured shared directory."""

from __future__ import annotations

import datetime as dt
import os
import shutil
from pathlib import Path
from typing import Any, Dict, List

from core.config_manager import ConfigManager
from core.security import resolve_safe_path


class FileManager:
    """Provides safe file browsing, upload, download, rename, delete, search, and folder creation."""

    def __init__(self, config_manager: ConfigManager) -> None:
        self.config_manager = config_manager

    @property
    def root(self) -> Path:
        return self.config_manager.get_shared_dir()

    def _entry_dict(self, item: Path) -> Dict[str, Any]:
        stat = item.stat()
        rel = item.relative_to(self.root).as_posix()
        return {
            "name": item.name,
            "path": rel,
            "is_dir": item.is_dir(),
            "size": 0 if item.is_dir() else stat.st_size,
            "modified": dt.datetime.fromtimestamp(stat.st_mtime, tz=dt.timezone.utc).isoformat(),
        }

    def list_dir(self, rel_path: str = "", search: str = "") -> List[Dict[str, Any]]:
        target = resolve_safe_path(self.root, rel_path)
        if not target.exists() or not target.is_dir():
            raise FileNotFoundError(f"Directory not found: {rel_path or '/'}")

        query = search.strip().lower()
        entries: List[Dict[str, Any]] = []
        if query:
            for item in target.rglob("*"):
                if query in item.name.lower():
                    entries.append(self._entry_dict(item))
        else:
            for item in target.iterdir():
                entries.append(self._entry_dict(item))

        entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
        return entries

    def create_folder(self, rel_parent: str, folder_name: str) -> Dict[str, Any]:
        clean_name = Path(folder_name).name.strip()
        if not clean_name or clean_name in {".", ".."}:
            raise ValueError("Invalid folder name.")
        parent = resolve_safe_path(self.root, rel_parent)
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
