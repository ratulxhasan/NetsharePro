<div align="center">

# NetShare Pro

**Your Phone, Your Personal File Server.**

*Advanced Networking & Multi-Protocol File Sharing Suite for Android 16 ARM64 Termux (Non-Root)*

![Version](https://img.shields.io/badge/version-1.0.0-4f46e5?style=for-the-badge)
![Python](https://img.shields.io/badge/python-3.11%2B-3b82f6?style=for-the-badge&logo=python&logoColor=white)
![Platform](https://img.shields.io/badge/Android%2016-ARM64%20Termux-7c3aed?style=for-the-badge&logo=android&logoColor=white)
![Root](https://img.shields.io/badge/Root-Not%20Required-16a34a?style=for-the-badge)
![License](https://img.shields.io/badge/license-MIT-0f172a?style=for-the-badge)

[Features](#core-features) • [Protocol Matrix](#protocol-matrix) • [Quick Install](#quick-install-termux) • [CLI Menu](#interactive-cli-menu) • [Public Access](#public-internet-access) • [Security](#security-architecture) • [Project Structure](#project-structure)

</div>

---

## Overview

**NetShare Pro** turns any non-root Android device running **Termux (ARM64)** into a complete, multi-protocol file server and network diagnostics workstation. Share files seamlessly across your local Wi-Fi network via **FTP**, **SFTP**, **HTTP**, or **WebDAV**, or expose authenticated browser file sharing over **HTTPS** using **Cloudflare Quick Tunnel** — with **no custom domain, no VPS, and no root access required**.

---

## Core Features

- **Multi-Protocol File Sharing**: Start, stop, restart, and configure **FTP**, **SFTP**, **HTTP**, and **WebDAV** servers independently or together from one unified manager.
- **Public HTTPS Access (Zero Domain / Zero VPS)**: Built-in **Cloudflare Quick Tunnel** (`cloudflared`) generates temporary `https://*.trycloudflare.com` URLs bound strictly to localhost HTTP sharing.
- **Confined File Manager**: Browse, upload, download, rename, delete, search, and organize folders inside `~/storage/shared/NetShare` (or any configured folder) with strict path-traversal protection.
- **Modern Dark Web Dashboard**: Authenticated FastAPI dashboard featuring server controls, live transfer bandwidth charts, transfer history, QR code access, and settings management.
- **Interactive Rich CLI**: Clean 14-option terminal interface built with `Rich` for headless or SSH Termux control.
- **LAN Network Monitor & Diagnostics**: Inspect local IP, gateway, DNS servers, network interfaces, authorized client activity, plus DNS lookup, Ping, HTTP Header check, SSL certificate inspection, TCP port probe, and non-root `.pcap` capture file analysis.
- **Bandwidth & Transfer History**: SQLite-backed tracking for upload/download speeds, session totals, cumulative bytes, and per-protocol transfer logs.

---

## Protocol Matrix

| Service | Library / Engine | Default Port | Public Tunnel | Primary Use Case |
| :--- | :--- | :---: | :---: | :--- |
| **HTTP File Sharing** | `FastAPI` + `Uvicorn` | `8080` | Supported (HTTPS) | Mobile/desktop browser file manager & QR sharing |
| **FTP Server** | `pyftpdlib` | `2121` | LAN Only | FileZilla, Solid Explorer, local Wi-Fi transfers |
| **SFTP Server** | `Paramiko` (SSH2) | `2222` | LAN Only | Encrypted SSH file transfers (`sftp -P 2222`) |
| **WebDAV Server** | `WsgiDAV` + `Cheroot` | `8085` | LAN Only | Mount as a drive on Windows, macOS Finder, Linux |
| **Web Dashboard** | `FastAPI` + `Jinja2` | `8090` | Localhost Only | Authenticated server control & live telemetry |

---

## Quick Install (Termux)

### Prerequisites
- Android device (ARM64 / `aarch64`, tested for Android 16)
- [Termux](https://f-droid.org/packages/com.termux/) (non-root)

### Installation

```bash
pkg update && pkg upgrade -y
pkg install -y git python

git clone https://github.com/your-username/NetShare-Pro.git
cd NetShare-Pro
chmod +x install.sh uninstall.sh
./install.sh
```

The installer automatically:
1. Verifies the Termux & ARM64 environment
2. Installs required packages (`python`, `openssh`, `cloudflared`, `iproute2`)
3. Creates a Python virtual environment (`.venv`) and installs dependencies
4. Requests Termux shared storage permission (`termux-setup-storage`)
5. Initializes `data/config.json` and the SQLite database (`data/netshare.db`)
6. Registers the `netshare` and `netshare-uninstall` commands

### Launch & Uninstall

```bash
# Start NetShare Pro interactive CLI
netshare

# Uninstall commands & virtual environment (preserves your shared files & config)
netshare-uninstall
```

---

## Interactive CLI Menu

```text
╭──────────────────────────────────────────╮
│ NETSHARE PRO v1.0.0                      │
│ Your Phone, Your Personal File Server.   │
╰──────────────────────────────────────────╯
  1.  FTP Server
  2.  SFTP Server
  3.  HTTP File Sharing
  4.  WebDAV Server
  5.  Public Internet Access
  6.  File Manager
  7.  Network Monitor
  8.  Network Analyzer
  9.  Bandwidth Monitor
  10. Transfer History
  11. Web Dashboard
  12. Settings
  13. Server Manager
  14. Exit
```

---

## Public Internet Access

NetShare Pro uses **Cloudflare Quick Tunnel** to provide temporary encrypted **HTTPS** access from mobile data or external networks without port forwarding, a VPS, or a custom domain:

```text
Remote Device (HTTPS)
   └──▶ https://random-name.trycloudflare.com
           └──▶ Cloudflare Quick Tunnel
                   └──▶ 127.0.0.1:8080 (Authenticated HTTP File Server)
                           └──▶ ~/storage/shared/NetShare
```

> **Strict Exposure Boundary**: Plain FTP, SFTP, WebDAV, and the Admin Dashboard are **never** exposed over the public tunnel. Public access is **OFF by default** and stops immediately when the tunnel is closed.

---

## Security Architecture

- **Strong Password Hashing**: User passwords are salted and hashed with `scrypt` (`N=16384, r=8, p=1`) and verified in constant time.
- **Session & Rate-Limit Protection**: Expiring session tokens, HMAC-signed CSRF tokens, and sliding-window login rate limiting (`5 attempts / 15 min`).
- **Path Traversal Prevention**: All file operations normalize and confine resolved paths strictly inside the configured shared directory.
- **Upload Controls**: Configurable upload toggle and maximum upload file size enforcement.
- **Zero Secrets in Git**: Database files, keys, `.env`, and runtime logs are excluded via `.gitignore`.
- **Non-Root Design**: Built for Android non-root Termux; packet inspection works on user-supplied `.pcap` files instead of requiring privileged raw socket capture.

---

## Project Structure

```text
NetShare-Pro/
├── main.py                     # Rich interactive CLI entrypoint
├── config.py                   # Default paths, ports, and policy constants
├── requirements.txt            # Python 3 dependencies
├── install.sh                  # Termux ARM64 automated installer
├── uninstall.sh                # Safe uninstaller (keeps user data/config)
├── README.md
├── LICENSE
├── .gitignore
├── core/
│   ├── config_manager.py       # Thread-safe JSON configuration manager
│   ├── logger.py               # Rotating file + ring-buffer logging
│   ├── network.py              # Non-root IP, gateway, DNS, and interface discovery
│   ├── security.py             # scrypt hashing, rate limiter, CSRF, path confinement
│   └── server_manager.py       # Unified lifecycle control for all servers
├── servers/
│   ├── ftp_server.py           # pyftpdlib FTP server (LAN only)
│   ├── sftp_server.py          # Paramiko encrypted SFTP server
│   ├── http_server.py          # FastAPI + Uvicorn HTTP file sharing server
│   ├── webdav_server.py        # WsgiDAV + Cheroot WebDAV server
│   └── tunnel.py               # Cloudflare Quick Tunnel process manager
├── dashboard/
│   ├── app.py                  # Authenticated FastAPI Web Dashboard
│   ├── templates/              # Jinja2 HTML templates
│   └── static/                 # Dark UI CSS & client JavaScript
├── modules/
│   ├── file_manager.py         # Confined file operations & search
│   ├── network_monitor.py      # LAN & authorized client monitoring
│   ├── network_analyzer.py     # DNS, Ping, HTTP Headers, SSL, TCP, PCAP parser
│   ├── bandwidth.py            # Live throughput & session counters
│   ├── transfer_history.py     # SQLite transfer audit history
│   └── qr_generator.py         # PNG & terminal ASCII QR code generator
├── database/
│   └── database.py             # Thread-safe SQLite persistence layer
└── tests/
    ├── test_security.py
    ├── test_file_manager.py
    └── test_network_analyzer.py
```

---

## Running Tests

```bash
cd NetShare-Pro
PYTHONPATH=. python3 -m unittest discover -s tests -t . -v
```

---

## License

Released under the [MIT License](LICENSE).
