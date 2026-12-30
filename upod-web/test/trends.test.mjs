// upod-web/test/trends.test.mjs
// The trends worker's logic, with no network and no yt-dlp.
//
//   node upod-web/test/trends.test.mjs
//
// The parts worth pinning down are the ones where a quiet mistake looks
// like a plausible answer: ISO weeks across a year boundary, the streak
// that "keeps appearing week on week" actually means, and the
// music/not-music classification the whole count rests on.
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTrends, isoWeek, weekBefore, slugify, makeTrendQueries, streakFor } from "../trends/store.mjs";
import { classify, titleMentions, ownChannelUrl, channelSearchUrl, countMentions, countMentionsApi, countAll } from "../trends/mentions.mjs";
import { splitCredit, songChartArtists } from "../trends/sources.mjs";
import { score, trendsFor, suggestionsFor, runOnce, loadConfig } from "../trends/worker.mjs";
import {
  createBudget,
  canCountArtist,
  redact,
  SEARCH_CALLS_PER_DAY,
  UNITS_PER_DAY,
  STOP_AT_SEARCH_CALLS,
  STOP_AT_UNITS,
  MAX_RETRIES,
} from "../trends/youtube-api.mjs";
import {
  SEARCH_VIDEOS,
  VIDEO_DETAILS,
  SEARCH_CHANNEL,
  ERR_QUOTA,
  ERR_KEY,
  ERR_SERVER,
  fakeFetch,
  searchVideosFor,
  videoDetailsFor,
  artistOf,
} from "./fixtures/youtube-api.mjs";

