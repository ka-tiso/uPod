// src/agent/conversation.js
// The dialogue itself: given where the conversation is and what was just
// typed, what does the agent say, and what does the app then have to go
// and do.
//
// Written as one pure function on purpose. The chat screen holds the
// transcript and runs the searches; this decides, and nothing else. That
// split is what makes the two entry paths in the brief tractable — the
// person who says "good morning" and gets offered a download, and the
// person who opens with "get me that new Playboi Carti song" — because
// both are just different starting points through the same states.
//
// States:
//   idle            nothing pending
//   offer           asked "want something downloading?" (Y/N window)
//   artist          waiting to be told who
//   song            waiting to be told what, or "I don't know"
//   confirm         everything gathered, showing it back for approval
//   searching       a search is running
//   choosing        the matches window is open
//
// A `target` carries { artist, song, kind, wantRecent } and is built up
// across turns — which is why a reply of "no" to "do you know the song
// name?" is a real answer rather than a dead end: it drops `song` and
// searches on the artist alone, newest-first.

import {
  parse,
  readYesNo,
  extractTarget,
  greetingReply,
  greetingFor,
  SMALL_TALK_REPLIES,
  WHO_AM_I,
  OFFER,
} from "./language";

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export const INITIAL = { state: "idle", target: null, greeted: false };

// Convenience constructors. `say` is a line from the agent; `ask` is a
// line that comes with a window (Y/N, or the matches list) — the screen
// renders those rather than expecting the next message to be typed.
const say = (text, extra = {}) => ({ from: "agent", text, ...extra });

function describeTarget(target) {
  const kind = target?.kind || "track";
  const noun = kind === "track" ? "" : ` ${kind}`;

  if (target?.song && target?.artist) {
    return `“${target.song}” by ${target.artist}${noun ? ` (${kind})` : ""}`;
  }
  if (target?.song) return `“${target.song}”${noun}`;
  if (target?.artist) {
    // Artist alone. What is actually being asked for depends on
    // recency: "Playboi Carti's latest" vs. "something by Playboi
    // Carti" — and saying which is the difference between a sentence
    // and a fragment.
    if (target.wantRecent) return `${target.artist}'s latest${noun}`;
    return noun ? `${target.artist}'s${noun}` : `something by ${target.artist}`;
  }
  return kind === "track" ? "that" : `that ${kind}`;
}

// Enough to search on? An artist alone is, as long as recency is the
// filter doing the work — "the new Carti" is answerable, "a song" is not.
function searchable(target) {
  return Boolean(target && (target.song || target.artist));
}

// --- the one entry point --------------------------------------------------
//
// `input` is either { text } for something typed, or { choice } for a
// window's answer (true/false from the Y/N sheet). Returns the messages
// to append, the next conversation state, and optionally an `action` the
// screen performs — { type: "search", target } or
// { type: "download", candidate }.

export function respond(convo, input, { now = new Date() } = {}) {
  if (input.choice !== undefined) return respondToChoice(convo, input.choice);

  const text = (input.text || "").trim();
  if (!text) return { messages: [], convo };
  const parsed = parse(text);

  // A pending question comes first: "yes" means yes to what was just
  // asked, whatever else it could have meant.
  if (convo.state === "offer" || convo.state === "confirm") {
    const answer = parsed.type === "answer" ? parsed.value : readYesNo(text);
    if (answer !== null) return respondToChoice(convo, answer);
  }

  switch (parsed.type) {
    case "url":
      return {
        messages: [say("Got the link — picking the audio quality now.")],
        convo: { ...convo, state: "idle", target: null },
        action: { type: "link", url: parsed.url },
      };

    case "greeting":
      return {
        messages: [say(greetingReply(parsed, now)), say(OFFER, { window: "confirm" })],
        convo: { ...convo, state: "offer", greeted: true, target: null },
      };

    case "smalltalk":
      return respondToSmallTalk(convo, parsed);

    case "request": {
      const target = normalizeTarget({ artist: parsed.artist, song: parsed.song, kind: parsed.kind, wantRecent: parsed.wantRecent });
      return openRequest(convo, target, now);
    }

    case "answer":
      // Yes or no with nothing to answer.
      return {
        messages: [
          say(
            parsed.value
              ? "Happy to — what should I look for? An artist and a song name, or just the artist if you want their latest."
              : "No problem. Say the word whenever."
          ),
        ],
        convo: { ...convo, state: parsed.value ? "artist" : "idle" },
      };

    default:
      return respondToFreeText(convo, text);
  }
}

