"""Security helpers: password hashing, rate limiting, CSRF tokens, and path confinement."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Deque, Dict, Tuple


def hash_password(password: str, salt: bytes | None = None) -> str:
    """Hash password with scrypt and a random 16-byte salt."""
    if not password or len(password) < 4:
        raise ValueError("Password must be at least 4 characters long.")
    salt_bytes = salt or os.urandom(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt_bytes.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification against a stored scrypt hash."""
    try:
        algo, salt_hex, hash_hex = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt_bytes = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def generate_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def resolve_safe_path(base_dir: Path, requested_path: str) -> Path:
    """Resolve a user-supplied relative path safely inside base_dir."""
    base_resolved = base_dir.resolve()
    cleaned = (requested_path or "").lstrip("/\\")
    candidate = (base_resolved / cleaned).resolve()
    if candidate != base_resolved and not str(candidate).startswith(str(base_resolved) + os.sep):
        raise PermissionError("Path traversal outside shared directory is forbidden.")
    return candidate


class RateLimiter:
    """Sliding-window rate limiter keyed by client IP."""

    def __init__(self, max_attempts: int = 5, window_seconds: int = 900) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._attempts: Dict[str, Deque[float]] = defaultdict(deque)

    def _prune(self, key: str, now: float) -> Deque[float]:
        q = self._attempts[key]
        cutoff = now - self.window_seconds
        while q and q[0] <= cutoff:
            q.popleft()
        return q

    def is_limited(self, key: str) -> Tuple[bool, int]:
        now = time.time()
        q = self._prune(key, now)
        if len(q) >= self.max_attempts:
            retry_after = max(1, int(self.window_seconds - (now - q[0])))
            return True, retry_after
        return False, 0

    def record_failure(self, key: str) -> None:
        now = time.time()
        q = self._prune(key, now)
        q.append(now)

    def reset(self, key: str) -> None:
        self._attempts.pop(key, None)


class CSRFManager:
    """HMAC-signed CSRF tokens bound to a session token."""

    def __init__(self, secret_key: bytes | None = None) -> None:
        self._secret = secret_key or os.environ.get("NETSHARE_CSRF_SECRET", "").encode("utf-8") or os.urandom(32)

    def create(self, session_token: str) -> str:
        nonce = secrets.token_hex(12)
        msg = f"{session_token}:{nonce}".encode("utf-8")
        sig = hmac.new(self._secret, msg, hashlib.sha256).hexdigest()
        return f"{nonce}.{sig}"

    def verify(self, session_token: str, csrf_token: str) -> bool:
        try:
            nonce, sig = csrf_token.split(".", 1)
            msg = f"{session_token}:{nonce}".encode("utf-8")
            expected = hmac.new(self._secret, msg, hashlib.sha256).hexdigest()
            return hmac.compare_digest(sig, expected)
        except Exception:
            return False
