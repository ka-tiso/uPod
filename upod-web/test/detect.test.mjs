// upod-web/test/detect.test.mjs
// Run with: node upod-web/test/detect.test.mjs
//
// Real user-agent strings, checked against the verdict the downloader
// would give. The ones that matter most are the refusals: a wrong "yes"
// hands someone a file that can't install, and a wrong "no" turns away
// somebody the app would have worked for.
import { detectPlatform, detectBitness, verdict } from "../public/js/detect.js";

let pass = 0;
let fail = 0;
function is(name, got, want) {
  if (got === want) {
    pass++;
  } else {
    fail++;
    console.log(`  FAIL ${name}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`);
  }
}

const UA = {
  androidPhone:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  androidOld:
    "Mozilla/5.0 (Linux; Android 5.1.1; SM-J120F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.0.0 Mobile Safari/537.36",
  androidTablet:
    "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  android32:
    "Mozilla/5.0 (Linux; Android 8.1.0; armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  ipadOld:
    "Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.0 Mobile/15E148 Safari/604.1",
  ipadModern:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  macArm:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15",
  win10:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  chromeos:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  ps5: "Mozilla/5.0 (PlayStation; PlayStation 5/2.26) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0 Safari/605.1.15",
  tizen:
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/6.0 TV Safari/537.36",
  curl: "curl/8.4.0",
};

console.log("\n== platform ==");
is("Android phone", detectPlatform(UA.androidPhone).os, "android");
is("  …is a phone", detectPlatform(UA.androidPhone).device, "phone");
is("  …version 14", detectPlatform(UA.androidPhone).androidVersion, 14);
is("Android tablet", detectPlatform(UA.androidTablet).device, "tablet");
is("Old Android version", detectPlatform(UA.androidOld).androidVersion, 5.1);
// Chrome's UA reduction freezes the reported Android version at 10, so
// a phone on 16 claimed to be on 10 and the Download page printed that.
// The high-entropy hint carries the truth and has to win.
is(
  "a frozen 'Android 10' UA defers to the platformVersion hint",
  detectPlatform("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", { platformVersion: "16.0.0" }).androidVersion,
  16
);
// …but a browser that sends no hints must still get the UA's answer.
is(
  "  …and falls back to the UA when there is no hint",
  detectPlatform(UA.androidPhone, {}).androidVersion,
  14
);
is(
  "  …an empty hint is not treated as version 0",
  detectPlatform(UA.androidPhone, { platformVersion: "" }).androidVersion,
  14
);
is("iPhone", detectPlatform(UA.iphone).os, "ios");
is("Old iPad", detectPlatform(UA.ipadOld).os, "ios");
is("Windows", detectPlatform(UA.win10).os, "windows");
is("Windows 11 via hints", detectPlatform(UA.win10, { platformVersion: "15.0.0" }).name, "Windows 11");
is("macOS", detectPlatform(UA.mac).os, "macos");
is("Linux", detectPlatform(UA.linux).os, "linux");
is("ChromeOS", detectPlatform(UA.chromeos).os, "chromeos");
is("PS5", detectPlatform(UA.ps5).os, "console");
is("Smart TV", detectPlatform(UA.tizen).os, "tv");
is("Unknown client", detectPlatform(UA.curl).os, "unknown");

console.log("\n== the iPad-pretending-to-be-a-Mac problem ==");
is("Mac with no touch is a Mac", detectPlatform(UA.ipadModern, { maxTouchPoints: 0 }).os, "macos");
is("Mac UA + touch is an iPad", detectPlatform(UA.ipadModern, { maxTouchPoints: 5 }).os, "ios");
is("  …named iPad", detectPlatform(UA.ipadModern, { maxTouchPoints: 5 }).name, "iPad");

console.log("\n== Android beats Linux ==");
is("Android isn't offered a Linux build", verdict(UA.androidPhone).build, "android");
is("Linux is", verdict(UA.linux).build, "linux");

console.log("\n== bitness ==");
is("x64 in UA", detectBitness(UA.win10), "64");
is("armv7 in UA", detectBitness(UA.android32), "32");
is("hints win", detectBitness(UA.androidPhone, { bitness: "64" }), "64");
is("unknown stays unknown", detectBitness(UA.androidPhone), null);

console.log("\n== verdicts ==");
is("Android 14, 64-bit hint", verdict(UA.androidPhone, { bitness: "64" }).support, "yes");
is("Android 14, no hint → caveat", verdict(UA.androidPhone).support, "caveat");
is("  …still offers the APK", verdict(UA.androidPhone).build, "android");
is("Android 5.1 refused", verdict(UA.androidOld).support, "no");
is("  …with no build", verdict(UA.androidOld).build, null);
is("32-bit Android refused", verdict(UA.android32).support, "no");
is("iPhone refused", verdict(UA.iphone).support, "no");
is("Windows yes", verdict(UA.win10).support, "yes");
is("macOS yes", verdict(UA.mac).support, "yes");
is("Linux yes", verdict(UA.linux).support, "yes");
is("ChromeOS caveat", verdict(UA.chromeos).support, "caveat");
is("PS5 refused", verdict(UA.ps5).support, "no");
is("Unknown gets a caveat", verdict(UA.curl).support, "caveat");

console.log("\n== every refusal explains itself ==");
for (const [name, ua] of Object.entries(UA)) {
  const v = verdict(ua, {});
  if (v.support === "no" || v.support === "caveat") {
    is(`${name} has a reason`, typeof v.reason === "string" && v.reason.length > 40, true);
  }
}

console.log("\n== sample copy ==");
for (const name of ["iphone", "androidOld", "android32", "ps5", "chromeos"]) {
  const v = verdict(UA[name], {});
  console.log(`\n  ${name} (${v.platform.name}) → ${v.support}`);
  console.log(`    ${v.reason}`);
  if (v.advice) console.log(`    advice: ${v.advice}`);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
