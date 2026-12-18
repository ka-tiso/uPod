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
  { id: "about",     label: "About & Contribute", render: views.about },
];

// Which entries this device is allowed into, and why not.
//
// Anyone may read the billboard and the about page — they are a web page
// and a scoreboard, and gating them would be gating a thing that works.
// The three that put software on a device are the ones that can be shut.
export function gate(v) {
  const open = { locked: false, why: null };
  if (!v || v.support !== "no") return {
    download: open, billboard: open, install: open, about: open,
  };
  const why = shortReason(v);
  const shut = { locked: true, why };
  // Only the two that put software on a device can be shut. The
  // billboard and the about page are a scoreboard and a page: locking
  // them would be locking something that works.
  return {
    download: shut,
    install: shut,
    billboard: open,
    about: open,
  };
}

const $ = (sel) => document.querySelector(sel);

const state = { v: null, gates: {}, current: null, sel: 0 };

function entryFor(id) { return ENTRIES.find((e) => e.id === id); }

// What each entry says under its label, in the main menu.
const HINTS = {
  download: "Get uPod for this device",
  billboard: "Who is being talked about",
  install: "The one extra step",
  about: "What it is, and the code",
};

function buildMenu() {
  const menu = $("#menu");
  menu.innerHTML = "";
  for (const [i, e] of ENTRIES.entries()) {
    const g = state.gates[e.id] || { locked: false };
    const li = document.createElement("li");
    li.setAttribute("role", "none");
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.id = e.id;
    b.dataset.locked = g.locked ? "1" : "0";
    b.setAttribute("aria-current", String(i === state.sel));
    if (g.locked) b.setAttribute("aria-disabled", "true");
    b.appendChild(el("span", null, e.label));
    // A locked entry says so here and explains itself when opened —
    // hiding it would answer "what can I do here" by not answering.
    b.appendChild(el("small", null, g.locked ? "LOCKED" : HINTS[e.id] || ""));
    b.addEventListener("click", () => {
      state.sel = i;
      open(e.id);
    });
    b.addEventListener("mouseenter", () => {
      state.sel = i;
      markSelected();
    });
    li.appendChild(b);
    menu.appendChild(li);
  }
  menu.classList.add("enter");
  setTimeout(() => menu.classList.remove("enter"), 400);
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function markSelected() {
  for (const [i, b] of [...document.querySelectorAll("#menu button")].entries()) {
    b.setAttribute("aria-current", String(i === state.sel));
  }
}

// The two states this site has: the menu, and one entry open over it.
function showMenu({ push = true } = {}) {
  state.current = null;
  $("#scene").classList.remove("page-mode");
  $("#menu").hidden = false;
  $("#sheet").hidden = true;
  $("#crumb").textContent = "";
  buildMenu();
  paintKeys();
  if (push && location.hash) history.pushState(null, "", location.pathname);
}

async function open(id, { push = true } = {}) {
  const e = entryFor(id);
  if (!e) return showMenu({ push });
  state.current = e.id;
  state.sel = ENTRIES.findIndex((x) => x.id === e.id);

  $("#scene").classList.toggle("wide", e.id === "billboard");
  $("#scene").classList.add("page-mode");
  $("#menu").hidden = true;
  const sheet = $("#sheet");
  sheet.hidden = false;
  sheet.innerHTML = "";
  sheet.scrollTop = 0;
  $("#crumb").textContent = `Main Menu  ›  ${e.label}`;
  paintKeys();

  if (push && location.hash.slice(1) !== e.id) history.pushState(null, "", `#${e.id}`);

  const g = state.gates[e.id] || { locked: false };
  // Awaited: the download and billboard views fetch before they finish
  // painting, and without this the Back button landed in the middle of
  // the page, with the rest of the content arriving underneath it.
  if (g.locked) views.locked(sheet, e, g, state.v);
  else await e.render(sheet, state.v);

  const back = buttonsRow(sheet);
  back.textContent = "\u2039 Back to the menu";
  back.addEventListener("click", () => showMenu());
}

function buttonsRow(sheet) {
  const row = el("div", "btns");
  const b = el("button", "btn");
  b.type = "button";
  row.appendChild(b);
  sheet.appendChild(row);
  return b;
}

function paintKeys() {
  $("#keys").innerHTML = state.current
    ? "<span><kbd>Esc</kbd> Back</span>"
    : "<span><kbd>\u2191</kbd><kbd>\u2193</kbd> Select</span><span><kbd>Enter</kbd> Open</span>";
}

// Arrow keys move, Enter selects. A menu that only takes a mouse is a
// nav bar wearing a costume.
function keys(ev) {
  if (ev.target.matches("input, textarea")) return;
  if (ev.key === "Escape") {
    if (state.current) {
      ev.preventDefault();
      showMenu();
    }
    return;
  }
  // With an entry open the arrows belong to the sheet's scrollbar.
  if (state.current) return;

  if (ev.key === "ArrowDown" || ev.key === "ArrowRight") {
    ev.preventDefault();
    state.sel = (state.sel + 1) % ENTRIES.length;
    markSelected();
  } else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") {
    ev.preventDefault();
    state.sel = (state.sel - 1 + ENTRIES.length) % ENTRIES.length;
    markSelected();
  } else if (ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    open(ENTRIES[state.sel].id);
  } else if (/^[1-9]$/.test(ev.key) && ENTRIES[Number(ev.key) - 1]) {
    open(ENTRIES[Number(ev.key) - 1].id);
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
  $("#status").textContent = `${deviceName(v)} · ${verdictWord(v.support)}`;
  $("#status").title = shortReason(v);
  // The bar under the status is the device check finishing, and then
  // the thing it found. It is not a fake loading bar: it fills once,
  // when there is actually something to report.
  $("#fill").style.width = "100%";
}

// The line bottom-left. Honest, useful, and specific to what the device
// reading the page is about to run into.
const TIPS = [
  ["Expect a warning", "Your browser will warn you about the APK. That warning shows for every APK ever downloaded, including this one."],
  ["Nothing is uploaded", "uPod reads the music folder on your own device. There is no account and no server to send anything to."],
  ["Keep the file", "The APK is the whole app. Updating later means installing a newer one over it."],
  ["The billboard is open", "You can read the board without installing anything at all."],
];

function startTips() {
  const host = $("#tip");
  let i = 0;
  const paint = () => {
    const [strong, text] = TIPS[i % TIPS.length];
    host.innerHTML = "";
    host.appendChild(el("b", null, strong));
    host.appendChild(document.createTextNode(text));
    i += 1;
  };
  paint();
  if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    setInterval(paint, 11000);
  }
}

async function boot() {
  // Artwork first and unawaited: the menu must never wait on a picture.
  startSlideshow({ scene: $("#scene"), slides: $("#slides"), dots: $("#dots") });
  startTips();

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

  const wanted = location.hash.slice(1);
  if (entryFor(wanted)) open(wanted, { push: false });
  else showMenu({ push: false });

  window.addEventListener("popstate", () => {
    const id = location.hash.slice(1);
    if (entryFor(id)) open(id, { push: false });
    else showMenu({ push: false });
  });

  // The logo is the way back, as it is in the prototype.
  const logo = $("#logo");
  const home = () => showMenu();
  logo.addEventListener("click", home);
  logo.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      home();
    }
  });

  document.addEventListener("keydown", keys);
}

boot();
