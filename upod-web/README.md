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
node upod-web/test/trends.test.mjs    # 59 checks — ISO weeks, streaks, classification, ranking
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

### Storage limit

None by default — this holds a handful of people's music, and the disk
(or the R2 bucket) is the real limit. `--quota-gb 5` (or
`UPOD_QUOTA_GB=5`) sets one for accounts created from then on; the API
reports `quotaBytes: null` when there's no limit.

The uploads are *compressed* copies on purpose (MP3, see "How the app
syncs"). This is a way to pick up where you left off, not a backup of
master files.

---

## How the app syncs

The app's side lives in `src/sync/`. Sign in once under **Settings ›
Account** and it runs on its own, Wi-Fi only: when the app opens, when it
comes back to the front, when Wi-Fi connects, two minutes after the
library or a playlist changes, and every half hour while it's open.
Each pass moves only what changed since the last one (a ledger on the
phone remembers what it sent), so a pass cut short just carries on next
time.

| What | Stored as | Why |
|---|---|---|
| Songs | `audio/<path without extension>` — an MP3. MP3 files go up untouched; FLAC, M4A, OGG and Opus are re-encoded to 192 kbps MP3 with an ID3v2 tag (title, artist, album, cover). | MP3 plays on every device and player. |
| Lyrics | `lyrics/<same key>` — the `.lrc` or plain text, gzipped. | Restored beside the song as `.lrc`, where Karaoke looks. |
| Playlists | The state document, gzipped inside its JSON. Songs are named by their path without extension, not by the device's track id. | A restored copy has a new id; its path is the same. |

Signing in on a new phone restores the account: songs land in the music
folder under their original names (as `.mp3`), lyrics beside them, and
the playlists map onto the new copies. Two phones editing the same
playlist are merged against the last version both saw, so each side's
additions and removals survive. A song deleted on one phone is deleted
from the account and never put back; other phones keep their copy. If
many songs disappear at once (an unmounted card, a revoked permission),
nothing is deleted and the app says why.

`node upod-web/test/sync.test.mjs` runs the real engine against a real
server with pretend phones.

## The trends worker

Answers one question weekly: **whose name keeps turning up in YouTube
videos that aren't music?**

That exclusion is the whole idea. Every working artist has music videos;
the count of those says how much they have *released*. The interviews,
reactions, breakdowns, news segments and podcast clips say how much they
are being *talked about* — and someone with forty of those this week is
in the conversation whether or not they put anything out.

**It starts itself when the first account is created.** That is the
intended path: sign up, and by the time you next open the Agent it has
something to suggest. Signing up is a clearer signal that someone wants
the thing the account is for than a command-line switch set weeks ago —
and `--no-auto-trends` (or `UPOD_AUTO_TRENDS=0`) turns that off for
anyone driving the worker from cron.

**It also runs weekly on its own.** The server checks every hour whether
this ISO week has figures yet and runs if not, so a restart or a week of
downtime catches up by itself. `--no-trends` (or `UPOD_TRENDS=0`) turns
the schedule off. The test suite passes both flags, so running the tests
never spawns yt-dlp.

It needs `yt-dlp` on the server: `UPOD_YTDLP`, then
`upod-desktop/bin/yt-dlp`, then the `PATH`. Without it every count is
zero and the run log says why.

Runs are idempotent per ISO week: a hundred sign-ups in an afternoon
produce one run.

```
node upod-web/server/trends/worker.mjs --once              # one run
node upod-web/server/trends/worker.mjs --once --no-billboard  # seed list only
node upod-web/server/trends/worker.mjs --show              # what it found
node upod-web/server/trends/worker.mjs --suggestions       # what the Agent will say
node upod-web/server/server.mjs --no-trends                # serve without the weekly run
```

Roughly 14 seconds per artist at the default concurrency of 2. A run
counts up to 120 artists (the Hot 100's credits plus the seed list), so
about half an hour to an hour. It is a weekly background job; the
app never waits on it.

### How a count is made

Two yt-dlp calls per artist, no more:

1. A flat search over YouTube's own "this week" filter — the date
   filtering happens server-side, so nothing older is fetched and
   discarded.
2. **One** multi-URL extraction over the top ~10 results. This is what
   yields `categories`, the only trustworthy music/not-music signal
   (titles lie, categories don't). One process for all ten shares the
   interpreter start-up, which is most of the cost.

The search is for the name in quotes, and only results with the name
**in the title** (whole words, accents folded) are counted. A mention
buried in a description or a tag list isn't one — and without this,
every artist with a short common name looks enormous.

While it searches, it also watches for the artist's **own channel**
(never their `- Topic` channel) and stores its address. That is where
the leaderboard links each name. Until a run has seen it, the link is a
YouTube search for the name, filtered to channels. The artist's own channel and their `- Topic` channel are
always music by definition. `sampled` is stored next to every count, so
the ratio of verified to title-guessed is always visible rather than
implied.

### Ranking

By conversation, not by chart. A chart position is only ever an *input*:
it decides who is worth asking about, then YouTube decides who is
actually being discussed. Someone at number forty who is in everybody's
podcast outranks a number three nobody has mentioned since release —
the question is "whose song might you want right now", not "what sold".

A streak counts for a lot (`sqrt`, so four weeks beats one spike without
a six-month fixture burying everyone forever), and a gap ends it: loud
in October and silent since is not trending, however big October was.

### Sources

| Source | Default | Notes |
|---|---|---|
| `seed` | **on** | `server/trends/seed-artists.json`, just names. Always works, no external dependency. |
| `library` | **on** | Artists in synced libraries, behind a k-anonymity threshold. |
| `billboard` | **on** | The Hot 100, read weekly. `--no-billboard` turns it off. |

**On the library source.** The trends list is public, so feeding one
account's library straight in would slowly publish what that person
listens to. An artist must appear in at least **3 distinct accounts** to
count. The exception is a server with a single account, where there is
no one to hide among and nothing to leak — a personal install is the
common case here and shouldn't be crippled to protect a crowd that
doesn't exist.

**On Billboard.** They publish no API, so this reads the public Hot 100
page once a week to learn who is worth looking up. Each song's credit is
split into its artists ("A Featuring B & C" → A, B, C). Their terms are
their own, so an operator who'd rather not can switch it off with
`--no-billboard`. What it keeps is deliberately minimal: an
artist name and an integer position, which are facts. Nothing else —
no titles, labels, movement, weeks-on or editorial — is stored or
served, and the chart is never reproduced or displayed as a chart. The
parse is shallow and will break when Billboard reskins; when it does it
returns no names and the worker carries on with its other sources,
which is the correct failure rather than a confident wrong list.

### Endpoints

```
GET  /api/trends?limit=20          → ranked artists, counts, streaks, deltas
GET  /api/trends/suggestions?limit=6  → what the Agent screen renders
POST /api/trends/run               → kick a run (signed in; it's expensive)
```

The two `GET`s are **unauthenticated on purpose**: the Agent screen asks
for them before anyone has signed in, and most people installing uPod
never make an account at all. Everything served is derived from public
YouTube metadata, and the one source touching private data is gated as
above.

`/trends.html` shows all of it with the counts, the streaks and — the
part that keeps it honest — how many of each artist's videos were
checked properly against how many were judged on their title alone.

The scheduler checks hourly whether a row exists for the current ISO
week rather than firing a weekly timer — a weekly timer assumes the
process lives a week, and this one gets restarted by deploys and
reboots. Asking "is this week done?" survives any amount of downtime and
catches up on its own.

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
