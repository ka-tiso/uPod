// src/sync/syncStore.js
// The account and sync state the rest of the app reads: who is signed
// in, to which server, and how the last pass went. A plain store with
// subscribe/getSnapshot so React reads it with useSyncExternalStore and
// the auto-sync hook can drive it from outside any one screen.

import { createApi } from "./api.js";
import { runSync } from "./engine.js";
import { loadLedger } from "./device.js";

const CONFIG_KEY = "upod.sync.config";
// Where the app looks for its account server unless the person changes
// it. Set at build time (VITE_UPOD_SERVER), so a self-hosted build can
// point at its own server without anyone typing an address.
const DEFAULT_SERVER = import.meta.env?.VITE_UPOD_SERVER || "";

function readConfig() {
  try {
    return { server: DEFAULT_SERVER, ...JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}") };
  } catch {
    return { server: DEFAULT_SERVER };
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

export function setServer(server) {
  const clean = String(server || "").trim().replace(/\/+$/, "");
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
