// src/agent/suggestions.js
// The chips the Agent screen opens with.
//
// They used to be four hard-coded examples. Now they follow whoever the
// uPod Web trends worker found people actually talking about this week,
// so opening the Agent in December suggests who is loud in December
// rather than whoever was loud when the app was built.
//
// Three rules shape this file, all of them about not making the Agent
// worse than the static list it replaces:
//
//   1. It never blocks. The screen renders the cached or built-in chips
//      immediately and swaps in fresh ones if and when they arrive. A
//      slow or missing server costs nobody anything.
//   2. It never empties. Every failure path — no server configured,
//      offline, worker never run, nonsense response — falls back to the
//      built-in examples.
//   3. It is opt-in. With no server configured, nothing is fetched and
//      no request leaves the device.
//
// CapacitorHttp rather than fetch(): on Android the WebView's origin is
// capacitor://localhost, so a plain fetch at someone's server is a
// cross-origin request that needs CORS headers the operator shouldn't
// have to think about. CapacitorHttp goes through native and sidesteps
// it, and the desktop shim implements the same call.

import { CapacitorHttp } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { webUrl, webOverride, setWebOverride, WEB_URL_DEFAULT, isRetiredDefault } from "../config/servers";

const BASE_KEY = "upod_web_base";
const CACHE_KEY = "upod_trend_suggestions";

// A week's figures change weekly, so this is about not hammering the
// server on every screen open rather than about freshness.
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;

// What the screen shows when there is nothing better. Between them they
// cover every path the parser handles, so a first-time user learns the
// vocabulary by tapping rather than by being told — which is why these
// stay as the floor rather than being replaced outright.
export const BUILT_IN = [
  { text: "Get me that new Playboi Carti song", query: "Get me that new Playboi Carti song" },
  { text: "Download Tyla - Water", query: "Download Tyla - Water" },
  { text: "I want the new Burna Boy album", query: "I want the new Burna Boy album" },
  { text: "Find me a Sampha playlist", query: "Find me a Sampha playlist" },
];

// --- where the server is -----------------------------------------------------

// The Agent's chips come from the website — VITE_UPOD_WEB_URL, decided
// in src/config/servers.js. Stays async because every caller awaits it.
export async function getWebBase() {
  return webUrl() || null;
}

// A legacy override, from when this address was typed into Settings by
// hand under "Agent suggestions". Migrated once, so an install pointed
// at its own copy of the site keeps working; after that the override
// lives under Settings > Server > Advanced.
export async function migrateLegacyWebBase() {
  try {
    const { value } = await Preferences.get({ key: BASE_KEY });
    const legacy = normalizeBase(value);
    if (!legacy) return;
    // A legacy address that is simply an older build's default is not a
    // choice worth preserving — see isRetiredDefault in config/servers.
    if (!webOverride() && legacy !== WEB_URL_DEFAULT && !isRetiredDefault(legacy)) setWebOverride(legacy);
    await Preferences.remove({ key: BASE_KEY });
  } catch {
    /* nothing stored, or no storage: the build-time address stands */
  }
}

export async function setWebBase(url) {
  const clean = setWebOverride(url) || null;
  try {
    // The old server's suggestions must not survive being pointed at a
    // new one, or at none.
    await Preferences.remove({ key: CACHE_KEY });
  } catch {
    /* storage unavailable; the setting just won't persist */
  }
  return clean;
}

