"""QR Code generation helper (terminal ASCII & base64 PNG)."""

from __future__ import annotations

import base64
import io


def generate_qr_data_url(url: str) -> str:
    """Return a PNG data URL for Web UI display."""
    import qrcode  # type: ignore

    img = qrcode.make(url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def generate_qr_ascii(url: str) -> str:
    """Render an ASCII QR code suitable for Termux CLI terminals."""
    import qrcode  # type: ignore

    qr = qrcode.QRCode(border=1)
    qr.add_data(url)
    qr.make(fit=True)
    buf = io.StringIO()
    qr.print_ascii(out=buf, invert=True)
    return buf.getvalue()
