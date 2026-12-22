# Parked: the metadata cleaner

**Nothing here is live, and it is unfinished.** This branch is kept so
the work is not lost.

The idea was a tool that tidies messy tags across a whole library at
once — names, artwork and track numbers — rather than one track at a
time. It was parked before it was finished.

Note that it touches the same tag-reading files as the mojibake repair
that later shipped on the app branches, so expect conflicts if it is
ever picked back up.

Start from `smartphone-mode`, not from here.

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
