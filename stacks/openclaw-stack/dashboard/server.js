/* eslint-disable no-console */

const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");

const express = require("express");
const pty = require("node-pty");
const WebSocket = require("ws");

const BIND = process.env.BIND || "0.0.0.0";
const PORT = Number(process.env.PORT || "18888");
const DEFAULT_AGENT = process.env.OPENCLAW_AGENT || "main";

const RR_ENABLED_BY_DEFAULT = String(process.env.RR_ENABLED_BY_DEFAULT || "").trim() === "1";
const RR_INTERVAL_MS = Number(process.env.RR_INTERVAL_MS || 1500);

const USAGE_BASE_URL = String(process.env.CODEX_USAGE_BASE_URL || "https://chatgpt.com/backend-api").trim().replace(/\/+$/, "");
const USAGE_CACHE_TTL_MS = Number(process.env.USAGE_CACHE_TTL_MS || 5 * 60_000);
const USAGE_TIMEOUT_MS = Number(process.env.USAGE_TIMEOUT_MS || 15_000);

function tryKillCallbackListener1455() {
  // Best-effort cleanup: previous interactive login sessions can leave a listener
  // on 127.0.0.1:1455, which makes Codex OAuth fall back to manual paste.
  // This dashboard only starts one login at a time in practice, so it's safe.
  try {
    const out = execFileSync("ss", ["-ltnp"], { encoding: "utf8" });
    const line = String(out)
      .split("\n")
      .find((l) => l.includes("127.0.0.1:1455") && l.includes("pid="));
    if (!line) return;
    const m = /pid=(\d+)/.exec(line);
    if (!m) return;
    const pid = Number(m[1]);
    if (!Number.isFinite(pid) || pid <= 1) return;
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
    // If it doesn't exit quickly, hard kill.
    const start = Date.now();
    while (Date.now() - start < 800) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  } catch {}
}

function readJsonFileSync(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function atomicWriteJson(filePath, value, mode) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const json = JSON.stringify(value, null, 2) + "\n";
  fs.writeFileSync(tmp, json, { mode: mode ?? 0o600 });
  fs.renameSync(tmp, filePath);
  try {
    fs.chmodSync(filePath, mode ?? 0o600);
  } catch {}
}

function getGatewayPassword() {
  try {
    const cfgPath = path.join(os.homedir(), ".openclaw", "openclaw.json");
    const cfg = readJsonFileSync(cfgPath);
    const mode = cfg?.gateway?.auth?.mode;
    const pwd = cfg?.gateway?.auth?.password;
    if (mode === "password" && typeof pwd === "string" && pwd.trim()) return pwd;
  } catch {}
  return null;
}

function resolveAgentDir(agentId) {
  // OpenClaw keeps per-agent state under `~/.openclaw/agents/<id>/agent/`.
  // Older assumptions used `~/.openclaw/agents/<id>/` directly; support both.
  const base = path.join(os.homedir(), ".openclaw", "agents", agentId);
  const nested = path.join(base, "agent");
  try {
    if (fs.existsSync(nested)) return nested;
  } catch {}
  return base;
}

function resolveAuthStorePath(agentId) {
  return path.join(resolveAgentDir(agentId), "auth-profiles.json");
}

function base64UrlToUtf8(input) {
  const raw = String(input || "");
  const b64 = raw.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((raw.length + 3) % 4);
  return Buffer.from(b64, "base64").toString("utf8");
}

function tryDecodeJwtPayload(token) {
  const t = String(token || "").trim();
  const parts = t.split(".");
  if (parts.length < 2) return null;
  try {
    return JSON.parse(base64UrlToUtf8(parts[1]));
  } catch {
    return null;
  }
}

function inferChatgptAccountIdFromCred(cred) {
  const payload = tryDecodeJwtPayload(cred && typeof cred.access === "string" ? cred.access : "");
  if (!payload || typeof payload !== "object") return undefined;
  const auth = payload["https://api.openai.com/auth"];
  const id = auth && typeof auth === "object" ? auth.chatgpt_account_id : undefined;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof payload.chatgpt_account_id === "string" && payload.chatgpt_account_id.trim()) return payload.chatgpt_account_id.trim();
  return undefined;
}

function inferEmailFromCred(cred, profileId) {
  if (cred && typeof cred.email === "string" && cred.email.trim()) return cred.email.trim();
  // If user renamed profile IDs to include email: openai-codex:you@gmail.com
  const pid = String(profileId || "");
  if (pid.startsWith("openai-codex:") && pid.includes("@")) return pid.slice("openai-codex:".length);
  // OpenAI access tokens are JWTs that often contain an email claim.
  const payload = tryDecodeJwtPayload(cred && typeof cred.access === "string" ? cred.access : "");
  const direct = payload && typeof payload.email === "string" ? payload.email : null;
  if (direct) return direct;
  const prof = payload && payload["https://api.openai.com/profile"];
  const nested = prof && typeof prof.email === "string" ? prof.email : null;
  if (nested) return nested;
  return undefined;
}

function sanitizeProfileSuffix(input) {
  const s = String(input || "").trim().toLowerCase();
  if (!s) return "";
  // Keep args safe to pass through CLI and JSON keys predictable.
  return s.replace(/[^a-z0-9@._+-]/g, "_");
}

