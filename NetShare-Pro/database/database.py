"""SQLite persistence layer for NetShare Pro."""

from __future__ import annotations

import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from config import DB_FILE


class Database:
    """Thread-safe SQLite wrapper for users, sessions, transfers, and bandwidth."""

    def __init__(self, db_path: Path = DB_FILE) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self.init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def init_schema(self) -> None:
        with self._lock, self.connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=FULL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'admin',
                    created_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    ip_address TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    expires_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS transfer_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    protocol TEXT NOT NULL,
                    direction TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    bytes_transferred INTEGER NOT NULL,
                    client_ip TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS access_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event TEXT NOT NULL,
                    username TEXT,
                    client_ip TEXT NOT NULL,
                    detail TEXT,
                    created_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS bandwidth_totals (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    total_uploaded INTEGER NOT NULL DEFAULT 0,
                    total_downloaded INTEGER NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL
                );

                INSERT OR IGNORE INTO bandwidth_totals (id, total_uploaded, total_downloaded, updated_at)
                VALUES (1, 0, 0, strftime('%s', 'now'));
                """
            )

    def get_user(self, username: str) -> Optional[Dict[str, Any]]:
        with self._lock, self.connect() as conn:
            row = conn.execute(
                "SELECT id, username, password_hash, role, created_at FROM users WHERE username = ?",
                (username,),
            ).fetchone()
            return dict(row) if row else None

    def list_users(self) -> List[Dict[str, Any]]:
        with self._lock, self.connect() as conn:
            rows = conn.execute(
                "SELECT id, username, role, created_at FROM users ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, username ASC"
            ).fetchall()
            return [dict(r) for r in rows]

    def count_admins(self) -> int:
        with self._lock, self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").fetchone()
            return int(row["cnt"]) if row else 0

    def has_any_user(self) -> bool:
        with self._lock, self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
            return bool(row and row["cnt"] > 0)

    def upsert_user(self, username: str, password_hash: str, role: str = "admin") -> None:
        now = time.time()
        with self._lock, self.connect() as conn:
            conn.execute(
                """
                INSERT INTO users (username, password_hash, role, created_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(username) DO UPDATE SET
                    password_hash = excluded.password_hash,
                    role = excluded.role
                """,
                (username, password_hash, role, now),
            )

    def delete_user(self, username: str) -> bool:
        with self._lock, self.connect() as conn:
            cur = conn.execute("DELETE FROM users WHERE username = ?", (username,))
            conn.execute("DELETE FROM sessions WHERE username = ?", (username,))
            return cur.rowcount > 0

    def create_session(self, token: str, username: str, ip_address: str, ttl_seconds: int) -> None:
        now = time.time()
        with self._lock, self.connect() as conn:
            conn.execute(
                "INSERT INTO sessions (token, username, ip_address, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
                (token, username, ip_address, now, now + ttl_seconds),
            )

    def get_session(self, token: str) -> Optional[Dict[str, Any]]:
        now = time.time()
        with self._lock, self.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            row = conn.execute(
                "SELECT token, username, ip_address, created_at, expires_at FROM sessions WHERE token = ?",
                (token,),
            ).fetchone()
            return dict(row) if row else None

    def delete_session(self, token: str) -> None:
        with self._lock, self.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))

    def record_transfer(
        self,
        protocol: str,
        direction: str,
        filename: str,
        bytes_transferred: int,
        client_ip: str,
        status: str = "completed",
    ) -> None:
        now = time.time()
        with self._lock, self.connect() as conn:
            conn.execute(
                """
                INSERT INTO transfer_history
                (protocol, direction, filename, bytes_transferred, client_ip, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (protocol, direction, filename, bytes_transferred, client_ip, status, now),
            )
            if direction == "upload":
                conn.execute(
                    "UPDATE bandwidth_totals SET total_uploaded = total_uploaded + ?, updated_at = ? WHERE id = 1",
                    (bytes_transferred, now),
                )
            elif direction == "download":
                conn.execute(
                    "UPDATE bandwidth_totals SET total_downloaded = total_downloaded + ?, updated_at = ? WHERE id = 1",
                    (bytes_transferred, now),
                )

    def list_transfers(self, limit: int = 100, protocol: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock, self.connect() as conn:
            if protocol and protocol.lower() != "all":
                rows = conn.execute(
                    "SELECT * FROM transfer_history WHERE protocol = ? ORDER BY created_at DESC LIMIT ?",
                    (protocol, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM transfer_history ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            return [dict(r) for r in rows]

    def get_bandwidth_totals(self) -> Dict[str, int]:
        with self._lock, self.connect() as conn:
            row = conn.execute(
                "SELECT total_uploaded, total_downloaded FROM bandwidth_totals WHERE id = 1"
            ).fetchone()
            if not row:
                return {"total_uploaded": 0, "total_downloaded": 0}
            return {
                "total_uploaded": int(row["total_uploaded"]),
                "total_downloaded": int(row["total_downloaded"]),
            }

    def log_access(self, event: str, client_ip: str, username: Optional[str] = None, detail: str = "") -> None:
        with self._lock, self.connect() as conn:
            conn.execute(
                "INSERT INTO access_logs (event, username, client_ip, detail, created_at) VALUES (?, ?, ?, ?, ?)",
                (event, username, client_ip, detail, time.time()),
            )

    def list_access_logs(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self._lock, self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM access_logs ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [dict(r) for r in rows]
