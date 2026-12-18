// upod-web/worker/src/index.js
// uPod's account, sync and trends API as a Cloudflare Worker.
//
// The same endpoints, bodies and error codes as upod-web/server, so the
// app (src/sync) and the website talk to either without knowing which.
// What's different underneath:
//   - D1 (SQLite) holds accounts, sessions, the item index, the playlist
//     document and the latest trends; R2 holds the files.
//   - Uploads stream straight into R2, which checks the client's SHA-256
//     itself. The Worker never reads a song, so a 40 MB upload costs it
//     almost no CPU — the free plan allows only a few ms per request.
//   - Trending isn't counted here (yt-dlp can't run on Workers). A weekly
//     GitHub Actions job counts it and hands the results to /admin/*.
//   - No cookies: the app and the site both send a Bearer token.
//
// Endpoints (all under /api):
//   POST   /register /login /logout        GET /me      DELETE /account
//   GET    /sync/manifest
//   GET    /sync/state          PUT /sync/state {doc, baseRevision}
//   GET|PUT|DELETE /sync/item/:kind/:key
//   GET    /trends?limit=      GET /trends/suggestions?limit=
//   PUT    /admin/trends       GET|PUT /admin/trends-db   (ADMIN_TOKEN)

import {
  hashPassword, verifyPassword, newToken, newUserId, hashToken, sha256Hex,
  SESSION_DAYS, validateEmail, validatePassword,
} from "./auth.js";
import { corsFor } from "./cors.js";

const KINDS = new Set(["audio", "lyrics", "cover"]);
const MAX_BLOB = 64 * 1024 * 1024;
// D1 caps a single value at about 2 MB; the app's playlist document is
// gzipped and far smaller than this.
const MAX_STATE = 1_500_000;
const TRENDS_DB_KEY = "_trends/upod.sqlite";

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-content-type-options": "nosniff", ...headers } });
const ok = (body = { ok: true }) => json(200, body);
const fail = (status, message, code = "error") => json(status, { error: code, message });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/") && url.pathname !== "/api") {
      return url.pathname === "/" ? ok({ name: "uPod API", site: (env.SITE_ORIGINS || "").split(",")[0] || null }) : fail(404, "No such endpoint.", "not_found");
    }
    const path = url.pathname.replace(/^\/api/, "") || "/";
    const cors = corsFor(request, env, path);
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });

    let res;
    try {
      res = await route(request, env, ctx, url, path);
    } catch (err) {
      if (err?.badJson) res = fail(400, "That isn't valid JSON.", "bad_json");
      else {
        console.error(`[${request.method} ${path}]`, err?.stack || err);
        res = fail(500, "Something broke at our end.", "server_error");
      }
    }
    if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

async function readJson(request, limit = 256 * 1024) {
  const text = await request.text();
  if (text.length > limit) throw Object.assign(new Error("too large"), { badJson: true });
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error("bad json"), { badJson: true });
  }
}

// --- accounts ------------------------------------------------------------------

async function authenticate(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  if (!token) return null;
  const row = await env.DB.prepare("SELECT * FROM sessions WHERE token_hash = ?").bind(await hashToken(token)).first();
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(row.token_hash).run();
    return null;
  }
  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(row.user_id).first();
  return user ? { user, session: row } : null;
}

const hasQuota = (user) => Number(user?.quota_bytes) > 0;

async function usage(env, userId) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM items WHERE user_id = ?").bind(userId).first();
  return { count: Number(r.count), bytes: Number(r.bytes) };
}

async function publicUser(env, user) {
  const u = await usage(env, user.id);
  return {
    id: user.id,
    email: user.email,
    createdAt: user.created_at,
    quotaBytes: hasQuota(user) ? user.quota_bytes : null,
    usedBytes: u.bytes,
    itemCount: u.count,
  };
}

async function startSession(env, userId, label) {
  const token = newToken();
  const now = Date.now();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, label) VALUES (?, ?, ?, ?, ?)")
    .bind(await hashToken(token), userId, now, now + SESSION_DAYS * 86400_000, label || null).run();
  return token;
}

