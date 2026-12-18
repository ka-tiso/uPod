// upod-web/worker/src/cors.js
// Who may call the API from a browser.
//
// The app: a Capacitor WebView serves from https://localhost (Android)
// or capacitor://localhost, and the desktop app and `npm run dev` from
// http://localhost:<port>. The website: whatever SITE_ORIGINS lists
// (https://u-pod.vercel.app). Nothing else.
//
// Never access-control-allow-credentials: there are no cookies on this
// server at all. The only way in is the Bearer token the app or the site
// keeps for itself, which another website never has.
//
// The two public trends GETs are open to everyone — they're derived from
// public YouTube data and carry nothing about any account.

const APP_ORIGIN = /^(https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost|https?:\/\/127\.0\.0\.1(:\d+)?)$/;

export function corsFor(request, env, path) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const sites = String(env.SITE_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const publicRead = (path === "/trends" || path === "/trends/suggestions");
  if (!publicRead && !APP_ORIGIN.test(origin) && !sites.includes(origin)) return null;
  return {
    "access-control-allow-origin": publicRead ? "*" : origin,
    "access-control-allow-methods": publicRead ? "GET, OPTIONS" : "GET, PUT, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, x-upod-sha256, x-upod-meta",
    "access-control-expose-headers": "x-upod-sha256",
    "access-control-max-age": "600",
    vary: "origin",
  };
}
