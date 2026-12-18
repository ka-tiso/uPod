// upod-web/server/server.mjs
// The uPod web app: a static site, and the account/sync API behind it.
//
//   node upod-web/server/server.mjs
//   node upod-web/server/server.mjs --port 8080 --data ./somewhere
//
// Zero dependencies, so this starts on any machine with Node 22 or newer
// and nothing else. node:sqlite is what needs 22 — on an older Node it
// fails at import with a clear message rather than halfway through a
// request.
//
// What it is for: a visitor downloads the app here, makes an account,
// and their playlists, lyrics and a compressed copy of their library
// follow them between a phone and a laptop. The blobs are deliberately
// *compressed* copies — this is a way to pick up where you left off, not
// a backup of master files.

import { createServer } from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat, readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pipeline } from "node:stream/promises";

import { openDatabase, makeQueries, blobPath, KINDS, DEFAULT_QUOTA, hasQuota } from "./db.mjs";
import { initTrends, isoWeek } from "./trends/store.mjs";
import { runOnce, trendsFor, suggestionsFor, loadConfig } from "./trends/worker.mjs";
import {
  hashPassword,
  verifyPassword,
  newToken,
  hashToken,
  newUserId,
  validateEmail,
  validatePassword,
  SESSION_DAYS,
} from "./auth.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

// --- options --------------------------------------------------------------

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  return process.env[`UPOD_${name.toUpperCase()}`] || fallback;
}

const PORT = Number(option("port", 8787));
// Per-account storage limit for new accounts, in GB. Unset = unlimited.
const QUOTA_GB = Number(option("quota-gb", process.env.UPOD_QUOTA_GB || 0)) || 0;
const NEW_ACCOUNT_QUOTA = QUOTA_GB > 0 ? Math.round(QUOTA_GB * 1024 ** 3) : DEFAULT_QUOTA;
const HOST = option("host", "127.0.0.1");
const DATA = resolve(option("data", join(HERE, "data")));
const PUBLIC = resolve(option("public", join(HERE, "..", "public")));
const RELEASES = resolve(option("releases", join(HERE, "..", "releases")));
const BLOBS = join(DATA, "blobs");
const TMP = join(DATA, "tmp");

// A single blob. 64 MB is far above a compressed track and below
// anything that could be an accident worth accepting.
const MAX_BLOB = 64 * 1024 * 1024;
// The JSON state document: playlists, settings, stats.
const MAX_STATE = 4 * 1024 * 1024;
const MAX_JSON = 256 * 1024;

const db = openDatabase(join(DATA, "upod.sqlite"));
const q = makeQueries(db);
// Shares the account database — one file to back up, one to lose.
initTrends(db);

// The trends worker runs in-process on a weekly schedule. The CLI
// (server/trends/worker.mjs --once) or cron can still drive it instead.
// On unless turned off: the weekly run is what keeps the leaderboard
// current. `--no-trends` (or UPOD_TRENDS=0) is for a server that should
// only hand out downloads, and for the test suite.
const TRENDS_ENABLED = !process.argv.includes("--no-trends") && process.env.UPOD_TRENDS !== "0";
// Creating an account starts a run, so that signing up is all it takes
// for the Agent to have something to suggest. Two cases want that off:
// the test suite, which registers accounts constantly and must not
// spawn yt-dlp or touch the network, and an operator who would rather
// drive the worker from cron.
const TRENDS_ON_REGISTER =
  !process.argv.includes("--no-auto-trends") && process.env.UPOD_AUTO_TRENDS !== "0";
const TRENDS_CONFIG = loadConfig({
  // How many artists a run counts. Each costs two yt-dlp calls, so this
  // is the dial between a thorough weekly picture and an hour of CPU.
  maxArtists: Number(option("trends-limit", 0)) || undefined,
  concurrency: Number(option("trends-concurrency", 0)) || undefined,
  sources: {
    billboard: !process.argv.includes("--no-billboard") && process.env.UPOD_BILLBOARD !== "0",
  },
});
await mkdir(BLOBS, { recursive: true });
await mkdir(TMP, { recursive: true });

