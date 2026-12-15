# uPod Web

The site people land on to get uPod, and the account server that lets a
library follow them between devices.

```
node upod-web/server/server.mjs
# → http://127.0.0.1:8787
```

No `npm install`. There are no dependencies — `node:sqlite` and
`node:crypto` do the work, which means this starts on any machine with
**Node 22 or newer** and nothing else. That is deliberate for a project
whose whole distribution model is "a file you can host anywhere".

---

## What's here

```
public/           the site itself — no build step, plain HTML/CSS/ES modules
  index.html        download page; detects the device and picks the build
  install.html      per-platform install instructions, including the refusals
  account.html      sign in, register, dashboard
  js/detect.js      device detection and the supported/unsupported verdict
  js/landing.js     wires the verdict to the release manifest
  js/api.js         client for the account API (also the reference for the app)
server/           the account + sync API
  server.mjs        static files and every endpoint
  db.mjs            schema and queries
  auth.mjs          scrypt passwords, session tokens
releases/         build artifacts (gitignored) + manifest.json
scripts/          build-manifest.mjs
test/             detect.test.mjs, api.test.mjs
```

### Tests

```
node upod-web/test/detect.test.mjs    # 47 checks — real user-agent strings
node upod-web/test/api.test.mjs       # 66 checks — starts the server, drives it over HTTP
```

The API tests cover the things that matter if this ever holds somebody's
library: path traversal, cross-account isolation, upload checksums, the
quota, and the two-devices-editing-one-playlist conflict.

---

## Publishing a build

The site never hard-codes a filename. It reads `releases/manifest.json`,
and *then* HEAD-checks the file before drawing a download button — so a
manifest that has gone stale degrades to the from-source instructions
instead of handing out a dead link.

```
cd android && ./gradlew assembleRelease
cp app/build/outputs/apk/release/*.apk ../upod-web/releases/
node upod-web/scripts/build-manifest.mjs
```

The binaries are gitignored on purpose — a 57 MB APK per commit would
bloat the repository permanently, and they are reproducible.

**Current state:** the Android APK builds and is published. The three
desktop platforms have *no packaged installers*, because `upod-desktop`
has no packager in its dependencies — only `electron`. Running from
source works today and the site says so plainly. Adding
`electron-builder` and dropping its output into `releases/` is all that
is needed; the download buttons light up on their own.

---

## Device detection

`public/js/detect.js` answers one question: can uPod actually run here?
Every refusal carries a reason taken from the build configuration rather
than a shrug:

| Device | Verdict | Why |
|---|---|---|
| Android 7+, 64-bit | yes | |
| Android 6 and below | **no** | `minSdkVersion 24` in `android/variables.gradle` |
| Android, 32-bit or x86 | **no** | `abiFilters "arm64-v8a"` — yt-dlp's bundled CPython, ffmpeg and quickjs are native |
| Android, bitness unknown | caveat | offered anyway; Android declines safely if wrong |
| Windows / macOS / Linux | yes | |
| ChromeOS | caveat | needs Play Store bypass or Linux enabled |
| iPhone / iPad | **no** | four separate walls — see `install.html#ios` |
| Console / TV | **no** | nothing to install |

Add `?as=ios` (or `android32`, `androidold`, `ps5`, `chromeos`, …) to the
download page to see any verdict without owning the device. That is the
only way the refusal copy ever gets looked at.

### The iPad problem

iPadOS 13+ reports itself as a Mac. The only reliable tell is that a Mac
has no touch screen, so `maxTouchPoints` is checked before macOS is
concluded.

---

## The account API

Sessions work two ways on purpose. In a browser the `upod_session`
cookie (httpOnly, SameSite=Lax) does the work. The app sends
`Authorization: Bearer <token>` instead, because a Capacitor WebView is
served from `capacitor://localhost` and cookie behaviour across that
boundary is not something to rely on.

```
POST   /api/register              {email, password}  → {user, token}
POST   /api/login                 {email, password}  → {user, token}
POST   /api/logout
GET    /api/me                                       → {user, byKind, state}
DELETE /api/account                                  (account + every blob)

GET    /api/sync/manifest                            → {items, usedBytes, quotaBytes}
GET    /api/sync/state                               → {doc, revision}
PUT    /api/sync/state            {doc, baseRevision}
GET    /api/sync/item/:kind/:key                     → bytes
PUT    /api/sync/item/:kind/:key                     → bytes in the body
DELETE /api/sync/item/:kind/:key
```

`:kind` is `audio`, `lyrics` or `cover`. `:key` is the client's stable id
for the thing, so uploading the same track twice replaces rather than
duplicates.

### Decisions worth knowing

**Blobs on disk, metadata in SQLite.** A compressed album is megabytes;
SQLite would hold it, but every read would pass through the process
instead of being handed to the OS to stream.

**Keys are hashed into paths.** A key is client-supplied, and
client-supplied strings have no business being path segments —
`../../etc` would otherwise be a valid key. Hashing makes traversal
impossible by construction rather than by validation.

**Uploads are written to a temp file and renamed.** An upload cut off
halfway cannot leave a truncated blob that the manifest swears is
complete. If the client sends `X-Upod-Sha256`, the server holds it to it.

**The state document uses optimistic concurrency.** Two devices that both
went offline and both came back with changes is the normal case for this
app. A write built on a stale revision is refused with `409` and the
server's own copy, so the client can merge — rather than the second
writer silently erasing a playlist.

**Login says the same thing either way.** An unknown address and a wrong
password both return `bad_credentials`, and the scrypt hash is computed
even for an unknown address, so the two take the same time as well as
saying the same words. Otherwise this endpoint becomes a way to find out
which addresses have accounts.

**Passwords are scrypt**, N=2^16, r=8, p=1, with the parameters stored
alongside the hash so they can be raised later without locking anyone
out. `maxmem` has to be set explicitly — Node's 32 MB default is below
what N=65536 needs and the call fails outright rather than quietly
weakening itself.

### Quota

2 GB per account. A 128 kbps copy of a four-minute track is about 4 MB,
so that is a few hundred albums.

The uploads are *compressed* copies on purpose. This is a way to pick up
where you left off, not a backup of master files — conflating the two
would quietly turn 2 GB into a tenth of a real library. The account page
says so where someone will actually read it.

---

## Deploying

The `public/` and `releases/` directories are static, so any host will
serve them. Accounts need `server.mjs` running somewhere with a disk.

Behind a reverse proxy, forward `X-Forwarded-Proto` — the session cookie
only sets `Secure` when it can tell it is actually behind TLS, so that
a local test server still works.

```
node server/server.mjs --port 8787 --host 0.0.0.0 --data /var/lib/upod
```

`UPOD_PORT`, `UPOD_HOST`, `UPOD_DATA`, `UPOD_PUBLIC` and `UPOD_RELEASES`
work as environment variables too.

### Not done

- No TLS of its own. Put it behind a proxy.
- No password reset. There is no mail server, and a reset flow without
  one is a lie. Deleting the account and starting again is the honest
  route today.
- No email verification, for the same reason.
- The app side of sync — uPod itself does not yet call these endpoints.
  The API, its client (`js/api.js`) and the dashboard are built and
  tested; `Settings › Account` in the app is the remaining piece.