function makeUniqueProfileId(store, desiredId) {
  const base = String(desiredId || "").trim();
  if (!base) return "";
  const exists = (id) => Boolean(store && store.profiles && Object.prototype.hasOwnProperty.call(store.profiles, id));
  if (!exists(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const next = `${base}-${i}`;
    if (!exists(next)) return next;
  }
  return `${base}-${Date.now().toString(16)}`;
}

async function renameProfileId(agent, fromId, toId) {
  const store = readAuthStore(agent);
  if (!store.profiles || typeof store.profiles !== "object") store.profiles = {};
  if (!store.profiles[fromId]) return { ok: false, error: "fromId not found" };
  if (store.profiles[toId]) return { ok: false, error: "toId already exists" };

  store.profiles[toId] = store.profiles[fromId];
  delete store.profiles[fromId];
  if (store.usageStats && typeof store.usageStats === "object" && store.usageStats[fromId]) {
    store.usageStats[toId] = store.usageStats[fromId];
    delete store.usageStats[fromId];
  }
  writeAuthStore(agent, store);

  // Keep dashboard-local budget config consistent.
  try {
    const rem = getRemainingConfig(agent);
    let dirty = false;
    for (const key of ["limits", "used", "seenLastUsed"]) {
      if (!rem[key] || typeof rem[key] !== "object") continue;
      if (!Object.prototype.hasOwnProperty.call(rem[key], fromId)) continue;
      rem[key][toId] = rem[key][fromId];
      delete rem[key][fromId];
      dirty = true;
    }
    if (dirty) persistRemainingConfig(agent, rem);
  } catch {}

  // Keep the per-agent order override consistent if present.
  const order = await getAuthOrder(agent);
  if (Array.isArray(order.order) && order.order.length) {
    const next = order.order.map((x) => (String(x) === fromId ? toId : String(x)));
    if (next.join("\n") !== order.order.map(String).join("\n")) {
      await setAuthOrder(agent, next);
    }
  }
  return { ok: true };
}

async function autoParkDefaultProfile(agent) {
  // OpenClaw's `openai-codex` login currently writes to `openai-codex:default`.
  // To support multiple accounts, we "park" any existing default profile to a
  // stable id before starting a new login.
  const store = readAuthStore(agent);
  const fromId = "openai-codex:default";
  const cred = store && store.profiles ? store.profiles[fromId] : null;
  if (!cred || typeof cred !== "object") return { ok: true, parked: false };

  const email = inferEmailFromCred(cred, fromId);
  const suffix = sanitizeProfileSuffix(email || "");
  const baseToId = suffix ? `openai-codex:${suffix}` : `openai-codex:default-${Date.now().toString(16)}`;
  const toId = makeUniqueProfileId(store, baseToId);
  if (!toId || toId === fromId) return { ok: true, parked: false };
  const r = await renameProfileId(agent, fromId, toId);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, parked: true, fromId, toId };
}

async function autoRenameNewDefaultProfile(agent) {
  // After a login finishes, rename the newly written `openai-codex:default`
  // profile to an email-based id so subsequent logins don't overwrite it.
  const store = readAuthStore(agent);
  const fromId = "openai-codex:default";
  const cred = store && store.profiles ? store.profiles[fromId] : null;
  if (!cred || typeof cred !== "object") return { ok: true, renamed: false };

  const email = inferEmailFromCred(cred, fromId);
  const suffix = sanitizeProfileSuffix(email || "");
  const baseToId = suffix ? `openai-codex:${suffix}` : `openai-codex:oauth-${Date.now().toString(16)}`;
  const toId = makeUniqueProfileId(store, baseToId);
  if (!toId || toId === fromId) return { ok: true, renamed: false };
  const r = await renameProfileId(agent, fromId, toId);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, renamed: true, fromId, toId, email };
}

function readAuthStore(agentId) {
  const storePath = resolveAuthStorePath(agentId);
  if (!fs.existsSync(storePath)) {
    return { version: 1, profiles: {} };
  }
  const store = readJsonFileSync(storePath);
  if (!store || typeof store !== "object") return { version: 1, profiles: {} };
  if (!store.profiles || typeof store.profiles !== "object") store.profiles = {};
  if (!store.version) store.version = 1;
  return store;
}

function writeAuthStore(agentId, store) {
  const storePath = resolveAuthStorePath(agentId);
  fs.mkdirSync(path.dirname(storePath), { recursive: true, mode: 0o700 });
  atomicWriteJson(storePath, store, 0o600);
}

function rrConfigPath(agentId) {
  return path.join(resolveAgentDir(agentId), "codex-dashboard.json");
}

function readRrConfig(agentId) {
  const p = rrConfigPath(agentId);
  try {
    if (!fs.existsSync(p)) return null;
    const cfg = readJsonFileSync(p);
    if (!cfg || typeof cfg !== "object") return null;
    return {
      enabled: Boolean(cfg.enabled),
      intervalMs: Number.isFinite(Number(cfg.intervalMs)) ? Number(cfg.intervalMs) : undefined,
      restartGateway: typeof cfg.restartGateway === "boolean" ? cfg.restartGateway : undefined,
      limitDefault: Number.isFinite(Number(cfg.limitDefault)) ? Number(cfg.limitDefault) : undefined,
      limits: cfg.limits && typeof cfg.limits === "object" ? cfg.limits : undefined,
      used: cfg.used && typeof cfg.used === "object" ? cfg.used : undefined,
      seenLastUsed: cfg.seenLastUsed && typeof cfg.seenLastUsed === "object" ? cfg.seenLastUsed : undefined
    };
  } catch {
    return null;
  }
}

function writeRrConfig(agentId, cfg) {
  const p = rrConfigPath(agentId);
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  } catch {}
  atomicWriteJson(
    p,
    {
      enabled: Boolean(cfg.enabled),
      intervalMs: Number(cfg.intervalMs || RR_INTERVAL_MS),
      restartGateway: typeof cfg.restartGateway === "boolean" ? cfg.restartGateway : true,
      limitDefault: Number.isFinite(Number(cfg.limitDefault)) ? Number(cfg.limitDefault) : 100,
      limits: cfg.limits && typeof cfg.limits === "object" ? cfg.limits : {},
      used: cfg.used && typeof cfg.used === "object" ? cfg.used : {},
      seenLastUsed: cfg.seenLastUsed && typeof cfg.seenLastUsed === "object" ? cfg.seenLastUsed : {}
    },
    0o600
  );
}