let pass = 0;
let fail = 0;
function is(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    pass++;
  } else {
    fail++;
    console.log(`  FAIL ${name}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`);
  }
}
function ok(name, cond, detail = "") {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

console.log("\n== ISO weeks ==");
is("mid-year", isoWeek(new Date(Date.UTC(2026, 5, 15))), "2026-W25");
// The case a naive "day of year / 7" gets wrong: ISO week 1 is the week
// containing the first Thursday, so late December can belong to the
// next year's week 1.
is("31 Dec 2026 is 2026-W53", isoWeek(new Date(Date.UTC(2026, 11, 31))), "2026-W53");
is("1 Jan 2027 is 2026-W53", isoWeek(new Date(Date.UTC(2027, 0, 1))), "2026-W53");
is("4 Jan 2027 is 2027-W01", isoWeek(new Date(Date.UTC(2027, 0, 4))), "2027-W01");
is("1 Jan 2026 is 2026-W01", isoWeek(new Date(Date.UTC(2026, 0, 1))), "2026-W01");

console.log("\n== walking weeks backwards ==");
is("one back", weekBefore("2026-W25", 1), "2026-W24");
is("four back", weekBefore("2026-W25", 4), "2026-W21");
// Must cross the year boundary, or every streak resets each January.
is("across new year", weekBefore("2027-W01", 1), "2026-W53");
is("two across new year", weekBefore("2027-W02", 3), "2026-W52");
ok(
  "a round trip is stable",
  weekBefore(weekBefore("2026-W10", 3), -3) === "2026-W10",
  weekBefore(weekBefore("2026-W10", 3), -3)
);

console.log("\n== slugs ==");
is("plain", slugify("Chris Brown"), "chris-brown");
is("accents fold", slugify("Beyoncé"), "beyonce");
is("  …to the same key", slugify("Beyonce"), slugify("Beyoncé"));
is("ampersand", slugify("Earth & Fire"), "earth-and-fire");
is("punctuation", slugify("Tyler, The Creator"), "tyler-the-creator");
is("$ and dots", slugify("Ty Dolla $ign"), "ty-dolla-ign");

console.log("\n== music vs. talk ==");
const t = (entry, artist = "Chris Brown") => classify(entry, artist);
is("own channel is music", t({ channel: "Chris Brown", title: "Anything" }), "music");
is("Topic channel is music", t({ channel: "Chris Brown - Topic", title: "Anything" }), "music");
is("Music category is music", t({ channel: "SomeLabel", title: "New Single", categories: ["Music"] }), "music");
is(
  "Entertainment interview is talk",
  t({ channel: "HOT 97", title: "Chris Brown Talks About His Career", categories: ["Entertainment"] }),
  "talk"
);
is(
  "People & Blogs podcast is talk",
  t({ channel: "Club Shay Shay", title: "Chris Brown Gives Advice", categories: ["People & Blogs"] }),
  "talk"
);
is(
  "a review filed under Music is still talk",
  t({ channel: "Some Critic", title: "Chris Brown Album Review", categories: ["Music"] }),
  "talk"
);
is(
  "official audio filed elsewhere is still music",
  t({ channel: "Some Label", title: "Chris Brown - Thing (Official Audio)", categories: ["Entertainment"] }),
  "music"
);
is("unsampled reaction is talk", t({ channel: "Reactor", title: "Chris Brown REACTION" }), "talk");
// The conservative default: an unknown, unsampled video suppresses a
// mention rather than inventing one.
is("unsampled and unknown counts as music", t({ channel: "Whoever", title: "Some Clip" }), "music");

console.log("\n== scoring ==");
ok("mentions dominate", score({ mentions: 20, streak: 1 }) > score({ mentions: 2, streak: 4 }));
ok("a streak beats a one-week spike at similar volume", score({ mentions: 10, streak: 5 }) > score({ mentions: 12, streak: 1 }));
ok("rising beats steady", score({ mentions: 10, streak: 2, delta: 8 }) > score({ mentions: 10, streak: 2, delta: 0 }));
ok("chart position is only a nudge", score({ mentions: 1, streak: 1, chartRank: 1 }) < score({ mentions: 6, streak: 1 }));
is("silence scores low", score({ mentions: 0, streak: 0 }), 0);

console.log("\n== streaks and the ranking, on a real database ==");
const db = new DatabaseSync(":memory:");
initTrends(db);
const q = makeTrendQueries(db);
const now = Date.now();

function observe(name, week, mentions, chartRank = null) {
  const slug = slugify(name);
  q.upsertArtist.run(slug, name, now, now, '["test"]');
  q.upsertObservation.run(slug, week, mentions, 3, chartRank, 5, now);
}

// Four unbroken weeks — the "keeps appearing" case.
for (const [i, w] of ["2026-W48", "2026-W49", "2026-W50", "2026-W51"].entries()) {
  observe("Chris Brown", w, 10 + i * 4);
}
// Loud once, then nothing: a gap must end the streak.
observe("One Week Wonder", "2026-W48", 40);
observe("One Week Wonder", "2026-W51", 9);
// Brand new this week.
observe("Fresh Face", "2026-W51", 14, 3);
// Charted but nobody is talking: must not appear at all.
observe("Quiet Charter", "2026-W51", 0, 1);

is("four weeks running", streakFor(q, "chris-brown", "2026-W51"), 4);
is("a gap resets it", streakFor(q, "one-week-wonder", "2026-W51"), 1);
is("new is one week", streakFor(q, "fresh-face", "2026-W51"), 1);
is("silent is zero", streakFor(q, "quiet-charter", "2026-W51"), 0);

const trends = trendsFor(db, { week: "2026-W51", limit: 10 });
is("week reported", trends.week, "2026-W51");
const names = trends.artists.map((a) => a.name);
ok("silent artist is excluded", !names.includes("Quiet Charter"), JSON.stringify(names));
is("the four-week run leads", names[0], "Chris Brown");

const cb = trends.artists.find((a) => a.name === "Chris Brown");
is("mentions this week", cb.mentions, 22);
is("last week's figure kept", cb.lastWeek, 18);
is("delta computed", cb.delta, 4);
is("trend is up", cb.trend, "up");
ok("no channel yet links to a channel search", cb.youtube.startsWith("https://www.youtube.com/results?") && cb.youtubeIsChannel === false);
q.setYoutube.run("https://www.youtube.com/@chrisbrown", "chris-brown", "https://www.youtube.com/@chrisbrown");
q.setYoutube.run(null, "chris-brown", null);
const cb2 = trendsFor(db, { week: "2026-W51", limit: 10 }).artists.find((a) => a.name === "Chris Brown");
is("stored channel is the link, and a later miss doesn't blank it", [cb2.youtube, cb2.youtubeIsChannel], ["https://www.youtube.com/@chrisbrown", true]);
is("streak carried through", cb.weeks, 4);

// The board prints the mention count beside every rank, so the count has
// to be what the order means. This is the shape that shipped wrong in
// 2026-W52: at the volumes a real week produces, the chart nudge is
// worth more than a mention, and a 1-mention artist high on the Hot 100
// outranked a 2-mention artist who was not on it at all.
observe("Chart Darling", "2026-W52", 1, 2);
observe("Actually Discussed", "2026-W52", 2);
// A streak cannot buy a place above a higher count either; among equal
// counts it is one of the things score weighs, alongside chart position
// and a rise. Which of those wins a tie is score's business, so the test
// asserts that ties are ordered by score rather than naming a winner.
for (const w of ["2026-W49", "2026-W50", "2026-W51"]) observe("Long Runner", w, 1);
observe("Long Runner", "2026-W52", 1);
const w52 = trendsFor(db, { week: "2026-W52", limit: 10 }).artists;
const order52 = w52.map((a) => a.name);
is("the most mentioned leads, chart position or not", order52[0], "Actually Discussed");
ok(
  "every rank is in mention order",
  w52.every((a, i) => i === 0 || w52[i - 1].mentions >= a.mentions),
  JSON.stringify(w52.map((a) => [a.name, a.mentions])),
);
ok(
  "a chart darling on one mention cannot outrank two mentions",
  order52.indexOf("Actually Discussed") < order52.indexOf("Chart Darling"),
  JSON.stringify(order52),
);
ok(
  "artists on the same count are ordered by score",
  w52.every((a, i) => i === 0 || w52[i - 1].mentions > a.mentions || w52[i - 1].score >= a.score),
  JSON.stringify(w52.map((a) => [a.name, a.mentions, a.score])),
);

const fresh = trends.artists.find((a) => a.name === "Fresh Face");
is("no previous week reads as new", fresh.trend, "new");
is("  …with a null last week", fresh.lastWeek, null);

console.log("\n== suggestions ==");
const { suggestions } = suggestionsFor(db, { limit: 3, week: "2026-W51" });
ok("some are produced", suggestions.length === 3, String(suggestions.length));
for (const s of suggestions) {
  ok(`"${s.text}" names its artist`, s.text.includes(s.artist));
  ok(`  …carries the count`, typeof s.mentions === "number" && s.mentions > 0);
  ok(`  …has something to type`, typeof s.query === "string" && s.query.includes(s.artist));
}
ok(
  "the silent artist is never suggested",
  !suggestions.some((s) => s.artist === "Quiet Charter"),
  JSON.stringify(suggestions.map((s) => s.artist))
);
// The whole point of varying the phrasings.
ok(
  "they don't all read identically",
  new Set(suggestions.map((s) => s.text.replace(/[A-Z][a-z]+ ?[A-Z]?[a-z]*/g, "X"))).size > 1 ||
    suggestions.length < 2,
  JSON.stringify(suggestions.map((s) => s.text))
);


console.log("\n== only a title mention counts ==");
ok("name in title", titleMentions({ title: "Ada Renn on her new album | Interview" }, "Ada Renn"));
ok("accents fold", titleMentions({ title: "BEYONCÉ reacts to fans" }, "Beyonce"));
ok("description alone doesn't count", !titleMentions({ title: "Top 10 songs this week", description: "feat. Ada Renn" }, "Ada Renn"));
ok("whole words only", !titleMentions({ title: "Raekwon breaks it down" }, "Rae"));

console.log("\n== the artist's own YouTube channel ==");
is("own channel url", ownChannelUrl({ channel: "Ada Renn", channel_url: "https://www.youtube.com/@adarenn" }, "Ada Renn"), "https://www.youtube.com/@adarenn");
is("from channel id", ownChannelUrl({ uploader: "Ada Renn", channel_id: "UC123" }, "Ada Renn"), "https://www.youtube.com/channel/UC123");
is("topic channel skipped", ownChannelUrl({ channel: "Ada Renn - Topic", channel_url: "https://www.youtube.com/channel/UCx" }, "Ada Renn"), null);
is("someone else's channel", ownChannelUrl({ channel: "Pop Reacts", channel_url: "https://www.youtube.com/@popreacts" }, "Ada Renn"), null);
is("only youtube links", ownChannelUrl({ channel: "Ada Renn", channel_url: "https://evil.example/x" }, "Ada Renn"), null);
ok("fallback is a channel search", channelSearchUrl("Ada Renn").includes("search_query=Ada%20Renn"));

console.log("\n== Hot 100 credits ==");
is("solo", splitCredit("Ada Renn"), ["Ada Renn"]);
is("featuring", splitCredit("Ada Renn Featuring Lowfield"), ["Ada Renn", "Lowfield"]);
is("list with join", splitCredit("Ada Renn, Mira Sol & Lowfield"), ["Ada Renn", "Mira Sol", "Lowfield"]);
is("comma name kept whole", splitCredit("Tyler, The Creator"), ["Tyler, The Creator"]);
const row = (song, credit) => `<div class="o-chart-results-list-row-container"><ul><li><h3 id="title-of-a-story" class="c-title">${song}</h3><span class="c-label  a-no-trucate a-font-primary-s">${credit}</span></li></ul></div>`;
is("chart page → artists in order",
  songChartArtists(`<html>${row("Copper Sky", "Ada Renn")}${row("Night Bus", "Lowfield Featuring Mira Sol")}${row("Slow &amp; Low", "The Wending")}</html>`),
  ["Ada Renn", "Lowfield", "Mira Sol", "The Wending"]);

console.log("\n== an empty database says so rather than guessing ==");
const empty = new DatabaseSync(":memory:");
initTrends(empty);
is("no week", trendsFor(empty).week, null);
is("no artists", trendsFor(empty).artists, []);
is("no suggestions", suggestionsFor(empty).suggestions, []);

console.log("\n== sample copy ==");
for (const s of suggestionsFor(db, { limit: 3, week: "2026-W51" }).suggestions) {
  console.log(`  "${s.text}"  → ${s.mentions} mentions, ${s.weeks}w, ${s.trend}`);
}

// ---------------------------------------------------------------------------
// The YouTube Data API path. No network: every response is a fixture and
// `fetch` is a stand-in that records what it was asked for.
// ---------------------------------------------------------------------------

console.log("\n== the API's categories, classified ==");
// categoryId is the API's answer where yt-dlp gives `categories`. Both
// must reach the same verdict, or the two paths would disagree about
// what a mention is.
is("categoryId 10 is music", classify({ channel: "Big Label", title: "Night Bus", categoryId: "10" }, "Ada Renn"), "music");
is("categoryId 24 is talk", classify({ channel: "HOT 97", title: "Ada Renn on tour", categoryId: "24" }, "Ada Renn"), "talk");
is(
  "a review under category 10 is still talk",
  classify({ channel: "Some Critic", title: "Ada Renn Album Review", categoryId: "10" }, "Ada Renn"),
  "talk"
);
is(
  "official audio under category 24 is still music",
  classify({ channel: "Big Label", title: "Ada Renn - Night Bus (Official Audio)", categoryId: "24" }, "Ada Renn"),
  "music"
);
is("a numeric 10 works as well as a string", classify({ channel: "X", title: "Thing", categoryId: 10 }, "Ada Renn"), "music");
// The guarantee the API path exists for: a real category means the
// title-only "unknown counts as music" default never fires.
is("own channel still wins over any category", classify({ channel: "Ada Renn", title: "Ada Renn Interview", categoryId: "24" }, "Ada Renn"), "music");

console.log("\n== counting an artist through the API ==");
const api = fakeFetch({ search: SEARCH_VIDEOS, videos: VIDEO_DETAILS, channel: SEARCH_CHANNEL });
let budget = createBudget();
const counted = await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget, fetchImpl: api });

