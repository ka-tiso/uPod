// upod-web/public/js/views.js
// What each menu entry shows.
//
// House style, applied everywhere below: a heading, one line under it,
// then facts. No paragraph earns its place here unless it is answering
// something a button cannot.

import { shortReason, verdictWord, deviceName, BUILD_NAME } from "./copy.js";

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

// The sheet's house style, which is the prototype's: a heading, one line
// under it, then notes. Each helper below is one of the shapes that
// design actually has — there is no generic "card", because every time
// a page invented one it stopped looking like the rest of the site.

function head(panel, title, sub) {
  panel.appendChild(el("h1", null, title));
  if (sub) panel.appendChild(el("p", "lede", sub));
}

// A section: a heading, and whatever its caller appends.
function block(panel, title) {
  const b = el("div");
  if (title) b.appendChild(el("h2", null, title));
  panel.appendChild(b);
  return b;
}

// A fact is a bold lead-in and a line. Rendered as the prototype's note
// block, which is the same shape with a rule down its left edge.
function facts(parent, items, tone = "") {
  for (const [strong, rest] of items) {
    const n = el("div", `n ${tone}`.trim());
    if (strong) n.appendChild(el("b", null, strong));
    n.appendChild(document.createTextNode(strong ? ` ${rest}` : rest));
    parent.appendChild(n);
  }
  return parent;
}

// A row of buttons.
function buttons(parent) {
  const row = el("div", "btns");
  parent.appendChild(row);
  return row;
}

function linkButton(row, label, href, { go = false, external = false } = {}) {
  const a = el("a", `btn${go ? " go" : ""}`, label);
  a.href = href;
  if (external) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  row.appendChild(a);
  return a;
}

// --- the device readout, shared by Get uPod and every locked view --------

function readout(parent, v) {
  const d = el("div", "dev");
  const what = el("div", "what", deviceName(v));
  const pill = el("span", `pill ${v.support === "no" ? "no" : v.support === "caveat" ? "caveat" : ""}`.trim(), verdictWord(v.support));
  const sub = el("div", "sub", shortReason(v));
  d.append(what, pill, sub);
  parent.appendChild(d);
  return d;
}

// --- 01 Get uPod ----------------------------------------------------------

let manifestCache = null;
async function manifest() {
  if (manifestCache) return manifestCache;
  try {
    const res = await fetch("/releases/manifest.json", { cache: "no-cache" });
    manifestCache = res.ok ? await res.json() : { builds: {} };
  } catch {
    manifestCache = { builds: {} };
  }
  return manifestCache;
}

