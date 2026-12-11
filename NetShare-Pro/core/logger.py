"""Structured logging utilities for NetShare Pro."""

from __future__ import annotations

import logging
from collections import deque
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Deque, List

from config import LOGS_DIR


class RingBufferHandler(logging.Handler):
    """Keeps the latest N formatted log lines in memory for CLI/Dashboard display."""

    def __init__(self, capacity: int = 300) -> None:
        super().__init__()
        self.records: Deque[str] = deque(maxlen=capacity)

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.records.append(self.format(record))
        except Exception:
            self.handleError(record)


_RING_HANDLER = RingBufferHandler()


def setup_logger(name: str = "netshare", log_dir: Path = LOGS_DIR) -> logging.Logger:
    log_dir.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger(name)
    if logger.handlers:
        return logger

    logger.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s", "%Y-%m-%d %H:%M:%S")

    file_handler = RotatingFileHandler(
        log_dir / "netshare.log",
        maxBytes=2 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    file_handler.setFormatter(fmt)
    _RING_HANDLER.setFormatter(fmt)

    logger.addHandler(file_handler)
    logger.addHandler(_RING_HANDLER)
    return logger


def get_recent_logs(limit: int = 100) -> List[str]:
    items = list(_RING_HANDLER.records)
    return items[-limit:]
