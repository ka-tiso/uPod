# Parked: account sync (phone)

**Nothing here is live.** This branch is kept so the work is not lost.

It added accounts and sync — playlists and lyrics moving between devices
over the network. It was parked when the server behind it was removed:
uPod has no accounts and no API any more, and the website is static.

Reviving it would mean building a server first. Start from
`smartphone-mode`, not from here.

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
