# uPod — the desktop app

This branch is **the desktop app**: the same player as the phone, running
under Electron instead of Android.

## How it works

Nothing is forked. `upod-desktop/` reuses the phone app's source as-is
and answers every `@capacitor/*` import with a desktop shim of the same
shape, so the React code never learns it moved. A change made for the
phone arrives here on the next build.

## Running it

```bash
npm install
cd upod-desktop
npm install
npm run setup   # fetches yt-dlp into upod-desktop/bin
npm start
```

There is no packaged installer yet — it runs from source.
`upod-desktop/scripts/install-desktop-integration.sh` adds an
application-menu entry and icon on Linux.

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