// Text typed while a specific question was outstanding. This is where
// "Playboi Carti" lands after "who's it by?" — it isn't a request on its
// own, it's the answer to one.
function respondToFreeText(convo, text) {
  const fragment = extractTarget(text);

  if (convo.state === "artist") {
    const artist = fragment.artist || fragment.song;
    if (!artist) {
      return { messages: [say("I didn't catch a name there — who's it by?")], convo };
    }
    const target = normalizeTarget({ ...convo.target, artist, kind: fragment.kind !== "track" ? fragment.kind : convo.target?.kind });
    if (target.song) return askConfirm(convo, target);
    return {
      messages: [say(`${artist} — got it. Do you know the ${target.kind === "track" ? "song" : target.kind} name? If not, say no and I'll bring back their newest.`)],
      convo: { ...convo, state: "song", target },
    };
  }

  if (convo.state === "song") {
    const song = fragment.song || fragment.artist;
    if (!song) {
      return { messages: [say("No luck reading that as a title — type it on its own, or say no and I'll fetch their latest.")], convo };
    }
    return askConfirm(convo, normalizeTarget({ ...convo.target, song }));
  }

  if (convo.state === "choosing") {
    return {
      messages: [say("Pick one from the list above, or say “none of those” and I'll search again.")],
      convo,
    };
  }

  // Nothing outstanding, and it didn't parse as a request. Rather than
  // pretend to understand, treat it as a search subject and say that's
  // what's being done — which is usually right, and is at least visibly
  // what happened.
  if (fragment.artist || fragment.song) {
    // Nothing in the sentence said "download" — this is a guess at what
    // was meant, so it is offered as one rather than acted on. The
    // confirm window makes a wrong guess a single tap to reject.
    return askConfirm(
      { ...convo, greeted: true },
      normalizeTarget(fragment),
      "Taking that as what you're after — "
    );
  }

  return {
    messages: [
      say("I only really do one thing, so let me be useful about it: give me an artist and a song — “Playboi Carti - Sky”, or “the new Burna Boy album” — and I'll go and find it."),
    ],
    convo,
  };
}

function respondToSmallTalk(convo, parsed) {
  if (parsed.kind === "whoAreYou") {
    return { messages: [say(WHO_AM_I), say(OFFER, { window: "confirm" })], convo: { ...convo, state: "offer" } };
  }
  if (parsed.kind === "bye") {
    return { messages: [say(pick(SMALL_TALK_REPLIES.bye))], convo: { ...convo, state: "idle", target: null } };
  }
  const line = pick(SMALL_TALK_REPLIES[parsed.kind] || SMALL_TALK_REPLIES.thanks);
  // After a "thanks" the conversation is over unless they say otherwise;
  // after "how are you" it hasn't started yet, so that one gets the
  // offer.
  if (parsed.kind === "howAreYou") {
    return { messages: [say(line), say(OFFER, { window: "confirm" })], convo: { ...convo, state: "offer" } };
  }
  return { messages: [say(line)], convo: { ...convo, state: "idle" } };
}

// Someone arriving with a request already formed. Per the brief the
// search is still never run on an assumption: whatever was understood
// gets shown back first, and anything missing is asked for.
function openRequest(convo, target, now) {
  const greet = convo.greeted ? "" : `${greetingFor(now)} — `;

  if (!target.artist && !target.song) {
    return {
      messages: [say(`${greet}who's it by?`)],
      convo: { ...convo, state: "artist", greeted: true, target },
    };
  }

  // An artist but no title. Worth asking before searching, because "do
  // you know the name?" costs one turn and saves showing five results
  // for the wrong song — but if they already said "new", the question is
  // answered and the search can go.
  if (target.artist && !target.song && !target.wantRecent && target.kind === "track") {
    return {
      messages: [say(`${greet}${target.artist} it is. Do you know the song name? Say no if you'd rather I just bring back their latest.`)],
      convo: { ...convo, state: "song", greeted: true, target },
    };
  }

  // A title but no artist — the search works far better with one, and
  // this is exactly the confirmation the brief asks for.
  if (target.song && !target.artist) {
    return {
      messages: [say(`${greet}“${target.song}” — who's that by? It keeps the search honest. Say “not sure” and I'll search on the title alone.`)],
      convo: { ...convo, state: "artist", greeted: true, target },
    };
  }

  return askConfirm({ ...convo, greeted: true }, target, greet);
}

function askConfirm(convo, target, prefix = "") {
  const what = describeTarget(target);
  const recency = target.wantRecent ? ", from the last week or so" : "";
  const where =
    target.kind === "track"
      ? "YouTube"
      : `${target.artist || "the artist"}'s own playlists first, then YouTube generally`;
  return {
    messages: [
      // Lower-cased after a lead-in ("Taking that as what you're after —
      // before I go looking…"), capitalised when it opens the reply.
      say(`${prefix}${prefix ? "before" : "Before"} I go looking: ${what}${recency}. I'll check ${where}. Shall I search?`, { window: "confirm" }),
    ],
    convo: { ...convo, state: "confirm", target },
  };
}

