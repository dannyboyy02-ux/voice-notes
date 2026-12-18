"use client";

import { useEffect, useState } from "react";
import { useApp } from "./AppShell";

type Voice = { id: string; name: string; created_at: string };

/**
 * Settings > Voices: whether voice recognition is on, and the voices remembered, each of which can be forgotten.
 * A voiceprint describes how someone sounds, so the owner can see and remove every one kept.
 */
export default function VoicesSettings() {
  const { db, voiceRecognition, notify } = useApp();
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    let live = true;
    void db.from("voices").select("id, name, created_at").order("name").then(({ data, error }) => {
      if (!live) return;
      setAvailable(!error);
      setVoices((data as Voice[]) ?? []);
    });
    return () => { live = false; };
  }, [db]);

  const forget = async (v: Voice) => {
    if (!confirm(`Forget ${v.name}'s voice? Names already given stay; new recordings will no longer recognise ${v.name}.`)) return;
    const { error } = await db.from("voices").delete().eq("id", v.id);
    if (error) return notify(`Could not forget it: ${error.message}`);
    setVoices((list) => list?.filter((x) => x.id !== v.id) ?? null);
  };

  return (
    <>
      <div className="group-title">Voices</div>
      <section className="group" data-testid="voices">
        <div className="line">
          <span>Voice recognition</span>
          <span className={`pill ${voiceRecognition && available ? "ok" : ""}`} data-testid="voices-state">{voiceRecognition && available ? "On" : "Off"}</span>
        </div>
        {!voiceRecognition && (
          <div className="note small muted">
            Name a speaker once and later recordings name them for you. To switch it on, add a pyannoteAI API key as PYANNOTE_API_KEY in the Vercel project, and redeploy. Until then, names you give are still used everywhere in that conversation.
          </div>
        )}
        {voiceRecognition && !available && <div className="note small muted">Run the newest supabase/setup.sql once to start remembering voices.</div>}
        {voiceRecognition && available && voices?.length === 0 && (
          <div className="note small muted">No voices yet. Name the speakers in a conversation (Transcript, Name speakers) and their voices are remembered.</div>
        )}
        {(voices ?? []).map((v) => (
          <div className="line" key={v.id} data-testid="voice">
            <span>{v.name}</span>
            <button className="btn small secondary" onClick={() => void forget(v)}>Forget</button>
          </div>
        ))}
      </section>
    </>
  );
}
