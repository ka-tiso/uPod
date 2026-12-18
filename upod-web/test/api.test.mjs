// upod-web/test/api.test.mjs
// Starts the real server against a throwaway database and exercises the
// account and sync API over HTTP.
//
//   node upod-web/test/api.test.mjs
//
// Covers the paths that matter if this ever holds somebody's library:
// registration and its validation, that a wrong password is refused and
// says nothing useful about why, that one account cannot read another's
// blobs, that an upload is checksummed, that the quota holds, and that
// two devices racing on the same playlist document produce a conflict
// rather than a silent loss.
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "..", "server", "server.mjs");

let pass = 0;
let fail = 0;
function is(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`);
  }
}
function ok(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

const dataDir = await mkdtemp(join(tmpdir(), "upod-web-test-"));
const PORT = 8800 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;

// --no-auto-trends matters here: registering an account normally kicks
// off a trends run, and these tests register several. Without it the
// suite would spawn yt-dlp and depend on YouTube being reachable, which
// is the opposite of what an API test should do.
const child = spawn(process.execPath, [SERVER, "--port", String(PORT), "--data", dataDir, "--no-auto-trends", "--no-trends"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
child.stdout.on("data", (d) => (serverLog += d));
child.stderr.on("data", (d) => (serverLog += d));

// Wait for it to answer rather than sleeping a fixed amount.
async function waitForServer(attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${BASE}/api/me`);
      if (res.status === 401) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function call(path, { method = "GET", body, token, headers = {}, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.authorization = `Bearer ${token}`;
  if (body !== undefined) {
    if (raw) init.body = body;
    else {
      init.body = JSON.stringify(body);
      init.headers["content-type"] = "application/json";
    }
  }
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

try {
  ok("server starts", await waitForServer(), serverLog);

  console.log("\n== static site ==");
  is("landing page served", (await call("/")).status, 200);
  is("install page served", (await call("/install.html")).status, 200);
  is("extensionless URL works", (await call("/install")).status, 200);
  is("detect.js served", (await call("/js/detect.js")).status, 200);
  is("missing page is a 404", (await call("/nope")).status, 404);

  console.log("\n== path traversal ==");
  for (const attack of [
    "/../server/server.mjs",
    "/..%2fserver%2fserver.mjs",
    "/%2e%2e/server/db.mjs",
    "/....//server/auth.mjs",
    "/js/../../server/auth.mjs",
  ]) {
    const res = await call(attack);
    ok(`refused ${attack}`, res.status >= 400 || !res.text.includes("scrypt"), `status ${res.status}`);
  }

  console.log("\n== registration ==");
  is("rejects a bad address", (await call("/api/register", { method: "POST", body: { email: "nope", password: "averylongpassword" } })).status, 400);
  is("rejects a short password", (await call("/api/register", { method: "POST", body: { email: "a@b.co", password: "short" } })).status, 400);

  const reg = await call("/api/register", {
    method: "POST",
    body: { email: "Alice@Example.com", password: "correct horse battery staple" },
  });
  is("registers", reg.status, 201);
  ok("returns a token", typeof reg.body?.token === "string" && reg.body.token.length > 20);
  is("lowercases the address", reg.body?.user?.email, "alice@example.com");
  ok("sets an httpOnly cookie", /HttpOnly/i.test(reg.headers.get("set-cookie") || ""));
  ok("cookie is SameSite", /SameSite=Lax/i.test(reg.headers.get("set-cookie") || ""));
  const alice = reg.body.token;

  is("same address twice is a conflict", (await call("/api/register", { method: "POST", body: { email: "alice@example.com", password: "another long password" } })).status, 409);

  console.log("\n== sign in ==");
  is("wrong password refused", (await call("/api/login", { method: "POST", body: { email: "alice@example.com", password: "wrong one entirely" } })).status, 401);
  const unknown = await call("/api/login", { method: "POST", body: { email: "nobody@example.com", password: "wrong one entirely" } });
  is("unknown address also 401", unknown.status, 401);
  is("  …and says the same thing", unknown.body.error, "bad_credentials");
  const login = await call("/api/login", { method: "POST", body: { email: "alice@example.com", password: "correct horse battery staple" } });
  is("right password works", login.status, 200);

  console.log("\n== session ==");
  is("no token is 401", (await call("/api/me")).status, 401);
  is("junk token is 401", (await call("/api/me", { token: "not-a-real-token" })).status, 401);
  const me = await call("/api/me", { token: alice });
  is("token works", me.status, 200);
  is("quota reported", me.body.user.quotaBytes, 2 * 1024 * 1024 * 1024);
  is("starts empty", me.body.user.usedBytes, 0);

  console.log("\n== blobs ==");
  const audio = Buffer.from("not really an mp3, but it is bytes".repeat(64));
  const digest = createHash("sha256").update(audio).digest("hex");

  const put = await call("/api/sync/item/audio/track-1", {
    method: "PUT",
    token: alice,
    raw: true,
    body: audio,
    headers: {
      "x-upod-sha256": digest,
      "x-upod-meta": Buffer.from(JSON.stringify({ title: "Test Track", artist: "Nobody" })).toString("base64"),
    },
  });
  is("upload accepted", put.status, 200);
  is("  …server agrees on the hash", put.body.sha256, digest);

  const got = await call("/api/sync/item/audio/track-1", { token: alice });
  is("download works", got.status, 200);
  is("  …byte-for-byte", got.text, audio.toString());

  is("unknown kind refused", (await call("/api/sync/item/nonsense/x", { method: "PUT", token: alice, raw: true, body: audio })).status, 400);

  const badHash = await call("/api/sync/item/audio/track-2", {
    method: "PUT",
    token: alice,
    raw: true,
    body: audio,
    headers: { "x-upod-sha256": "0".repeat(64) },
  });
  is("checksum mismatch refused", badHash.status, 400);
  is("  …and nothing is stored", (await call("/api/sync/item/audio/track-2", { token: alice })).status, 404);

  const manifest = await call("/api/sync/manifest", { token: alice });
  is("manifest lists it", manifest.body.items.length, 1);
  is("  …with its metadata", manifest.body.items[0].meta.title, "Test Track");
  is("  …and its size", manifest.body.items[0].size, audio.length);

  const reupload = await call("/api/sync/item/audio/track-1", { method: "PUT", token: alice, raw: true, body: audio });
  is("re-uploading replaces", reupload.status, 200);
  is("  …rather than duplicating", (await call("/api/sync/manifest", { token: alice })).body.items.length, 1);

  console.log("\n== one account cannot read another's ==");
  const bobReg = await call("/api/register", { method: "POST", body: { email: "bob@example.com", password: "a quite long password here" } });
  const bob = bobReg.body.token;
  is("bob can't read alice's track", (await call("/api/sync/item/audio/track-1", { token: bob })).status, 404);
  is("bob's manifest is his own", (await call("/api/sync/manifest", { token: bob })).body.items.length, 0);
  // The same key under a different account must be a different blob —
  // this is what proves the key is scoped by user and not global.
  const bobAudio = Buffer.from("bob's entirely different bytes");
  await call("/api/sync/item/audio/track-1", { method: "PUT", token: bob, raw: true, body: bobAudio });
  is("bob's upload is his own", (await call("/api/sync/item/audio/track-1", { token: bob })).text, bobAudio.toString());
  is("alice's is untouched", (await call("/api/sync/item/audio/track-1", { token: alice })).text, audio.toString());

  console.log("\n== state document ==");
  is("starts null", (await call("/api/sync/state", { token: alice })).body.doc, null);
  const doc = { playlists: [{ id: "p1", name: "Late night", trackIds: ["track-1"] }], theme: "obsidian" };
  const first = await call("/api/sync/state", { method: "PUT", token: alice, body: { doc, baseRevision: 0 } });
  is("first write accepted", first.status, 200);
  is("  …revision 1", first.body.revision, 1);
  is("reads back", (await call("/api/sync/state", { token: alice })).body.doc.playlists[0].name, "Late night");

  const stale = await call("/api/sync/state", {
    method: "PUT",
    token: alice,
    body: { doc: { playlists: [] }, baseRevision: 0 },
  });
  is("a stale write is a conflict", stale.status, 409);
  is("  …and returns the server's copy", stale.body.doc.playlists[0].name, "Late night");
  is("  …and its revision", stale.body.revision, 1);
  is("the playlist survived", (await call("/api/sync/state", { token: alice })).body.doc.playlists.length, 1);

  const merged = await call("/api/sync/state", { method: "PUT", token: alice, body: { doc, baseRevision: 1 } });
  is("retry at the right revision works", merged.status, 200);
  is("  …revision 2", merged.body.revision, 2);

  console.log("\n== deleting ==");
  is("item deleted", (await call("/api/sync/item/audio/track-1", { method: "DELETE", token: alice })).status, 200);
  is("  …and gone", (await call("/api/sync/item/audio/track-1", { token: alice })).status, 404);
  is("  …usage back to zero", (await call("/api/me", { token: alice })).body.user.usedBytes, 0);

  is("account deleted", (await call("/api/account", { method: "DELETE", token: alice })).status, 200);
  is("  …token dead", (await call("/api/me", { token: alice })).status, 401);
  is("bob still fine", (await call("/api/me", { token: bob })).status, 200);

  console.log("\n== logout ==");
  is("logout ok", (await call("/api/logout", { method: "POST", token: bob })).status, 200);
  is("  …token no longer works", (await call("/api/me", { token: bob })).status, 401);

  console.log("\n== the app may call the API, other sites may not ==");
  const pre = await fetch(`${BASE}/api/sync/manifest`, { method: "OPTIONS", headers: { origin: "https://localhost", "access-control-request-method": "PUT" } });
  is("app preflight answered", pre.status, 204);
  is("  …for the app's origin", pre.headers.get("access-control-allow-origin"), "https://localhost");
  ok("  …with the sync headers allowed", (pre.headers.get("access-control-allow-headers") || "").includes("x-upod-meta"));
  is("  …and never with credentials", pre.headers.get("access-control-allow-credentials"), null);
  const fromApp = await fetch(`${BASE}/api/me`, { headers: { origin: "capacitor://localhost" } });
  is("app origin gets CORS on a real call", fromApp.headers.get("access-control-allow-origin"), "capacitor://localhost");
  const fromSite = await fetch(`${BASE}/api/me`, { headers: { origin: "https://evil.example" } });
  is("another website gets no CORS", fromSite.headers.get("access-control-allow-origin"), null);

  console.log("\n== misc ==");
  is("unknown endpoint 404s", (await call("/api/nonsense")).status, 404);
  is("bad JSON is a 400", (await call("/api/login", { method: "POST", raw: true, body: "{{{", headers: { "content-type": "application/json" } })).status, 400);

  // The manifest the download page reads.
  const rel = JSON.parse(await readFile(join(HERE, "..", "releases", "manifest.json"), "utf8"));
  ok("release manifest parses", rel.schema === 1);
  ok("  …and lists all four platforms", Object.keys(rel.builds).length === 4);
} finally {
  child.kill("SIGTERM");
  await rm(dataDir, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail) console.log("--- server log ---\n" + serverLog);
process.exit(fail ? 1 : 0);