// vid-unrelated doesn't name her in the title, so five of the six count.
// Of those: own channel, Topic channel, official audio and the
// category-10 release are music; the interview and the review are talk.
is("mentions are the talk", counted.mentions, 2);
is("music videos are the rest", counted.musicVideos, 3);
is("everything checked is sampled", counted.sampled, 5);
is("method is recorded", counted.method, "youtube-api");
ok("the unrelated title never reached videos.list", !api.calls.find((c) => c.kind === "videos")?.params.id.includes("vid-unrelated"), api.calls.find((c) => c.kind === "videos")?.params.id);

console.log("\n== own-channel detection ==");
is("her channel, from the search result", counted.youtube, "https://www.youtube.com/channel/UC-ada");
ok("the Topic channel was not mistaken for it", !String(counted.youtube).includes("topic"));
// A known channel means no channel search is ever paid for.
const noChan = fakeFetch({ search: { items: [] }, channel: SEARCH_CHANNEL });
const cheap = createBudget();
await countMentions("Ada Renn", { apiKey: "AIzaTESTKEY", budget: cheap, fetchImpl: noChan, knownChannel: "https://www.youtube.com/channel/UC-ada", lookupChannel: false });
is("a known channel costs no extra search", noChan.calls.filter((c) => c.kind === "channel").length, 0);
// Unknown, so exactly one channel search — and it is a search call.
const lookup = fakeFetch({ search: { items: [] }, channel: SEARCH_CHANNEL });
const chanBudget = createBudget();
const found = await countMentions("Ada Renn", { apiKey: "AIzaTESTKEY", budget: chanBudget, fetchImpl: lookup, lookupChannel: true });
is("one channel search when nothing is known", lookup.calls.filter((c) => c.kind === "channel").length, 1);
is("  …and it finds her", found.youtube, "https://www.youtube.com/channel/UC-ada");
is("  …billed as two search calls in total", chanBudget.searchCalls, 2);