function getRemainingConfig(agentId) {
  const cfg = readRrConfig(agentId) || {};
  const limitDefault = Number.isFinite(Number(cfg.limitDefault)) ? Number(cfg.limitDefault) : 100;
  const limits = cfg.limits && typeof cfg.limits === "object" ? cfg.limits : {};
  const used = cfg.used && typeof cfg.used === "object" ? cfg.used : {};
  const seenLastUsed = cfg.seenLastUsed && typeof cfg.seenLastUsed === "object" ? cfg.seenLastUsed : {};
  return { limitDefault, limits, used, seenLastUsed, raw: cfg };
}

function persistRemainingConfig(agentId, state) {
  const raw = state && state.raw && typeof state.raw === "object" ? state.raw : {};
  writeRrConfig(agentId, {
    ...raw,
    limitDefault: state.limitDefault,
    limits: state.limits,
    used: state.used,
    seenLastUsed: state.seenLastUsed
  });
}

function getCodexProfileIdsFromStore(store) {
  const profiles = store && typeof store === "object" ? store.profiles : null;
  if (!profiles || typeof profiles !== "object") return [];
  return Object.entries(profiles)
    .filter(([, cred]) => cred && typeof cred === "object" && cred.provider === "openai-codex")
    .map(([profileId]) => String(profileId))
    .filter(Boolean)
    .sort((a, b) => (a < b ? -1 : 1));
}

function getCodexLastUsedFromStore(store) {
  const usage = store && typeof store === "object" && store.usageStats && typeof store.usageStats === "object" ? store.usageStats : {};
  const out = {};
  for (const [profileId, st] of Object.entries(usage)) {
    if (!st || typeof st !== "object") continue;
    if (typeof st.lastUsed === "number") out[String(profileId)] = st.lastUsed;
  }
  return out;
}

// --- Usage API (chatgpt.com/backend-api/wham/usage) cache
const usageCache = new Map();

function getUsageCacheKey(agentId, profileId) {
  return `${agentId}::${profileId}`;
}

function readUsageCache(agentId, profileId) {
  const k = getUsageCacheKey(agentId, profileId);
  const v = usageCache.get(k);
  if (!v || typeof v !== "object") return null;
  if (v.updatedAt && Date.now() - v.updatedAt > USAGE_CACHE_TTL_MS) return null;
  return v;
}

function writeUsageCache(agentId, profileId, value) {
  usageCache.set(getUsageCacheKey(agentId, profileId), value);
}

function mapUsageWindowToRate(window, now) {
  if (!window || typeof window !== "object") return null;
  const usedPercentRaw = window.used_percent;
  const usedPercent = Number.isFinite(Number(usedPercentRaw)) ? Number(usedPercentRaw) : null;
  const remaining = usedPercent === null ? null : Math.max(0, 100 - usedPercent);
  const resetAt =
    typeof window.reset_at === "number"
      ? window.reset_at * 1000
      : typeof window.reset_after_seconds === "number"
        ? now + window.reset_after_seconds * 1000
        : null;
  if (remaining === null && resetAt === null) return null;
  return { limit: 100, remaining: remaining === null ? undefined : remaining, resetAt: resetAt === null ? undefined : resetAt };
}

function classifyUsageWindows(a, b, now) {
  const A = a && typeof a === "object" ? a : null;
  const B = b && typeof b === "object" ? b : null;
  if (!A && !B) return { fiveHour: null, weekly: null };
  if (A && !B) {
    // Some plans only expose one window. In the ChatGPT UI this shows up as the
    // weekly limiter, so label it weekly to match user expectations.
    return { fiveHour: null, weekly: A };
  }
  if (!A && B) return { fiveHour: null, weekly: B };

  const aReset = typeof A.resetAt === "number" ? A.resetAt : null;
  const bReset = typeof B.resetAt === "number" ? B.resetAt : null;
  // Heuristic: the window that resets further in the future is weekly.
  if (aReset !== null && bReset !== null) {
    if (aReset >= bReset) return { weekly: A, fiveHour: B };
    return { weekly: B, fiveHour: A };
  }

  // Fallback: if only one window has resetAt, decide based on time-to-reset.
  const pick = (w) => {
    const r = typeof w.resetAt === "number" ? w.resetAt : null;
    if (r === null) return null;
    const ms = r - now;
    return ms > 12 * 60 * 60 * 1000 ? "weekly" : "fiveHour";
  };
  const aType = pick(A);
  const bType = pick(B);
  if (aType === "weekly" && bType !== "weekly") return { weekly: A, fiveHour: B };
  if (bType === "weekly" && aType !== "weekly") return { weekly: B, fiveHour: A };

  // Last resort: keep primary as weekly.
  return { weekly: A, fiveHour: B };
}

async function fetchUsageForCred(cred) {
  const token = cred && typeof cred.access === "string" ? cred.access.trim() : "";
  if (!token) return { ok: false, error: "missing access token" };
  const accountId = inferChatgptAccountIdFromCred(cred);
  const url = `${USAGE_BASE_URL}/wham/usage`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "User-Agent": "codex-cli",
    Accept: "application/json"
  };
  if (accountId) headers["ChatGPT-Account-Id"] = accountId;

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), USAGE_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { method: "GET", headers, signal: controller.signal });
  } catch (e) {
    clearTimeout(t);
    const msg = String(e && e.message ? e.message : e);
    if (msg.toLowerCase().includes("aborted")) return { ok: false, error: `timeout after ${USAGE_TIMEOUT_MS}ms` };
    return { ok: false, error: msg };
  }
  clearTimeout(t);

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    const trimmed = String(text || "").trim();
    return { ok: false, error: `http ${res.status}${trimmed ? `: ${trimmed.slice(0, 180)}` : ""}` };
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `invalid json: ${String(e && e.message ? e.message : e)}` };
  }
  const details = (() => {
    if (payload && payload.rate_limit) return payload.rate_limit;
    const additional = payload && Array.isArray(payload.additional_rate_limits) ? payload.additional_rate_limits : [];
    const preferred = additional.find((x) => {
      const feature = x && typeof x.metered_feature === "string" ? x.metered_feature.trim().toLowerCase() : "";
      const name = x && typeof x.limit_name === "string" ? x.limit_name.trim().toLowerCase() : "";
      return feature === "codex" || name === "codex";
    });
    if (preferred && preferred.rate_limit) return preferred.rate_limit;
    const any = additional.find((x) => x && x.rate_limit);
    return any ? any.rate_limit : null;
  })();
  const now = Date.now();
  const w1 = mapUsageWindowToRate(details && details.primary_window, now);
  const w2 = mapUsageWindowToRate(details && details.secondary_window, now);
  const { fiveHour, weekly } = classifyUsageWindows(w1, w2, now);
  if (!fiveHour && !weekly) {
    return { ok: false, error: "no usable windows" };
  }
  return { ok: true, planType: payload && payload.plan_type ? String(payload.plan_type) : undefined, fiveHour, weekly, fetchedAt: now };
}