// Accepts what a person would actually type — "upod.example.com",
// "https://upod.example.com/", "192.168.1.10:8787" — and returns an
// origin, or null if it can't be made into one.
export function normalizeBase(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

// --- fetching ----------------------------------------------------------------

async function readCache() {
  try {
    const { value } = await Preferences.get({ key: CACHE_KEY });
    if (!value) return null;
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed?.suggestions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCache(payload) {
  try {
    await Preferences.set({ key: CACHE_KEY, value: JSON.stringify(payload) });
  } catch {
    /* not worth failing over */
  }
}

// Anything coming off a network is shaped by somebody else's server, so
// every field is checked rather than trusted. A malformed entry is
// dropped instead of being allowed to render as "undefined".
function sanitize(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const text = typeof item?.text === "string" ? item.text.trim() : "";
      const artist = typeof item?.artist === "string" ? item.artist.trim() : "";
      const query = typeof item?.query === "string" ? item.query.trim() : "";
      if (!text || text.length > 120) return null;
      return {
        text,
        artist: artist || null,
        // Falling back to the display text keeps a chip tappable even
        // if the server forgot to send a query.
        query: query && query.length <= 120 ? query : text,
        mentions: Number.isFinite(item?.mentions) ? Number(item.mentions) : null,
        weeks: Number.isFinite(item?.weeks) ? Number(item.weeks) : null,
        trend: ["up", "down", "steady", "new"].includes(item?.trend) ? item.trend : null,
      };
    })
    .filter(Boolean)
    .slice(0, 8);
}

// The site is static: no API, just a file the weekly trends job commits
// alongside the pages. Same shape as the endpoint this replaced
// ({ week, suggestions: [...] }), so everything downstream is unchanged
// — including `limit`, which is applied here now that the server can no
// longer apply it.
export const SUGGESTIONS_PATH = "/data/suggestions.json";

async function fetchSuggestions(base, limit) {
  const res = await Promise.race([
    CapacitorHttp.get({
      url: `${base}${SUGGESTIONS_PATH}`,
      headers: { accept: "application/json" },
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), REQUEST_TIMEOUT_MS)),
  ]);

  if (res?.status && res.status >= 400) throw new Error(`HTTP ${res.status}`);
  // CapacitorHttp parses JSON when the content type says so and hands
  // back a string when it doesn't; both happen in practice.
  const body = typeof res?.data === "string" ? JSON.parse(res.data) : res?.data;
  return sanitize(body?.suggestions).slice(0, limit);
}

// --- what the screen calls ----------------------------------------------------

// Resolves straight away with whatever is usable right now, and calls
// `onFresh` later if the network produced something better. Shaped this
// way rather than as a plain promise because the alternative — awaiting
// before the first render — is exactly the stall this is meant to avoid.
export async function loadSuggestions({ limit = 5, onFresh } = {}) {
  const cached = await readCache();
  const base = await getWebBase();

  const immediate =
    cached?.suggestions?.length && Date.now() - (cached.at || 0) < CACHE_TTL_MS * 7
      ? { suggestions: cached.suggestions, source: "cache", week: cached.week || null }
      : { suggestions: BUILT_IN, source: "built-in", week: null };

  const stale = !cached || Date.now() - (cached.at || 0) > CACHE_TTL_MS;
  if (!base || !stale || !onFresh) return immediate;

  // Deliberately not awaited: the caller already has something to show.
  (async () => {
    try {
      const fresh = await fetchSuggestions(base, limit);
      if (!fresh.length) return;
      await writeCache({ suggestions: fresh, at: Date.now() });
      onFresh({ suggestions: fresh, source: "live", week: null });
    } catch {
      // Offline, no server there, or the worker has never run. The
      // chips already on screen stay, which is the right outcome.
    }
  })();

  return immediate;
}

// For the Settings row, which wants to say whether the address works
// before the user walks away from the screen believing it does.
export async function testWebBase(url) {
  const base = normalizeBase(url);
  if (!base) return { ok: false, message: "That doesn't look like an address." };
  try {
    const suggestions = await fetchSuggestions(base, 3);
    if (!suggestions.length) {
      return {
        ok: true,
        empty: true,
        message: "Reached it, but it has no trending artists yet — its worker hasn't run.",
      };
    }
    return { ok: true, message: `Connected. ${suggestions.length} suggestions, led by ${suggestions[0].artist || "—"}.` };
  } catch (err) {
    return { ok: false, message: `Couldn't reach it: ${err?.message || "no answer"}.` };
  }
}
