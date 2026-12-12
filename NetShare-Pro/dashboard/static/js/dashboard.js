let currentSection = "overview";
let currentFilePath = "";
let currentFileSearch = "";
let lastOverview = null;

document.addEventListener("DOMContentLoaded", () => {
  const authForm = document.getElementById("authForm");
  if (authForm) {
    authForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("authError");
      errEl.hidden = true;
      const endpoint = authForm.dataset.setup === "1" ? "/api/auth/setup" : "/api/auth/login";
      const res = await fetch(endpoint, { method: "POST", body: new FormData(authForm) });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.detail || "Authentication failed";
        errEl.hidden = false;
        return;
      }
      window.location.reload();
    });
    return;
  }

  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("mobileOverlay");
  const openBtn = document.getElementById("openNavBtn");
  const closeBtn = document.getElementById("closeNavBtn");

  const closeSidebar = () => {
    sidebar?.classList.remove("open");
    if (overlay) overlay.hidden = true;
  };
  openBtn?.addEventListener("click", () => {
    sidebar?.classList.add("open");
    if (overlay) overlay.hidden = false;
  });
  closeBtn?.addEventListener("click", closeSidebar);
  overlay?.addEventListener("click", closeSidebar);

  document.querySelectorAll(".nav-btn[data-section]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentSection = btn.dataset.section || "overview";
      const titleEl = document.getElementById("sectionTitle");
      if (titleEl) titleEl.textContent = btn.textContent || "Overview";
      closeSidebar();
      renderCurrentSection();
    });
  });

  document.getElementById("refreshBtn")?.addEventListener("click", renderCurrentSection);
  document.getElementById("startAllBtn")?.addEventListener("click", () => toggleServer("all", "start"));
  document.getElementById("stopAllBtn")?.addEventListener("click", () => toggleServer("all", "stop"));
  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  });

  renderCurrentSection();
});

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtBytes(bytes) {
  let val = Number(bytes || 0);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

function showNotice(msg, kind = "success") {
  const el = document.getElementById("noticeBanner");
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    return;
  }
  el.textContent = msg;
  el.className = `notice-banner ${kind}`;
  el.hidden = false;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.reload();
    return null;
  }
  if (!res.ok) {
    throw new Error(data.detail || `Request failed (${res.status})`);
  }
  return data;
}

async function renderCurrentSection() {
  showNotice("");
  const container = document.getElementById("panelContainer");
  if (!container) return;
  try {
    lastOverview = await apiJson("/api/overview");
    if (!lastOverview) return;
    if (currentSection === "overview") return renderOverview(container, lastOverview);
    if (currentSection === "files") return await renderFileManager(container);
    if (["ftp", "sftp", "http", "webdav", "tunnel"].includes(currentSection)) {
      return await renderProtocol(container, currentSection, lastOverview);
    }
    if (currentSection === "network") return renderNetworkMonitor(container, lastOverview.network);
    if (currentSection === "analyzer") return renderNetworkAnalyzer(container);
    if (currentSection === "bandwidth") return renderBandwidth(container, lastOverview.bandwidth);
    if (currentSection === "history") return await renderHistory(container);
    if (currentSection === "settings") return renderSettings(container, lastOverview.config);
  } catch (err) {
    showNotice(err.message, "error");
  }
}

function renderOverview(container, data) {
  const srvCards = Object.entries(data.servers)
    .map(([name, info]) => {
      const running = Boolean(info.running);
      const action = running ? "stop" : "start";
      const btnCls = running ? "btn-danger btn-sm" : "btn-sm";
      return `<div class="card">
        <div class="row-between">
          <h3>${esc(name.toUpperCase())}</h3>
          <span class="${running ? "status-ok" : "status-off"}">${running ? "Running" : "Stopped"}</span>
        </div>
        <p class="muted mono">Port: ${esc(info.port || "HTTPS")} · Uptime: ${esc(info.uptime_sec || 0)}s</p>
        ${info.public_url ? `<p class="muted mono">${esc(info.public_url)}</p>` : ""}
        <button class="${btnCls}" onclick="toggleServer('${esc(name)}','${action}')">${action === "start" ? "Start" : "Stop"}</button>
      </div>`;
    })
    .join("");

  const bw = data.bandwidth;
  const net = data.network;
  const lanList = (net.lan_addresses || [])
    .map((l) => `${esc(l.label)} (${esc(l.interface)}): ${esc(l.ip)}`)
    .join(" · ");

  container.innerHTML = `
    <div class="panel-grid">${srvCards}</div>
    <div class="panel-grid">
      <div class="card">
        <h3>Network & Hotspot</h3>
        <p class="mono">Primary IP: ${esc(net.local_ip)}</p>
        <p class="muted">${lanList || "Gateway: " + esc(net.gateway)}</p>
      </div>
      <div class="card">
        <h3>Bandwidth Totals</h3>
        <p class="mono">Up: ${fmtBytes(bw.upload_bps)}/s · Down: ${fmtBytes(bw.download_bps)}/s</p>
        <p class="muted mono">Total Up: ${fmtBytes(bw.total_uploaded)} · Down: ${fmtBytes(bw.total_downloaded)}</p>
      </div>
    </div>
    <div class="card">
      <h3>Recent Server Logs</h3>
      <pre class="mono">${esc((data.logs || []).join("\n") || "No logs yet.")}</pre>
    </div>
  `;
}

