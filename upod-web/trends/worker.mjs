// upod-web/trends/worker.mjs
// The weekly job, and the thing the Agent screen eventually reads.
//
//   node upod-web/trends/worker.mjs --once
//   node upod-web/trends/worker.mjs --once --limit 5 --no-billboard
//
// Collect candidates → count how often each is talked about in
// non-music videos this week → store a row per artist per week → rank.
//
// Ranking is by conversation, not by chart. A chart position is only
// ever an input here: it decides who is worth asking about, and then
// YouTube decides who is actually being discussed. Somebody at number
// forty who is in everybody's podcast outranks a number three nobody
// has mentioned since release, and that is the intended behaviour —
// the question being answered is "whose song might you want right now",
// not "what sold".

import { isoWeek, weekBefore, slugify, makeTrendQueries, streakFor } from "./store.mjs";
import { collectCandidates } from "./sources.mjs";
import { countAll, findYtDlp, channelSearchUrl } from "./mentions.mjs";
import { fileURLToPath } from "node:url";

export const DEFAULT_CONFIG = {
  sources: {
    // On by default: the Hot 100 is the quickest way to know who is worth
    // asking YouTube about this week. Only artist names are taken from
    // the page (see sources.mjs). `--no-billboard` turns it off.
    billboard: true,
    billboardCharts: ["hot-100"],
    billboardLimit: 100,
    seed: true,
    library: true,
  },
  // fileURLToPath, never .pathname: this repo lives under a directory
  // with a space in it, and .pathname hands back "vibe%20coding", which
  // readFile cannot open — the seed then silently "returns nothing".
  seedPath: fileURLToPath(new URL("./seed-artists.json", import.meta.url)),
  // How many artists a run will actually count. Each costs two yt-dlp
  // calls, so this is the dial between freshness and an hour of CPU.
  // Enough to cover every artist credited on the Hot 100 plus the seed
  // list. Each costs two yt-dlp calls, so a full run is roughly an hour
  // at the default concurrency, once a week.
  maxArtists: 120,
  sample: 10,
  width: 20,
  concurrency: 2,
  ytDlp: null,
};

export function loadConfig(overrides = {}) {
  // undefined entries are dropped rather than spread over the defaults:
  // a caller passing `maxArtists: Number(flag) || undefined` for "not
  // set" would otherwise blank the default instead of keeping it.
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined));
  return {
    ...DEFAULT_CONFIG,
    ...defined,
    sources: { ...DEFAULT_CONFIG.sources, ...(overrides.sources || {}) },
  };
}

// --- a run -------------------------------------------------------------------

export async function runOnce(db, config = DEFAULT_CONFIG, { log = () => {} } = {}) {
  const q = makeTrendQueries(db);
  const week = isoWeek();
  const startedAt = Date.now();
  q.startRun.run(week, startedAt);
  const runId = db.prepare("SELECT last_insert_rowid() AS id").get().id;

  const { candidates, problems } = await collectCandidates(config, db);
  for (const problem of problems) log(`  source problem — ${problem}`);

  if (!candidates.length) {
    q.finishRun.run(Date.now(), 0, `no candidates: ${problems.join("; ") || "all sources empty"}`, runId);
    return { week, counted: 0, problems };
  }

  // Chart-ranked first, so a capped run spends its budget on the names
  // most likely to matter.
  const shortlist = candidates
    .sort((a, b) => (a.rank || 999) - (b.rank || 999))
    .slice(0, config.maxArtists);

  log(`  ${candidates.length} candidates, counting ${shortlist.length}`);

  const bin = findYtDlp(config.ytDlp);
  const counts = await countAll(shortlist, {
    bin,
    sample: config.sample,
    width: config.width,
    concurrency: config.concurrency,
    onProgress: (done, total, name, result) =>
      log(
        `  [${String(done).padStart(3)}/${total}] ${name} — ${result.mentions} mention${
          result.mentions === 1 ? "" : "s"
        }${result.error ? ` (${result.error})` : ""}`
      ),
  });

  const now = Date.now();
  for (const candidate of shortlist) {
    const slug = slugify(candidate.name);
    if (!slug) continue;
    const counted = counts.get(candidate.name) || { mentions: 0, musicVideos: 0, sampled: 0 };
    const existing = q.artist.get(slug);
    q.upsertArtist.run(
      slug,
      candidate.name,
      existing?.first_seen || now,
      now,
      JSON.stringify(candidate.sources || [candidate.source])
    );
    // Only a genuine chart may fill chart_rank. Every source numbers its
    // own list, but the seed file's order is just the order someone
    // typed it in and the library's is play count — reporting either as
    // a chart position would be inventing a fact.
    const fromChart = (candidate.sources || []).some((src) => String(src).startsWith("billboard:"));
    q.upsertObservation.run(
      slug,
      week,
      counted.mentions,
      counted.musicVideos,
      fromChart ? (candidate.rank ?? null) : null,
      counted.sampled,
      now
    );
    q.setYoutube.run(counted.youtube || null, slug, counted.youtube || null);
  }

  q.finishRun.run(Date.now(), shortlist.length, problems.join("; ") || null, runId);
  return { week, counted: shortlist.length, problems };
}

