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
  }

  if (document.getElementById("panelContainer")) {
    refreshOverview();
  }
});

async function refreshOverview() {
  const container = document.getElementById("panelContainer");
  if (!container) return;
  const res = await fetch("/api/overview");
  if (!res.ok) return;
  const data = await res.json();
  const cards = Object.entries(data.servers).map(([name, info]) => {
    const state = info.running ? "Running" : "Stopped";
    const action = info.running ? "stop" : "start";
    return `<div class="card">
      <h3>${name.toUpperCase()}</h3>
      <p>Status: ${state} · Port ${info.port || "-"}</p>
      <button onclick="toggleServer('${name}','${action}')">${action === "start" ? "Start" : "Stop"}</button>
    </div>`;
  });
  container.innerHTML = cards.join("");
}

async function toggleServer(name, action) {
  await fetch(`/api/servers/${name}/${action}`, { method: "POST" });
  refreshOverview();
}
