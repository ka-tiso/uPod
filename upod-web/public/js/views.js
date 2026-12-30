// upod-web/public/js/views.js
// What each menu entry shows.
//
// House style, applied everywhere below: a heading, one line under it,
// then facts. No paragraph earns its place here unless it is answering
// something a button cannot.

import { shortReason, verdictWord, deviceName, BUILD_NAME } from "./copy.js";

// The repository every "the code" link on this site points at. It was
// referenced twice below before it was ever declared, which threw a
// ReferenceError part-way through painting Get uPod and About — and
// because menu.js awaits the render, the Back button never arrived.
const REPO_URL = "https://github.com/ka-tiso/uPod";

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

// 01 › This device. The one build that matters to whoever is reading,
// and nothing else: "every version" is its own page now, one step away.
export async function downloadDevice(panel, v) {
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

  const where = block(panel, "Where these come from");
  where.appendChild(el("p", null, "The Android build is attached to a release on GitHub. The desktop runs from source — the steps are under How to Install."));
  linkButton(buttons(where), "Releases on GitHub", `${REPO_URL}/releases`, { external: true });
}

// 01 › Every version. The whole table, for the person downloading on one
// device to install on another.
export async function downloadAll(panel) {
  head(panel, "Every version", "What exists, for every platform uPod runs on.");

  const all = block(panel, null);
  const g = el("div", "alts");
  const keys = ["android", "windows", "macos", "linux"];
  const m = await manifest();
  const there = await Promise.all(keys.map((k) => present(m.builds?.[k])));
  for (const [i, key] of keys.entries()) {
    const ok = there[i];
    const tile = el("a", "alt");
    tile.href = ok ? m.builds[key].file : `#install-${key}`;
    tile.appendChild(el("b", null, BUILD_NAME[key]));
    tile.appendChild(el("span", null, ok ? `${m.builds[key].sizeLabel || "ready"} · from GitHub releases` : "From source — see How to Install"));
    g.appendChild(tile);
  }
  all.appendChild(g);
  // Listed rather than left out: "where is the iPhone version?" is the
  // first question this page should answer, and a silent omission reads
  // as an oversight instead of a decision.
  all.appendChild(el("div", "n bad", "iPhone: not possible. Apple allows no app that bundles a downloader like yt-dlp, and sideloading an unsigned app expires after seven days — so there is no iOS build and no way to offer one."));

  linkButton(buttons(all), "Releases on GitHub", `${REPO_URL}/releases`, { external: true });
}

// --- 02 Billboard ----------------------------------------------------------

// 02 › This week. The board itself; the method is next door.
export async function billboardWeek(panel) {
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
    // An empty board is exactly when someone wants to know what it would
    // have shown, so the explanation has to be reachable from here too.
    linkButton(buttons(host), "How it's counted", "#billboard-how", { go: true });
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
    // "Ranked by mentions" sits on the board itself, because the order
    // is the first thing a reader questions and the answer is one word.
    el("div", "when", `Week ${doc.week || "—"} · ${artists.length} ranked by mentions · counted from YouTube titles`),
  );
  host.appendChild(lbHead);

  // A week whose lookups mostly failed still goes up — a partial board
  // beats none — but it does not get to look like a measurement. Said
  // here, on the board, because this is where the numbers are read.
  if (doc.unverified) {
    const note = el("div", "unverified");
    note.appendChild(el("span", "ui", "UNVERIFIED THIS WEEK"));
    note.appendChild(
      el(
        "p",
        null,
        "Most of this week's videos couldn't be checked properly, so these counts are rougher than usual. The board is still here; treat the order as a hint rather than a result.",
      ),
    );
    host.appendChild(note);
  }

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

  // The way to the method, from the place the question occurs to people:
  // looking at an order and wondering what decided it.
  const why = block(host, null);
  why.appendChild(el("p", null, "Wondering what decided this order? Mentions, and nothing else — chart position buys nobody a place."));
  linkButton(buttons(why), "How it's counted", "#billboard-how", { go: true });
}

