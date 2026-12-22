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

// The menu is a tree, as in the approved prototype: five entries, each
// opening a submenu, each of those opening a page. Order is deliberate:
// the thing most people came for first, the thing everyone can look at
// second, then the rest.
//
// Every node has its own id, and that id is its address — #install-linux
// is a link someone can send. ROOT is the top menu and has no hash.
//
// `section` names the top-level entry a node belongs to, which is what
// gating is decided on: the device check shuts Get uPod and How to
// Install, never the billboard or the about page.
const ROOT = "";

const NODES = {
  [ROOT]: { label: "Main Menu", items: ["download", "billboard", "install", "contribute", "about"] },

  download: {
    label: "Get uPod", parent: ROOT, section: "download",
    hint: "Get uPod for this device",
    items: ["download-device", "download-all"],
  },
  "download-device": { label: "This device", parent: "download", section: "download", render: views.downloadDevice },
  "download-all": { label: "Every version", parent: "download", section: "download", render: views.downloadAll },

  billboard: {
    label: "Billboard", parent: ROOT, section: "billboard",
    hint: "Who is being talked about",
    items: ["billboard-week", "billboard-how"],
  },
  // `wide` is the board: it is a table, and it needs the room.
  "billboard-week": { label: "This week", parent: "billboard", section: "billboard", render: views.billboardWeek, wide: true },
  "billboard-how": { label: "How it's counted", parent: "billboard", section: "billboard", render: views.billboardHow },

  install: {
    label: "How to Install", parent: ROOT, section: "install",
    hint: "The one extra step",
    items: ["install-android", "install-windows", "install-macos", "install-linux", "install-ios"],
  },
  "install-android": { label: "Android", parent: "install", section: "install", render: views.installFor("android") },
  "install-windows": { label: "Windows", parent: "install", section: "install", render: views.installFor("windows") },
  "install-macos": { label: "macOS", parent: "install", section: "install", render: views.installFor("macos") },
  "install-linux": { label: "Linux", parent: "install", section: "install", render: views.installFor("linux") },
  "install-ios": { label: "iPhone & iPad", parent: "install", section: "install", render: views.installIos },

  contribute: {
    label: "Contribute", parent: ROOT, section: "contribute",
    hint: "The code, and how to change it",
    items: ["contribute-source", "contribute-issue", "contribute-branches"],
  },
  "contribute-source": { label: "Source code", parent: "contribute", section: "contribute", render: views.contributeSource },
  "contribute-issue": { label: "Report a problem", parent: "contribute", section: "contribute", render: views.contributeIssue },
  "contribute-branches": { label: "Branches & running it locally", parent: "contribute", section: "contribute", render: views.contributeBranches },

  about: {
    label: "About", parent: ROOT, section: "about",
    hint: "What it is, and what it isn't",
    items: ["about-what", "about-not"],
  },
  "about-what": { label: "What it is", parent: "about", section: "about", render: views.aboutWhat },
  "about-not": { label: "What it isn't", parent: "about", section: "about", render: views.aboutNot },
};

const node = (id) => NODES[id];
const isMenu = (id) => Array.isArray(node(id)?.items);

// Root → … → id, for the breadcrumb and for Back.
function trail(id) {
  const out = [];
  for (let cur = id; cur != null && NODES[cur]; cur = NODES[cur].parent) {
    out.unshift(cur);
    if (cur === ROOT) break;
  }
  return out;
}

// A submenu's rows are its entries plus the way out. The prototype puts
// Back at the bottom as a row like any other, so it is reachable by the
// same arrow keys rather than being a special gesture.
const BACK = "\u2039 Back";
function rowsOf(id) {
  const sc = node(id);
  const rows = sc.items.map((to) => [NODES[to].label, to, NODES[to].hint]);
  if (sc.parent != null) rows.push([BACK, sc.parent, null]);
  return rows;
}

