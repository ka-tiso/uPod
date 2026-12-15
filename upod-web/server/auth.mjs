// upod-web/server/auth.mjs
// Passwords and sessions, on node:crypto alone.
//
// scrypt is used rather than a plain hash because a password database is
// worth something to whoever steals it, and scrypt is deliberately
// expensive in memory as well as time — which is what makes it
// expensive on a GPU too. The parameters below are the ones Node's own
// documentation and OWASP both land on for interactive logins.

import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

// N = 2^16, r = 8, p = 1. maxmem has to be raised explicitly: Node's
// default 32 MB is below what N=65536 needs (128 * N * r ≈ 64 MB) and
// the call fails outright rather than quietly weakening itself.
const SCRYPT = { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEYLEN, SCRYPT);
  // The parameters travel with the hash, so they can be raised later
  // without locking out everyone who registered before.
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, keyB64] = String(stored).split("$");
    if (scheme !== "scrypt") return false;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(keyB64, "base64");
    const actual = await scryptAsync(password, salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 256 * 1024 * 1024,
    });
    // Constant-time: a byte-by-byte comparison leaks how much of a guess
    // was right through how long it took to reject.
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// 32 bytes from the CSPRNG. base64url so it survives a cookie, a header
// and a URL without escaping.
export function newToken() {
  return randomBytes(32).toString("base64url");
}

// Only the hash is stored. A stolen database then yields no usable
// sessions, the same reasoning as for passwords — and since a token is
// already high-entropy there is no need to salt or stretch it.
export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function newUserId() {
  return `u_${randomBytes(9).toString("base64url")}`;
}

export const SESSION_DAYS = 90;

// --- validation -----------------------------------------------------------

// Deliberately loose. The only thing this server does with an address is
// identify the account, so the strictest correct rule is "it has a
// local part, an @, and a domain with a dot" — anything tighter rejects
// real addresses, and anything looser lets through things that cannot be
// an address at all.
export function validateEmail(email) {
  const value = String(email || "").trim().toLowerCase();
  if (value.length < 6 || value.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return null;
  return value;
}

// A length floor and nothing else. Composition rules ("one capital, one
// symbol") are well established to push people towards shorter, more
// predictable passwords, which is the opposite of the goal; length is
// what actually helps.
export function validatePassword(password) {
  const value = String(password || "");
  if (value.length < 10) return { ok: false, why: "Use at least 10 characters — length is what matters here." };
  if (value.length > 1024) return { ok: false, why: "That's longer than 1024 characters." };
  return { ok: true, value };
}