// 02 › How it's counted. The method, on its own page, because the board
// is the thing people came for and the method is the thing they ask
// about second.
export async function billboardHow(panel) {
  head(panel, "How it's counted", "An eavesdropping contest. Nobody wins by selling records.");

  const one = block(panel, "The short version");
  one.appendChild(el("p", null, "We listen for how often the internet says your name out loud, and the one it says most goes on top. That is the whole trick. The number next to each name is the count, so the board never ranks by anything you cannot see."));

  facts(block(panel, "Where the names come from"), [
    ["The Hot 100 is the guest list.", "It tells us who to go looking for this week. It does not get a say in the seating plan."],
    ["Then we go listening.", "We search YouTube for videos with their name in the title, and only count the ones that are people talking — chat shows, reactions, radio, podcasts."],
    ["Singing doesn't count.", "A music video is the artist talking about themselves, which is not gossip, it is advertising."],
    ["Their own channel never counts.", "Clapping for yourself is free. We don't score it."],
  ]);

  facts(block(panel, "How the order is decided"), [
    ["Most mentions wins.", "Ten mentions beats nine. Nine beats one. There is no secret sauce and no thumb on the scale."],
    ["Chart position buys nothing.", "The biggest song in the country can land at the bottom if nobody talked about it. That happens, and we leave it where it falls."],
    ["Ties go to the regulars.", "Level on mentions? Whoever has been in the conversation week after week edges it, then whoever is climbing fastest."],
    ["Nobody pays to be here.", "There is no promotion, no sponsorship and no way to buy a place. We could not sell you one if you asked."],
  ]);

  facts(block(panel, "When it happens"), [
    ["Monday mornings.", "The count runs once a week and writes the result straight into this page."],
    ["A quiet week keeps last week's board.", "If the count comes back with nothing, it refuses to publish rather than wipe the board clean."],
    ["Small numbers are normal.", "This counts conversation, not plays. A week where the top name hit four is an ordinary week, not a broken one."],
  ]);

  // What actually did the counting this week. Two ways of reading a
  // video's category are not equally good, and a reader comparing one
  // week against another deserves to know which they are looking at.
  let doc = null;
  try {
    const res = await fetch("/data/trends.json", { cache: "no-cache" });
    doc = res.ok ? await res.json() : null;
  } catch {
    doc = null;
  }
  if (doc?.method) {
    const HOW = {
      "youtube-api": [
        "YouTube's own API, this week.",
        "Every video was opened and its real category read, so the music/talk split is YouTube's answer rather than our guess.",
      ],
      "yt-dlp": [
        "Read off the public pages this week.",
        "No API key was in play, so some videos were judged on their titles alone. Accurate enough for the shape of the board, less so for any single number.",
      ],
      mixed: [
        "Both ways, this week.",
        "Some artists were counted through YouTube's API and the rest off the public pages — usually because the day's API allowance ran out partway through.",
      ],
    };
    const [title, detail] = HOW[doc.method] || ["Counted.", "The method for this week isn't recorded."];
    const verified =
      doc.attempted > 0 ? [["Checked properly.", `${doc.verified} of ${doc.attempted} artists had their videos' categories read directly.`]] : [];
    facts(block(panel, "How this week was counted"), [[title, detail], ...verified]);
  }

  const feeds = block(panel, "What it feeds");
  feeds.appendChild(el("p", null, "The same count writes the suggestions the app's Agent opens with, so the chips you see in uPod are this week's board."));
  linkButton(buttons(feeds), "See this week's board", "#billboard-week", { go: true });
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

// One platform, one page. The tab strip that used to sit here asked the
// reader to find their own platform inside a page that had already
// opened; the menu asks the same question one step earlier, where a
// menu is the thing doing the asking.
// BUILD_NAME names the file ("Android APK"), which reads wrong in a
// heading — "Install on Android APK". These name the platform.
const PLATFORM = { android: "Android", windows: "Windows", macos: "macOS", linux: "Linux" };

export function installFor(key) {
  return function installPlatform(panel, v) {
    head(panel, `Install on ${PLATFORM[key]}`, "Not from a store, so there is one extra step. One.");

    // Only on the page for the device actually reading it — elsewhere the
    // readout would be answering a question nobody asked.
    if (v?.build === key) readout(panel, v);

    const b = block(panel, null);
    const ol = el("ol", "steps");
    for (const [strong, rest] of STEPS[key]) {
      const li = el("li");
      li.appendChild(el("b", null, strong + " "));
      li.appendChild(document.createTextNode(rest));
      ol.appendChild(li);
    }
    b.appendChild(ol);

    if (key === "android") linkButton(buttons(b), "Get the APK", "#download-device", { go: true });
    else linkButton(buttons(b), "Source on GitHub", REPO_URL, { external: true });
  };
}

// The fifth entry under How to Install, and the only one that is an
// answer rather than a set of steps.
export function installIos(panel) {
  head(panel, "iPhone & iPad", "There is no build, and there is no way to make one.");

  facts(block(panel, null), [
    ["The downloader is the problem.", "uPod bundles yt-dlp. Apple allows no app on the App Store that downloads media this way, so the store is closed to it."],
    ["Sideloading expires.", "A free developer account signs an app for seven days. After that it stops opening until you plug it back into a Mac."],
    ["It is not a missing feature.", "Nothing in uPod is waiting to be ported. The platform forbids the app, so there is no iOS version to wait for."],
  ], "bad");

  const instead = block(panel, "What works instead");
  instead.appendChild(el("p", null, "The billboard is a web page — it opens on an iPhone like anything else. For the player itself, uPod runs on Android and on the desktop."));
  linkButton(buttons(instead), "Open the Billboard", "#billboard-week", { go: true });
}

// --- 04 Contribute ------------------------------------------------------------

export function contributeSource(panel) {
  head(panel, "Source code", "All of it, in one repository.");

  const code = block(panel, null);
  code.appendChild(el("p", null, "uPod is open and the whole of it is on GitHub — the app, the desktop port and this site."));
  linkButton(buttons(code), "ka-tiso/uPod on GitHub", REPO_URL, { go: true, external: true });

  facts(block(panel, "What is in it"), [
    ["The app.", "React under Capacitor for Android, and the same source under Electron for the desktop."],
    ["This site.", "Static HTML, CSS and ES modules. No framework and no build step."],
    ["The count.", "The weekly billboard job, which runs on GitHub Actions and commits its answer."],
  ]);
}

export function contributeIssue(panel) {
  head(panel, "Report a problem", "What you did, what happened, and which build.");

  facts(block(panel, null), [
    ["Found a bug?", "Open an issue. What you did, what happened, and which build — the version is on the Get uPod page."],
    ["Fixed one?", "Fork it, branch from the branch your change belongs to, and open a pull request against that same branch."],
    ["Not sure where it goes?", "Open an issue first and say what you have in mind. That is cheaper than a pull request against the wrong branch."],
  ]);

  const row = buttons(block(panel, null));
  linkButton(row, "Open an issue", `${REPO_URL}/issues/new`, { go: true, external: true });
  linkButton(row, "Existing issues", `${REPO_URL}/issues`, { external: true });
}

export function contributeBranches(panel) {
  head(panel, "Branches & running it locally", "Which branch is which, and how to start it.");

  const branches = block(panel, "Which branch is which");
  facts(branches, [
    ["main", "This website, and the weekly billboard count that feeds it."],
    ["smartphone-mode", "The Android app — React under Capacitor, plus the native Java it needs."],
    ["desktop-mode", "The same app on the desktop, under Electron, with the native plugins shimmed."],
    ["wip/*", "Parked and unfinished. Account sync is there — it would carry a library between devices, and it needs a server to hold accounts, which uPod deliberately does not have. Nothing on these branches is running anywhere."],
  ]);
  branches.appendChild(el("div", "small", "The two app branches share their source deliberately: a change made for the phone lands on the desktop on the next build. Keep them identical."));

  const run = block(panel, "Running it locally");
  const pre = el("pre");
  pre.appendChild(el("code", null,
    "git clone https://github.com/ka-tiso/uPod\n" +
    "cd uPod\n\n" +
    "# the desktop app\n" +
    "git checkout desktop-mode\n" +
    "npm install\n" +
    "cd upod-desktop && npm install && npm run setup && npm start\n\n" +
    "# this site — no build step, just serve it\n" +
    "git checkout main\n" +
    "npx serve upod-web/public"));
  run.appendChild(pre);
  run.appendChild(el("div", "small", "npm run setup fetches yt-dlp into upod-desktop/bin; without it the Agent cannot search or download."));
}

// --- 05 About -----------------------------------------------------------------

export function aboutWhat(panel) {
  head(panel, "What it is", "A music player that answers to you.");

  facts(block(panel, null), [
    ["Your files, your device.", "Point it at a folder. It reads tags, artwork and lyrics. Nothing is uploaded."],
    ["It fetches.", "Ask its Agent for a track, an album or a playlist. It shows you the channel before it downloads."],
    ["It tidies up.", "New arrivals get named and given artwork before joining the library."],
    ["It stays yours.", "No account, no server, nothing watching what you play. The music never leaves the device."],
  ]);

  const bb = block(panel, "The billboard");
  bb.appendChild(el("p", null, "A weekly count of which artists people keep talking about in videos that are not music. It feeds the suggestions the Agent opens with."));
  linkButton(buttons(bb), "Open the Billboard", "#billboard-week", { go: true });
}

export function aboutNot(panel) {
  head(panel, "What it isn't", "The four things people expect, and why none of them is here.");

  facts(block(panel, null), [
    ["Not in any store.", "It is a file you install yourself. That is the whole distribution model."],
    ["Not on iOS.", "iOS cannot install it, and it has no iOS build."],
    ["Not a subscription.", "There is nothing to pay and nothing to sign up for."],
    ["Not a liar about quality.", "It reports what the source served, not what it re-encoded."],
  ]);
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
  linkButton(buttons(can), "Open the Billboard", "#billboard-week", { go: true });
}
