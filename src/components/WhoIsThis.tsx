"use client";

import { useState } from "react";
import type { Question } from "@/lib/who";
import { PauseIcon, PlayIcon } from "./icons";
import type { PlayerApi } from "./Player";

/** "Is Speaker B Sam?", with the words it comes from and a way to hear them. Nobody is named without a yes. */
export default function WhoIsThis({ question, player, onAnswer }: {
  question: Question;
  /** The conversation's own player, or null when its audio is no longer kept. */
  player: PlayerApi | null;
  onAnswer: (yes: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const answer = async (yes: boolean) => {
    setBusy(true);
    await onAnswer(yes);
    setBusy(false);
  };
  return (
    <section className="section hint" aria-label="Who is this?" data-testid="who">
      <div className="group">
        <div className="question">
          <div className="row">
            {player?.ready && (
              <button className="icon-btn" onClick={() => (player.playing ? player.toggle() : player.playAt(question.at_ms))} aria-label={player.playing ? "Pause" : `Play Speaker ${question.speaker}`} data-testid="who-play">
                {player.playing ? <PauseIcon /> : <PlayIcon />}
              </button>
            )}
            <b>Is Speaker {question.speaker} {question.name}?</b>
          </div>
          {question.quote && <span className="small muted two-line">“{question.quote}”</span>}
          <div className="row">
            <button className="btn secondary" disabled={busy} onClick={() => void answer(false)}>No</button>
            <button className="btn" disabled={busy} onClick={() => void answer(true)}>Yes</button>
          </div>
        </div>
      </div>
    </section>
  );
}
