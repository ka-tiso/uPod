// src/utils/openWebApp.js
// Opening the uPod Web site from inside the app.
//
// The way in is a double-tap on the brand mark in the sidebar. That is
// deliberately a gesture rather than a nav row: the site is not a part
// of the app, it is where you go to get the app onto another device and
// to manage an account, and a permanent row for something most people
// will use twice would be clutter on a sidebar that already earns its
// space.
//
// Three hosts, three ways out, all feature-detected:
//
//   * Desktop (Electron) has a real "open in the user's browser" call
//     on its preload bridge. Nothing else will do — window.open in
//     Electron makes another Electron window, which is emphatically not
//     what "open the website" means.
//   * Android: Capacitor's WebView sends an http(s) navigation it isn't
//     configured to handle to the system browser, so a plain
//     window.open is the whole implementation.
//   * A browser: a new tab.
//
// Nothing here knows the address. It comes from the setting in
// Settings > Agent suggestions, because that is already the one place
// the app is told where its web server lives, and having two fields for
// one address is how they end up disagreeing.

import { getWebBase } from "../agent/suggestions";

// Where the double-tap lands. The front page rather than the account
// page: it is the site's own front door, it carries the nav to
// everything else, and it is the page that knows how to get uPod onto
// whatever device is reading it.
const LANDING_PATH = "/";

function desktopOpener() {
  return typeof window !== "undefined" ? window.upodNative?.app?.openExternal : undefined;
}

// Whether there is any way to open a link at all. Used to decide
// whether the gesture should do something or say something.
export function canOpenExternally() {
  return Boolean(desktopOpener()) || (typeof window !== "undefined" && typeof window.open === "function");
}

export function openExternalUrl(url) {
  const openOnDesktop = desktopOpener();
  if (openOnDesktop) {
    try {
      openOnDesktop(url);
      return true;
    } catch {
      // Bridge present but unhappy; fall through to the generic path
      // rather than silently doing nothing.
    }
  }
  try {
    // noopener on principle: the opened page has no business holding a
    // reference back to the app's window.
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}

// Opens the configured uPod Web server, or reports why it can't.
//
// Returns { opened, reason }. The caller decides what to do about a
// failure — the sidebar sends the user to Settings, which is the only
// place the problem can actually be fixed.
export async function openWebApp(path = LANDING_PATH) {
  const base = await getWebBase();
  if (!base) return { opened: false, reason: "unconfigured" };
  if (!canOpenExternally()) return { opened: false, reason: "no-opener" };
  const opened = openExternalUrl(`${base}${path}`);
  return { opened, reason: opened ? null : "failed" };
}

// --- the gesture --------------------------------------------------------------

// How long after the first tap a second one still counts. 400ms is the
// usual platform figure for a double-tap; much longer and two unrelated
// taps on the logo start triggering it.
export const DOUBLE_TAP_MS = 400;

// A double-tap recogniser that works for both a mouse and a thumb.
//
// onDoubleClick alone would have been enough on the desktop, but on a
// touch screen it is unreliable — the WebView synthesises it from
// click pairs and swallows it often enough to make the gesture feel
// broken. Counting taps ourselves behaves the same everywhere, which
// for a hidden gesture matters more than usual: there is no label to
// tell anyone it should have worked.
export function makeDoubleTap(handler, { windowMs = DOUBLE_TAP_MS } = {}) {
  let last = 0;
  let timer = null;
  return function onTap(event) {
    const now = Date.now();
    if (now - last < windowMs) {
      last = 0;
      clearTimeout(timer);
      timer = null;
      // Stops the second tap also counting as a plain click on whatever
      // is underneath.
      event?.preventDefault?.();
      handler(event);
      return;
    }
    last = now;
    clearTimeout(timer);
    timer = setTimeout(() => {
      last = 0;
      timer = null;
    }, windowMs);
  };
}