// --- window answers -------------------------------------------------------

function respondToChoice(convo, yes) {
  if (convo.state === "offer") {
    if (!yes) {
      return {
        messages: [say("Fair enough. I'll be here if you change your mind — a link pasted in also works.")],
        convo: { ...convo, state: "idle" },
      };
    }
    return {
      messages: [say("Who's it by? Artist first, then I'll ask about the song.")],
      convo: { ...convo, state: "artist", target: { kind: "track", wantRecent: false, artist: null, song: null } },
    };
  }

  if (convo.state === "confirm") {
    if (!yes) {
      return {
        messages: [say("Dropped it. Tell me what to look for instead and we'll start again.")],
        convo: { ...convo, state: "idle", target: null },
      };
    }
    if (!searchable(convo.target)) {
      return {
        messages: [say("I still need at least an artist or a title to go on — which is it?")],
        convo: { ...convo, state: "artist" },
      };
    }
    return {
      messages: [say(`Searching YouTube for ${describeTarget(convo.target)}…`, { pending: true })],
      convo: { ...convo, state: "searching" },
      action: { type: "search", target: convo.target },
    };
  }

  if (convo.state === "song" && yes === false) {
    // "No, I don't know the name." A real answer: search the artist
    // newest-first and let the window do the choosing.
    const target = normalizeTarget({ ...convo.target, song: null, wantRecent: true });
    return {
      messages: [
        say(`No bother — I'll bring back ${target.artist ? `${target.artist}'s` : "the"} most recent uploads and you can pick from the covers.`),
      ],
      convo: { ...convo, state: "searching", target },
      action: { type: "search", target },
    };
  }

  return { messages: [], convo };
}

// --- results, handed back by the screen -----------------------------------

export function onResults(convo, { results, query, viaChannel, anyRecent }) {
  if (!results.length) {
    return {
      messages: [
        say(
          `Nothing on YouTube I'd be confident about for ${describeTarget(convo.target || {})}. ` +
            `I searched “${query}”. A different spelling, or the artist's full name, usually shakes something loose — or paste a link and I'll take it from there.`
        ),
      ],
      convo: { ...convo, state: "idle" },
    };
  }

  const count = results.length;
  const kind = convo.target?.kind || "track";
  const many = count === 1 ? "the one match" : `the ${count} closest matches`;

  // Said plainly rather than quietly dropped: someone who asked for "the
  // new one" and is handed a two-year-old track deserves to be told
  // that's what happened, not left to work it out from the age chips.
  const staleNote =
    convo.target?.wantRecent && !anyRecent
      ? " Nothing from the last week, though — these are the most recent I could find, and each row says how old it is."
      : "";

  const lead =
    kind === "track"
      ? viaChannel
        ? `Straight from ${convo.target?.artist || "the artist"}'s own channel, newest first.${staleNote} Check the source on each before you pick.`
        : `Here ${count === 1 ? "is" : "are"} ${many} — have a look at which channel each came from before you pick.${staleNote}`
      : viaChannel
        ? `Found ${count === 1 ? "one" : count} on the artist's own channel, which is usually the right place. Check the source and pick one.`
        : `Nothing under the artist's own releases or playlists, so here's what a general search turned up. Worth checking the channel on these.`;

  return {
    messages: [say(lead, { window: "matches" })],
    convo: { ...convo, state: "choosing", results },
  };
}

export function onSearchFailed(convo, message) {
  return {
    messages: [
      say(
        `That search didn't go through: ${message || "yt-dlp couldn't reach YouTube."} ` +
          `If this keeps happening, Settings has an "Update the download engine" button — YouTube changes often enough that it's usually the fix.`
      ),
    ],
    convo: { ...convo, state: "idle" },
  };
}

export function onPicked(convo, candidate, { count } = {}) {
  const what =
    candidate.kind === "playlist"
      ? `“${candidate.title}”${count ? ` — ${count} tracks` : ""}`
      : `“${candidate.title}”`;
  return {
    messages: [
      say(`${what}, from ${candidate.channel.name}. Pick a quality and it's yours — the usual tidy-up window will come up once it lands.`),
    ],
    convo: { ...convo, state: "idle", target: null, results: null },
  };
}

export function onNothingSuitable(convo) {
  return {
    messages: [say("Understood — give me something more to go on and I'll try again. A different spelling, or the song's full title.")],
    convo: { ...convo, state: "artist", results: null },
  };
}

// --- helpers ---------------------------------------------------------------

function normalizeTarget(target) {
  return {
    artist: target?.artist || null,
    song: target?.song || null,
    kind: target?.kind || "track",
    wantRecent: Boolean(target?.wantRecent),
  };
}

export { describeTarget, searchable };
