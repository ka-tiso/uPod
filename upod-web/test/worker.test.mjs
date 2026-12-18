// upod-web/test/worker.test.mjs
// Checks for the Cloudflare Worker (upod-web/worker) that the shared sync
// test doesn't cover: who may call it, checksums, the admin endpoints the
// weekly GitHub job uses, and deleting an account.
//
//   cd upod-web/worker && npm run migrate:local && npm run dev   # another terminal
//   UPOD_TEST_BASE=http://127.0.0.1:8788 UPOD_ADMIN_TOKEN=test-admin-token node upod-web/test/worker.test.mjs
//
// (.dev.vars in upod-web/worker sets ADMIN_TOKEN for `wrangler dev`.)

const BASE = process.env.UPOD_TEST_BASE;
const ADMIN = process.env.UPOD_ADMIN_TOKEN;
if (!BASE || !ADMIN) {
  console.log("Set UPOD_TEST_BASE and UPOD_ADMIN_TOKEN (see the top of this file).");
  process.exit(2);
}

let pass = 0;
let fail = 0;
const is = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; console.log(`  FAIL ${name}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); }
};
const ok = (name, cond, detail = "") => { if (cond) pass++; else { fail++; console.log(`  FAIL ${name} ${detail}`); } };

async function call(path, { method = "GET", body, token, headers = {}, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.authorization = `Bearer ${token}`;
  if (body !== undefined) {
    init.body = raw ? body : JSON.stringify(body);
    if (!raw) init.headers["content-type"] = "application/json";
  }
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json, headers: res.headers };
}
const sha = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

const email = `worker-${Date.now()}@example.com`;

console.log("\n== accounts ==");
let t0 = Date.now();
const reg = await call("/api/register", { method: "POST", body: { email, password: "a long enough password" } });
const regMs = Date.now() - t0;
is("register", reg.status, 201);
is("no storage limit", reg.body?.user?.quotaBytes, null);
const token = reg.body?.token;
is("same address again refused", (await call("/api/register", { method: "POST", body: { email, password: "a long enough password" } })).status, 409);
is("short password refused", (await call("/api/register", { method: "POST", body: { email: `x${email}`, password: "short" } })).body?.error, "bad_password");
is("wrong password", (await call("/api/login", { method: "POST", body: { email, password: "not the password at all" } })).body?.error, "bad_credentials");
is("unknown address says the same", (await call("/api/login", { method: "POST", body: { email: `nobody-${email}`, password: "whatever whatever" } })).body?.error, "bad_credentials");
t0 = Date.now();
const login = await call("/api/login", { method: "POST", body: { email, password: "a long enough password" } });
console.log(`  (password hashing took ${regMs} ms to register, ${Date.now() - t0} ms to log in, locally)`);
is("login", login.status, 200);
is("me without a token", (await call("/api/me")).status, 401);
is("me with one", (await call("/api/me", { token })).body?.user?.email, email);
is("bad JSON is a 400", (await call("/api/login", { method: "POST", raw: true, body: "{{{", headers: { "content-type": "application/json" } })).status, 400);

console.log("\n== who may call it ==");
for (const [origin, allowed] of [["https://localhost", true], ["capacitor://localhost", true], ["http://localhost:5173", true], ["https://u-pod.vercel.app", true], ["https://evil.example", false]]) {
  const r = await fetch(`${BASE}/api/me`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET" } });
  is(`preflight from ${origin}`, r.headers.get("access-control-allow-origin"), allowed ? origin : null);
}
const pre = await fetch(`${BASE}/api/sync/manifest`, { method: "OPTIONS", headers: { origin: "https://localhost" } });
is("never with credentials", pre.headers.get("access-control-allow-credentials"), null);
ok("sync headers allowed", (pre.headers.get("access-control-allow-headers") || "").includes("x-upod-sha256"));
is("trends open to every site", (await fetch(`${BASE}/api/trends`, { headers: { origin: "https://anyone.example" } })).headers.get("access-control-allow-origin"), "*");

console.log("\n== files ==");
const bytes = new TextEncoder().encode("pretend this is an mp3");
const good = await sha(bytes);
const put = await call("/api/sync/item/audio/Some%20Artist%2FSong", { method: "PUT", raw: true, body: bytes, token, headers: { "x-upod-sha256": good, "content-type": "application/octet-stream" } });
is("upload", put.status, 200);
is("size recorded", put.body?.size, bytes.length);
const bad = await call("/api/sync/item/audio/Other", { method: "PUT", raw: true, body: bytes, token, headers: { "x-upod-sha256": "0".repeat(64) } });
is("wrong checksum refused", bad.body?.error, "checksum_mismatch");
const man = await call("/api/sync/manifest", { token });
is("…and not recorded", man.body?.items?.map((i) => i.key), ["Some Artist/Song"]);
const got = await fetch(`${BASE}/api/sync/item/audio/Some%20Artist%2FSong`, { headers: { authorization: `Bearer ${token}` } });
is("download matches", new TextDecoder().decode(await got.arrayBuffer()), "pretend this is an mp3");
is("unknown kind", (await call("/api/sync/item/video/x", { token })).body?.error, "bad_kind");
const other = await call("/api/register", { method: "POST", body: { email: `other-${email}`, password: "a long enough password" } });
is("another account can't read it", (await call("/api/sync/item/audio/Some%20Artist%2FSong", { token: other.body.token })).status, 404);

console.log("\n== playlists document ==");
is("first write", (await call("/api/sync/state", { method: "PUT", token, body: { doc: { a: 1 }, baseRevision: 0 } })).body?.revision, 1);
const stale = await call("/api/sync/state", { method: "PUT", token, body: { doc: { a: 2 }, baseRevision: 0 } });
is("stale write refused", stale.status, 409);
is("…with the server's copy", stale.body?.doc, { a: 1 });

console.log("\n== the weekly job ==");
is("admin endpoints need the token", (await call("/api/admin/trends", { method: "PUT", body: {} })).status, 401);
is("a user's token isn't enough", (await call("/api/admin/trends", { method: "PUT", body: {}, token })).status, 401);
const artists = Array.from({ length: 30 }, (_, i) => ({ name: `Artist ${i + 1}`, mentions: 30 - i, youtube: "https://www.youtube.com/@a" }));
is("hand in trends", (await call("/api/admin/trends", { method: "PUT", token: ADMIN, body: { trends: { week: "2026-W51", artists, lastRun: { week: "2026-W51" } }, suggestions: { week: "2026-W51", suggestions: [{ text: "x" }], hasRun: true } } })).status, 200);
const tr = await call("/api/trends?limit=5");
is("trends served", [tr.body?.week, tr.body?.artists?.length, tr.body?.artists?.[0]?.name], ["2026-W51", 5, "Artist 1"]);
is("suggestions served", (await call("/api/trends/suggestions")).body?.hasRun, true);
const before = await fetch(`${BASE}/api/admin/trends-db`, { headers: { authorization: `Bearer ${ADMIN}` } });
ok("history readable (404 before the first run)", [200, 404].includes(before.status));
const saved = before.ok ? new Uint8Array(await before.arrayBuffer()) : null;
is("store history", (await call("/api/admin/trends-db", { method: "PUT", token: ADMIN, raw: true, body: new Uint8Array([1, 2, 3]) })).status, 200);
const hist = await fetch(`${BASE}/api/admin/trends-db`, { headers: { authorization: `Bearer ${ADMIN}` } });
is("history round-trips", [...new Uint8Array(await hist.arrayBuffer())], [1, 2, 3]);
// Put the real history back, so running this never costs anyone their streaks.
if (saved) await call("/api/admin/trends-db", { method: "PUT", token: ADMIN, raw: true, body: saved });
is("manual run explains where it lives", (await call("/api/trends/run", { method: "POST", token })).body?.error, "not_here");

console.log("\n== deleting an account ==");
is("delete", (await call("/api/account", { method: "DELETE", token })).status, 200);
is("token dead", (await call("/api/me", { token })).status, 401);
is("login gone", (await call("/api/login", { method: "POST", body: { email, password: "a long enough password" } })).status, 401);
is("other account untouched", (await call("/api/me", { token: other.body.token })).status, 200);
await call("/api/account", { method: "DELETE", token: other.body.token });

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
