import tempfile
import unittest
from pathlib import Path

from core.security import CSRFManager, RateLimiter, hash_password, resolve_safe_path, verify_password


class TestSecurity(unittest.TestCase):
    def test_password_hashing_and_verification(self):
        hashed = hash_password("StrongPass!2026")
        self.assertTrue(hashed.startswith("scrypt$"))
        self.assertTrue(verify_password("StrongPass!2026", hashed))
        self.assertFalse(verify_password("WrongPass", hashed))

    def test_path_traversal_blocked(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            safe = resolve_safe_path(base, "docs/readme.txt")
            self.assertTrue(str(safe).startswith(str(base.resolve())))
            with self.assertRaises(PermissionError):
                resolve_safe_path(base, "../../etc/passwd")

    def test_rate_limiter_and_csrf(self):
        rl = RateLimiter(max_attempts=2, window_seconds=60)
        self.assertFalse(rl.is_limited("10.0.0.2")[0])
        rl.record_failure("10.0.0.2")
        rl.record_failure("10.0.0.2")
        self.assertTrue(rl.is_limited("10.0.0.2")[0])
        rl.reset("10.0.0.2")
        self.assertFalse(rl.is_limited("10.0.0.2")[0])

        csrf = CSRFManager(secret_key=b"test-secret")
        tok = csrf.create("sess123")
        self.assertTrue(csrf.verify("sess123", tok))
        self.assertFalse(csrf.verify("other_sess", tok))


if __name__ == "__main__":
    unittest.main()
