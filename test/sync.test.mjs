// test/sync.test.mjs
//
// The app's sync engine (src/sync/engine.js), run against a real server
// with two pretend phones. Phone A has a library; phone B is new. After
// both sync, B must have A's songs (as playable MP3s), A's lyrics and
// A's playlists — and a second pass must move nothing.
//
// It lives here, on the app branches, because it imports the real engine
// from src/sync. The server it talks to is not on these branches, so it
// has to be told where one is, by one of two env vars:
//
//   UPOD_TEST_BASE=https://…      an already-running server: the Node
//                                 one, the Worker under `wrangler dev`,
//                                 or the deployed Worker.
//   UPOD_SERVER=/path/server.mjs  the Node server to spawn for the run
//                                 (upod-web/server/server.mjs on main).
//
// With neither it skips, loudly, rather than passing on nothing.
//
//   node --test test/sync.test.mjs

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { runSync } from "../src/sync/engine.js";
import { createApi } from "../src/sync/api.js";
import { portableKey, mergePlaylists } from "../src/sync/portable.js";

const SERVER = process.env.UPOD_SERVER || "";

if (!process.env.UPOD_TEST_BASE && !SERVER) {
  console.log(
    "SKIP sync.test.mjs: no server to test against.\n" +
      "  Set UPOD_TEST_BASE to a running server (the deployed Worker, or\n" +
      "  `wrangler dev` in upod-web/worker), or UPOD_SERVER to the path of\n" +
      "  upod-web/server/server.mjs to have this test start one itself.",
  );
  process.exit(0);
}

