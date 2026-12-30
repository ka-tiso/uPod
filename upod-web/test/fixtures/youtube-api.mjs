// upod-web/test/fixtures/youtube-api.mjs
// Canned YouTube Data API v3 responses, trimmed to the fields the
// counter actually reads. Shapes copied from the reference docs:
//
//   https://developers.google.com/youtube/v3/docs/search/list
//   https://developers.google.com/youtube/v3/docs/videos/list
//
// The artist throughout is "Ada Renn", who does not exist, so no real
// channel or video id is baked into the suite.

export const SEARCH_VIDEOS = {
  kind: "youtube#searchListResponse",
  pageInfo: { totalResults: 6, resultsPerPage: 6 },
  items: [
    // Her own channel: music whatever else is true of it.
    {
      id: { kind: "youtube#video", videoId: "vid-own" },
      snippet: { title: "Ada Renn - Copper Sky (Official Video)", channelId: "UC-ada", channelTitle: "Ada Renn" },
    },
    // An interview on somebody else's channel: the signal we are after.
    {
      id: { kind: "youtube#video", videoId: "vid-interview" },
      snippet: { title: "Ada Renn on leaving the label | Interview", channelId: "UC-hot97", channelTitle: "HOT 97" },
    },
    // Filed under Music but plainly a discussion.
    {
      id: { kind: "youtube#video", videoId: "vid-review" },
      snippet: { title: "Ada Renn Album Review", channelId: "UC-critic", channelTitle: "Some Critic" },
    },
    // Filed outside Music but plainly a release.
    {
      id: { kind: "youtube#video", videoId: "vid-audio" },
      snippet: { title: "Ada Renn - Night Bus (Official Audio)", channelId: "UC-label", channelTitle: "Big Label" },
    },
    // Does not name her in the title: must never reach videos.list.
    {
      id: { kind: "youtube#video", videoId: "vid-unrelated" },
      snippet: { title: "Top 10 songs this week", channelId: "UC-list", channelTitle: "Listicle TV" },
    },
    // Her auto-generated music shelf.
    {
      id: { kind: "youtube#video", videoId: "vid-topic" },
      snippet: { title: "Ada Renn - Slow Hand", channelId: "UC-ada-topic", channelTitle: "Ada Renn - Topic" },
    },
  ],
};

// categoryId 10 is Music; 24 Entertainment; 22 People & Blogs.
export const VIDEO_DETAILS = {
  kind: "youtube#videoListResponse",
  items: [
    { id: "vid-own", snippet: { title: "Ada Renn - Copper Sky (Official Video)", channelId: "UC-ada", channelTitle: "Ada Renn", categoryId: "10" } },
    { id: "vid-interview", snippet: { title: "Ada Renn on leaving the label | Interview", channelId: "UC-hot97", channelTitle: "HOT 97", categoryId: "24" } },
    { id: "vid-review", snippet: { title: "Ada Renn Album Review", channelId: "UC-critic", channelTitle: "Some Critic", categoryId: "10" } },
    { id: "vid-audio", snippet: { title: "Ada Renn - Night Bus (Official Audio)", channelId: "UC-label", channelTitle: "Big Label", categoryId: "24" } },
    { id: "vid-topic", snippet: { title: "Ada Renn - Slow Hand", channelId: "UC-ada-topic", channelTitle: "Ada Renn - Topic", categoryId: "10" } },
  ],
};

export const SEARCH_CHANNEL = {
  kind: "youtube#searchListResponse",
  items: [
    { id: { kind: "youtube#channel", channelId: "UC-ada" }, snippet: { title: "Ada Renn", channelTitle: "Ada Renn" } },
  ],
};

// The two errors worth handling by name. Both are what Google actually
// returns, down to the nesting: the `reason` is the only part stable
// enough to branch on.
export const ERR_QUOTA = {
  status: 403,
  body: {
    error: {
      code: 403,
      message: "The request cannot be completed because you have exceeded your quota.",
      errors: [{ domain: "youtube.quota", reason: "quotaExceeded", message: "The request cannot be completed because you have exceeded your quota." }],
    },
  },
};

// Google having a moment. Transient: the same request may well work a
// second later, unlike the two below.
export const ERR_SERVER = {
  status: 503,
  body: { error: { code: 503, message: "Backend Error", errors: [{ domain: "global", reason: "backendError" }] } },
};

export const ERR_KEY = {
  status: 400,
  body: {
    error: {
      code: 400,
      // The shape that matters for redaction: Google echoes the key back.
      message: "API key not valid. Please pass a valid API key. Key: AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0",
      errors: [{ domain: "global", reason: "keyInvalid", message: "Bad Request" }],
    },
  },
};

// The same six results, but for whoever was asked about. A run counts a
// roster, and a fixture that always answers "Ada Renn" would fail
// titleMentions for everybody else — making a healthy multi-artist run
// look like a broken one.
const rename = (doc, artist) =>
  JSON.parse(JSON.stringify(doc).replaceAll("Ada Renn", artist));

export const searchVideosFor = (artist) => rename(SEARCH_VIDEOS, artist);
export const videoDetailsFor = (artist) => rename(VIDEO_DETAILS, artist);

// The artist out of a search.list `q`, which this code quotes.
export const artistOf = (params) => String(params?.q || "").replace(/^"|"$/g, "");

// A fetch stand-in. Routes on the path, records every call, and never
// touches the network. `plan` maps "search" / "videos" / "channel" to
// either a body or one of the error objects above; a function gets the
// call index and the call itself, so a test can fail the third artist
// and not the first two, or answer per artist.
export function fakeFetch(plan = {}) {
  const calls = [];
  const impl = async (url, init) => {
    const u = new URL(url);
    const kind = u.pathname.endsWith("/search") ? (u.searchParams.get("type") === "channel" ? "channel" : "search") : "videos";
    const record = {
      kind,
      params: Object.fromEntries(u.searchParams),
      // Proof the key travels in a header and not in the URL.
      url: u.toString(),
      key: init?.headers?.["x-goog-api-key"] ?? null,
    };
    calls.push(record);

    // videos.list carries ids, not a name, so a per-artist handler gets
    // told who the preceding search was about.
    const lastSearch = [...calls].reverse().find((c) => c.kind === "search");

    let entry = plan[kind];
    if (typeof entry === "function") {
      entry = entry(calls.filter((c) => c.kind === kind).length - 1, record, artistOf(lastSearch?.params));
    }
    if (!entry) entry = { items: [] };

    // A dropped connection: fetch rejects, nothing reaches the server.
    if (entry?.throw) throw new Error(entry.throw === true ? "fetch failed" : entry.throw);

    if (entry.status && entry.status >= 400) {
      return { ok: false, status: entry.status, json: async () => entry.body };
    }
    return { ok: true, status: 200, json: async () => entry };
  };
  impl.calls = calls;
  return impl;
}