console.log("\n== the quota, counted in two currencies ==");
is("one artist is one search call", budget.searchCalls, 1);
is("  …plus a videos.list unit, and the search's own", budget.units, 2);
ok("the key travelled in a header", api.calls.every((c) => c.key === "AIzaTESTKEY"));
ok("  …and never in the URL", api.calls.every((c) => !c.url.includes("AIzaTESTKEY")), api.calls[0]?.url);

console.log("\n== the budget stop ==");
// At the stop line, a further artist must not be started: nobody should
// be counted half by one method and half by the other.
ok("room at the start of a run", canCountArtist(createBudget()));
ok("no room at the search-call line", !canCountArtist(createBudget({ searchCalls: STOP_AT_SEARCH_CALLS })));
ok("  …one below it is still fine", canCountArtist(createBudget({ searchCalls: STOP_AT_SEARCH_CALLS - 1 })));
ok("no room at the unit line", !canCountArtist(createBudget({ units: STOP_AT_UNITS })));
ok("a disabled budget stops everything", !canCountArtist(createBudget({ disabled: "quotaExceeded" })));
// The numbers themselves, because the brief was written against the old
// pre-June-2026 model and getting these wrong is silent.
is("search calls are the scarce thing", SEARCH_CALLS_PER_DAY, 100);
is("units are the roomy thing", UNITS_PER_DAY, 10000);

