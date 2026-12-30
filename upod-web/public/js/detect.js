// upod-web/public/js/detect.js
// Works out what the visitor is on, and whether uPod can actually run on
// it.
//
// The important half of this file is the "no" half. uPod is not a
// universal app and it is better to say exactly why it won't work than
// to offer a download that fails after it lands — so every unsupported
// verdict here carries a real, checkable reason taken from the build
// configuration rather than a shrug:
//
//   * android/app/build.gradle sets `abiFilters "arm64-v8a"`, because
//     youtubedl-android bundles CPython, ffmpeg and quickjs as native
//     libraries. A 32-bit or x86 Android device cannot install the APK
//     at all.
//   * android/variables.gradle sets minSdkVersion 24, so Android 6 and
//     below are out.
//   * There is no iOS target in the project (Capacitor has only the
//     android platform added), and no route to sideload one even if
//     there were.
//
// Pure and side-effect free, so it can be tested without a browser — see
// test/detect.test.mjs.

// Kept in step with the build. If either changes, this is the other
// place to change.
export const REQUIREMENTS = {
  androidMinVersion: 7,
  androidMinSdk: 24,
  androidAbi: "arm64-v8a",
};

// --- platform ------------------------------------------------------------

// `hints` is the shape navigator.userAgentData.getHighEntropyValues()
// returns; it is optional, because only Chromium offers it and the UA
// string has to be enough on its own everywhere else.
export function detectPlatform(ua = "", hints = {}) {
  const s = String(ua);
  const platform = String(hints.platform || "");

  // iPadOS 13+ reports itself as a Mac, and the only reliable tell is
  // that a Mac doesn't have a touch screen. Checked before macOS for
  // exactly that reason.
  const iPadMasqueradingAsMac =
    /Macintosh/.test(s) && typeof hints.maxTouchPoints === "number" && hints.maxTouchPoints > 1;

  if (/iPhone|iPod/.test(s)) return { os: "ios", device: "phone", name: "iPhone" };
  if (/iPad/.test(s) || iPadMasqueradingAsMac) return { os: "ios", device: "tablet", name: "iPad" };

  // Android has to be tested before Linux: every Android UA also says
  // Linux, and an Android phone offered a .deb would be nobody's idea of
  // a good time.
  if (/Android/.test(s) || platform === "Android") {
    // The user-agent string is not a reliable source for this any more.
    // Chrome froze the Android version it reports at 10 as part of UA
    // reduction, so every modern Chrome visitor looks like Android 10
    // whatever they are actually running — which made this page tell a
    // phone on Android 16 that it was on 10.
    //
    // The high-entropy platformVersion hint carries the real number, and
    // is already requested alongside the ones Windows uses. The UA regex
    // stays as the fallback for browsers that have no hints (Firefox)
    // and for older Chrome, where the UA was still honest.
    const hinted = Number(String(hints.platformVersion || "").split(".")[0]);
    const m = s.match(/Android\s+([0-9]+)(?:\.([0-9]+))?/);
    const fromUa = m ? Number(m[1]) + (m[2] ? Number(m[2]) / 10 : 0) : null;
    const version = Number.isFinite(hinted) && hinted > 0 ? hinted : fromUa;
    // A "Mobile" token is how Android distinguishes a phone from a
    // tablet; its absence is the tablet case.
    const device = /Mobile/.test(s) ? "phone" : "tablet";
    // ChromeOS can run Android apps, but only through the Play Store
    // unless developer mode is on — a different conversation from a
    // phone's, so it is kept apart.
    if (/CrOS/.test(s)) return { os: "chromeos", device: "laptop", name: "ChromeOS", androidVersion: version };
    return { os: "android", device, name: "Android", androidVersion: version };
  }

  if (/CrOS/.test(s) || platform === "Chrome OS" || platform === "Chromium OS") {
    return { os: "chromeos", device: "laptop", name: "ChromeOS" };
  }

  if (/Windows NT/.test(s) || platform === "Windows") {
    // Windows 11 still says "Windows NT 10.0" in the UA; only the
    // high-entropy platformVersion can tell them apart, and only on
    // Chromium. Not that it matters for a verdict — both are fine — but
    // naming the right one reads as competence rather than guesswork.
    const major = Number(String(hints.platformVersion || "").split(".")[0] || 0);
    return { os: "windows", device: "desktop", name: major >= 13 ? "Windows 11" : "Windows" };
  }

  if (/Mac OS X|Macintosh/.test(s) || platform === "macOS") {
    return { os: "macos", device: "desktop", name: "macOS" };
  }

  if (/Linux|X11/.test(s) || platform === "Linux") {
    return { os: "linux", device: "desktop", name: "Linux" };
  }

  // Deliberately last and deliberately specific: a games console or a
  // TV should be told it's a games console or a TV, not "unknown".
  if (/PlayStation|Xbox|Nintendo/.test(s)) return { os: "console", device: "console", name: "a games console" };
  if (/SMART-TV|SmartTV|Tizen|Web0S|webOS|AppleTV|GoogleTV|BRAVIA/.test(s)) {
    return { os: "tv", device: "tv", name: "a smart TV" };
  }

  return { os: "unknown", device: "unknown", name: "this device" };
}

// --- architecture --------------------------------------------------------

