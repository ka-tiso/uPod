// upod-web/trends/youtube-api.mjs
// The official YouTube Data API v3 path for the weekly count.
//
// Why this exists: the yt-dlp path's second call — the one that opens
// each video to read its category — fails silently on GitHub's runners
// (bot check). classify() then falls back to titles and, by design,
// counts an unknown video as music, so every artist's mentions collapse
// towards zero. Week 2026-W52 published with "0 sampled" against every
// single name. With a key, every video comes back with a real category
// and `sampled` means what it says.
//
// --- the quota, which is NOT what it used to be -----------------------------
//
// Google moved search.list to its own bucket on 1 June 2026. The old
// model — 100 units per search against a shared 10,000/day pool — is
// gone, and a lot of writing about this API still describes it.
//
//   search.list   own bucket, 100 CALLS per day, 1 unit per call
//   videos.list   1 unit, against the shared 10,000 units per day
//   channels.list 1 unit, against the same shared pool
//
//   https://developers.google.com/youtube/v3/determine_quota_cost
//   https://developers.google.com/youtube/v3/getting-started
//
// So the scarce resource is search *calls*, not units: a 40-artist run
// spends ~40 of the 100 daily searches and ~40 of the 10,000 units. The
// two are tracked separately below because they genuinely are separate
// allowances now, and running out of one says nothing about the other.
//
// Practical consequence worth knowing: ~100 searches a day is about two
// full 40-artist runs, shared between any local test run and CI on the
// same key. Daily reset is midnight Pacific.
//
// No billing account is needed. The API is free within these
// allowances; more is a quota extension request form, not a payment.

// The key travels in a header, never in a URL. That is the single most
// effective thing here: a URL ends up in error messages, in logs and in
// exception traces, and a header does not. redact() below is the belt to
// that pair of braces.
const API = "https://www.googleapis.com/youtube/v3";

// Default daily allowances, and the point at which we stop and hand the
// rest of the run to yt-dlp. The reserve exists so a run never consumes
// the very last search of the day: something else (a retry, a channel
// lookup, tomorrow's early run) will want it.
export const SEARCH_CALLS_PER_DAY = 100; // search.list own bucket
export const UNITS_PER_DAY = 10000; // everything else, combined
export const STOP_AT_SEARCH_CALLS = 90; // leave 10 searches spare
export const STOP_AT_UNITS = 9000; // leave 1000 units spare

export class QuotaError extends Error {
  constructor(message, { bucket = "search" } = {}) {
    super(message);
    this.name = "QuotaError";
    this.bucket = bucket;
  }
}

export class KeyError extends Error {
  constructor(message) {
    super(message);
    this.name = "KeyError";
  }
}

// Scrub anything that looks like the key out of text on its way to a log.
// Takes the key explicitly rather than reading the environment, so a
// caller cannot forget which secret it is meant to be hiding.
//
// The generic pattern is the backstop: Google API keys are a stable
// shape ("AIza" + 35 url-safe characters), so a key that arrives from
// somewhere this code did not expect still gets caught.
export function redact(text, key) {
  let out = String(text ?? "");
  if (key) out = out.split(String(key)).join("[REDACTED]");
  return out.replace(/AIza[0-9A-Za-z_-]{35}/g, "[REDACTED]");
}

// Tracks what a run has spent. One object per run, passed to every call,
// so the budget is a fact about the run rather than a module-level
// global that two runs in one process would share.
export function createBudget(overrides = {}) {
  return {
    searchCalls: 0,
    units: 0,
    stopAtSearchCalls: STOP_AT_SEARCH_CALLS,
    stopAtUnits: STOP_AT_UNITS,
    // Set when the key itself is dead or the allowance is gone. Once
    // set, the whole rest of the run uses yt-dlp: retrying a
    // quotaExceeded 39 more times just means 39 more failures.
    disabled: null,
    ...overrides,
  };
}

// Is there room to start another artist? Checked before an artist, not
// mid-artist, so nobody is counted half by one method and half by the
// other.
export function canCountArtist(budget) {
  if (!budget || budget.disabled) return false;
  // One search.list, plus one videos.list per 50 results.
  return budget.searchCalls + 1 <= budget.stopAtSearchCalls && budget.units + 2 <= budget.stopAtUnits;
}

export const budgetSummary = (budget) =>
  `${budget.searchCalls}/${SEARCH_CALLS_PER_DAY} search calls, ${budget.units}/${UNITS_PER_DAY} units`;

// --- the transport ----------------------------------------------------------

// Google reports both "you asked wrongly" and "you have run out" as
// structured errors with a `reason`, which is the only part worth
// branching on; the human message varies.
function classifyError(status, body, key) {
  const errors = body?.error?.errors || [];
  const reasons = new Set(errors.map((e) => e?.reason).filter(Boolean));
  const message = redact(body?.error?.message || `HTTP ${status}`, key);

  if (reasons.has("quotaExceeded") || reasons.has("rateLimitExceeded") || reasons.has("dailyLimitExceeded")) {
    return new QuotaError(message, { bucket: reasons.has("quotaExceeded") ? "search" : "rate" });
  }
  if (reasons.has("keyInvalid") || reasons.has("badRequest") || reasons.has("forbidden") || status === 400) {
    return new KeyError(message);
  }
  if (status === 403) return new QuotaError(message);
  return new Error(`YouTube API ${status}: ${message}`);
}

