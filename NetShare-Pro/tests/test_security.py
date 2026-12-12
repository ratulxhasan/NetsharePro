import tempfile
import unittest
from pathlib import Path

from core.security import CSRFManager, RateLimiter, hash_password, resolve_safe_path, verify_password
from database.database import Database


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

    def test_persistent_database_users(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "netshare.db"
            db1 = Database(db_path)
            db1.upsert_user("admin", hash_password("admin1234"), "admin")
            db1.upsert_user("guest1", hash_password("guest1234"), "viewer")

            # Simulate restart with a fresh Database instance pointing to same SQLite file
            db2 = Database(db_path)
            users = db2.list_users()
            self.assertEqual([u["username"] for u in users], ["admin", "guest1"])
            guest = db2.get_user("guest1")
            self.assertIsNotNone(guest)
            self.assertEqual(guest["role"], "viewer")
            self.assertTrue(verify_password("guest1234", guest["password_hash"]))
            self.assertTrue(db2.delete_user("guest1"))
            self.assertIsNone(db2.get_user("guest1"))

    def test_tunnel_dns_timeout_diagnosis(self):
        from servers.tunnel import CloudflareQuickTunnel

        msg = CloudflareQuickTunnel._diagnose_error(
            [
                '2026-12-12T07:01:23Z ERR Failed to fetch features error="lookup cfd-features.argotunnel.com on 8.8.8.8:53: read udp 192.0.0.8:33432->8.8.8.8:53: i/o timeout"'
            ],
            "fallback",
        )
        self.assertIn("8.8.8.8:53", msg)
        self.assertIn("Wi-Fi Hotspot", msg)

    def test_cheroot_ebadf_flush_guard(self):
        import errno
        import types
        from core.compat import patch_cheroot_module

        class FakeSock:
            def fileno(self):
                return 12

        class FakeRaw:
            closed = False
            _sock = FakeSock()

        class DummyBufferedWriter:
            def __init__(self):
                self.raw = FakeRaw()
                self._write_buf = bytearray(b"HTTP/1.1 200 OK\r\n")

            def _flush_unlocked(self):
                raise OSError(errno.EBADF, "Bad file descriptor")

            def close(self):
                self._flush_unlocked()

        fake_mod = types.SimpleNamespace(BufferedWriter=DummyBufferedWriter)
        patch_cheroot_module(fake_mod)

        writer = DummyBufferedWriter()
        writer._flush_unlocked()
        self.assertEqual(len(writer._write_buf), 0)
        writer.close()


if __name__ == "__main__":
    unittest.main()
