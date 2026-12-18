// src/sync/api.js
// The app's client for the uPod account server (upod-web/server).
//
// The app is a different origin from the server, so this always sends
// the Bearer token and never relies on cookies; the server allows the
// app's own origins and no others (appCors in server.mjs). Errors carry
// the server's machine-readable `code` ("quota_exceeded", "conflict",
// "bad_credentials"…) and, for a 409, the server's copy in `payload`.

export class SyncError extends Error {
  constructor(message, code, status, payload) {
    super(message);
    this.code = code;
    this.status = status;
    this.payload = payload;
  }
}

export function createApi({ server, getToken, fetchImpl = globalThis.fetch }) {
  const base = String(server || "").replace(/\/+$/, "");

  async function request(path, { method = "GET", json, body, headers = {}, binary = false } = {}) {
    if (!base) throw new SyncError("No server address set.", "no_server", 0);
    const token = getToken?.();
    const init = {
      method,
      headers: {
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      credentials: "omit",
    };
    if (json !== undefined) init.body = JSON.stringify(json);
    else if (body !== undefined) init.body = body;

    let res;
    try {
      res = await fetchImpl(`${base}/api${path}`, init);
    } catch {
      throw new SyncError("Couldn't reach the uPod server.", "offline", 0);
    }
    if (binary && res.ok) return new Uint8Array(await res.arrayBuffer());
    if (res.status === 204) return null;
    const isJson = (res.headers.get("content-type") || "").includes("application/json");
    const payload = isJson ? await res.json().catch(() => ({})) : await res.text();
    if (!res.ok) {
      const message = (isJson && payload?.message) || `Request failed (${res.status}).`;
      throw new SyncError(message, (isJson && payload?.error) || "error", res.status, res.status === 409 ? payload : undefined);
    }
    return payload;
  }

  const item = (kind, key) => `/sync/item/${kind}/${encodeURIComponent(key)}`;

  return {
    base,
    register: (email, password, device) => request("/register", { method: "POST", json: { email, password, device } }),
    login: (email, password, device) => request("/login", { method: "POST", json: { email, password, device } }),
    logout: () => request("/logout", { method: "POST" }),
    me: () => request("/me"),
    manifest: () => request("/sync/manifest"),
    getState: () => request("/sync/state"),
    putState: (doc, baseRevision) => request("/sync/state", { method: "PUT", json: { doc, baseRevision } }),
    putItem: (kind, key, bytes, { sha256, meta } = {}) =>
      request(item(kind, key), {
        method: "PUT",
        body: bytes,
        headers: {
          "content-type": "application/octet-stream",
          ...(sha256 ? { "x-upod-sha256": sha256 } : {}),
          // Base64 because a song title can hold anything and a header can't.
          ...(meta ? { "x-upod-meta": toBase64(new TextEncoder().encode(JSON.stringify(meta))) } : {}),
        },
      }),
    getItem: (kind, key) => request(item(kind, key), { binary: true }),
    deleteItem: (kind, key) => request(item(kind, key), { method: "DELETE" }),
  };
}

export function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// gzip, through the platform's own CompressionStream — the same format
// `gunzip`, Node's zlib and every browser read, so a lyrics file or the
// state document can be opened anywhere.
export async function gzip(bytes) {
  return pump(bytes, new CompressionStream("gzip"));
}
export async function gunzip(bytes) {
  return pump(bytes, new DecompressionStream("gzip"));
}
async function pump(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
