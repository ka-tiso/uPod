// src/agent/language.js
// Agent mode's understanding of what was typed, and its side of the
// conversation. No model, no network: a set of rules that handles the
// things this assistant is actually for, and says plainly when a message
// isn't one of them.
//
// That is a deliberate choice rather than a shortcut. The whole point of
// this screen is to start a download, and the vocabulary of "find me a
// song" is small and highly patterned — "get me", "download", "that new
// X song", "the album". Rules cover it, run instantly, work with no
// signal, and never invent an artist who doesn't exist. What they can't
// do is understand a sentence outside that vocabulary, so every path
// here ends either in a search or in an honest "I didn't follow that".

// --- time of day ----------------------------------------------------------
//
// The brief's example: someone types "good morning" at 12:08, and the
// reply should be "good afternoon" — the greeting goes by the clock, not
// by the words. Boundaries are the conventional English ones, with
// "night" split off from "evening" because "good night" is a farewell
// and shouldn't be answered as a hello.

export function partOfDay(date = new Date()) {
  const h = date.getHours();
  if (h < 5) return "night";
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  if (h < 22) return "evening";
  return "night";
}

export function greetingFor(date = new Date()) {
  switch (partOfDay(date)) {
    case "morning":
      return "Good morning";
    case "afternoon":
      return "Good afternoon";
    case "evening":
      return "Good evening";
    default:
      return "Hello";
  }
}

