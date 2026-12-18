# uPod API on Cloudflare (free)

The account, sync and trends API from `upod-web/server`, rebuilt as a
Cloudflare Worker so it can run on Cloudflare's free plan. The app and
the website talk to it exactly as they talk to the Node server: same
endpoints, same bodies, same error codes.

| Piece | Where | Free plan (check Cloudflare's current limits) |
|---|---|---|
| The API | Workers | 100,000 requests a day |
| Accounts, item list, playlists, latest trends | D1 (SQLite) | 5 GB |
| The songs, lyrics, covers, trends history | R2 | 10 GB stored, no download fees |
| Weekly trends count | GitHub Actions (`.github/workflows/trends.yml`) | free on a public repo |

There's no storage limit per account (`QUOTA_GB = "0"`); the 10 GB R2
allowance is the real one. Songs are stored as MP3, so that's roughly
150–200 hours of music.

## Deploying (once)

You need a free Cloudflare account and an API token for it. The
token needs: Workers Scripts (edit), D1 (edit), Workers R2 Storage
(edit) and Account Settings (read). From this folder:

```bash
npm install
export NODE_OPTIONS=--dns-result-order=ipv4first
export CLOUDFLARE_API_TOKEN=<your token>
```

If the token can reach more than one Cloudflare account, also set
`CLOUDFLARE_ACCOUNT_ID`. Never commit the token or paste it into
`wrangler.toml`; keep it in your shell, or in a git-ignored `.env`.
`npx wrangler login` (a browser sign-in) also works instead.

Create the database. Copy the `database_id` it prints into
`wrangler.toml`, replacing `REPLACE_WITH_D1_ID`:

```bash
npx wrangler d1 create upod
```

Create the file bucket. Cloudflare may ask you to enable R2 in the
dashboard first; it stays free within the limits above:

```bash
npx wrangler r2 bucket create upod-files
```

Create the tables:

```bash
npm run migrate
```

Set the admin token the weekly job uses. Make up a long random string
and keep it for the GitHub step below:

```bash
npx wrangler secret put ADMIN_TOKEN
```

Deploy. It prints the address, e.g. `https://upod-api.<you>.workers.dev`:

```bash
npm run deploy
```

Then, on GitHub (the repo's **Settings › Secrets and variables ›
Actions**):

- secret `UPOD_ADMIN_TOKEN`: the same string as `ADMIN_TOKEN`
- variable `UPOD_API_URL`: the Worker's address

Run it once by hand from **Actions › Trends › Run workflow** to fill
the board. After that it runs every Monday. Scheduled runs only fire from
the repository's default branch, so the workflow file has to be on it.

The app and the website then use the Worker's address as their API
(`VITE_UPOD_API_URL` in the app). If the site moves off
`https://u-pod.vercel.app`, update `SITE_ORIGINS` in `wrangler.toml` and
deploy again, or the site's account page will be refused.

## Running it locally

```bash
npm install
npm run migrate:local
echo 'ADMIN_TOKEN=test-admin-token' > .dev.vars
npm run dev
```

The last command serves the API on http://127.0.0.1:8788, with a local
D1 and R2. In another terminal, from the repo root:

```bash
UPOD_TEST_BASE=http://127.0.0.1:8788 node upod-web/test/sync.test.mjs
```

```bash
UPOD_TEST_BASE=http://127.0.0.1:8788 UPOD_ADMIN_TOKEN=test-admin-token node upod-web/test/worker.test.mjs
```

The first is the same sync test the Node server passes: two pretend
phones, restore, merges, deletes. The second covers what's specific to
this server: who may call it, checksums, the admin endpoints, account
deletion.

The sign-up limit (5 an hour per address) counts every attempt, so
running the tests repeatedly can trip it. Restart `npm run dev` to reset
it.

## How it differs from the Node server

- **Passwords** are PBKDF2-SHA256, not scrypt (Workers has no scrypt).
  The default is 20,000 rounds, about 3 ms of CPU, because the free plan
  allows only about 10 ms per request. The round count is stored with
  each hash, so `PBKDF2_ITERATIONS` can be raised on a paid plan without
  locking anyone out. Accounts don't move between the two servers: sign
  up again.
- **Uploads** stream straight into R2 with the app's SHA-256, and R2
  refuses a mismatch itself. The Worker never reads a song, which is what
  keeps a 40 MB upload inside the CPU budget.
- **No cookies.** The app and the site both send `Authorization: Bearer`.
  Browser calls are allowed from the app's own origins and
  `SITE_ORIGINS` only, never with credentials.
- **Trends are counted on GitHub, not here.** yt-dlp can't run on
  Workers. `upod-web/scripts/trends-job.mjs` runs the same counting code
  as the Node server, keeps its history in R2 between weeks (through
  `/api/admin/trends-db`), and hands the results to `/api/admin/trends`.
  `POST /api/trends/run` answers 501 and points at the Actions tab.

## Things to watch

- **YouTube sometimes blocks cloud machines**, GitHub's included. If it
  does, yt-dlp fails, every count is 0, and the job fails red in Actions
  rather than publishing an empty week. Re-running later often works.
- **Billboard has no API.** The job reads the public Hot 100 page. When
  Billboard changes its page the parse returns nothing, and the job
  carries on with the built-in artist list (`server/trends/seed-artists.json`).
- **Suggestions rotate weekly** here rather than daily, since they're
  computed by the weekly job.
