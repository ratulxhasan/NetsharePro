<div align="center">

# NetShare Pro

**Your Phone, Your Personal File Server.**

*Advanced Networking & Multi-Protocol File Sharing Suite for Android 16 ARM64 Termux (Non-Root)*

![Version](https://img.shields.io/badge/version-1.0.0-4f46e5?style=for-the-badge)
![Python](https://img.shields.io/badge/python-3.11%2B-3b82f6?style=for-the-badge&logo=python&logoColor=white)
![Platform](https://img.shields.io/badge/Android%2016-ARM64%20Termux-7c3aed?style=for-the-badge&logo=android&logoColor=white)
![Root](https://img.shields.io/badge/Root-Not%20Required-16a34a?style=for-the-badge)
![License](https://img.shields.io/badge/license-MIT-0f172a?style=for-the-badge)

[Termux Setup](#1-termux-setup--installation) • [Tools Usage Guide](#2-complete-tools-usage-guide) • [Protocol Matrix](#3-protocol-matrix) • [Public Access](#4-public-internet-access-cloudflare-quick-tunnel) • [Security](#5-security-architecture) • [Project Structure](#6-project-structure)

</div>

---

## Overview

**NetShare Pro** turns any non-root Android device running **Termux (ARM64)** into a complete, multi-protocol file server and network diagnostics workstation. Share files seamlessly across your local Wi-Fi network via **FTP**, **SFTP**, **HTTP**, or **WebDAV**, or expose authenticated browser file sharing over **HTTPS** using **Cloudflare Quick Tunnel** — with **no custom domain, no VPS, and no root access required**.

Repository: **[https://github.com/ratulxhasan/NetsharePro](https://github.com/ratulxhasan/NetsharePro)**

---

## 1. Termux Setup & Installation

### Step 1: Install Termux (F-Droid Recommended)
1. Download and install **Termux** from [F-Droid](https://f-droid.org/en/packages/com.termux/) (avoid outdated Play Store builds).
2. Open Termux on your Android 16 ARM64 device.

### Step 2: Update Packages & Grant Storage Permission
Run these commands in Termux:

```bash
pkg update -y && pkg upgrade -y
pkg install -y git python openssh cloudflared iproute2
termux-setup-storage
```
> When Android prompts **"Allow Termux to access photos, media, and files on your device?"**, tap **Allow**.

### Step 3: Clone the Repository & Run Installer

```bash
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro
[ -d NetShare-Pro ] && cd NetShare-Pro
chmod +x install.sh uninstall.sh
./install.sh
```

What `install.sh` automatically sets up:
1. Checks Termux & ARM64 (`aarch64`) environment
2. Installs required Termux packages (`python`, `openssh`, `cloudflared`, `iproute2`)
3. Creates a Python virtual environment (`.venv`) and installs all `requirements.txt` packages
4. Creates your default shared folder: `~/storage/shared/NetShare`
5. Initializes `data/config.json` and SQLite database `data/netshare.db`
6. Registers global commands: `netshare` and `netshare-uninstall`

### Step 4: First-Run Launch & Admin Setup

```bash
netshare
```

On first launch, NetShare Pro asks you to create an **Administrator username** (default: `admin`) and **password** (hashed securely with `scrypt`). Once created, you will see the 14-option Interactive CLI Menu:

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

## 2. Complete Tools Usage Guide

### 1. FTP Server (LAN File Transfer)
- **Purpose**: Fast file transfers over local Wi-Fi using standard FTP clients (FileZilla, Solid Explorer, Windows Explorer).
- **How to use**:
  1. Select option **`1`** in the CLI (or **FTP Server** in the Web Dashboard).
  2. Type `port` to customize the port (default `2121`, non-root safe) or `start` to launch.
  3. Connect from another device on the same Wi-Fi using:
     ```text
     Host: ftp://<your-phone-local-ip>:2121
     Username / Password: <your NetShare admin credentials>
     ```
- **Security Note**: Plain FTP is strictly restricted to LAN usage and is never exposed over Public Tunnel.

---

### 2. SFTP Server (Encrypted SSH Transfer)
- **Purpose**: End-to-end encrypted file transfer over SSH (`Paramiko`).
- **How to use**:
  1. Select option **`2`** → `start` (default port `2222`).
  2. Connect from Linux, macOS, Windows PowerShell, or Termux on another device:
     ```bash
     sftp -P 2222 admin@<your-phone-local-ip>
     ```
  3. Inside `sftp>`, use `ls`, `get filename`, and `put filename` to download or upload files safely inside the confined shared folder.

---

### 3. HTTP File Sharing Server (Browser + QR Code)
- **Purpose**: Share files with any phone, tablet, or PC browser without installing an app.
- **How to use**:
  1. Select option **`3`** → `start` (default port `8080`).
  2. NetShare Pro prints your local URL (`http://<local-ip>:8080`) and renders an **ASCII QR Code** directly in Termux.
  3. Scan the QR code from another phone or open the URL in a browser, sign in with your username/password, and browse, search, upload, or download files.

---

### 4. WebDAV Server (Mount Phone Storage as a Network Drive)
- **Purpose**: Access your phone's shared folder directly as a mounted drive on Windows, macOS, or Linux.
- **How to use**:
  1. Select option **`4`** → `start` (default port `8085`).
  2. Mount from your computer:
     - **macOS Finder**: Press `Cmd + K` → enter `http://<local-ip>:8085` → sign in.
     - **Windows Explorer**: *Map Network Drive* → enter `http://<local-ip>:8085` → sign in.
     - **Android**: Use Solid Explorer / MixPlorer → Add WebDAV storage.

---

### 5. Public Internet Access (Cloudflare Quick Tunnel)
- **Purpose**: Access your shared files from **Mobile Data** or anywhere outside your Wi-Fi without port forwarding, a domain, or a VPS.
- **How to use**:
  1. Select option **`5`** → `start`.
  2. NetShare Pro binds the HTTP File Server strictly to `127.0.0.1:8080` and launches `cloudflared tunnel --url http://127.0.0.1:8080`.
  3. Wait a few seconds for your temporary HTTPS URL:
     ```text
     https://random-name.trycloudflare.com
     ```
  4. Open the URL (or scan its QR code) from any remote network and log in with your username and password.
  5. Choose `stop` in option `5` when finished to close public access immediately.

---

### 6. File Manager
- **Purpose**: Manage files directly inside `~/storage/shared/NetShare` from CLI or Dashboard.
- **How to use**:
  - Select option **`6`** → choose `list` (browse files/sizes), `mkdir` (create folder), or `delete` (remove file/folder).
  - In the Web Dashboard → **File Manager**, you can also drag/upload files, search by filename, rename, and download.
  - All operations are confined to your shared directory; path traversal (`../`) is blocked.

---

### 7. Network Monitor
- **Purpose**: View your phone's active network state on non-root Android.
- **How to use**:
  - Select option **`7`** to inspect:
    - **Primary Local IP** (for sharing URLs with LAN devices)
    - **Default Gateway**
    - **DNS Servers**
    - **Active Network Interfaces** (`wlan0`, `rmnet`, `lo`)
    - **Authorized Local Client Activity** (clients that authenticated to your servers)

---

### 8. Network Analyzer
- **Purpose**: Run non-root network diagnostics and inspect `.pcap` packet captures.
- **How to use** (select option **`8`** and pick a tool):
  - `dns` — Resolve IPv4/IPv6 addresses and DNS lookup latency for any domain.
  - `ping` — Check reachability and ICMP round-trip time to a host.
  - `headers` — Fetch HTTP response status and headers for any public `http://` or `https://` URL.
  - `ssl` — Inspect TLS version, cipher suite, issuer, subject, and expiration dates of an HTTPS server.
  - `tcp` — Test whether a specific TCP port is open on a target host (`host` + `port`).
  - `pcap` — Parse any standard `.pcap` packet capture file (packet count, TCP/UDP/ICMP breakdown, source/destination IPs) without root privileges.

---

### 9. Bandwidth Monitor
- **Purpose**: Monitor live upload/download throughput and cumulative data transferred.
- **How to use**:
  - Select option **`9`** (or **Bandwidth Monitor** in the Dashboard) to view real-time upload/download speed (`B/s`, `KB/s`, `MB/s`), current session usage, and all-time SQLite totals.

---

### 10. Transfer History
- **Purpose**: Audit every upload and download across HTTP, FTP, WebDAV, and Dashboard.
- **How to use**:
  - Select option **`10`** to view recent transfers with protocol, direction (`upload`/`download`), filename, byte size, client IP, and timestamp.

---

### 11. Web Dashboard
- **Purpose**: Manage all servers, files, diagnostics, and logs from a responsive Dark UI in your browser.
- **How to use**:
  1. Select option **`11`** in the CLI.
  2. Open **`http://127.0.0.1:8090`** in your phone's browser (Chrome / Firefox).
  3. Sign in with your NetShare Pro admin credentials.
  4. Use the sidebar to switch between **Overview**, **File Manager**, **FTP/SFTP/HTTP/WebDAV**, **Public Access**, **Network Monitor**, **Network Analyzer**, **Bandwidth**, **Transfer History**, and **Settings**.

---

### 12. Settings
- **Purpose**: Customize storage location, upload rules, and security limits.
- **How to use**:
  - Select option **`12`** to change:
    - **Shared Directory** (default: `~/storage/shared/NetShare`)
    - **Max Upload Size (MB)** (default: `250 MB`)
    - **Allow File Uploads** (`Yes` / `No`)

---

### 13. Server Manager
- **Purpose**: Control all servers together and inspect live system logs.
- **How to use**:
  - Select option **`13`** and choose:
    - `status` — View running state and port of every service
    - `start-all` — Launch HTTP, FTP, SFTP, and WebDAV together
    - `stop-all` — Stop all servers and any active Cloudflare tunnel
    - `logs` — View recent rotating server logs

---

### Uninstall (Safe Cleanup)

```bash
netshare-uninstall
```
Removes the `netshare` commands and `.venv` environment while **preserving** your shared files (`~/storage/shared/NetShare`) and configuration (`data/`).

---

## 3. Protocol Matrix

| Service | Engine | Default Port | Public Tunnel | Auth |
| :--- | :--- | :---: | :---: | :--- |
| **HTTP File Sharing** | `FastAPI` + `Uvicorn` | `8080` | Supported (HTTPS) | scrypt + Rate Limit |
| **FTP Server** | `pyftpdlib` | `2121` | LAN Only | scrypt (No Anonymous) |
| **SFTP Server** | `Paramiko` (SSH2) | `2222` | LAN Only | scrypt over SSH |
| **WebDAV Server** | `WsgiDAV` + `Cheroot` | `8085` | LAN Only | HTTP Basic Auth |
| **Web Dashboard** | `FastAPI` + `Jinja2` | `8090` | Localhost Only | Session + CSRF + Rate Limit |

---

## 4. Public Internet Access (Cloudflare Quick Tunnel)

```text
Remote Device (HTTPS)
   └──▶ https://random-name.trycloudflare.com
           └──▶ Cloudflare Quick Tunnel
                   └──▶ 127.0.0.1:8080 (Authenticated HTTP File Server)
                           └──▶ ~/storage/shared/NetShare
```

> **Important**: Public Access is **OFF by default**. FTP, SFTP, WebDAV, and the Admin Dashboard are never exposed to Cloudflare Quick Tunnel.

---

## 5. Security Architecture

- **Strong Password Hashing**: `scrypt` (`N=16384, r=8, p=1`) with per-user random salt and constant-time verification.
- **Session & Brute-Force Protection**: Expiring session tokens, HMAC-signed CSRF tokens, and login rate limiting (`5 failed attempts / 15 min`).
- **Path Confinement**: Strict `resolve_safe_path` checks block directory traversal outside the shared folder.
- **SSRF Guards**: External HTTP Header and SSL checks block loopback, private, and link-local IP ranges.
- **Zero Secrets in Repository**: Credentials, SQLite databases, SSH host keys, and logs are excluded via `.gitignore`.

---

## 6. Project Structure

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

## Running Unit Tests

```bash
cd NetShare-Pro
PYTHONPATH=. python3 -m unittest discover -s tests -t . -v
```

---

## License

Released under the [MIT License](LICENSE).
