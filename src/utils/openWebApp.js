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
//   * Android: Capacitor's WebView sends an http(s) *navigation* it
//     isn't configured to handle to the system browser, so assigning
//     location.href is the implementation. window.open is not — it
//     needs onCreateWindow, which Capacitor does not implement, and it
//     fails silently. See openExternalUrl.
//   * A browser: a new tab.
//
// The address is VITE_UPOD_WEB_URL, set at build time (see
// src/config/servers.js). It used to be read from a box in Settings that
// started empty, which meant this gesture did nothing at all on a fresh
// install — the app had no idea where its own website was.

import { webUrl } from "../config/servers";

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

// Is this the app running inside Capacitor's WebView, rather than a
// browser or the Electron build? Read off the global rather than
// imported, so this module stays free of plugin imports and behaves the
// same under the desktop shims.
function isCapacitorNative() {
  try {
    return window.Capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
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

  // Android. This branch exists because window.open does NOT work here,
  // despite the comment at the top of this file having claimed it was
  // "the whole implementation" — it was, and that is why the gesture
  // did nothing on a real phone.
  //
  // Capacitor sends an http(s) *navigation* it isn't configured to
  // handle to the system browser: BridgeWebViewClient.shouldOverrideUrlLoading
  // calls Bridge.launchIntent, which fires an ACTION_VIEW intent for any
  // host outside the app's own and returns true, so the WebView stays
  // where it is. A window.open never reaches that code — it goes to
  // WebChromeClient.onCreateWindow, which Capacitor does not implement
  // and which needs setSupportMultipleWindows anyway, so it silently
  // returns null and nothing happens.
  //
  // Assigning location.href is therefore the Android implementation,
  // and it does not navigate the app away: the bridge claims the URL
  // first.
  if (isCapacitorNative()) {
    try {
      window.location.href = url;
      return true;
    } catch {
      return false;
    }
  }

  try {
    // noopener on principle: the opened page has no business holding a
    // reference back to the app's window.
    //
    // A blocked popup returns null. Reported as a failure rather than a
    // cheerful true, because the caller turns that into "here is where
    // to fix it" — which beats a gesture that looks broken.
    return Boolean(window.open(url, "_blank", "noopener,noreferrer"));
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
  const base = webUrl();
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