function normalizeOrderWithProfiles(order, profileIds) {
  const ids = Array.isArray(profileIds) ? profileIds.map(String).filter(Boolean) : [];
  const seen = new Set();
  const next = [];
  const cur = Array.isArray(order) ? order.map(String) : [];
  for (const x of cur) {
    if (!ids.includes(x)) continue;
    if (seen.has(x)) continue;
    seen.add(x);
    next.push(x);
  }
  for (const x of ids) {
    if (seen.has(x)) continue;
    seen.add(x);
    next.push(x);
  }
  return next;
}

function listCodexProfiles(agentId) {
  const store = readAuthStore(agentId);
  const entries = Object.entries(store.profiles || {});
  const usage = store && typeof store === "object" && store.usageStats && typeof store.usageStats === "object" ? store.usageStats : {};

  // Update per-profile "used" counters based on changes to usageStats.lastUsed.
  // This is a dashboard-local budget counter (default limit=100), not an
  // official provider quota.
  const rem = getRemainingConfig(agentId);
  let remDirty = false;
  for (const [profileId, st] of Object.entries(usage || {})) {
    if (!st || typeof st !== "object") continue;
    const lastUsed = typeof st.lastUsed === "number" ? st.lastUsed : 0;
    if (!lastUsed) continue;
    const prev = Number(rem.seenLastUsed[profileId] || 0);
    if (!prev) {
      rem.seenLastUsed[profileId] = lastUsed;
      remDirty = true;
      continue;
    }
    if (lastUsed > prev) {
      rem.seenLastUsed[profileId] = lastUsed;
      rem.used[profileId] = Number(rem.used[profileId] || 0) + 1;
      remDirty = true;
    }
  }
  if (remDirty) {
    try {
      persistRemainingConfig(agentId, rem);
    } catch {}
  }

  const profiles = entries
    .filter(([, cred]) => cred && typeof cred === "object" && cred.provider === "openai-codex")
    .map(([profileId, cred]) => ({
      profileId,
      type: cred.type,
      provider: cred.provider,
      email: inferEmailFromCred(cred, profileId),
      lastUsed:
        usage && usage[profileId] && typeof usage[profileId] === "object" && typeof usage[profileId].lastUsed === "number"
          ? usage[profileId].lastUsed
          : undefined,
      remaining: (() => {
        const cached = readUsageCache(agentId, profileId);
        if (cached && cached.ok && (cached.weekly || cached.fiveHour)) {
          const pick = cached.weekly || cached.fiveHour;
          const remaining = typeof pick.remaining === "number" ? pick.remaining : null;
          const limit = typeof pick.limit === "number" ? pick.limit : 100;
          const pct = remaining === null ? null : limit > 0 ? Math.round((remaining / limit) * 100) : 0;
          if (pct !== null) {
            return {
              pct,
              remaining,
              limit,
              used: limit - remaining,
              source: "usage-api",
              updatedAt: cached.updatedAt,
              planType: cached.planType,
              windows: { fiveHour: cached.fiveHour, weekly: cached.weekly }
            };
          }
        }
        const limitRaw = rem.limits && Object.prototype.hasOwnProperty.call(rem.limits, profileId) ? rem.limits[profileId] : undefined;
        const limit = Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : rem.limitDefault;
        const usedCount = Number(rem.used && rem.used[profileId] ? rem.used[profileId] : 0);
        const remaining = Math.max(0, limit - usedCount);
        const pct = limit > 0 ? Math.round((remaining / limit) * 100) : 0;
        return { pct, remaining, limit, used: usedCount, source: "local" };
      })(),
      expiresAt:
        typeof cred.expiresAt === "number"
          ? cred.expiresAt
          : typeof cred.expires === "number"
            ? cred.expires
            : undefined,
      hasRefresh: typeof cred.refresh === "string" && cred.refresh.trim().length > 0
    }))
    .sort((a, b) => (a.profileId < b.profileId ? -1 : 1));

  return {
    storeMeta: { version: store.version ?? 1 },
    profiles,
    remainingMeta: { source: "local" }
  };
}

function clampNonNegInt(n, max = 1_000_000) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  const i = Math.floor(x);
  if (i < 0) return 0;
  if (i > max) return max;
  return i;
}

function validateProfileIdMaybe(profileId) {
  const id = String(profileId || "").trim();
  if (!id) return null;
  if (id.length > 200) return null;
  if (!id.startsWith("openai-codex:")) return null;
  if (/\s/.test(id)) return null;
  return id;
}

async function getAuthOrder(agentId) {
  const store = readAuthStore(agentId);
  const raw = store && typeof store === "object" ? store.order : null;
  if (!raw || typeof raw !== "object") {
    const s = getRrState(agentId);
    if (s && s.enabled) {
      const pool = rrPoolFromStore(store);
      const active = rrActiveFromStore(store) || (pool.length ? pool[0] : null);
      if (active) rrEnsureActiveInStore(agentId, store, active);
      return { order: active ? [String(active)] : [] };
    }
    return { order: [] };
  }
  const list = raw["openai-codex"];
  if (!Array.isArray(list)) {
    const s = getRrState(agentId);
    if (s && s.enabled) {
      const pool = rrPoolFromStore(store);
      const active = rrActiveFromStore(store) || (pool.length ? pool[0] : null);
      if (active) rrEnsureActiveInStore(agentId, store, active);
      return { order: active ? [String(active)] : [] };
    }
    return { order: [] };
  }
  return { order: list.map(String).filter(Boolean) };
}

