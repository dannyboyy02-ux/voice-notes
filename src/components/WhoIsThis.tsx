"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/supabase";
import { useClips } from "@/lib/client/use-clips";
import type { SpeakerNames } from "@/lib/speakers";
import type { Heard, Who } from "@/lib/voice-types";
import { useApp } from "./AppShell";
import ClipButton from "./ClipButton";
import { changeVoices } from "./PeopleSheets";

/** The server listens to a conversation just after it is ready, so a new one is asked about again at these seconds. */
const LOOKS = [0, 6, 15, 30, 60];
/** Ready this recently, listening may still be going on. */
const FRESH_MS = 60_000;

type Question = Heard & { name: string };

/**
 * "Is Speaker B Sam?": someone in this conversation sounds like a person already named. One question at a time;
 * nobody is named without a yes.
 */
export default function WhoIsThis({ recordingId, processing, readyAt, labels, names, named, shown, playing, onPlay, onName }: {
  recordingId: string;
  processing: boolean;
  readyAt: string | null;
  /** The speakers of this conversation, and the names they already have. */
  labels: string[];
  names: SpeakerNames;
  /** Goes up each time the owner names speakers in the sheet. */
  named: number;
  /** False on a tab without the question. */
  shown: boolean;
  /** The conversation's own player: a voice and the player never sound together. */
  playing: boolean;
  onPlay: () => void;
  /** Puts a name on a speaker on screen; null takes it off again. */
  onName: (speaker: string, name: string | null) => void;
}) {
  const { notify } = useApp();
  const clips = useClips(notify);
  const [questions, setQuestions] = useState<Question[]>([]);
  // Once everyone has a name there is nothing to ask the server about.
  const unnamed = !processing && labels.some((l) => !names[l]);
  const watched = useRef(false);
  useEffect(() => { if (processing) watched.current = true; }, [processing]);

  const look = useCallback(async () => {
    const res = await api<Who>("/api/voices", { do: "who", recordingId }).catch(() => null);
    if (res?.status !== 200) return null;
    return res.data.asks.flatMap((a) => (a.name ? a.voices.filter((v) => v.recordingId === recordingId).map((v) => ({ ...v, name: a.name! })) : []));
  }, [recordingId]);

  useEffect(() => {
    if (!unnamed) return;
    let live = true;
    const fresh = watched.current || (!!readyAt && Date.now() - new Date(readyAt).getTime() < FRESH_MS);
    const timers = (fresh ? LOOKS : LOOKS.slice(0, 1)).map((s) => setTimeout(async () => {
      const found = await look();
      if (!live || !found?.length) return;
      timers.forEach(clearTimeout);
      setQuestions(found);
    }, s * 1000));
    return () => { live = false; timers.forEach(clearTimeout); };
  }, [unnamed, readyAt, look]);

  // The owner has just said who someone is: a question on screen is looked at again.
  const asking = useRef(false);
  useEffect(() => { asking.current = questions.length > 0; }, [questions]);
  useEffect(() => {
    if (!named || !asking.current) return;
    let live = true;
    void look().then((found) => { if (live && found) setQuestions(found); });
    return () => { live = false; };
  }, [named, look]);

  const { stop } = clips;
  useEffect(() => { if (playing || !shown) stop(); }, [playing, shown, stop]);

  const now = questions.find((q) => labels.includes(q.speaker) && !names[q.speaker]);
  if (!shown || processing || !now) return null;

  const answer = async (yes: boolean) => {
    stop();
    // On screen at once, and put back if it could not be saved.
    setQuestions((list) => list.filter((q) => q.id !== now.id));
    if (yes) onName(now.speaker, now.name);
    const failed = await changeVoices(yes ? { do: "name", name: now.name, voices: [now.id] } : { do: "no", voices: [now.id], name: now.name });
    if (!failed) return;
    if (yes) onName(now.speaker, null);
    setQuestions((list) => [now, ...list]);
    notify(failed);
  };
  return (
    <section className="section hint" aria-label="Who is this?" data-testid="who">
      <div className="group">
        <div className="question">
          <div className="row">
            {now.clip && <ClipButton clips={{ ...clips, toggle: (id, clip) => { if (playing) onPlay(); clips.toggle(id, clip); } }} voice={now} name={`Speaker ${now.speaker}`} />}
            <b>Is Speaker {now.speaker} {now.name}?</b>
          </div>
          {!now.clip && now.quote && <span className="small muted two-line">“{now.quote}”</span>}
          <div className="row">
            <button className="btn secondary" onClick={() => void answer(false)}>No</button>
            <button className="btn" onClick={() => void answer(true)}>Yes</button>
          </div>
        </div>
      </div>
    </section>
  );
}
