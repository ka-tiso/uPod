// src/sync/device.js
// The engine's view of this phone: the library the player already has,
// the music folder on disk, the lyrics caches, and the playlists. See
// engine.js for what each call is for; the fake in
// upod-web/test/sync.test.mjs implements the same shape.

import { Filesystem, Directory } from "@capacitor/filesystem";
import { getMusicFolderPath } from "../audio/nativeFolder";
import { readSidecarLyrics } from "../audio/sidecarLyrics";
import { loadAnyCachedLyrics } from "../online/lyrics";
import { buildId3v2, concat } from "./id3.js";
import { toBase64, fromBase64 } from "./api.js";

// The phone's shared storage, as the downloader reports absolute paths
// (see relativePathFromAbsolute in nativeFolder.js).
const STORAGE_ROOT = "/storage/emulated/0";
// 192 kbps: transparent for nearly everyone on phone speakers and
// earbuds, and about 1.4 MB a minute against a 2 GB allowance.
const KBPS = 192;
const CHUNK = 3 * 1024 * 1024;

export function createDevice({ getLibrary, getPlaylists, setPlaylists, ingestDownloadedFiles, ledgerKey }) {
  // Songs this pass just restored. The player's library only shows them
  // after React re-renders, which is after the pass wants to map them
  // into playlists — so they're listed from here until it catches up.
  const arrived = new Map();
  return {
    listTracks: async () => {
      const lib = getLibrary().filter((t) => t.native && t.relativePath);
      const ids = new Set(lib.map((t) => t.id));
      for (const id of [...arrived.keys()]) if (ids.has(id)) arrived.delete(id);
      return [...lib, ...arrived.values()];
    },

    readAudio: async (track) => {
      const { data } = await Filesystem.readFile({ path: `${track.folderPath}/${track.relativePath}`, directory: Directory.ExternalStorage });
      return fromBase64(data);
    },

    encodeMp3: async (track) => {
      const { data } = await Filesystem.readFile({ path: `${track.folderPath}/${track.relativePath}`, directory: Directory.ExternalStorage });
      const pcm = await decode(fromBase64(data));
      const mp3 = await encodeInWorker(pcm);
      // The scanner's placeholders aren't tags; leave them out.
      const real = (v, placeholder) => (v && v !== placeholder ? v : null);
      const tag = buildId3v2({
        title: track.title,
        artist: real(track.artist, "Unknown Artist"),
        album: track.hasAlbumTag ? track.album : null,
        trackNumber: track.track || null,
        year: track.year,
        cover: track.coverBytes ? { bytes: track.coverBytes, mime: track.coverFormat === "image/png" || track.coverFormat === "png" ? "image/png" : "image/jpeg" } : await coverBytes(track.cover),
      });
      return concat([tag, mp3]);
    },

    readLyrics: async (track) => {
      const cached = await loadAnyCachedLyrics(track.id).catch(() => null);
      if (cached?.ok !== false && (cached?.synced || cached?.lyrics)) {
        return typeof cached.synced === "string" && cached.synced
          ? { text: cached.synced, synced: true }
          : { text: cached.lyrics, synced: false };
      }
      const side = await readSidecarLyrics({ folderPath: track.folderPath, relativePath: track.relativePath });
      if (!side) return null;
      return side.synced ? { text: side.synced, synced: true } : { text: side.lyrics, synced: false };
    },

    writeSong: async (relativePath, bytes) => {
      const folder = await getMusicFolderPath();
      await writeChunked(`${folder}/${relativePath}`, bytes);
    },

    // Beside the song, same name, .lrc — where readSidecarLyrics (and so
    // Karaoke) already looks.
    writeLyrics: async (songRelativePath, text) => {
      const folder = await getMusicFolderPath();
      const lrc = songRelativePath.replace(/\.[^./]+$/, "") + ".lrc";
      await Filesystem.writeFile({ path: `${folder}/${lrc}`, data: text, directory: Directory.ExternalStorage, encoding: "utf8", recursive: true });
    },

    ingest: async (relativePaths) => {
      const folder = await getMusicFolderPath();
      const added = await ingestDownloadedFiles(relativePaths.map((p) => `${STORAGE_ROOT}/${folder}/${p}`));
      for (const t of added) arrived.set(t.id, t);
      return added;
    },

    getPlaylists: async () => getPlaylists(),
    setPlaylists: async (playlists) => setPlaylists(playlists),

    saveLedger: async (ledger) => {
      try { localStorage.setItem(ledgerKey(), JSON.stringify(ledger)); } catch { /* full or unavailable: next pass re-checks */ }
    },
  };
}

export function loadLedger(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

// Big files are written in pieces: one base64 string for a 40 MB file
// is 53 MB of string crossing the native bridge at once.
async function writeChunked(path, bytes) {
  const directory = Directory.ExternalStorage;
  await Filesystem.writeFile({ path, data: toBase64(bytes.subarray(0, CHUNK)), directory, recursive: true });
  for (let at = CHUNK; at < bytes.length; at += CHUNK) {
    await Filesystem.appendFile({ path, data: toBase64(bytes.subarray(at, at + CHUNK)), directory });
  }
}

async function decode(bytes) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    return {
      sampleRate: buf.sampleRate,
      left: buf.getChannelData(0).slice(),
      right: buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : null,
    };
  } finally {
    ctx.close().catch(() => {});
  }
}

let worker = null;
let seq = 0;
const waiting = new Map();
function encodeInWorker({ left, right, sampleRate }) {
  if (!worker) {
    worker = new Worker(new URL("./mp3Worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const done = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error) done?.reject(new Error(e.data.error));
      else done?.resolve(e.data.mp3);
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    const transfer = [left.buffer, ...(right ? [right.buffer] : [])];
    worker.postMessage({ id, left, right, sampleRate, kbps: KBPS }, transfer);
  });
}

async function coverBytes(url) {
  if (!url) return null;
  try {
    const blob = await (await fetch(url)).blob();
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || "image/jpeg" };
  } catch {
    return null;
  }
}