// --- reading it back ----------------------------------------------------------

// A single number for "how much is this person in the air right now".
//
// Mentions dominate because they are the thing actually measured.
// Streak matters next — the brief's "names that KEEP appearing" — and
// it is deliberately sub-linear, so a four-week run counts for a lot
// more than a one-week spike without a six-month fixture burying
// everybody else forever. Chart position is a small nudge, nothing more.
export function score({ mentions, streak, chartRank, delta }) {
  let value = mentions * 10;
  value += Math.sqrt(Math.max(0, streak)) * 22;
  if (chartRank) value += Math.max(0, 40 - chartRank) * 0.6;
  // Rising is more interesting than steady at the same volume.
  if (delta > 0) value += Math.min(25, delta * 2.5);
  return Math.round(value);
}

export function trendsFor(db, { week, limit = 20 } = {}) {
  const q = makeTrendQueries(db);
  const target = week || q.latestWeek.get()?.week;
  if (!target) return { week: null, artists: [], lastRun: null };

  const previous = weekBefore(target, 1);
  const rows = q.forWeek.all(target);

  const artists = rows
    .map((row) => {
      const before = q.observation.get(row.slug, previous);
      const lastWeek = before ? Number(before.mentions) : null;
      const mentions = Number(row.mentions);
      const delta = lastWeek == null ? 0 : mentions - lastWeek;
      const streak = streakFor(q, row.slug, target);
      return {
        name: row.name,
        slug: row.slug,
        // The artist's own channel when a run has seen it, otherwise a
        // YouTube channel search for the name, so the link always goes
        // somewhere useful.
        youtube: row.youtube_url || channelSearchUrl(row.name),
        youtubeIsChannel: Boolean(row.youtube_url),
        mentions,
        musicVideos: Number(row.music_videos),
        sampled: Number(row.sampled),
        weeks: streak,
        chartRank: row.chart_rank ?? null,
        lastWeek,
        delta,
        trend: lastWeek == null ? "new" : delta > 2 ? "up" : delta < -2 ? "down" : "steady",
        score: score({ mentions, streak, chartRank: row.chart_rank, delta }),
      };
    })
    // Nothing to say about an artist nobody mentioned.
    .filter((a) => a.mentions > 0)
    // Mentions first, score only to break ties.
    //
    // The board calls itself "Most talked about" and prints the mention
    // count beside every rank, so the mention count has to be what the
    // order means. Ranking by score alone did not survive contact with
    // real numbers: the chart nudge is worth up to 23 points while a
    // mention is worth 10, so at the volumes a week actually produces —
    // ones and twos — Hot 100 position decided the board. Week 2026-W52
    // went out with a 1-mention artist at #2 and a 2-mention artist at
    // #8, which reads as broken, and contradicts the page's own promise
    // that this counts conversation and not sales. The Hot 100 is the
    // seed for who to look up, never the ranking.
    //
    // Score still decides between artists on the same count, which is
    // where a streak or a rise is genuinely the more interesting thing.
    .sort((a, b) => b.mentions - a.mentions || b.score - a.score)
    .slice(0, limit);

  return { week: target, artists, lastRun: q.lastRun.get() || null };
}

// --- the line the Agent actually says -------------------------------------------

// Phrasings are varied so that opening the Agent twice in a row doesn't
// read like a stuck machine. They all have to work with a bare artist
// name dropped in, and all have to be answerable with "yes" — the chat
// treats a tapped suggestion as a typed request, so the text doubles as
// the thing that gets parsed.
// "a Olivia Rodrigo song" is the sort of thing that makes a suggestion
// read as generated. Approximated by the first letter, which is right
// for the overwhelming majority of artist names; the exceptions are
// names starting with a silent H or a vowel pronounced as a consonant,
// and getting those wrong is a far smaller wart than ignoring the
// problem.
function article(name) {
  return /^[aeiou]/i.test(String(name).trim()) ? "an" : "a";
}

