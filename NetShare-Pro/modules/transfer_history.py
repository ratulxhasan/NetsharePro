"""Transfer history service backed by SQLite."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from database.database import Database


class TransferHistory:
    def __init__(self, db: Database) -> None:
        self.db = db

    def log(
        self,
        protocol: str,
        direction: str,
        filename: str,
        bytes_transferred: int,
        client_ip: str,
        status: str = "completed",
    ) -> None:
        self.db.record_transfer(protocol, direction, filename, bytes_transferred, client_ip, status)

    def list(self, limit: int = 100, protocol: Optional[str] = None) -> List[Dict[str, Any]]:
        return self.db.list_transfers(limit=limit, protocol=protocol)
