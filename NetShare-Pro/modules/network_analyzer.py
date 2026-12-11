"""Network diagnostic tools: DNS, Ping, HTTP Headers, SSL Cert, TCP Connect, and PCAP parser."""

from __future__ import annotations

import ipaddress
import re
import socket
import ssl
import struct
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List

_HOSTNAME_RE = re.compile(r"^[a-zA-Z0-9.-]{1,253}$")


def _validate_target_host(host: str) -> str:
    clean = host.strip()
    if not clean or not _HOSTNAME_RE.match(clean):
        raise ValueError("Invalid hostname or IP address.")
    return clean


def _is_blocked_ssrf_ip(host: str) -> bool:
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
    except ValueError:
        try:
            resolved = socket.gethostbyname(host)
            ip = ipaddress.ip_address(resolved)
            return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
        except OSError:
            return False


class NetworkAnalyzer:
    """Safe, non-root network diagnostics and PCAP capture analyzer."""

    @staticmethod
    def dns_lookup(domain: str) -> Dict[str, Any]:
        target = _validate_target_host(domain)
        start = time.perf_counter()
        infos = socket.getaddrinfo(target, None)
        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
        ipv4 = sorted({info[4][0] for info in infos if info[0] == socket.AF_INET})
        ipv6 = sorted({info[4][0] for info in infos if info[0] == socket.AF_INET6})
        return {
            "domain": target,
            "ipv4": ipv4,
            "ipv6": ipv6,
            "latency_ms": elapsed_ms,
        }

    @staticmethod
    def ping(host: str, count: int = 4) -> Dict[str, Any]:
        target = _validate_target_host(host)
        bounded_count = max(1, min(int(count), 6))
        try:
            proc = subprocess.run(
                ["ping", "-c", str(bounded_count), "-W", "2", target],
                capture_output=True,
                text=True,
                timeout=12,
                check=False,
            )
            return {
                "host": target,
                "reachable": proc.returncode == 0,
                "output": proc.stdout.strip() or proc.stderr.strip(),
            }
        except FileNotFoundError:
            return {"host": target, "reachable": False, "output": "ping binary not installed."}

    @staticmethod
    def check_http_headers(url: str) -> Dict[str, Any]:
        parsed = urllib.parse.urlparse(url.strip())
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("URL must start with http:// or https://")
        if _is_blocked_ssrf_ip(parsed.hostname):
            raise PermissionError("Private, loopback, and link-local hosts are blocked for HTTP header checks.")

        req = urllib.request.Request(url.strip(), method="HEAD", headers={"User-Agent": "NetSharePro/1.0"})
        start = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=6) as resp:
                elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
                return {
                    "url": url.strip(),
                    "status": resp.status,
                    "latency_ms": elapsed_ms,
                    "headers": dict(resp.headers.items()),
                }
        except urllib.error.HTTPError as err:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            return {
                "url": url.strip(),
                "status": err.code,
                "latency_ms": elapsed_ms,
                "headers": dict(err.headers.items()),
            }

    @staticmethod
    def inspect_ssl(host: str, port: int = 443) -> Dict[str, Any]:
        target = _validate_target_host(host)
        if _is_blocked_ssrf_ip(target):
            raise PermissionError("Private or loopback hosts are blocked for SSL inspection.")
        ctx = ssl.create_default_context()
        with socket.create_connection((target, int(port)), timeout=5) as sock:
            with ctx.wrap_socket(sock, server_hostname=target) as ssock:
                cert = ssock.getpeercert()
                cipher = ssock.cipher()
                return {
                    "host": target,
                    "port": int(port),
                    "protocol": ssock.version(),
                    "cipher": cipher[0] if cipher else None,
                    "subject": dict(x[0] for x in cert.get("subject", ())),
                    "issuer": dict(x[0] for x in cert.get("issuer", ())),
                    "not_before": cert.get("notBefore"),
                    "not_after": cert.get("notAfter"),
                }

    @staticmethod
    def tcp_connect_test(host: str, port: int) -> Dict[str, Any]:
        target = _validate_target_host(host)
        port_num = int(port)
        if not (1 <= port_num <= 65535):
            raise ValueError("Port must be between 1 and 65535.")
        start = time.perf_counter()
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(4.0)
        try:
            err = sock.connect_ex((target, port_num))
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            return {
                "host": target,
                "port": port_num,
                "open": err == 0,
                "latency_ms": elapsed_ms,
            }
        finally:
            sock.close()

    @staticmethod
    def analyze_pcap(pcap_path: Path) -> Dict[str, Any]:
        """Parse standard libpcap (.pcap) binary capture files without root privileges."""
        data = pcap_path.read_bytes()
        if len(data) < 24:
            raise ValueError("File too small to be a valid PCAP capture.")

        magic = data[:4]
        if magic == b"\xd4\xc3\xb2\xa1":
            endian = "<"
        elif magic == b"\xa1\xb2\xc3\xd4":
            endian = ">"
        else:
            raise ValueError("Unsupported capture format; expected standard libpcap (.pcap).")

        _, ver_major, ver_minor, _, _, snaplen, network = struct.unpack(endian + "IHHiIII", data[:24])
        offset = 24
        packet_count = 0
        total_bytes = 0
        protocols: Dict[str, int] = {"TCP": 0, "UDP": 0, "ICMP": 0, "Other": 0}
        sample_packets: List[Dict[str, Any]] = []

        while offset + 16 <= len(data):
            ts_sec, ts_usec, incl_len, orig_len = struct.unpack(endian + "IIII", data[offset : offset + 16])
            offset += 16
            if offset + incl_len > len(data):
                break
            pkt = data[offset : offset + incl_len]
            offset += incl_len
            packet_count += 1
            total_bytes += orig_len

            proto_name = "Other"
            src_ip = "-"
            dst_ip = "-"
            # Ethernet + IPv4 basic decode (linktype 1)
            if network == 1 and len(pkt) >= 34 and pkt[12:14] == b"\x08\x00":
                ip_proto = pkt[23]
                src_ip = ".".join(str(b) for b in pkt[26:30])
                dst_ip = ".".join(str(b) for b in pkt[30:34])
                if ip_proto == 6:
                    proto_name = "TCP"
                elif ip_proto == 17:
                    proto_name = "UDP"
                elif ip_proto == 1:
                    proto_name = "ICMP"
            protocols[proto_name] = protocols.get(proto_name, 0) + 1
            if len(sample_packets) < 25:
                sample_packets.append(
                    {
                        "index": packet_count,
                        "timestamp": f"{ts_sec}.{ts_usec:06d}",
                        "length": orig_len,
                        "protocol": proto_name,
                        "src": src_ip,
                        "dst": dst_ip,
                    }
                )

        return {
            "version": f"{ver_major}.{ver_minor}",
            "snaplen": snaplen,
            "link_type": network,
            "packet_count": packet_count,
            "total_bytes": total_bytes,
            "protocols": protocols,
            "sample_packets": sample_packets,
        }
