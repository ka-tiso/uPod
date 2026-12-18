// upod-web/public/js/views.js
// What each menu entry shows.
//
// House style, applied everywhere below: a heading, one line under it,
// then facts. No paragraph earns its place here unless it is answering
// something a button cannot.

import { shortReason, verdictWord, deviceName, BUILD_NAME } from "./copy.js";
import * as api from "./api.js";

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function head(panel, title, sub) {
  const h = el("div", "panel-head");
  h.appendChild(el("h1", "ui", title));
  if (sub) h.appendChild(el("div", "sub", sub));
  h.appendChild(el("div", "rule"));
  panel.appendChild(h);
  return h;
}

function block(panel, title) {
  const b = el("div", "block");
  if (title) b.appendChild(el("h2", null, title));
  panel.appendChild(b);
  return b;
}

function facts(parent, items) {
  const ul = el("ul", "facts");
  for (const [strong, rest] of items) {
    const li = el("li");
    if (strong) li.appendChild(el("b", null, strong + " "));
    li.appendChild(document.createTextNode(rest));
    ul.appendChild(li);
  }
  parent.appendChild(ul);
  return ul;
}

// --- the device readout, shared by Get uPod and every locked view --------

function readout(parent, v) {
  const r = el("div", `readout ${v.support}`);
  const glyph = el("div", "glyph");
  glyph.innerHTML = v.glyph || "";
  r.appendChild(glyph);
  const body = el("div", "body");
  body.appendChild(el("div", "what", deviceName(v)));
  body.appendChild(el("div", "why", shortReason(v)));
  r.appendChild(body);
  r.appendChild(el("div", `verdict ui ${v.support}`, verdictWord(v.support)));
  parent.appendChild(r);
  return r;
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
  slot.appendChild(el("div", "note", "Checking what is built…"));

  const m = await manifest();
  const build = v.build ? m.builds?.[v.build] : null;
  slot.innerHTML = "";

  if (!v.build) {
    slot.appendChild(el("div", "note bad", shortReason(v)));
  } else if (await present(build)) {
    const row = el("div", "btn-row");
    const a = el("a", "btn go ui", `Download ${BUILD_NAME[v.build] || v.build}`);
    a.href = build.file;
    a.setAttribute("download", "");
    row.appendChild(a);
    slot.appendChild(row);
    slot.appendChild(el("div", "hint", `${build.sizeLabel || ""} · ${build.filename || ""}`));
  } else {
    // Honest rather than a dead button: say it is not packaged and give
    // the two commands that do work.
    slot.appendChild(el("div", "note", "No packaged build yet. Runs from source today:"));
    const pre = el("pre");
    pre.appendChild(el("code", null, build?.howToBuild || "cd upod-desktop && npm install && npm start"));
    slot.appendChild(pre);
  }

  const all = block(panel, "Every version");
  const g = el("div", "grid two");
  const keys = ["android", "windows", "macos", "linux"];
  const there = await Promise.all(keys.map((k) => present(m.builds?.[k])));
  for (const [i, key] of keys.entries()) {
    const ok = there[i];
    const row = el("a", `btn ui${ok ? "" : " off"}`, `${BUILD_NAME[key]}${ok ? "" : " — from source"}`);
    row.href = ok ? m.builds[key].file : "#install";
    g.appendChild(row);
  }
  all.appendChild(g);
}

// --- 02 Billboard ----------------------------------------------------------