// --- small helpers ---------------------------------------------------------

const now = () => Date.now();

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": typeof body === "object" && !Buffer.isBuffer(body) ? "application/json" : "text/plain",
    "content-length": Buffer.byteLength(payload),
    // The API is same-origin only, so a strict default costs nothing.
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(payload);
}

const ok = (res, body = { ok: true }) => send(res, 200, body);
// `error` is a code the client can branch on; `message` is for a person.
const fail = (res, status, message, code = "error") => send(res, status, { error: code, message });

async function readBody(req, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      const err = new Error("Body too large");
      err.tooLarge = true;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readBody(req, MAX_JSON);
  if (!buf.length) return {};
  return JSON.parse(buf.toString("utf8"));
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// httpOnly keeps the token out of reach of any script on the page, which
// is the whole point; SameSite=Lax is enough because nothing here is a
// state-changing GET. Secure is set only when actually behind TLS —
// hard-coding it would break a local test server, which is where this
// will mostly run.
function sessionCookie(token, { secure }) {
  const parts = [
    `upod_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

const clearCookie = "upod_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";

function isSecure(req) {
  return req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket.encrypted);
}

// --- sessions ---------------------------------------------------------------

function authenticate(req) {
  // Cookie for the site, Bearer for the app — a Capacitor WebView on
  // capacitor://localhost is cross-origin to this server and its cookie
  // handling is inconsistent, so the app keeps its token and sends it
  // explicitly.
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  const token = bearer || cookies(req).upod_session;
  if (!token) return null;

  const row = q.sessionByHash.get(hashToken(token));
  if (!row) return null;
  if (row.expires_at < now()) {
    q.deleteSession.run(row.token_hash);
    return null;
  }
  const user = q.userById.get(row.user_id);
  return user ? { user, session: row, token } : null;
}

function requireUser(req, res) {
  const auth = authenticate(req);
  if (!auth) {
    fail(res, 401, "Sign in first.", "unauthenticated");
    return null;
  }
  return auth;
}

function publicUser(user) {
  const usage = q.usage.get(user.id);
  return {
    id: user.id,
    email: user.email,
    createdAt: user.created_at,
    // null = no limit
    quotaBytes: hasQuota(user) ? user.quota_bytes : null,
    usedBytes: Number(usage.bytes),
    itemCount: Number(usage.count),
  };
}

// --- rate limiting -----------------------------------------------------------

// In-memory and per-process, which is the right size for this: the point
// is to make password guessing slow, and anyone who can restart the
// process to clear it can read the database anyway.
const attempts = new Map();

function tooManyAttempts(key, limit = 10, windowMs = 15 * 60 * 1000) {
  const entry = attempts.get(key);
  if (!entry || now() - entry.first > windowMs) {
    attempts.set(key, { first: now(), count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

// --- API ------------------------------------------------------------------

async function handleApi(req, res, url) {
  const path = url.pathname.replace(/^\/api/, "");
  const method = req.method;

  // --- accounts ---
  if (path === "/register" && method === "POST") {
    const ip = req.socket.remoteAddress || "?";
    if (tooManyAttempts(`reg:${ip}`, 5, 60 * 60 * 1000)) {
      return fail(res, 429, "Too many accounts from here just now. Try again later.", "rate_limited");
    }
    const body = await readJson(req);
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, "That doesn't look like an email address.", "bad_email");
    const password = validatePassword(body.password);
    if (!password.ok) return fail(res, 400, password.why, "bad_password");

    if (q.userByEmail.get(email)) {
      return fail(res, 409, "There's already an account with that address.", "email_taken");
    }

    const id = newUserId();
    q.insertUser.run(id, email, await hashPassword(password.value), now(), NEW_ACCOUNT_QUOTA);

    const token = newToken();
    q.insertSession.run(hashToken(token), id, now(), now() + SESSION_DAYS * 86400_000, body.device || null);

    // First account on a fresh server means there is nobody to have
    // run the worker yet, so the Agent would open with nothing to
    // suggest. Kicked off here so that making an account is all it
    // takes — deliberately not awaited, because a run is minutes and
    // the person is waiting on a sign-up, not on a chart.
    //
    // This fires regardless of the --trends flag. Signing up is an
    // explicit request for the thing the account is for, which is a
    // better signal than a command-line switch the operator set weeks
    // ago.
    if (TRENDS_ON_REGISTER) maybeRunTrends("new account").catch(() => {});

    return send(
      res,
      201,
      { user: publicUser(q.userById.get(id)), token },
      { "set-cookie": sessionCookie(token, { secure: isSecure(req) }) }
    );
  }

  if (path === "/login" && method === "POST") {
    const body = await readJson(req);
    const email = validateEmail(body.email);
    const ip = req.socket.remoteAddress || "?";
    if (tooManyAttempts(`login:${ip}:${email || "?"}`)) {
      return fail(res, 429, "Too many attempts. Give it fifteen minutes.", "rate_limited");
    }

    const user = email ? q.userByEmail.get(email) : null;
    // The same answer whether the address is unknown or the password is
    // wrong, so this endpoint can't be used to find out which addresses
    // have accounts. The hash is still computed for an unknown address,
    // so the two cases take the same time as well as saying the same
    // thing.
    const stored = user?.password_hash || "scrypt$65536$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA";
    const good = await verifyPassword(String(body.password || ""), stored);
    if (!user || !good) return fail(res, 401, "That email and password don't match.", "bad_credentials");

    const token = newToken();
    q.insertSession.run(hashToken(token), user.id, now(), now() + SESSION_DAYS * 86400_000, body.device || null);
    return send(
      res,
      200,
      { user: publicUser(user), token },
      { "set-cookie": sessionCookie(token, { secure: isSecure(req) }) }
    );
  }

  if (path === "/logout" && method === "POST") {
    const auth = authenticate(req);
    if (auth) q.deleteSession.run(auth.session.token_hash);
    return send(res, 200, { ok: true }, { "set-cookie": clearCookie });
  }

  if (path === "/me" && method === "GET") {
    const auth = requireUser(req, res);
    if (!auth) return undefined;
    const byKind = {};
    for (const row of q.usageByKind.all(auth.user.id)) {
      byKind[row.kind] = { count: Number(row.count), bytes: Number(row.bytes) };
    }
    const state = q.getState.get(auth.user.id);
    return ok(res, {
      user: publicUser(auth.user),
      byKind,
      state: state ? { revision: state.revision, updatedAt: state.updated_at } : null,
    });
  }

  if (path === "/account" && method === "DELETE") {
    const auth = requireUser(req, res);
    if (!auth) return undefined;
    // Blobs first: a row with no file is recoverable, a file with no row
    // is an orphan nothing will ever clean up.
    await rm(join(BLOBS, auth.user.id), { recursive: true, force: true });
    q.deleteUser.run(auth.user.id);
    return send(res, 200, { ok: true }, { "set-cookie": clearCookie });
  }

  // --- the structured half: playlists, settings, stats ---
  if (path === "/sync/state") {
    const auth = requireUser(req, res);
    if (!auth) return undefined;

    if (method === "GET") {
      const row = q.getState.get(auth.user.id);
      if (!row) return ok(res, { doc: null, revision: 0 });
      return ok(res, { doc: JSON.parse(row.doc), revision: row.revision, updatedAt: row.updated_at });
    }

    if (method === "PUT") {
      const buf = await readBody(req, MAX_STATE);
      let body;
      try {
        body = JSON.parse(buf.toString("utf8"));
      } catch {
        return fail(res, 400, "That isn't valid JSON.", "bad_json");
      }

      // Optimistic concurrency. Two devices that both went offline and
      // both came back with changes is the normal case for this app, and
      // silently keeping whichever arrived second is how a playlist
      // disappears. The server refuses and hands back what it has; the
      // client merges and retries.
      const current = q.getState.get(auth.user.id);
      const currentRevision = current?.revision || 0;
      if (body.baseRevision !== undefined && body.baseRevision !== currentRevision) {
        return send(res, 409, {
          error: "conflict",
          message: "Someone else's device saved changes since you last synced.",
          revision: currentRevision,
          doc: current ? JSON.parse(current.doc) : null,
        });
      }

      const doc = JSON.stringify(body.doc ?? {});
      if (doc.length > MAX_STATE) return fail(res, 413, "That state document is too big.", "too_large");
      q.putState.run(auth.user.id, doc, currentRevision + 1, now());
      return ok(res, { revision: currentRevision + 1 });
    }

    return fail(res, 405, "Method not allowed.", "bad_method");
  }

  // --- trends ---
  //
  // Unauthenticated, deliberately. The Agent screen asks for these
  // before anyone has signed in — most people installing uPod never
  // make an account at all — and everything served here is derived from
  // public YouTube metadata. Nothing account-specific is reachable
  // through it: the one source that touches private data is gated by a
  // k-anonymity threshold before it can influence the list at all (see
  // libraryArtists in trends/sources.mjs).
  if ((path === "/trends" || path === "/trends/suggestions") && method === "OPTIONS") {
    return send(res, 204, "", { ...TRENDS_CORS, "access-control-allow-headers": "accept, content-type" });
  }

  if (path === "/trends" && method === "GET") {
    const limit = Math.min(50, Number(url.searchParams.get("limit")) || 20);
    const data = trendsFor(db, { limit });
    return send(
      res,
      200,
      {
        week: data.week,
        artists: data.artists,
        lastRun: data.lastRun
          ? { week: data.lastRun.week, finishedAt: data.lastRun.finished_at, artists: data.lastRun.artists }
          : null,
      },
      // An hour. The underlying figures change weekly, so this is about
      // sparing the app a round trip rather than about freshness.
      { "cache-control": "public, max-age=3600", ...TRENDS_CORS }
    );
  }

  // What the Agent screen renders as its suggestion chips.
  if (path === "/trends/suggestions" && method === "GET") {
    const limit = Math.min(12, Number(url.searchParams.get("limit")) || 6);
    const data = suggestionsFor(db, { limit });
    return send(
      res,
      200,
      {
        week: data.week,
        suggestions: data.suggestions,
        // So a client can tell "nothing trending yet" from "the worker
        // has never run", which deserve different fallbacks.
        hasRun: Boolean(data.lastRun?.finished_at),
      },
      { "cache-control": "public, max-age=3600", ...TRENDS_CORS }
    );
  }

  // Kicking a run by hand. Signed in only: it is expensive, and an open
  // endpoint that starts a long yt-dlp job is a free denial of service.
  if (path === "/trends/run" && method === "POST") {
    const auth = requireUser(req, res);
    if (!auth) return undefined;
    if (trendsRunning) return fail(res, 409, "A trends run is already going.", "already_running");
    trendsRunning = true;
    // Answered immediately — a full run is minutes, far longer than any
    // sensible request timeout.
    send(res, 202, { started: true, week: isoWeek() });
    // runOnce directly rather than maybeRunTrends: asking by hand means
    // "do it now", including when this week already has figures.
    runOnce(db, TRENDS_CONFIG, { log: (line) => console.log(`[trends] ${line}`) })
      .then((r) => console.log(`[trends] manual run done — ${r.counted} artists`))
      .catch((err) => console.error("[trends] manual run failed:", err))
      .finally(() => {
        trendsRunning = false;
      });
    return undefined;
  }

  // --- the manifest a client syncs against ---
  if (path === "/sync/manifest" && method === "GET") {
    const auth = requireUser(req, res);
    if (!auth) return undefined;
    const items = q.itemsForUser.all(auth.user.id).map((row) => ({
      kind: row.kind,
      key: row.key,
      size: Number(row.size),
      sha256: row.sha256,
      meta: row.meta ? JSON.parse(row.meta) : null,
      updatedAt: row.updated_at,
    }));
    const usage = q.usage.get(auth.user.id);
    return ok(res, {
      items,
      usedBytes: Number(usage.bytes),
      quotaBytes: hasQuota(auth.user) ? auth.user.quota_bytes : null,
    });
  }

  // --- blobs ---
  const itemMatch = path.match(/^\/sync\/item\/([a-z]+)\/(.+)$/);
  if (itemMatch) {
    const auth = requireUser(req, res);
    if (!auth) return undefined;

    const kind = itemMatch[1];
    if (!KINDS.has(kind)) return fail(res, 400, `Unknown kind "${kind}".`, "bad_kind");

    const key = decodeURIComponent(itemMatch[2]);
    if (!key || key.length > 512) return fail(res, 400, "Bad key.", "bad_key");
    // Hashed, never used as a path segment — see blobPath() in db.mjs.
    const keyHash = createHash("sha256").update(`${auth.user.id}:${kind}:${key}`).digest("hex");
    const file = blobPath(BLOBS, auth.user.id, kind, keyHash);

    if (method === "GET") {
      const row = q.item.get(auth.user.id, kind, key);
      if (!row) return fail(res, 404, "Nothing stored under that key.", "not_found");
      try {
        await stat(file);
      } catch {
        return fail(res, 410, "The record is here but the file isn't. Upload it again.", "blob_missing");
      }
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": row.size,
        "x-upod-sha256": row.sha256,
        "cache-control": "private, max-age=31536000, immutable",
      });
      return pipeline(createReadStream(file), res);
    }

    if (method === "PUT") {
      const declared = Number(req.headers["content-length"] || 0);
      const usage = Number(q.usage.get(auth.user.id).bytes);
      const existing = q.item.get(auth.user.id, kind, key);
      const freed = existing ? Number(existing.size) : 0;
      if (hasQuota(auth.user) && declared && usage - freed + declared > auth.user.quota_bytes) {
        return fail(res, 413, "That would put you over your storage limit.", "quota_exceeded");
      }

      // Written to a temporary file and moved into place, so an upload
      // cut off halfway cannot leave a truncated blob that the manifest
      // swears is complete.
      const temp = join(TMP, randomUUID());
      const hash = createHash("sha256");
      let size = 0;
      try {
        await mkdir(dirname(file), { recursive: true });
        const out = createWriteStream(temp);
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_BLOB) throw Object.assign(new Error("too large"), { tooLarge: true });
          hash.update(chunk);
          if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
        }
        await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));

        if (hasQuota(auth.user) && usage - freed + size > auth.user.quota_bytes) {
          throw Object.assign(new Error("quota"), { quota: true });
        }

        const digest = hash.digest("hex");
        const claimed = req.headers["x-upod-sha256"];
        // If the client said what it was sending, hold it to that — a
        // corrupted upload that the manifest records as good is worse
        // than a failed one, because nothing will ever re-check it.
        if (claimed && claimed !== digest) {
          throw Object.assign(new Error("checksum"), { checksum: true });
        }

        const { rename } = await import("node:fs/promises");
        await rename(temp, file);

        let meta = null;
        if (req.headers["x-upod-meta"]) {
          try {
            // Base64 because track titles are not header-safe.
            meta = JSON.stringify(JSON.parse(Buffer.from(req.headers["x-upod-meta"], "base64").toString("utf8")));
          } catch {
            meta = null;
          }
        }

        q.upsertItem.run(auth.user.id, kind, key, size, digest, meta, now());
        return ok(res, { kind, key, size, sha256: digest });
      } catch (err) {
        await rm(temp, { force: true });
        if (err.tooLarge) return fail(res, 413, "That file is larger than 64 MB.", "too_large");
        if (err.quota) return fail(res, 413, "That would put you over your storage limit.", "quota_exceeded");
        if (err.checksum) return fail(res, 400, "The upload didn't match its checksum.", "checksum_mismatch");
        throw err;
      }
    }

    if (method === "DELETE") {
      q.deleteItem.run(auth.user.id, kind, key);
      await rm(file, { force: true });
      return ok(res);
    }

    return fail(res, 405, "Method not allowed.", "bad_method");
  }

  return fail(res, 404, "No such endpoint.", "not_found");
}

let trendsRunning = false;

// Runs the trends worker if this week hasn't been done yet.
//
// Shared by the weekly scheduler and by registration. Idempotent by
// design: it asks the database whether a row exists for the current ISO
// week rather than tracking whether it has fired, so a hundred sign-ups
// in an afternoon produce one run, and a process restart mid-week
// doesn't produce a second.
async function maybeRunTrends(why) {
  if (trendsRunning) return false;
  const week = isoWeek();
  if (db.prepare("SELECT 1 FROM trend_observations WHERE week = ? LIMIT 1").get(week)) return false;
  trendsRunning = true;
  console.log(`[trends] starting run for ${week} (${why})`);
  try {
    const result = await runOnce(db, TRENDS_CONFIG, { log: (line) => console.log(`[trends] ${line}`) });
    console.log(`[trends] ${week} done — ${result.counted} artists`);
    return true;
  } catch (err) {
    console.error("[trends] run failed:", err);
    return false;
  } finally {
    trendsRunning = false;
  }
}

// Open CORS on the two public trends GETs. Everything else is open only
// to the app's own origins (see appCors below), never to any website,
// where it would turn a page the user visits into a client for their
// account.
//
// It is safe here precisely because these two are already public,
// read-only and unauthenticated: everything they serve is derived from
// public YouTube metadata, so a cross-origin reader learns nothing it
// couldn't get by asking directly. What it buys is uPod running in a
// plain browser (`npm run dev`), where the WebView bridge that
// sidesteps CORS on Android and desktop doesn't exist.
const TRENDS_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
};

// The uPod app itself is a different origin from this server: a
// Capacitor WebView serves from https://localhost (Android) or
// capacitor://localhost, and the desktop app and `npm run dev` from
// http://localhost:<port>. Those origins — and only those — may call the
// API cross-origin. No access-control-allow-credentials, ever: a
// cross-origin request then carries no cookie, so the only way in is the
// Bearer token the app keeps for itself. An ordinary website the user
// visits can't read a response, and has no token to send.
const APP_ORIGIN = /^(https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost|https?:\/\/127\.0\.0\.1(:\d+)?)$/;
function appCors(req) {
  const origin = req.headers.origin;
  if (!origin || !APP_ORIGIN.test(origin)) return null;
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-upod-sha256, x-upod-meta",
    "access-control-expose-headers": "x-upod-sha256",
    "access-control-max-age": "600",
    vary: "origin",
  };
}

// --- static files -----------------------------------------------------------

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".apk": "application/vnd.android.package-archive",
  ".exe": "application/vnd.microsoft.portable-executable",
  ".dmg": "application/x-apple-diskimage",
  ".AppImage": "application/x-executable",
  ".deb": "application/vnd.debian.binary-package",
  ".zip": "application/zip",
};

// Resolves a request path to a real file inside `root`, or null.
//
// The normalize-then-prefix-check is the part that matters: "%2e%2e/"
// and "....//" both survive naive stripping, and resolve() collapses
// them before the check rather than after.
function safePath(root, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const candidate = resolve(root, `.${normalize(decoded)}`);
  if (candidate !== root && !candidate.startsWith(root + sep)) return null;
  return candidate;
}

async function serveStatic(req, res, url) {
  let root = PUBLIC;
  let rel = url.pathname;

  // Release artifacts live outside the public tree so that dropping a
  // 57 MB APK into the repo doesn't put it in the way of everything
  // else.
  if (rel.startsWith("/releases/")) {
    root = RELEASES;
    rel = rel.slice("/releases".length);
  }

  let path = safePath(root, rel);
  if (!path) return fail(res, 400, "No.", "bad_path");

  let info = null;
  try {
    info = await stat(path);
  } catch {
    /* fall through to the .html guess below */
  }

  if (info?.isDirectory()) {
    path = join(path, "index.html");
    try {
      info = await stat(path);
    } catch {
      info = null;
    }
  }

  // "/install" should serve install.html — a tidy URL costs one extra
  // stat and saves every link carrying an extension.
  if (!info && !extname(path)) {
    try {
      info = await stat(`${path}.html`);
      path = `${path}.html`;
    } catch {
      info = null;
    }
  }

  if (!info) {
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    return res.end(
      `<!doctype html><meta charset=utf-8><title>Not here</title>` +
        `<body style="font:16px system-ui;background:#0a0a0c;color:#f2f2f5;padding:60px 24px;max-width:40em;margin:auto">` +
        `<h1>Not here</h1><p style="color:#9a9aa8">That page doesn't exist. ` +
        `<a style="color:#7c5cff" href="/">Back to the download page</a>.</p>`
    );
  }

  const type = TYPES[extname(path)] || "application/octet-stream";
  // An artifact is immutable once published (its name carries the
  // version); the pages are not.
  const cache = root === RELEASES ? "public, max-age=86400" : "no-cache";

  res.writeHead(200, {
    "content-type": type,
    "content-length": info.size,
    "cache-control": cache,
    "x-content-type-options": "nosniff",
  });
  if (req.method === "HEAD") return res.end();
  return pipeline(createReadStream(path), res);
}

