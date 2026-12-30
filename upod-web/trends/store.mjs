// upod-web/trends/store.mjs
// Weekly snapshots of who is being talked about.
//
// The point of storing by week rather than keeping a running total is
// the word "keeps" in "names that keep appearing week on week". A single
// big number can't tell a long-running fixture apart from somebody who
// had one loud week, and those deserve different suggestions. A row per
// artist per ISO week makes a streak computable, and makes last week's
// figure available to compare against.
//
// Shares the account server's database file. A separate one would mean
// two things to back up and two to lose.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openTrendsDatabase(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  initTrends(db);
  return db;
}

export function initTrends(db) {
  db.exec(`
    -- One row per artist we have ever heard of, however we heard of it.
    CREATE TABLE IF NOT EXISTS trend_artists (
      slug        TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      first_seen  INTEGER NOT NULL,
      last_seen   INTEGER NOT NULL,
      sources     TEXT NOT NULL DEFAULT '[]'
    );

    -- One row per artist per ISO week. 'mentions' is the count of recent
    -- videos that talk about the artist WITHOUT being music — interviews,
    -- reactions, news, podcasts. 'music_videos' is the ones that were
    -- music, kept only so the ratio can be eyeballed when the
    -- classifier looks wrong.
    CREATE TABLE IF NOT EXISTS trend_observations (
      slug          TEXT NOT NULL REFERENCES trend_artists(slug) ON DELETE CASCADE,
      week          TEXT NOT NULL,
      mentions      INTEGER NOT NULL DEFAULT 0,
      music_videos  INTEGER NOT NULL DEFAULT 0,
      chart_rank    INTEGER,
      sampled       INTEGER NOT NULL DEFAULT 0,
      captured_at   INTEGER NOT NULL,
      PRIMARY KEY (slug, week)
    );
    CREATE INDEX IF NOT EXISTS trend_obs_week ON trend_observations(week);

    -- Bookkeeping for the worker: when each run started and finished, so
    -- /api/trends can say how fresh it is and a crashed run is visible
    -- rather than silently absent.
    CREATE TABLE IF NOT EXISTS trend_runs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      week        TEXT NOT NULL,
      started_at  INTEGER NOT NULL,
      finished_at INTEGER,
      artists     INTEGER NOT NULL DEFAULT 0,
      note        TEXT
    );
  `);
  // Added after the first release: the artist's own YouTube channel, once
  // a search has turned it up. Older databases get the column on start.
  const cols = db.prepare("PRAGMA table_info(trend_artists)").all().map((c) => c.name);
  if (!cols.includes("youtube_url")) db.exec("ALTER TABLE trend_artists ADD COLUMN youtube_url TEXT");

  // Added with the YouTube Data API path: how this week's figures were
  // obtained, and how many of the artists had their videos' real
  // categories read rather than guessed from titles. Without these a
  // week counted through a broken lookup is indistinguishable from a
  // quiet one, which is exactly what happened in 2026-W52.
  const runCols = db.prepare("PRAGMA table_info(trend_runs)").all().map((c) => c.name);
  // "youtube-api" | "yt-dlp" | "mixed"
  if (!runCols.includes("method")) db.exec("ALTER TABLE trend_runs ADD COLUMN method TEXT");
  if (!runCols.includes("verified")) db.exec("ALTER TABLE trend_runs ADD COLUMN verified INTEGER NOT NULL DEFAULT 0");
}

// ISO-8601 week, which is the only definition where "week on week"
// survives a year boundary without a special case: week 1 is the one
// containing the first Thursday, so 29 Dec 2026 and 4 Jan 2027 can
// legitimately be the same week.
export function isoWeek(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  // Thursday of the current week decides the year.
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

// The ISO week `back` weeks before `week`. Used to walk a streak
// backwards, and to find last week's figure for a trend arrow.
export function weekBefore(week, back = 1) {
  const [year, w] = week.split("-W").map(Number);
  // 4 January is always in week 1, so it is a safe anchor to count from.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1));
  const target = new Date(week1Monday);
  target.setUTCDate(week1Monday.getUTCDate() + (w - 1 - back) * 7);
  return isoWeek(target);
}

// Names arrive from a chart page, from a search result and from a user's
// own typing, and have to collapse to one key. Accents are folded
// because "Beyoncé" and "Beyonce" are the same artist to everyone except
// a string comparison.
export function slugify(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function makeTrendQueries(db) {
  return {
    upsertArtist: db.prepare(`
      INSERT INTO trend_artists (slug, name, first_seen, last_seen, sources)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (slug) DO UPDATE SET last_seen = excluded.last_seen, sources = excluded.sources
    `),
    artist: db.prepare("SELECT * FROM trend_artists WHERE slug = ?"),
    // Only ever filled in, never blanked: a week where the channel didn't
    // turn up in the results says nothing about whether it still exists.
    setYoutube: db.prepare("UPDATE trend_artists SET youtube_url = ? WHERE slug = ? AND ? IS NOT NULL"),
    allArtists: db.prepare("SELECT * FROM trend_artists ORDER BY last_seen DESC"),

    upsertObservation: db.prepare(`
      INSERT INTO trend_observations (slug, week, mentions, music_videos, chart_rank, sampled, captured_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (slug, week) DO UPDATE SET
        mentions = excluded.mentions, music_videos = excluded.music_videos,
        chart_rank = excluded.chart_rank, sampled = excluded.sampled,
        captured_at = excluded.captured_at
    `),
    observation: db.prepare("SELECT * FROM trend_observations WHERE slug = ? AND week = ?"),
    weeksFor: db.prepare("SELECT week, mentions FROM trend_observations WHERE slug = ? ORDER BY week DESC LIMIT 20"),

    forWeek: db.prepare(`
      SELECT o.*, a.name, a.youtube_url
      FROM trend_observations o JOIN trend_artists a ON a.slug = o.slug
      WHERE o.week = ?
      ORDER BY o.mentions DESC
    `),
    latestWeek: db.prepare("SELECT week FROM trend_observations ORDER BY week DESC LIMIT 1"),

    startRun: db.prepare("INSERT INTO trend_runs (week, started_at) VALUES (?, ?)"),
    finishRun: db.prepare(
      "UPDATE trend_runs SET finished_at = ?, artists = ?, note = ?, method = ?, verified = ? WHERE id = ?"
    ),
    lastRun: db.prepare("SELECT * FROM trend_runs ORDER BY id DESC LIMIT 1"),
    // The artists whose channel the history already knows, so a run
    // never pays a second search call to learn it again.
    knownChannels: db.prepare("SELECT slug, youtube_url FROM trend_artists WHERE youtube_url IS NOT NULL"),
  };
}

// How many ISO weeks in an unbroken run, ending at `week`, this artist
// has been mentioned in. This is the "keeps appearing" number.
//
// A gap ends the streak, which is the intended behaviour: somebody who
// was everywhere in October and silent since is not currently trending,
// however big October was.
export function streakFor(q, slug, week) {
  const rows = q.weeksFor.all(slug);
  const byWeek = new Map(rows.map((r) => [r.week, Number(r.mentions)]));
  let streak = 0;
  let cursor = week;
  while (byWeek.get(cursor) > 0) {
    streak += 1;
    cursor = weekBefore(cursor, 1);
  }
  return streak;
}