export function clockLabel(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// Which part of the day a greeting *claims* it is, if any.
function claimedPartOfDay(text) {
  if (/\bgood\s*morning\b|\bmorning\b|\bgm\b/.test(text)) return "morning";
  if (/\bgood\s*afternoon\b|\bafternoon\b/.test(text)) return "afternoon";
  if (/\bgood\s*evening\b|\bevening\b/.test(text)) return "evening";
  if (/\bgood\s*night\b|\bgoodnight\b|\bgn\b/.test(text)) return "night";
  return null;
}

const PLAIN_GREETING =
  /^(hi|hii+|hey+|heyy+|hello+|yo|sup|wassup|what's up|whats up|howdy|hiya|greetings|good day|hola|ola|heya|dumela|sawubona|molo)\b/;

// --- yes / no -------------------------------------------------------------

const YES = /^(y|ya|yah|yes+|yep|yup|yeah|yea|sure|ok|okay|k|please|pls|go|go ahead|do it|affirmative|absolutely|definitely|alright|aight|fine|why not|let's go|lets go|indeed|correct|right|true|👍|✅)\b/;
const NO = /^(n|no+|nope|nah|naw|negative|never|don't|dont|do not|stop|cancel|nevermind|never mind|no thanks|no thank you|not now|later|maybe later|👎|❌)\b/;

export function readYesNo(text) {
  const t = clean(text);
  if (!t) return null;
  if (YES.test(t)) return true;
  if (NO.test(t)) return false;
  return null;
}

// --- normalisation --------------------------------------------------------

function clean(text) {
  return (text || "").toLowerCase().replace(/[.!?,;]+$/g, "").replace(/\s+/g, " ").trim();
}

// Words that carry the request but aren't part of the artist or title.
// Stripped before the artist/song split, which is why "get me that new
// playboi carti song" leaves "playboi carti" behind.
const FILLER = [
  "please", "pls", "plz", "can you", "could you", "would you", "i want", "i wanna",
  "i'd like", "id like", "i would like", "i need", "get me", "grab me", "find me",
  "fetch me", "download me", "hook me up with", "pull up", "pull", "hit me with",
  "give me", "gimme", "show me", "look for", "search for", "search up", "search",
  "find", "fetch", "grab", "get", "download", "dl", "save", "rip", "for me",
  "on my phone", "to my library", "into my library", "right now", "asap",
  "if you can", "the one", "that one", "that", "this", "a song called",
  "a track called", "the song called", "the track called", "song called",
  "called", "titled", "some", "any",
];

// Articles only ever lead here ("the new X album", "a Sampha playlist"),
// and only ever as part of the request rather than the name — so they
// are stripped from the front and nowhere else, which leaves a band
// genuinely called "The <something>" alone in the middle of a sentence.
const LEADING_ARTICLE = /^(the|a|an|that|this|them|their|his|her|its)\s+/i;

const COLLECTION_WORDS = {
  album: /\b(album|ep|lp|mixtape|record|project|deluxe)\b/,
  playlist: /\b(playlist|compilation|set|discography)\b/,
};

const RECENT_WORDS =
  /\b(new|newest|latest|recent|just dropped|just released|fresh|this week|last week|out now|drop|dropped|released)\b/;

const DOWNLOAD_WORDS =
  /\b(download|get|grab|fetch|save|rip|dl|add|find|search|look for|pull up|hook me up|want|need|hit me)\b/;

// Phrases that mean "the song you were just talking about" — a reply
// like "yeah the album version" needs the artist from earlier in the
// conversation rather than from this sentence.
const SMALL_TALK = {
  thanks: /\b(thanks|thank you|thx|ty|appreciate it|much appreciated|cheers)\b/,
  bye: /\b(bye|goodbye|see ya|see you|later|cya|peace out|i'm done|im done|that's all|thats all|good night|goodnight)\b/,
  howAreYou: /\b(how are you|how's it going|hows it going|how you doing|you good|how do you do|what's good|whats good)\b/,
  whoAreYou: /\b(who are you|what are you|what can you do|what do you do|help|commands|how does this work|what is this)\b/,
  praise: /\b(nice|cool|awesome|great|love it|legend|goat|you're the best|youre the best|perfect|sweet)\b/,
};

// --- the parse ------------------------------------------------------------
//
// Returns a shape the conversation can act on. `type` is the decision;
// everything else is what was extracted, and may be partial — a missing
// artist is the normal case, and the conversation asks for it rather
// than guessing.

export function parse(text) {
  const raw = (text || "").trim();
  const t = clean(raw);
  if (!t) return { type: "empty" };

  // A bare URL is unambiguous and skips every question.
  const url = raw.match(/https?:\/\/\S+/);
  if (url) return { type: "url", url: url[0] };

  const yesNo = readYesNo(t);
  const claimed = claimedPartOfDay(t);
  const isGreeting = PLAIN_GREETING.test(t) || !!claimed;

  // Greeting and request in one breath — "hey, get me the new Carti" —
  // is common enough to be worth handling as the request, with the
  // greeting acknowledged rather than answered on its own.
  const wantsDownload = DOWNLOAD_WORDS.test(t) || COLLECTION_WORDS.album.test(t) || COLLECTION_WORDS.playlist.test(t);

  if (isGreeting && !wantsDownload) {
    return { type: "greeting", claimed, isFarewell: claimed === "night" && /\bgood\s*night|goodnight|gn\b/.test(t) };
  }

  for (const [kind, re] of Object.entries(SMALL_TALK)) {
    if (re.test(t) && !wantsDownload) return { type: "smalltalk", kind };
  }

  if (wantsDownload || looksLikeBareRequest(t)) {
    const target = extractTarget(raw, t);
    return { type: "request", ...target, greeted: isGreeting };
  }

  // A short, yes/no-ish message with no request in it — "yes" on its
  // own. Only meaningful against a pending question, which the
  // conversation knows about and this doesn't.
  if (yesNo !== null) return { type: "answer", value: yesNo };

  return { type: "unknown", text: raw };
}

// "playboi carti - sky" typed on its own, with no verb at all, is a
// request. So is anything with an artist-dash-title shape, or a quoted
// phrase. Two bare words could be anything, so they fall through to
// "unknown" and get asked about.
function looksLikeBareRequest(t) {
  if (/["“”'].+["“”']/.test(t)) return true;
  if (/\s[-–—by]\s/.test(t) && t.split(/\s+/).length >= 3) return true;
  return false;
}

// Pulls artist / song / collection kind out of a request.
export function extractTarget(raw, cleaned) {
  const t = cleaned || clean(raw);

  let kind = "track";
  if (COLLECTION_WORDS.album.test(t)) kind = "album";
  else if (COLLECTION_WORDS.playlist.test(t)) kind = "playlist";

  const wantRecent = RECENT_WORDS.test(t);

  // A quoted phrase is the title, stated outright. Taken from the raw
  // text so its capitalisation survives into the search.
  const quoted = raw.match(/["“”']([^"“”']{2,})["“”']/);

  // Taken out of the body as well as read off it — otherwise the
  // leftover `"water"` goes on to be parsed as the artist.
  let body = quoted ? t.replace(/["“”'][^"“”']{2,}["“”']/, " ") : t;
  // "by <artist>" is the one unambiguous separator people use.
  let artist = null;
  let song = quoted ? quoted[1] : null;

  const byMatch = body.match(/^(.*?)\bby\s+(.+)$/);
  if (byMatch && byMatch[2].trim()) {
    song = song || stripFiller(byMatch[1]);
    artist = stripFiller(byMatch[2]);
    body = "";
  }

  if (body) {
    body = stripFiller(body);
    body = body
      .replace(COLLECTION_WORDS.album, " ")
      .replace(COLLECTION_WORDS.playlist, " ")
      .replace(RECENT_WORDS, " ")
      .replace(/\b(song|songs|track|tracks|tune|tunes|joint|single|music|audio|video|version|one)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    // "<artist> - <title>" is the near-universal way people write this,
    // so it is the only split taken as definitive. Anything else is
    // handed over whole: who is the artist and what is the title is
    // exactly the question the conversation goes on to ask, and a guess
    // there produces a confident wrong search.
    const dash = body.split(/\s+[-–—:]\s+/);
    if (dash.length === 2 && dash[0].trim() && dash[1].trim()) {
      artist = artist || dash[0].trim();
      song = song || dash[1].trim();
    } else if (body) {
      if (!artist && !song) artist = body;
      else if (!song) song = body;
      else if (!artist) artist = body;
    }
  }

  return {
    kind,
    wantRecent,
    artist: tidyName(artist),
    song: tidyName(song),
  };
}

function stripFiller(text) {
  let out = ` ${text} `;
  // Longest first, so "search for" is removed before "search".
  for (const phrase of [...FILLER].sort((a, b) => b.length - a.length)) {
    out = out.split(` ${phrase} `).join(" ");
  }
  return out.replace(/\s+/g, " ").trim();
}

function tidyName(name) {
  let n = (name || "").replace(/\s+/g, " ").trim();
  // Run twice: "that new ..." and "the new ..." both leave a second
  // article behind once the filler pass has removed the middle word.
  n = n.replace(LEADING_ARTICLE, "").replace(LEADING_ARTICLE, "").trim();
  if (!n || n.length < 2) return null;
  // Everything was lowercased for matching; the search does better with
  // something that looks like a name, and so does the transcript. Only
  // the first letter of each word — yt-dlp's search is case-insensitive
  // anyway, so this is purely about how the transcript reads.
  return n.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// --- the agent's own lines ------------------------------------------------

const pick = (list, seed = Math.random()) => list[Math.floor(seed * list.length) % list.length];

// The reply to a greeting. Two parts, on purpose: the time-correct
// greeting back, and — when the user's greeting disagreed with the
// clock — a light note about it. Not a correction, just the kind of
// thing a person would say.
export function greetingReply(parsed, date = new Date()) {
  const now = partOfDay(date);
  const greet = greetingFor(date);

  if (parsed.isFarewell) {
    return now === "night"
      ? "Good night. I'll be here whenever you want something downloading."
      : `Night! Though it's only ${clockLabel(date)} here — either way, I'll be around.`;
  }

  if (parsed.claimed && parsed.claimed !== now) {
    const nudge = {
      morning: `${greet} — it's gone ${clockLabel(date)}, so morning's behind us.`,
      afternoon: `${greet}, though it's ${clockLabel(date)} — still ${now === "morning" ? "morning" : now} on this clock.`,
      evening: `${greet} — it's ${clockLabel(date)}, a bit ${now === "night" ? "past" : "early for"} evening.`,
      night: `${greet} — not quite night yet, it's ${clockLabel(date)}.`,
    };
    return nudge[parsed.claimed] || `${greet}.`;
  }

  return pick([`${greet}!`, `${greet} — good to see you.`, `${greet}. Welcome back.`]);
}

export const SMALL_TALK_REPLIES = {
  thanks: ["Any time.", "You're welcome.", "No trouble at all."],
  bye: ["See you.", "Catch you later.", "I'll be here."],
  howAreYou: [
    "Running fine, thanks — yt-dlp's warm and the library's where you left it.",
    "All good here. More to the point: anything you want pulling down?",
  ],
  praise: ["Glad it landed.", "Appreciated.", "Noted — let's find another."],
};

export const WHO_AM_I =
  "I'm uPod's download assistant. Tell me an artist and a song and I'll search YouTube, show you the closest matches — with the channel each one came from, so you can check the source — and download whichever you pick. Albums and playlists work the same way; for those I look at the artist's own playlists first. You can also just paste a link.";

export const OFFER = "Is there a song you'd like me to download?";