// --- the server --------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const cors = appCors(req);
      if (cors) {
        if (req.method === "OPTIONS") return send(res, 204, "", cors);
        for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      }
      if (req.method === "HEAD") return send(res, 405, "");
      return await handleApi(req, res, url);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "Method not allowed.", "bad_method");
    return await serveStatic(req, res, url);
  } catch (err) {
    if (err?.tooLarge) return fail(res, 413, "That request body is too large.", "too_large");
    if (err instanceof SyntaxError) return fail(res, 400, "That isn't valid JSON.", "bad_json");
    console.error(`[${req.method} ${url.pathname}]`, err);
    if (!res.headersSent) return fail(res, 500, "Something broke at our end.", "server_error");
    return res.end();
  }
});

// Expired sessions, swept hourly. unref() so this timer never holds the
// process open on its own.
setInterval(() => q.pruneSessions.run(now()), 3600_000).unref();

// The trends worker's weekly schedule (off with --no-trends).
//
// Checked hourly rather than scheduled weekly, because a weekly timer
// assumes the process lives a week — and this one gets restarted by
// deploys, reboots and crashes. Asking "is there a row for this ISO
// week yet?" is the same question, survives any amount of downtime, and
// catches up on its own the first hour after coming back.
if (TRENDS_ENABLED) {
  // A minute's grace after boot, so a restart doesn't put a yt-dlp
  // storm in front of the first visitor.
  setTimeout(() => maybeRunTrends("weekly schedule"), 60_000).unref();
  setInterval(() => maybeRunTrends("weekly schedule"), 3600_000).unref();
}

// Only listen when run directly, so the test file can import this module
// and drive the handlers without a port.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(PORT, HOST, () => {
    console.log(`uPod web  →  http://${HOST}:${PORT}`);
    console.log(`  site      ${PUBLIC}`);
    console.log(`  releases  ${RELEASES}`);
    console.log(`  data      ${DATA}`);
    console.log(
      `  trends    ${
        TRENDS_ENABLED
          ? `on (weekly${TRENDS_CONFIG.sources.billboard ? ", billboard enabled" : ""})`
          : TRENDS_ON_REGISTER
            ? "off (--no-trends); still runs when an account is created"
            : "off (--no-auto-trends)"
      }`
    );
    readFile(join(RELEASES, "manifest.json"), "utf8")
      .then((raw) => {
        const builds = Object.entries(JSON.parse(raw).builds || {});
        const ready = builds.filter(([, b]) => b.available).map(([k]) => k);
        console.log(`  builds    ${ready.length ? ready.join(", ") : "none published yet"}`);
      })
      .catch(() => console.log("  builds    no manifest — run scripts/build-manifest.mjs"));
  });
}

export { server, db, q };
