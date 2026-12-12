<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:090d16,50:312e81,100:4f46e5&height=210&section=header&text=NetShare%20Pro&fontSize=54&fontColor=ffffff&animation=fadeIn&fontAlignY=38&desc=Your%20Phone,%20PC%20%26%20VPS%20Personal%20Multi-Protocol%20File%20Server&descAlignY=60&descSize=16" alt="NetShare Pro Banner" width="100%" />

[![Version](https://img.shields.io/badge/Version-1.0.0-4f46e5?style=for-the-badge)](https://github.com/ratulxhasan/NetsharePro)
[![Android Termux](https://img.shields.io/badge/Android%2016-Termux%20ARM64-7c3aed?style=for-the-badge&logo=android&logoColor=white)](#-1-termux-android-setup)
[![PC & VPS](https://img.shields.io/badge/PC%20%26%20VPS-Linux%20%7C%20macOS%20%7C%20WSL-0ea5e9?style=for-the-badge&logo=linux&logoColor=white)](#-4-pc--cloud-vps-deployment-guide)
[![Root](https://img.shields.io/badge/Root-Not%20Required-16a34a?style=for-the-badge)](#-security-architecture)
[![License](https://img.shields.io/badge/License-MIT-0f172a?style=for-the-badge)](NetShare-Pro/LICENSE)

<p>
  <a href="#-smart-feature-matrix">Features</a> •
  <a href="#-1-termux-android-setup">Termux Setup</a> •
  <a href="#-2-mobile-data-to-wi-fi-hotspot-guide">Hotspot Guide</a> •
  <a href="#-3-user-access--visitor-portal">User Access</a> •
  <a href="#-4-pc--cloud-vps-deployment-guide">PC &amp; VPS</a> •
  <a href="#-5-complete-tools--cli-reference">Tools Guide</a> •
  <a href="#-security-architecture">Security</a>
</p>

</div>

---

## 🌐 Architecture Overview

**NetShare Pro** transforms an **Android 16 Termux device (non-root)**, a **Linux/macOS/Windows WSL PC**, or a **Cloud VPS** into an authenticated, multi-protocol file server and real-time network diagnostics suite.

```mermaid
flowchart LR
    V["Remote / LAN Client<br/>Browser · FileZilla · WebDAV · SFTP"] -->|"LAN / Wi-Fi Hotspot (No Internet Needed)"| S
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
      <p>Run <strong>HTTP</strong>, <strong>FTP</strong>, <strong>SFTP</strong>, and <strong>WebDAV</strong> simultaneously with customizable non-root ports and per-protocol authentication.</p>
      <code>:8080 HTTP</code> · <code>:2121 FTP</code> · <code>:2222 SFTP</code> · <code>:8085 WebDAV</code>
    </td>
    <td width="50%" valign="top">
      <h3>🖼️ Visitor Media &amp; Download Portal</h3>
      <p>Clean dark web portal with <strong>Photos</strong>, <strong>Videos</strong>, <strong>Audio</strong>, and <strong>All Files</strong> tabs, inline preview, search, and read-only lock—visitors cannot access your Admin File Manager.</p>
      <code>/login</code> · <code>/preview</code> · <code>/download</code>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔐 Persistent Role-Based Users</h3>
      <p>Create specific accounts (<strong>Visitor</strong>, <strong>Standard User</strong>, or <strong>Admin</strong>) saved permanently in Termux/VPS SQLite (<code>data/netshare.db</code>) across restarts.</p>
      <code>scrypt Auth</code> · <code>SQLite WAL</code> · <code>Role Isolation</code>
    </td>
    <td width="50%" valign="top">
      <h3>🌍 Public HTTPS &amp; Hotspot LAN</h3>
      <p>Share globally via <strong>Cloudflare Quick Tunnel</strong> (no domain/VPS needed) or offline across devices over <strong>Wi-Fi / Mobile Hotspot</strong> with auto-detected IP &amp; QR code.</p>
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
      <p>Control everything from the 14-option <strong>Rich CLI</strong>, local <strong>Flask Web Dashboard</strong>, or the <strong>React + Express Full-Stack Control Center</strong>.</p>
      <code>CLI (netshare)</code> · <code>Flask :8090</code> · <code>Node :3000</code>
    </td>
  </tr>
</table>

---

## 📱 1. Termux (Android) Setup

### Step 1 — Install Termux & Grant Storage Access
Install **Termux** from [F-Droid](https://f-droid.org/en/packages/com.termux/), then run:

```bash
pkg update -y && pkg upgrade -y
pkg install -y git python openssh cloudflared iproute2
termux-setup-storage
```

> [!IMPORTANT]
> **Android 11–16 Storage Permission (Required to view Photos/Videos):**
> 1. Tap **Allow** on the `termux-setup-storage` popup.
> 2. Open **Android Settings → Apps → Termux → Permissions → Files / All files access** and enable **"Allow management of all files"**.
> 3. If folders previously appeared empty because a folder was created before linking storage, reset the link once:
>    ```bash
>    rm -rf ~/storage && termux-setup-storage
>    ```

### Step 2 — Clone & Install NetShare Pro

```bash
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro
[ -d NetShare-Pro ] && cd NetShare-Pro
chmod +x install.sh uninstall.sh
./install.sh
```

> To update an existing installation without losing your saved users or settings:
> ```bash
> cd ~/NetsharePro && git pull
> ```

### Step 3 — Launch CLI & Dashboard

```bash
netshare
```

First launch creates your primary **Admin** account in `data/netshare.db` (`scrypt` hashed) and opens the 14-option Interactive Console. Choose **Option `11`** to launch the **Web Dashboard** at `http://127.0.0.1:8090`.

---

## 📶 2. Mobile Data to Wi-Fi Hotspot Guide

> [!WARNING]
> **ফোনের মোবাইল ইন্টারনেট (SIM Data) থেকে Public Access কাজ না করলে Wi-Fi Hotspot চালু করুন!**
> অনেক সময় মোবাইল অপারেটরের CGNAT, DNS রেস্ট্রিকশন বা ব্লকড পোর্টের কারণে SIM ডাটা থেকে Cloudflare Quick Tunnel (`trycloudflare.com`) কানেক্ট হতে সমস্যা বা ধীরগতি হতে পারে।

### ⚡ সমাধান — Wi-Fi Hotspot মোড (ইন্টারনেট ছাড়াই হাই-স্পিড শেয়ারিং):
1. ফোনের **Wi-Fi Hotspot** চালু করুন (অথবা দুইটি ডিভাইস একই Wi-Fi রাউটারে কানেক্ট করুন)।
2. অন্য ফোন বা পিসি দিয়ে আপনার ফোনের Hotspot-এ কানেক্ট করুন।
3. **NetShare Pro**-তে গিয়ে **`HTTP` (`3`)**, **`FTP` (`1`)**, **`SFTP` (`2`)**, অথবা **`WebDAV` (`4`)** → **`start`** দিন।
4. স্ক্রিনে বা ড্যাশবোর্ডের **Network Monitor**-এ ফোনের লাইভ **Hotspot / LAN IP** (যেমন `http://192.168.43.1:8080` বা `http://192.168.x.x:8080`) ও **QR Code** দেখাবে।
5. ভিজিটর ব্রাউজারে ওই URL খুললেই (বা QR স্ক্যান করলেই) **মোবাইল ডাটা বা ইন্টারনেট ছাড়াই** ফুল Wi-Fi স্পিডে ফাইল ডাউনলোড করতে পারবে!

<details>
<summary><strong>🌐 Public Internet Access কখন ও কীভাবে ব্যবহার করবেন?</strong></summary>

1. দূরের কোনো নেটওয়ার্ক থেকে ফাইল দিতে চাইলে স্থিতিশীল Wi-Fi বা ভালো মোবাইল নেটে **Option `5` (`Public Access`) → `start`** দিন।
2. NetShare Pro স্বয়ংক্রিয়ভাবে `--protocol http2 --edge-ip-version 4` দিয়ে `cloudflared` চালু করে `https://random-name.trycloudflare.com` লিংক ও QR কোড তৈরি করবে।
3. কাজ শেষে **`stop`** দিলে সাথে সাথে পাবলিক এক্সেস বন্ধ হয়ে যাবে।

</details>

---

## 👥 3. User Access & Visitor Portal

NetShare Pro separates **Administrator control** from **Visitor downloads**:

| Role | Dashboard (`:8090` / `:3000`) | HTTP Share (`:8080` / `/share`) | FTP (`:2121`) & SFTP (`:2222`) | Persistence |
| :--- | :---: | :---: | :---: | :---: |
| **Administrator (`admin`)** | Full Access | Browse + Upload (if enabled) | Full Read / Write | Saved in `data/netshare.db` |
| **Standard User (`user`)** | Blocked (`403`) | Browse + Upload (unless read-only) | Read / Write | Saved in `data/netshare.db` |
| **Visitor (`viewer`)** | Blocked (`403`) | **Download & Preview Only** | **Read-Only (`elr`)** | Saved in `data/netshare.db` |

### How to Create Specific Login Users:
- **Web Dashboard:** Go to **Settings → Create Access User**, enter `Username`, `Password`, choose `Visitor (Download Only)` / `Standard User` / `Admin`, and click **Save User to Database**.
- **Termux CLI:** Select **Option `12` (`Settings`) → `users` → `add`**.
- **Storage Presets:** In **Settings**, click 1-click presets to share **All Phone Storage (`~/storage/shared`)**, **DCIM (Camera)**, **Pictures**, **Movies**, **Downloads**, or **NetShare Folder**.

---

## 🖥️ 4. PC & Cloud VPS Deployment Guide

NetShare Pro supports **3 deployment systems/types** for Desktop PCs and Cloud VPS servers:

| System / Type | Engine | Best For | Default Interface |
| :--- | :--- | :--- | :--- |
| **Type A: Python Engine on PC** | Python `Flask` + `pyftpdlib` + `Paramiko` | Linux / macOS / Windows WSL2 local workstation sharing | CLI (`netshare`) + `:8090` |
| **Type B: Cloud VPS Server** | Python Engine + `systemd` / `Nginx` or `cloudflared` | 24/7 always-on private cloud file & media hub | Public VPS IP / Custom Domain |
| **Type C: Full-Stack Web Suite** | `Node.js` + `Express` + `React` + `Vite` | Modern browser-first control center (`server.ts`) | Web UI on `:3000` + `/share` |

### Type A — Local PC Setup (Ubuntu / Debian / macOS / Windows WSL2)

```bash
# 1. Install system tools (Ubuntu/Debian/WSL)
sudo apt update && sudo apt install -y git python3 python3-venv python3-pip iproute2

# 2. Clone & install
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro/NetShare-Pro
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 3. Point to any PC folder or external drive & launch
export NETSHARE_SHARED_DIR="$HOME/SharedFiles"
python3 main.py
```

---

### Type B — Cloud VPS Deployment (Ubuntu 22.04 / 24.04 VPS)

You can expose NetShare Pro on a VPS in **two ways**:

#### Option B1: Direct VPS Public IP + Firewall + Background Service (`systemd`)
1. **Allow protocol ports in UFW** (keep Dashboard `8090` private via SSH tunnel or Nginx HTTPS!):
   ```bash
   sudo ufw allow 8080/tcp          # HTTP Visitor Media & Download Portal
   sudo ufw allow 2121/tcp          # FTP Control Port
   sudo ufw allow 60000:60100/tcp   # FTP Passive Data Ports
   sudo ufw allow 2222/tcp          # SFTP Encrypted SSH File Transfer
   sudo ufw allow 8085/tcp          # WebDAV Remote Drive
   ```
2. **Create a persistent `systemd` service** so NetShare Pro stays online after closing SSH:

<details>
<summary><strong>📄 Click to expand <code>systemd</code> Service &amp; SSH Dashboard Tunnel setup</strong></summary>

Create `/etc/systemd/system/netshare-http.service` (or run headless runner inside `tmux` / `screen`):

```ini
[Unit]
Description=NetShare Pro Multi-Protocol Server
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

Enable & start on VPS:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now netshare-http
```

Access the Admin Dashboard securely from your PC using SSH port forwarding:
```bash
ssh -L 8090:127.0.0.1:8090 user@your-vps-ip
# Then open http://127.0.0.1:8090 in your PC browser!
```

</details>

#### Option B2: Zero-Port VPS Mode (Cloudflare Tunnel + Custom Domain / Quick URL)
- No need to open `8080` or configure firewall rules.
- Install `cloudflared` on VPS (`curl -L https://pkg.cloudflare.com/cloudflare-main.gpg ...` or official binary), run NetShare Pro with `localhost_only=True` (`127.0.0.1:8080`), and start **Quick Tunnel** or attach a Cloudflare Named Tunnel to your domain.

---

### Type C — Full-Stack Web Suite (Node.js + Express + React)

Run the modern web dashboard & sharing portal on **PC or VPS** on port `3000`:

```bash
git clone https://github.com/ratulxhasan/NetsharePro.git
cd NetsharePro
npm install
npm run build

# Optional: configure custom storage root or admin password
export NETSHARE_SHARED_DIR="$HOME/SharedFiles"
npm start
```
- **Admin Dashboard:** `http://<your-ip>:3000/`
- **Visitor Portal:** `http://<your-ip>:3000/share`
- **WebDAV Drive:** `http://<your-ip>:3000/webdav`
- Use `pm2 start npm --name netshare-web -- start` + Nginx reverse proxy for production VPS hosting with HTTPS.

---

## 🛠️ 5. Complete Tools & CLI Reference

<details>
<summary><strong>Click to expand all 14 CLI Tools &amp; Protocol Ports</strong></summary>

| Option | Tool | Default Port / Mode | Usage Summary |
| :---: | :--- | :---: | :--- |
| **`1`** | **FTP Server** | `2121` (LAN Only) | Connect via FileZilla / Solid Explorer (`ftp://<ip>:2121`). Viewers get read-only `elr`. |
| **`2`** | **SFTP Server** | `2222` (Encrypted) | Connect via `sftp -P 2222 user@<ip>`. Confined inside shared directory. |
| **`3`** | **HTTP File Sharing** | `8080` (Browser + QR) | Visitor login portal (`/login`), `Photos`/`Videos`/`Audio` tabs, inline View & Download. |
| **`4`** | **WebDAV Server** | `8085` (Network Drive) | Mount in macOS Finder (`Cmd+K`), Windows Map Network Drive, or Solid Explorer. |
| **`5`** | **Public Access** | HTTPS (`trycloudflare`) | Launches `cloudflared` HTTP/2 IPv4 tunnel to `:8080`. Safe visitor login only. |
| **`6`** | **File Manager** | Confined FS | Browse, create folders, delete, and run Android storage permission diagnostics. |
| **`7`** | **Network Monitor** | Non-root Inspection | Shows Wi-Fi, Hotspot (`ap0`/`wlan0`), USB Tether IPv4s, Gateway, and DNS. |
| **`8`** | **Network Analyzer** | Diagnostics | `dns`, `ping`, `headers`, `ssl`, `tcp`, and offline `.pcap` capture parser. |
| **`9`** | **Bandwidth Monitor** | Live Telemetry | Real-time upload/download `B/s`, session totals, and all-time SQLite totals. |
| **`10`** | **Transfer History** | Audit Log | Lists all downloads/uploads with protocol, filename, bytes, client IP, timestamp. |
| **`11`** | **Web Dashboard** | `127.0.0.1:8090` | Full responsive dark UI for managing servers, files, users, diagnostics, and logs. |
| **`12`** | **Settings** | Storage & Users | Switch storage presets (`All Phone Storage`, `DCIM`, etc.) and add/remove login users. |
| **`13`** | **Server Manager** | Batch Control | `status`, `start-all`, `stop-all`, and rotating `logs`. |
| **`14`** | **Exit / Uninstall** | `netshare-uninstall` | Stops services cleanly or uninstalls `.venv` while keeping `data/` & shared files safe. |

</details>

---

## 🔒 Security Architecture

- **`scrypt` Password Hashing:** Every admin and share user password is salted and hashed (`N=16384, r=8, p=1`) with constant-time comparison.
- **Role-Based Isolation:** `viewer` / `user` accounts can log in to `/login`, `/share`, FTP, SFTP, and WebDAV, and are blocked (`403`) from Admin Dashboard routes.
- **Public Tunnel Isolation:** Cloudflare Quick Tunnel routes strictly to the visitor HTTP share portal — FTP, SFTP, WebDAV, and Admin Dashboard are never exposed on the tunnel.
- **Cloudflare Real-IP Rate Limiting:** Extracts `CF-Connecting-IP` / `X-Forwarded-For` behind `cloudflared` (`5 attempts / 15 min`) so one visitor's typo never locks out other visitors.
- **Path Confinement & SSRF Guards:** Every file route verifies `resolve_safe_path` inside the shared folder; HTTP Header and SSL tools block private/loopback SSRF targets.

---

## 🧪 Unit Tests & License

```bash
cd NetShare-Pro
PYTHONPATH=. python3 -m unittest discover -s tests -t . -v
```

Released under the [MIT License](NetShare-Pro/LICENSE).

<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:4f46e5,50:312e81,100:090d16&height=90&section=footer" width="100%" />
</div>
