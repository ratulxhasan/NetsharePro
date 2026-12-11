"""Core configuration manager for NetShare Pro."""

from __future__ import annotations

import copy
import json
import threading
from pathlib import Path
from typing import Any, Dict

from config import CONFIG_FILE, DEFAULT_CONFIG


def _deep_merge(base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
    merged = copy.deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


class ConfigManager:
    """Thread-safe JSON configuration store with default fallbacks."""

    def __init__(self, config_path: Path = CONFIG_FILE) -> None:
        self.config_path = Path(config_path)
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._config = self._load()

    def _load(self) -> Dict[str, Any]:
        if not self.config_path.exists():
            cfg = copy.deepcopy(DEFAULT_CONFIG)
            self._write_file(cfg)
            return cfg
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8"))
            return _deep_merge(DEFAULT_CONFIG, raw)
        except Exception:
            cfg = copy.deepcopy(DEFAULT_CONFIG)
            self._write_file(cfg)
            return cfg

    def _write_file(self, data: Dict[str, Any]) -> None:
        self.config_path.write_text(json.dumps(data, indent=2), encoding="utf-8")

    def get_all(self) -> Dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._config)

    def get(self, key: str, default: Any = None) -> Any:
        with self._lock:
            return copy.deepcopy(self._config.get(key, default))

    def update(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            self._config = _deep_merge(self._config, patch)
            self._write_file(self._config)
            return copy.deepcopy(self._config)

    def get_shared_dir(self) -> Path:
        path = Path(self.get("shared_dir")).expanduser().resolve()
        path.mkdir(parents=True, exist_ok=True)
        return path