async function setAuthOrder(agentId, profileIds) {
  const ids = Array.isArray(profileIds) ? profileIds.map(String).map((s) => s.trim()).filter(Boolean) : [];
  const store = readAuthStore(agentId);
  if (!store || typeof store !== "object") return { ok: false, error: "invalid store" };

  if (!ids.length) {
    // Clear override: remove provider key and delete `order` if now empty.
    if (store.order && typeof store.order === "object") {
      try {
        delete store.order["openai-codex"];
      } catch {}
      if (Object.keys(store.order).length === 0) {
        try {
          delete store.order;
        } catch {}
      }
      writeAuthStore(agentId, store);
    }
    return { ok: true };
  }

  if (!store.order || typeof store.order !== "object") store.order = {};
  store.order["openai-codex"] = ids;
  writeAuthStore(agentId, store);
  return { ok: true };
}

// --- Round-robin controller (file-backed order rotation)
const rr = new Map();

function getRrState(agent) {
  if (!rr.has(agent)) {
    const cfg = readRrConfig(agent) || {};
    rr.set(agent, {
      enabled: typeof cfg.enabled === "boolean" ? cfg.enabled : RR_ENABLED_BY_DEFAULT,
      intervalMs: Number.isFinite(Number(cfg.intervalMs)) ? Number(cfg.intervalMs) : RR_INTERVAL_MS,
      restartGateway: typeof cfg.restartGateway === "boolean" ? cfg.restartGateway : true,
      lastMaxUsed: 0,
      lastRotateAt: 0,
      lastCheckAt: 0,
      lastRestartAt: 0
    });
  }
  return rr.get(agent);
}

function getMaxLastUsed(lastUsedMap) {
  let max = 0;
  for (const v of Object.values(lastUsedMap || {})) {
    if (typeof v === "number" && v > max) max = v;
  }
  return max;
}

function rotateOnce(list) {
  const a = Array.isArray(list) ? list.slice() : [];
  if (a.length <= 1) return a;
  a.push(a.shift());
  return a;
}

function getEffectiveOrder(store) {
  const ids = getCodexProfileIdsFromStore(store);
  const cur = store && store.order && typeof store.order === "object" ? store.order["openai-codex"] : null;
  const normalized = normalizeOrderWithProfiles(cur, ids);
  return { ids, order: normalized };
}

function rrPoolFromStore(store) {
  // Deterministic pool: stable sort by profile id.
  return getCodexProfileIdsFromStore(store);
}

function rrActiveFromStore(store) {
  const raw = store && store.order && typeof store.order === "object" ? store.order["openai-codex"] : null;
  if (!Array.isArray(raw) || !raw.length) return null;
  const x = String(raw[0] || "").trim();
  return x || null;
}

function rrEnsureActiveInStore(agentId, store, activeProfileId) {
  if (!store.order || typeof store.order !== "object") store.order = {};
  store.order["openai-codex"] = [String(activeProfileId)];
  writeAuthStore(agentId, store);
}

function tryRestartGateway(state) {
  const now = Date.now();
  if (!state || !state.restartGateway) return;
  // Throttle restarts.
  if (state.lastRestartAt && now - state.lastRestartAt < 1500) return;
  try {
    execFileSync("systemctl", ["--user", "restart", "openclaw-gateway.service"], { stdio: "ignore" });
    state.lastRestartAt = now;
  } catch {}
}

async function rrTickAgent(agentId) {
  const state = getRrState(agentId);
  if (!state.enabled) return;

  const store = readAuthStore(agentId);
  const pool = rrPoolFromStore(store);
  if (pool.length <= 1) return;

  // Determine current active profile.
  let active = rrActiveFromStore(store);
  if (!active || !pool.includes(active)) active = pool[0];

  const lastUsed = getCodexLastUsedFromStore(store);
  const maxUsed = getMaxLastUsed(lastUsed);
  if (!state.lastMaxUsed) state.lastMaxUsed = maxUsed;

  // Rotate only when we observe a new usage event.
  if (maxUsed && maxUsed > state.lastMaxUsed) {
    const idx = Math.max(0, pool.indexOf(active));
    const nextActive = pool[(idx + 1) % pool.length];
    rrEnsureActiveInStore(agentId, store, nextActive);
    tryRestartGateway(state);
    state.lastMaxUsed = maxUsed;
    state.lastRotateAt = Date.now();
  }
}

let rrTimer = null;
function startRrTimer() {
  if (rrTimer) return;
  rrTimer = setInterval(() => {
    for (const [agentId, state] of rr.entries()) {
      if (!state || !state.enabled) continue;
      const now = Date.now();
      const every = Number(state.intervalMs || RR_INTERVAL_MS);
      if (state.lastCheckAt && now - state.lastCheckAt < every) continue;
      state.lastCheckAt = now;
      rrTickAgent(agentId).catch(() => {});
    }
  }, 250);
  rrTimer.unref?.();
}

startRrTimer();

const requiredPassword = process.env.DASH_PASSWORD || getGatewayPassword();
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));

function authMiddleware(req, res, next) {
  if (!requiredPassword) return next();
  const supplied = String(req.headers["x-auth-password"] || "");
  if (supplied === requiredPassword) return next();
  return res.status(401).json({ error: "unauthorized" });
}

app.get("/api/meta", (_req, res) => {
  res.json({
    ok: true,
    requirePassword: Boolean(requiredPassword),
    agent: DEFAULT_AGENT
  });
});

