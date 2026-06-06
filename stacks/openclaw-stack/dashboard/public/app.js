function $(id) {
  return document.getElementById(id);
}

function setStatus(msg, kind) {
  const el = $("status");
  el.textContent = msg || "";
  el.className = "status" + (kind ? " " + kind : "");
}

function getPassword() {
  const stored = localStorage.getItem("oc_pwd") || "";
  if (stored) return stored;
  // Allow using the typed password without requiring a click on Save.
  try {
    const el = document.getElementById("password");
    const v = el && typeof el.value === "string" ? el.value : "";
    if (v && v.trim()) return v.trim();
  } catch {}
  return "";
}

function setPassword(pwd) {
  localStorage.setItem("oc_pwd", pwd);
}

async function api(path, opts = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
  const pwd = getPassword();
  if (pwd) headers["x-auth-password"] = pwd;
  const res = await fetch(path, Object.assign({}, opts, { headers }));
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json && json.error ? json.error : `HTTP ${res.status}`;
    throw new Error(err);
  }
  return json;
}

function fmtDate(ms) {
  if (!ms) return "";
  try {
    const n = Number(ms);
    // OpenClaw stores lastUsed in epoch ms. Some fields may be epoch seconds.
    const d = new Date(n < 2_000_000_000 ? n * 1000 : n);
    return d.toISOString().replace("T", " ").slice(0, 16) + "Z";
  } catch {
    return String(ms);
  }
}

let currentOrder = [];
let lastStateSig = "";
let rrState = { enabled: false, intervalMs: 1500 };
let lastUsedProfileId = "";
let budgetState = { limitDefault: 100, limits: {}, used: {} };

function usageBadgeHtml(profileId) {
  const order = Array.isArray(currentOrder) ? currentOrder : [];
  const lastBadge = profileId && lastUsedProfileId && profileId === lastUsedProfileId ? ' <span class="badge last">Last</span>' : '';
  const rrActive = rrState && rrState.enabled && rrState.activeProfileId && profileId === rrState.activeProfileId;
  const rrNext = rrState && rrState.enabled && rrState.nextProfileId && profileId === rrState.nextProfileId;
  const rrActiveBadge = rrActive ? ' <span class="badge active">Using</span>' : '';
  const rrNextBadge = !rrActive && rrNext ? ' <span class="badge active">Next</span>' : '';

  if (rrState && rrState.enabled) {
    return `${rrActiveBadge}${rrNextBadge}${lastBadge}`;
  }
  if (!order.length) return lastBadge;
  const idx = order.indexOf(profileId);
  if (idx === -1) return '';
  if (order.length === 1) return ' <span class="badge active">Active</span>';
  if (idx === 0) return ` <span class="badge active">Next</span>${lastBadge}`;
  return ` <span class="badge rotate">Rotate ${idx + 1}</span>${lastBadge}`;
}

function mostRecentlyUsedProfile(profiles) {
  const list = Array.isArray(profiles) ? profiles : [];
  let best = null;
  for (const p of list) {
    const v = p && typeof p.lastUsed === "number" ? p.lastUsed : 0;
    if (!v) continue;
    if (!best || v > (best.lastUsed || 0)) best = p;
  }
  return best;
}

function updateStatusFromOrder() {
  const order = Array.isArray(currentOrder) ? currentOrder : [];
  if (!order.length) {
    setStatus("Ready. Rotation: auto (no override)", "good");
    return;
  }
  if (order.length === 1) {
    setStatus("Ready. Using: " + order[0], "good");
    return;
  }
  setStatus(`Ready. Rotating across ${order.length} profiles.`, "good");
}

async function loadOrderIntoUi() {
  const data = await api("/api/order");
  const order = Array.isArray(data.order) ? data.order : [];
  currentOrder = order;
  $("order").value = order.join("\n");
  return order;
}