console.log("\n== quota and key errors ==");
const quotaFetch = fakeFetch({ search: ERR_QUOTA });
const qBudget = createBudget();
let logged = [];
const afterQuota = await countMentions("Ada Renn", {
  apiKey: "AIzaTESTKEY",
  budget: qBudget,
  fetchImpl: quotaFetch,
  // A path that cannot exist, so the yt-dlp fallback fails fast instead
  // of reaching YouTube.
  bin: "/nonexistent/yt-dlp",
  log: (l) => logged.push(l),
});
is("a quota error falls back to yt-dlp", afterQuota.method, "yt-dlp");
ok("  …and disables the API for the rest of the run", Boolean(qBudget.disabled), String(qBudget.disabled));
ok("  …saying so once, clearly", logged.some((l) => /allowance exhausted/.test(l) && /yt-dlp/.test(l)), JSON.stringify(logged));

const keyFetch = fakeFetch({ search: ERR_KEY });
const kBudget = createBudget();
logged = [];
const afterKey = await countMentions("Ada Renn", {
  apiKey: "AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0",
  budget: kBudget,
  fetchImpl: keyFetch,
  bin: "/nonexistent/yt-dlp",
  log: (l) => logged.push(l),
});
is("a bad key falls back too", afterKey.method, "yt-dlp");
ok("  …reported as the key's fault", logged.some((l) => /key rejected/.test(l)), JSON.stringify(logged));