// 32-bit vs 64-bit, which for Android is the difference between the APK
// installing and not. Returns "64", "32" or null when it genuinely
// cannot be known — and null has to stay null, because guessing here
// produces either a download that fails or a refusal that was wrong.
export function detectBitness(ua = "", hints = {}) {
  if (hints.bitness === "64" || hints.bitness === "32") return hints.bitness;
  if (/arm64|aarch64|x86_64|Win64|WOW64|amd64/i.test(ua)) return "64";
  if (/armv7|armeabi|i686|i386/i.test(ua)) return "32";
  return null;
}

// --- the verdict ---------------------------------------------------------

// Returns:
//   build    — which artifact to offer, or null when there isn't one
//   support  — "yes" | "caveat" | "no"
//   reason   — why, in words, for "caveat" and "no"
//   advice   — what they can do about it, when there is something
export function verdict(ua = "", hints = {}) {
  const platform = detectPlatform(ua, hints);
  const bitness = detectBitness(ua, hints);
  const base = { platform, bitness };

  switch (platform.os) {
    case "android": {
      const v = platform.androidVersion;
      if (v != null && v < REQUIREMENTS.androidMinVersion) {
        return {
          ...base,
          support: "no",
          build: null,
          reason:
            `uPod needs Android ${REQUIREMENTS.androidMinVersion} or newer (API level ` +
            `${REQUIREMENTS.androidMinSdk}), and this device reports Android ${v}. ` +
            `Android would refuse to install the APK rather than install a broken copy.`,
          advice: "If this is a spare or older handset, uPod Desktop on a computer is the way in instead.",
        };
      }
      if (bitness === "32") {
        return {
          ...base,
          support: "no",
          build: null,
          reason:
            `This device reports a 32-bit processor, and the uPod APK is built for ` +
            `${REQUIREMENTS.androidAbi} (64-bit ARM) only. That isn't a packaging oversight: uPod ` +
            `downloads music by running a real copy of yt-dlp, which means a bundled CPython, ffmpeg ` +
            `and quickjs as native libraries. Shipping every architecture would roughly triple the ` +
            `download for everyone else.`,
          advice: "Almost every Android phone sold since about 2016 is 64-bit, so a newer handset will work.",
        };
      }
      return {
        ...base,
        support: bitness === "64" ? "yes" : "caveat",
        build: "android",
        reason:
          bitness === "64"
            ? null
            : `Your browser won't tell us whether this is a 64-bit device, and the APK is ` +
              `${REQUIREMENTS.androidAbi} only. Practically every Android phone from the last several ` +
              `years is 64-bit, so this will almost certainly be fine — and if it isn't, Android will ` +
              `simply decline to install it rather than break anything.`,
        advice: null,
      };
    }

    case "windows":
    case "macos":
    case "linux":
      return { ...base, support: "yes", build: platform.os, reason: null, advice: null };

    case "ios":
      return {
        ...base,
        support: "no",
        build: null,
        reason:
          `Regrettably, no — and not because of anything we can fix. uPod is distributed as a file you ` +
          `install yourself, and iOS has no equivalent: an app from outside the App Store needs a paid ` +
          `Apple developer account, has to be re-signed every seven days, and still can't be handed out ` +
          `as a download. uPod also has no iOS build at all — the project only has an Android target. ` +
          `And the part that matters most, downloading audio with yt-dlp, means running a bundled ` +
          `interpreter, which App Store rules don't allow in any case.`,
        advice:
          "uPod Desktop runs on a Mac, though, and reads the same music folder — so a Mac in the house is the way in, even if the iPhone isn't.",
      };

    case "chromeos":
      return {
        ...base,
        support: "caveat",
        build: "android",
        reason:
          `ChromeOS can run Android apps, but only ones from the Play Store unless Linux or developer ` +
          `mode is switched on. uPod isn't on the Play Store, so the APK needs one of those turned on ` +
          `first — and some managed or school Chromebooks don't allow it at all.`,
        advice:
          "With Linux (Crostini) enabled you can also run uPod Desktop, which is usually the easier of the two.",
      };

    case "console":
    case "tv":
      return {
        ...base,
        support: "no",
        build: null,
        reason:
          `uPod can't run on ${platform.name}. There's no way to install your own software on one, and ` +
          `nothing to install even if there were — uPod is an Android app and a desktop app, and this is ` +
          `neither.`,
        advice: "Open this page on a phone or a computer and it'll sort you out.",
      };

    default:
      return {
        ...base,
        support: "caveat",
        build: null,
        reason:
          `We can't tell what this device is, which usually means a browser that hides it on purpose — ` +
          `fair enough. uPod runs on Android 7+ (64-bit) and on Windows, macOS and Linux.`,
        advice: "Pick whichever of those you're on from the list below.",
      };
  }
}

// Reads the live environment. Separated from verdict() so the logic
// above stays testable with made-up inputs.
export async function detectThisDevice() {
  const nav = typeof navigator === "undefined" ? {} : navigator;
  const hints = { maxTouchPoints: nav.maxTouchPoints };

  // Chromium hides the useful parts of the UA behind an async call, and
  // it can reject (permissions policy, older versions) — so a failure
  // here falls back to the UA string rather than stopping.
  if (nav.userAgentData?.getHighEntropyValues) {
    try {
      Object.assign(
        hints,
        await nav.userAgentData.getHighEntropyValues(["platform", "platformVersion", "architecture", "bitness"])
      );
    } catch {
      /* UA string it is */
    }
  }

  return verdict(nav.userAgent || "", hints);
}
