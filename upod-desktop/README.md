# upod-desktop

The desktop host for uPod. The player itself is the phone app's source,
unchanged — this folder is the Electron shell around it, plus the shims
that stand in for the native plugins.

Website: <https://u-pod.pages.dev>. Repository:
<https://github.com/ka-tiso/uPod>.

## What is shared with the phone app

Everything that matters. `vite.config.js` points at the repository
root's `../src` and aliases every `@capacitor/*` import to a shim of the
same shape, so the React code never learns it moved:

```
src/shims/
  capacitor-core.js    Capacitor, registerPlugin, platform reporting
  filesystem.js        reads and writes through the main process
  preferences.js       key/value storage on disk
  media-session.js     OS media keys and the now-playing panel
  haptics.js           a no-op; a laptop has nothing to buzz
  splash-screen.js     hide/show, so startup matches the phone
  app.js, emitter.js   lifecycle and event plumbing
```

It also reads the root `.env.production`, so both builds take the
website address from one file.

Desktop-only code is small and deliberate:

```
electron/main.cjs      window, menus, IPC, yt-dlp, the file system
src/entry.jsx          mounts the phone app with the shims in place
src/desktop-keys.js    the keyboard layer
src/desktop.css        the handful of places a mouse needs different
```

`src/` here must stay identical between `smartphone-mode` and
`desktop-mode`. `scripts/sync-from-phone.sh` copies it across.

## Running it from source

```bash
npm install          # in the repository root, for the phone app's deps
cd upod-desktop
npm install
npm run setup        # fetches yt-dlp into bin/
npm start            # builds, then launches Electron
```

`npm run dev` runs Vite with Electron against a dev server instead.

Two things that bite:

- **The root `node_modules` must exist beside this folder.** Without it
  `vite build` still "succeeds" with a hollow bundle of ~116 modules and
  no React. A real build is ~1900 modules, so check the module count
  rather than the exit code.
- **`bin/yt-dlp` must be in this folder**, because `electron/main.cjs`
  resolves it as `__dirname/../bin/yt-dlp`. `npm run setup` puts it
  there; without it the Agent cannot search or download.

On Linux, `scripts/install-desktop-integration.sh` adds an
application-menu entry, icon and hotkey. Run it from this folder — it
derives every path from its own location and is idempotent.

There is no packaged installer. The desktop app runs from source, and
the website offers no desktop download.

## The smoke test

```bash
UPOD_SMOKE=1 ./node_modules/.bin/electron . --no-sandbox
```

This loads `smoke.html` and `test/smoke.js` instead of the app, driving
the real library through the phone app's own modules and printing
PASS/FAIL lines before exiting. It is the quickest proof that the shims
still answer the way the native plugins did.

`--no-sandbox` is needed because Electron's `chrome-sandbox` helper is
not root-owned after an npm install; without the flag it aborts with
SIGTRAP. The installed `.desktop` entry carries the same flag.

## The website

Set at build time in the repository root's `.env.production`:

```
VITE_UPOD_WEB_URL=https://u-pod.pages.dev
```

Double-tapping the brand mark in the sidebar hands that address to
`shell.openExternal`, which opens it in the real browser — `window.open`
under Electron would make another Electron window, which is not what
"open the website" means. The Agent's opening chips come from
`/data/suggestions.json` on the same site.

<https://u-pod.vercel.app> is a working mirror, no longer the default
because Airtel Kenya drops traffic to about half of Vercel's
`*.vercel.app` edge addresses.

## Contribute

Issues and pull requests: <https://github.com/ka-tiso/uPod>.

Target the branch that owns the code: `main` for the website and the
billboard count, `smartphone-mode` for the Android app, `desktop-mode`
for the desktop app. An app change needs to go to **both** app branches
with `src/` kept identical. Keys and tokens never go in the repository.
