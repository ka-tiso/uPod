// upod-web/public/js/trends.js
// Renders what the worker found.
//
// The page has three honest states and no spinner-forever fourth one:
// the worker has never run, it ran and found nothing, or there are
// figures. Those need different words — "no trending artists" when the
// worker has simply never been started would be a lie about the world
// rather than a fact about the data.

const $ = (id) => document.getElementById(id);

const TREND_MARK = {
  up: { glyph: "▲", label: "more than last week", tone: "var(--good)" },
  down: { glyph: "▼", label: "less than last week", tone: "var(--text-dim)" },
  steady: { glyph: "–", label: "about the same as last week", tone: "var(--text-dim)" },
  new: { glyph: "•", label: "first week counted", tone: "var(--accent)" },
};

function notice(tone, html) {
  const div = document.createElement("div");
  div.className = `notice ${tone}`.trim();
  div.innerHTML = `<span>${html}</span>`;
  return div;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function renderRows(artists) {
  const host = $("rows");
  host.innerHTML = "";

  for (const [i, a] of artists.entries()) {
    const mark = TREND_MARK[a.trend] || TREND_MARK.steady;
    const row = document.createElement("div");
    row.className = "row";

    // The sample line is the honesty: how many of the counted videos
    // were actually checked against how many were judged on a title.
    const checked = a.sampled
      ? `${a.sampled} of them checked properly`
      : "none checked — judged on titles alone";

    row.innerHTML = `
      <span class="meta" style="width:22px;text-align:center;font-weight:700">${i + 1}</span>
      <span class="grow">
        <span class="name"></span>
        <span class="meta">
          <span title="${mark.label}" style="color:${mark.tone}">${mark.glyph}</span>
          ${plural(a.mentions, "video")} this week that aren't music
          ${a.weeks > 1 ? ` · ${a.weeks} weeks running` : ""}
          ${a.lastWeek != null ? ` · was ${a.lastWeek}` : ""}
        </span>
        <span class="meta" style="opacity:.75">
          ${checked}${a.musicVideos ? ` · ${plural(a.musicVideos, "music video")} ignored` : ""}
          ${a.chartRank ? ` · chart #${a.chartRank}` : ""}
        </span>
      </span>
      <span class="meta" style="font-size:17px;font-weight:700;color:var(--text)">${a.mentions}</span>
    `;
    // textContent, not innerHTML: a name can come from a chart page.
    row.querySelector(".name").textContent = a.name;
    host.appendChild(row);
  }
}

async function main() {
  const state = $("state");
  state.innerHTML = '<div class="card"><span class="spinner"></span> Loading…</div>';

  let data;
  try {
    const res = await fetch("/api/trends?limit=30", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch {
    state.innerHTML = "";
    state.appendChild(
      notice(
        "bad",
        "<b>Couldn't reach the server.</b> This page needs the uPod Web server running — the download " +
          'page works without it, but trends don\'t. See <code>upod-web/README.md</code>.'
      )
    );
    return;
  }

  state.innerHTML = "";

  const hasArtists = data.artists?.length > 0;
  const hasRun = Boolean(data.lastRun?.finishedAt);

  if (!hasRun && !hasArtists) {
    state.appendChild(
      notice(
        "warn",
        "<b>The worker hasn't run yet.</b> It starts on its own the first time somebody " +
          '<a href="/account.html">creates an account</a> here, and then weekly after that. ' +
          "You can also run it by hand: <code>node upod-web/server/trends/worker.mjs --once</code>"
      )
    );
    return;
  }

  if (!hasArtists) {
    state.appendChild(
      notice(
        "warn",
        "<b>The worker ran, but nobody came back with any mentions.</b> That usually means yt-dlp " +
          "couldn't reach YouTube, or every candidate only had music videos this week. The run finished " +
          `${new Date(data.lastRun.finishedAt).toLocaleString()}.`
      )
    );
    return;
  }

  $("list-card").hidden = false;
  $("list-head").textContent = `Week ${data.week}`;
  const when = data.lastRun?.finishedAt ? new Date(data.lastRun.finishedAt).toLocaleString() : "unknown";
  $("list-sub").textContent =
    `${plural(data.artists.length, "artist")}, counted ${when}. ` +
    "Ranked by how much of the conversation each one is, not by sales.";

  renderRows(data.artists);
}

main();
