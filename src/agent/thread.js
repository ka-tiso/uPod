// src/agent/thread.js
// Turning a flat list of messages into a thread.
//
// Kept out of AgentChat.jsx and free of React for the same reason
// language.js and conversation.js are: it is a pure function over data,
// so it can be tested under plain Node without rendering anything.
//
// Both Signal and WhatsApp group a run of messages from the same sender:
// one tail at the end of the run, tight corners between. It is the single
// cheapest thing that makes a list of bubbles read as a conversation
// rather than a log, so it is worth the pass.

const DAY_MS = 86400000;

function dayLabel(at) {
  const d = new Date(at);
  const today = new Date();
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at >= midnight) return "Today";
  if (at >= midnight - DAY_MS) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
}

function clockOf(at) {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

// A run breaks on a change of sender, or on a gap long enough that the
// two messages are not really part of the same breath.
const RUN_GAP_MS = 4 * 60 * 1000;

export function buildThread(messages) {
  const out = [];
  let lastDay = null;
  for (const [i, m] of messages.entries()) {
    const at = m.at ?? Date.now();
    const day = dayLabel(at);
    if (day !== lastDay) {
      out.push({ divider: day, id: `d-${m.id}` });
      lastDay = day;
    }
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const sameAsPrev = prev && prev.from === m.from && at - (prev.at ?? at) < RUN_GAP_MS
      && dayLabel(prev.at ?? at) === day;
    const sameAsNext = next && next.from === m.from && (next.at ?? at) - at < RUN_GAP_MS
      && dayLabel(next.at ?? at) === day;
    out.push({ ...m, at, first: !sameAsPrev, last: !sameAsNext, clock: clockOf(at) });
  }
  return out;
}