console.log("\n== the key is never printed ==");
// Google echoes the key back inside the 400. Everything derived from
// that message is a log line or an exception, so it has to be scrubbed.
const SECRET = "AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0";
ok("the fixture really does contain it", ERR_KEY.body.error.message.includes(SECRET));
ok("the message logged does not", logged.every((l) => !l.includes(SECRET)), JSON.stringify(logged));
ok("  …nor does what the budget recorded", !String(kBudget.disabled).includes(SECRET), String(kBudget.disabled));
is("redact removes a key it is given", redact(`key=${SECRET} failed`, SECRET), "key=[REDACTED] failed");
// The backstop, for a key arriving from somewhere this code didn't pass.
is("  …and any key-shaped string regardless", redact(`leaked ${SECRET}`, null), "leaked [REDACTED]");
is("redact is safe on nothing", redact(undefined, SECRET), "");

console.log("\n== retrying a hiccup, but only a hiccup ==");
// The failure this exists for, observed in the first real run: one
// artist of five came back "fetch failed" and scored 0, then counted
// perfectly on a retry seconds later.
const flaky = fakeFetch({
  search: (n, call) => (n === 0 ? { throw: "fetch failed" } : searchVideosFor(artistOf(call.params))),
  videos: (n, call, who) => videoDetailsFor(who),
});
const flakyBudget = createBudget();
const recovered = await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget: flakyBudget, fetchImpl: flaky });
is("a dropped connection is retried, not fatal", recovered.sampled, 5);
is("  …it took two search attempts", flaky.calls.filter((c) => c.kind === "search").length, 2);
is("  …and the dropped one cost no allowance", flakyBudget.searchCalls, 1);

// Two retries, then give up: three attempts total.
const dead = fakeFetch({ search: { throw: "fetch failed" } });
const deadBudget = createBudget();
let deadErr = null;
await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget: deadBudget, fetchImpl: dead }).catch((e) => (deadErr = e));
is("gives up after MAX_RETRIES", dead.calls.length, MAX_RETRIES + 1);
ok("  …and reports the failure", /fetch failed/.test(deadErr?.message || ""), String(deadErr));
is("  …having spent nothing", deadBudget.searchCalls, 0);

// A 5xx is transient too, but it reached Google, so it is billed.
const wobbly = fakeFetch({
  search: (n, call) => (n === 0 ? ERR_SERVER : searchVideosFor(artistOf(call.params))),
  videos: (n, call, who) => videoDetailsFor(who),
});
const wobblyBudget = createBudget();
const afterWobble = await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget: wobblyBudget, fetchImpl: wobbly });
is("a 503 is retried", afterWobble.sampled, 5);
is("  …and both attempts are billed", wobblyBudget.searchCalls, 2);

// The two that must never be retried.
const quotaOnce = fakeFetch({ search: ERR_QUOTA });
await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget: createBudget(), fetchImpl: quotaOnce }).catch(() => {});
is("quota errors are never retried", quotaOnce.calls.length, 1);
const keyOnce = fakeFetch({ search: ERR_KEY });
await countMentionsApi("Ada Renn", { key: "AIzaTESTKEY", budget: createBudget(), fetchImpl: keyOnce }).catch(() => {});
is("key errors are never retried", keyOnce.calls.length, 1);

