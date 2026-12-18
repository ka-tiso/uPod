# uPod Web

The site people land on to get uPod, and the weekly billboard count
behind it. Static pages, no server, no accounts, no API.

```
upod-web/
  public/           everything Vercel serves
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
  trends/           the counting: sources, mentions, store, worker
  scripts/          build-manifest.mjs, trends-job.mjs
  test/             trends.test.mjs, detect.test.mjs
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
Hot 100 says who to look up; yt-dlp counts the videos naming them; an
artist's own uploads never count, because their channel is music by
definition.

`.github/workflows/trends.yml` runs it every Monday, commits
`public/data/*.json` and the updated `data/trends.sqlite` back to main,
and that push is what redeploys the site. Running it by hand:

```bash
UPOD_YTDLP=./yt-dlp node upod-web/scripts/trends-job.mjs --limit 5
```

`--dry-run` counts and reports without writing. If every artist comes
back with no mentions — which in practice means yt-dlp was blocked —
the job writes nothing and exits non-zero, so last week's board stays
up rather than being replaced by an empty one.

The app reads `/data/suggestions.json` from this site for the Agent's
opening chips. Same document, same shape; `vercel.json` sends
`Access-Control-Allow-Origin: *` on `/data/*.json` so the app's WebView
can fetch it.

## Releases

Built artifacts are staged in `releases/` (gitignored — a 57 MB binary
per commit would bloat the repository permanently) and published as
GitHub release assets. `scripts/build-manifest.mjs` scans that folder
and writes `public/releases/manifest.json` pointing at the release URLs,
which is what the Download page reads.

```bash
node upod-web/scripts/build-manifest.mjs
```

## Deployment

Vercel, from `main`, with `vercel.json` at the repository root: no
build, no install, and `upod-web/public` as the output directory.

## Tests

```bash
node --test upod-web/test/trends.test.mjs
node --test upod-web/test/detect.test.mjs
```
