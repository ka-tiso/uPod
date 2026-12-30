// upod-web/scripts/trends-job.mjs
// The weekly trends run. GitHub Actions runs it every Monday
// (.github/workflows/trends.yml) and commits what it produces back to
// main, which is what redeploys the site.
//
// There is no server any more, so the job is the whole pipeline:
//
//   1. read the history committed in the repo (upod-web/data/trends.sqlite),
//      so streaks and week-on-week changes carry on;
//   2. count this week — the Billboard Hot 100 says who to look up, and
//      yt-dlp counts YouTube videos that name them in the title
//      (upod-web/trends);
//   3. write upod-web/public/data/trends.json and suggestions.json, and
//      the updated history, for the workflow to commit.
//
//   UPOD_YTDLP=./yt-dlp node upod-web/scripts/trends-job.mjs
//
// Options: --limit N (artists to count), --no-billboard, --dry-run
// (count and report, write nothing).
//
// The counting happens on a copy of the history, and nothing is written
// anywhere until the week is known to be good. A run where yt-dlp was
// blocked and every artist came back with nothing must not overwrite a
// real week with an empty one: last week's board staying up is the
// correct outcome, and the job going red is how you find out.

import { mkdtemp, writeFile, readFile, copyFile, rm, mkdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openTrendsDatabase } from "../trends/store.mjs";
import { runOnce, trendsFor, suggestionsFor, loadConfig } from "../trends/worker.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, "..");
const HISTORY = join(WEB, "data", "trends.sqlite");
const PUBLIC_DATA = join(WEB, "public", "data");

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const dryRun = process.argv.includes("--dry-run");
const exists = async (p) => access(p).then(() => true, () => false);

const dir = await mkdtemp(join(tmpdir(), "upod-trends-"));
const working = join(dir, "trends.sqlite");

try {
  // 1. The history, copied out of the repo so a failed week can't damage it.
  if (await exists(HISTORY)) {
    await copyFile(HISTORY, working);
    console.log("History read from upod-web/data/trends.sqlite.");
  } else {
    console.log("No history yet — this is the first run. Streaks start here.");
  }

  let db;
  try {
    db = openTrendsDatabase(working);
  } catch (err) {
    // A damaged history shouldn't stop the week being counted. Streaks
    // start over; say so loudly.
    console.warn(`History unreadable (${err.message}) — starting a fresh one. Streaks restart from this week.`);
    await rm(working, { force: true });
    db = openTrendsDatabase(working);
  }

  // 2. Count.
  const config = loadConfig({
    maxArtists: Number(arg("limit")) || undefined,
    // Nobody's library is visible from here: there are no accounts to
    // read one from, and there never will be on a static site.
    sources: { billboard: !process.argv.includes("--no-billboard"), library: false },
  });
  const result = await runOnce(db, config, { log: (line) => console.log(line) });
  console.log(`Counted ${result.counted} artists for ${result.week} via ${result.method || "nothing"}.`);
  if (result.unverified) {
    console.warn(
      `  Only ${result.verified}/${result.counted} artists had their video categories verified. ` +
        `The week will publish marked "unverified".`,
    );
  }
  for (const p of result.problems || []) console.log(`  problem: ${p}`);

  // The same shapes the retired trends endpoints served, back when this
  // ran behind a server. Keeping them meant the site and the app's Agent
  // needed no changes when it became a pair of committed JSON files.
  const t = trendsFor(db, { limit: 50 });
  const s = suggestionsFor(db, { limit: 12 });
  const lastRun = t.lastRun
    ? { week: t.lastRun.week, finishedAt: t.lastRun.finished_at, artists: t.lastRun.artists }
    : null;
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();

  // 3. Publish — but only a week worth publishing.
  if (!t.artists.length) {
    console.error(
      "Nothing to publish: every artist came back with no mentions, which usually means yt-dlp was " +
        "blocked on this machine. Leaving last week's board up and failing the run.",
    );
    process.exit(1);
  }

  if (dryRun) {
    console.log(`Dry run: ${t.artists.length} artists for ${t.week}, nothing written.`);
  } else {
    await mkdir(PUBLIC_DATA, { recursive: true });
    await mkdir(dirname(HISTORY), { recursive: true });
    const write = (name, doc) => writeFile(join(PUBLIC_DATA, name), `${JSON.stringify(doc, null, 2)}\n`);
    await write("trends.json", {
      week: t.week,
      // How the week was counted, so the board can be honest about it
      // rather than presenting a yt-dlp guess and an API measurement as
      // the same kind of number.
      method: t.method,
      verified: t.verified,
      attempted: t.attempted,
      unverified: t.unverified,
      artists: t.artists,
      lastRun,
    });
    await write("suggestions.json", { week: s.week, suggestions: s.suggestions, hasRun: Boolean(lastRun?.finishedAt) });
    await copyFile(working, HISTORY);
    console.log(`Wrote public/data/trends.json and suggestions.json, and updated the history.`);
  }

  console.log(`Done: ${t.artists.length} artists on the board for ${t.week}.`);
} finally {
  await rm(dir, { recursive: true, force: true });
}
