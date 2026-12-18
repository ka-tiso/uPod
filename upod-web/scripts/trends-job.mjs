// upod-web/scripts/trends-job.mjs
// The weekly trends run, for when the API is the Cloudflare Worker
// (upod-web/worker), which can't run yt-dlp itself. GitHub Actions runs
// this every week (.github/workflows/trends.yml):
//
//   1. fetch last run's history (an SQLite file) from the Worker, so
//      streaks and week-on-week changes carry on;
//   2. count this week: the Billboard Hot 100 says who to look up, and
//      yt-dlp counts YouTube videos that name them in the title — the
//      same code the Node server runs (server/trends);
//   3. hand the rankings and the updated history back to the Worker.
//
//   UPOD_API_URL=https://upod-api.<you>.workers.dev UPOD_ADMIN_TOKEN=… \
//   UPOD_YTDLP=./yt-dlp node upod-web/scripts/trends-job.mjs
//
// Options: --limit N (artists to count), --no-billboard.

import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTrendsDatabase } from "../server/trends/store.mjs";
import { runOnce, trendsFor, suggestionsFor, loadConfig } from "../server/trends/worker.mjs";

const API = String(process.env.UPOD_API_URL || "").replace(/\/+$/, "");
const TOKEN = process.env.UPOD_ADMIN_TOKEN;
if (!API || !TOKEN) {
  console.error("Set UPOD_API_URL and UPOD_ADMIN_TOKEN.");
  process.exit(2);
}
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const auth = { authorization: `Bearer ${TOKEN}` };

const dir = await mkdtemp(join(tmpdir(), "upod-trends-"));
const dbPath = join(dir, "upod.sqlite");
try {
  // 1. history
  const prior = await fetch(`${API}/api/admin/trends-db`, { headers: auth });
  if (prior.ok) {
    await writeFile(dbPath, new Uint8Array(await prior.arrayBuffer()));
    console.log("History fetched.");
  } else if (prior.status === 404) {
    console.log("No history yet — this is the first run.");
  } else {
    throw new Error(`Couldn't fetch history: HTTP ${prior.status} ${await prior.text()}`);
  }

  // 2. count
  let db;
  try {
    db = openTrendsDatabase(dbPath);
  } catch (err) {
    // A damaged history shouldn't stop the week being counted. Streaks
    // start over; say so loudly.
    console.warn(`History unreadable (${err.message}) — starting a fresh one. Streaks restart from this week.`);
    await rm(dbPath, { force: true });
    db = openTrendsDatabase(dbPath);
  }
  const config = loadConfig({
    maxArtists: Number(arg("limit")) || undefined,
    // Nobody's library is visible from here, and with a handful of
    // accounts it would sit under the privacy threshold anyway.
    sources: { billboard: !process.argv.includes("--no-billboard"), library: false },
  });
  const result = await runOnce(db, config, { log: (line) => console.log(line) });
  console.log(`Counted ${result.counted} artists for ${result.week}.`);
  for (const p of result.problems || []) console.log(`  problem: ${p}`);

  // 3. hand back — the same shapes /api/trends and /api/trends/suggestions serve.
  const t = trendsFor(db, { limit: 50 });
  const s = suggestionsFor(db, { limit: 12 });
  const lastRun = t.lastRun ? { week: t.lastRun.week, finishedAt: t.lastRun.finished_at, artists: t.lastRun.artists } : null;
  const snapshot = {
    trends: { week: t.week, artists: t.artists, lastRun },
    suggestions: { week: s.week, suggestions: s.suggestions, hasRun: Boolean(lastRun?.finishedAt) },
  };
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();

  const put = await fetch(`${API}/api/admin/trends`, { method: "PUT", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(snapshot) });
  if (!put.ok) throw new Error(`Couldn't hand in the trends: HTTP ${put.status} ${await put.text()}`);
  const hist = await fetch(`${API}/api/admin/trends-db`, { method: "PUT", headers: auth, body: await readFile(dbPath) });
  if (!hist.ok) throw new Error(`Couldn't store the history: HTTP ${hist.status} ${await hist.text()}`);

  console.log(`Done: ${t.artists.length} artists on the board for ${t.week}.`);
  // A run where every count failed usually means YouTube refused this
  // machine. Fail the job so it shows red in Actions instead of quietly
  // publishing an empty week.
  if (result.counted && !t.artists.length) {
    console.error("Every artist came back with no mentions — yt-dlp was probably blocked. See the log above.");
    process.exitCode = 1;
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
