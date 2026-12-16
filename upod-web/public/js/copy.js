// upod-web/public/js/copy.js
// Every string the menu shows, in one place, kept short on purpose.
//
// detect.js explains a verdict in full paragraphs, which is right for a
// support page and wrong for a menu. This is the menu's version: a label,
// one line of why, and nothing else. The long form still exists in
// detect.js for anyone who wants it.

// Platform marks, drawn rather than typed. Emoji were the cheapest-looking
// thing on the old page, and the Apple ones are a private-use glyph that
// renders as a blank box anywhere that is not an Apple device — which is
// most of the devices this has to tell the truth to.
const SVG = (d, extra = "") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${extra}${d ? `<path d="${d}"/>` : ""}</svg>`;

export const PLATFORM_GLYPH = {
  // a handset
  android: SVG("M7 4h10v16H7z M10 18h4", ""),
  ios:     SVG("M7 3h10v18H7z M10 18.5h4"),
  // a monitor
  windows: SVG("M3 5h18v11H3z M8 20h8 M12 16v4"),
  macos:   SVG("M3 5h18v11H3z M8 20h8 M12 16v4"),
  linux:   SVG("M3 5h18v11H3z M8 20h8 M12 16v4"),
  chromeos: SVG("M3 5h18v11H3z M8 20h8 M12 16v4"),
  // a gamepad
  console: SVG("M6 9h12a4 4 0 0 1 0 8H6a4 4 0 0 1 0-8z M9 11v4 M7 13h4 M16 12.5h.01 M18 14.5h.01"),
  tv:      SVG("M3 6h18v12H3z M8 21h8"),
  unknown: SVG("M12 17h.01 M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4v.3"),
};

export const BUILD_NAME = {
  android: "Android APK",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

// One line. Why this device is or is not allowed in.
export function shortReason(v) {
  const os = v?.platform?.os;
  if (os === "ios") return "iOS only installs from the App Store. uPod is not there, and cannot be.";
  if (os === "console" || os === "tv") return "This device does not install outside software.";
  if (os === "android" && v.support === "no") {
    return v.bitness === "32" ? "uPod needs a 64-bit phone." : "uPod needs Android 7 or newer.";
  }
  if (os === "chromeos") return "Works, but Android apps or Linux must be switched on first.";
  if (v?.support === "caveat" && os === "unknown") return "Could not read this device. Pick your platform by hand.";
  if (v?.support === "caveat") return "Should work. Your browser will not confirm the details.";
  return "Everything on this menu is open to you.";
}

export function verdictWord(support) {
  return support === "yes" ? "SUPPORTED" : support === "caveat" ? "PROBABLY" : "NOT SUPPORTED";
}

// What a device is called in the readout.
export function deviceName(v) {
  const p = v?.platform || {};
  if (p.os === "android") return p.androidVersion ? `Android ${p.androidVersion}` : "Android";
  return p.name || "Unknown device";
}
