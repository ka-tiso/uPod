# uPod — the website

This branch is **the website** at **[u-pod.pages.dev](https://u-pod.pages.dev)**,
and the weekly count that fills its billboard.

It is not the music player. The app lives on `smartphone-mode` and
`desktop-mode`.

Repository: <https://github.com/ka-tiso/uPod>. The old `Thiani-dk/uPod`
address redirects here; everything should say `ka-tiso`.

## Two addresses

| Address | Role |
|---|---|
| <https://u-pod.pages.dev> | Main. Cloudflare Pages. |
| <https://u-pod.vercel.app> | Mirror. Vercel. Same content, same commit. |

Both deploy from a push to `main`, and neither is a staging copy.

The mirror is not the default because Airtel Kenya drops traffic to
about half of Vercel's `*.vercel.app` edge addresses at the TLS
handshake, so that address times out for a large share of Kenyan
visitors — which is most of the people the download page is for.

## What is here

- `upod-web/public/` — the whole site. Plain HTML, CSS and ES modules,
  no framework and no build step. Both hosts serve this folder directly.
- `upod-web/trends/` — the billboard count: who the internet keeps
  talking about, measured from YouTube.
- `.github/workflows/trends.yml` — runs that count every Monday and
  commits the result back here.
- `.github/workflows/pages.yml` — uploads the site to Cloudflare Pages.

The site is one screen with a game-style menu: a scene slideshow, Get
uPod, the Billboard, How to Install, Contribute and About. There are no
accounts, no server and no `/api` — every number on it comes from a JSON
file the weekly job committed.

## Running it locally

```bash
npx serve upod-web/public
```

That is all. There is nothing to build and nothing to start.

## The billboard

A weekly count of the artists people keep talking about in videos that
are **not** music — interviews, reactions, radio, podcasts. The
Billboard Hot 100 only decides who to go looking for; it never decides
the order. An artist's own uploads never count, because a channel's own
videos are advertising rather than conversation.

`.github/workflows/trends.yml` runs it every Monday, and commits
`upod-web/public/data/trends.json` and `suggestions.json` plus the
updated `upod-web/data/trends.sqlite` back to `main`. That push is what
redeploys both addresses.

### How it counts

With a `YOUTUBE_API_KEY` secret it uses the **YouTube Data API v3**, which
returns every video's real category. Without one it falls back to
**yt-dlp**, which reads the public pages and is less reliable — on
GitHub's runners its detailed lookup is usually blocked.

The board is honest about which was used. `trends.json` carries
`method` (`youtube-api`, `yt-dlp` or `mixed`) and how many artists were
verified, the "How it's counted" page shows it, and a week whose lookups
mostly failed still publishes but is marked **unverified** on the board.

### Quota

The free allowance is enough and **no billing account is required**.
Since 1 June 2026 `search.list` has its own bucket, so a lot of older
writing about this API is wrong:

| Call | Cost |
|---|---|
| `search.list` | own bucket, **100 calls a day**, 1 unit each |
| `videos.list` | 1 unit, from the shared **10,000 units a day** |
| `channels.list` | 1 unit, same pool |

A 40-artist run spends about 40 search calls and 80 units. The job keeps
a running total, stops starting new artists before the line, and falls
back to yt-dlp for the rest. Roughly two full runs a day fit in one
key's allowance, shared with any local test run.

Sources: [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost),
[getting started](https://developers.google.com/youtube/v3/getting-started).

### Getting a key

The key never goes in the repository. It lives in
`~/.config/upod/youtube.env`, `chmod 600`, and in GitHub as a secret.

```bash
gcloud projects create upod --name="uPod"
gcloud config set project upod
gcloud services enable youtube.googleapis.com
gcloud services api-keys create --display-name="upod-trends" \
  --api-target=service=youtube.googleapis.com
```

The last flag is the restriction: the key works for the YouTube Data API
and nothing else. Now write it to disk without it ever appearing on
screen:

```bash
mkdir -p ~/.config/upod
KEY=$(gcloud services api-keys list --filter="displayName=upod-trends" \
        --format="value(name)" --limit=1)
gcloud services api-keys get-key-string "$KEY" --format="value(keyString)" \
  | sed 's/^/export YOUTUBE_API_KEY=/' > ~/.config/upod/youtube.env
chmod 600 ~/.config/upod/youtube.env
```

Then give it to GitHub, still without displaying it:

```bash
gh secret set YOUTUBE_API_KEY \
  < <(source ~/.config/upod/youtube.env && printf %s "$YOUTUBE_API_KEY")
```

### Running the count by hand

```bash
source ~/.config/upod/youtube.env
node upod-web/scripts/trends-job.mjs --limit 5 --dry-run
```

`--dry-run` counts and reports without writing. Without a key, point it
at a yt-dlp binary instead:

```bash
UPOD_YTDLP=./yt-dlp node upod-web/scripts/trends-job.mjs --limit 5
```

If every artist comes back with no mentions, the job writes nothing and
exits non-zero, so last week's board stays up rather than being replaced
by an empty one.

## Downloads

The Download page reads `upod-web/public/releases/manifest.json`, which
points at GitHub release assets.

- **Android** — an APK attached to a GitHub release, signed with uPod's
  own release key (not the shared Android debug key). An APK signed with
  any other key cannot update an installed uPod.
- **Desktop** — runs from source; see `desktop-mode`. There is no
  packaged desktop download.
- **iOS** — there is no iOS build. The website itself opens fine on an
  iPhone.

`scripts/build-manifest.mjs` regenerates the manifest from the staged
`upod-web/releases/` folder, which is gitignored.

## Deploying

Both hosts deploy on a push to `main`.

- **Cloudflare Pages** — `.github/workflows/pages.yml` uploads
  `upod-web/public` with wrangler. Needs a `CLOUDFLARE_API_TOKEN` secret
  with *Cloudflare Pages: Edit*; the account id is in the workflow and
  is not a secret.
- **Vercel** — its own Git integration, configured by `vercel.json` at
  the repository root: no build, no install, `upod-web/public` as the
  output directory.

Headers and redirects are configured **twice**, because neither host
reads the other's format: `upod-web/public/_headers` and `_redirects`
for Cloudflare, `vercel.json` for Vercel. Change one, change the other.

## Tests

```bash
node upod-web/test/trends.test.mjs
node --test upod-web/test/detect.test.mjs
```

The trends suite runs entirely offline against fixtures — no network and
no yt-dlp.

## Which branch is which

| Branch | What is on it |
|---|---|
| `main` | The website, and the weekly billboard count that fills it |
| `smartphone-mode` | The Android app |
| `desktop-mode` | The same app on the desktop, under Electron |
| `wip/account-sync` | Parked: account sync for the phone |
| `wip/account-sync-desktop` | Parked: the same for the desktop |
| `wip/metadata-cleaner` | Parked: bulk tag tidying |
| `claude/*` | Old working branches, kept for history |

The app source is deliberately identical on `smartphone-mode` and
`desktop-mode`: a change made for the phone reaches the desktop on the
next build. If you change one, change the other — `git diff
smartphone-mode desktop-mode -- src` should always be empty.

**Account sync is parked, not shipped.** It would let one person's
library follow them between devices. It is not finished and is not
running anywhere, because it needs something this project deliberately
does not have: a server to hold accounts. uPod today has no accounts and
talks to no backend.

## Contribute

Issues and pull requests: <https://github.com/ka-tiso/uPod>.

Target the branch that owns the code: `main` for the website and the
billboard count, `smartphone-mode` for the Android app, `desktop-mode`
for the desktop app. An app change needs to go to **both** app branches
with `src/` kept identical. Keys and tokens never go in the repository.
