// upod-web/public/js/account.js
// Sign in, register, and the dashboard behind them.

import * as api from "./api.js";

const $ = (id) => document.getElementById(id);

const KIND_LABEL = {
  audio: ["🎵", "Compressed audio"],
  lyrics: ["🎤", "Lyrics"],
  cover: ["🖼️", "Artwork"],
};

let mode = "signin";

// --- rendering ------------------------------------------------------------

function showSection(which) {
  $("loading").hidden = which !== "loading";
  $("signed-out").hidden = which !== "out";
  $("signed-in").hidden = which !== "in";
}

function notice(tone, text) {
  const div = document.createElement("div");
  div.className = `notice ${tone}`.trim();
  div.textContent = text;
  return div;
}

function setError(hostId, text, tone = "bad") {
  const host = $(hostId);
  host.innerHTML = "";
  if (text) host.appendChild(notice(tone, text));
}

function renderDashboard(data) {
  const { user, byKind } = data;

  $("who").textContent = user.email;
  $("since").textContent = `Account made ${new Date(user.createdAt).toLocaleDateString()} · ${user.itemCount} item${
    user.itemCount === 1 ? "" : "s"
  } stored`;
  $("server-origin").textContent = location.origin;

  const pct = user.quotaBytes ? Math.min(100, (user.usedBytes / user.quotaBytes) * 100) : 0;
  $("usage-bar").style.width = `${pct}%`;
  // Turns amber before it turns into a failed upload, so running out
  // isn't a surprise.
  $("usage-bar").style.background = pct > 90 ? "var(--bad)" : pct > 75 ? "var(--warn)" : "var(--accent)";
  $("usage-line").textContent =
    (user.quotaBytes ? `${api.humanBytes(user.usedBytes)} of ${api.humanBytes(user.quotaBytes)} used` : `${api.humanBytes(user.usedBytes)} stored · no limit`) +
    (pct > 90 ? " — nearly full. New uploads will start being refused." : "");

  const kinds = $("usage-kinds");
  kinds.innerHTML = "";
  const present = Object.entries(byKind || {});
  if (!present.length) {
    kinds.appendChild(notice("", "Nothing uploaded yet. Sign in from uPod on a device and it'll fill up."));
  } else {
    for (const [kind, info] of present) {
      const [icon, label] = KIND_LABEL[kind] || ["📦", kind];
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML =
        `<span>${icon}</span><span class="grow"><span class="name">${label}</span>` +
        `<span class="meta">${info.count} item${info.count === 1 ? "" : "s"}</span></span>` +
        `<span class="meta">${api.humanBytes(info.bytes)}</span>`;
      kinds.appendChild(row);
    }
  }
}

async function renderItems() {
  const host = $("items");
  host.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
  try {
    const { items } = await api.manifest();
    host.innerHTML = "";
    if (!items.length) {
      host.innerHTML =
        '<div class="empty">Nothing stored here yet.<br><span class="small">' +
        "Sign in from uPod on your phone or computer and your playlists and lyrics will appear here.</span></div>";
      return;
    }

    const rows = document.createElement("div");
    rows.className = "rows";
    // Newest first, and capped: this is a summary, not a file manager,
    // and a library of a few thousand tracks would otherwise render a few
    // thousand rows into the page.
    for (const item of items.slice(0, 50)) {
      const [icon] = KIND_LABEL[item.kind] || ["📦"];
      const title = item.meta?.title || item.key;
      const by = item.meta?.artist ? ` · ${item.meta.artist}` : "";
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML =
        `<span>${icon}</span><span class="grow"><span class="name"></span>` +
        `<span class="meta">${new Date(item.updatedAt).toLocaleDateString()} · ${api.humanBytes(item.size)}</span></span>`;
      // textContent, not innerHTML: a title comes from a file's tags,
      // which is to say from the internet.
      row.querySelector(".name").textContent = `${title}${by}`;
      rows.appendChild(row);
    }
    host.appendChild(rows);

    if (items.length > 50) {
      const more = document.createElement("p");
      more.className = "small muted";
      more.textContent = `…and ${items.length - 50} more.`;
      host.appendChild(more);
    }
  } catch (err) {
    host.innerHTML = "";
    host.appendChild(notice("bad", err.message));
  }
}

// --- the auth form ---------------------------------------------------------

function setMode(next) {
  mode = next;
  const signin = mode === "signin";
  $("tab-signin").setAttribute("aria-selected", String(signin));
  $("tab-register").setAttribute("aria-selected", String(!signin));
  $("auth-submit").textContent = signin ? "Sign in" : "Create account";
  $("password").setAttribute("autocomplete", signin ? "current-password" : "new-password");
  $("password-hint").hidden = signin;
  setError("auth-error", null);
}

$("tab-signin").addEventListener("click", () => setMode("signin"));
$("tab-register").addEventListener("click", () => setMode("register"));

$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("email").value.trim();
  const password = $("password").value;
  const button = $("auth-submit");

  if (!email || !password) return setError("auth-error", "Both fields, please.");
  // Checked here as well as on the server so the answer is instant —
  // the server remains the one that decides.
  if (mode === "register" && password.length < 10) {
    return setError("auth-error", "At least 10 characters. Length beats punctuation.");
  }

  button.disabled = true;
  button.textContent = mode === "signin" ? "Signing in…" : "Creating…";
  setError("auth-error", null);

  try {
    if (mode === "signin") await api.login(email, password);
    else await api.register(email, password);
    $("password").value = "";
    await load();
  } catch (err) {
    // One case is worth redirecting rather than just reporting: trying
    // to register an address that already exists almost always means
    // they meant to sign in.
    if (err.code === "email_taken") {
      setMode("signin");
      setError("auth-error", "There's already an account with that address — try signing in.", "warn");
    } else {
      setError("auth-error", err.message);
    }
  } finally {
    button.disabled = false;
    setMode(mode);
  }
});

// --- signed-in actions ------------------------------------------------------

$("signout").addEventListener("click", async () => {
  await api.logout();
  setMode("signin");
  showSection("out");
});

// Two clicks, not a confirm() dialog: this deletes everything the
// account holds, and a dialog people dismiss by reflex is not consent.
let armed = false;
$("delete-account").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  if (!armed) {
    armed = true;
    button.textContent = "Click again to confirm — this can't be undone";
    button.style.borderColor = "var(--bad)";
    button.style.color = "var(--bad)";
    setTimeout(() => {
      if (!armed) return;
      armed = false;
      button.textContent = "Delete everything";
      button.style.borderColor = "";
      button.style.color = "";
    }, 6000);
    return;
  }
  armed = false;
  button.disabled = true;
  button.textContent = "Deleting…";
  try {
    await api.deleteAccount();
    setMode("signin");
    showSection("out");
    setError("auth-error", "That account and everything in it is gone.", "good");
  } catch (err) {
    setError("delete-error", err.message);
    button.disabled = false;
    button.textContent = "Delete everything";
  }
});

// --- boot -------------------------------------------------------------------

async function load() {
  showSection("loading");
  try {
    const data = await api.me();
    renderDashboard(data);
    showSection("in");
    renderItems();
  } catch (err) {
    if (err.code === "offline") {
      showSection("out");
      setError(
        "auth-error",
        "Can't reach the account server. The download page still works — accounts need the server running.",
        "warn"
      );
      return;
    }
    // 401 is the ordinary "not signed in" case, not a failure.
    showSection("out");
    setMode("signin");
  }
}

load();