app.get("/api/state", authMiddleware, (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  const storePath = resolveAuthStorePath(agent);
  let stat = { mtimeMs: 0, size: 0 };
  try {
    const s = fs.statSync(storePath);
    stat = { mtimeMs: Math.floor(s.mtimeMs || 0), size: Number(s.size || 0) };
  } catch {}

  const cfgPath = rrConfigPath(agent);
  let cfgStat = { mtimeMs: 0, size: 0 };
  try {
    const s = fs.statSync(cfgPath);
    cfgStat = { mtimeMs: Math.floor(s.mtimeMs || 0), size: Number(s.size || 0) };
  } catch {}
  const rrs = getRrState(agent);
  res.json({
    ok: true,
    agent,
    store: stat,
    config: cfgStat,
    roundRobin: { enabled: Boolean(rrs.enabled), intervalMs: Number(rrs.intervalMs || RR_INTERVAL_MS) }
  });
});

app.get("/api/profiles", authMiddleware, (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  res.json({ ok: true, agent, ...listCodexProfiles(agent) });
});

app.get("/api/budget", authMiddleware, (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  const rem = getRemainingConfig(agent);
  res.json({ ok: true, agent, limitDefault: rem.limitDefault, limits: rem.limits, used: rem.used });
});

app.post("/api/usage/refresh", authMiddleware, async (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const profileId = String(req.body?.profileId || "").trim();
  const store = readAuthStore(agent);
  const targets = [];
  for (const [pid, cred] of Object.entries(store.profiles || {})) {
    if (!cred || typeof cred !== "object") continue;
    if (cred.provider !== "openai-codex") continue;
    if (profileId && pid !== profileId) continue;
    targets.push({ pid, cred });
  }
  if (!targets.length) return res.status(404).json({ ok: false, error: "no profiles" });

  const results = [];
  for (const t of targets) {
    const r = await fetchUsageForCred(t.cred);
    if (r && r.ok) {
      writeUsageCache(agent, t.pid, {
        ok: true,
        updatedAt: Date.now(),
        planType: r.planType,
        fiveHour: r.fiveHour,
        weekly: r.weekly
      });
      results.push({ profileId: t.pid, ok: true, planType: r.planType });
    } else {
      writeUsageCache(agent, t.pid, { ok: false, updatedAt: Date.now(), error: r && r.error ? r.error : "failed" });
      results.push({ profileId: t.pid, ok: false, error: r && r.error ? r.error : "failed" });
    }
  }
  res.json({ ok: true, agent, results });
});

app.post("/api/budget", authMiddleware, (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const rem = getRemainingConfig(agent);
  let dirty = false;

  if (Object.prototype.hasOwnProperty.call(req.body || {}, "limitDefault")) {
    const v = clampNonNegInt(req.body.limitDefault, 100_000);
    if (v === null) return res.status(400).json({ ok: false, error: "invalid limitDefault" });
    rem.limitDefault = v;
    dirty = true;
  }

  if (Object.prototype.hasOwnProperty.call(req.body || {}, "profileId")) {
    const profileId = validateProfileIdMaybe(req.body.profileId);
    if (!profileId) return res.status(400).json({ ok: false, error: "invalid profileId" });

    if (Object.prototype.hasOwnProperty.call(req.body || {}, "limit")) {
      const raw = req.body.limit;
      if (raw === null || raw === "") {
        try {
          delete rem.limits[profileId];
        } catch {}
        dirty = true;
      } else {
        const v = clampNonNegInt(raw, 100_000);
        if (v === null) return res.status(400).json({ ok: false, error: "invalid limit" });
        rem.limits[profileId] = v;
        dirty = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, "used")) {
      const raw = req.body.used;
      if (raw === null || raw === "") {
        try {
          delete rem.used[profileId];
        } catch {}
        dirty = true;
      } else {
        const v = clampNonNegInt(raw, 1_000_000);
        if (v === null) return res.status(400).json({ ok: false, error: "invalid used" });
        rem.used[profileId] = v;
        dirty = true;
      }
    }

    if (req.body && req.body.reset === true) {
      rem.used[profileId] = 0;
      rem.seenLastUsed[profileId] = 0;
      dirty = true;
    }
  }

  if (dirty) {
    try {
      persistRemainingConfig(agent, rem);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
    }
  }
  res.json({ ok: true, agent, limitDefault: rem.limitDefault, limits: rem.limits, used: rem.used });
});

app.post("/api/budget/reset", authMiddleware, (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const rem = getRemainingConfig(agent);
  const profileId = validateProfileIdMaybe(req.body?.profileId);
  if (profileId) {
    rem.used[profileId] = 0;
    rem.seenLastUsed[profileId] = 0;
  } else {
    rem.used = {};
    rem.seenLastUsed = {};
  }
  try {
    persistRemainingConfig(agent, rem);
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
  }
  res.json({ ok: true, agent });
});

app.post("/api/profiles/rename", authMiddleware, async (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const fromId = String(req.body?.fromId || "").trim();
  const toId = String(req.body?.toId || "").trim();
  if (!fromId || !toId) return res.status(400).json({ ok: false, error: "missing fromId/toId" });
  if (fromId === toId) return res.json({ ok: true, renamed: false });
  if (!toId.startsWith("openai-codex:")) return res.status(400).json({ ok: false, error: "toId must start with openai-codex:" });
  if (/\s/.test(toId)) return res.status(400).json({ ok: false, error: "toId must not contain whitespace" });
  if (toId.length > 160) return res.status(400).json({ ok: false, error: "toId too long" });

  const store = readAuthStore(agent);
  if (!store.profiles || typeof store.profiles !== "object") store.profiles = {};
  if (!store.profiles[fromId]) return res.status(404).json({ ok: false, error: "fromId not found" });
  if (store.profiles[toId]) return res.status(409).json({ ok: false, error: "toId already exists" });

  store.profiles[toId] = store.profiles[fromId];
  delete store.profiles[fromId];
  if (store.usageStats && typeof store.usageStats === "object" && store.usageStats[fromId]) {
    store.usageStats[toId] = store.usageStats[fromId];
    delete store.usageStats[fromId];
  }
  writeAuthStore(agent, store);

  // Keep the per-agent order override consistent if present.
  const order = await getAuthOrder(agent);
  if (Array.isArray(order.order) && order.order.length) {
    const next = order.order.map((x) => (String(x) === fromId ? toId : String(x)));
    // Only write if we actually changed something.
    if (next.join("\n") !== order.order.map(String).join("\n")) {
      await setAuthOrder(agent, next);
    }
  }

  res.json({ ok: true, renamed: true, fromId, toId });
});