// Which entries this device is allowed into, and why not.
//
// Anyone may read the billboard and the about page — they are a web page
// and a scoreboard, and gating them would be gating a thing that works.
// The three that put software on a device are the ones that can be shut.
export function gate(v) {
  const open = { locked: false, why: null };
  const all = {
    download: open, billboard: open, install: open, contribute: open, about: open,
  };
  if (!v || v.support !== "no") return all;
  const why = shortReason(v);
  const shut = { locked: true, why };
  // Only the two that put software on a device can be shut. The
  // billboard, the source and the about page are a scoreboard, a
  // repository and a page: locking them would be locking something that
  // works.
  return { ...all, download: shut, install: shut };
}

const $ = (sel) => document.querySelector(sel);

// `at` is the node on screen, menu or page. `sel` remembers the cursor
// per menu, so coming back out of a page lands on the row you left by
// rather than at the top.
const state = { v: null, gates: {}, at: ROOT, sel: Object.create(null) };

function buildMenu(id) {
  const menu = $("#menu");
  const rows = rowsOf(id);
  const sel = state.sel[id] ?? 0;
  menu.innerHTML = "";
  for (const [i, [label, to]] of rows.entries()) {
    // The way out is never gated and never advertises a submenu: it is
    // the row you leave by. Reading its target's gate would stamp
    // LOCKED on "Back" inside a shut section, and its target is a menu,
    // so the "›" would point the wrong way.
    const isBack = label === BACK;
    const g = isBack ? { locked: false } : (state.gates[node(to)?.section] || { locked: false });
    const li = document.createElement("li");
    li.setAttribute("role", "none");
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.dataset.id = to;
    b.dataset.locked = g.locked ? "1" : "0";
    b.setAttribute("aria-current", String(i === sel));
    if (g.locked) b.setAttribute("aria-disabled", "true");
    b.appendChild(el("span", null, label));
    // A locked entry says so here and explains itself when opened —
    // hiding it would answer "what can I do here" by not answering.
    // Otherwise: the hint where there is one, and "›" to say that the
    // row opens another menu rather than a page.
    const hint = rows[i][2];
    b.appendChild(el("small", null, g.locked ? "LOCKED" : isBack ? "" : hint || (isMenu(to) ? "\u203a" : "")));
    b.addEventListener("click", () => {
      state.sel[id] = i;
      go(to);
    });
    b.addEventListener("mouseenter", () => {
      state.sel[id] = i;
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
  const sel = state.sel[state.at] ?? 0;
  for (const [i, b] of [...document.querySelectorAll("#menu button")].entries()) {
    b.setAttribute("aria-current", String(i === sel));
  }
}

// The breadcrumb names where you are, from the top menu down, and is
// empty only at the top — there it would be naming the thing you are
// already looking at.
function paintCrumb(id) {
  const path = trail(id);
  $("#crumb").textContent = path.length > 1
    ? path.map((n) => node(n).label).join("  \u203a  ")
    : "";
}

// One function for both states, because they are the same state with a
// different node: a menu node paints #menu, a page node paints #sheet.
async function go(id, { push = true } = {}) {
  if (!NODES[id]) return go(ROOT, { push });

  // Leaving a menu by a row remembers that row, so Esc out of the page
  // puts the cursor back where it was rather than at the top. Done here
  // rather than in the click handler so the keyboard and the number
  // keys get the same memory.
  const from = state.at;
  if (NODES[from] && isMenu(from)) {
    const i = rowsOf(from).findIndex(([, to]) => to === id);
    if (i >= 0) state.sel[from] = i;
  }
  state.at = id;

  const sc = node(id);
  const menu = isMenu(id);
  const g = state.gates[sc.section] || { locked: false };

  $("#scene").classList.toggle("wide", !menu && !!sc.wide);
  $("#scene").classList.toggle("page-mode", !menu);
  $("#menu").hidden = menu ? false : true;
  $("#sheet").hidden = menu;
  paintCrumb(id);
  paintKeys();

  // The address only ever carries a node id, and the top menu carries
  // none, so a reload at the top does not reopen whatever was last read.
  if (push) {
    const want = id === ROOT ? location.pathname : `#${id}`;
    if (id === ROOT ? location.hash : location.hash.slice(1) !== id) history.pushState(null, "", want);
  }

  if (menu) {
    // A shut section still opens — into the explanation, not the
    // submenu. Hiding the reason would answer "why not" by not
    // answering.
    if (g.locked && id !== ROOT) return page(id, g);
    buildMenu(id);
    return;
  }
  return page(id, g);
}

async function page(id, g) {
  const sc = node(id);
  $("#scene").classList.add("page-mode");
  $("#menu").hidden = true;
  const sheet = $("#sheet");
  sheet.hidden = false;
  sheet.innerHTML = "";
  sheet.scrollTop = 0;
  paintKeys();

  // Awaited: the download and billboard views fetch before they finish
  // painting, and without this the Back button landed in the middle of
  // the page, with the rest of the content arriving underneath it.
  if (g.locked) views.locked(sheet, sc, g, state.v);
  else await sc.render(sheet, state.v);

  const up = sc.parent ?? ROOT;
  const back = buttonsRow(sheet);
  back.textContent = `\u2039 Back to ${node(up).label}`;
  back.addEventListener("click", () => go(up));
}

const back = () => {
  const up = node(state.at)?.parent;
  if (up != null) go(up);
};

function buttonsRow(sheet) {
  const row = el("div", "btns");
  const b = el("button", "btn");
  b.type = "button";
  row.appendChild(b);
  sheet.appendChild(row);
  return b;
}

function paintKeys() {
  const atMenu = isMenu(state.at);
  const canBack = node(state.at)?.parent != null;
  const parts = atMenu
    ? ["<span><kbd>\u2191</kbd><kbd>\u2193</kbd> Select</span>", "<span><kbd>Enter</kbd> Open</span>"]
    : ["<span><kbd>\u2191</kbd><kbd>\u2193</kbd> Scroll</span>"];
  if (canBack) parts.push("<span><kbd>Esc</kbd> Back</span>");
  $("#keys").innerHTML = parts.join("");
}

// Arrow keys move, Enter selects, Esc goes up one. A menu that only
// takes a mouse is a nav bar wearing a costume.
function keys(ev) {
  if (ev.target.matches("input, textarea")) return;

  // Esc and Backspace go up a level from anywhere — a page, or a
  // submenu. At the top menu there is nowhere to go, so the keys are
  // left alone (Backspace especially: taking it there would swallow the
  // browser's own Back).
  if (ev.key === "Escape" || ev.key === "Backspace") {
    if (node(state.at)?.parent != null) {
      ev.preventDefault();
      back();
    }
    return;
  }

  // With a page open the arrows belong to the sheet's scrollbar; only
  // Left goes back, matching the prototype.
  if (!isMenu(state.at)) {
    if (ev.key === "ArrowLeft" && node(state.at)?.parent != null) {
      ev.preventDefault();
      back();
    }
    return;
  }

  const rows = rowsOf(state.at);
  const len = rows.length;
  const cur = state.sel[state.at] ?? 0;

  if (ev.key === "ArrowDown") {
    ev.preventDefault();
    state.sel[state.at] = (cur + 1) % len;
    markSelected();
  } else if (ev.key === "ArrowUp") {
    ev.preventDefault();
    state.sel[state.at] = (cur - 1 + len) % len;
    markSelected();
  } else if (ev.key === "ArrowRight" || ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    go(rows[cur][1]);
  } else if (ev.key === "ArrowLeft") {
    if (node(state.at)?.parent != null) {
      ev.preventDefault();
      back();
    }
  } else if (/^[1-9]$/.test(ev.key)) {
    // The number keys address this menu's own entries, and never its
    // Back row: "5" on a three-entry submenu must do nothing rather
    // than walk backwards.
    const i = Number(ev.key) - 1;
    const own = node(state.at).items;
    if (i < own.length) go(own[i]);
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
  go(NODES[wanted] ? wanted : ROOT, { push: false });

  window.addEventListener("popstate", () => {
    const id = location.hash.slice(1);
    go(NODES[id] ? id : ROOT, { push: false });
  });

  // The logo is the way back, as it is in the prototype. It goes all the
  // way out, not one level: that is what a home button is for.
  const logo = $("#logo");
  const home = () => go(ROOT);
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
