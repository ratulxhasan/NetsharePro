#!/usr/bin/env python3
"""NetShare Pro — Interactive CLI & Server Suite Entrypoint for Android Termux."""

from __future__ import annotations

import getpass
from pathlib import Path

from rich.console import Console
from rich.panel import Panel
from rich.prompt import Confirm, IntPrompt, Prompt
from rich.table import Table

from config import APP_NAME, APP_TAGLINE, APP_VERSION
from core.config_manager import ConfigManager
from core.logger import get_recent_logs, setup_logger
from core.network import get_lan_addresses, get_primary_local_ip
from core.security import hash_password
from core.server_manager import ServerManager
from dashboard.app import DashboardService
from database.database import Database
from modules.bandwidth import BandwidthMonitor
from modules.file_manager import FileManager
from modules.network_analyzer import NetworkAnalyzer
from modules.network_monitor import NetworkMonitor
from modules.qr_generator import generate_qr_ascii
from modules.transfer_history import TransferHistory

console = Console()


def ensure_initial_admin(db: Database) -> None:
    if db.has_any_user():
        return
    console.print(Panel("First-run setup: Create an administrator account for NetShare Pro.", title="Security Setup"))
    username = Prompt.ask("Admin username", default="admin").strip() or "admin"
    while True:
        pwd = getpass.getpass("Admin password (min 4 chars): ")
        confirm = getpass.getpass("Confirm password: ")
        if len(pwd) >= 4 and pwd == confirm:
            db.upsert_user(username, hash_password(pwd), "admin")
            console.print(f"[green]Administrator '{username}' saved.[/green]")
            break
        console.print("[red]Passwords did not match or were too short.[/red]")


def format_bytes(num: int) -> str:
    value = float(num)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024.0:
            return f"{value:.1f} {unit}"
        value /= 1024.0
    return f"{value:.1f} PB"


def print_lan_share_endpoints(scheme: str, port: int) -> None:
    """Display all active Wi-Fi, Mobile Hotspot, and USB Tether share URLs."""
    lan_addrs = get_lan_addresses()
    if lan_addrs:
        console.print("\n[bold cyan]Local Network / Wi-Fi / Hotspot Access:[/bold cyan]")
        for item in lan_addrs:
            url = f"{scheme}://{item['ip']}:{port}"
            console.print(f"  [{item['label']} · {item['interface']}] [green]{url}[/green]")
        primary_url = f"{scheme}://{lan_addrs[0]['ip']}:{port}"
    else:
        primary_url = f"{scheme}://{get_primary_local_ip()}:{port}"
        console.print(f"[green]LAN URL:[/green] {primary_url}")

    if scheme == "http":
        try:
            console.print(generate_qr_ascii(primary_url))
        except Exception:
            pass


def show_menu() -> str:
    console.print()
    console.print(Panel(f"[bold cyan]NETSHARE PRO v{APP_VERSION}[/bold cyan]\n[dim]{APP_TAGLINE}[/dim]", expand=False))
    items = [
        "1. FTP Server (LAN / Wi-Fi / Hotspot)",
        "2. SFTP Server (Encrypted LAN / Hotspot)",
        "3. HTTP File Sharing (Wi-Fi / Hotspot + QR)",
        "4. WebDAV Server (LAN / Hotspot Drive)",
        "5. Public Internet Access (Cloudflare Tunnel)",
        "6. File Manager",
        "7. Network Monitor (Wi-Fi / Hotspot / LAN)",
        "8. Network Analyzer",
        "9. Bandwidth Monitor",
        "10. Transfer History",
        "11. Web Dashboard",
        "12. Settings",
        "13. Server Manager",
        "14. Exit",
    ]
    for line in items:
        console.print(f"  {line}")
    return Prompt.ask("\nSelect option", default="14").strip()