// A build is only offered if the file is really there. The manifest says
// what was built; the HEAD says what was uploaded, and those differ more
// often than anyone would like.
//
// Except across origins: the APK is served from a GitHub release, and a
// cross-origin HEAD to it is refused by the browser (no CORS headers on
// release assets), which is indistinguishable here from "not uploaded".
// Checking would therefore hide every download button there is, so an
// absolute https:// URL is taken on trust and the link is offered. A
// dead one 404s on click — visible, and far better than a site that
// claims nothing is built.
async function present(build) {
  if (!build?.available || !build.file) return false;
  if (/^https?:\/\//i.test(build.file)) return true;
  try {
    const res = await fetch(build.file, { method: "HEAD", cache: "no-cache" });
    return res.status !== 404 && res.status !== 403;
  } catch {
    return false;
  }
}

export async function download(panel, v) {
  head(panel, "Get uPod", "A music player you install yourself. No store, no subscription.");
  readout(panel, v);

  const b = block(panel, "Your download");
  const slot = el("div");
  b.appendChild(slot);
  slot.appendChild(el("div", "n", "Checking what is built…"));

  const m = await manifest();
  const build = v.build ? m.builds?.[v.build] : null;
  slot.innerHTML = "";

  if (!v.build) {
    slot.appendChild(el("div", "n bad", shortReason(v)));
  } else if (await present(build)) {
    const row = buttons(slot);
    const a = linkButton(row, `Download ${BUILD_NAME[v.build] || v.build}`, build.file, { go: true });
    a.setAttribute("download", "");
    slot.appendChild(el("div", "sum", `${build.sizeLabel || ""} · ${build.filename || ""}`));
  } else {
    // Honest rather than a dead button: say it is not packaged and give
    // the two commands that do work.
    slot.appendChild(el("div", "n", "No packaged build yet. Runs from source today:"));
    const pre = el("pre");
    pre.appendChild(el("code", null, build?.howToBuild || "cd upod-desktop && npm install && npm start"));
    slot.appendChild(pre);
  }

  const all = block(panel, "Every version");
  const g = el("div", "alts");
  const keys = ["android", "windows", "macos", "linux"];
  const there = await Promise.all(keys.map((k) => present(m.builds?.[k])));
  for (const [i, key] of keys.entries()) {
    const ok = there[i];
    const tile = el("a", "alt");
    tile.href = ok ? m.builds[key].file : "#install";
    tile.appendChild(el("b", null, BUILD_NAME[key]));
    tile.appendChild(el("span", null, ok ? `${m.builds[key].sizeLabel || "ready"} · from GitHub releases` : "From source — see How to Install"));
    g.appendChild(tile);
  }
  all.appendChild(g);
  // Listed rather than left out: "where is the iPhone version?" is the
  // first question this page should answer, and a silent omission reads
  // as an oversight instead of a decision.
  all.appendChild(el("div", "n bad", "iPhone: not possible. Apple allows no app that bundles a downloader like yt-dlp, and sideloading an unsigned app expires after seven days — so there is no iOS build and no way to offer one."));

  const where = block(panel, "Where these come from");
  where.appendChild(el("p", null, "The Android build is attached to a release on GitHub. The desktop runs from source — the steps are under How to Install."));
  linkButton(buttons(where), "Releases on GitHub", `${REPO_URL}/releases`, { external: true });
}

// --- 02 Billboard ----------------------------------------------------------

export async function billboard(panel) {
  head(panel, "The Billboard", "Who the internet keeps talking about. Not sales — conversation.");

  const host = el("div");
  panel.appendChild(host);
  host.appendChild(el("div", "empty", "Loading the board…"));

  // A file the weekly job commits, not an endpoint: there is no server
  // behind this site. Same document the app reads for its Agent chips.
  let doc;
  try {
    const res = await fetch("/data/trends.json", { cache: "no-cache" });
    doc = res.ok ? await res.json() : null;
  } catch {
    doc = null;
  }
  host.innerHTML = "";

  const artists = doc?.artists || [];
  if (!artists.length) {
    const e = el("div", "empty");
    e.appendChild(el("div", "ui", "NO SCORES YET"));
    e.appendChild(el("p", null, "The count runs every Monday. The first one hasn't landed yet."));
    host.appendChild(e);
    return;
  }

  // --- the board ----------------------------------------------------------
  // Three on a podium, the rest in rows. Every name is a way through to
  // the artist: trends.json carries a `youtube` URL for each — their own
  // channel where the counter found one (youtubeIsChannel), a search for
  // them where it didn't.
  const lbHead = el("div", "lb-head");
  lbHead.append(
    el("h1", null, "Most talked about"),
    el("div", "when", `Week ${doc.week || "—"} · ${artists.length} ranked · counted from YouTube titles`),
  );
  host.appendChild(lbHead);

  const nameLink = (a) => {
    if (!a.youtube) return el("span", null, a.name);
    const link = el("a", "sb-name-link", a.name);
    link.href = a.youtube;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = a.youtubeIsChannel ? `${a.name} on YouTube` : `Search YouTube for ${a.name}`;
    return link;
  };

  const podium = el("div", "podium");
  // Second, first, third — so the winner stands in the middle.
  for (const [pos, idx] of [[2, 1], [1, 0], [3, 2]]) {
    const a = artists[idx];
    const slot = el("div", `pod p${pos}`);
    slot.appendChild(el("div", "medal", String(pos)));
    if (!a) {
      slot.appendChild(el("b", null, "—"));
      podium.appendChild(slot);
      continue;
    }
    const who = el("b");
    who.appendChild(nameLink(a));
    slot.append(who, el("span", "big", `${a.mentions} ${a.mentions === 1 ? "mention" : "mentions"}`));
    if (a.weeks > 1) slot.appendChild(el("span", "small", `${a.weeks} weeks running`));
    podium.appendChild(slot);
  }
  host.appendChild(podium);

  const rows = el("div", "rows");
  for (const [i, a] of artists.entries()) {
    const row = el("div", "row");
    row.appendChild(el("div", "rk", String(i + 1)));

    const mid = el("div");
    const nm = el("span", "nm");
    nm.appendChild(nameLink(a));
    mid.appendChild(nm);
    const marks = [
      a.trend === "new" ? "NEW" : a.trend === "up" ? `UP ${a.delta}` : null,
      a.weeks > 1 ? `${a.weeks}-week streak` : null,
      a.chartRank ? `Hot 100 #${a.chartRank}` : null,
      // How many of this artist's videos were read properly rather than
      // judged on their title. A ratio here would imply a denominator
      // that does not mean what it looks like.
      `${a.sampled} sampled`,
    ].filter(Boolean);
    mid.appendChild(el("span", "mt", marks.join(" · ")));
    row.appendChild(mid);

    row.appendChild(el("div", `big${a.trend === "up" || a.trend === "new" ? " up" : ""}`, String(a.mentions)));
    rows.appendChild(row);
  }
  host.appendChild(rows);

  const how = block(host, "How this is counted");
  facts(how, [
    ["The seed.", "The Billboard Hot 100 says who is worth looking up this week."],
    ["The count.", "yt-dlp searches YouTube for videos naming them, and only videos that are not music count — talk, reaction, radio, podcast."],
    ["Their own uploads never count.", "An artist's channel is music by definition."],
    ["Weekly.", "A run every Monday, committed to the site. A week with no run leaves the last one standing."],
  ]);
}

// --- 03 How to Install ------------------------------------------------------

const STEPS = {
  android: [
    ["Download the APK.", "From Get uPod."],
    ["Tap it.", "Android will warn you. That warning is for apps from outside the store — this is one."],
    ["Allow this source.", "Settings opens; switch on Allow from this source, then go back."],
    ["Install.", "Open uPod and point it at your music folder."],
  ],
  windows: [["Run from source.", "cd upod-desktop && npm install && npm start"], ["No installer yet.", "Needs electron-builder adding to the project."]],
  macos: [["Run from source.", "cd upod-desktop && npm install && npm start"], ["No signed build.", "An unsigned .dmg would trip Gatekeeper on every Mac anyway."]],
  linux: [["Run from source.", "cd upod-desktop && npm install && npm start"], ["Want a launcher?", "scripts/install-desktop-integration.sh adds the icon and menu entry."]],
};

export function install(panel, v) {
  head(panel, "How to Install", "Not from a store, so there is one extra step. One.");

  const pick = v.build && STEPS[v.build] ? v.build : "android";
  const tabs = el("div", "tabs");
  const body = el("div");

  const paint = (key) => {
    for (const t of tabs.children) t.setAttribute("aria-selected", String(t.dataset.k === key));
    body.innerHTML = "";
    const b = block(body, BUILD_NAME[key]);
    const ol = el("ol", "steps");
    for (const [strong, rest] of STEPS[key]) {
      const li = el("li");
      li.appendChild(el("b", null, strong + " "));
      li.appendChild(document.createTextNode(rest));
      ol.appendChild(li);
    }
    b.appendChild(ol);
  };

  for (const key of Object.keys(STEPS)) {
    const t = el("button", "tab", BUILD_NAME[key]);
    t.type = "button";
    t.dataset.k = key;
    t.addEventListener("click", () => paint(key));
    tabs.appendChild(t);
  }
  panel.appendChild(tabs);
  panel.appendChild(body);
  paint(pick);
}

// --- 04 Account --------------------------------------------------------------

// --- 05 About -----------------------------------------------------------------

export function about(panel) {
  head(panel, "About uPod", "A music player that answers to you.");

  const what = block(panel, "What it is");
  facts(what, [
    ["Your files, your device.", "Point it at a folder. It reads tags, artwork and lyrics. Nothing is uploaded."],
    ["It fetches.", "Ask its Agent for a track, an album or a playlist. It shows you the channel before it downloads."],
    ["It tidies up.", "New arrivals get named and given artwork before joining the library."],
    ["It stays yours.", "No account, no server, nothing watching what you play. The music never leaves the device."],
  ]);

  const not = block(panel, "What it is not");
  facts(not, [
    ["Not in any store.", "It is a file you install yourself. That is the whole distribution model."],
    ["Not on iOS.", "iOS cannot install it, and it has no iOS build."],
    ["Not a subscription.", "There is nothing to pay and nothing to sign up for."],
    ["Not a liar about quality.", "It reports what the source served, not what it re-encoded."],
  ]);

  const bb = block(panel, "The billboard");
  bb.appendChild(el("p", null, "A weekly count of which artists people keep talking about in videos that are not music. It feeds the suggestions the Agent opens with."));

  // --- Contribute ---------------------------------------------------------
  const code = block(panel, "The code");
  code.appendChild(el("p", null, "uPod is open and the whole of it is on GitHub — the app, the desktop port and this site."));
  linkButton(buttons(code), "ka-tiso/uPod on GitHub", REPO_URL, { go: true, external: true });

  const how = block(panel, "Reporting something, or changing it");
  facts(how, [
    ["Found a bug?", "Open an issue. What you did, what happened, and which build — the version is on the Download page."],
    ["Fixed one?", "Fork it, branch from the branch your change belongs to, and open a pull request against that same branch."],
    ["Not sure where it goes?", "Open an issue first and say what you have in mind. That is cheaper than a pull request against the wrong branch."],
  ]);

  const branches = block(panel, "Which branch is which");
  facts(branches, [
    ["main", "This website, and the weekly billboard count that feeds it."],
    ["smartphone-mode", "The Android app — React under Capacitor, plus the native Java it needs."],
    ["desktop-mode", "The same app on the desktop, under Electron, with the native plugins shimmed."],
  ]);
  branches.appendChild(el("div", "small", "The two app branches share their source deliberately: a change made for the phone lands on the desktop on the next build. Keep them identical."));
}

// --- the locked view ------------------------------------------------------------

export function locked(panel, entry, g, v) {
  head(panel, entry.label, "Locked on this device.");
  readout(panel, v);

  if (v?.advice) {
    const b = block(panel, "The way in");
    b.appendChild(el("p", null, v.advice));
  }

  const can = block(panel, "What you can do here");
  facts(can, [
    ["The Billboard.", "The full scoreboard, open to everyone."],
    ["About.", "What uPod is, in a page."],
  ]);
  linkButton(buttons(can), "Open the Billboard", "#billboard", { go: true });
}
