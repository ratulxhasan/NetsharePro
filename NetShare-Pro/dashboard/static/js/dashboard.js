let currentSection = "overview";
let currentFilePath = "";
let currentFileSearch = "";
let lastOverview = null;
let inFlightCount = 0;

document.addEventListener("DOMContentLoaded", () => {
  const authForm = document.getElementById("authForm");
  if (authForm) {
    authForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("authError");
      const submitBtn = document.getElementById("authSubmitBtn");
      if (errEl) errEl.hidden = true;
      const isSetup = authForm.dataset.setup === "1";
      const endpoint = isSetup ? "/api/auth/setup" : "/api/auth/login";
      setBtnBusy(submitBtn, true, isSetup ? "Creating Account..." : "Signing In...");
      try {
        const res = await fetchWithTimeout(endpoint, { method: "POST", body: new FormData(authForm) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.detail || `Authentication failed (${res.status})`);
        }
        window.location.reload();
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message || "Unable to sign in.";
          errEl.hidden = false;
        }
        setBtnBusy(submitBtn, false);
      }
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
      const labelSpan = btn.querySelector("span");
      if (titleEl) titleEl.textContent = (labelSpan ? labelSpan.textContent : btn.textContent) || "Overview";
      closeSidebar();
      renderCurrentSection();
    });
  });

  document.getElementById("refreshBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    setBtnBusy(btn, true, "Syncing...");
    try {
      await renderCurrentSection({ showToastOnError: true });
    } finally {
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("startAllBtn")?.addEventListener("click", (e) =>
    toggleServer("all", "start", e.currentTarget)
  );
  document.getElementById("stopAllBtn")?.addEventListener("click", (e) =>
    toggleServer("all", "stop", e.currentTarget)
  );
  document.getElementById("logoutBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    setBtnBusy(btn, true, "Signing out...");
    try {
      await fetchWithTimeout("/api/auth/logout", { method: "POST" });
      window.location.reload();
    } catch (err) {
      setBtnBusy(btn, false);
      showToast(err.message || "Logout failed.", "error");
    }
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

function setLoadingDelta(delta) {
  inFlightCount = Math.max(0, inFlightCount + delta);
  const bar = document.getElementById("topProgress");
  const syncEl = document.getElementById("syncStatus");
  if (bar) bar.hidden = inFlightCount === 0;
  if (syncEl) {
    if (inFlightCount > 0) {
      syncEl.textContent = "Loading...";
    } else {
      const now = new Date();
      syncEl.textContent = `Synced ${now.toTimeString().slice(0, 8)}`;
    }
  }
}

function setBtnBusy(btn, busy, busyLabel = "Working...") {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.origHtml) {
      btn.dataset.origHtml = btn.innerHTML;
    }
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${esc(busyLabel)}</span>`;
  } else {
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

function showToast(msg, kind = "info") {
  const stack = document.getElementById("toastStack");
  if (!stack || !msg) return;
  const item = document.createElement("div");
  item.className = `toast-item ${kind}`;
  item.setAttribute("role", kind === "error" ? "alert" : "status");
  item.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-close" aria-label="Dismiss">✕</button>`;
  item.querySelector(".toast-close")?.addEventListener("click", () => item.remove());
  stack.appendChild(item);
  while (stack.children.length > 4) {
    stack.firstElementChild?.remove();
  }
  setTimeout(() => item.remove(), kind === "error" ? 7000 : 4200);
}

function showNotice(msg, kind = "success", retryFn = null) {
  const el = document.getElementById("noticeBanner");
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.className = `notice-banner ${kind}`;
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (retryFn) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-secondary btn-sm";
    btn.textContent = "Retry";
    btn.addEventListener("click", () => retryFn());
    el.appendChild(btn);
  }
  el.hidden = false;
}

function renderSkeleton(container) {
  container.innerHTML = `
    <div class="skeleton-grid" aria-busy="true">
      <div class="skeleton-card"><div class="skeleton-line" style="width:55%"></div><div class="skeleton-line" style="width:35%"></div></div>
      <div class="skeleton-card"><div class="skeleton-line" style="width:60%"></div><div class="skeleton-line" style="width:40%"></div></div>
      <div class="skeleton-card"><div class="skeleton-line" style="width:50%"></div><div class="skeleton-line" style="width:35%"></div></div>
      <div class="skeleton-card"><div class="skeleton-line" style="width:65%"></div><div class="skeleton-line" style="width:45%"></div></div>
    </div>
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <div class="skeleton-line" style="width:30%"></div>
      <div class="skeleton-line" style="width:85%"></div>
      <div class="skeleton-line" style="width:72%"></div>
    </div>
  `;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  setLoadingDelta(1);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Request timed out. Server may be busy.");
    }
    throw new Error(err.message || "Network error: unable to reach dashboard server.");
  } finally {
    clearTimeout(timer);
    setLoadingDelta(-1);
  }
}