const PHRASINGS = [
  (name) => `Wanna download ${article(name)} ${name} song?`,
  (name) => `Fancy something by ${name}?`,
  (name) => `Shall I find you ${article(name)} ${name} track?`,
  (name) => `${name}'s everywhere this week — want one?`,
  (name) => `Something new from ${name}?`,
];

const STREAK_PHRASINGS = [
  (name, weeks) => `${name} has been in the conversation ${weeks} weeks running — want a track?`,
  (name) => `Still hearing about ${name}. Download something?`,
];

const RISING_PHRASINGS = [
  (name) => `${name} is blowing up this week — grab a song?`,
  (name) => `${name}'s suddenly everywhere. Want one?`,
];

// `seed` makes the choice stable for a given artist within a given
// render but different between artists, so a list of five suggestions
// isn't five copies of the same sentence.
function phraseFor(artist, seed) {
  const pick = (list, offset = 0) => list[Math.abs(seed + offset) % list.length];
  if (artist.weeks >= 3 && Math.abs(seed) % 3 === 0) {
    const phrase = pick(STREAK_PHRASINGS);
    return phrase(artist.name, artist.weeks);
  }
  if (artist.trend === "up" && Math.abs(seed) % 3 === 1) return pick(RISING_PHRASINGS)(artist.name);
  return pick(PHRASINGS)(artist.name);
}

// What the app renders. `query` is what gets typed into the chat when
// the chip is tapped — kept separate from `text` so the sentence can
// read like a sentence while the thing the parser receives stays clean.
export function suggestionsFor(db, { limit = 6, week } = {}) {
  const { week: target, artists, lastRun } = trendsFor(db, { week, limit: Math.max(limit * 3, 18) });
  if (!artists.length) return { week: target, suggestions: [], lastRun };

  // Rotate by the day, so the same five names don't greet somebody
  // every time they open the screen for a week.
  const day = Math.floor(Date.now() / 86400000);
  const pool = artists.slice(0, Math.max(limit * 2, 10));
  const rotated = [...pool.slice(day % pool.length), ...pool.slice(0, day % pool.length)];

  const suggestions = rotated.slice(0, limit).map((artist, i) => ({
    artist: artist.name,
    text: phraseFor(artist, day + i),
    query: `Get me ${article(artist.name)} ${artist.name} song`,
    mentions: artist.mentions,
    weeks: artist.weeks,
    trend: artist.trend,
    chartRank: artist.chartRank,
  }));

  return { week: target, suggestions, lastRun };
}

// --- CLI ----------------------------------------------------------------------

// pathToFileURL, not a `file://` template: this repository lives under a
// directory with a space in its name, and import.meta.url percent-encodes
// that while process.argv[1] does not — so the naive comparison is false
// and the CLI silently does nothing.
const { pathToFileURL } = await import("node:url");
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { openDatabase } = await import("../db.mjs");
  const { initTrends } = await import("./store.mjs");
  const { join, resolve } = await import("node:path");

  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
      ? process.argv[i + 1]
      : fallback;
  };
  const flag = (name) => process.argv.includes(`--${name}`);

  const dataDir = resolve(arg("data", fileURLToPath(new URL("../data", import.meta.url))));
  const db = openDatabase(join(dataDir, "upod.sqlite"));
  initTrends(db);

  const config = loadConfig({
    maxArtists: Number(arg("limit", DEFAULT_CONFIG.maxArtists)),
    concurrency: Number(arg("concurrency", DEFAULT_CONFIG.concurrency)),
    sources: {
      billboard: !flag("no-billboard"),
      seed: !flag("no-seed"),
      library: !flag("no-library"),
    },
  });

  if (flag("show")) {
    console.log(JSON.stringify(trendsFor(db, { limit: 25 }), null, 2));
  } else if (flag("suggestions")) {
    console.log(JSON.stringify(suggestionsFor(db, { limit: 6 }), null, 2));
  } else {
    console.log(`trends: run for ${isoWeek()}`);
    const started = Date.now();
    const result = await runOnce(db, config, { log: (line) => console.log(line) });
    console.log(
      `done — ${result.counted} artists in ${Math.round((Date.now() - started) / 1000)}s` +
        (result.problems.length ? ` (${result.problems.length} source problem(s))` : "")
    );
    const top = trendsFor(db, { limit: 10 }).artists;
    for (const a of top) {
      console.log(
        `  ${String(a.score).padStart(5)}  ${a.name.padEnd(26)} ${String(a.mentions).padStart(3)} ` +
          `${a.mentions === 1 ? "mention " : "mentions"}  ${a.weeks}w  ${a.trend}` +
          `${a.chartRank ? `  chart #${a.chartRank}` : ""}`
      );
    }
  }
}
