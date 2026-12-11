"""QR Code generation helper (terminal ASCII & data URL without requiring Pillow)."""

from __future__ import annotations

import base64
import io


def generate_qr_data_url(url: str) -> str:
    """Return a PNG data URL if Pillow is available, otherwise pure-Python SVG data URL."""
    import qrcode  # type: ignore

    try:
        img = qrcode.make(url)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/png;base64,{encoded}"
    except Exception:
        from qrcode.image.svg import SvgPathImage  # type: ignore

        img = qrcode.make(url, image_factory=SvgPathImage)
        buf = io.BytesIO()
        img.save(buf)
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/svg+xml;base64,{encoded}"


def generate_qr_ascii(url: str) -> str:
    """Render an ASCII QR code suitable for Termux CLI terminals."""
    import qrcode  # type: ignore

    qr = qrcode.QRCode(border=1)
    qr.add_data(url)
    qr.make(fit=True)
    buf = io.StringIO()
    qr.print_ascii(out=buf, invert=True)
    return buf.getvalue()
