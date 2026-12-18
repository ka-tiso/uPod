// upod-web/server/trends/sources.mjs
// Where the list of artists worth watching comes from.
//
// This file only produces *candidates* — names, and a rank if the source
// has one. Deciding who is actually trending is mentions.mjs's job, and
// it is the interesting half: a chart tells you who sold, YouTube tells
// you who people are still talking about three weeks later.
//
// Each source is an async function returning
//   [{ name, rank?, source }]
// and is allowed to fail. A worker run with one dead source and two
// live ones should produce slightly fewer candidates, not nothing — so
// collectCandidates() below catches per source rather than per run.

import { readFile } from "node:fs/promises";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function fetchText(url, { timeoutMs = 25000 } = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: abort.signal,
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// --- Billboard --------------------------------------------------------------
//
// Billboard publishes no API, so this reads the public chart page. Two
// things it deliberately does NOT do, which is what keeps it on the
// right side of the line:
//
//   * It keeps only an artist name and an integer position. Those are
//     facts about the world. The chart as a *compilation* is Billboard's
//     work, and none of it — titles, labels, movement, weeks-on, the
//     surrounding editorial — is stored or served.
//   * It is never shown to anyone as a chart. The names are a shortlist
//     of who to go and count YouTube mentions for, and the output of
//     this system is a ranking by those mentions, not by chart position.
//
// It is also off by default (see config.sources). Billboard's terms are
// their own, and whether to enable this is the operator's call to make
// knowingly rather than one to inherit from a default.
//
// The parse is intentionally shallow. The page is ~3 MB of marketing
// and the chart rows carry no stable class name worth trusting, so this
// takes the one heading element the rows share and filters out the
// furniture by name. When Billboard reskins, this returns few or no
// names and the worker carries on with its other sources — which is the
// correct failure, rather than a confident wrong list.
const BILLBOARD_FURNITURE = new Set([
  "gains in weekly performance",
  "additional awards",
  "imprint/label",
  "weeks at no. 1",
  "last week",
  "peak position",
  "wks on chart",
  "songwriter(s)",
  "producer(s)",
  "rank",
  "artist",
  "title",
]);

export async function billboardArtists({ chart = "hot-100", limit = 100 } = {}) {
  const html = await fetchText(`https://www.billboard.com/charts/${chart}/`);
  const names = chart === "artist-100" ? artistChartNames(html) : songChartArtists(html);

  const out = [];
  const seen = new Set();
  for (const raw of names) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (!name || name.length < 2 || name.length > 60) continue;
    if (BILLBOARD_FURNITURE.has(name.toLowerCase())) continue;
    // Chart furniture is mostly short labels; a stray numeric heading is
    // a position, not a name.
    if (/^\d+$/.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, rank: out.length + 1, source: `billboard:${chart}` });
    if (out.length >= limit) break;
  }
  return out;
}

// The Artist 100: each row's heading IS the artist.
export function artistChartNames(html) {
  return [...html.matchAll(/<h3[^>]*id="title-of-a-story"[^>]*>\s*([^<]{1,80}?)\s*<\/h3>/g)].map((m) => decodeEntities(m[1]).trim());
}

// A song chart (the Hot 100): each row is a song title in an <h3>, with
// the credit in the first label <span> after it. Only the credit is
// used, split into the people in it, in chart order.
export function songChartArtists(html) {
  const out = [];
  const rows = html.split(/o-chart-results-list-row-container/).slice(1);
  for (const row of rows) {
    const title = row.search(/<h3[^>]*id="title-of-a-story"/);
    if (title === -1) continue;
    const credit = row.slice(title).match(/<\/h3>[\s\S]*?<span[^>]*class="[^"]*\bc-label\b[^"]*"[^>]*>\s*([^<]{1,160}?)\s*<\/span>/);
    if (credit) out.push(...splitCredit(decodeEntities(credit[1])));
  }
  return out;
}

