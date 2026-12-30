# uPod — the Android app

This branch is **the phone app**: React under Capacitor, plus the native
Android code it needs.

Downloads and install instructions are on the website,
**[u-pod.pages.dev](https://u-pod.pages.dev)**. Repository:
<https://github.com/ka-tiso/uPod>.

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

The APK lands in `android/app/build/outputs/apk/debug/`. Use
`assembleRelease` for a release build.

Both build types are signed with uPod's own release key, which is
**not** in this repository — it lives in `~/.config/upod/`, read through
`android/app/build.gradle`. Debuggability and identity are independent
here: a `debug` build stays debuggable for adb but carries the published
identity, so a test build can still update an installed copy.

Without that key file the build still succeeds and silently falls back
to the stock Android debug key, producing an APK that **cannot** update
an installed uPod. A green build is therefore not proof it was signed
properly:

```bash
apksigner verify --print-certs <apk>
```

## Installing it over wireless debugging

On the phone: *Settings → Developer options → Wireless debugging → Pair
device with pairing code*. The pairing screen shows one address and a
code; the main Wireless debugging screen shows a different port for
connecting. Both change every time.

```bash
adb pair <ip>:<pairing-port>        # enter the six-digit code
adb connect <ip>:<connect-port>
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

`-r` reinstalls over the existing copy, which only works if both were
signed with the same key.

## The website it talks to

The address is set at build time, in `.env.production`:

```
VITE_UPOD_WEB_URL=https://u-pod.pages.dev
```

It is not a secret — it is a public static site. `src/config/servers.js`
is the one place that decides the address, and an install can be pointed
elsewhere under *Settings → Server → Advanced* for serving the site from
a laptop.

The app uses it for exactly two things:

- **The logo double-tap.** Double-tapping the brand mark in the sidebar
  opens the site in the system browser. It is a gesture rather than a
  menu row because the site is somewhere you go twice — to get uPod onto
  another device — and a permanent row would be clutter.
- **The Agent's opening chips.** They are read from
  `/data/suggestions.json` on that site: the current week of the
  billboard, the same count the website shows. If the site cannot be
  reached the Agent simply opens without chips.

`https://u-pod.vercel.app` is a mirror of the same site and still works.
It is no longer the default because Airtel Kenya drops traffic to about
half of Vercel's `*.vercel.app` edge addresses, so it times out for a
large share of the people this app is built for. An install that saved
that address as an override is moved to the current one at startup
rather than left behind.

## Which branch is which

| Branch | What is on it |
|---|---|
| `main` | The website, and the weekly billboard count that fills it |
| `smartphone-mode` | The Android app — this branch |
| `desktop-mode` | The same app on the desktop, under Electron |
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
