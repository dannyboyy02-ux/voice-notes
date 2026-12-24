"use client";

import { useState } from "react";
import { useClips } from "@/lib/client/use-clips";
import { api } from "@/lib/client/supabase";
import { useEscape } from "@/lib/client/use-escape";
import { dateTime } from "@/lib/format";
import { cleanName, MAX_NAME } from "@/lib/speakers";
import type { Ask, Person, VoicesRequest } from "@/lib/voice-types";
import ClipButton from "./ClipButton";

/** Asks the server for one change to the voices. Null when it is done, otherwise what to tell the owner. */
export async function changeVoices(request: VoicesRequest): Promise<string | null> {
  const res = await api<{ error?: string }>("/api/voices", request).catch(() => null);
  return res?.status === 200 ? null : "Could not save. Check the connection and try again.";
}

/** The name as it is already written elsewhere, so that "sam" does not become a second Sam. */
const known = (name: string, names: string[]) => names.find((n) => n.toLowerCase() === name.toLowerCase()) ?? name;

/** A change under way in a sheet, and what went wrong with it. */
function useChange() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const change = async (request: VoicesRequest, onDone: () => void) => {
    setBusy(true);
    setProblem("");
    const failed = await changeVoices(request);
    setBusy(false);
    if (failed) setProblem(failed);
    else onDone();
  };
  return { busy, problem, setProblem, change };
}

function Sheet({ title, testid, onClose, onSubmit, children }: { title: string; testid: string; onClose: () => void; onSubmit: () => void; children: React.ReactNode }) {
  useEscape(onClose);
  return (
    <div className="sheet-back" onClick={onClose}>
      <form className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSubmit(); }} data-testid={testid}>
        <div className="sheet-title"><h2>{title}</h2></div>
        {children}
      </form>
    </div>
  );
}

function Foot({ busy, ready, onClose }: { busy: boolean; ready: boolean; onClose: () => void }) {
  return (
    <div className="row sheet-foot">
      <button className="btn" style={{ flex: 1 }} disabled={busy || !ready} data-testid="people-save">{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="btn secondary" onClick={onClose}>Cancel</button>
    </div>
  );
}

/** One voice, everywhere it was heard: a name for it, leaving out any conversation where it is someone else. */
export function AskSheet({ ask, names, onDone, onClose }: { ask: Ask; names: string[]; onDone: () => void; onClose: () => void }) {
  const { busy, problem, setProblem, change } = useChange();
  const clips = useClips(setProblem);
  const [draft, setDraft] = useState(ask.name ?? "");
  const [out, setOut] = useState<string[]>([]);
  const ids = ask.voices.map((v) => v.id);
  const name = known(cleanName(draft), names);
  const kept = ids.filter((id) => !out.includes(id));
  const ready = !!name && kept.length > 0;
  return (
    <Sheet title="Who is this?" testid="ask-sheet" onClose={onClose} onSubmit={() => { if (ready && !busy) void change({ do: "name", name, voices: kept, ...(out.length ? { not: out } : {}) }, onDone); }}>
      <datalist id="people-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <input className="input" list="people-names" maxLength={MAX_NAME} placeholder="Name" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Name" autoComplete="off" />
      <div className="group">
        {ask.voices.map((v) => {
          const title = v.title ?? "Untitled recording";
          const words = (
            <span className="words">
              <b className="one-line">{title}</b>
              <span className="small muted one-line">{dateTime(v.startedAt)}</span>
              {v.quote && <span className="small two-line">“{v.quote}”</span>}
            </span>
          );
          return (
            <div className="heard" key={v.id} data-testid="heard">
              <ClipButton clips={clips} voice={v} name={`Speaker ${v.speaker} in ${title}`} />
              {/* With only one conversation there is nothing to leave out. */}
              {ids.length === 1 ? <div>{words}</div> : (
                <label>
                  {words}
                  <input type="checkbox" checked={!out.includes(v.id)} onChange={(e) => setOut((o) => (e.target.checked ? o.filter((id) => id !== v.id) : [...o, v.id]))} aria-label={`Same person in ${title}`} />
                </label>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="btn secondary" disabled={busy} onClick={() => void change({ do: "no", voices: ids, name: null }, onDone)} data-testid="never-ask">Don&apos;t Ask Again</button>
      {problem && <div className="banner" role="alert">{problem}</div>}
      <Foot busy={busy} ready={ready} onClose={onClose} />
    </Sheet>
  );
}

/** One person: another name, used everywhere, or their voice forgotten. */
export function PersonSheet({ person, names, onDone, onClose }: { person: Person; names: string[]; /** With the name the person goes by now, or null when forgotten. */ onDone: (name: string | null) => void; onClose: () => void }) {
  const { busy, problem, change } = useChange();
  const [draft, setDraft] = useState(person.name);
  const others = names.filter((n) => n !== person.name);
  const to = known(cleanName(draft), others);
  const ready = !!to && to !== person.name;
  const save = () => {
    if (!ready || busy) return;
    if (others.includes(to) && !confirm(`${to} is already named. Make them one person?`)) return;
    void change({ do: "rename", from: person.name, to }, () => onDone(to));
  };
  return (
    <Sheet title={person.name} testid="person-sheet" onClose={onClose} onSubmit={save}>
      <input className="input" maxLength={MAX_NAME} placeholder="Name" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Name" autoComplete="off" />
      <button type="button" className="btn secondary" style={{ color: "var(--rec)" }} disabled={busy} data-testid="forget-voice"
        onClick={() => { if (confirm(`Forget ${person.name}'s voice? The name stays on conversations.`)) void change({ do: "forget", name: person.name }, () => onDone(null)); }}>Forget Voice</button>
      {problem && <div className="banner" role="alert">{problem}</div>}
      <Foot busy={busy} ready={ready} onClose={onClose} />
    </Sheet>
  );
}
