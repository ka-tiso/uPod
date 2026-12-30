// src/config/servers.js
// The address uPod talks to, and the one place that decides it.
//
// There used to be two separate "server" boxes in Settings — one under
// Agent suggestions, one on the Account screen — and both started empty.
// That is why a fresh install's logo double-tap did nothing at all: the
// app shipped not knowing where its own website was, and waited to be
// told by someone who had no reason to know the answer.
//
// So it is set at build time, and it is not a secret:
//
//   VITE_UPOD_WEB_URL   the website. The logo double-tap opens it, and
//                       the Agent's trending chips read a static JSON
//                       file from it.
//
// There is deliberately no second address. The site is static — no
// accounts, no API — so one origin answers for everything the app asks
// of it, and two fields for one address is how they end up disagreeing.
//
// An override stays possible, for serving the site from a laptop while
// working on it. It lives under Settings > Server > Advanced.

const WEB_OVERRIDE_KEY = "upod.web.override";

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

// Addresses this app used to ship with as its built-in default.
//
// An override equal to one of these is almost never a choice somebody
// made: it is a previous build's default that an earlier migration
// wrote into storage. Left alone it would pin that install to the old
// address forever, which for u-pod.vercel.app means pinning Kenyan
// users to the one address their network drops. So it is treated as
// unset — Settings shows the box empty — and the install follows
// VITE_UPOD_WEB_URL to wherever the site lives now.
//
// The retired address still works as a mirror, so anybody who genuinely
// wanted it can type it back in and it will stick: a value typed after
// this build is indistinguishable from one typed before, but it only
// gets cleared once, on the first read after updating.
const RETIRED_DEFAULTS = new Set(["https://u-pod.vercel.app"]);

// Exported because the legacy migration in src/agent/suggestions.js has
// to make the same judgement before it writes: without this it would
// read an old "Agent suggestions" address of u-pod.vercel.app, see that
// it differs from the current default, and helpfully pin the install to
// the address this change exists to move people off.
export const isRetiredDefault = (value) => RETIRED_DEFAULTS.has(normalize(value));

function readOverride(key) {
  try {
    const stored = normalize(localStorage.getItem(key));
    if (stored && RETIRED_DEFAULTS.has(stored)) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* storage is readable but not writable; returning "" is still right */
      }
      return "";
    }
    return stored;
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
export const webOverride = () => readOverride(WEB_OVERRIDE_KEY);
export const setWebOverride = (value) => writeOverride(WEB_OVERRIDE_KEY, value);

// Run the retirement check once at startup, rather than leaving it to
// whenever something first asks for the address.
//
// readOverride already refuses to return a retired default, so every
// *use* of the address was correct without this. What was not correct
// was the stored value: on a desktop launch nothing reads the override
// until the Agent screen opens or the logo is double-tapped, so the old
// address sat in localStorage looking current — visible to anyone
// inspecting storage, and one `setWebOverride("")` away from being
// written back. Clearing it when the module loads makes "treated as
// unset" true of the storage as well as of the behaviour.
//
// Module scope is the startup hook here: there is one bundle and no
// shared entry point between the phone and desktop builds, so an import
// is the only thing both are guaranteed to do.
readOverride(WEB_OVERRIDE_KEY);
