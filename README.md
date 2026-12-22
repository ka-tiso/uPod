# Parked: account sync (desktop)

**Nothing here is live.** This branch is kept so the work is not lost.

The desktop half of the parked account-sync work — the companion to
`wip/account-sync`. It was parked for the same reason: the server it
talked to no longer exists, and uPod has no accounts.

Start from `desktop-mode`, not from here.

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
