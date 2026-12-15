// upod-web/public/js/api.js
// The client's side of the account API.
//
// Also, deliberately, the reference for how the app itself should talk
// to this server — which is why the token is handled both ways. In a
// browser the session cookie does the work and the token is never
// touched; in a Capacitor WebView, where the page is served from
// capacitor://localhost and cookie behaviour across that boundary is not
// something to rely on, the same endpoints accept a Bearer token.

const TOKEN_KEY = "upod.token";

export function storedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function keepToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode — the cookie is doing the work anyway */
  }
}

// Thrown rather than returned so a caller can't forget to check. `code`
// is the machine-readable half ("quota_exceeded"), `message` the half
// worth showing someone.
export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function request(path, { method = "GET", body, headers = {}, raw } = {}) {
  const token = storedToken();
  const init = {
    method,
    headers: {
      ...(body && !raw ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    // Sends the cookie on same-origin requests, which is the browser
    // case; harmless when the Bearer token is doing the work instead.
    credentials: "same-origin",
  };
  if (body !== undefined) init.body = raw ? body : JSON.stringify(body);

  let res;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError("Couldn't reach the server. Is it running?", "offline", 0);
  }

  if (res.status === 204) return null;

  const isJson = (res.headers.get("content-type") || "").includes("application/json");
  const payload = isJson ? await res.json().catch(() => ({})) : await res.text();

  if (!res.ok) {
    const message = (isJson && payload?.message) || `Request failed (${res.status}).`;
    const err = new ApiError(message, (isJson && payload?.error) || "error", res.status);
    // A conflict carries the server's copy with it, which is the whole
    // point of a conflict — see /sync/state in server.mjs.
    if (res.status === 409) err.payload = payload;
    throw err;
  }
  return payload;
}

// --- accounts -------------------------------------------------------------

export async function register(email, password) {
  const out = await request("/register", { method: "POST", body: { email, password, device: deviceLabel() } });
  keepToken(out.token);
  return out.user;
}

export async function login(email, password) {
  const out = await request("/login", { method: "POST", body: { email, password, device: deviceLabel() } });
  keepToken(out.token);
  return out.user;
}

export async function logout() {
  try {
    await request("/logout", { method: "POST" });
  } finally {
    // Cleared even if the request failed: the user asked to be signed
    // out, and leaving a token behind because the network was down would
    // be the wrong answer on a shared machine.
    keepToken(null);
  }
}

export function me() {
  return request("/me");
}

export function deleteAccount() {
  return request("/account", { method: "DELETE" }).finally(() => keepToken(null));
}

// --- sync -----------------------------------------------------------------

export function manifest() {
  return request("/sync/manifest");
}

export function getState() {
  return request("/sync/state");
}

// `baseRevision` is what makes two offline devices safe: the server
// rejects a write built on a revision it has already moved past, and
// hands back its own copy so the caller can merge.
export function putState(doc, baseRevision) {
  return request("/sync/state", { method: "PUT", body: { doc, baseRevision } });
}

export function putItem(kind, key, blob, { sha256, meta } = {}) {
  const headers = {};
  if (sha256) headers["x-upod-sha256"] = sha256;
  // Base64: a track title can contain anything, and HTTP headers can't.
  if (meta) headers["x-upod-meta"] = btoa(unescape(encodeURIComponent(JSON.stringify(meta))));
  return request(`/sync/item/${kind}/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: blob,
    raw: true,
    headers,
  });
}

export async function getItem(kind, key) {
  const token = storedToken();
  const res = await fetch(`/api/sync/item/${kind}/${encodeURIComponent(key)}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    credentials: "same-origin",
  });
  if (!res.ok) throw new ApiError(`Couldn't fetch ${kind}/${key}.`, "not_found", res.status);
  return res.blob();
}

export function deleteItem(kind, key) {
  return request(`/sync/item/${kind}/${encodeURIComponent(key)}`, { method: "DELETE" });
}

// --- helpers ---------------------------------------------------------------

// Labels the session in the database, so "sign out my other device"
// could mean something later. Coarse on purpose — the platform, not a
// fingerprint.
function deviceLabel() {
  const ua = navigator.userAgent || "";
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad/.test(ua)) return "iOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Browser";
}

export function humanBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1 << 30) return `${(n / (1 << 30)).toFixed(2)} GB`;
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}
