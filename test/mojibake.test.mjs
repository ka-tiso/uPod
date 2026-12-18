// test/mojibake.test.mjs
// The tag repair in src/audio/mojibake.js.
//
//   node --test test/mojibake.test.mjs
//
// The first case is not invented: it is what a real file in a real
// library holds — TPE1 "Teezo Touchdown, Janelle Mon醗", stored as
// correct UTF-16, garbled before uPod ever read it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { repairMojibake, repairTags } from "../src/audio/mojibake.js";

test("repairs the real case from the library", () => {
  assert.equal(repairMojibake("Janelle Mon醗"), "Janelle Monáe");
  assert.equal(
    repairMojibake("Teezo Touchdown, Janelle Mon醗"),
    "Teezo Touchdown, Janelle Monáe",
  );
  assert.equal(
    repairMojibake("You Thought (feat. Janelle Mon醗)"),
    "You Thought (feat. Janelle Monáe)",
  );
});

test("repairs other accented names", () => {
  // Each garbled form below was produced by taking the correct name's
  // Windows-1252 bytes and reading them as the named encoding, which is
  // exactly how the damage happens in the wild.
  assert.equal(repairMojibake("Sigur R\u9ace"), "Sigur R\u00f3s");          // GBK
  assert.equal(repairMojibake("M\u9c10ley Cr\u9ee3"), "M\u00f6tley Cr\u00fce"); // GBK
  assert.equal(repairMojibake("J\u9ac7si"), "J\u00f3nsi");                  // GBK
  assert.equal(repairMojibake("Sigur R\u93c0"), "Sigur R\u00f3s");          // Big5
  // Damaged by Big5, but it also decodes under GBK — into "J\u00e7_si",
  // which the acceptance rule rejects, so Big5 gets its turn.
  assert.equal(repairMojibake("J\u93eesi"), "J\u00f3nsi");
});

test("leaves genuinely Chinese and Japanese names alone", () => {
  for (const name of ["宇多田ヒカル", "周杰伦", "浜崎あゆみ"]) {
    assert.equal(repairMojibake(name), name);
  }
});

test("leaves text that is already right alone", () => {
  for (const name of ["Beyonc\u00e9", "Sigur R\u00f3s", "M\u00f6tley Cr\u00fce", "Janelle Mon\u00e1e", "Tyla", ""]) {
    assert.equal(repairMojibake(name), name);
  }
});

test("a CJK name with Latin in it is still left alone when it is not damage", () => {
  // Mixed script, but no encoding could have produced it from Latin-1
  // bytes, so the round-trip check refuses it.
  const mixed = "YOASOBI 夜に騈ける";
  assert.equal(repairMojibake(mixed), mixed);
});

test("survives rubbish without throwing", () => {
  for (const value of [null, undefined, 42, {}, []]) {
    assert.equal(repairMojibake(value), value);
  }
});

test("repairTags fixes the fields people read, and keeps the rest", () => {
  const tags = {
    title: "You Thought (feat. Janelle Mon醗)",
    artist: "Teezo Touchdown, Janelle Mon醗",
    album: "How Do You Sleep At Night?",
    year: "2023",
    picture: { data: [1, 2, 3], format: "image/jpeg" },
  };
  const fixed = repairTags(tags);
  assert.equal(fixed.title, "You Thought (feat. Janelle Monáe)");
  assert.equal(fixed.artist, "Teezo Touchdown, Janelle Monáe");
  assert.equal(fixed.album, tags.album);
  assert.equal(fixed.year, "2023");
  assert.equal(fixed.picture, tags.picture, "the cover is passed through untouched");
  assert.equal(repairTags(null), null);
});
