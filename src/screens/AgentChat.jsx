// src/screens/AgentChat.jsx
// Agent mode: a chat window that ends in a download.
//
// The screen holds three things and no more — the transcript, the
// composer, and whichever window the last agent message asked for. Every
// decision about what to say lives in agent/conversation.js, and every
// decision about where to look lives in agent/discovery.js. This file's
// only real job is turning the `action` those return into work, and
// putting the answer back into the transcript.
//
// The handoff at the end is on purpose: once a candidate is picked, this
// screen stops. It hands the YouTube URL to the same startDownload path
// a shared link uses, which means Agent mode gets the quality picker,
// the progress dock, the arrival card and the metadata tidy-up window
// for free, and — more to the point — behaves identically to every other
// download in the app rather than growing a second, slightly different
// one.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Send, Sparkles, Check, Bot, RotateCcw, TriangleAlert } from "lucide-react";
import { buildThread } from "../agent/thread";
import { INITIAL, respond, onResults, onSearchFailed, onPicked, onNothingSuitable } from "../agent/conversation";
import { greetingFor, clockLabel, OFFER } from "../agent/language";
import { findTrack, findCollection, previewCollection, enrichResults } from "../agent/discovery";
import { prepareEngine } from "../download/audioDownload";
import { loadSuggestions, BUILT_IN } from "../agent/suggestions";
import AgentConfirmSheet from "../components/AgentConfirmSheet";
import AgentMatchesSheet from "../components/AgentMatchesSheet";
import "../styles/agent.css";

let nextId = 1;
const mint = () => `m${nextId++}`;




// Chips now come from agent/suggestions.js, which follows whoever the
// uPod Web trends worker found people talking about this week and falls
// back to the built-in examples whenever it can't. BUILT_IN is the
// floor, not the default — see that file.

// The screen opens with its own greeting and its own question
// (openingLines), so the conversation starts where those leave it:
// greeted, and waiting on the Y/N under "Is there a song…?". Starting it
// at INITIAL made the first reply say "Good morning —" again, and made
// tapping Yes or No on that opening question do nothing at all.
const OPENED = { ...INITIAL, greeted: true, state: "offer" };