async function toggleServer(name, action) {
  try {
    const res = await apiJson(`/api/servers/${name}/${action}`, { method: "POST" });
    if (res && res.public_url) {
      showNotice(`Tunnel active: ${res.public_url}`, "success");
    } else {
      showNotice(`${name.toUpperCase()} ${action} completed.`, "success");
    }
    await renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}

async function renderFileManager(container) {
  const qs = new URLSearchParams({ path: currentFilePath, q: currentFileSearch }).toString();
  const data = await apiJson(`/api/files?${qs}`);
  const items = data.items || [];
  const rows = items
    .map((item) => {
      const target = encodeURIComponent(item.path);
      return `<tr>
        <td>${item.is_dir ? "📁" : "📄"} <a href="#" style="color:#818cf8;text-decoration:none" onclick="openFileItem('${esc(item.path)}', ${item.is_dir}); return false;">${esc(item.name)}</a></td>
        <td class="mono">${item.is_dir ? "Folder" : fmtBytes(item.size)}</td>
        <td class="mono muted">${esc((item.modified || "").slice(0, 19).replace("T", " "))}</td>
        <td>
          <div class="row-gap">
            ${!item.is_dir ? `<a href="/api/files/download?path=${target}" style="color:#a5b4fc;text-decoration:none;font-size:0.78rem">Download</a>` : ""}
            <button class="btn-secondary btn-sm" onclick="promptRename('${esc(item.path)}','${esc(item.name)}')">Rename</button>
            <button class="btn-danger btn-sm" onclick="deleteFileItem('${esc(item.path)}')">Delete</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  const parentPath = currentFilePath.includes("/") ? currentFilePath.slice(0, currentFilePath.lastIndexOf("/")) : "";

  const diag = data.diagnostics || {};
  const presets = data.storage_presets || {};
  const quickSwitch = [
    ["all_shared", "All Phone Storage"],
    ["dcim", "DCIM (Camera)"],
    ["pictures", "Pictures"],
    ["movies", "Movies / Videos"],
    ["download", "Downloads"],
  ]
    .filter(([k]) => presets[k] && presets[k] !== data.root)
    .map(
      ([k, label]) =>
        `<button type="button" class="btn-secondary btn-sm" onclick="applyStoragePreset('${esc(presets[k])}', true)">Switch to ${esc(label)}</button>`
    )
    .join("");

  const emptyHintHtml =
    items.length === 0
      ? `<div class="card">
          <p class="muted" style="margin:0 0 8px">${esc(diag.hint || "This folder is currently empty.")}</p>
          ${quickSwitch ? `<div class="row-gap">${quickSwitch}</div>` : ""}
        </div>`
      : "";

  container.innerHTML = `
    <div class="card row-between">
      <div>
        <div class="muted">Shared Directory</div>
        <div class="mono" style="font-size:0.85rem">${esc(data.root)}${currentFilePath ? "/" + esc(currentFilePath) : ""}</div>
      </div>
      <div class="row-gap">
        ${currentFilePath ? `<button class="btn-secondary btn-sm" onclick="openFileItem('${esc(parentPath)}', true)">Up Folder</button>` : ""}
        <button class="btn-secondary btn-sm" onclick="createFolderPrompt()">New Folder</button>
      </div>
    </div>
    ${emptyHintHtml}
    <div class="card row-between">
      <form id="fileSearchForm" class="row-gap" style="flex:1">
        <input id="fileSearchInput" type="search" value="${esc(currentFileSearch)}" placeholder="Search files..." style="max-width:260px;margin:0">
        <button type="submit" class="btn-secondary btn-sm">Search</button>
      </form>
      <form id="fileUploadForm" class="row-gap">
        <input id="fileUploadInput" type="file" required style="width:auto;margin:0">
        <button type="submit" class="btn-sm">Upload</button>
      </form>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Size</th><th>Modified</th><th>Actions</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="muted">Empty folder</td></tr>'}</tbody>
      </table>
    </div>
  `;

  document.getElementById("fileSearchForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    currentFileSearch = document.getElementById("fileSearchInput")?.value || "";
    renderFileManager(container);
  });

  document.getElementById("fileUploadForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("fileUploadInput");
    if (!input?.files?.[0]) return;
    const fd = new FormData();
    fd.append("path", currentFilePath);
    fd.append("file", input.files[0]);
    try {
      await apiJson("/api/files/upload", { method: "POST", body: fd });
      showNotice("File uploaded.", "success");
      await renderFileManager(container);
    } catch (err) {
      showNotice(err.message, "error");
    }
  });
}

function openFileItem(relPath, isDir) {
  if (isDir) {
    currentFilePath = relPath;
    renderCurrentSection();
  } else {
    window.location.href = `/api/files/download?path=${encodeURIComponent(relPath)}`;
  }
}

async function createFolderPrompt() {
  const name = prompt("New folder name:");
  if (!name) return;
  try {
    await apiJson("/api/files/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: currentFilePath, name }),
    });
    renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}

async function promptRename(relPath, oldName) {
  const newName = prompt("Rename to:", oldName);
  if (!newName || newName === oldName) return;
  try {
    await apiJson("/api/files/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: relPath, new_name: newName }),
    });
    renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}

async function deleteFileItem(relPath) {
  if (!confirm(`Delete ${relPath}?`)) return;
  try {
    await apiJson(`/api/files?path=${encodeURIComponent(relPath)}`, { method: "DELETE" });
    renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}

async function renderProtocol(container, proto, overview) {
  const info = overview.servers[proto] || {};
  const running = Boolean(info.running);
  const lanList = overview.network.lan_addresses || [];
  const ip = overview.network.local_ip || "127.0.0.1";

  if (proto === "tunnel") {
    let qrHtml = "";
    if (info.public_url) {
      const qr = await apiJson(`/api/qr?url=${encodeURIComponent(info.public_url)}`).catch(() => null);
      if (qr?.data_url) qrHtml = `<div class="qr-box"><img src="${qr.data_url}" alt="Public Tunnel QR"></div>`;
    }
    container.innerHTML = `
      <div class="card row-between">
        <div>
          <h3>Cloudflare Quick Tunnel (Public HTTPS)</h3>
          <p class="muted">cloudflared installed: ${info.installed ? "Yes" : "No"} · Status: ${running ? "Running" : "Stopped"} · Registered: ${info.registered ? "Yes" : "Pending"}</p>
          ${info.public_url ? `<p class="mono"><a href="${esc(info.public_url)}" target="_blank" style="color:#818cf8">${esc(info.public_url)}</a></p>` : ""}
          ${info.last_error ? `<p class="error-msg">${esc(info.last_error)}</p>` : ""}
        </div>
        <div class="row-gap">
          <button class="${running ? "btn-danger" : ""}" onclick="toggleServer('tunnel','${running ? "stop" : "start"}')">
            ${running ? "Stop Tunnel" : "Start Quick Tunnel"}
          </button>
        </div>
      </div>
      ${qrHtml ? `<div class="card"><h3>Scan QR on Remote Phone</h3>${qrHtml}</div>` : ""}
      <div class="card">
        <h3>Tunnel Connection Logs</h3>
        <pre class="mono">${esc((info.logs || []).join("\n") || "Tunnel not started yet.")}</pre>
      </div>
    `;
    return;
  }

  const scheme = proto === "ftp" ? "ftp" : proto === "sftp" ? "sftp" : "http";
  const shareUrls = (lanList.length ? lanList : [{ label: "Primary LAN", interface: "lan", ip }])
    .map((l) => `<li class="mono">${esc(l.label)} (${esc(l.interface)}): <span style="color:#a5b4fc">${scheme}://${esc(l.ip)}:${esc(info.port)}</span></li>`)
    .join("");

  let httpQr = "";
  if (proto === "http" && running) {
    const primaryUrl = `http://${ip}:${info.port}`;
    const qr = await apiJson(`/api/qr?url=${encodeURIComponent(primaryUrl)}`).catch(() => null);
    if (qr?.data_url) httpQr = `<div class="card"><h3>Wi-Fi / Hotspot QR Access</h3><div class="qr-box"><img src="${qr.data_url}" alt="HTTP QR"></div></div>`;
  }

  container.innerHTML = `
    <div class="card row-between">
      <div>
        <h3>${esc(proto.toUpperCase())} Server</h3>
        <p class="muted mono">State: ${running ? "Running" : "Stopped"} · Bind: ${esc(info.host)}:${esc(info.port)} · Uptime: ${esc(info.uptime_sec || 0)}s</p>
      </div>
      <div class="row-gap">
        ${running ? `<button class="btn-secondary" onclick="toggleServer('${esc(proto)}','restart')">Restart</button>` : ""}
        <button class="${running ? "btn-danger" : ""}" onclick="toggleServer('${esc(proto)}','${running ? "stop" : "start"}')">
          ${running ? "Stop Server" : "Start Server"}
        </button>
      </div>
    </div>
    <div class="panel-grid">
      <form id="srvCfgForm" class="card">
        <h3>Port & Visitor Access</h3>
        <label>Port (1024-65535)
          <input id="srvPortInput" type="number" min="1024" max="65535" value="${esc(info.port)}">
        </label>
        ${(proto === "http" || proto === "webdav") ? `<label class="row-gap" style="cursor:pointer"><input id="srvAuthCheck" type="checkbox" ${(overview.config?.servers?.[proto]?.require_auth ?? true) ? "checked" : ""}> Require Username/Password Login</label>` : ""}
        <button type="submit">Save Configuration</button>
      </form>
      <div class="card">
        <h3>Wi-Fi / Hotspot / LAN Endpoints</h3>
        <ul style="padding-left:18px;margin:8px 0;font-size:0.84rem;line-height:1.7">${shareUrls}</ul>
      </div>
    </div>
    ${httpQr}
  `;

  document.getElementById("srvCfgForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const port = Number(document.getElementById("srvPortInput")?.value);
    const authEl = document.getElementById("srvAuthCheck");
    const payload = { port };
    if (authEl) payload.require_auth = authEl.checked;
    try {
      await apiJson(`/api/servers/${proto}/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      showNotice("Configuration updated. Restart server to apply port changes.", "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
    }
  });
}

function renderNetworkMonitor(container, net) {
  const lanRows = (net.lan_addresses || [])
    .map((l) => `<tr><td>${esc(l.label)}</td><td class="mono">${esc(l.interface)}</td><td class="mono" style="color:#a5b4fc">${esc(l.ip)}</td></tr>`)
    .join("");
  const ifaceRows = (net.interfaces || [])
    .map((i) => `<tr><td class="mono">${esc(i.name)}</td><td>${esc(i.kind || "-")}</td><td class="mono">${esc((i.ipv4 || []).join(", ") || "-")}</td></tr>`)
    .join("");

  container.innerHTML = `
    <div class="panel-grid">
      <div class="card"><h3>Primary Local IP</h3><div class="mono">${esc(net.local_ip)}</div></div>
      <div class="card"><h3>Gateway</h3><div class="mono">${esc(net.gateway)}</div></div>
      <div class="card"><h3>DNS Servers</h3><div class="mono">${esc((net.dns_servers || []).join(", ") || "System")}</div></div>
      <div class="card"><h3>Environment</h3><div class="mono">${esc(net.environment?.os)} · ${esc(net.environment?.machine)}</div></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Shareable Network</th><th>Interface</th><th>IPv4 Address</th></tr></thead>
        <tbody>${lanRows || '<tr><td colspan="3" class="muted">No active Wi-Fi/Hotspot LAN interfaces found</td></tr>'}</tbody>
      </table>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Interface</th><th>Type</th><th>IPv4 Addresses</th></tr></thead>
        <tbody>${ifaceRows}</tbody>
      </table>
    </div>
  `;
}

function renderNetworkAnalyzer(container) {
  container.innerHTML = `
    <div class="card">
      <h3>Network Diagnostics</h3>
      <form id="analyzerForm" class="row-gap">
        <select id="azTool" style="max-width:180px;margin:0">
          <option value="dns">DNS Lookup</option>
          <option value="ping">Ping Host</option>
          <option value="headers">HTTP Headers</option>
          <option value="ssl">SSL Certificate</option>
          <option value="tcp">TCP Connect Test</option>
        </select>
        <input id="azTarget" type="text" value="example.com" placeholder="Host or https://URL" style="flex:1;min-width:180px;margin:0">
        <input id="azPort" type="number" value="443" style="max-width:100px;margin:0">
        <button type="submit">Run</button>
      </form>
    </div>
    <div class="card">
      <h3>PCAP Capture Analyzer (Non-root)</h3>
      <form id="pcapForm" class="row-gap">
        <input id="pcapFile" type="file" accept=".pcap,.cap" required style="width:auto;margin:0">
        <button type="submit" class="btn-secondary">Analyze .pcap</button>
      </form>
    </div>
    <div class="card">
      <h3>Result</h3>
      <pre id="azOutput" class="mono">Select a diagnostic tool and click Run.</pre>
    </div>
  `;

  document.getElementById("analyzerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const tool = document.getElementById("azTool").value;
    const target = document.getElementById("azTarget").value;
    const port = Number(document.getElementById("azPort").value || 443);
    const out = document.getElementById("azOutput");
    out.textContent = "Running...";
    const body =
      tool === "dns"
        ? { domain: target }
        : tool === "headers"
        ? { url: target.startsWith("http") ? target : `https://${target}` }
        : { host: target, port };
    try {
      const data = await apiJson(`/api/analyzer/${tool}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      out.textContent = typeof data.output === "string" ? data.output : JSON.stringify(data, null, 2);
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
    }
  });

  document.getElementById("pcapForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = document.getElementById("pcapFile")?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("pcap", file);
    const out = document.getElementById("azOutput");
    try {
      const data = await apiJson("/api/analyzer/pcap", { method: "POST", body: fd });
      out.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
    }
  });
}

function renderBandwidth(container, bw) {
  container.innerHTML = `
    <div class="panel-grid">
      <div class="card"><h3>Upload Speed</h3><div class="mono" style="font-size:1.3rem">${fmtBytes(bw.upload_bps)}/s</div></div>
      <div class="card"><h3>Download Speed</h3><div class="mono" style="font-size:1.3rem">${fmtBytes(bw.download_bps)}/s</div></div>
      <div class="card"><h3>Total Uploaded</h3><div class="mono" style="font-size:1.3rem">${fmtBytes(bw.total_uploaded)}</div><div class="muted mono">Session: ${fmtBytes(bw.session_uploaded)}</div></div>
      <div class="card"><h3>Total Downloaded</h3><div class="mono" style="font-size:1.3rem">${fmtBytes(bw.total_downloaded)}</div><div class="muted mono">Session: ${fmtBytes(bw.session_downloaded)}</div></div>
    </div>
  `;
}

async function renderHistory(container) {
  const data = await apiJson("/api/history");
  const rows = (data.items || [])
    .map(
      (r) => `<tr>
      <td class="mono">${esc(r.protocol)}</td>
      <td>${esc(r.direction)}</td>
      <td>${esc(r.filename)}</td>
      <td class="mono">${fmtBytes(r.bytes_transferred)}</td>
      <td class="mono">${esc(r.client_ip)}</td>
      <td>${esc(r.status)}</td>
    </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Protocol</th><th>Direction</th><th>File</th><th>Size</th><th>Client IP</th><th>Status</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="muted">No transfers recorded yet.</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

async function renderSettings(container, cfg) {
  const [fullCfg, usersData] = await Promise.all([
    apiJson("/api/settings").catch(() => cfg),
    apiJson("/api/users").catch(() => ({ users: [], current_user: "", db_path: "data/netshare.db" })),
  ]);
  const presets = fullCfg.storage_presets || {};
  const presetBtns = [
    ["all_shared", "All Phone Storage (Photos/Videos/Files)"],
    ["dcim", "DCIM (Camera)"],
    ["pictures", "Pictures"],
    ["movies", "Movies / Videos"],
    ["download", "Downloads"],
    ["netshare", "NetShare Folder"],
  ]
    .filter(([k]) => presets[k])
    .map(
      ([k, label]) =>
        `<button type="button" class="btn-secondary btn-sm" onclick="applyStoragePreset('${esc(presets[k])}')">${esc(label)}</button>`
    )
    .join("");

  const userRows = (usersData.users || [])
    .map(
      (u) => `<tr>
      <td class="mono">${esc(u.username)}</td>
      <td>${esc(u.role === "viewer" ? "Visitor (Download Only)" : u.role === "admin" ? "Admin" : "Standard User")}</td>
      <td style="text-align:right">
        ${u.username !== usersData.current_user ? `<button type="button" class="btn-danger btn-sm" onclick="deleteAccessUser('${esc(u.username)}')">Remove</button>` : '<span class="muted">Active</span>'}
      </td>
    </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="panel-grid">
      <form id="settingsForm" class="card">
        <h3>Phone Storage & Visitor Sharing Policy</h3>
        ${presetBtns ? `<div style="margin-bottom:12px"><div class="muted" style="margin-bottom:6px">1-Click Storage Presets (Android Termux):</div><div class="row-gap">${presetBtns}</div></div>` : ""}
        <label>Shared Directory
          <input id="setSharedDir" type="text" value="${esc(fullCfg.shared_dir)}">
        </label>
        <label>Max Upload Size (MB)
          <input id="setMaxMb" type="number" min="1" max="2048" value="${esc(fullCfg.max_upload_mb)}">
        </label>
        <label class="row-gap" style="cursor:pointer">
          <input id="setAllowUp" type="checkbox" ${fullCfg.allow_uploads ? "checked" : ""}> Allow Admin File Uploads
        </label>
        <label class="row-gap" style="cursor:pointer">
          <input id="setVisitorRo" type="checkbox" ${fullCfg.visitor_read_only !== false ? "checked" : ""}> Visitor Download-Only Mode (block visitor uploads/edits)
        </label>
        <button type="submit">Save Settings</button>
      </form>
      <div style="display:flex;flex-direction:column;gap:16px">
        <form id="createUserForm" class="card">
          <h3>Create Access User (Saved in Termux DB)</h3>
          <p class="muted mono" style="margin:0 0 10px;font-size:0.78rem">DB: ${esc(usersData.db_path || "data/netshare.db")}</p>
          <label>Username
            <input id="newUserUsername" type="text" minlength="2" maxlength="32" placeholder="e.g. guest1" required>
          </label>
          <label>Password (min 4 chars)
            <input id="newUserPassword" type="password" minlength="4" required>
          </label>
          <label>Access Role
            <select id="newUserRole">
              <option value="viewer">Visitor (Download Only — HTTP/FTP/SFTP/WebDAV)</option>
              <option value="user">Standard User (Read + Upload via Protocols)</option>
              <option value="admin">Administrator (Full Dashboard Access)</option>
            </select>
          </label>
          <button type="submit">Save User to Database</button>
        </form>
        <form id="pwForm" class="card">
          <h3>Change Current Admin Password</h3>
          <label>New Password (min 4 chars)
            <input id="setNewPw" type="password" minlength="4" required>
          </label>
          <button type="submit" class="btn-secondary">Update Password</button>
        </form>
      </div>
    </div>
    <div class="table-wrap" style="margin-top:16px">
      <table>
        <thead><tr><th>Username</th><th>Access Role</th><th style="text-align:right">Action</th></tr></thead>
        <tbody>${userRows || '<tr><td colspan="3" class="muted">No users found.</td></tr>'}</tbody>
      </table>
    </div>
  `;

  document.getElementById("settingsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiJson("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shared_dir: document.getElementById("setSharedDir").value,
          max_upload_mb: Number(document.getElementById("setMaxMb").value),
          allow_uploads: document.getElementById("setAllowUp").checked,
          visitor_read_only: document.getElementById("setVisitorRo").checked,
        }),
      });
      showNotice("Settings saved.", "success");
    } catch (err) {
      showNotice(err.message, "error");
    }
  });

  document.getElementById("createUserForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiJson("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: document.getElementById("newUserUsername").value,
          password: document.getElementById("newUserPassword").value,
          role: document.getElementById("newUserRole").value,
        }),
      });
      showNotice("User saved to persistent Termux SQLite database.", "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
    }
  });

  document.getElementById("pwForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiJson("/api/settings/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_password: document.getElementById("setNewPw").value }),
      });
      document.getElementById("setNewPw").value = "";
      showNotice("Password updated.", "success");
    } catch (err) {
      showNotice(err.message, "error");
    }
  });
}

async function deleteAccessUser(username) {
  if (!confirm(`Remove login access for '${username}'?`)) return;
  try {
    await apiJson(`/api/users/${encodeURIComponent(username)}`, { method: "DELETE" });
    showNotice(`Removed user '${username}'.`, "success");
    await renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}

async function applyStoragePreset(dirPath, reloadAll = true) {
  const input = document.getElementById("setSharedDir");
  if (input) input.value = dirPath;
  try {
    await apiJson("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shared_dir: dirPath }),
    });
    currentFilePath = "";
    showNotice(`Shared folder switched to: ${dirPath}`, "success");
    if (reloadAll) await renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
  }
}
