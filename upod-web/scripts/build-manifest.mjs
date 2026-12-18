// upod-web/scripts/build-manifest.mjs
// Scans upod-web/releases/ and writes manifest.json describing what is
// actually there.
//
// Run with: node upod-web/scripts/build-manifest.mjs
//
// The site reads that manifest instead of hard-coding filenames, for one
// reason: a download button that 404s is worse than no button. If an
// artifact hasn't been built yet the page says so and offers the route
// that does work, rather than handing out a dead link and finding out
// from the user.
//
// Nothing here builds anything. Drop the artifacts in and re-run.
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile, stat, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// Artifacts are staged here (gitignored — a 57 MB binary per commit
// would bloat the repo permanently) …
const RELEASES = join(HERE, "..", "releases");
// … and the manifest describing them is written into the site, because
// that is the part the browser actually fetches. Vercel serves
// upod-web/public and nothing above it.
const MANIFEST_OUT = join(HERE, "..", "public", "releases", "manifest.json");

// Where the files actually live once published.
//
// Not next to the site: releases/*.apk is gitignored (a 57 MB binary per
// commit would bloat the repo permanently), so Vercel deploys a
// releases/ folder with nothing in it but this manifest, and a
// site-relative link would 404 for everyone. They go on GitHub
// Releases, and the manifest points there, absolutely.
//
// The tag has to exist with these exact filenames attached. Override
// either with the environment when cutting a release from elsewhere.
const RELEASE_REPO = process.env.UPOD_RELEASE_REPO || "ka-tiso/uPod";
const RELEASE_TAG = process.env.UPOD_RELEASE_TAG || "v1.0.0";
const downloadUrl = (filename) =>
  `https://github.com/${RELEASE_REPO}/releases/download/${RELEASE_TAG}/${filename}`;

// How a filename is recognised as a build for a given platform, plus
// what the page should say when that build isn't there. The notes are
// the honest state of the project rather than placeholders: the Android
// APK is a normal Gradle output, whereas upod-desktop has no packager in
// its devDependencies at all — only `electron` — so there is nothing yet
// that produces a .exe, .dmg or .AppImage.
const PLATFORMS = {
  android: {
    label: "Android",
    match: /\.apk$/i,
    howToBuild: "cd android && ./gradlew assembleRelease",
    missingNote:
      "No APK has been published here yet. Build one with Gradle and drop it into upod-web/releases/, " +
      "then re-run this script.",
  },
  windows: {
    label: "Windows",
    match: /(windows|win32|win-x64).*\.(exe|zip|msi)$/i,
    howToBuild: "cd upod-desktop && npm install && npm start",
    missingNote:
      "There's no packaged Windows build yet — upod-desktop runs from source (Electron) and has no " +
      "installer packager configured. Running it from source works today; an .exe needs electron-builder " +
      "adding first.",
  },
  macos: {
    label: "macOS",
    match: /(mac|darwin|osx).*\.(dmg|zip|pkg)$/i,
    howToBuild: "cd upod-desktop && npm install && npm start",
    missingNote:
      "There's no packaged macOS build yet — upod-desktop runs from source (Electron) and has no " +
      "installer packager configured. An unsigned .dmg would also need a Gatekeeper bypass on every " +
      "Mac that opened it, so running from source is currently the better route anyway.",
  },
  linux: {
    label: "Linux",
    match: /(linux).*\.(AppImage|deb|rpm|tar\.gz|tar\.xz)$/i,
    howToBuild: "cd upod-desktop && npm install && npm start",
    missingNote:
      "There's no packaged Linux build yet — upod-desktop runs from source (Electron) and has no " +
      "installer packager configured. There is a desktop-integration script in " +
      "upod-desktop/scripts/install-desktop-integration.sh that adds a launcher entry once it's running.",
  },
};

async function sha256(path) {
  const hash = createHash("sha256");
  hash.update(await readFile(path));
  return hash.digest("hex");
}

function human(bytes) {
  if (bytes >= 1 << 30) return `${(bytes / (1 << 30)).toFixed(2)} GB`;
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let files = [];
try {
  files = (await readdir(RELEASES)).filter((f) => !f.startsWith(".") && f !== "manifest.json");
} catch {
  console.error(`No releases directory at ${RELEASES} — create it and drop builds in.`);
}

const builds = {};
for (const [key, spec] of Object.entries(PLATFORMS)) {
  // Newest wins if several match, so an older artifact left behind
  // doesn't quietly keep being served.
  const matches = [];
  for (const name of files) {
    if (!spec.match.test(name)) continue;
    const info = await stat(join(RELEASES, name));
    matches.push({ name, mtime: info.mtimeMs, size: info.size });
  }
  matches.sort((a, b) => b.mtime - a.mtime);
  const hit = matches[0];

  builds[key] = hit
    ? {
        label: spec.label,
        available: true,
        file: downloadUrl(hit.name),
        filename: hit.name,
        size: hit.size,
        sizeLabel: human(hit.size),
        sha256: await sha256(join(RELEASES, hit.name)),
        howToBuild: spec.howToBuild,
      }
    : {
        label: spec.label,
        available: false,
        file: null,
        note: spec.missingNote,
        howToBuild: spec.howToBuild,
      };
}

const manifest = {
  schema: 1,
  generatedAt: new Date().toISOString(),
  requirements: { androidMinVersion: 7, androidMinSdk: 24, androidAbi: "arm64-v8a" },
  builds,
};

await mkdir(dirname(MANIFEST_OUT), { recursive: true });
await writeFile(MANIFEST_OUT, `${JSON.stringify(manifest, null, 2)}\n`);

const ready = Object.entries(builds).filter(([, b]) => b.available);
console.log(`manifest.json written — ${ready.length}/${Object.keys(builds).length} builds present`);
for (const [key, b] of Object.entries(builds)) {
  console.log(`  ${key.padEnd(8)} ${b.available ? `${b.filename} (${b.sizeLabel})` : "— not built"}`);
}
