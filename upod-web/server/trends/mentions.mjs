// upod-web/server/trends/mentions.mjs
// Counts how often an artist's name turns up this week in YouTube videos
// that AREN'T music.
//
// That exclusion is the whole idea. Every working artist has music
// videos on YouTube; the number of those says how much they have
// released, not how much they are being talked about. The interviews,
// reactions, breakdowns, news segments and podcast clips are the signal
// — somebody with forty of those this week is in the conversation
// whether or not they put anything out.
//
// Two yt-dlp calls per artist, no more:
//
//   1. A flat search over YouTube's own "this week" filter. Cheap
//      (~3s), and it does the date filtering server-side so nothing
//      older has to be fetched and discarded.
//   2. One multi-URL extraction over the top handful of those results.
//      This is what yields `categories`, which is the only trustworthy
//      music/not-music signal — titles lie, categories don't. Passing
//      every URL to a single yt-dlp process shares one interpreter
//      start-up between them, which is most of the cost.
//
// A per-video extraction would be more thorough and would also take
// about a minute per artist. For a figure that is recomputed weekly and
// read as "roughly how loud is this person", the sample is the right
// trade — and `sampled` is stored alongside the count so the ratio is
// always visible rather than implied.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// YouTube's own upload-date filters, as the opaque base64 its UI uses.
// Verified against yt-dlp 2026.11.23. These exist because yt-dlp's
// `ytsearchdate:` prefix was removed and nothing replaced it.
const SP_THIS_WEEK = "EgIIAw%3D%3D";
const SP_THIS_MONTH = "EgIIBA%3D%3D";

const searchUrl = (query, sp) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}${sp ? `&sp=${sp}` : ""}`;

export function findYtDlp(configured) {
  const tries = [
    configured,
    process.env.UPOD_YTDLP,
    // fileURLToPath, not .pathname — see the note in worker.mjs.
    fileURLToPath(new URL("../../../upod-desktop/bin/yt-dlp", import.meta.url)),
  ].filter(Boolean);
  for (const path of tries) {
    try {
      if (existsSync(path)) return path;
    } catch {
      /* keep looking */
    }
  }
  // Falls back to PATH; run() surfaces a clear error if it isn't there.
  return "yt-dlp";
}

function run(bin, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`yt-dlp timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) =>
      reject(new Error(e.code === "ENOENT" ? `yt-dlp not found at "${bin}"` : e.message))
    );
    child.on("close", (code) => {
      clearTimeout(timer);
      // A multi-URL run exits non-zero if any single target failed, so
      // partial output is still worth having — one deleted video
      // shouldn't void an artist's whole count.
      if (code === 0 || out.trim()) resolve(out);
      else reject(new Error(err.trim().split("\n").pop() || `yt-dlp exited ${code}`));
    });
  });
}

