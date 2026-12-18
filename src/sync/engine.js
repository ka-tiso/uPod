// src/sync/engine.js
// One sync pass: what this device has that the account doesn't goes up,
// what the account has that this device doesn't comes down, and the
// playlists are merged both ways. Like a game save: sign in on a new
// phone and your songs, their lyrics and your playlists follow you.
//
// Everything platform-specific comes in through `device` (see
// device.js for the Capacitor version, and the fake one in
// upod-web/test/sync.test.mjs), so this file is the same code in the app
// and in the test that runs it against a real server.
//
// What the server holds, per song (keyed by its portable key — see
// portable.js):
//   audio/<key>   an MP3. MP3 files go up untouched; anything else is
//                 re-encoded to MP3 with its tags and cover, so whatever
//                 opens it later can play it.
//   lyrics/<key>  the .lrc (or plain) lyrics, gzipped.
// and one state document: the playlists, gzipped, plus the list of songs
// deleted on purpose so no device puts them back.
//
// Incremental by design. A ledger on the device remembers what it last
// sent or received for each song (file size + modified time, and a hash
// for lyrics), so a pass only moves what changed since the last one, and
// a pass cut short by a lost connection just carries on next time.

import { portableKey, signatureOf, needsTranscode, restorePath, playlistsToDoc, docToPlaylists, mergePlaylists } from "./portable.js";
import { sha256Hex, gzip, gunzip, toBase64, fromBase64 } from "./api.js";

const LEDGER_VERSION = 1;
export const emptyLedger = () => ({ v: LEDGER_VERSION, audio: {}, lyrics: {}, base: null, account: null });

const DEFAULTS = {
  // How much one pass may move before it stops and leaves the rest for
  // the next one, so a first sync of a big library doesn't hold the
  // phone's radio for an hour in one go.
  maxBytes: 400 * 1024 * 1024,
  maxMs: 15 * 60 * 1000,
  // A deletion only propagates if a handful of songs went missing. If a
  // big share of the library vanished at once, the likelier story is an
  // unmounted card or a revoked permission, not a person deleting music.
  maxDeletesPerPass: 10,
};

