# uPod Web

The site people land on to get uPod, and the weekly billboard count
behind it. Static pages, no server, no accounts, no API.

Live at **<https://u-pod.pages.dev>** (main) and
<https://u-pod.vercel.app> (mirror). Repository:
<https://github.com/ka-tiso/uPod>.

```
upod-web/
  public/           everything both hosts serve
    index.html      the game menu — the whole site is one screen
    styles.css      the menu's design, from the approved prototype
    js/menu.js      entries, selection, keyboard, the two states
    js/views.js     what each entry shows
    js/slideshow.js the scenes, and the colour and side they set
    js/detect.js    what this device can run, and why not
    js/copy.js      the words that explain a verdict
    art/            the 12 scenes and art.json
    data/           trends.json and suggestions.json, written weekly
    releases/       manifest.json — the builds and where they live
    _headers        CORS and caching, for Cloudflare Pages
    _redirects      the retired addresses, for Cloudflare Pages
  trends/           the counting: sources, mentions, store, worker,
                    youtube-api
  scripts/          build-manifest.mjs, trends-job.mjs
  test/             trends.test.mjs, detect.test.mjs, fixtures/
  data/             trends.sqlite — the billboard's committed history
  releases/         where built artifacts are staged (gitignored)
```

## Running it

```bash
npx serve upod-web/public
```

That is the whole development loop. There is nothing to build and
nothing to start.

## The billboard

A weekly count of which artists people keep talking about in videos
that are **not** music — talk, reaction, radio, podcast. The Billboard
Hot 100 says who to look up and never decides the order; an artist's own
uploads never count, because their channel is music by definition.

`.github/workflows/trends.yml` runs it every Monday, commits
`public/data/*.json` and the updated `data/trends.sqlite` back to main,
and that push is what redeploys both addresses.

### Two ways of counting

With a `YOUTUBE_API_KEY` secret the job uses the **YouTube Data API v3**
(`trends/youtube-api.mjs`): `search.list` for the week's videos, then
`videos.list` for each one's real category. Every video gets a genuine
answer, so `sampled` means the number actually checked.

Without a key it falls back to **yt-dlp** (`trends/mentions.mjs`), which
reads the public pages. That path is a real fallback, not a lesser copy
— it shares the same classification rules — but its detailed lookup is
usually blocked on GitHub's runners, and then videos are judged on their
titles alone.

Both paths record which was used. `trends.json` carries `method`
(`youtube-api`, `yt-dlp`, `mixed`), `verified` and `attempted`, and a
week whose lookups mostly failed is marked `unverified` and says so on
the board. See the root README for the quota numbers and how to create a
key.

### Running it by hand

```bash
source ~/.config/upod/youtube.env     # the key, never in the repository
node upod-web/scripts/trends-job.mjs --limit 5 --dry-run
```

Or without a key:

```bash
UPOD_YTDLP=./yt-dlp node upod-web/scripts/trends-job.mjs --limit 5
```

`--dry-run` counts and reports without writing. If every artist comes
back with no mentions — which in practice means the lookup was blocked —
the job writes nothing and exits non-zero, so last week's board stays
up rather than being replaced by an empty one.

The app reads `/data/suggestions.json` from this site for the Agent's
opening chips. Same document, same shape; the CORS header on
`/data/*.json` is what lets the app's WebView fetch it cross-origin.

## Releases

Built artifacts are staged in `releases/` (gitignored — a 57 MB binary
per commit would bloat the repository permanently) and published as
GitHub release assets. `scripts/build-manifest.mjs` scans that folder
and writes `public/releases/manifest.json` pointing at the release URLs,
which is what the Download page reads.

```bash
node upod-web/scripts/build-manifest.mjs
```

The Android APK is signed with uPod's own release key. The desktop app
runs from source — there is no packaged desktop download — and there is
no iOS build.

## Deployment

Both hosts deploy on a push to `main`, from this same folder.

- **Cloudflare Pages** (main) — `.github/workflows/pages.yml` uploads
  `public/` with wrangler, using a `CLOUDFLARE_API_TOKEN` secret scoped
  to *Cloudflare Pages: Edit*.
- **Vercel** (mirror) — its own Git integration, configured by
  `vercel.json` at the repository root.

Headers and redirects exist **twice** on purpose: `public/_headers` and
`public/_redirects` for Cloudflare, `vercel.json` for Vercel. Neither
host reads the other's format, so changing one means changing the other.

## Tests

```bash
node upod-web/test/trends.test.mjs
node --test upod-web/test/detect.test.mjs
```

The trends suite runs entirely offline: the YouTube API responses come
from `test/fixtures/youtube-api.mjs` and no yt-dlp binary is needed.

## Contribute

Issues and pull requests: <https://github.com/ka-tiso/uPod>.

Target the branch that owns the code: `main` for the website and the
billboard count, `smartphone-mode` for the Android app, `desktop-mode`
for the desktop app. An app change needs to go to **both** app branches
with `src/` kept identical. Keys and tokens never go in the repository.
