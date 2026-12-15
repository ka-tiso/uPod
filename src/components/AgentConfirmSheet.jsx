// src/components/AgentConfirmSheet.jsx
// The Y/N window. It exists because a yes/no typed into a chat box is
// the slowest possible way to answer a yes/no question — one thumb, two
// taps, no spelling. The question itself stays in the transcript above;
// this is only the answer.
//
// Shaped as a sheet rather than a dialog for the same reason the
// download picker is: on a phone it comes up under the thumb, and on the
// desktop it still reads as "the thing waiting on you".
import React from "react";
import { Check, X } from "lucide-react";

export default function AgentConfirmSheet({ question, detail, yesLabel = "Yes", noLabel = "No", onAnswer }) {
  return (
    <div className="agent-window" role="group" aria-label="Confirm">
      {question && <div className="agent-window-q">{question}</div>}
      {detail && <div className="agent-window-detail">{detail}</div>}
      <div className="agent-window-actions">
        <button className="agent-yn agent-yn-no" onClick={() => onAnswer(false)}>
          <X size={16} />
          <span>{noLabel}</span>
        </button>
        <button className="agent-yn agent-yn-yes" onClick={() => onAnswer(true)}>
          <Check size={16} />
          <span>{yesLabel}</span>
        </button>
      </div>
    </div>
  );
}
