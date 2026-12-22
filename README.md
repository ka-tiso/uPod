# uPod — the Android app

This branch is **the phone app**: React under Capacitor, plus the native
Android code it needs.

Downloads and install instructions are on the website,
[u-pod.vercel.app](https://u-pod.vercel.app).

## What it is

A music player that reads a folder on your own device. It fetches tracks
through its Agent, tidies up tags and artwork, and plays them. No
account, no server, nothing uploaded.

## Building it

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

The APK lands in `android/app/build/outputs/apk/debug/`.

Release builds are signed with uPod's own key, which is **not** in this
repository. Without it the build still works and falls back to the stock
Android debug key — it simply cannot produce an APK that updates an
installed copy.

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
