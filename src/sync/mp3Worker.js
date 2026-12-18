// src/sync/mp3Worker.js
// Encodes decoded PCM to MP3 off the main thread, so a sync pass
// re-encoding a FLAC album doesn't stutter the UI (or the music) while
// it works. Receives Float32 channel data, replies with MP3 bytes.

import lamejs from "@breezystack/lamejs";

const BLOCK = 1152;

function toInt16(channel) {
  const out = new Int16Array(channel.length);
  for (let i = 0; i < channel.length; i++) {
    const s = Math.max(-1, Math.min(1, channel[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

self.onmessage = (e) => {
  const { id, left, right, sampleRate, kbps } = e.data;
  try {
    const channels = right ? 2 : 1;
    const enc = new lamejs.Mp3Encoder(channels, sampleRate, kbps);
    const l = toInt16(left);
    const r = right ? toInt16(right) : null;
    const chunks = [];
    let total = 0;
    for (let i = 0; i < l.length; i += BLOCK) {
      const out = r ? enc.encodeBuffer(l.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK)) : enc.encodeBuffer(l.subarray(i, i + BLOCK));
      if (out.length) { chunks.push(new Uint8Array(out)); total += out.length; }
    }
    const end = enc.flush();
    if (end.length) { chunks.push(new Uint8Array(end)); total += end.length; }
    const mp3 = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { mp3.set(c, at); at += c.length; }
    self.postMessage({ id, mp3 }, [mp3.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