const parseLines = (out) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{"))
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

// --- classification ---------------------------------------------------------

// Titles that are music whatever YouTube's category says. Category is
// the primary signal, but uploaders do miscategorise, and an "Official
// Audio" filed under Entertainment is still music.
const MUSIC_TITLE = /\b(official (music )?video|official audio|official visuali[sz]er|lyric video|lyrics|audio|visuali[sz]er|\(remix\)|\[remix\]|full album|album stream|ep stream|mixtape|freestyle|live performance|performs|cover)\b/i;

// The opposite: titles that are unmistakably people talking.
const TALK_TITLE = /\b(interview|reacts?|reaction|breakdown|explains?|responds?|speaks? (on|out)|podcast|episode|news|drama|beef|tier list|ranking|review|analysis|documentary|story of|vs\.?|q&a|behind the scenes|press|red carpet|caught|spotted|rumou?r)\b/i;

// Is this video the artist's own output rather than someone discussing
// them? Their own channel and YouTube's auto-generated "- Topic"
// channel both are, by definition.
function isOwnChannel(channel, artist) {
  const c = normalize(channel);
  const a = normalize(artist);
  if (!c || !a) return false;
  return c === a || c === `${a} topic` || c.startsWith(`${a} `) || c.endsWith(` ${a}`);
}

function normalize(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Does this video name the artist in its TITLE? A search for "Drake"
// returns plenty of videos with no Drake in them, and plenty more that
// only mention him in a description stuffed with tags. Only a title
// mention counts: it is what a viewer actually sees, and it is the
// strongest sign the video is about the artist rather than near them.
// Matched on whole words, so "Rae" doesn't match "Raekwon".
export function titleMentions(entry, artist) {
  const a = normalize(artist);
  if (!a) return false;
  return ` ${normalize(entry?.title)} `.includes(` ${a} `);
}

// The artist's own channel, if this result came from it. "- Topic"
// channels are YouTube's auto-generated music shelves, not a page
// anyone would want to land on, so they are skipped in favour of the
// real one.
export function ownChannelUrl(entry, artist) {
  const channel = entry?.channel || entry?.uploader;
  if (!isOwnChannel(channel, artist)) return null;
  if (/\btopic$/.test(normalize(channel))) return null;
  const url = entry.channel_url || entry.uploader_url ||
    (entry.channel_id ? `https://www.youtube.com/channel/${entry.channel_id}` : null);
  return url && /^https:\/\/(www\.)?youtube\.com\//.test(url) ? url : null;
}

// Where an artist's name links to when their own channel hasn't turned
// up in a search yet: YouTube's search, filtered to channels.
export const channelSearchUrl = (artist) =>
  `https://www.youtube.com/results?search_query=${encodeURIComponent(artist)}&sp=EgIQAg%3D%3D`;

// "music" | "talk" — the classification a single result gets.
//
// `categories` comes only from the full extraction, so a sampled video
// is judged on it and an unsampled one falls back to its title. Both
// paths are counted, but only sampled ones are reported as `sampled`.
export function classify(entry, artist) {
  if (isOwnChannel(entry.channel || entry.uploader, artist)) return "music";

  const categories = Array.isArray(entry.categories) ? entry.categories : null;
  const title = entry.title || "";

  if (categories) {
    const isMusicCategory = categories.some((c) => String(c).toLowerCase() === "music");
    // A video filed under Music that is plainly a discussion ("... Album
    // Review") is talk. Category first, title as the tie-break.
    if (isMusicCategory) return TALK_TITLE.test(title) && !MUSIC_TITLE.test(title) ? "talk" : "music";
    // Filed elsewhere but titled as a release — trust the title.
    return MUSIC_TITLE.test(title) ? "music" : "talk";
  }

  if (MUSIC_TITLE.test(title)) return "music";
  if (TALK_TITLE.test(title)) return "talk";
  // Unknown and unsampled. Counted as music, which is the conservative
  // choice: it suppresses a mention rather than inventing one.
  return "music";
}

// --- the count ---------------------------------------------------------------

export async function countMentions(artist, { bin, sample = 10, width = 20, window = "week" } = {}) {
  const sp = window === "month" ? SP_THIS_MONTH : SP_THIS_WEEK;

  let flat = [];
  try {
    flat = parseLines(
      await run(bin, [searchUrl(`"${artist}"`, sp), "--flat-playlist", "--dump-json", "--no-warnings", "--playlist-end", String(width)])
    );
  } catch (err) {
    return { mentions: 0, musicVideos: 0, sampled: 0, error: err.message };
  }

  // Drop results that don't name the artist anywhere before paying for
  // extraction on them.
  let youtube = null;
  for (const e of flat) youtube ||= ownChannelUrl(e, artist);
  const relevant = flat.filter((e) => e?.id && titleMentions(e, artist));
  if (!relevant.length) return { mentions: 0, musicVideos: 0, sampled: 0, youtube };

  // Sample from the top, which is where YouTube puts the most-watched —
  // and the most-watched discussion of an artist is the one that
  // reflects how loud the conversation is.
  const toSample = relevant.slice(0, sample);
  const byId = new Map();
  try {
    const full = parseLines(
      await run(
        bin,
        [
          ...toSample.map((e) => `https://www.youtube.com/watch?v=${e.id}`),
          "--dump-json",
          "--no-warnings",
          "--no-playlist",
        ],
        { timeoutMs: 180000 }
      )
    );
    for (const entry of full) {
      if (!entry?.id) continue;
      byId.set(entry.id, entry);
      youtube ||= ownChannelUrl(entry, artist);
    }
  } catch {
    // Extraction failed wholesale; fall through and classify the lot on
    // titles. Less accurate, still better than reporting zero.
  }

  let mentions = 0;
  let musicVideos = 0;
  for (const entry of relevant) {
    const enriched = byId.get(entry.id) || entry;
    if (classify(enriched, artist) === "talk") mentions += 1;
    else musicVideos += 1;
  }

  return { mentions, musicVideos, sampled: byId.size, youtube };
}

// Runs countMentions over many artists with a small amount of
// concurrency.
//
// Bounded at two by default on purpose: each worker is a yt-dlp process
// talking to YouTube, and going wider is both a good way to get rate
// limited and a good way to make a weekly background job compete with
// whatever else the machine is doing.
export async function countAll(artists, options = {}) {
  const { concurrency = 2, onProgress } = options;
  const results = new Map();
  let index = 0;
  let done = 0;

  async function worker() {
    while (index < artists.length) {
      const mine = index++;
      const artist = artists[mine];
      const counted = await countMentions(artist.name, options).catch((err) => ({
        mentions: 0,
        musicVideos: 0,
        sampled: 0,
        error: err.message,
      }));
      results.set(artist.name, counted);
      onProgress?.(++done, artists.length, artist.name, counted);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, artists.length) }, worker));
  return results;
}
