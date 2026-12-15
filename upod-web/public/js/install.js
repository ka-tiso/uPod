// upod-web/public/js/install.js
// Tabs for the installing page, opened on whichever platform the visitor
// is actually on.
//
// The ordering of the three ways a tab gets chosen matters: a link with
// a #fragment is an explicit request and always wins, because somebody
// following "why not iOS?" from the download page must land on the iOS
// panel even from an Android phone.

import { detectThisDevice } from "./detect.js";

const tabs = [...document.querySelectorAll(".tab")];
const panels = [...document.querySelectorAll("[data-panel]")];

function show(name) {
  if (!tabs.some((t) => t.dataset.tab === name)) return false;
  for (const t of tabs) t.setAttribute("aria-selected", String(t.dataset.tab === name));
  for (const p of panels) p.hidden = p.id !== name;
  return true;
}

for (const t of tabs) {
  t.addEventListener("click", () => {
    show(t.dataset.tab);
    // Keeps the URL shareable without adding a history entry per tap.
    history.replaceState(null, "", `#${t.dataset.tab}`);
  });
}

window.addEventListener("hashchange", () => show(location.hash.slice(1)));

async function start() {
  // 1. An explicit fragment.
  if (show(location.hash.slice(1))) return;

  // 2. What the download page worked out a moment ago, if they came
  //    from there — saves repeating the detection.
  try {
    const remembered = sessionStorage.getItem("upod.platform");
    if (remembered && show(remembered)) return;
  } catch {
    /* private mode */
  }

  // 3. Detect from scratch, for someone who landed here directly.
  const v = await detectThisDevice();
  // ChromeOS installs the Android build, so it reads the Android panel.
  show(v.platform.os === "chromeos" ? "android" : v.platform.os);
}

start();
