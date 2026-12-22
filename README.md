# uPod — the website

This branch is **the website** at [u-pod.vercel.app](https://u-pod.vercel.app),
and the weekly count that fills its billboard.

It is not the music player. The app lives on `smartphone-mode` and
`desktop-mode`.

## What is here

- `upod-web/public/` — the whole site. Plain HTML, CSS and ES modules,
  no framework and no build step. Vercel serves this folder directly.
- `upod-web/trends/` — the billboard count: who the internet keeps
  talking about, measured from YouTube titles.
- `.github/workflows/trends.yml` — runs that count every Monday and
  commits the result back here, which is what redeploys the site.

## Running it

```bash
npx serve upod-web/public
```

That is all. There is no server, no database and no API — the site reads
JSON files that the weekly job committed.

## Which branch is which

| Branch | What is on it |
|---|---|
| `main` | The website, and the weekly billboard count that fills it |
| `smartphone-mode` | The Android app |
| `desktop-mode` | The same app on the desktop, under Electron |
| `wip/*` | Parked, unfinished work. Nothing here is live |
| `claude/*` | Old working branches, kept for history |

The app source is deliberately identical on `smartphone-mode` and
`desktop-mode`: a change made for the phone reaches the desktop on the
next build. If you change one, change the other.
