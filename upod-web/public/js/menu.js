// upod-web/public/js/menu.js
// The menu, and the only entry point the site has.
//
// uPod Web is one screen: artwork behind, a menu down the side, and the
// selected entry's content beside it. It used to be four pages of prose;
// prose is what a manual is for, and nobody reads a manual to download
// something.
//
// Two rules drive the whole thing:
//
//  1. The menu is built from the device, not from a template. What this
//     device cannot do is still listed, struck through and locked, with
//     the reason attached. Hiding it would answer "what can I do here"
//     by not answering it.
//  2. Nothing is explained at length. A label, a line, a button.

import { detectThisDevice, verdict } from "./detect.js";
import { startSlideshow } from "./slideshow.js";
import { shortReason, verdictWord, deviceName, PLATFORM_GLYPH } from "./copy.js";
import * as views from "./views.js";

// Order is deliberate: the thing most people came for first, the thing
// everyone can look at second, then the rest.
const ENTRIES = [
  { id: "download",  label: "Get uPod",   render: views.download },
  { id: "billboard", label: "Billboard",  render: views.billboard },
  { id: "install",   label: "How to Install", render: views.install },
  { id: "account",   label: "Account",    render: views.account },
  { id: "about",     label: "About",      render: views.about },
];

// Which entries this device is allowed into, and why not.
//
// Anyone may read the billboard and the about page — they are a web page
// and a scoreboard, and gating them would be gating a thing that works.
// The three that put software on a device are the ones that can be shut.
export function gate(v) {
  const open = { locked: false, why: null };
  if (!v || v.support !== "no") return {
    download: open, billboard: open, install: open, account: open, about: open,
  };
  const why = shortReason(v);
  const shut = { locked: true, why };
  return {
    download: shut,
    install: shut,
    // An account only exists to sync a copy of uPod. Without one that
    // runs, it is an empty box with a password on it.
    account: { locked: true, why: "An account syncs a copy of uPod. This device cannot run one." },
    billboard: open,
    about: open,
  };
}

const $ = (sel) => document.querySelector(sel);

const state = { v: null, gates: {}, current: null };

function entryFor(id) { return ENTRIES.find((e) => e.id === id); }

function buildMenu() {
  const menu = $("#menu");
  for (const [i, e] of ENTRIES.entries()) {
    const g = state.gates[e.id] || { locked: false };
    const b = document.createElement("button");
    b.type = "button";
    b.className = "item ui";
    b.dataset.id = e.id;
    b.dataset.locked = g.locked ? "1" : "0";
    b.setAttribute("aria-current", "false");
    if (g.locked) b.setAttribute("aria-disabled", "true");
    b.innerHTML =
      `<span class="idx">${String(i + 1).padStart(2, "0")}</span>` +
      `<span class="label"></span>` +
      (g.locked ? `<span class="lock" aria-label="locked">LOCKED</span>` : "");
    b.querySelector(".label").textContent = e.label;
    // A locked row still selects — selecting it is how you read why.
    b.addEventListener("click", () => select(e.id));
    menu.appendChild(b);
  }
}

function markCurrent(id) {
  for (const b of document.querySelectorAll(".item")) {
    b.setAttribute("aria-current", String(b.dataset.id === id));
  }
}

function select(id, { push = true } = {}) {
  const e = entryFor(id) || ENTRIES[0];
  state.current = e.id;
  markCurrent(e.id);
  if (push && location.hash.slice(1) !== e.id) {
    history.pushState(null, "", `#${e.id}`);
  }
  const panel = $("#panel");
  panel.innerHTML = "";
  // Restart the entry animation on every selection, so switching entries
  // reads as a move rather than a repaint.
  panel.style.animation = "none";
  void panel.offsetWidth;
  panel.style.animation = "";

  const g = state.gates[e.id] || { locked: false };
  if (g.locked) views.locked(panel, e, g, state.v);
  else e.render(panel, state.v);
}

// Arrow keys move, Enter selects. A menu that only takes a mouse is a
// nav bar wearing a costume.
function keys(ev) {
  if (ev.target.matches("input, textarea")) return;
  const i = ENTRIES.findIndex((e) => e.id === state.current);
  if (ev.key === "ArrowDown" || ev.key === "ArrowRight") {
    ev.preventDefault();
    select(ENTRIES[(i + 1) % ENTRIES.length].id);
  } else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") {
    ev.preventDefault();
    select(ENTRIES[(i - 1 + ENTRIES.length) % ENTRIES.length].id);
  } else if (/^[1-9]$/.test(ev.key) && ENTRIES[Number(ev.key) - 1]) {
    select(ENTRIES[Number(ev.key) - 1].id);
  }
}

// ?as=ios and friends. The locked half of this menu is the half hardest
// to check, because checking it honestly means owning the device that
// cannot run uPod. This forces a verdict so every state can be seen.
const PRETEND = {
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
  androidold: "Mozilla/5.0 (Linux; Android 6.0; SM-G900) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60 Mobile Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  macos: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17 Safari/605.1",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  ps5: "Mozilla/5.0 (PlayStation; PlayStation 5/2.26) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0 Safari/605.1.15",
  chromeos: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
};

function pretend() {
  const as = new URLSearchParams(location.search).get("as");
  if (!as || !PRETEND[as]) return null;
  return verdict(PRETEND[as], { maxTouchPoints: as === "ios" ? 5 : 0 });
}

function paintStatus(v) {
  const el = $("#status");
  const text = $("#status-text");
  const word = verdictWord(v.support);
  text.textContent = `${deviceName(v)} · ${word}`;
  el.classList.toggle("live", v.support !== "no");
  el.title = shortReason(v);
}

async function boot() {
  // Artwork first and unawaited: the menu must never wait on a picture.
  startSlideshow($("#stage"));

  let v;
  try {
    v = pretend() || await detectThisDevice();
  } catch {
    // If detection itself breaks, open everything rather than lock a
    // working device out of its own download.
    v = { platform: { os: "unknown", name: "Unknown device" }, support: "caveat", build: null };
  }
  state.v = v;
  state.v.glyph = PLATFORM_GLYPH[v.platform?.os] || PLATFORM_GLYPH.unknown;
  state.gates = gate(v);

  paintStatus(v);
  buildMenu();

  const wanted = location.hash.slice(1);
  select(entryFor(wanted) ? wanted : "download", { push: false });

  window.addEventListener("popstate", () => {
    const id = location.hash.slice(1);
    select(entryFor(id) ? id : "download", { push: false });
  });
  document.addEventListener("keydown", keys);
}

boot();