// Best effort: an isolate's memory, not a shared counter. Enough to slow
// a script hammering one Worker instance; Cloudflare's own protections
// do the rest.
const attempts = new Map();
function tooManyAttempts(key, limit = 10, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const e = attempts.get(key);
  if (!e || now - e.first > windowMs) { attempts.set(key, { first: now, count: 1 }); return false; }
  e.count += 1;
  return e.count > limit;
}

function requireAdmin(request, env) {
  const header = request.headers.get("authorization") || "";
  return Boolean(env.ADMIN_TOKEN) && header === `Bearer ${env.ADMIN_TOKEN}`;
}

// --- the routes -------------------------------------------------------------------

async function route(request, env, ctx, url, path) {
  const method = request.method;
  const ip = request.headers.get("cf-connecting-ip") || "?";
  const iterations = Math.min(100000, Math.max(1000, Number(env.PBKDF2_ITERATIONS) || 20000));

  if (path === "/register" && method === "POST") {
    if (tooManyAttempts(`reg:${ip}`, 5, 60 * 60 * 1000)) return fail(429, "Too many accounts from here just now. Try again later.", "rate_limited");
    const body = await readJson(request);
    const email = validateEmail(body.email);
    if (!email) return fail(400, "That doesn't look like an email address.", "bad_email");
    const password = validatePassword(body.password);
    if (!password.ok) return fail(400, password.why, "bad_password");
    if (await env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first()) {
      return fail(409, "There's already an account with that address.", "email_taken");
    }
    const id = newUserId();
    const quota = Number(env.QUOTA_GB) > 0 ? Math.round(Number(env.QUOTA_GB) * 1024 ** 3) : 0;
    await env.DB.prepare("INSERT INTO users (id, email, password_hash, created_at, quota_bytes) VALUES (?, ?, ?, ?, ?)")
      .bind(id, email, await hashPassword(password.value, iterations), Date.now(), quota).run();
    const token = await startSession(env, id, body.device);
    const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
    return json(201, { user: await publicUser(env, user), token });
  }

  if (path === "/login" && method === "POST") {
    const body = await readJson(request);
    const email = validateEmail(body.email);
    if (tooManyAttempts(`login:${ip}:${email || "?"}`)) return fail(429, "Too many attempts. Give it fifteen minutes.", "rate_limited");
    const user = email ? await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first() : null;
    // Same work whether or not the address exists, so timing doesn't say.
    const stored = user?.password_hash || `pbkdf2-sha256$${iterations}$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`;
    const good = await verifyPassword(String(body.password || ""), stored);
    if (!user || !good) return fail(401, "That email and password don't match.", "bad_credentials");
    const token = await startSession(env, user.id, body.device);
    return ok({ user: await publicUser(env, user), token });
  }

  if (path === "/logout" && method === "POST") {
    const auth = await authenticate(request, env);
    if (auth) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(auth.session.token_hash).run();
    return ok();
  }

  // --- trends (public) ---
  if ((path === "/trends" || path === "/trends/suggestions") && method === "GET") {
    const name = path === "/trends" ? "trends" : "suggestions";
    const row = await env.DB.prepare("SELECT json FROM trends_snapshot WHERE name = ?").bind(name).first();
    const max = name === "trends" ? 50 : 12;
    const limit = Math.min(max, Number(url.searchParams.get("limit")) || (name === "trends" ? 20 : 6));
    let body;
    if (!row) body = name === "trends" ? { week: null, artists: [], lastRun: null } : { week: null, suggestions: [], hasRun: false };
    else {
      body = JSON.parse(row.json);
      if (name === "trends") body.artists = (body.artists || []).slice(0, limit);
      else body.suggestions = (body.suggestions || []).slice(0, limit);
    }
    return json(200, body, { "cache-control": "public, max-age=3600" });
  }
  if (path === "/trends/run" && method === "POST") {
    return fail(501, "Trends are counted by the weekly GitHub Actions job (Actions › Trends › Run workflow).", "not_here");
  }

  // --- the weekly job hands its results in here ---
  if (path === "/admin/trends" && method === "PUT") {
    if (!requireAdmin(request, env)) return fail(401, "Admin token required.", "unauthenticated");
    const body = await readJson(request, 1_500_000);
    const now = Date.now();
    for (const name of ["trends", "suggestions"]) {
      if (!body[name]) continue;
      await env.DB.prepare("INSERT INTO trends_snapshot (name, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at")
        .bind(name, JSON.stringify(body[name]), now).run();
    }
    return ok();
  }
  // The trends history (an SQLite file), kept in R2 between weekly runs
  // so streaks and week-on-week changes survive.
  if (path === "/admin/trends-db") {
    if (!requireAdmin(request, env)) return fail(401, "Admin token required.", "unauthenticated");
    if (method === "GET") {
      const obj = await env.FILES.get(TRENDS_DB_KEY);
      return obj ? new Response(obj.body, { headers: { "content-type": "application/octet-stream" } }) : fail(404, "No trends history yet.", "not_found");
    }
    if (method === "PUT") {
      await env.FILES.put(TRENDS_DB_KEY, request.body);
      return ok();
    }
  }

  // --- everything below needs a signed-in account ---
  const auth = await authenticate(request, env);

  if (path === "/me" && method === "GET") {
    if (!auth) return fail(401, "Sign in first.", "unauthenticated");
    const byKind = {};
    const rows = await env.DB.prepare("SELECT kind, COUNT(*) AS count, SUM(size) AS bytes FROM items WHERE user_id = ? GROUP BY kind").bind(auth.user.id).all();
    for (const r of rows.results) byKind[r.kind] = { count: Number(r.count), bytes: Number(r.bytes) };
    const state = await env.DB.prepare("SELECT revision, updated_at FROM state WHERE user_id = ?").bind(auth.user.id).first();
    return ok({ user: await publicUser(env, auth.user), byKind, state: state ? { revision: state.revision, updatedAt: state.updated_at } : null });
  }

  if (path === "/account" && method === "DELETE") {
    if (!auth) return fail(401, "Sign in first.", "unauthenticated");
    // Every file under the account's prefix, then the rows.
    let cursor;
    do {
      const list = await env.FILES.list({ prefix: `${auth.user.id}/`, cursor });
      if (list.objects.length) await env.FILES.delete(list.objects.map((o) => o.key));
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM items WHERE user_id = ?").bind(auth.user.id),
      env.DB.prepare("DELETE FROM state WHERE user_id = ?").bind(auth.user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(auth.user.id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(auth.user.id),
    ]);
    return ok();
  }

  if (path === "/sync/manifest" && method === "GET") {
    if (!auth) return fail(401, "Sign in first.", "unauthenticated");
    const rows = await env.DB.prepare("SELECT * FROM items WHERE user_id = ? ORDER BY updated_at DESC").bind(auth.user.id).all();
    const u = await usage(env, auth.user.id);
    return ok({
      items: rows.results.map((r) => ({ kind: r.kind, key: r.key, size: Number(r.size), sha256: r.sha256, meta: r.meta ? JSON.parse(r.meta) : null, updatedAt: r.updated_at })),
      usedBytes: u.bytes,
      quotaBytes: hasQuota(auth.user) ? auth.user.quota_bytes : null,
    });
  }

  if (path === "/sync/state") {
    if (!auth) return fail(401, "Sign in first.", "unauthenticated");
    const current = await env.DB.prepare("SELECT * FROM state WHERE user_id = ?").bind(auth.user.id).first();
    if (method === "GET") {
      return ok(current ? { doc: JSON.parse(current.doc), revision: current.revision, updatedAt: current.updated_at } : { doc: null, revision: 0 });
    }
    if (method === "PUT") {
      const body = await readJson(request, MAX_STATE + 1024);
      const currentRevision = current?.revision || 0;
      // Optimistic concurrency: a write built on an old revision is
      // refused with the server's copy, and the app merges and retries.
      if (body.baseRevision !== undefined && body.baseRevision !== currentRevision) {
        return json(409, { error: "conflict", message: "Someone else's device saved changes since you last synced.", revision: currentRevision, doc: current ? JSON.parse(current.doc) : null });
      }
      const doc = JSON.stringify(body.doc ?? {});
      if (doc.length > MAX_STATE) return fail(413, "That state document is too big.", "too_large");
      // The revision check is repeated inside the write, so two devices
      // racing past the check above can't both win.
      const r = await env.DB.prepare(
        `INSERT INTO state (user_id, doc, revision, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET doc = excluded.doc, revision = excluded.revision, updated_at = excluded.updated_at
         WHERE state.revision = ?`
      ).bind(auth.user.id, doc, currentRevision + 1, Date.now(), currentRevision).run();
      if (!r.meta.changes) {
        const now = await env.DB.prepare("SELECT * FROM state WHERE user_id = ?").bind(auth.user.id).first();
        return json(409, { error: "conflict", message: "Someone else's device saved changes since you last synced.", revision: now.revision, doc: JSON.parse(now.doc) });
      }
      return ok({ revision: currentRevision + 1 });
    }
    return fail(405, "Method not allowed.", "bad_method");
  }

  const itemMatch = path.match(/^\/sync\/item\/([a-z]+)\/(.+)$/);
  if (itemMatch) {
    if (!auth) return fail(401, "Sign in first.", "unauthenticated");
    const kind = itemMatch[1];
    if (!KINDS.has(kind)) return fail(400, `Unknown kind "${kind}".`, "bad_kind");
    let key;
    try { key = decodeURIComponent(itemMatch[2]); } catch { return fail(400, "Bad key.", "bad_key"); }
    if (!key || key.length > 512) return fail(400, "Bad key.", "bad_key");
    // Hashed, never used as a path: a key is whatever the client sent.
    const objectKey = `${auth.user.id}/${kind}/${await sha256Hex(`${kind}:${key}`)}`;
    const row = await env.DB.prepare("SELECT * FROM items WHERE user_id = ? AND kind = ? AND key = ?").bind(auth.user.id, kind, key).first();

    if (method === "GET") {
      if (!row) return fail(404, "Nothing stored under that key.", "not_found");
      const obj = await env.FILES.get(objectKey);
      if (!obj) return fail(410, "The record is here but the file isn't. Upload it again.", "blob_missing");
      return new Response(obj.body, {
        headers: { "content-type": "application/octet-stream", "content-length": String(obj.size), "x-upod-sha256": row.sha256, "cache-control": "private, max-age=31536000, immutable" },
      });
    }

    if (method === "PUT") {
      const declared = Number(request.headers.get("content-length") || 0);
      if (!declared) return fail(411, "Send a Content-Length.", "length_required");
      if (declared > MAX_BLOB) return fail(413, "That file is larger than 64 MB.", "too_large");
      if (hasQuota(auth.user)) {
        const u = await usage(env, auth.user.id);
        if (u.bytes - Number(row?.size || 0) + declared > auth.user.quota_bytes) return fail(413, "That would put you over your storage limit.", "quota_exceeded");
      }
      const claimed = (request.headers.get("x-upod-sha256") || "").toLowerCase();
      if (claimed && !/^[0-9a-f]{64}$/.test(claimed)) return fail(400, "That checksum isn't a SHA-256.", "checksum_mismatch");
      let meta = null;
      const metaHeader = request.headers.get("x-upod-meta");
      if (metaHeader) {
        try { meta = JSON.stringify(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(metaHeader), (c) => c.charCodeAt(0))))); } catch { meta = null; }
      }
      let stored;
      try {
        // R2 verifies the checksum on its side and refuses a mismatch, so
        // a corrupted upload is never recorded as good.
        stored = await env.FILES.put(objectKey, request.body, claimed ? { sha256: claimed } : undefined);
      } catch (err) {
        if (claimed) return fail(400, "The upload didn't match its checksum.", "checksum_mismatch");
        throw err;
      }
      const digest = claimed || (stored?.checksums?.sha256 ? [...new Uint8Array(stored.checksums.sha256)].map((b) => b.toString(16).padStart(2, "0")).join("") : "");
      const size = stored?.size ?? declared;
      await env.DB.prepare(
        `INSERT INTO items (user_id, kind, key, size, sha256, meta, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, kind, key) DO UPDATE SET size = excluded.size, sha256 = excluded.sha256, meta = excluded.meta, updated_at = excluded.updated_at`
      ).bind(auth.user.id, kind, key, size, digest, meta, Date.now()).run();
      return ok({ kind, key, size, sha256: digest });
    }

    if (method === "DELETE") {
      await env.FILES.delete(objectKey);
      await env.DB.prepare("DELETE FROM items WHERE user_id = ? AND kind = ? AND key = ?").bind(auth.user.id, kind, key).run();
      return ok();
    }
    return fail(405, "Method not allowed.", "bad_method");
  }

  return fail(404, "No such endpoint.", "not_found");
}
