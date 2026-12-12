"""Runtime compatibility patches for Python 3.13 / 3.14 on Android Termux."""

from __future__ import annotations

import errno


def _is_closed_sock_error(exc: OSError) -> bool:
    return exc.errno in (
        errno.EBADF,
        errno.EPIPE,
        errno.ECONNRESET,
        errno.ENOTCONN,
        getattr(errno, "ESHUTDOWN", errno.EPIPE),
    )


def _clear_writer_buf(writer) -> None:
    buf = getattr(writer, "_write_buf", None)
    if buf is not None and hasattr(buf, "clear"):
        buf.clear()


def _is_raw_closed(writer) -> bool:
    raw = getattr(writer, "raw", None)
    if raw is None or getattr(raw, "closed", False):
        return True
    sock = getattr(raw, "_sock", None)
    if sock is not None:
        try:
            if sock.fileno() == -1:
                return True
        except Exception:
            return True
    return False


def patch_cheroot_socket_flush() -> None:
    """Prevent Cheroot's socket writer from raising EBADF during Python 3.14 IOBase.__del__ cleanup."""
    try:
        from cheroot import makefile as cheroot_makefile  # type: ignore
    except Exception:
        return

    patch_cheroot_module(cheroot_makefile)


def patch_cheroot_module(cheroot_makefile) -> None:
    """Apply EBADF-safe flush/close guards to Cheroot's makefile writer classes."""
    for obj in list(vars(cheroot_makefile).values()):
        if not isinstance(obj, type):
            continue
        if "_flush_unlocked" not in obj.__dict__ and "close" not in obj.__dict__:
            continue
        if getattr(obj, "_netshare_py314_patched", False):
            continue

        if "_flush_unlocked" in obj.__dict__:
            orig_flush = obj.__dict__["_flush_unlocked"]

            def _make_safe_flush(fn):
                def _safe_flush_unlocked(self, *args, **kwargs):
                    if _is_raw_closed(self):
                        _clear_writer_buf(self)
                        return
                    try:
                        return fn(self, *args, **kwargs)
                    except OSError as exc:
                        if _is_closed_sock_error(exc):
                            _clear_writer_buf(self)
                            return
                        raise

                return _safe_flush_unlocked

            obj._flush_unlocked = _make_safe_flush(orig_flush)

        if "close" in obj.__dict__:
            orig_close = obj.__dict__["close"]

            def _make_safe_close(fn):
                def _safe_close(self, *args, **kwargs):
                    try:
                        return fn(self, *args, **kwargs)
                    except OSError as exc:
                        if _is_closed_sock_error(exc):
                            _clear_writer_buf(self)
                            return
                        raise

                return _safe_close

            obj.close = _make_safe_close(orig_close)

        obj._netshare_py314_patched = True
