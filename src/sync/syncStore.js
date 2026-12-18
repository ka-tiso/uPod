// src/sync/syncStore.js
// The account and sync state the rest of the app reads: who is signed
// in, to which server, and how the last pass went. A plain store with
// subscribe/getSnapshot so React reads it with useSyncExternalStore and
// the auto-sync hook can drive it from outside any one screen.

import { createApi } from "./api.js";
import { runSync } from "./engine.js";
import { loadLedger } from "./device.js";
import { apiUrl, setApiOverride } from "../config/servers";

const CONFIG_KEY = "upod.sync.config";

function readConfig() {
  // The address comes from src/config/servers.js: VITE_UPOD_API_URL, or
  // the override under Settings > Server > Advanced. Read on every load
  // rather than captured once, so changing it takes effect at the next
  // read without a restart.
  const server = apiUrl();
  try {
    const stored = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}");
    // A stored server only wins while it is still the one configured:
    // signing in writes the address it signed in against, and if the
    // build later points somewhere else that session is not valid there.
    return { ...stored, server: stored.server && stored.server === server ? stored.server : server,
             ...(stored.server && stored.server !== server ? { token: null, email: null, userId: null } : {}) };
  } catch {
    return { server };
  }
}

let config = readConfig();
let status = { phase: config.token ? "idle" : "off", progress: null, last: readLast(), error: null, network: "unknown" };
const listeners = new Set();
let snapshot = { config, status };

function emit() {
  snapshot = { config, status };
  for (const l of listeners) l();
}
function setStatus(patch) {
  status = { ...status, ...patch };
  emit();
}
function saveConfig(patch) {
  config = { ...config, ...patch };
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* ignore */ }
  emit();
}
function readLast() {
  try { return JSON.parse(localStorage.getItem(`${CONFIG_KEY}.last`) || "null"); } catch { return null; }
}

export const syncStore = {
  subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  getSnapshot: () => snapshot,
};

export const ledgerKey = () => `upod.sync.ledger:${config.server}:${config.userId || ""}`;
const api = () => createApi({ server: config.server, getToken: () => config.token });
const deviceName = () => (/Android/.test(navigator.userAgent) ? "uPod for Android" : "uPod");

// Changing the address is changing the override in src/config/servers.js
// — one truth, whichever screen the change came from. An empty value
// clears the override and falls back to the build's own address.
export function setServer(server) {
  setApiOverride(server);
  const clean = apiUrl();
  if (clean === config.server) return;
  // A different server is a different account.
  saveConfig({ server: clean, token: null, email: null, userId: null });
  setStatus({ phase: "off", error: null });
}

export async function signIn(email, password, { create = false } = {}) {
  const a = api();
  const r = create ? await a.register(email, password, deviceName()) : await a.login(email, password, deviceName());
  saveConfig({ token: r.token, email: r.user.email, userId: r.user.id });
  setStatus({ phase: "idle", error: null });
  return r.user;
}

export async function signOut() {
  try { await api().logout(); } catch { /* signed out locally either way */ }
  saveConfig({ token: null, email: null, userId: null });
  setStatus({ phase: "off", progress: null, error: null });
}

export function setNetwork(network) {
  if (network !== status.network) setStatus({ network });
}

let running = null;
// One pass at a time; a trigger that arrives mid-pass just waits for it.
export function syncNow(device) {
  if (!config.token || !config.server) return Promise.resolve(null);
  if (running) return running;
  running = (async () => {
    setStatus({ phase: "syncing", progress: { phase: "checking" }, error: null });
    try {
      const summary = await runSync({
        api: api(),
        device,
        ledger: loadLedger(ledgerKey()),
        onProgress: (progress) => setStatus({ progress }),
      });
      const last = { at: Date.now(), summary };
      try { localStorage.setItem(`${CONFIG_KEY}.last`, JSON.stringify(last)); } catch { /* ignore */ }
      setStatus({ phase: "idle", progress: null, last });
      return summary;
    } catch (err) {
      if (err.status === 401) {
        // The session ended (signed out elsewhere, or expired).
        saveConfig({ token: null });
        setStatus({ phase: "off", progress: null, error: "You've been signed out. Sign in again to keep syncing." });
      } else {
        setStatus({ phase: "error", progress: null, error: err.message || String(err) });
      }
      return null;
    } finally {
      running = null;
    }
  })();
  return running;
}
