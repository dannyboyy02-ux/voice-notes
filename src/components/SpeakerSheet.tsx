"use client";

import { useState } from "react";
import { useEscape } from "@/lib/client/use-escape";
import { cleanName, MAX_NAME, type SpeakerNames } from "@/lib/speakers";

/**
 * Naming the speakers of a conversation: each voice with a couple of things it said, and a box for the name.
 * Names the owner has used before are offered as suggestions.
 */
export default function SpeakerSheet({ labels, names, samples, known, onSave, onClose }: {
  labels: string[];
  names: SpeakerNames;
  samples: Record<string, string[]>;
  /** Names already used in other conversations, offered as you type. */
  known: string[];
  onSave: (names: SpeakerNames) => Promise<string | null>;
  onClose: () => void;
}) {
  useEscape(onClose);
  const [draft, setDraft] = useState<SpeakerNames>(names);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const save = async () => {
    const clean: SpeakerNames = {};
    for (const l of labels) { const n = cleanName(draft[l] ?? ""); if (n) clean[l] = n; }
    setBusy(true);
    const failed = await onSave(clean);
    setBusy(false);
    if (failed) setProblem(failed);
    else onClose();
  };
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Name the speakers" onClick={(e) => e.stopPropagation()} data-testid="speaker-sheet">
        <div className="sheet-title"><b>Who is speaking?</b><span className="small muted">Names are used in the transcript, summary and to-dos, and by Zeus.</span></div>
        <datalist id="known-names">{known.map((n) => <option key={n} value={n} />)}</datalist>
        {labels.map((l) => (
          <label key={l} className="card" style={{ gap: 6 }}>
            <span className="small muted">Speaker {l}{samples[l]?.[0] ? `: “${samples[l][0]}”` : ""}</span>
            <input className="input" list="known-names" maxLength={MAX_NAME} placeholder={`Name for Speaker ${l}`} value={draft[l] ?? ""}
              onChange={(e) => setDraft((d) => ({ ...d, [l]: e.target.value }))} aria-label={`Name for Speaker ${l}`} />
          </label>
        ))}
        {problem && <div className="banner rec">{problem}</div>}
        <div className="row">
          <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={save} data-testid="speaker-save">{busy ? "Saving…" : "Save names"}</button>
          <button className="btn secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
