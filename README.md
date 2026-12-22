# Prototype: the game menu and loading screens

**This is a prototype, not the app.** It is kept because the real site
was built from it and the artwork still lives here.

`mockups/loading-screen/` holds the clickable prototype of the nested
game menu, and the twelve loading-screen scenes it cycles through. The
menu shipped on `main`; the scenes were copied there too.

Useful if you want the scene sources or to see what was approved before
it was built.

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
