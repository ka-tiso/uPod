// src/audio/mojibake.js
// Repairing tags that were already garbled before uPod ever saw them.
//
// The case this exists for, from a real file in a real library:
//
//   TPE1, ID3v2.3, encoding byte 1 (UTF-16 with BOM)
//   "Teezo Touchdown, Janelle Mon醗"
//
// That is not a decoding bug on our side. The tag genuinely holds
// U+9197 醗, correctly encoded as UTF-16 — some earlier tagger read the
// Windows-1252 bytes E1 65 ("áe") as a GBK double-byte character and
// wrote the result out as proper Unicode. The damage is in the file.
//
// So it is undone the way it was done, backwards: take text that mixes
// Latin letters with CJK, turn the CJK back into the bytes that
// encoding would have produced, and read those bytes as Windows-1252.
// "Mon醗" becomes "Monáe".
//
// Three rules keep this from doing harm:
//
//   1. Mixed scripts only. A name that is entirely CJK — 宇多田ヒカル,
//      周杰伦 — is a real name, not damage, and is never touched.
//   2. The result must come out clean: no CJK left, no control
//      characters, and every non-ASCII character a letter. "Mon®¯"
//      is not a repair.
//   3. It must round-trip. Re-garbling the candidate through the same
//      encoding has to reproduce the input exactly. Without this a
//      string damaged by one encoding can be "fixed" by another into
//      plausible-looking nonsense.
//
// Display only. Nothing here rewrites a file: the repaired value goes
// through the normal metadata path, so the library, Now Playing, search
// and the media notification all agree, and Edit track info still wins
// over it.

// In the order they are tried. GBK first because it is overwhelmingly
// the common case — it is what mis-tagged Latin names usually pass
// through — and because it is the one confirmed in this library.
const CODECS = ["gbk", "shift_jis", "big5"];

const HAS_CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/;
const HAS_LATIN = /[A-Za-z]/;

// Browsers (and Node) can decode these encodings but cannot encode
// them: TextEncoder only ever speaks UTF-8. So the reverse table is
// built once, lazily, by decoding every two-byte sequence and keeping
// which pair produced each character.
const tables = new Map();

function reverseTable(codec) {
  const cached = tables.get(codec);
  if (cached) return cached;

  let decoder;
  try {
    decoder = new TextDecoder(codec, { fatal: false });
  } catch {
    // An environment without this encoding. Nothing to repair with.
    tables.set(codec, null);
    return null;
  }

  const map = new Map();
  const pair = new Uint8Array(2);
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue; // never a trail byte
      pair[0] = lead;
      pair[1] = trail;
      const out = decoder.decode(pair);
      if (out.length !== 1 || out === "�") continue;
      // First pair wins, so the mapping is stable between runs.
      if (!map.has(out)) map.set(out, [lead, trail]);
    }
  }
  tables.set(codec, map);
  return map;
}

let latin1Decoder = null;
function decodeWindows1252(bytes) {
  if (!latin1Decoder) latin1Decoder = new TextDecoder("windows-1252", { fatal: false });
  return latin1Decoder.decode(bytes);
}

// Windows-1252 is a single-byte encoding, so its reverse table is small
// enough to build the same way and keep.
let cp1252Table = null;
function encodeWindows1252(text) {
  if (!cp1252Table) {
    cp1252Table = new Map();
    const one = new Uint8Array(1);
    for (let b = 0; b <= 0xff; b += 1) {
      one[0] = b;
      const ch = decodeWindows1252(one);
      if (ch.length === 1 && ch !== "�" && !cp1252Table.has(ch)) cp1252Table.set(ch, b);
    }
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const b = cp1252Table.get(text[i]);
    if (b === undefined) return null;
    out[i] = b;
  }
  return out;
}

// A repair is only believable if what comes out reads as a name.
//
// Every character a garbled one expands into has to be a letter or a
// space. Anything else means the wrong encoding was guessed: the Big5
// garbling of "Jónsi" also decodes under GBK, where it produces
// "J\u00e7_si" — accented letter, underscore, plausible to a loose
// check and obviously wrong to a person. Characters that were already
// in the input are left alone, so real punctuation in a title survives.
function looksRepaired(text, original) {
  if (!text || HAS_CJK.test(text)) return false;
  const kept = new Set(original);
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) return false; // control characters
    if (kept.has(ch)) continue;
    if (ch === " ") continue;
    if (!/\p{L}/u.test(ch)) return false;
  }
  return true;
}

function attempt(text, codec) {
  const table = reverseTable(codec);
  if (!table) return null;

  const bytes = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x80) {
      bytes.push(code);
      continue;
    }
    const pair = table.get(ch);
    if (!pair) return null; // not something this encoding could produce
    bytes.push(pair[0], pair[1]);
  }

  const candidate = decodeWindows1252(new Uint8Array(bytes));
  if (!looksRepaired(candidate, text)) return null;

  // Rule 3: re-garble it and insist on getting the input back.
  const round = encodeWindows1252(candidate);
  if (!round) return null;
  let decoder;
  try {
    decoder = new TextDecoder(codec, { fatal: false });
  } catch {
    return null;
  }
  if (decoder.decode(round) !== text) return null;

  return candidate;
}

// The one function the rest of the app calls. Returns the repaired text,
// or the text exactly as given — never null, never a throw, because this
// sits in the middle of a library scan.
export function repairMojibake(text) {
  if (typeof text !== "string" || !text) return text;
  if (!HAS_CJK.test(text) || !HAS_LATIN.test(text)) return text;
  for (const codec of CODECS) {
    try {
      const fixed = attempt(text, codec);
      if (fixed && fixed !== text) return fixed;
    } catch {
      // A missing encoding or an odd input is not worth failing a scan
      // over; the original text is always an acceptable answer.
    }
  }
  return text;
}

// The tag fields worth repairing: the ones people read.
const TEXT_TAGS = ["title", "artist", "album", "albumartist", "band", "genre"];

// Repairs a jsmediatags-shaped tag object in place of the original.
export function repairTags(tags) {
  if (!tags || typeof tags !== "object") return tags;
  let touched = false;
  const out = { ...tags };
  for (const key of TEXT_TAGS) {
    const value = out[key];
    if (typeof value !== "string") continue;
    const fixed = repairMojibake(value);
    if (fixed !== value) {
      out[key] = fixed;
      touched = true;
    }
  }
  return touched ? out : tags;
}
