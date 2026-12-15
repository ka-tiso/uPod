// src/components/AgentMatchesSheet.jsx
// The matches window: what the agent found, laid out so the *source* is
// as visible as the title.
//
// That ordering is the whole design. Anyone can match a title — the
// question that decides whether a download is the real track or an
// hour-long reupload is which channel it came from, so the channel line
// sits directly under the title, with a chip saying what kind of channel
// it is (a "- Topic" channel is YouTube's own upload of the release, and
// is as good as the source gets). The thumbnail does double duty: it
// tells the video apart at a glance, and it is the artwork the track
// will carry, so showing it here means the cover is approved along with
// everything else.
import React from "react";
import { Disc3, ListMusic, MonitorPlay, BadgeCheck, Clock3, Eye, SearchX } from "lucide-react";

const KIND_CHIP = {
  topic: { label: "Topic", hint: "YouTube's own upload of the release", tone: "best" },
  artist: { label: "Artist", hint: "The artist's own channel", tone: "best" },
  vevo: { label: "Vevo", hint: "Label-operated channel", tone: "good" },
  official: { label: "Official", hint: "Says it's an official channel", tone: "good" },
  label: { label: "Label", hint: "Looks like a label channel", tone: "ok" },
  other: { label: null, hint: "An ordinary channel — worth a look before you download", tone: "plain" },
  unknown: { label: null, hint: "No channel reported", tone: "plain" },
};

function compactViews(n) {
  if (!n) return null;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

export default function AgentMatchesSheet({ results, onPick, onReject, busyId }) {
  if (!results?.length) return null;

  return (
    <div className="agent-window agent-matches" role="group" aria-label="Matches found">
      <div className="agent-matches-list">
        {results.map((r, i) => {
          const chip = KIND_CHIP[r.channel.kind] || KIND_CHIP.other;
          const views = compactViews(r.viewCount);
          return (
            <button
              key={r.id}
              className={`agent-match ${busyId === r.id ? "is-busy" : ""}`}
              onClick={() => onPick(r)}
              disabled={Boolean(busyId)}
            >
              <span className="agent-match-rank">{i + 1}</span>

              <span className="agent-match-art">
                {/* referrerPolicy: i.ytimg.com serves thumbnails to
                    anyone, but sending a capacitor://localhost referrer
                    at it achieves nothing and leaks the app's scheme. */}
                <img src={r.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />
                {r.kind === "playlist" && (
                  <span className="agent-match-art-badge">
                    <ListMusic size={12} />
                  </span>
                )}
              </span>

              <span className="agent-match-body">
                <span className="agent-match-title">{r.title}</span>

                {/* The source line. Deliberately the most prominent
                    thing after the title. */}
                <span className="agent-match-channel" title={chip.hint}>
                  <MonitorPlay size={12} />
                  <span className="agent-match-channel-name">{r.channel.name}</span>
                  {chip.label && (
                    <span className={`agent-chip agent-chip-${chip.tone}`}>
                      <BadgeCheck size={10} />
                      {chip.label}
                    </span>
                  )}
                  {r.fromArtistChannel && <span className="agent-chip agent-chip-best">Artist's channel</span>}
                </span>

                <span className="agent-match-meta">
                  {r.kind === "playlist" ? (
                    <span>
                      <ListMusic size={11} /> {r.trackCount ? `${r.trackCount} tracks` : "Playlist"}
                    </span>
                  ) : (
                    r.duration && (
                      <span>
                        <Disc3 size={11} /> {r.duration}
                      </span>
                    )
                  )}
                  {r.age && (
                    <span>
                      <Clock3 size={11} /> {r.age}
                    </span>
                  )}
                  {views && (
                    <span>
                      <Eye size={11} /> {views}
                    </span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <button className="agent-reject" onClick={onReject} disabled={Boolean(busyId)}>
        <SearchX size={14} />
        <span>None of these are right</span>
      </button>
    </div>
  );
}
