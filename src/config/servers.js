// src/config/servers.js
// The two addresses uPod talks to, and the one place that decides them.
//
// There used to be two separate "server" boxes in Settings — one under
// Agent suggestions, one on the Account screen — and both started empty.
// That is why a fresh install's logo double-tap did nothing at all: the
// app shipped not knowing where its own website was, and waited to be
// told by someone who had no reason to know the answer.
//
// So both are set at build time and neither is a secret:
//
//   VITE_UPOD_WEB_URL   the website (the logo double-tap).
//   VITE_UPOD_API_URL   the account/sync/trends server: sync, the
//                       Agent's trending chips, the Account screen.
//
// They are genuinely two addresses, not one with two paths: the site is
// static on Vercel, the API is a Cloudflare Worker, and the site calls
// the Worker by its absolute URL.
//
// An override stays possible for a self-hosted server or a laptop on the
// LAN during development. It lives under Settings > Server > Advanced,
// in localStorage rather than Preferences so that syncStore can read it
// synchronously while it builds its first config.

const WEB_OVERRIDE_KEY = "upod.web.override";
const API_OVERRIDE_KEY = "upod.api.override";

// Accepts what a person would actually type — "upod.example.com",
// "https://upod.example.com/", "192.168.1.10:8787" — and returns an
// origin with no trailing slash, or "" if there is nothing usable here.
// A bare host gets https, except on a LAN address or with a port, where
// http is what is actually being run.
export function normalize(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  const isLocal = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(text) || /:\d+$/.test(text);
  const withScheme = /^https?:\/\//i.test(text) ? text : `${isLocal ? "http" : "https"}://${text}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return "";
    return `${url.protocol}//${url.host}`;
  } catch {
    return "";
  }
}

// import.meta.env is read through optional chaining because these modules
// are also imported by tests running under plain Node.
export const WEB_URL_DEFAULT = normalize(import.meta.env?.VITE_UPOD_WEB_URL);
export const API_URL_DEFAULT =
  normalize(import.meta.env?.VITE_UPOD_API_URL) ||
  // The name this setting had before it was split in two. Honoured so an
  // existing self-hosted build keeps working after an update.
  normalize(import.meta.env?.VITE_UPOD_SERVER);

function readOverride(key) {
  try {
    return normalize(localStorage.getItem(key));
  } catch {
    return "";
  }
}

function writeOverride(key, value) {
  const clean = normalize(value);
  try {
    if (clean) localStorage.setItem(key, clean);
    else localStorage.removeItem(key);
  } catch {
    /* storage unavailable; the override just won't persist */
  }
  return clean;
}

// The address in force: the override if there is one, the build's
// otherwise. Synchronous on purpose — every caller wants an answer
// before its first request, not a promise.
export const webUrl = () => readOverride(WEB_OVERRIDE_KEY) || WEB_URL_DEFAULT;
export const apiUrl = () => readOverride(API_OVERRIDE_KEY) || API_URL_DEFAULT;

export const webOverride = () => readOverride(WEB_OVERRIDE_KEY);
export const apiOverride = () => readOverride(API_OVERRIDE_KEY);

export const setWebOverride = (value) => writeOverride(WEB_OVERRIDE_KEY, value);
export const setApiOverride = (value) => writeOverride(API_OVERRIDE_KEY, value);
