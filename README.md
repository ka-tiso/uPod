# Old working branch: trends and sync

**History only.** Superseded, and nothing here is live.

This is where the billboard count and the account-sync work were first
written. The count survived and now lives on `main`, rewritten to run
without a server. The sync did not — it is parked on `wip/account-sync`.

Kept so the working history is readable.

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