app.get("/api/order", authMiddleware, async (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  const order = await getAuthOrder(agent);
  res.json({ ok: true, agent, ...order });
});

app.get("/api/roundrobin", authMiddleware, (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  const s = getRrState(agent);
  let pool = [];
  let activeProfileId = null;
  try {
    const store = readAuthStore(agent);
    pool = rrPoolFromStore(store);
    activeProfileId = rrActiveFromStore(store);
  } catch {}
  let nextProfileId = null;
  try {
    if (activeProfileId && pool.includes(activeProfileId) && pool.length > 1) {
      const idx = pool.indexOf(activeProfileId);
      nextProfileId = pool[(idx + 1) % pool.length];
    } else if (pool.length) {
      nextProfileId = pool[0];
    }
  } catch {}
  res.json({
    ok: true,
    agent,
    enabled: Boolean(s.enabled),
    intervalMs: Number(s.intervalMs || RR_INTERVAL_MS),
    restartGateway: Boolean(s.restartGateway),
    pool,
    activeProfileId,
    nextProfileId,
    lastRotateAt: Number(s.lastRotateAt || 0)
  });
});

app.post("/api/roundrobin", authMiddleware, (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const enabled = Boolean(req.body?.enabled);
  const intervalMs = Number(req.body?.intervalMs || RR_INTERVAL_MS);
  const restartGateway = req.body && Object.prototype.hasOwnProperty.call(req.body, "restartGateway") ? Boolean(req.body.restartGateway) : undefined;
  const s = getRrState(agent);
  s.enabled = enabled;
  s.intervalMs = Number.isFinite(intervalMs) && intervalMs >= 300 ? intervalMs : RR_INTERVAL_MS;
  if (typeof restartGateway === "boolean") s.restartGateway = restartGateway;
  try {
    writeRrConfig(agent, { enabled: s.enabled, intervalMs: s.intervalMs });
  } catch {}
  // Reset usage watermark so we don't instantly rotate on enable.
  try {
    const store = readAuthStore(agent);
    if (enabled) {
      const pool = rrPoolFromStore(store);
      const active = rrActiveFromStore(store) || (pool.length ? pool[0] : null);
      if (active) rrEnsureActiveInStore(agent, store, active);
    }
    s.lastMaxUsed = getMaxLastUsed(getCodexLastUsedFromStore(store));
  } catch {}
  startRrTimer();
  try {
    writeRrConfig(agent, { enabled: s.enabled, intervalMs: s.intervalMs, restartGateway: s.restartGateway });
  } catch {}
  res.json({ ok: true, agent, enabled: Boolean(s.enabled), intervalMs: s.intervalMs, restartGateway: Boolean(s.restartGateway) });
});

app.post("/api/order", authMiddleware, async (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const profileIds = Array.isArray(req.body?.profileIds) ? req.body.profileIds.map(String) : [];
  const result = await setAuthOrder(agent, profileIds);
  if (!result.ok) return res.status(400).json({ ok: false, error: result.stderr || result.stdout || result.error || "failed" });
  res.json({ ok: true });
});

app.delete("/api/profiles/:profileId", authMiddleware, (req, res) => {
  const agent = String(req.query.agent || DEFAULT_AGENT);
  const profileId = String(req.params.profileId || "");
  if (!profileId) return res.status(400).json({ ok: false, error: "missing profileId" });
  const store = readAuthStore(agent);
  if (!store.profiles || typeof store.profiles !== "object") store.profiles = {};
  if (!store.profiles[profileId]) return res.json({ ok: true, removed: false });
  delete store.profiles[profileId];
  if (store.usageStats && typeof store.usageStats === "object") {
    delete store.usageStats[profileId];
  }
  writeAuthStore(agent, store);

  // Cleanup dashboard-local budget state.
  try {
    const rem = getRemainingConfig(agent);
    let dirty = false;
    for (const key of ["limits", "used", "seenLastUsed"]) {
      if (!rem[key] || typeof rem[key] !== "object") continue;
      if (!Object.prototype.hasOwnProperty.call(rem[key], profileId)) continue;
      delete rem[key][profileId];
      dirty = true;
    }
    if (dirty) persistRemainingConfig(agent, rem);
  } catch {}

  res.json({ ok: true, removed: true });
});

// --- Web-based TTY wrapper for `openclaw models auth login --provider openai-codex`
const sessions = new Map();
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS || 10 * 60_000);
function newId() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function normalizeInteractiveInput(data) {
  const raw = String(data || "");
  const trimmed = raw.trim();
  const looksLikeRedirect =
    /^https?:\/\//i.test(trimmed) ||
    trimmed.includes("localhost:1455") ||
    trimmed.includes("/auth/callback") ||
    (trimmed.includes("code=") && trimmed.includes("state=")) ||
    trimmed.length > 200;
  let out = looksLikeRedirect ? trimmed.replace(/[\s\r\n]+/g, "") : raw;
  if (looksLikeRedirect && out && !out.endsWith("\n") && !out.endsWith("\r")) out += "\r\n";
  return out;
}