async function apiJson(url, options = {}, timeoutMs = 15000) {
  const res = await fetchWithTimeout(url, options, timeoutMs);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    window.location.reload();
    return null;
  }
  if (!res.ok) {
    throw new Error(data.detail || data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function renderCurrentSection(opts = {}) {
  showNotice("");
  const container = document.getElementById("panelContainer");
  if (!container) return;
  renderSkeleton(container);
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
    if (currentSection === "settings") return await renderSettings(container, lastOverview.config);
  } catch (err) {
    const msg = err.message || "Failed to load panel.";
    showNotice(msg, "error", () => renderCurrentSection());
    showToast(msg, "error");
    container.innerHTML = `
      <div class="card row-between">
        <div>
          <h3>Unable to Load View</h3>
          <p class="error-msg">${esc(msg)}</p>
        </div>
        <button type="button" class="btn-secondary" onclick="renderCurrentSection()">Retry</button>
      </div>
    `;
  }
}

function renderOverview(container, data) {
  const runningCount = Object.values(data.servers || {}).filter((s) => Boolean(s.running)).length;
  const bw = data.bandwidth || {};
  const net = data.network || {};

  const srvCards = Object.entries(data.servers)
    .map(([name, info]) => {
      const running = Boolean(info.running);
      const action = running ? "stop" : "start";
      const btnCls = running ? "btn-secondary btn-sm" : "btn-sm";
      return `<div class="card">
        <div class="row-between">
          <h3>${esc(name.toUpperCase())}</h3>
          <span class="${running ? "status-ok" : "status-off"}">${running ? "Running" : "Stopped"}</span>
        </div>
        <div class="muted mono">Port ${esc(info.port || "HTTPS")} · Uptime ${esc(info.uptime_sec || 0)}s</div>
        ${info.public_url ? `<div class="muted mono" style="margin-top:6px;word-break:break-all">${esc(info.public_url)}</div>` : ""}
        <div class="card-foot">
          <button type="button" class="btn-ghost btn-sm" onclick="jumpSection('${esc(name)}')">Configure</button>
          <button type="button" class="${btnCls}" onclick="toggleServer('${esc(name)}','${action}', this)">${action === "start" ? "Start" : "Stop"}</button>
        </div>
      </div>`;
    })
    .join("");

  const lanList = (net.lan_addresses || [])
    .map((l) => `${esc(l.label)} (${esc(l.interface)}): ${esc(l.ip)}`)
    .join(" · ");

  container.innerHTML = `
    <div class="panel-grid">
      <div class="card"><div class="muted">Active Services</div><div class="kpi-val mono">${runningCount} / ${Object.keys(data.servers || {}).length}</div></div>
      <div class="card"><div class="muted">Live Upload</div><div class="kpi-val mono">${fmtBytes(bw.upload_bps)}/s</div></div>
      <div class="card"><div class="muted">Live Download</div><div class="kpi-val mono">${fmtBytes(bw.download_bps)}/s</div></div>
      <div class="card"><div class="muted">Primary LAN IP</div><div class="kpi-val mono" style="color:#a5b4fc">${esc(net.local_ip)}</div></div>
    </div>
    <div class="panel-grid">${srvCards}</div>
    <div class="panel-grid">
      <div class="card">
        <h3>Network &amp; Hotspot</h3>
        <p class="mono" style="margin:4px 0">Primary IP: ${esc(net.local_ip)}</p>
        <p class="muted" style="margin:0">${lanList || "Gateway: " + esc(net.gateway)}</p>
      </div>
      <div class="card">
        <h3>Bandwidth Totals</h3>
        <p class="mono" style="margin:4px 0">Total Up: ${fmtBytes(bw.total_uploaded)} · Down: ${fmtBytes(bw.total_downloaded)}</p>
        <p class="muted mono" style="margin:0">Session Up: ${fmtBytes(bw.session_uploaded)} · Down: ${fmtBytes(bw.session_downloaded)}</p>
      </div>
    </div>
    <div class="card">
      <div class="row-between" style="margin-bottom:10px">
        <h3 style="margin:0">Recent Server Logs</h3>
        <button type="button" class="btn-secondary btn-sm" onclick="jumpSection('history')">Transfer History</button>
      </div>
      <pre class="mono">${esc((data.logs || []).join("\n") || "No logs yet.")}</pre>
    </div>
  `;
}

function jumpSection(sec) {
  const btn = document.querySelector(`.nav-btn[data-section="${sec}"]`);
  if (btn) {
    btn.click();
  } else {
    currentSection = sec;
    renderCurrentSection();
  }
}

async function toggleServer(name, action, btnEl = null, provider = "cloudflared") {
  const label = action === "start" ? "Starting..." : action === "stop" ? "Stopping..." : "Restarting...";
  setBtnBusy(btnEl, true, label);
  const fetchOpts = { method: "POST" };
  if (name === "tunnel" && action === "start") {
    fetchOpts.headers = { "Content-Type": "application/json" };
    fetchOpts.body = JSON.stringify({ provider, localhost_only: false });
  }
  const timeoutMs = name === "tunnel" ? 45000 : 15000;
  try {
    const res = await apiJson(`/api/servers/${name}/${action}`, fetchOpts, timeoutMs);
    const msg = res && res.public_url
      ? `Tunnel active: ${res.public_url}`
      : `${name.toUpperCase()} ${action} completed.`;
    await renderCurrentSection();
    showNotice(msg, "success");
    showToast(msg, "success");
  } catch (err) {
    const msg = err.message || `Failed to ${action} ${name}.`;
    await renderCurrentSection().catch(() => {});
    showNotice(msg, "error");
    showToast(msg, "error");
  } finally {
    setBtnBusy(btnEl, false);
  }
}

async function renderFileManager(container) {
  const qs = new URLSearchParams({ path: currentFilePath, q: currentFileSearch }).toString();
  const data = await apiJson(`/api/files?${qs}`);
  const items = data.items || [];
  const rows = items
    .map((item) => {
      const target = encodeURIComponent(item.path);
      return `<tr data-file-row="${esc(item.path)}">
        <td>${item.is_dir ? "📁" : "📄"} <a href="#" style="color:#a5b4fc;text-decoration:none;font-weight:500" onclick="openFileItem('${esc(item.path)}', ${item.is_dir}); return false;">${esc(item.name)}</a></td>
        <td class="mono">${item.is_dir ? "Folder" : fmtBytes(item.size)}</td>
        <td class="mono muted">${esc((item.modified || "").slice(0, 19).replace("T", " "))}</td>
        <td>
          <div class="row-gap">
            ${!item.is_dir ? `<a href="/api/files/download?path=${target}" class="btn-secondary btn-sm" style="text-decoration:none">Download</a>` : ""}
            <button type="button" class="btn-secondary btn-sm" onclick="startInlineRename(this, '${esc(item.path)}','${esc(item.name)}')">Rename</button>
            <button type="button" class="btn-danger btn-sm" onclick="startInlineDelete(this, '${esc(item.path)}')">Delete</button>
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
        `<button type="button" class="btn-secondary btn-sm" onclick="applyStoragePreset('${esc(presets[k])}', true, this)">Switch to ${esc(label)}</button>`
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
        <div class="mono" style="font-size:0.86rem;margin-top:2px">${esc(data.root)}${currentFilePath ? "/" + esc(currentFilePath) : ""}</div>
      </div>
      <div class="row-gap">
        ${currentFilePath ? `<button type="button" class="btn-secondary btn-sm" onclick="openFileItem('${esc(parentPath)}', true)">Up Folder</button>` : ""}
        <button id="toggleNewFolderBtn" type="button" class="btn-secondary btn-sm">New Folder</button>
      </div>
    </div>
    <form id="newFolderForm" class="card row-gap" hidden>
      <input id="newFolderInput" type="text" placeholder="Folder name..." style="flex:1;min-width:180px;margin:0" required>
      <button id="createFolderSubmitBtn" type="submit" class="btn-sm">Create Folder</button>
      <button id="cancelNewFolderBtn" type="button" class="btn-secondary btn-sm">Cancel</button>
    </form>
    ${emptyHintHtml}
    <div class="card row-between">
      <form id="fileSearchForm" class="row-gap" style="flex:1">
        <input id="fileSearchInput" type="search" value="${esc(currentFileSearch)}" placeholder="Search files..." style="max-width:260px;margin:0">
        <button id="fileSearchBtn" type="submit" class="btn-secondary btn-sm">Search</button>
      </form>
      <form id="fileUploadForm" class="row-gap">
        <input id="fileUploadInput" type="file" required style="width:auto;margin:0">
        <button id="fileUploadBtn" type="submit" class="btn-sm">Upload</button>
      </form>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Size</th><th>Modified</th><th>Actions</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="muted">Empty folder</td></tr>'}</tbody>
      </table>
    </div>
  `;

  const nfForm = document.getElementById("newFolderForm");
  document.getElementById("toggleNewFolderBtn")?.addEventListener("click", () => {
    if (nfForm) {
      nfForm.hidden = !nfForm.hidden;
      if (!nfForm.hidden) document.getElementById("newFolderInput")?.focus();
    }
  });
  document.getElementById("cancelNewFolderBtn")?.addEventListener("click", () => {
    if (nfForm) nfForm.hidden = true;
  });
  nfForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("newFolderInput")?.value?.trim();
    const btn = document.getElementById("createFolderSubmitBtn");
    if (!name) return;
    setBtnBusy(btn, true, "Creating...");
    try {
      await apiJson("/api/files/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: currentFilePath, name }),
      });
      showToast(`Folder "${name}" created.`, "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("fileSearchForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("fileSearchBtn");
    currentFileSearch = document.getElementById("fileSearchInput")?.value || "";
    setBtnBusy(btn, true, "Searching...");
    try {
      await renderFileManager(container);
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
    } finally {
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("fileUploadForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("fileUploadInput");
    const btn = document.getElementById("fileUploadBtn");
    if (!input?.files?.[0]) return;
    const fd = new FormData();
    fd.append("path", currentFilePath);
    fd.append("file", input.files[0]);
    setBtnBusy(btn, true, "Uploading...");
    try {
      await apiJson("/api/files/upload", { method: "POST", body: fd }, 60000);
      showNotice("File uploaded successfully.", "success");
      showToast("File uploaded.", "success");
      await renderFileManager(container);
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(btn, false);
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

function startInlineRename(btn, relPath, oldName) {
  const cell = btn.closest("td");
  if (!cell) return;
  const orig = cell.innerHTML;
  cell.innerHTML = `<div class="row-gap">
    <input type="text" class="inline-rename-input" value="${esc(oldName)}" style="width:150px;margin:0;padding:5px 8px;font-size:0.78rem">
    <button type="button" class="btn-sm inline-rename-save">Save</button>
    <button type="button" class="btn-secondary btn-sm inline-rename-cancel">Cancel</button>
  </div>`;
  const input = cell.querySelector(".inline-rename-input");
  const saveBtn = cell.querySelector(".inline-rename-save");
  const cancelBtn = cell.querySelector(".inline-rename-cancel");
  input?.focus();
  cancelBtn?.addEventListener("click", () => {
    cell.innerHTML = orig;
  });
  saveBtn?.addEventListener("click", async () => {
    const newName = input?.value?.trim();
    if (!newName || newName === oldName) {
      cell.innerHTML = orig;
      return;
    }
    setBtnBusy(saveBtn, true, "Saving...");
    try {
      await apiJson("/api/files/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: relPath, new_name: newName }),
      });
      showToast(`Renamed to "${newName}".`, "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(saveBtn, false);
    }
  });
}

function startInlineDelete(btn, relPath) {
  const cell = btn.closest("td");
  if (!cell) return;
  const orig = cell.innerHTML;
  cell.innerHTML = `<div class="row-gap">
    <button type="button" class="btn-danger btn-sm inline-del-confirm">Confirm Delete</button>
    <button type="button" class="btn-secondary btn-sm inline-del-cancel">Cancel</button>
  </div>`;
  const confirmBtn = cell.querySelector(".inline-del-confirm");
  const cancelBtn = cell.querySelector(".inline-del-cancel");
  cancelBtn?.addEventListener("click", () => {
    cell.innerHTML = orig;
  });
  confirmBtn?.addEventListener("click", async () => {
    setBtnBusy(confirmBtn, true, "Deleting...");
    try {
      await apiJson(`/api/files?path=${encodeURIComponent(relPath)}`, { method: "DELETE" });
      showToast(`Deleted "${relPath}".`, "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(confirmBtn, false);
    }
  });
}

async function renderProtocol(container, proto, overview) {
  const info = overview.servers[proto] || {};
  const running = Boolean(info.running);
  const lanList = overview.network.lan_addresses || [];
  const ip = overview.network.local_ip || "127.0.0.1";

  if (proto === "tunnel") {
    const httpPort = overview.servers?.http?.port || 8080;
    const lanShareLinks = (lanList.length ? lanList : [{ label: "Local LAN", interface: "lan", ip }])
      .map(
        (l) =>
          `<li class="mono">${esc(l.label)} (${esc(l.interface)}): <a href="http://${esc(l.ip)}:${esc(httpPort)}/share" target="_blank" style="color:#a5b4fc">http://${esc(l.ip)}:${esc(httpPort)}/share</a></li>`
      )
      .join("");
    let qrHtml = "";
    let qrErr = "";
    if (info.public_url) {
      try {
        const qr = await apiJson(`/api/qr?url=${encodeURIComponent(info.public_url)}`);
        if (qr?.data_url) qrHtml = `<div class="qr-box"><img src="${qr.data_url}" alt="Public Tunnel QR"></div>`;
      } catch (e) {
        qrErr = e.message || "QR unavailable";
      }
    }
    container.innerHTML = `
      <div class="card row-between">
        <div style="flex:1;min-width:240px">
          <h3>Public HTTPS Access (${esc(info.provider === "ssh" ? "SSH Tunnel" : "Cloudflare Quick Tunnel")})</h3>
          <p class="muted" style="margin:0">cloudflared: ${info.installed ? "Yes" : "No"} · ssh: ${info.ssh_installed ? "Yes" : "No"} · Status: ${running ? "Running" : "Stopped"} · Registered: ${info.registered ? "Yes" : "Pending"}</p>
          ${info.public_url ? `<p class="mono" style="margin:8px 0 0"><a href="${esc(info.public_url)}" target="_blank" style="color:#818cf8">${esc(info.public_url)}</a></p>` : ""}
          ${info.last_error ? `<div class="notice-banner error" style="margin-top:10px;margin-bottom:0">${esc(info.last_error)}</div>` : ""}
        </div>
        <div class="row-gap">
          ${running
            ? `<button type="button" class="btn-danger" onclick="toggleServer('tunnel','stop', this)">Stop Tunnel</button>`
            : `<button type="button" onclick="toggleServer('tunnel','start', this, 'cloudflared')">Start Quick Tunnel</button>
               ${info.ssh_installed ? `<button type="button" class="btn-secondary" onclick="toggleServer('tunnel','start', this, 'ssh')">SSH Fallback (Mobile Data)</button>` : ""}`
          }
        </div>
      </div>
      <div class="card">
        <h3>Wi-Fi &amp; Mobile Hotspot Direct Share (No Internet Tunnel Needed)</h3>
        <p class="muted" style="margin:0 0 8px">If SIM mobile data blocks Cloudflare DNS (8.8.8.8:53 timeout), turn on your phone's <strong>Wi-Fi Hotspot</strong> and open this address on nearby devices:</p>
        <ul style="padding-left:18px;margin:0;font-size:0.84rem;line-height:1.7">${lanShareLinks}</ul>
      </div>
      ${qrHtml ? `<div class="card"><h3>Scan QR on Remote Phone</h3>${qrHtml}</div>` : qrErr ? `<div class="notice-banner error">${esc(qrErr)}</div>` : ""}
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
    try {
      const qr = await apiJson(`/api/qr?url=${encodeURIComponent(primaryUrl)}`);
      if (qr?.data_url) httpQr = `<div class="card"><h3>Wi-Fi / Hotspot QR Access</h3><div class="qr-box"><img src="${qr.data_url}" alt="HTTP QR"></div></div>`;
    } catch (e) {
      httpQr = `<div class="notice-banner error">${esc(e.message || "QR generation failed.")}</div>`;
    }
  }

  container.innerHTML = `
    <div class="card row-between">
      <div>
        <h3>${esc(proto.toUpperCase())} Server</h3>
        <p class="muted mono" style="margin:0">State: ${running ? "Running" : "Stopped"} · Bind: ${esc(info.host)}:${esc(info.port)} · Uptime: ${esc(info.uptime_sec || 0)}s</p>
      </div>
      <div class="row-gap">
        ${running ? `<button type="button" class="btn-secondary" onclick="toggleServer('${esc(proto)}','restart', this)">Restart</button>` : ""}
        <button type="button" class="${running ? "btn-danger" : ""}" onclick="toggleServer('${esc(proto)}','${running ? "stop" : "start"}', this)">
          ${running ? "Stop Server" : "Start Server"}
        </button>
      </div>
    </div>
    <div class="panel-grid">
      <form id="srvCfgForm" class="card">
        <h3>Port &amp; Visitor Access</h3>
        <label>Port (1024-65535)
          <input id="srvPortInput" type="number" min="1024" max="65535" value="${esc(info.port)}">
        </label>
        ${(proto === "http" || proto === "webdav") ? `<label class="row-gap" style="cursor:pointer"><input id="srvAuthCheck" type="checkbox" ${(overview.config?.servers?.[proto]?.require_auth ?? true) ? "checked" : ""}> Require Username/Password Login</label>` : ""}
        <button id="srvCfgSaveBtn" type="submit">Save Configuration</button>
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
    const btn = document.getElementById("srvCfgSaveBtn");
    const port = Number(document.getElementById("srvPortInput")?.value);
    const authEl = document.getElementById("srvAuthCheck");
    const payload = { port };
    if (authEl) payload.require_auth = authEl.checked;
    setBtnBusy(btn, true, "Saving...");
    try {
      await apiJson(`/api/servers/${proto}/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const msg = "Configuration saved. Restart server to apply port changes.";
      showNotice(msg, "success");
      showToast(msg, "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(btn, false);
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
      <div class="card"><div class="muted">Primary Local IP</div><div class="kpi-val mono">${esc(net.local_ip)}</div></div>
      <div class="card"><div class="muted">Gateway</div><div class="kpi-val mono">${esc(net.gateway)}</div></div>
      <div class="card"><div class="muted">DNS Servers</div><div class="mono" style="margin-top:8px">${esc((net.dns_servers || []).join(", ") || "System")}</div></div>
      <div class="card"><div class="muted">Environment</div><div class="mono" style="margin-top:8px">${esc(net.environment?.os)} · ${esc(net.environment?.machine)}</div></div>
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
        <button id="azRunBtn" type="submit">Run Diagnostic</button>
      </form>
    </div>
    <div class="card">
      <h3>PCAP Capture Analyzer (Non-root)</h3>
      <form id="pcapForm" class="row-gap">
        <input id="pcapFile" type="file" accept=".pcap,.cap" required style="width:auto;margin:0">
        <button id="pcapRunBtn" type="submit" class="btn-secondary">Analyze .pcap</button>
      </form>
    </div>
    <div class="card">
      <h3>Result</h3>
      <pre id="azOutput" class="mono">Select a diagnostic tool and click Run Diagnostic.</pre>
    </div>
  `;

  document.getElementById("analyzerForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("azRunBtn");
    const tool = document.getElementById("azTool").value;
    const target = document.getElementById("azTarget").value;
    const port = Number(document.getElementById("azPort").value || 443);
    const out = document.getElementById("azOutput");
    out.textContent = `Running ${tool.toUpperCase()} diagnostic...`;
    setBtnBusy(btn, true, "Running...");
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
      showToast(`${tool.toUpperCase()} diagnostic completed.`, "success");
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
      showToast(err.message, "error");
    } finally {
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("pcapForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = document.getElementById("pcapFile")?.files?.[0];
    const btn = document.getElementById("pcapRunBtn");
    if (!file) return;
    const fd = new FormData();
    fd.append("pcap", file);
    const out = document.getElementById("azOutput");
    out.textContent = `Parsing ${file.name}...`;
    setBtnBusy(btn, true, "Analyzing...");
    try {
      const data = await apiJson("/api/analyzer/pcap", { method: "POST", body: fd }, 30000);
      out.textContent = JSON.stringify(data, null, 2);
      showToast("PCAP analysis completed.", "success");
    } catch (err) {
      out.textContent = `Error: ${err.message}`;
      showToast(err.message, "error");
    } finally {
      setBtnBusy(btn, false);
    }
  });
}

function renderBandwidth(container, bw) {
  container.innerHTML = `
    <div class="panel-grid">
      <div class="card"><div class="muted">Upload Speed</div><div class="kpi-val mono">${fmtBytes(bw.upload_bps)}/s</div></div>
      <div class="card"><div class="muted">Download Speed</div><div class="kpi-val mono">${fmtBytes(bw.download_bps)}/s</div></div>
      <div class="card"><div class="muted">Total Uploaded</div><div class="kpi-val mono">${fmtBytes(bw.total_uploaded)}</div><div class="muted mono" style="margin-top:4px">Session: ${fmtBytes(bw.session_uploaded)}</div></div>
      <div class="card"><div class="muted">Total Downloaded</div><div class="kpi-val mono">${fmtBytes(bw.total_downloaded)}</div><div class="muted mono" style="margin-top:4px">Session: ${fmtBytes(bw.session_downloaded)}</div></div>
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
  const [settingsRes, usersRes] = await Promise.allSettled([
    apiJson("/api/settings"),
    apiJson("/api/users"),
  ]);
  const fullCfg = settingsRes.status === "fulfilled" ? settingsRes.value : cfg;
  const usersData =
    usersRes.status === "fulfilled"
      ? usersRes.value
      : { users: [], current_user: "", db_path: "data/netshare.db", error: usersRes.reason?.message };

  if (usersRes.status === "rejected") {
    showNotice(`Could not load user database: ${usersRes.reason?.message || "Unknown error"}`, "error");
  }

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
        `<button type="button" class="btn-secondary btn-sm" onclick="applyStoragePreset('${esc(presets[k])}', true, this)">${esc(label)}</button>`
    )
    .join("");

  const userRows = (usersData.users || [])
    .map(
      (u) => `<tr>
      <td class="mono">${esc(u.username)}</td>
      <td>${esc(u.role === "viewer" ? "Visitor (Download Only)" : u.role === "admin" ? "Admin" : "Standard User")}</td>
      <td style="text-align:right">
        ${u.username !== usersData.current_user ? `<button type="button" class="btn-danger btn-sm" onclick="deleteAccessUser('${esc(u.username)}', this)">Remove</button>` : '<span class="muted">Active</span>'}
      </td>
    </tr>`
    )
    .join("");

  container.innerHTML = `
    <div class="panel-grid">
      <form id="settingsForm" class="card">
        <h3>Phone Storage &amp; Visitor Sharing Policy</h3>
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
        <button id="saveSettingsBtn" type="submit">Save Settings</button>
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
          <button id="createUserBtn" type="submit">Save User to Database</button>
        </form>
        <form id="pwForm" class="card">
          <h3>Change Current Admin Password</h3>
          <label>New Password (min 4 chars)
            <input id="setNewPw" type="password" minlength="4" required>
          </label>
          <button id="updatePwBtn" type="submit" class="btn-secondary">Update Password</button>
        </form>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Username</th><th>Access Role</th><th style="text-align:right">Action</th></tr></thead>
        <tbody>${userRows || '<tr><td colspan="3" class="muted">No users found.</td></tr>'}</tbody>
      </table>
    </div>
  `;

  document.getElementById("settingsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveSettingsBtn");
    setBtnBusy(btn, true, "Saving...");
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
      showToast("Settings saved.", "success");
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
    } finally {
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("createUserForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("createUserBtn");
    setBtnBusy(btn, true, "Saving User...");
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
      showToast("User saved to persistent database.", "success");
      await renderCurrentSection();
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
      setBtnBusy(btn, false);
    }
  });

  document.getElementById("pwForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("updatePwBtn");
    setBtnBusy(btn, true, "Updating...");
    try {
      await apiJson("/api/settings/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_password: document.getElementById("setNewPw").value }),
      });
      document.getElementById("setNewPw").value = "";
      showNotice("Password updated.", "success");
      showToast("Administrator password updated.", "success");
    } catch (err) {
      showNotice(err.message, "error");
      showToast(err.message, "error");
    } finally {
      setBtnBusy(btn, false);
    }
  });
}

async function deleteAccessUser(username, btnEl = null) {
  setBtnBusy(btnEl, true, "Removing...");
  try {
    await apiJson(`/api/users/${encodeURIComponent(username)}`, { method: "DELETE" });
    showNotice(`Removed user '${username}'.`, "success");
    showToast(`Removed user '${username}'.`, "success");
    await renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
    showToast(err.message, "error");
    setBtnBusy(btnEl, false);
  }
}

async function applyStoragePreset(dirPath, reloadAll = true, btnEl = null) {
  const input = document.getElementById("setSharedDir");
  if (input) input.value = dirPath;
  setBtnBusy(btnEl, true, "Switching...");
  try {
    await apiJson("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shared_dir: dirPath }),
    });
    currentFilePath = "";
    const msg = `Shared folder switched to: ${dirPath}`;
    showNotice(msg, "success");
    showToast(msg, "success");
    if (reloadAll) await renderCurrentSection();
  } catch (err) {
    showNotice(err.message, "error");
    showToast(err.message, "error");
    setBtnBusy(btnEl, false);
  }
}