async function loadProfiles() {
  const tableBody = $("profilesTable").querySelector("tbody");
  tableBody.innerHTML = "";
  const data = await api("/api/profiles");
  const profiles = data.profiles || [];
  const last = mostRecentlyUsedProfile(profiles);
  lastUsedProfileId = last && last.profileId ? String(last.profileId) : "";
  const order = Array.isArray(currentOrder) ? currentOrder : [];

  // Best-effort: "Using" is only definitive when order override has 1 item.
  // In round-robin we show Next + Last used.
  if (order.length === 1) {
    setStatus("Ready. Using: " + order[0], "good");
  } else if (rrState && rrState.enabled) {
    const using = rrState.activeProfileId || "";
    const next = rrState.nextProfileId || "";
    const lastTxt = last ? `${last.profileId}${last.lastUsed ? ` @ ${fmtDate(last.lastUsed)}` : ""}` : "";
    const parts = [];
    if (using) parts.push("Using: " + using);
    if (next) parts.push("Next: " + next);
    if (lastTxt) parts.push("Last used: " + lastTxt);
    setStatus("Ready. " + parts.join(" | "), "good");
  } else if (last) {
    setStatus(`Ready. Last used: ${last.profileId}${last.lastUsed ? ` @ ${fmtDate(last.lastUsed)}` : ""}`, "good");
  } else {
    updateStatusFromOrder();
  }

  for (const p of profiles) {
    const rem = p.remaining || {};
    const pct = typeof rem.pct === "number" ? rem.pct : null;
    const remainingTxt =
      pct === null
        ? ""
        : `${pct}% (${Number(rem.remaining || 0)}/${Number(rem.limit || 0)})`;
    const remClass = pct === null ? "" : pct <= 10 ? "bad" : pct >= 50 ? "good" : "";

    const note = (() => {
      if (!rem || !rem.source) return "";
      if (rem.source === "local") return ' title="local counter"';
      if (rem.source === "usage-api") {
        const w = rem.windows || {};
        const f = w.fiveHour && typeof w.fiveHour.remaining === "number" ? `${Math.round((w.fiveHour.remaining / 100) * 100)}%` : "?";
        const wk = w.weekly && typeof w.weekly.remaining === "number" ? `${Math.round((w.weekly.remaining / 100) * 100)}%` : "?";
        const plan = rem.planType ? `plan: ${rem.planType} | ` : "";
        return ` title="${plan}5h: ${f} | weekly: ${wk} (chatgpt usage API)"`;
      }
      return "";
    })();
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><span class="pill">${p.profileId}</span>${usageBadgeHtml(p.profileId)}</td>
      <td>${p.email || ""}</td>
      <td>${p.type || ""}</td>
      <td>${remainingTxt ? `<span class="remaining ${remClass}"${note}>${remainingTxt}</span>` : ""}</td>
      <td>${p.lastUsed ? fmtDate(p.lastUsed) : ""}</td>
      <td>${p.expiresAt ? fmtDate(p.expiresAt) : ""}</td>
      <td>
        <button class="btn secondary" data-use="${p.profileId}">Use</button>
        <button class="btn secondary" data-budget="${p.profileId}">Budget</button>
        <button class="btn secondary" data-rename="${p.profileId}">Rename</button>
        <button class="btn secondary" data-del="${p.profileId}">Remove</button>
      </td>
    `;
    tableBody.appendChild(tr);
  }

  tableBody.querySelectorAll("button[data-use]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-use");
      if (!id) return;
      try {
        setStatus("Setting rotation to this profile...", "");
        await api(`/api/order`, {
          method: "POST",
          body: JSON.stringify({ profileIds: [id] })
        });
        currentOrder = [id];
        $("order").value = id + "\n";
        await loadProfiles();
        setStatus("Now using: " + id, "good");
      } catch (e) {
        setStatus(String(e.message || e), "bad");
      }
    });
  });

  tableBody.querySelectorAll("button[data-rename]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fromId = btn.getAttribute("data-rename");
      if (!fromId) return;
      const suggested = fromId.includes("@") ? fromId : fromId.replace(/^openai-codex:default$/, "openai-codex:you@gmail.com");
      const toId = window.prompt("Rename profile ID to (must start with openai-codex:)", suggested);
      if (!toId) return;
      try {
        setStatus("Renaming profile...", "");
        await api(`/api/profiles/rename`, {
          method: "POST",
          body: JSON.stringify({ fromId, toId })
        });
        await loadProfiles();
        setStatus("Renamed.", "good");
      } catch (e) {
        setStatus(String(e.message || e), "bad");
      }
    });
  });

  tableBody.querySelectorAll("button[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del");
      if (!id) return;
      try {
        setStatus("Removing profile...", "");
        await api(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" });
        await loadProfiles();
        setStatus("Removed.", "good");
      } catch (e) {
        setStatus(String(e.message || e), "bad");
      }
    });
  });

  tableBody.querySelectorAll("button[data-budget]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const profileId = btn.getAttribute("data-budget");
      if (!profileId) return;
      const defaultLimit = Number(budgetState.limitDefault || 100);
      const curLimit = budgetState.limits && Object.prototype.hasOwnProperty.call(budgetState.limits, profileId) ? Number(budgetState.limits[profileId]) : null;
      const curUsed = budgetState.used && Object.prototype.hasOwnProperty.call(budgetState.used, profileId) ? Number(budgetState.used[profileId]) : 0;

      const limitPrompt = window.prompt(
        `Limit for ${profileId} (blank = use default ${defaultLimit})`,
        curLimit === null || !Number.isFinite(curLimit) ? "" : String(curLimit)
      );
      if (limitPrompt === null) return;

      const usedPrompt = window.prompt(`Used count for ${profileId} (blank = keep ${curUsed})`, "");
      if (usedPrompt === null) return;

      const body = { profileId };
      body.limit = limitPrompt.trim() ? Number(limitPrompt.trim()) : null;
      if (usedPrompt.trim()) body.used = Number(usedPrompt.trim());

      try {
        setStatus("Saving budget...", "");
        await api("/api/budget", { method: "POST", body: JSON.stringify(body) });
        await loadBudget();
        await loadProfiles();
        setStatus("Budget saved.", "good");
      } catch (e) {
        setStatus(String(e.message || e), "bad");
      }
    });
  });
}

async function loadOrder() {
  await loadOrderIntoUi();
  await loadProfiles();
  updateStatusFromOrder();
}

async function saveOrder() {
  const lines = $("order").value
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  await api("/api/order", {
    method: "POST",
    body: JSON.stringify({ profileIds: lines })
  });
  currentOrder = lines;
  await loadProfiles();
  updateStatusFromOrder();
}

async function reloadAll() {
  // Load the important things even if one endpoint fails.
  const results = await Promise.allSettled([loadOrderIntoUi(), loadRr(), loadBudget(), loadProfiles()]);
  const failed = results.find((r) => r.status === "rejected");
  if (failed && failed.status === "rejected") throw failed.reason;
}

async function loadBudget() {
  const data = await api("/api/budget");
  budgetState = {
    limitDefault: Number.isFinite(Number(data.limitDefault)) ? Number(data.limitDefault) : 100,
    limits: data.limits && typeof data.limits === "object" ? data.limits : {},
    used: data.used && typeof data.used === "object" ? data.used : {}
  };
  $("budgetDefaultLimit").value = String(budgetState.limitDefault || 100);
}

async function loadRr() {
  const data = await api("/api/roundrobin");
  rrState = {
    enabled: Boolean(data.enabled),
    intervalMs: Number(data.intervalMs || 1500),
    activeProfileId: data.activeProfileId || "",
    nextProfileId: data.nextProfileId || "",
    pool: Array.isArray(data.pool) ? data.pool : []
  };
  $("rrEnabled").checked = rrState.enabled;
  $("rrInterval").value = String(rrState.intervalMs || 1500);
}

async function saveRr() {
  const enabled = Boolean($("rrEnabled").checked);
  const intervalMs = Number($("rrInterval").value || 1500);
  await api("/api/roundrobin", {
    method: "POST",
    body: JSON.stringify({ enabled, intervalMs })
  });
}

function openDialog() {
  $("term").textContent = "";
  $("termInput").value = "";
  $("dlg").showModal();
}

function appendTerm(txt) {
  const term = $("term");
  term.textContent += txt;
  term.scrollTop = term.scrollHeight;
}

let ws = null;
let currentSessionId = null;
let pollTimer = null;
let lastOutLen = 0;

let bootPollTimer = null;
let pwdReloadTimer = null;

function startBootPolling() {
  if (bootPollTimer) return;
  bootPollTimer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    pollState().catch(() => {});
  }, 1200);
}

function scheduleReloadAllSoon() {
  if (pwdReloadTimer) clearTimeout(pwdReloadTimer);
  pwdReloadTimer = setTimeout(() => {
    reloadAll().catch(() => {});
  }, 250);
}

async function pollSessionOnce() {
  if (!currentSessionId) return;
  const data = await api(`/api/codex/login/${encodeURIComponent(currentSessionId)}`);
  const out = String(data.output || "");
  if (out.length > lastOutLen) {
    appendTerm(out.slice(lastOutLen));
    lastOutLen = out.length;
  }
  if (data.done && data.exit) {
    appendTerm(`\n\n[exit] code=${data.exit.exitCode} signal=${data.exit.signal || ""}\n`);
    setStatus("Login session finished. Refresh profiles.", "good");
    loadProfiles().catch(() => {});
    stopPolling();
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    pollSessionOnce().catch(() => {});
  }, 800);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function startLogin() {
  setStatus("Starting Codex OAuth session...", "");
  const data = await api("/api/codex/login", { method: "POST", body: JSON.stringify({}) });
  const sessionId = data.sessionId;
  currentSessionId = sessionId;
  lastOutLen = 0;
  openDialog();
  appendTerm("[session] " + sessionId + "\n\n");

  // Always poll at least once so the modal isn't blank.
  await pollSessionOnce().catch(() => {});
  startPolling();

  const pwd = encodeURIComponent(getPassword() || "");
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?sessionId=${encodeURIComponent(sessionId)}&password=${pwd}`);
  ws.onopen = () => {
    // Prefer streaming when WebSockets work.
    stopPolling();
  };
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "output") appendTerm(msg.data || "");
    if (msg.type === "exit") {
      appendTerm(`\n\n[exit] code=${msg.exitCode} signal=${msg.signal || ""}\n`);
      setStatus("Login session finished. Refresh profiles.", "good");
      loadProfiles().catch(() => {});
    }
  };
  ws.onerror = () => {
    setStatus("WebSocket error.", "bad");
    startPolling();
  };
  ws.onclose = () => {
    // Fall back to polling if WS is blocked.
    startPolling();
  };
}

