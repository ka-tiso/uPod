// src/sync/portable.js
// The parts of sync that have to mean the same thing on every device.
//
// A track's id in this app is `${relativePath}-${size}-${mtime}` (see
// parseNativeTrackDescriptor), which is right for one device and useless
// across two: a restored copy has a new mtime, and if it was re-encoded
// to MP3 on the way, a new size and extension too. So everything that
// leaves the device is keyed by the track's *portable key* instead — its
// path inside the music folder without the extension. "Albums/Ada
// Renn/Copper Sky.flac" on the phone and "Albums/Ada Renn/Copper
// Sky.mp3" on the new phone are the same song.
//
// Nothing in here touches the network, the filesystem or React, so it
// runs the same in the app and in the Node test that drives a real
// server (upod-web/test/sync.test.mjs).

export function portableKey(relativePath) {
  if (!relativePath) return null;
  const clean = String(relativePath).normalize("NFC").replace(/\\/g, "/").replace(/^\/+/, "");
  const dot = clean.lastIndexOf(".");
  const slash = clean.lastIndexOf("/");
  return dot > slash + 1 ? clean.slice(0, dot) : clean;
}

// What changed about a local file since we last saw it. Size and mtime
// are what the scanner already has, so this costs nothing to compute.
export function signatureOf(track) {
  return `${track.size ?? track.sizeBytes ?? 0}-${track.mtime ?? track.addedAt ?? 0}`;
}

export const extOf = (relativePath) => String(relativePath || "").split(".").pop().toLowerCase();

// MP3 is the one format every device and every player opens, so it is
// what the server holds. A file that is already MP3 goes up untouched —
// re-encoding it would only lose quality. Everything else (FLAC, M4A,
// OGG, Opus) is decoded and re-encoded to MP3 first.
export const needsTranscode = (relativePath) => extOf(relativePath) !== "mp3";

// Where a restored song lands: its original folder and name, as .mp3.
export const restorePath = (key) => `${key}.mp3`;

// --- playlists ------------------------------------------------------------------

// The state document's playlists, in portable form:
//   { id, name, effectId, tracks: [portableKey, ...] }
// Local playlists hold track ids, which are mapped through the library.
//
// `base` is the document as it stood after the last successful sync.
// Its job here: a playlist entry whose song this device doesn't have yet
// (still downloading, or skipped for space) can't be represented by a
// local track id, and must not be dropped on the way back up — or the
// next upload would delete it from every other device too.
export function playlistsToDoc(playlists, library, base = null) {
  const keyById = new Map();
  for (const t of library) if (t.relativePath) keyById.set(t.id, portableKey(t.relativePath));
  const localKeys = new Set(keyById.values());
  const baseById = new Map((base?.playlists || []).map((p) => [p.id, p]));

  return playlists.map((p) => {
    const tracks = p.trackIds.map((id) => keyById.get(id)).filter(Boolean);
    const kept = new Set(tracks);
    // Entries for songs this device doesn't have, carried over in place.
    const prior = baseById.get(p.id)?.tracks || [];
    const out = [];
    let i = 0;
    for (const k of prior) {
      if (!localKeys.has(k) && !kept.has(k)) out.push({ k, after: i });
      else if (kept.has(k)) i++;
    }
    const merged = [...tracks];
    for (const { k, after } of out.reverse()) merged.splice(Math.min(after, merged.length), 0, k);
    return { id: p.id, name: p.name, effectId: p.effectId ?? null, tracks: dedupe(merged) };
  });
}

// Back to local playlists: portable keys → this device's track ids.
// Keys with no local track are left out of the local copy (they stay in
// the document; see playlistsToDoc).
export function docToPlaylists(docPlaylists, library) {
  const idByKey = new Map();
  for (const t of library) if (t.relativePath) idByKey.set(portableKey(t.relativePath), t.id);
  return docPlaylists.map((p) => ({
    id: p.id,
    name: p.name,
    effectId: p.effectId ?? null,
    trackIds: dedupe(p.tracks.map((k) => idByKey.get(k)).filter(Boolean)),
  }));
}

// Three-way merge, the way a game save that two consoles touched is
// reconciled: compare each side against the last copy both agreed on.
//   - changed on one side only → that side wins (including a delete)
//   - changed on both          → keep this device's order, then add any
//                                songs the other side added
//   - new on either side       → kept
export function mergePlaylists(base = [], local = [], remote = []) {
  const B = new Map(base.map((p) => [p.id, p]));
  const L = new Map(local.map((p) => [p.id, p]));
  const R = new Map(remote.map((p) => [p.id, p]));
  const order = dedupe([...local.map((p) => p.id), ...remote.map((p) => p.id)]);
  const out = [];
  for (const id of order) {
    const b = B.get(id), l = L.get(id), r = R.get(id);
    const lChanged = !same(b, l), rChanged = !same(b, r);
    if (!lChanged && !rChanged) { if (l) out.push(l); continue; }
    if (lChanged && !rChanged) { if (l) out.push(l); continue; }
    if (!lChanged && rChanged) { if (r) out.push(r); continue; }
    // Both moved. A delete loses to an edit: an edit is the more recent
    // intent to keep the thing.
    if (!l) { out.push(r); continue; }
    if (!r) { out.push(l); continue; }
    const was = new Set(b?.tracks || []);
    // Drop what the other side removed, then add what it added.
    const tracks = l.tracks.filter((k) => !(was.has(k) && !r.tracks.includes(k)));
    for (const k of r.tracks) if (!was.has(k) && !tracks.includes(k)) tracks.push(k);
    out.push({ ...l, name: l.name !== b?.name ? l.name : r.name, tracks });
  }
  return out;
}

function same(a, b) {
  if (!a || !b) return a === b;
  return a.name === b.name && (a.effectId ?? null) === (b.effectId ?? null) &&
    a.tracks.length === b.tracks.length && a.tracks.every((k, i) => k === b.tracks[i]);
}

function dedupe(list) {
  return [...new Set(list)];
}