export default function AgentChat({ onDownload }) {
  const [convo, setConvo] = useState(OPENED);
  const [messages, setMessages] = useState(() => openingLines());
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  // Starts as the built-in examples so the first paint is never empty,
  // then becomes cached and finally live suggestions as those arrive.
  const [starters, setStarters] = useState(BUILT_IN);
  const [busyId, setBusyId] = useState(null);
  const scrollerRef = useRef(null);
  const inputRef = useRef(null);
  // Guards against a second search being kicked off by a fast second tap
  // while the first is still running — the window stays on screen until
  // its results land, so the row is tappable throughout.
  const runningRef = useRef(false);

  // Searching needs the AudioDownload plugin, which only exists in the
  // installed app — the Android build and the Electron desktop one. In a
  // plain browser (`npm run dev`) every search comes back empty, and
  // "nothing on YouTube" is a misleading way to say "there is no yt-dlp
  // here". Said once, up front, instead.
  const canSearch = Capacitor.isNativePlatform();

  // Unpacking yt-dlp takes a few seconds the first time. Doing it on
  // mount means it has usually finished by the time anyone has typed an
  // artist, rather than appearing as a stall on the first search.
  useEffect(() => {
    if (canSearch) prepareEngine();
  }, [canSearch]);

  // Trending chips. Resolves immediately with whatever is already
  // usable and upgrades in the background, so nothing here can delay
  // the screen appearing. `live` guards against a response landing
  // after the user has navigated away.
  useEffect(() => {
    let live = true;
    loadSuggestions({
      limit: 5,
      onFresh: ({ suggestions }) => {
        if (live && suggestions.length) setStarters(suggestions);
      },
    })
      .then(({ suggestions }) => {
        if (live && suggestions.length) setStarters(suggestions);
      })
      .catch(() => {
        /* BUILT_IN is already on screen */
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, working]);

  const append = useCallback((lines) => {
    if (!lines?.length) return;
    setMessages((prev) => [...prev, ...lines.map((l) => ({ id: mint(), at: Date.now(), ...l }))]);
  }, []);

  // Everything funnels through here: a typed message and a window's
  // answer are the same event as far as the conversation is concerned,
  // which is what keeps "yes" and a tap on Yes from drifting apart.
  const drive = useCallback(
    async (input) => {
      const result = respond(convo, input);
      append(result.messages);
      setConvo(result.convo);
      if (result.action) await perform(result.action, result.convo);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [convo, append]
  );

  async function perform(action, nextConvo) {
    if (action.type === "link") {
      onDownload?.({ url: action.url });
      return;
    }
    if (action.type !== "search") return;
    if (runningRef.current) return;

    runningRef.current = true;
    setWorking(true);
    try {
      const target = action.target;
      const found =
        target.kind === "track" ? await findTrack(target) : await findCollection(target);
      const out = onResults(nextConvo, found);
      append(out.messages);
      setConvo(out.convo);

      // Exact upload dates, after the fact. A full extraction per video
      // is the expensive call — it was what made a search take half a
      // minute — and all it buys is the age under each row, so the
      // window goes up without it and the rows fill in when it lands.
      if (found.results.length) fillInDates(found.results);
    } catch (err) {
      const out = onSearchFailed(nextConvo, err?.message);
      append(out.messages);
      setConvo(out.convo);
    } finally {
      runningRef.current = false;
      setWorking(false);
    }
  }

  // Patches the ages onto whatever is on screen, by id — the user may
  // have carried on talking in the meantime, so this must not resurrect
  // a window that has already been answered.
  async function fillInDates(results) {
    const enriched = await enrichResults(results);
    if (!enriched) return;
    const byId = new Map(enriched.map((c) => [c.id, c]));
    setConvo((prev) => {
      if (prev.state !== "choosing" || !prev.results) return prev;
      if (!prev.results.some((c) => byId.has(c.id))) return prev;
      return {
        ...prev,
        results: prev.results.map((c) => {
          const better = byId.get(c.id);
          return better ? { ...c, uploadedAt: better.uploadedAt, age: better.age } : c;
        }),
      };
    });
  }

  async function handlePick(candidate) {
    setBusyId(candidate.id);
    try {
      // Only for the line the agent says next — how many tracks a
      // playlist holds. yt-dlp expands the playlist from the one URL
      // regardless, so this failing costs a number, not a download.
      let count = candidate.trackCount || null;
      if (candidate.kind === "playlist" && !count) {
        const tracks = await previewCollection(candidate.url);
        count = tracks.length || null;
      }
      const out = onPicked(convo, candidate, { count });
      append(out.messages);
      setConvo(out.convo);

      // Over to the app's own download flow — quality sheet, dock,
      // arrival card, tidy-up window.
      onDownload?.({
        url: candidate.url,
        suggestedName: suggestName(candidate, convo.target),
        cover: candidate.thumbnail,
        title: candidate.title,
        channel: candidate.channel.name,
      });
    } finally {
      setBusyId(null);
    }
  }

  function handleReject() {
    const out = onNothingSuitable(convo);
    append(out.messages);
    setConvo(out.convo);
    inputRef.current?.focus();
  }

  function submit(e) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || working) return;
    append([{ from: "user", text }]);
    setDraft("");
    drive({ text });
  }

  function reset() {
    setConvo(OPENED);
    setMessages(openingLines());
    setDraft("");
  }

  // Only the most recent agent message may carry a window: an older
  // yes/no is a question that has already been answered, and leaving it
  // live would let the user answer it twice.
  const live = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].from === "agent") return messages[i];
      if (messages[i].from === "user") return null;
    }
    return null;
  }, [messages]);

  const showConfirm = live?.window === "confirm" && !working && convo.state !== "searching";
  const showMatches = live?.window === "matches" && convo.state === "choosing" && convo.results?.length;

  return (
    <div className="agent-screen">
      <div className="agent-head">
        <div className="agent-head-mark">
          <Bot size={18} />
        </div>
        <div className="agent-head-text">
          <div className="agent-head-title">Agent</div>
          <div className="agent-head-sub">Finds music on YouTube and downloads it for you</div>
        </div>
        <button className="agent-reset" onClick={reset} aria-label="Start over" title="Start over">
          <RotateCcw size={15} />
        </button>
      </div>

      {!canSearch && (
        <div className="agent-offline">
          <TriangleAlert size={14} />
          <span>
            This is uPod in a browser, so there's no yt-dlp behind it — the chat works, but searching and
            downloading need the installed app.
          </span>
        </div>
      )}

      <div className="agent-scroll" ref={scrollerRef}>
        <div className="agent-thread">
          {buildThread(messages).map((m) =>
            m.divider ? (
              <div className="agent-day" key={m.id}>
                <span>{m.divider}</span>
              </div>
            ) : (
              <div
                key={m.id}
                className={
                  `agent-msg agent-msg-${m.from}` +
                  (m.first ? " is-first" : "") +
                  (m.last ? " is-last" : "")
                }
              >
                <div className="agent-bubble">
                  <span className="agent-text">{m.text}</span>
                  <span className="agent-stamp">
                    <time dateTime={new Date(m.at).toISOString()}>{m.clock}</time>
                    {m.from === "user" && <Check size={13} className="agent-tick" aria-hidden="true" />}
                  </span>
                </div>
              </div>
            )
          )}

          {working && (
            <div className="agent-msg agent-msg-agent is-first is-last">
              <div className="agent-bubble agent-bubble-working" aria-label="Searching YouTube">
                <span className="agent-typing" aria-hidden="true"><i /><i /><i /></span>
                <span className="agent-typing-text">Searching YouTube…</span>
              </div>
            </div>
          )}

          {showConfirm && (
            <AgentConfirmSheet
              onAnswer={(yes) => drive({ choice: yes })}
              yesLabel={convo.state === "song" ? "Yes, I know it" : "Yes"}
              noLabel={convo.state === "song" ? "No — bring me their latest" : "No"}
            />
          )}

          {showMatches && (
            <AgentMatchesSheet
              results={convo.results}
              busyId={busyId}
              onPick={handlePick}
              onReject={handleReject}
            />
          )}

          {messages.length <= 2 && (
            <div className="agent-starters">
              {starters.map((s) => (
                <button
                  key={s.text}
                  className="agent-starter"
                  onClick={() => {
                    // The chip's wording is a sentence ("Chris Brown's
                    // everywhere this week — want one?"); `query` is the
                    // plain request the parser understands. Both are
                    // shown as the user's own message so the transcript
                    // reads as something a person would have typed.
                    append([{ from: "user", text: s.query }]);
                    drive({ text: s.query });
                  }}
                  title={suggestionTitle(s)}
                >
                  <Sparkles size={12} />
                  <span>{s.text}</span>
                  {/* The count is the evidence behind the suggestion.
                      Showing it is what makes the chip a claim the user
                      can judge rather than a nudge they have to take on
                      trust. */}
                  {s.mentions > 0 && (
                    <span className="agent-starter-count">
                      {s.trend === "up" ? "▲ " : ""}
                      {s.mentions}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <form className="agent-composer" onSubmit={submit}>
        <input
          ref={inputRef}
          className="agent-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask for a song, an album, or paste a link…"
          aria-label="Message"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button className="agent-send" type="submit" disabled={!draft.trim() || working} aria-label="Send">
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}

// The opening. Greets by the device clock — which is the same rule that
// makes "good morning" at 12:08 get "good afternoon" back — then asks
// the question the whole screen exists to ask, with its Y/N window
// attached.
function openingLines() {
  const now = new Date();
  return [
    { id: mint(), at: Date.now(), from: "agent", text: `${greetingFor(now)} — it's ${clockLabel(now)}.` },
    { id: mint(), at: Date.now(), from: "agent", text: OFFER, window: "confirm" },
  ];
}

// The hover/long-press explanation for a trending chip. Spells out what
// the number on it actually counts, because "47" next to an artist's
// name could mean almost anything.
function suggestionTitle(s) {
  if (!s.mentions) return undefined;
  const videos = `${s.mentions} video${s.mentions === 1 ? "" : "s"}`;
  const weeks = s.weeks > 1 ? `, ${s.weeks} weeks running` : "";
  return `Talked about in ${videos} this week that aren't music${weeks}.`;
}

// What the file should be called. yt-dlp's own "<title> [<id>]" is
// correct but ugly, and the agent usually knows better: if the user
// named an artist and a song, use those. For a playlist, let yt-dlp name
// each entry — one name can't cover a whole album.
function suggestName(candidate, target) {
  if (candidate.kind === "playlist") return null;
  if (target?.artist && target?.song) return `${target.artist} - ${target.song}`;
  return null;
}