// "Artist A Featuring Artist B & Artist C" → each of them. Billboard
// writes the joins as words, which is what makes this safe to split on;
// a comma only separates names when the credit also has a join word, so
// "Tyler, The Creator" survives on his own.
const JOIN = /\s+(?:featuring|feat\.?|ft\.?|with|x|&|and|duet with)\s+/i;
export function splitCredit(credit) {
  const text = String(credit || "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  if (!JOIN.test(text)) return [text];
  return text
    .split(JOIN)
    .flatMap((part) => part.split(/,\s+/))
    .map((n) => n.trim())
    .filter(Boolean);
}

export async function seedArtists({ path, limit = 100 } = {}) {
  if (!path) return [];
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const parsed = JSON.parse(raw);
  const names = Array.isArray(parsed) ? parsed : parsed.artists || [];
  return names
    .filter((n) => typeof n === "string" && n.trim())
    .slice(0, limit)
    .map((name, i) => ({ name: name.trim(), rank: i + 1, source: "seed" }));
}

// --- whatever people here already listen to -----------------------------------
//
// Artists already in synced libraries. The best predictor of what
// somebody wants next — but it is the one source drawn from private
// data, so it needs a rule the others don't.
//
// The trends list is public: anything that reaches it is visible to
// every visitor. Feeding one account's library straight in would mean
// an artist appearing there because exactly one person stored them,
// which is a slow way of publishing what that person listens to.
//
// So an artist has to appear in at least MIN_ACCOUNTS *distinct*
// accounts to be considered — a k-anonymity threshold. The exception is
// a server with only one account on it, where there is no one to hide
// among and nothing to leak: a personal install is the common case for
// this project and shouldn't be crippled to protect a crowd that
// doesn't exist.
const MIN_ACCOUNTS = 3;

export function libraryArtists(db, { limit = 40 } = {}) {
  try {
    const { n: accounts } = db.prepare("SELECT COUNT(*) AS n FROM users").get();
    const threshold = accounts <= 1 ? 1 : MIN_ACCOUNTS;
    if (accounts > 1 && accounts < MIN_ACCOUNTS) return [];

    const rows = db
      .prepare(
        `SELECT json_extract(meta, '$.artist') AS artist,
                COUNT(DISTINCT user_id) AS accounts,
                COUNT(*) AS n
         FROM items
         WHERE meta IS NOT NULL AND json_extract(meta, '$.artist') IS NOT NULL
         GROUP BY LOWER(artist)
         HAVING accounts >= ?
         ORDER BY accounts DESC, n DESC
         LIMIT ?`
      )
      .all(threshold, limit);

    return rows
      .filter((r) => r.artist && String(r.artist).trim())
      .map((r, i) => ({ name: String(r.artist).trim(), rank: i + 1, source: "library" }));
  } catch {
    // No items table yet, or SQLite without JSON1. Neither is worth
    // failing a run over.
    return [];
  }
}

// --- putting them together ---------------------------------------------------

function decodeEntities(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/&quot;|&#x22;/gi, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// Runs the configured sources and merges them. An artist found by two
// sources keeps the better (lower) rank and records both, because
// "charting AND already in your library" is a stronger reason to watch
// someone than either alone.
export async function collectCandidates(config, db) {
  const wanted = config.sources || {};
  const jobs = [];

  if (wanted.billboard) {
    for (const chart of wanted.billboardCharts || ["artist-100"]) {
      jobs.push({
        label: `billboard:${chart}`,
        run: () => billboardArtists({ chart, limit: wanted.billboardLimit || 50 }),
      });
    }
  }
  if (wanted.seed) jobs.push({ label: "seed", run: () => seedArtists({ path: config.seedPath }) });
  if (wanted.library && db) jobs.push({ label: "library", run: async () => libraryArtists(db) });

  const merged = new Map();
  const problems = [];

  const settled = await Promise.allSettled(jobs.map((j) => j.run()));
  settled.forEach((result, i) => {
    const label = jobs[i].label;
    if (result.status === "rejected") {
      problems.push(`${label}: ${result.reason?.message || result.reason}`);
      return;
    }
    if (!result.value.length) {
      problems.push(`${label}: returned nothing`);
      return;
    }
    for (const candidate of result.value) {
      const key = candidate.name.toLowerCase();
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...candidate, sources: [candidate.source] });
      } else {
        existing.sources.push(candidate.source);
        if (candidate.rank && (!existing.rank || candidate.rank < existing.rank)) existing.rank = candidate.rank;
      }
    }
  });

  return { candidates: [...merged.values()], problems };
}
