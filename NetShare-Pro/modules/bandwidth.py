"""Real-time bandwidth speed & session transfer statistics tracker."""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Deque, Dict, List

from database.database import Database


class BandwidthMonitor:
    """Tracks upload/download throughput and cumulative totals."""

    def __init__(self, db: Database) -> None:
        self.db = db
        self._lock = threading.Lock()
        self._session_uploaded = 0
        self._session_downloaded = 0
        self._window_uploaded = 0
        self._window_downloaded = 0
        self._last_tick = time.time()
        self._history: Deque[Dict[str, float]] = deque(maxlen=60)

    def record_upload(self, byte_count: int) -> None:
        with self._lock:
            self._session_uploaded += byte_count
            self._window_uploaded += byte_count

    def record_download(self, byte_count: int) -> None:
        with self._lock:
            self._session_downloaded += byte_count
            self._window_downloaded += byte_count

    def sample(self) -> Dict[str, object]:
        now = time.time()
        with self._lock:
            dt = max(0.5, now - self._last_tick)
            up_bps = self._window_uploaded / dt
            down_bps = self._window_downloaded / dt
            self._window_uploaded = 0
            self._window_downloaded = 0
            self._last_tick = now

            point = {
                "timestamp": now,
                "upload_bps": round(up_bps, 2),
                "download_bps": round(down_bps, 2),
            }
            self._history.append(point)
            totals = self.db.get_bandwidth_totals()
            return {
                "upload_bps": point["upload_bps"],
                "download_bps": point["download_bps"],
                "session_uploaded": self._session_uploaded,
                "session_downloaded": self._session_downloaded,
                "total_uploaded": totals["total_uploaded"],
                "total_downloaded": totals["total_downloaded"],
                "series": list(self._history),
            }