export async function billboard(panel) {
  head(panel, "The Billboard", "Who the internet keeps talking about. Not sales — conversation.");

  const host = el("div");
  panel.appendChild(host);
  host.appendChild(el("div", "empty", "Loading the board…"));

  let doc;
  try {
    const res = await fetch("/api/trends?limit=30", { cache: "no-cache" });
    doc = res.ok ? await res.json() : null;
  } catch {
    doc = null;
  }
  host.innerHTML = "";

  const artists = doc?.artists || [];
  if (!artists.length) {
    const e = el("div", "empty");
    e.appendChild(el("div", "ui", "NO SCORES YET"));
    e.appendChild(el("p", null, "The counter runs when the first account is made, then weekly."));
    host.appendChild(e);
    return;
  }

  const top = Math.max(...artists.map((a) => a.mentions)) || 1;

  // The billboard itself: posts, lamps, and the week's top three.
  const bb = el("div", "billboard");
  const board = el("div", "board");

  const lamps = el("div", "lamps");
  for (let i = 0; i < 7; i++) lamps.appendChild(el("i"));
  board.appendChild(lamps);

  const bh = el("div", "board-head");
  bh.appendChild(el("div", "kicker ui", "uPod Global Standings"));
  bh.appendChild(el("h2", "ui", "Most Talked About"));
  bh.appendChild(el("div", "week ui", `Week ${doc.week || "—"} · ${artists.length} ranked`));
  board.appendChild(bh);

  const podium = el("div", "podium");
  // Second, first, third — so the winner stands in the middle.
  for (const [pos, idx] of [[2, 1], [1, 0], [3, 2]]) {
    const a = artists[idx];
    const s = el("div", `slot p${pos}`);
    if (!a) { s.appendChild(el("div", "rank ui", "—")); podium.appendChild(s); continue; }
    s.appendChild(el("div", "rank ui", String(pos)));
    s.appendChild(el("div", "who", a.name));
    s.appendChild(el("div", "score", String(a.mentions)));
    s.appendChild(el("div", "unit ui", "MENTIONS"));
    podium.appendChild(s);
  }
  board.appendChild(podium);
  bb.appendChild(board);

  const posts = el("div", "posts");
  posts.appendChild(el("i"));
  posts.appendChild(el("i"));
  bb.appendChild(posts);
  host.appendChild(bb);

  // The full table, as a match scoreboard.
  const sb = el("div", "scoreboard");
  const h = el("div", "sb-head ui");
  h.appendChild(el("div", null, "#"));
  h.appendChild(el("div", null, "Artist"));
  h.appendChild(el("div", "c-score", "Mentions"));
  h.appendChild(el("div", "c-sample", "Checked"));
  sb.appendChild(h);

  for (const [i, a] of artists.entries()) {
    const row = el("div", `sb-row${i < 3 ? ` top${i + 1}` : ""}`);
    const bar = el("div", "bar");
    bar.style.width = `${Math.max(4, Math.round((a.mentions / top) * 100))}%`;
    row.appendChild(bar);

    row.appendChild(el("div", "sb-rank ui", String(i + 1)));

    const who = el("div", "sb-who");
    // The name is a way through to the artist: /api/trends carries a
    // `youtube` URL for each, their own channel where one was found
    // (youtubeIsChannel) and a search for them where it wasn't. Opened
    // in a new tab — the billboard is a place people read down, not a
    // place to be navigated away from.
    if (a.youtube) {
      const link = el("a", "sb-name-link", a.name);
      link.href = a.youtube;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = a.youtubeIsChannel ? `${a.name} on YouTube` : `Search YouTube for ${a.name}`;
      who.appendChild(link);
    } else {
      who.appendChild(el("div", null, a.name));
    }
    const tags = el("div", "tags");
    if (a.trend === "new") tags.appendChild(el("span", "sb-tag new ui", "NEW"));
    else if (a.trend === "up") tags.appendChild(el("span", "sb-tag up ui", `+${a.delta}`));
    if (a.weeks > 1) tags.appendChild(el("span", "sb-tag ui", `${a.weeks}W STREAK`));
    if (a.chartRank) tags.appendChild(el("span", "sb-tag ui", `CHART #${a.chartRank}`));
    if (tags.children.length) who.appendChild(tags);
    row.appendChild(who);

    row.appendChild(el("div", "sb-score ui", String(a.mentions)));
    // How many of this artist's videos were read properly rather than
    // judged on their title. A ratio here would imply a denominator that
    // does not mean what it looks like.
    row.appendChild(el("div", "sb-sample ui", String(a.sampled)));
    sb.appendChild(row);
  }
  host.appendChild(sb);

  const how = block(panel, "How it is scored");
  facts(how, [
    ["Not music.", "Only videos that are talk — interviews, reactions, podcasts, news."],
    ["Their own uploads never count.", "An artist's channel is music by definition."],
    ["Checked, not guessed.", "The last column is how many were read properly against the total."],
    ["Streaks break.", "Loud in October and quiet since is not trending now."],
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
  const tabs = el("div", "btn-row");
  const body = el("div");

  const paint = (key) => {
    for (const t of tabs.children) t.classList.toggle("go", t.dataset.k === key);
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
    const t = el("button", "btn small ui", BUILD_NAME[key]);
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

export async function account(panel) {
  head(panel, "Account", "Carries your playlists, lyrics and a compressed copy of your library between devices.");

  const host = el("div");
  panel.appendChild(host);

  async function paint() {
    host.innerHTML = "";
    let who = null;
    if (api.storedToken()) {
      try { who = await api.me(); } catch { who = null; }
    }

    if (who?.email) {
      const b = block(host, "Signed in");
      facts(b, [
        ["Account.", who.email],
        // quotaBytes is 0 or absent when the account has no limit, which
        // is now the default — "of 0 B" was the old code's answer to that.
        ["Stored.", who.quotaBytes
          ? `${api.humanBytes(who.usedBytes || 0)} of ${api.humanBytes(who.quotaBytes)}`
          : `${api.humanBytes(who.usedBytes || 0)} · no limit`],
      ]);
      const row = el("div", "btn-row");
      const out = el("button", "btn ui", "Sign out");
      out.type = "button";
      out.addEventListener("click", async () => { await api.logout(); paint(); });
      row.appendChild(out);
      b.appendChild(row);
      b.appendChild(el("div", "note", "Syncing from inside the app is not written yet. The account and its storage are."));
      return;
    }

    const b = block(host, "Sign in or create one");
    const mail = el("div", "field");
    mail.appendChild(el("label", null, "Email"));
    const mi = el("input"); mi.type = "email"; mi.autocomplete = "email";
    mail.appendChild(mi);
    b.appendChild(mail);

    const pass = el("div", "field");
    pass.appendChild(el("label", null, "Password"));
    const pi = el("input"); pi.type = "password"; pi.autocomplete = "current-password";
    pass.appendChild(pi);
    pass.appendChild(el("div", "hint", "Ten characters or more."));
    b.appendChild(pass);

    const msg = el("div");
    b.appendChild(msg);

    const run = async (fn) => {
      msg.innerHTML = "";
      try {
        await fn(mi.value.trim(), pi.value);
        paint();
      } catch (err) {
        msg.appendChild(el("div", "note bad", err?.message || "That did not work."));
      }
    };

    const row = el("div", "btn-row");
    const inBtn = el("button", "btn go ui", "Sign in");
    inBtn.type = "button";
    inBtn.addEventListener("click", () => run(api.login));
    const upBtn = el("button", "btn ui", "Create account");
    upBtn.type = "button";
    upBtn.addEventListener("click", () => run(api.register));
    row.append(inBtn, upBtn);
    b.appendChild(row);
    b.appendChild(el("div", "note", "Creating the first account also starts the billboard counter."));
  }

  paint();
}

// --- 05 About -----------------------------------------------------------------

export function about(panel) {
  head(panel, "About uPod", "A music player that answers to you.");

  const what = block(panel, "What it is");
  facts(what, [
    ["Your files, your device.", "Point it at a folder. It reads tags, artwork and lyrics. Nothing is uploaded."],
    ["It fetches.", "Ask its Agent for a track, an album or a playlist. It shows you the channel before it downloads."],
    ["It tidies up.", "New arrivals get named and given artwork before joining the library."],
    ["It follows you.", "With an account, playlists and lyrics move between devices."],
  ]);

  const not = block(panel, "What it is not");
  facts(not, [
    ["Not in any store.", "It is a file you install yourself. That is the whole distribution model."],
    ["Not on iOS.", "iOS cannot install it, and it has no iOS build."],
    ["Not a subscription.", "There is nothing to pay and no account required to play your own music."],
    ["Not a liar about quality.", "It reports what the source served, not what it re-encoded."],
  ]);

  const bb = block(panel, "The billboard");
  bb.appendChild(el("p", null, "A weekly count of which artists people keep talking about in videos that are not music. It feeds the suggestions the Agent opens with."));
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
  const row = el("div", "btn-row");
  const a = el("a", "btn go ui", "Open the Billboard");
  a.href = "#billboard";
  row.appendChild(a);
  can.appendChild(row);
}
