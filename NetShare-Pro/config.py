"""Configuration defaults and environment constants for NetShare Pro."""

from __future__ import annotations

import os
from pathlib import Path

APP_NAME = "NetShare Pro"
APP_TAGLINE = "Your Phone, Your Personal File Server."
APP_VERSION = "1.0.0"

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("NETSHARE_DATA_DIR", BASE_DIR / "data"))
LOGS_DIR = Path(os.environ.get("NETSHARE_LOGS_DIR", BASE_DIR / "logs"))
CONFIG_FILE = DATA_DIR / "config.json"
DB_FILE = DATA_DIR / "netshare.db"

SHARED_STORAGE_ROOT = Path.home() / "storage" / "shared"
DEFAULT_SHARED_DIR = Path(
    os.environ.get(
        "NETSHARE_SHARED_DIR",
        str(SHARED_STORAGE_ROOT / "NetShare"),
    )
)

STORAGE_PRESETS = {
    "netshare": str(SHARED_STORAGE_ROOT / "NetShare"),
    "all_shared": str(SHARED_STORAGE_ROOT),
    "dcim": str(SHARED_STORAGE_ROOT / "DCIM"),
    "pictures": str(SHARED_STORAGE_ROOT / "Pictures"),
    "movies": str(SHARED_STORAGE_ROOT / "Movies"),
    "download": str(SHARED_STORAGE_ROOT / "Download"),
}

DEFAULT_CONFIG = {
    "shared_dir": str(DEFAULT_SHARED_DIR),
    "allow_uploads": True,
    "visitor_read_only": True,
    "max_upload_mb": 250,
    "session_ttl_minutes": 120,
    "login_rate_limit_max": 5,
    "login_rate_limit_window_sec": 900,
    "servers": {
        "http": {
            "enabled": False,
            "host": "0.0.0.0",
            "port": 8080,
            "require_auth": True,
        },
        "ftp": {
            "enabled": False,
            "host": "0.0.0.0",
            "port": 2121,
            "passive_ports": [60000, 60100],
            "allow_anonymous": False,
            "lan_only": True,
        },
        "sftp": {
            "enabled": False,
            "host": "0.0.0.0",
            "port": 2222,
            "host_key_path": str(DATA_DIR / "ssh_host_ed25519_key"),
        },
        "webdav": {
            "enabled": False,
            "host": "0.0.0.0",
            "port": 8085,
            "require_auth": True,
        },
        "dashboard": {
            "enabled": True,
            "host": "127.0.0.1",
            "port": 8090,
        },
        "tunnel": {
            "enabled": False,
            "target_port": 8080,
            "default_off": True,
        },
    },
}