console.log("\n== quota running out mid-run ==");
// The first two artists are counted through the API; the third trips
// quotaExceeded and it, and everyone after it, goes to yt-dlp. This is
// the case a per-artist try/catch gets wrong by retrying 38 more times.
const midRun = fakeFetch({
  search: (n) => (n < 2 ? SEARCH_VIDEOS : ERR_QUOTA),
  videos: VIDEO_DETAILS,
});
const runBudget = createBudget();
const roster = ["Ada Renn", "Lowfield", "Mira Sol", "The Wending"].map((name) => ({ name }));
const midCounts = await countAll(roster, {
  apiKey: "AIzaTESTKEY",
  budget: runBudget,
  fetchImpl: midRun,
  bin: "/nonexistent/yt-dlp",
  concurrency: 1,
  log: () => {},
});
const methods = roster.map((a) => midCounts.get(a.name).method);
is("the first two are API, the rest yt-dlp", methods, ["youtube-api", "youtube-api", "yt-dlp", "yt-dlp"]);
is("only one search was wasted on the failure", midRun.calls.filter((c) => c.kind === "search").length, 3);

console.log("\n== method and unverified, on a real run ==");
const seedPath = join(await mkdtemp(join(tmpdir(), "upod-trends-test-")), "seed.json");
await writeFile(seedPath, JSON.stringify(["Ada Renn", "Lowfield", "Mira Sol"]));
const sourcesOff = { billboard: false, seed: true, library: false };

// A clean API run: every artist verified, method says so.
const good = new DatabaseSync(":memory:");
initTrends(good);
const goodRun = await runOnce(
  good,
  loadConfig({
    sources: sourcesOff,
    seedPath,
    youtubeApiKey: "AIzaTESTKEY",
    // Answers about whichever artist was asked for, so all three are
    // genuinely counted rather than three lookups for the same name.
    fetchImpl: fakeFetch({
      search: (n, call) => searchVideosFor(artistOf(call.params)),
      videos: (n, call, who) => videoDetailsFor(who),
    }),
    concurrency: 1,
  }),
);
is("method is the API", goodRun.method, "youtube-api");
is("every artist verified", goodRun.verified, 3);
is("  …so the week is not flagged", goodRun.unverified, false);
const goodDoc = trendsFor(good, { limit: 10 });
is("the board carries the method", goodDoc.method, "youtube-api");
is("  …and the verified count", [goodDoc.verified, goodDoc.attempted], [3, 3]);
is("  …and is not flagged", goodDoc.unverified, false);

// The 2026-W52 shape: no key, yt-dlp unavailable, nothing verified.
const bad = new DatabaseSync(":memory:");
initTrends(bad);
const badRun = await runOnce(bad, loadConfig({ sources: sourcesOff, seedPath, youtubeApiKey: null, ytDlp: "/nonexistent/yt-dlp", concurrency: 1 }));
is("method falls back", badRun.method, "yt-dlp");
is("nothing was verified", badRun.verified, 0);
ok("so the week is flagged unverified", badRun.unverified === true, JSON.stringify(badRun));

// Mixed: the first artist through the API, the rest through yt-dlp.
const mixed = new DatabaseSync(":memory:");
initTrends(mixed);
const mixedRun = await runOnce(
  mixed,
  loadConfig({
    sources: sourcesOff,
    seedPath,
    youtubeApiKey: "AIzaTESTKEY",
    ytDlp: "/nonexistent/yt-dlp",
    fetchImpl: fakeFetch({
      search: (n, call) => (n < 1 ? searchVideosFor(artistOf(call.params)) : ERR_QUOTA),
      videos: (n, call, who) => videoDetailsFor(who),
    }),
    concurrency: 1,
  }),
);
is("method says both", mixedRun.method, "mixed");
is("one artist verified of three", mixedRun.verified, 1);
ok("a third verified is still unverified overall", mixedRun.unverified === true, JSON.stringify(mixedRun));

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
