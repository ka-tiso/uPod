// upod-web/worker/src/auth.js
// Passwords and session tokens, with WebCrypto only (no Node APIs on
// Workers).
//
// Passwords: PBKDF2-SHA256. The Node server uses scrypt, which Workers
// doesn't have; PBKDF2 is built in and runs natively. Its rounds come
// from PBKDF2_ITERATIONS and are stored with each hash, so they can be
// raised later without locking anyone out. A hash written by the Node
// server (scrypt$…) is refused rather than misread — move accounts
// between the two servers by signing up again, not by copying tables.

const enc = new TextEncoder();

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (buf) => toB64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function pbkdf2(password, salt, iterations, bits = 256) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, bits);
}

export async function hashPassword(password, iterations) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await pbkdf2(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${toB64(salt)}$${toB64(key)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, iter, saltB64, keyB64] = String(stored).split("$");
    if (scheme !== "pbkdf2-sha256") return false;
    const expected = fromB64(keyB64);
    const actual = new Uint8Array(await pbkdf2(password, fromB64(saltB64), Number(iter), expected.length * 8));
    // Constant time: compare every byte whatever happens.
    let diff = actual.length ^ expected.length;
    for (let i = 0; i < expected.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// A stand-in hash, so a login for an address that doesn't exist costs
// the same as one with a wrong password.
export const DUMMY_HASH = "pbkdf2-sha256$20000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export const newToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const newUserId = () => `u_${b64url(crypto.getRandomValues(new Uint8Array(9)))}`;
export const sha256Hex = async (text) => toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
export const hashToken = sha256Hex;

export const SESSION_DAYS = 90;

export function validateEmail(email) {
  const value = String(email || "").trim().toLowerCase();
  if (value.length < 6 || value.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return null;
  return value;
}

export function validatePassword(password) {
  const value = String(password || "");
  if (value.length < 10) return { ok: false, why: "Use at least 10 characters — length is what matters here." };
  if (value.length > 1024) return { ok: false, why: "That's longer than 1024 characters." };
  return { ok: true, value };
}
