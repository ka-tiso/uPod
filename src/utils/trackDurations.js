// src/utils/trackDurations.js
// Song lengths, remembered the first time each song plays.
//
// The library scan reads tags, never the audio (reading every file in
// full would make a scan take minutes), so a song's length is unknown
// until the player has loaded it once. From then on it is kept here so
// album and playlist lists can show it. Keyed by track id, which changes
// if the file changes, so an edited file is simply measured again.

const KEY = "upod.trackDurations";
let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    cache = {};
  }
  return cache;
}

export function getTrackDuration(trackId) {
  return load()[trackId] || null;
}

export function rememberTrackDuration(trackId, seconds) {
  if (!trackId || !Number.isFinite(seconds) || seconds <= 0) return;
  const all = load();
  const rounded = Math.round(seconds);
  if (all[trackId] === rounded) return;
  all[trackId] = rounded;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full: lengths are a nicety, not data */
  }
}
