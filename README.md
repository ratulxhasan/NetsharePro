<div align="center">

<img src="docs/banner.svg" alt="NetShare Pro Banner" width="100%" />

[![Version](https://img.shields.io/badge/Version-1.0.0-4f46e5?style=for-the-badge)](https://github.com/ratulxhasan/NetsharePro)
[![Android Termux](https://img.shields.io/badge/Android%2016-Termux%20ARM64-7c3aed?style=for-the-badge&logo=android&logoColor=white)](#-1-termux-android-setup)
[![PC & VPS](https://img.shields.io/badge/PC%20%26%20VPS-Linux%20%7C%20macOS%20%7C%20WSL-0ea5e9?style=for-the-badge&logo=linux&logoColor=white)](#-4-pc--cloud-vps-deployment-guide)
[![Root](https://img.shields.io/badge/Root-Not%20Required-16a34a?style=for-the-badge)](#-security-architecture)
[![License](https://img.shields.io/badge/License-MIT-0f172a?style=for-the-badge)](NetShare-Pro/LICENSE)

<p>
  <a href="#-smart-feature-matrix">Features</a> •
  <a href="#-1-termux-android-setup">Termux Setup</a> •
  <a href="#-2-mobile-data-to-wi-fi-hotspot-fallback">Hotspot Mode</a> •
  <a href="#-3-user-access--visitor-portal">User Access</a> •
  <a href="#-4-pc--cloud-vps-deployment-guide">PC &amp; VPS</a> •
  <a href="#-5-complete-tools--cli-reference">Tools Guide</a> •
  <a href="#-security-architecture">Security</a>
</p>

</div>

---

## 🌐 Architecture Overview

**NetShare Pro** turns any non-root **Android 16 Termux phone**, **Linux/macOS/Windows WSL PC**, or **Cloud VPS** into an authenticated, multi-protocol file sharing server and network diagnostics workstation.

```mermaid
flowchart LR
    V["Remote / LAN Client<br/>Browser · FileZilla · WebDAV · SFTP"] -->|"LAN / Wi-Fi Hotspot (Zero Internet Required)"| S
    V -->|"Public HTTPS (Cloudflare Quick Tunnel)"| CF["*.trycloudflare.com"]
    CF -->|"HTTP/2 IPv4 Origin (127.0.0.1:8080)"| HTTP["HTTP Media Portal (/login)"]
    subgraph S["NetShare Pro Server Core"]
        HTTP
        FTP["FTP (:2121 LAN Only)"]
        SFTP["SFTP (:2222 Encrypted)"]
        DAV["WebDAV (:8085 Network Drive)"]
        DASH["Admin Dashboard (:8090 Localhost)"]
    end
    S --> DB[("SQLite DB (scrypt Users & Logs)")]
    S --> FS["Shared Storage<br/>~/storage/shared · DCIM · Custom Dir"]
```

---

## ⚡ Smart Feature Matrix

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <h3>📱 Multi-Protocol Sharing Engine</h3>
      <p>Run <strong>HTTP</strong>, <strong>FTP</strong>, <strong>SFTP</strong>, and <strong>WebDAV</strong> simultaneously with configurable non-root ports and per-protocol authentication.</p>
      <code>:8080 HTTP</code> · <code>:2121 FTP</code> · <code>:2222 SFTP</code> · <code>:8085 WebDAV</code>
    </td>
    <td width="50%" valign="top">
      <h3>🖼️ Visitor Media &amp; Download Portal</h3>
      <p>Clean dark web portal with <strong>Photos</strong>, <strong>Videos</strong>, <strong>Audio</strong>, and <strong>All Files</strong> tabs, inline media preview, search, and a read-only lock—visitors cannot access Admin File Manager controls.</p>
      <code>/login</code> · <code>/preview</code> · <code>/download</code>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔐 Persistent Role-Based Users</h3>
      <p>Create specific accounts (<strong>Visitor</strong>, <strong>Standard User</strong>, or <strong>Admin</strong>) saved permanently in SQLite (<code>data/netshare.db</code>) across Termux and VPS restarts.</p>
      <code>scrypt Auth</code> · <code>SQLite WAL</code> · <code>Role Isolation</code>
    </td>
    <td width="50%" valign="top">
      <h3>🌍 Public HTTPS &amp; Hotspot LAN</h3>
      <p>Share globally via <strong>Cloudflare Quick Tunnel</strong> (no domain or VPS required) or offline across local devices over <strong>Wi-Fi / Mobile Hotspot</strong> with auto-detected IP &amp; QR code.</p>
      <code>trycloudflare.com</code> · <code>Hotspot 192.168.x.x</code>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🩺 Non-Root Network Analyzer</h3>
      <p>Built-in diagnostics without root: <strong>DNS Lookup</strong>, <strong>Ping</strong>, <strong>HTTP Headers</strong>, <strong>SSL Inspector</strong>, <strong>TCP Port Probe</strong>, and offline <strong>PCAP Analyzer</strong>.</p>
      <code>DNS</code> · <code>SSL</code> · <code>TCP</code> · <code>PCAP</code>
    </td>
    <td width="50%" valign="top">
      <h3>📊 Live Dashboard &amp; Dual Runtime</h3>
      <p>Manage every server from the 14-option <strong>Rich CLI</strong>, the local <strong>Flask Web Dashboard</strong>, or the <strong>React + Express Control Center</strong>.</p>
      <code>CLI (netshare)</code> · <code>Flask :8090</code> · <code>Node :3000</code>
    </td>
  </tr>
</table>

---

## 📱 1. Termux (Android) Setup

### Step 1 — Install Termux & Grant Storage Permission
Install **Termux** from [F-Droid](https://f-droid.org/en/packages/com.termux/), then run:

```bash
pkg update -y && pkg upgrade -y
pkg install -y git python openssh cloudflared iproute2
termux-setup-storage
```

> [!IMPORTANT]
> **Android 11–16 Storage Permission (Required to share Photos & Videos):**
> 1. Tap **Allow** on the `termux-setup-storage` popup.
> 2. Open **Android Settings → Apps → Termux → Permissions → Files / All files access** and enable **"Allow management of all files"**.
> 3. If folders previously appeared empty before linking Termux storage, reset the storage link once:
>    ```bash
>    rm -rf ~/storage && termux-setup-storage
>    ```

### Step 2 — Clone & Run Automated Installer

```bash
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro
[ -d NetShare-Pro ] && cd NetShare-Pro
chmod +x install.sh uninstall.sh
./install.sh
```

> To update an existing installation without losing saved users or settings:
> ```bash
> cd ~/NetsharePro && git pull
> ```

### Step 3 — Launch NetShare Pro

```bash
netshare
```

On first run, create your primary **Administrator** username and password (stored securely in `data/netshare.db` with `scrypt`). Choose **Option `11`** to launch the **Web Dashboard** at `http://127.0.0.1:8090`.

---

## 📶 2. Mobile Data to Wi-Fi Hotspot Fallback

> [!WARNING]
> **If Public Access (`trycloudflare.com`) fails or stalls on Mobile Cellular Data, turn on Wi-Fi Hotspot!**
> Mobile SIM carriers frequently enforce strict CGNAT, block UDP/QUIC tunnels, or throttle tunnel DNS resolution. Whenever Public Access cannot connect over cellular data, switch immediately to **Wi-Fi Hotspot Mode**.

### ⚡ High-Speed Sharing via Phone Wi-Fi Hotspot (Zero Internet Needed)
1. Enable **Wi-Fi Hotspot** on your host phone (or connect both devices to the same Wi-Fi router).
2. Connect the receiving phone, tablet, or laptop to that Hotspot.
3. In **NetShare Pro**, start **`HTTP` (`3`)**, **`FTP` (`1`)**, **`SFTP` (`2`)**, or **`WebDAV` (`4`)**.
4. NetShare Pro automatically detects active Hotspot and Wi-Fi interfaces (`ap0`, `wlan0`, `swlan0`, `rndis0`) and prints the ready-to-use IP URL (e.g., `http://192.168.43.1:8080`) alongside a scannable **QR Code**.
5. Visitors scan the QR code or open the link in any browser to stream and download files at full local Wi-Fi speed with **zero mobile data consumption**.

<details>
<summary><strong>🌍 When &amp; How to Use Public Internet Access (Cloudflare Quick Tunnel)</strong></summary>

1. When sharing with a remote device outside your Wi-Fi range over stable Wi-Fi or unrestricted mobile data, run **Option `5` (`Public Internet Access`) → `start`**.
2. NetShare Pro launches `cloudflared` with `--protocol http2 --edge-ip-version 4` targeting `127.0.0.1:8080`, verifies edge registration + DNS readiness, and outputs your temporary HTTPS URL (`https://random-name.trycloudflare.com`) + QR code.
3. Run **`stop`** in Option `5` when finished to close remote access immediately.

</details>

---

## 👥 3. User Access & Visitor Portal

NetShare Pro cleanly separates **Administrator management** from **Visitor file downloads**:

| Role | Admin Dashboard (`:8090` / `:3000`) | HTTP Portal (`:8080` / `/share`) | FTP (`:2121`) & SFTP (`:2222`) | Persistence |
| :--- | :---: | :---: | :---: | :---: |
| **Administrator (`admin`)** | Full Access | Browse + Upload (if enabled) | Full Read / Write | Saved in `data/netshare.db` |
| **Standard User (`user`)** | Blocked (`403`) | Browse + Upload (unless read-only) | Read / Write | Saved in `data/netshare.db` |
| **Visitor (`viewer`)** | Blocked (`403`) | **Download &amp; Preview Only** | **Read-Only (`elr`)** | Saved in `data/netshare.db` |

### Creating Specific Login Accounts
- **Web Dashboard:** Open **Settings → Create Access User**, enter `Username`, `Password`, pick a role (`Visitor`, `Standard User`, or `Administrator`), and click **Save User to Database**.
- **Termux CLI:** Select **Option `12` (`Settings`) → `users` → `add`**.
- **1-Click Storage Presets:** In **Settings**, switch instantly between **All Phone Storage (`~/storage/shared`)**, **DCIM (Camera)**, **Pictures**, **Movies**, **Downloads**, or **NetShare Folder**.

---

## 🖥️ 4. PC & Cloud VPS Deployment Guide

NetShare Pro supports **3 system architectures & deployment modes** across Desktop PCs and Cloud VPS servers:

| Deployment Type | Engine | Ideal Use Case | Default Access |
| :--- | :--- | :--- | :--- |
| **Type A: Local PC Python Suite** | Python `Flask` + `pyftpdlib` + `Paramiko` | Linux, macOS, and Windows WSL2 local workstation sharing | CLI (`main.py`) + `:8090` |
| **Type B: Cloud VPS Production Mode** | Python Engine + `systemd` / `UFW` / `cloudflared` | 24/7 always-on private cloud media &amp; transfer server | VPS Public IP or Custom Domain |
| **Type C: Full-Stack Web Suite** | `Node.js` + `Express` + `React` + `Vite` | Modern browser-first control center (`server.ts`) | Web UI on `:3000` + `/share` |

### Type A — Local PC Setup (Linux / macOS / Windows WSL2)

```bash
# 1. Install prerequisites (Ubuntu / Debian / WSL2)
sudo apt update && sudo apt install -y git python3 python3-venv python3-pip iproute2

# 2. Clone and create virtual environment
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro/NetShare-Pro
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 3. Point to any PC folder or external drive and launch
export NETSHARE_SHARED_DIR="$HOME/SharedFiles"
python3 main.py
```

---

### Type B — Cloud VPS Deployment (Ubuntu / Debian VPS)

You can operate NetShare Pro on a VPS using **two production patterns**:

#### Mode B1: Direct VPS Public IP + Firewall + `systemd` Background Service
1. **Open protocol ports in UFW** (keep Admin Dashboard `8090` bound strictly to `127.0.0.1` and access it over SSH):
   ```bash
   sudo ufw allow 8080/tcp          # HTTP Visitor Media & Download Portal
   sudo ufw allow 2121/tcp          # FTP Control Channel
   sudo ufw allow 60000:60100/tcp   # FTP Passive Data Ports
   sudo ufw allow 2222/tcp          # SFTP Encrypted SSH File Transfer
   sudo ufw allow 8085/tcp          # WebDAV Remote Network Drive
   ```
2. **Run continuously via `systemd`** so services survive SSH disconnects and server reboots:

<details>
<summary><strong>📄 Click to view <code>systemd</code> Service &amp; SSH Dashboard Tunnel Configuration</strong></summary>

Create `/etc/systemd/system/netshare-pro.service`:

```ini
[Unit]
Description=NetShare Pro Multi-Protocol File Server
After=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/NetsharePro/NetShare-Pro
Environment="NETSHARE_SHARED_DIR=/home/ubuntu/shared_files"
ExecStart=/home/ubuntu/NetsharePro/NetShare-Pro/.venv/bin/python3 -c "\
from core.config_manager import ConfigManager; \
from database.database import Database; \
from modules.file_manager import FileManager; \
from modules.bandwidth import BandwidthMonitor; \
from modules.transfer_history import TransferHistory; \
from modules.network_monitor import NetworkMonitor; \
from core.server_manager import ServerManager; \
from dashboard.app import DashboardService; \
import time; \
cfg = ConfigManager(); db = Database(); fm = FileManager(cfg); \
bw = BandwidthMonitor(db); hist = TransferHistory(db); nm = NetworkMonitor(db); \
sm = ServerManager(cfg, db, fm, bw, hist); \
dash = DashboardService(cfg, db, sm, fm, nm, bw, hist); \
dash.start(host='127.0.0.1', port=8090); sm.start_all(); \
[time.sleep(60) for _ in iter(int, 1)]"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now netshare-pro
```

Access the Admin Dashboard securely from your PC via SSH port forwarding:
```bash
ssh -L 8090:127.0.0.1:8090 ubuntu@your-vps-ip
# Then open http://127.0.0.1:8090 in your browser
```

</details>

#### Mode B2: Zero-Port VPS Mode (Cloudflare Tunnel + Custom Domain)
- Requires **zero open inbound firewall ports** (`8080` stays bound to `127.0.0.1`).
- Install `cloudflared` on your VPS and start **Quick Tunnel** for temporary HTTPS links, or link a permanent Cloudflare Named Tunnel (`cloudflared tunnel route dns`) to serve your files behind your own HTTPS domain.

---

### Type C — Full-Stack Web Control Center (Node.js + Express + React)

Deploy the modern browser-first control center on **PC or VPS** (port `3000`):

```bash
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro
npm install
npm run build

export NETSHARE_SHARED_DIR="$HOME/SharedFiles"
npm start
```

- **Admin Dashboard:** `http://<host-ip>:3000/`
- **Visitor Share Portal:** `http://<host-ip>:3000/share`
- **WebDAV Endpoint:** `http://<host-ip>:3000/webdav`
- For production VPS uptime, manage with `pm2 start npm --name netshare-web -- start` behind an Nginx HTTPS reverse proxy.

---

## 🛠️ 5. Complete Tools & CLI Reference

<details>
<summary><strong>Click to expand all 14 CLI Options &amp; Protocol Endpoints</strong></summary>

| Option | Tool | Default Port / Mode | Usage Summary |
| :---: | :--- | :---: | :--- |
| **`1`** | **FTP Server** | `2121` (LAN Only) | Connect via FileZilla / Solid Explorer (`ftp://<ip>:2121`). Viewers get read-only `elr`. |
| **`2`** | **SFTP Server** | `2222` (Encrypted) | Connect via `sftp -P 2222 user@<ip>`. Confined inside shared directory. |
| **`3`** | **HTTP File Sharing** | `8080` (Browser + QR) | Visitor login portal (`/login`), `Photos`/`Videos`/`Audio` tabs, inline View &amp; Download. |
| **`4`** | **WebDAV Server** | `8085` (Network Drive) | Mount in macOS Finder (`Cmd+K`), Windows Map Network Drive, or Android clients. |
| **`5`** | **Public Access** | HTTPS (`trycloudflare`) | Launches `cloudflared` HTTP/2 IPv4 tunnel to `:8080`. Authenticated visitor access only. |
| **`6`** | **File Manager** | Confined FS | List, create folders, delete, and inspect Android storage permission status. |
| **`7`** | **Network Monitor** | Non-root Inspection | Displays Wi-Fi, Hotspot (`ap0`/`wlan0`), USB Tether IPv4s, Gateway, and DNS servers. |
| **`8`** | **Network Analyzer** | Diagnostics | `dns`, `ping`, `headers`, `ssl`, `tcp`, and offline `.pcap` capture analyzer. |
| **`9`** | **Bandwidth Monitor** | Live Telemetry | Real-time upload/download `B/s`, session totals, and all-time SQLite totals. |
| **`10`** | **Transfer History** | Audit Log | Lists transfers with protocol, direction, filename, byte size, client IP, and timestamp. |
| **`11`** | **Web Dashboard** | `127.0.0.1:8090` | Full responsive dark UI for managing servers, files, users, diagnostics, and logs. |
| **`12`** | **Settings** | Storage &amp; Users | Apply storage presets (`All Phone Storage`, `DCIM`, etc.) and add/delete access users. |
| **`13`** | **Server Manager** | Batch Control | Run `status`, `start-all`, `stop-all`, and view rotating `logs`. |
| **`14`** | **Exit / Uninstall** | `netshare-uninstall` | Stops services cleanly or uninstalls `.venv` while preserving `data/` and shared files. |

</details>

---

## 🔒 Security Architecture

- **`scrypt` Password Hashing:** Every admin and share user password is salted and hashed (`N=16384, r=8, p=1`) with constant-time verification.
- **Role-Based Isolation:** `viewer` and `user` accounts can sign in to `/login`, `/share`, FTP, SFTP, and WebDAV, and are rejected (`403`) on Admin Dashboard endpoints.
- **Public Tunnel Isolation:** Cloudflare Quick Tunnel routes strictly to the visitor HTTP portal — FTP, SFTP, WebDAV, and the Admin Dashboard are never exposed publicly.
- **Cloudflare Real-IP Rate Limiting:** Reads `CF-Connecting-IP` / `X-Forwarded-For` behind `cloudflared` (`5 failed attempts / 15 min`) so one visitor's failed login never blocks others.
- **Path Confinement & SSRF Guards:** Every file operation enforces `resolve_safe_path`; external HTTP Header and SSL probes block private/loopback SSRF targets.

---

## 🧪 Unit Tests & License

```bash
cd NetShare-Pro
PYTHONPATH=. python3 -m unittest discover -s tests -t . -v
```

Released under the [MIT License](NetShare-Pro/LICENSE).