let pass = 0;
let fail = 0;
const is = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; console.log(`  FAIL ${name}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); }
};
const ok = (name, cond, detail = "") => { if (cond) pass++; else { fail++; console.log(`  FAIL ${name} ${detail}`); } };

// --- a pretend phone ----------------------------------------------------------
// Files live in a Map. "Encoding" a non-MP3 produces a fake MP3 (starts
// with an ID3 tag, like the real encoder's output) so the test can tell
// what went over the wire.
let clock = 1_000_000;
function phone(name, files = {}, lyrics = {}) {
  const fs = new Map(Object.entries(files).map(([p, body]) => [p, { bytes: new TextEncoder().encode(body), mtime: clock++ }]));
  const lrc = new Map(Object.entries(lyrics));
  let ingested = [];
  let playlists = [{ id: "pl-favorites", name: "Favourite Tunes", effectId: null, trackIds: [] }];
  let ledger = null;
  const track = (path) => {
    const f = fs.get(path);
    return { id: `${path}-${f.bytes.length}-${f.mtime}`, relativePath: path, title: path.split("/").pop().replace(/\.\w+$/, ""), artist: "Test", size: f.bytes.length, mtime: f.mtime };
  };
  const device = {
    name,
    fs, lrc,
    get ingested() { return ingested; },
    get playlists() { return playlists; },
    set playlists(p) { playlists = p; },
    listTracks: async () => [...fs.keys()].filter((p) => /\.(mp3|flac|m4a|ogg|opus)$/.test(p)).map(track),
    readAudio: async (t) => fs.get(t.relativePath).bytes,
    encodeMp3: async (t) => new TextEncoder().encode(`ID3fake-mp3-of:${new TextDecoder().decode(fs.get(t.relativePath).bytes)}`),
    readLyrics: async (t) => (lrc.has(t.relativePath) ? { text: lrc.get(t.relativePath), synced: lrc.get(t.relativePath).startsWith("[") } : null),
    writeSong: async (path, bytes) => { fs.set(path, { bytes, mtime: clock++ }); },
    writeLyrics: async (songPath, text) => { lrc.set(songPath, text); },
    ingest: async (paths) => { ingested = ingested.concat(paths); return paths.map(track); },
    getPlaylists: async () => playlists,
    setPlaylists: async (p) => { playlists = p; },
    saveLedger: async (l) => { ledger = JSON.parse(JSON.stringify(l)); },
    get ledger() { return ledger; },
  };
  return device;
}
const idOf = (dev, path) => {
  const f = dev.fs.get(path);
  return `${path}-${f.bytes.length}-${f.mtime}`;
};
const sync = (dev, api, options) => runSync({ api, device: dev, ledger: dev.ledger, options });

// --- the server ---------------------------------------------------------------
// An already-running server if UPOD_TEST_BASE names one (the deployed
// Worker, or `wrangler dev` — see upod-web/worker/README.md); otherwise
// the Node server at UPOD_SERVER, started here and stopped at the end.
const dataDir = await mkdtemp(join(tmpdir(), "upod-sync-test-"));
const PORT = 9200 + Math.floor(Math.random() * 400);
const BASE = process.env.UPOD_TEST_BASE || `http://127.0.0.1:${PORT}`;
const child = process.env.UPOD_TEST_BASE
  ? { kill() {} }
  : spawn(process.execPath, [SERVER, "--port", String(PORT), "--data", dataDir, "--no-auto-trends", "--no-trends"], { stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
child.stdout?.on("data", (d) => (serverLog += d));
child.stderr?.on("data", (d) => (serverLog += d));
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${BASE}/api/me`)).status === 401) break; } catch { /* starting */ }
  await new Promise((r) => setTimeout(r, 100));
}

try {
  console.log("\n== portable keys and merging ==");
  is("extension dropped", portableKey("Albums/Ada Renn/Copper Sky.flac"), "Albums/Ada Renn/Copper Sky");
  is("same song, new format, same key", portableKey("Albums/Ada Renn/Copper Sky.mp3"), portableKey("Albums/Ada Renn/Copper Sky.flac"));
  is("dots in folder names survive", portableKey("Vol. 2/Track"), "Vol. 2/Track");
  const b = [{ id: "p", name: "Mix", tracks: ["a", "b", "c"] }];
  is("one side changed wins", mergePlaylists(b, [{ id: "p", name: "Mix", tracks: ["a", "b", "c", "d"] }], b)[0].tracks, ["a", "b", "c", "d"]);
  is("both changed: removals and additions from each side",
    mergePlaylists(b, [{ id: "p", name: "Mix", tracks: ["a", "c", "d"] }], [{ id: "p", name: "Mix", tracks: ["a", "b", "c", "e"] }])[0].tracks, ["a", "c", "d", "e"]);
  is("deleted on one side, untouched on the other: gone", mergePlaylists(b, [], b), []);
  is("new on both sides: both kept", mergePlaylists([], [{ id: "x", name: "X", tracks: [] }], [{ id: "y", name: "Y", tracks: [] }]).map((p) => p.id), ["x", "y"]);

  // One account, two phones.
  const reg = await (await fetch(`${BASE}/api/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `sync-${Date.now()}@example.com`, password: "a long enough password" }) })).json();
  const api = createApi({ server: BASE, getToken: () => reg.token });

  const A = phone("A", {
    "Ada Renn/Copper Sky.mp3": "mp3-bytes-copper",
    "Lowfield/Night Bus Home.flac": "flac-bytes-night-bus",
    "Mira Sol/Needle Drop.m4a": "m4a-bytes-needle",
  }, {
    "Ada Renn/Copper Sky.mp3": "[00:01.00]Copper sky over the yard\n[00:05.00]second line",
  });
  A.playlists = [
    { id: "pl-favorites", name: "Favourite Tunes", effectId: null, trackIds: [idOf(A, "Lowfield/Night Bus Home.flac")] },
    { id: "pl-user-1", name: "Late shift", effectId: null, trackIds: [idOf(A, "Mira Sol/Needle Drop.m4a"), idOf(A, "Ada Renn/Copper Sky.mp3")] },
  ];

  console.log("\n== phone A, first sync: everything goes up ==");
  const a1 = await sync(A, api);
  is("three songs uploaded", a1.uploaded, 3);
  is("one lyrics file uploaded", a1.lyricsUp, 1);
  is("playlists sent", a1.playlists, "sent");
  const m1 = await api.manifest();
  const audio = Object.fromEntries(m1.items.filter((i) => i.kind === "audio").map((i) => [i.key, i]));
  ok("keyed by portable key", !!audio["Lowfield/Night Bus Home"] && !!audio["Ada Renn/Copper Sky"]);
  const flacCopy = new TextDecoder().decode(await api.getItem("audio", "Lowfield/Night Bus Home"));
  ok("a FLAC is stored as an MP3", flacCopy.startsWith("ID3"), flacCopy);
  is("an MP3 is stored untouched", new TextDecoder().decode(await api.getItem("audio", "Ada Renn/Copper Sky")), "mp3-bytes-copper");
  const storedLyrics = gunzipSync(await api.getItem("lyrics", "Ada Renn/Copper Sky")).toString("utf8");
  ok("lyrics stored gzipped, readable by plain gunzip", storedLyrics.startsWith("[00:01.00]Copper sky"));
  const state = await api.getState();
  is("state document is gzipped", state.doc.enc, "gzip+base64");
  const plain = JSON.parse(gunzipSync(Buffer.from(state.doc.data, "base64")).toString("utf8"));
  is("…and holds the playlists by portable key", plain.playlists.find((p) => p.id === "pl-user-1").tracks, ["Mira Sol/Needle Drop", "Ada Renn/Copper Sky"]);

  console.log("\n== phone A, second sync: nothing to do ==");
  const a2 = await sync(A, api);
  is("nothing re-uploaded", [a2.uploaded, a2.lyricsUp, a2.downloaded], [0, 0, 0]);
  is("playlists unchanged", a2.playlists, "unchanged");

  console.log("\n== phone B signs in: a restore ==");
  const B = phone("B");
  const b1 = await sync(B, api);
  is("three songs downloaded", b1.downloaded, 3);
  is("restored as MP3 under the same names", [...B.fs.keys()].sort(), ["Ada Renn/Copper Sky.mp3", "Lowfield/Night Bus Home.mp3", "Mira Sol/Needle Drop.mp3"]);
  is("lyrics written beside the song for karaoke", B.lrc.get("Ada Renn/Copper Sky.mp3"), "[00:01.00]Copper sky over the yard\n[00:05.00]second line");
  is("handed to the library", B.ingested.length, 3);
  const late = B.playlists.find((p) => p.id === "pl-user-1");
  ok("playlist arrived", !!late);
  is("…pointing at B's own copies, in order", late?.trackIds, [idOf(B, "Mira Sol/Needle Drop.mp3"), idOf(B, "Ada Renn/Copper Sky.mp3")]);
  is("favourites arrived", B.playlists.find((p) => p.id === "pl-favorites").trackIds, [idOf(B, "Lowfield/Night Bus Home.mp3")]);
  is("B uploads nothing back", b1.uploaded, 0);
  const b2 = await sync(B, api);
  is("B's second pass moves nothing", [b2.uploaded, b2.downloaded, b2.lyricsUp], [0, 0, 0]);

  console.log("\n== both phones change things ==");
  B.fs.set("Kofi Ansah/Blacktop.ogg", { bytes: new TextEncoder().encode("ogg-blacktop"), mtime: clock++ });
  B.playlists = B.playlists.map((p) => (p.id === "pl-user-1" ? { ...p, trackIds: [...p.trackIds, idOf(B, "Kofi Ansah/Blacktop.ogg")] } : p));
  A.playlists = A.playlists.map((p) => (p.id === "pl-user-1" ? { ...p, trackIds: p.trackIds.filter((id) => id !== idOf(A, "Ada Renn/Copper Sky.mp3")) } : p));
  A.lrc.set("Lowfield/Night Bus Home.flac", "Night bus home, plain lyrics");
  const b3 = await sync(B, api);
  is("B's new song goes up", b3.uploaded, 1);
  const a3 = await sync(A, api);
  is("A gets B's new song", a3.downloaded, 1);
  is("A's new lyrics go up", a3.lyricsUp, 1);
  const aLate = A.playlists.find((p) => p.id === "pl-user-1").trackIds;
  is("A's playlist: A's removal and B's addition both kept", aLate, [idOf(A, "Mira Sol/Needle Drop.m4a"), idOf(A, "Kofi Ansah/Blacktop.mp3")]);
  const b4 = await sync(B, api);
  is("B picks up the merged playlist", B.playlists.find((p) => p.id === "pl-user-1").trackIds, [idOf(B, "Mira Sol/Needle Drop.mp3"), idOf(B, "Kofi Ansah/Blacktop.ogg")]);
  is("B gets A's new lyrics beside its copy", B.lrc.get("Lowfield/Night Bus Home.mp3"), "Night bus home, plain lyrics");
  is("…counted as a lyrics download", b4.lyricsDown, 1);

  console.log("\n== a deliberate delete stays deleted ==");
  A.fs.delete("Mira Sol/Needle Drop.m4a");
  A.playlists = A.playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((id) => !id.startsWith("Mira Sol/")) }));
  const a4 = await sync(A, api);
  is("deleted from the account", a4.deleted, 1);
  const keys = (await api.manifest()).items.filter((i) => i.kind === "audio").map((i) => i.key);
  ok("…and gone from the server", !keys.includes("Mira Sol/Needle Drop"), JSON.stringify(keys));
  const b5 = await sync(B, api);
  is("B, which still has it, doesn't put it back", b5.uploaded, 0);
  const C = phone("C");
  const c1 = await sync(C, api);
  ok("a new phone doesn't get the deleted song", ![...C.fs.keys()].some((p) => p.startsWith("Mira Sol/")), JSON.stringify([...C.fs.keys()]));
  is("…but gets the rest", c1.downloaded, 3);

  console.log("\n== a vanished folder doesn't wipe the account ==");
  const before = (await api.manifest()).items.length;
  const empty = phone("A-again");
  empty.saveLedger(A.ledger);
  const gone = await runSync({ api, device: { ...empty, listTracks: async () => [] }, ledger: A.ledger, options: { maxDeletesPerPass: 2 } }).catch((e) => ({ error: e.message }));
  is("nothing deleted", gone.deleted, 0);
  ok("…and says why", (gone.errors || []).some((e) => e.includes("missing")), JSON.stringify(gone));
  is("server untouched", (await api.manifest()).items.length, before);

  console.log("\n== a full account stops cleanly ==");
  const D = phone("D", { "Big/Song.mp3": "x" });
  const fullApi = { ...api, putItem: async () => { throw Object.assign(new Error("full"), { code: "quota_exceeded" }); } };
  const d1 = await runSync({ api: fullApi, device: D, ledger: null });
  is("reports the account is full", d1.quotaFull, true);
} finally {
  child.kill("SIGTERM");
  await rm(dataDir, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail) console.log("--- server log ---\n" + serverLog.slice(-2000));
process.exit(fail ? 1 : 0);