def handle_protocol_menu(name: str, srv_mgr: ServerManager, cfg: ConfigManager) -> None:
    status = srv_mgr.get_all_statuses()[name]
    console.print(
        f"\n[bold]{name.upper()} Server[/bold] — Running: {status['running']} · Bind: {status['host']}:{status['port']}"
    )
    choices = ["start", "stop", "port", "auth", "back"] if name in {"http", "webdav"} else ["start", "stop", "port", "back"]
    action = Prompt.ask("Action", choices=choices, default="back")
    if action == "start":
        srv_mgr.start_server(name)
        scheme = "ftp" if name == "ftp" else "sftp" if name == "sftp" else "http"
        print_lan_share_endpoints(scheme, int(status["port"]))
    elif action == "stop":
        srv_mgr.stop_server(name)
    elif action == "port":
        new_port = IntPrompt.ask("New port", default=int(status["port"]))
        cfg.update({"servers": {name: {"port": new_port}}})
        console.print(f"Updated {name} port to {new_port}.")
    elif action == "auth":
        req_auth = Confirm.ask("Require username/password login for visitors?", default=True)
        cfg.update({"servers": {name: {"require_auth": req_auth}}})
        console.print(f"Updated {name} require_auth = {req_auth}.")


def main() -> None:
    setup_logger()
    cfg = ConfigManager()
    db = Database()
    ensure_initial_admin(db)

    file_mgr = FileManager(cfg)
    bw = BandwidthMonitor(db)
    hist = TransferHistory(db)
    net_mon = NetworkMonitor(db)
    srv_mgr = ServerManager(cfg, db, file_mgr, bw, hist)
    dash = DashboardService(cfg, db, srv_mgr, file_mgr, net_mon, bw, hist)

    try:
        while True:
            choice = show_menu()
            if choice == "1":
                handle_protocol_menu("ftp", srv_mgr, cfg)
            elif choice == "2":
                handle_protocol_menu("sftp", srv_mgr, cfg)
            elif choice == "3":
                handle_protocol_menu("http", srv_mgr, cfg)
            elif choice == "4":
                handle_protocol_menu("webdav", srv_mgr, cfg)
            elif choice == "5":
                st = srv_mgr.tunnel.status()
                console.print(
                    f"\nPublic Access Tunnel ({st.get('provider', 'cloudflared')}) — cloudflared: {st['installed']} · ssh: {st.get('ssh_installed', False)} · Running: {st['running']}"
                )
                if st["public_url"]:
                    console.print(f"Public URL: [bold green]{st['public_url']}[/bold green]")
                if st.get("last_error"):
                    console.print(f"[yellow]Last Notice: {st['last_error']}[/yellow]")
                act = Prompt.ask("Action", choices=["start", "ssh", "stop", "logs", "back"], default="back")
                if act in {"start", "ssh"}:
                    provider = "ssh" if act == "ssh" else "cloudflared"
                    try:
                        allow_lan = Confirm.ask("Also keep local Wi-Fi/Hotspot access active?", default=True)
                        console.print(f"[dim]Starting {provider} HTTPS tunnel and waiting for public URL...[/dim]")
                        url = srv_mgr.start_public_tunnel(localhost_only=not allow_lan, provider=provider)
                        if url:
                            console.print(f"[green]Public HTTPS URL (Ready):[/green] {url}")
                            console.print(generate_qr_ascii(url))
                        else:
                            err = srv_mgr.tunnel.status().get("last_error") or "Unable to obtain Public Tunnel URL."
                            console.print(f"[red]{err}[/red]")
                    except Exception as exc:
                        console.print(f"[red]{exc}[/red]")
                elif act == "stop":
                    srv_mgr.stop_public_tunnel()
                elif act == "logs":
                    for line in srv_mgr.tunnel.get_logs():
                        console.print(line)
            elif choice == "6":
                sub = Prompt.ask("File action", choices=["list", "mkdir", "delete", "back"], default="list")
                if sub == "list":
                    rel = Prompt.ask("Relative folder", default="")
                    items = file_mgr.list_dir(rel)
                    table = Table(title=f"Files ({file_mgr.root / rel})")
                    table.add_column("Name")
                    table.add_column("Type")
                    table.add_column("Size", justify="right")
                    for item in items:
                        table.add_row(item["name"], "DIR" if item["is_dir"] else "FILE", format_bytes(item["size"]))
                    console.print(table)
                    if not items:
                        diag = file_mgr.get_storage_diagnostics()
                        if diag.get("hint"):
                            console.print(f"[yellow]{diag['hint']}[/yellow]")
                elif sub == "mkdir":
                    folder = Prompt.ask("New folder name")
                    file_mgr.create_folder("", folder)
                elif sub == "delete":
                    target = Prompt.ask("Relative path to delete")
                    if Confirm.ask(f"Delete {target}?"):
                        file_mgr.delete(target)
            elif choice == "7":
                snap = net_mon.get_snapshot()
                console.print(
                    f"\nPrimary LAN/Hotspot IP: [bold green]{snap['local_ip']}[/bold green] · Gateway: {snap['gateway']} · DNS: {', '.join(snap['dns_servers']) or 'N/A'}"
                )
                if snap.get("lan_addresses"):
                    console.print("[bold]Shareable Wi-Fi / Hotspot / Tether Interfaces:[/bold]")
                    for lan in snap["lan_addresses"]:
                        console.print(f"  - {lan['label']} ({lan['interface']}): [cyan]{lan['ip']}[/cyan]")
                console.print("[bold]All Interfaces:[/bold]")
                for iface in snap["interfaces"]:
                    console.print(f"  - {iface['name']} ({iface.get('kind', 'other')}): ipv4={iface['ipv4']}")
            elif choice == "8":
                tool = Prompt.ask("Analyzer tool", choices=["dns", "ping", "headers", "ssl", "tcp", "pcap", "back"], default="back")
                try:
                    if tool == "dns":
                        console.print(NetworkAnalyzer.dns_lookup(Prompt.ask("Domain")))
                    elif tool == "ping":
                        console.print(NetworkAnalyzer.ping(Prompt.ask("Host"))["output"])
                    elif tool == "headers":
                        console.print(NetworkAnalyzer.check_http_headers(Prompt.ask("URL (https://...)")))
                    elif tool == "ssl":
                        console.print(NetworkAnalyzer.inspect_ssl(Prompt.ask("Host"), IntPrompt.ask("Port", default=443)))
                    elif tool == "tcp":
                        console.print(NetworkAnalyzer.tcp_connect_test(Prompt.ask("Host"), IntPrompt.ask("Port", default=443)))
                    elif tool == "pcap":
                        console.print(NetworkAnalyzer.analyze_pcap(Path(Prompt.ask("Path to .pcap file"))))
                except Exception as exc:
                    console.print(f"[red]Error: {exc}[/red]")
            elif choice == "9":
                snap = bw.sample()
                console.print(
                    f"\nUp: {format_bytes(int(snap['upload_bps']))}/s · Down: {format_bytes(int(snap['download_bps']))}/s\n"
                    f"Total Uploaded: {format_bytes(int(snap['total_uploaded']))} · Total Downloaded: {format_bytes(int(snap['total_downloaded']))}"
                )
            elif choice == "10":
                rows = hist.list(limit=20)
                table = Table(title="Recent Transfers")
                table.add_column("Protocol")
                table.add_column("Direction")
                table.add_column("File")
                table.add_column("Size", justify="right")
                table.add_column("Client")
                for row in rows:
                    table.add_row(row["protocol"], row["direction"], row["filename"], format_bytes(row["bytes_transferred"]), row["client_ip"])
                console.print(table)
            elif choice == "11":
                bind_lan = Confirm.ask("Allow access to Web Dashboard from Wi-Fi/Hotspot devices too?", default=False)
                dash_host = "0.0.0.0" if bind_lan else "127.0.0.1"
                dash.start(host=dash_host)
                port = cfg.get("servers", {}).get("dashboard", {}).get("port", 8090)
                console.print(f"[green]Web Dashboard running at http://127.0.0.1:{port}[/green]")
                if bind_lan:
                    print_lan_share_endpoints("http", int(port))
            elif choice == "12":
                from config import STORAGE_PRESETS

                sub_set = Prompt.ask("Settings section", choices=["storage", "users", "back"], default="storage")
                if sub_set == "users":
                    console.print(f"\nDatabase path: [cyan]{db.db_path}[/cyan]")
                    for u in db.list_users():
                        console.print(f"  - {u['username']} ({u['role']})")
                    uact = Prompt.ask("User action", choices=["add", "delete", "back"], default="add")
                    if uact == "add":
                        uname = Prompt.ask("Username (2-32 chars)").strip()
                        while True:
                            upw = getpass.getpass("Password (min 4 chars): ")
                            if len(upw) >= 4:
                                break
                            console.print("[red]Password too short.[/red]")
                        urole = Prompt.ask("Role", choices=["viewer", "user", "admin"], default="viewer")
                        if uname:
                            db.upsert_user(uname, hash_password(upw), urole)
                            console.print(f"[green]User '{uname}' ({urole}) saved to SQLite database.[/green]")
                    elif uact == "delete":
                        uname = Prompt.ask("Username to delete").strip()
                        target = db.get_user(uname)
                        if not target:
                            console.print("[red]User not found.[/red]")
                        elif target.get("role") == "admin" and db.count_admins() <= 1:
                            console.print("[red]Cannot delete the last admin account.[/red]")
                        else:
                            db.delete_user(uname)
                            console.print(f"[green]Deleted user '{uname}'.[/green]")
                elif sub_set == "storage":
                    cur_dir = cfg.get("shared_dir")
                    console.print(f"\nCurrent Shared Directory: [cyan]{cur_dir}[/cyan]")
                    console.print("Presets: [1] All Phone Storage (Photos/Videos/Downloads)  [2] DCIM (Camera)  [3] Pictures  [4] Movies  [5] Download  [6] NetShare Folder  [7] Custom")
                    preset_choice = Prompt.ask("Choose storage preset", choices=["1", "2", "3", "4", "5", "6", "7"], default="1")
                    preset_map = {
                        "1": STORAGE_PRESETS["all_shared"],
                        "2": STORAGE_PRESETS["dcim"],
                        "3": STORAGE_PRESETS["pictures"],
                        "4": STORAGE_PRESETS["movies"],
                        "5": STORAGE_PRESETS["download"],
                        "6": STORAGE_PRESETS["netshare"],
                    }
                    new_dir = preset_map[preset_choice] if preset_choice in preset_map else Prompt.ask("Custom directory path", default=cur_dir)
                    max_mb = IntPrompt.ask("Max upload MB", default=int(cfg.get("max_upload_mb", 250)))
                    allow_up = Confirm.ask("Allow admin file uploads?", default=bool(cfg.get("allow_uploads", True)))
                    visitor_ro = Confirm.ask("Keep visitor HTTP sharing read-only (download only, no upload/delete)?", default=bool(cfg.get("visitor_read_only", True)))
                    cfg.update({"shared_dir": new_dir, "max_upload_mb": max_mb, "allow_uploads": allow_up, "visitor_read_only": visitor_ro})
                    console.print(f"[green]Settings updated. Active shared path: {new_dir}[/green]")
            elif choice == "13":
                act = Prompt.ask("Server Manager", choices=["status", "start-all", "stop-all", "logs", "back"], default="status")
                if act == "status":
                    for k, v in srv_mgr.get_all_statuses().items():
                        console.print(f"  {k.upper()}: running={v.get('running')} port={v.get('port', '-')}")
                elif act == "start-all":
                    srv_mgr.start_all()
                    print_lan_share_endpoints("http", int(cfg.get("servers", {}).get("http", {}).get("port", 8080)))
                elif act == "stop-all":
                    srv_mgr.stop_all()
                elif act == "logs":
                    for line in get_recent_logs(25):
                        console.print(line)
            elif choice == "14":
                break
    finally:
        srv_mgr.stop_all()
        dash.stop()
        console.print("NetShare Pro stopped cleanly.")


if __name__ == "__main__":
    main()