export async function runSync({ api, device, ledger: stored, onProgress = () => {}, options = {}, now = Date.now }) {
  const opts = { ...DEFAULTS, ...options };
  const started = now();
  const summary = { uploaded: 0, downloaded: 0, lyricsUp: 0, lyricsDown: 0, deleted: 0, playlists: "unchanged", quotaFull: false, partial: false, errors: [] };
  let budget = opts.maxBytes;
  const outOfTime = () => now() - started > opts.maxMs || budget <= 0;

  const me = await api.me();
  // A ledger belongs to one account. Signing in as someone else starts
  // from nothing rather than "deleting" their songs from the new account.
  let ledger = stored && stored.v === LEDGER_VERSION && stored.account === me.user.id ? stored : { ...emptyLedger(), account: me.user.id };
  const save = () => device.saveLedger(ledger);

  onProgress({ phase: "checking" });
  const manifest = await api.manifest();
  const server = { audio: new Map(), lyrics: new Map() };
  for (const it of manifest.items) server[it.kind]?.set(it.key, it);

  const state = await api.getState();
  let revision = state.revision || 0;
  const remoteDoc = await decodeDoc(state.doc);
  const gone = new Set([...(ledger.base?.gone || []), ...(remoteDoc?.gone || [])]);

  let library = (await device.listTracks()).filter((t) => t.relativePath);
  const local = new Map(library.map((t) => [portableKey(t.relativePath), t]));

  // --- deletions -------------------------------------------------------------
  const missing = Object.keys(ledger.audio).filter((k) => !local.has(k) && ledger.audio[k].here);
  if (missing.length && missing.length <= opts.maxDeletesPerPass) {
    for (const key of missing) {
      await api.deleteItem("audio", key).catch(() => {});
      await api.deleteItem("lyrics", key).catch(() => {});
      server.audio.delete(key);
      server.lyrics.delete(key);
      gone.add(key);
      delete ledger.audio[key];
      delete ledger.lyrics[key];
      summary.deleted++;
    }
    await save();
  } else if (missing.length) {
    summary.errors.push(`${missing.length} songs are missing from the music folder; not deleting them from your account in case the folder is just unavailable.`);
  }

  // --- songs up --------------------------------------------------------------
  const toUpload = [];
  for (const [key, track] of local) {
    const sig = signatureOf(track);
    const known = ledger.audio[key];
    const onServer = server.audio.get(key);
    if (gone.has(key)) {
      // Deleted elsewhere. A device that already had it leaves it alone;
      // a device that just got it fresh (no ledger entry) means someone
      // added it again on purpose.
      if (known) continue;
      gone.delete(key);
    }
    if (onServer && !known) {
      // Already in the account — uploaded by another device, or this one
      // before its ledger was cleared. Adopt it instead of sending it again.
      ledger.audio[key] = { sig, sha: onServer.sha256, here: true };
      continue;
    }
    if (!onServer || (known && known.sig !== sig)) toUpload.push([key, track, sig]);
    else if (known && !known.here) known.here = true;
  }
  // Newest first: what was added most recently is what someone is most
  // likely to reach for on the other device.
  toUpload.sort((a, b) => (b[1].mtime || b[1].addedAt || 0) - (a[1].mtime || a[1].addedAt || 0));
  await save();

  for (let i = 0; i < toUpload.length; i++) {
    if (outOfTime()) { summary.partial = true; break; }
    const [key, track, sig] = toUpload[i];
    onProgress({ phase: "uploading", done: i, total: toUpload.length, title: track.title || key });
    try {
      const bytes = needsTranscode(track.relativePath) ? await device.encodeMp3(track) : await device.readAudio(track);
      const sha = await sha256Hex(bytes);
      await api.putItem("audio", key, bytes, {
        sha256: sha,
        meta: { title: track.title || null, artist: track.artist || null, album: track.album || null, from: track.relativePath.split(".").pop().toLowerCase(), sig },
      });
      ledger.audio[key] = { sig, sha, here: true };
      server.audio.set(key, { key, sha256: sha, size: bytes.length });
      budget -= bytes.length;
      summary.uploaded++;
      await save();
    } catch (err) {
      if (err.code === "quota_exceeded") { summary.quotaFull = true; break; }
      if (err.code === "offline") throw err;
      summary.errors.push(`${track.title || key}: ${err.message}`);
    }
  }

  // --- lyrics up -------------------------------------------------------------
  for (const [key, track] of local) {
    if (outOfTime()) { summary.partial = true; break; }
    if (gone.has(key)) continue;
    const lyr = await device.readLyrics(track).catch(() => null);
    if (!lyr?.text) continue;
    const bytes = new TextEncoder().encode(lyr.text);
    const sha = await sha256Hex(bytes);
    if (ledger.lyrics[key] === sha) continue;
    try {
      await api.putItem("lyrics", key, await gzip(bytes), { meta: { synced: !!lyr.synced, sha } });
      ledger.lyrics[key] = sha;
      server.lyrics.set(key, { key });
      summary.lyricsUp++;
      await save();
    } catch (err) {
      if (err.code === "quota_exceeded") { summary.quotaFull = true; break; }
      if (err.code === "offline") throw err;
    }
  }

  // --- songs down ------------------------------------------------------------
  const toDownload = [...server.audio.keys()].filter((k) => !local.has(k) && !gone.has(k));
  const arrived = [];
  for (let i = 0; i < toDownload.length; i++) {
    if (outOfTime()) { summary.partial = true; break; }
    const key = toDownload[i];
    const item = server.audio.get(key);
    onProgress({ phase: "downloading", done: i, total: toDownload.length, title: item.meta?.title || key });
    try {
      const bytes = await api.getItem("audio", key);
      const path = restorePath(key);
      await device.writeSong(path, bytes);
      if (server.lyrics.has(key)) {
        const text = new TextDecoder().decode(await gunzip(await api.getItem("lyrics", key)));
        await device.writeLyrics(path, text);
        ledger.lyrics[key] = await sha256Hex(new TextEncoder().encode(text));
      }
      arrived.push(path);
      budget -= bytes.length;
      summary.downloaded++;
    } catch (err) {
      if (err.code === "offline") throw err;
      summary.errors.push(`${item.meta?.title || key}: ${err.message}`);
    }
  }
  if (arrived.length) {
    const added = await device.ingest(arrived);
    for (const t of added) {
      const key = portableKey(t.relativePath);
      ledger.audio[key] = { sig: signatureOf(t), sha: server.audio.get(key)?.sha256 || null, here: true };
      local.set(key, t);
    }
    library = (await device.listTracks()).filter((t) => t.relativePath);
    await save();
  }

  // --- lyrics down, for songs this device already had -----------------------
  for (const [key, track] of local) {
    if (outOfTime()) break;
    if (!server.lyrics.has(key) || ledger.lyrics[key]) continue;
    const mine = await device.readLyrics(track).catch(() => null);
    if (mine?.text) continue;
    try {
      const text = new TextDecoder().decode(await gunzip(await api.getItem("lyrics", key)));
      await device.writeLyrics(track.relativePath, text);
      ledger.lyrics[key] = await sha256Hex(new TextEncoder().encode(text));
      summary.lyricsDown++;
    } catch (err) {
      if (err.code === "offline") throw err;
    }
  }
  await save();

  // --- playlists, both ways -------------------------------------------------
  onProgress({ phase: "playlists" });
  const base = ledger.base;
  const localDoc = playlistsToDoc(await device.getPlaylists(), library, base);
  let remote = remoteDoc;
  for (let attempt = 0; attempt < 3; attempt++) {
    const merged = mergePlaylists(base?.playlists || [], localDoc, remote?.playlists || []);
    const doc = { v: 1, playlists: merged, gone: [...gone].sort() };
    if (!sameDoc(doc, remote)) {
      try {
        const r = await api.putState(await encodeDoc(doc), revision);
        revision = r.revision;
      } catch (err) {
        if (err.code !== "conflict") throw err;
        // Another device saved in between. Merge against its copy and go again.
        revision = err.payload.revision;
        remote = await decodeDoc(err.payload.doc);
        continue;
      }
    }
    if (!sameDoc(doc, { playlists: localDoc, gone: doc.gone })) {
      await device.setPlaylists(docToPlaylists(merged, library));
      summary.playlists = "updated";
    } else if (!sameDoc(doc, remote)) {
      summary.playlists = "sent";
    }
    ledger.base = doc;
    break;
  }
  await save();

  summary.usedBytes = manifest.usedBytes;
  summary.quotaBytes = manifest.quotaBytes;
  onProgress({ phase: "done" });
  return summary;
}

// The state document travels gzipped inside its JSON envelope, so it is
// small on the server and still opens with any gzip reader.
export async function encodeDoc(doc) {
  const raw = new TextEncoder().encode(JSON.stringify(doc));
  return { v: 1, enc: "gzip+base64", data: toBase64(await gzip(raw)) };
}
export async function decodeDoc(envelope) {
  if (!envelope) return null;
  if (envelope.enc !== "gzip+base64") return envelope.playlists ? envelope : null;
  return JSON.parse(new TextDecoder().decode(await gunzip(fromBase64(envelope.data))));
}

function sameDoc(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(a.playlists) === JSON.stringify(b.playlists) && JSON.stringify(a.gone || []) === JSON.stringify(b.gone || []);
}