// How many times a request that failed for a transient reason is tried
// again, and how long to wait before each retry.
//
// Two retries, because the failure this exists for is a momentary one —
// a dropped connection on a flaky link — and anything still failing on
// the third attempt is a condition, not a hiccup. Found in the first
// real run: one artist of five came back "fetch failed", scored 0, and
// counted perfectly on a retry seconds later. Without this, one blip
// silently zeroes an artist on the published board.
export const MAX_RETRIES = 2;
export const RETRY_BACKOFF_MS = [400, 1200];

// Transient means "the same request might work in a moment": the
// connection failed, or the server said it was briefly unwell.
//
// Explicitly NOT retried: QuotaError and KeyError. The allowance does
// not come back within a run and a rejected key does not become valid,
// so retrying either just spends time and, for quota, more allowance —
// and both already have a correct answer, which is to fall back to
// yt-dlp for the rest of the run.
function isTransient(err) {
  if (err instanceof QuotaError || err instanceof KeyError) return false;
  if (err?.transient) return true;
  return /fetch failed|network|socket|ECONN|ETIMEDOUT|EAI_AGAIN|aborted|timeout/i.test(err?.message || "");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns { body, charged } — `charged` being the number of attempts
// that actually reached Google, because those are the ones that cost
// allowance. A connection that never landed costs nothing, so a retry
// after one is free; a 500 is billed even though it told us nothing,
// which is why the caller bills per attempt rather than per call.
async function call(path, params, { key, budget, fetchImpl = fetch, timeoutMs = 20000 }) {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }

  let charged = 0;
  let lastError = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await sleep(RETRY_BACKOFF_MS[attempt - 1] ?? RETRY_BACKOFF_MS.at(-1));

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(url, {
        signal: abort.signal,
        // The key, in the one place that does not get logged.
        headers: { "x-goog-api-key": key, accept: "application/json" },
      });
    } catch (err) {
      // Never reached the server: nothing spent, safe to try again. The
      // message could in principle carry the URL, hence redact.
      lastError = new Error(redact(err?.message || String(err), key));
      lastError.transient = true;
      continue;
    } finally {
      clearTimeout(timer);
    }

    charged += 1;

    let body = null;
    try {
      body = await res.json();
    } catch {
      /* an error page that isn't JSON; handled below */
    }

    if (res.ok) return { body, charged };

    const err = classifyError(res.status, body, key);
    // 5xx is Google having a moment; 4xx is us, and asking again changes
    // nothing.
    if (res.status >= 500) err.transient = true;
    lastError = err;
    if (!isTransient(err)) throw err;
  }

  throw lastError;
}

// --- the calls --------------------------------------------------------------

// Every video naming the artist, published in the last `days`.
//
// `q` is quoted so YouTube treats the name as a phrase; without it a
// two-word name matches either word and the result set is mostly noise.
export async function searchVideos(artist, { key, budget, days = 7, max = 50, fetchImpl, now = Date.now() } = {}) {
  const publishedAfter = new Date(now - days * 86400000).toISOString();
  const { body, charged } = await call(
    "search",
    {
      part: "snippet",
      type: "video",
      q: `"${artist}"`,
      publishedAfter,
      maxResults: max,
      order: "relevance",
    },
    { key, budget, fetchImpl }
  );
  // Billed per attempt that reached Google, not per call: a retry after
  // a dropped connection is free, a retry after a 500 is not.
  budget.searchCalls += charged;
  budget.units += charged;

  return (body?.items || [])
    .filter((item) => item?.id?.videoId)
    .map((item) => ({
      id: item.id.videoId,
      title: item.snippet?.title || "",
      channel: item.snippet?.channelTitle || "",
      channel_id: item.snippet?.channelId || null,
    }));
}

// The real category for each id. 50 ids per call, 1 unit per call.
export async function videoDetails(ids, { key, budget, fetchImpl } = {}) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const { body, charged } = await call("videos", { part: "snippet", id: batch.join(","), maxResults: 50 }, { key, budget, fetchImpl });
    budget.units += charged;
    for (const item of body?.items || []) {
      if (!item?.id) continue;
      out.set(item.id, {
        id: item.id,
        title: item.snippet?.title || "",
        channel: item.snippet?.channelTitle || "",
        channel_id: item.snippet?.channelId || null,
        // The whole reason for this call. 10 is Music.
        categoryId: item.snippet?.categoryId ?? null,
      });
    }
  }
  return out;
}

// One channel search, for an artist whose own channel has never turned
// up in a video result. Costs a search call from the same 100/day
// bucket, so the caller caches the answer forever rather than asking
// again next week.
export async function findChannel(artist, { key, budget, fetchImpl } = {}) {
  const { body, charged } = await call(
    "search",
    { part: "snippet", type: "channel", q: `"${artist}"`, maxResults: 1 },
    { key, budget, fetchImpl }
  );
  budget.searchCalls += charged;
  budget.units += charged;

  const item = (body?.items || [])[0];
  const channelId = item?.id?.channelId || item?.snippet?.channelId;
  if (!channelId) return null;
  return { channelId, title: item?.snippet?.channelTitle || "", url: `https://www.youtube.com/channel/${channelId}` };
}
