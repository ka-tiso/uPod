// src/screens/Account.jsx
// Settings › Account. Sign in once and the account follows this device
// on its own (see src/sync): songs, their lyrics and playlists go up
// whenever the phone is on Wi-Fi, and a new phone signed into the same
// account gets them back. This screen is only for signing in and for
// seeing how that's going.
import React, { useState, useSyncExternalStore } from "react";
import { ChevronLeft } from "lucide-react";
import { syncStore, signIn, signOut, setServer, syncNow } from "../sync/syncStore";

const inputStyle = {
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--panel)",
  color: "var(--text)",
  fontSize: 16,
};

function bytes(n) {
  const v = Number(n) || 0;
  if (v >= 1 << 30) return `${(v / (1 << 30)).toFixed(2)} GB`;
  if (v >= 1 << 20) return `${Math.round(v / (1 << 20))} MB`;
  return `${Math.round(v / 1024)} KB`;
}

function when(at) {
  if (!at) return "never";
  const mins = Math.round((Date.now() - at) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return new Date(at).toLocaleDateString();
}

const PHASE = {
  checking: "Checking your account…",
  uploading: "Sending",
  downloading: "Bringing back",
  playlists: "Matching up playlists…",
};

function progressLine(p) {
  if (!p) return "Syncing…";
  if (p.phase === "uploading" || p.phase === "downloading") {
    return `${PHASE[p.phase]} ${p.done + 1} of ${p.total} · ${p.title}`;
  }
  return PHASE[p.phase] || "Syncing…";
}

function lastLine(last) {
  if (!last) return "Hasn't synced yet.";
  const s = last.summary || {};
  const moved = [
    s.uploaded && `${s.uploaded} sent`,
    s.downloaded && `${s.downloaded} brought back`,
    (s.lyricsUp || s.lyricsDown) && `${(s.lyricsUp || 0) + (s.lyricsDown || 0)} lyrics`,
    s.playlists === "updated" && "playlists updated",
  ].filter(Boolean);
  return `Last synced ${when(last.at)}${moved.length ? ` · ${moved.join(", ")}` : " · up to date"}.`;
}

export default function Account({ device, onBack }) {
  const { config, status } = useSyncExternalStore(syncStore.subscribe, syncStore.getSnapshot);
  const [server, setServerInput] = useState(config.server || "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const signedIn = Boolean(config.token);
  const onWifi = status.network === "wifi" || status.network === "ethernet";

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setServer(server);
      await signIn(email.trim(), password, { create: mode === "register" });
      setPassword("");
    } catch (err) {
      if (err.code === "email_taken") {
        setMode("signin");
        setError("There's already an account with that address — try signing in.");
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="detail-screen">
      <button className="back-btn" onClick={onBack}>
        <ChevronLeft size={16} /> Settings
      </button>

      <div className="settings-group-title" style={{ marginTop: 8 }}>Account</div>

      {signedIn ? (
        <>
          <div className="settings-row">
            <div>
              <div className="settings-row-label">{config.email}</div>
              <div className="settings-row-sub">{config.server}</div>
            </div>
            <button className="ghost-btn" onClick={signOut}>Sign out</button>
          </div>

          <div className="settings-row">
            <div style={{ minWidth: 0 }}>
              <div className="settings-row-label">
                {status.phase === "syncing" ? "Syncing" : status.phase === "error" ? "Sync stopped" : "Sync"}
              </div>
              <div className="settings-row-sub">
                {status.phase === "syncing" ? progressLine(status.progress) : status.error || lastLine(status.last)}
              </div>
              {status.last?.summary?.quotaFull && (
                <div className="settings-row-sub" style={{ color: "var(--accent)" }}>
                  Your account is full, so some songs are only on this device.
                </div>
              )}
              {status.last?.summary?.partial && status.phase !== "syncing" && (
                <div className="settings-row-sub">More to do — it carries on next time you're on Wi-Fi.</div>
              )}
            </div>
            <button className="ghost-btn" onClick={() => syncNow(device)} disabled={status.phase === "syncing"}>
              {status.phase === "syncing" ? "Syncing…" : onWifi || status.network === "unknown" ? "Sync now" : "Sync now (mobile data)"}
            </button>
          </div>

          {status.last?.summary?.usedBytes != null ? (
            <div className="settings-row">
              <div>
                <div className="settings-row-label">Storage</div>
                <div className="settings-row-sub">
                  {status.last.summary.quotaBytes
                    ? `${bytes(status.last.summary.usedBytes)} of ${bytes(status.last.summary.quotaBytes)} used`
                    : `${bytes(status.last.summary.usedBytes)} stored · no limit`}
                </div>
              </div>
            </div>
          ) : null}

          <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <div className="settings-row-label">How it works</div>
            <div className="settings-row-sub">
              Whenever this phone is on Wi-Fi, uPod sends anything new since last time: songs, their lyrics and your
              playlists. Songs are stored as MP3s so they play on any device. Sign in on a new phone with the same account
              and everything comes back, lyrics included for Karaoke.
            </div>
            <div className="settings-row-sub">
              Deleting a song here deletes it from your account too. Your other devices keep their own copy.
            </div>
          </div>
        </>
      ) : (
        <form onSubmit={submit} className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
          <div className="settings-row-sub">
            Sign in to keep your songs, lyrics and playlists in your account. They sync on their own whenever you're on
            Wi-Fi, and come back when you sign in on a new phone.
          </div>
          {status.error && <div className="settings-row-sub" style={{ color: "var(--accent)" }}>{status.error}</div>}

          <label className="settings-row-label" htmlFor="acct-server">Server</label>
          <input id="acct-server" style={inputStyle} value={server} onChange={(e) => setServerInput(e.target.value)}
            placeholder="https://your-upod-server" inputMode="url" autoCapitalize="off" autoCorrect="off" />

          <label className="settings-row-label" htmlFor="acct-email">Email</label>
          <input id="acct-email" style={inputStyle} type="email" autoComplete="email" value={email}
            onChange={(e) => setEmail(e.target.value)} autoCapitalize="off" />

          <label className="settings-row-label" htmlFor="acct-password">Password</label>
          <input id="acct-password" style={inputStyle} type="password" value={password}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            onChange={(e) => setPassword(e.target.value)} />
          {mode === "register" && <div className="settings-row-sub">At least 10 characters.</div>}

          {error && <div className="settings-row-sub" style={{ color: "var(--accent)" }}>{error}</div>}

          <button className="ghost-btn" type="submit" disabled={busy || !server || !email || !password}>
            {busy ? "One moment…" : mode === "register" ? "Create account" : "Sign in"}
          </button>
          <button type="button" className="ghost-btn" style={{ border: "none" }}
            onClick={() => { setMode(mode === "register" ? "signin" : "register"); setError(null); }}>
            {mode === "register" ? "I already have an account" : "Create an account instead"}
          </button>
        </form>
      )}
    </div>
  );
}
