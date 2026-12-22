# Abandoned: the Cloudflare server

**Do not build on this.** It describes an approach that was dropped.

This branch ran uPod's accounts and trends API as a Cloudflare Worker
with a D1 database. The whole idea was abandoned: uPod has no accounts
and no API, the website is static, and the billboard is counted by a
GitHub Action that commits a JSON file.

Nothing was ever deployed, and no Cloudflare resources exist. Kept only
so the decision can be traced.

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
