// src/sync/id3.js
// An ID3v2.3 tag for the MP3 copies sync sends to the server.
//
// v2.3 rather than v2.4 because it is the version every player reads,
// old car stereos and Windows Explorer included. Text frames are UTF-16
// with a BOM (encoding 1), the one v2.3 encoding that carries any
// script; the cover is an APIC "front cover" frame. Prepended to the MP3
// data, which is where every reader looks for it.

const enc = new TextEncoder();

function utf16WithBom(text) {
  const out = new Uint8Array(2 + text.length * 2 + 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[2 + i * 2] = c & 0xff;
    out[3 + i * 2] = c >> 8;
  }
  return out; // ends in a two-byte terminator, already zero
}

function frame(id, body) {
  const head = new Uint8Array(10);
  head.set(enc.encode(id), 0);
  const n = body.length;
  head[4] = (n >>> 24) & 0xff;
  head[5] = (n >>> 16) & 0xff;
  head[6] = (n >>> 8) & 0xff;
  head[7] = n & 0xff;
  return concat([head, body]);
}

function textFrame(id, value) {
  if (value == null || value === "") return null;
  return frame(id, concat([Uint8Array.of(1), utf16WithBom(String(value))]));
}

function pictureFrame(cover) {
  if (!cover?.bytes?.length) return null;
  const mime = cover.mime === "image/png" ? "image/png" : "image/jpeg";
  return frame("APIC", concat([Uint8Array.of(0), enc.encode(mime), Uint8Array.of(0, 3, 0), cover.bytes]));
}

// Tag size is "synchsafe": 7 bits per byte.
function synchsafe(n) {
  return Uint8Array.of((n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f);
}

export function buildId3v2({ title, artist, album, trackNumber, year, cover } = {}) {
  const frames = [
    textFrame("TIT2", title),
    textFrame("TPE1", artist),
    textFrame("TALB", album),
    textFrame("TRCK", trackNumber ? String(trackNumber) : null),
    textFrame("TYER", year ? String(year) : null),
    pictureFrame(cover),
  ].filter(Boolean);
  const body = concat(frames);
  return concat([enc.encode("ID3"), Uint8Array.of(3, 0, 0), synchsafe(body.length), body]);
}

// Whether a file already starts with an ID3v2 tag (an MP3 sent as-is
// keeps its own).
export const hasId3v2 = (bytes) => bytes?.length > 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;

export function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