app.post("/api/codex/login", authMiddleware, async (req, res) => {
  const agent = String(req.body?.agent || DEFAULT_AGENT);
  const sessionId = newId();

  tryKillCallbackListener1455();

  // Preserve an existing default profile so new login doesn't overwrite it.
  try {
    await autoParkDefaultProfile(agent);
  } catch {}

  const shellEnv = {
    ...process.env,
    NO_COLOR: "1",
    TERM: "xterm-256color",
    OPENCLAW_AGENT: agent
  };

  // Don't pass --set-default here; it overrides the user's preferred default model
  // after every login (e.g. it may switch back to gpt-5.4). Users can set their
  // desired default model separately.
  const child = pty.spawn("openclaw", ["models", "auth", "login", "--provider", "openai-codex"], {
    name: "xterm-256color",
    cols: 100,
    rows: 30,
    cwd: os.homedir(),
    env: shellEnv
  });

  const s = {
    id: sessionId,
    agent,
    child,
    output: "",
    createdAt: Date.now(),
    done: false,
    exit: null,
    clients: new Set(),
    ttlTimer: null
  };
  sessions.set(sessionId, s);

  // Ensure orphan sessions don't keep processes alive forever.
  s.ttlTimer = setTimeout(() => {
    if (s.done) return;
    try {
      s.child.kill();
    } catch {}
  }, SESSION_TTL_MS).unref?.();

  const append = (chunk) => {
    s.output += chunk;
    if (s.output.length > 200_000) s.output = s.output.slice(-150_000);
    for (const ws of s.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "output", data: chunk }));
    }
  };

  child.onData((data) => append(String(data)));
  child.onExit((ev) => {
    s.done = true;
    s.exit = { exitCode: ev.exitCode, signal: ev.signal };
    try {
      if (s.ttlTimer) clearTimeout(s.ttlTimer);
    } catch {}
    for (const ws of s.clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "exit", ...s.exit }));
    }

    // Post-process the newly created profile id so it won't be overwritten by
    // future logins. If the login succeeded, automatically select the new
    // profile. In round-robin mode, keep all profiles in the list.
    (async () => {
      try {
        if (typeof ev.exitCode === "number" && ev.exitCode !== 0) return;
        const r = await autoRenameNewDefaultProfile(agent);
        const selected = r && r.ok && r.toId ? r.toId : "openai-codex:default";
        try {
          const rrState = getRrState(agent);
          if (rrState && rrState.enabled) {
            const store = readAuthStore(agent);
            const ids = getCodexProfileIdsFromStore(store);
            const next = [selected, ...ids.filter((x) => x !== selected)];
            await setAuthOrder(agent, next);
            append(`\r\n[dashboard] Round-robin: starting with ${selected}\r\n`);
          } else {
            await setAuthOrder(agent, [selected]);
            append(`\r\n[dashboard] Now using ${selected}\r\n`);
          }
        } catch {}
        if (r && r.ok && r.renamed) {
          append(`\r\n[dashboard] Saved profile as ${r.toId}${r.email ? ` (${r.email})` : ""}\r\n`);
        }
      } catch {}
    })();

    // Cleanup finished sessions a bit later.
    setTimeout(() => {
      sessions.delete(sessionId);
    }, 60_000).unref?.();
  });

  res.json({ ok: true, sessionId, agent });
});

app.get("/api/codex/login/:sessionId", authMiddleware, (req, res) => {
  const sessionId = String(req.params.sessionId || "");
  const s = sessions.get(sessionId);
  if (!s) return res.status(404).json({ ok: false, error: "not found" });
  res.json({ ok: true, sessionId, agent: s.agent, done: s.done, exit: s.exit, output: s.output });
});

app.post("/api/codex/login/:sessionId/input", authMiddleware, (req, res) => {
  const sessionId = String(req.params.sessionId || "");
  const s = sessions.get(sessionId);
  if (!s) return res.status(404).json({ ok: false, error: "not found" });
  if (s.done) return res.status(400).json({ ok: false, error: "session finished" });
  const data = normalizeInteractiveInput(req.body?.data || "");
  s.child.write(data);
  res.json({ ok: true });
});

app.post("/api/codex/login/:sessionId/kill", authMiddleware, (req, res) => {
  const sessionId = String(req.params.sessionId || "");
  const s = sessions.get(sessionId);
  if (!s) return res.status(404).json({ ok: false, error: "not found" });
  try {
    s.child.kill();
  } catch {}
  res.json({ ok: true });
});

app.use(
  express.static(path.join(__dirname, "public"), {
    etag: false,
    maxAge: 0,
    setHeaders(res) {
      // Ensure clients pick up JS/CSS updates immediately.
      res.setHeader("Cache-Control", "no-store");
    }
  })
);

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/ws" });
wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const sessionId = url.searchParams.get("sessionId") || "";
  const pwd = url.searchParams.get("password") || "";

  if (requiredPassword && pwd !== requiredPassword) {
    ws.close(1008, "unauthorized");
    return;
  }
  const s = sessions.get(sessionId);
  if (!s) {
    ws.close(1008, "not found");
    return;
  }

  s.clients.add(ws);
  ws.send(JSON.stringify({ type: "output", data: s.output }));
  if (s.done && s.exit) ws.send(JSON.stringify({ type: "exit", ...s.exit }));

  ws.on("message", (msg) => {
    let payload;
    try {
      payload = JSON.parse(String(msg));
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object") return;
    if (payload.type === "input" && typeof payload.data === "string") {
      try {
        s.child.write(normalizeInteractiveInput(payload.data));
      } catch {}
    }
  });
  ws.on("close", () => {
    s.clients.delete(ws);
  });
});

server.listen(PORT, BIND, () => {
  console.log(`openclaw-codex-dashboard listening on http://${BIND}:${PORT}`);
});

function shutdown() {
  try {
    if (rrTimer) clearInterval(rrTimer);
  } catch {}
  for (const s of sessions.values()) {
    try {
      s.child.kill();
    } catch {}
  }
  try {
    wss.close();
  } catch {}
  try {
    server.close(() => process.exit(0));
  } catch {
    process.exit(0);
  }
  setTimeout(() => process.exit(0), 1500).unref?.();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
