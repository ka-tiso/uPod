# uPod — the desktop app

This branch is **the desktop app**: the same player as the phone, running
under Electron instead of Android.

The website is **[u-pod.pages.dev](https://u-pod.pages.dev)**.
Repository: <https://github.com/ka-tiso/uPod>.

## How it works

Nothing is forked. `upod-desktop/` reuses the phone app's source as-is
and answers every `@capacitor/*` import with a desktop shim of the same
shape, so the React code never learns it moved. A change made for the
phone arrives here on the next build.

See [`upod-desktop/README.md`](upod-desktop/README.md) for the detail:
the shims, the smoke test, the keyboard layer and what to watch out for.

## Running it

```bash
npm install
cd upod-desktop
npm install
npm run setup   # fetches yt-dlp into upod-desktop/bin
npm start
```

There is no packaged installer — it runs from source, and there is no
desktop download on the website.
`upod-desktop/scripts/install-desktop-integration.sh` adds an
application-menu entry and icon on Linux.

## The website it talks to

The address is set at build time in `.env.production`, the repository
root's copy, which `upod-desktop/vite.config.js` reads:

```
VITE_UPOD_WEB_URL=https://u-pod.pages.dev
```

Double-tapping the brand mark in the sidebar opens it in the system
browser, and the Agent's opening chips are read from
`/data/suggestions.json` on it. An install can be pointed elsewhere
under *Settings → Server → Advanced*.

`https://u-pod.vercel.app` is a mirror of the same site and still works.
It is no longer the default because Airtel Kenya drops traffic to about
half of Vercel's `*.vercel.app` edge addresses. An install that saved
that address as an override is moved to the current one at startup.

## Which branch is which

| Branch | What is on it |
|---|---|
| `main` | The website, and the weekly billboard count that fills it |
| `smartphone-mode` | The Android app |
| `desktop-mode` | The same app on the desktop — this branch |
| `wip/account-sync` | Parked: account sync for the phone |
| `wip/account-sync-desktop` | Parked: the same for the desktop |
| `wip/metadata-cleaner` | Parked: bulk tag tidying |
| `claude/*` | Old working branches, kept for history |

The app source is deliberately identical on `smartphone-mode` and
`desktop-mode`: a change made for the phone reaches the desktop on the
next build. If you change one, change the other — `git diff
smartphone-mode desktop-mode -- src` should always be empty.

**Account sync is parked, not shipped.** It would let a library follow
one person between devices, and it needs something uPod deliberately
does not have: a server to hold accounts. Nothing on those branches is
running anywhere.

## Contribute

Issues and pull requests: <https://github.com/ka-tiso/uPod>.

Target the branch that owns the code: `main` for the website and the
billboard count, `smartphone-mode` for the Android app, `desktop-mode`
for the desktop app. An app change needs to go to **both** app branches
with `src/` kept identical. Keys and tokens never go in the repository.