function sendInputLine() {
  let v = $("termInput").value;
  if (!v) return;
  // Some browsers/extensions insert newlines/whitespace when pasting long URLs.
  // OpenClaw expects the redirect URL on one line.
  const trimmed = String(v).trim();
  const looksLikeRedirect =
    /^https?:\/\//i.test(trimmed) ||
    trimmed.includes("localhost:1455") ||
    trimmed.includes("/auth/callback") ||
    (trimmed.includes("code=") && trimmed.includes("state=")) ||
    trimmed.length > 200;
  v = looksLikeRedirect ? trimmed.replace(/[\s\r\n]+/g, "") : trimmed;
  $("termInput").value = "";
  const payload = { type: "input", data: v + "\r\n" };
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
    return;
  }
  if (!currentSessionId) return;
  api(`/api/codex/login/${encodeURIComponent(currentSessionId)}/input`, {
    method: "POST",
    body: JSON.stringify({ data: payload.data })
  }).catch(() => {});
}

async function init() {
  setStatus("Loading...", "");
  $("password").value = getPassword();

  // Autofill can happen after JS runs; this makes data appear without Refresh.
  $("password").addEventListener("input", () => scheduleReloadAllSoon());
  $("password").addEventListener("change", () => scheduleReloadAllSoon());

  $("savePwd").addEventListener("click", () => {
    setPassword($("password").value || "");
    reloadAll().catch(() => {});
    setStatus("Saved password.", "good");
  });
  $("refresh").addEventListener("click", () => {
    reloadAll().catch((e) => setStatus(e.message, "bad"));
  });
  $("refreshUsage").addEventListener("click", () => {
    setStatus("Refreshing usage...", "");
    api("/api/usage/refresh", { method: "POST", body: JSON.stringify({}) })
      .then(() => reloadAll())
      .then(() => setStatus("Usage refreshed.", "good"))
      .catch((e) => setStatus(e.message, "bad"));
  });
  $("startLogin").addEventListener("click", () => {
    startLogin().catch((e) => setStatus(e.message, "bad"));
  });
  $("loadOrder").addEventListener("click", () => {
    loadOrder().then(() => setStatus("Loaded order.", "good")).catch((e) => setStatus(e.message, "bad"));
  });
  $("saveOrder").addEventListener("click", () => {
    saveOrder().then(() => setStatus("Saved order.", "good")).catch((e) => setStatus(e.message, "bad"));
  });
  $("rrSave").addEventListener("click", () => {
    saveRr().then(() => setStatus("Saved round-robin.", "good")).catch((e) => setStatus(e.message, "bad"));
  });
  $("budgetSave").addEventListener("click", () => {
    const v = Number($("budgetDefaultLimit").value || 100);
    api("/api/budget", { method: "POST", body: JSON.stringify({ limitDefault: v }) })
      .then(() => loadBudget())
      .then(() => loadProfiles())
      .then(() => setStatus("Saved budget.", "good"))
      .catch((e) => setStatus(e.message, "bad"));
  });
  $("budgetResetAll").addEventListener("click", () => {
    api("/api/budget/reset", { method: "POST", body: JSON.stringify({}) })
      .then(() => loadBudget())
      .then(() => loadProfiles())
      .then(() => setStatus("Budget reset.", "good"))
      .catch((e) => setStatus(e.message, "bad"));
  });
  $("send").addEventListener("click", (ev) => {
    ev.preventDefault();
    sendInputLine();
  });
  $("termInput").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      sendInputLine();
    }
  });

  try {
    await reloadAll();
    updateStatusFromOrder();

    // Auto-refresh only when data changes (auth store mtime/size or RR config).
    setInterval(() => {
      if (document.visibilityState !== "visible") return;
      pollState().catch(() => {});
    }, 1000);
  } catch (e) {
    setStatus(String(e.message || e), "bad");
    startBootPolling();
  }
}

async function pollState() {
  const s = await api("/api/state");
  const store = s && s.store ? s.store : {};
  const cfg = s && s.config ? s.config : {};
  const rr = s && s.roundRobin ? s.roundRobin : {};
  const sig = `${store.mtimeMs || 0}:${store.size || 0}:${cfg.mtimeMs || 0}:${cfg.size || 0}:${rr.enabled ? 1 : 0}:${rr.intervalMs || 0}`;
  if (sig === lastStateSig) return;
  lastStateSig = sig;
  await reloadAll();
  updateStatusFromOrder();
}

init();
