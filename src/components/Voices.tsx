"use client";

import { useEffect, useState } from "react";
import { useApp } from "./AppShell";

type Voice = { id: string; name: string; created_at: string };

/**
 * The voices remembered, each of which can be forgotten. A voiceprint describes how someone sounds, so the
 * owner can see and remove every one kept. Nothing is shown until there is one.
 */
export default function Voices() {
  const { db, notify } = useApp();
  const [voices, setVoices] = useState<Voice[]>([]);

  useEffect(() => {
    let live = true;
    void db.from("voices").select("id, name, created_at").order("name").then(({ data }) => { if (live) setVoices((data as Voice[]) ?? []); });
    return () => { live = false; };
  }, [db]);

  const forget = async (v: Voice) => {
    if (!confirm(`Forget ${v.name}'s voice?`)) return;
    const { error } = await db.from("voices").delete().eq("id", v.id);
    if (error) return notify(`Could not forget it: ${error.message}`);
    setVoices((list) => list.filter((x) => x.id !== v.id));
  };

  if (!voices.length) return null;
  return (
    <section className="section" data-testid="voices">
      <h2>Voices</h2>
      <div className="group">
        {voices.map((v) => (
          <div className="line" key={v.id} data-testid="voice">
            <span>{v.name}</span>
            <button className="btn small secondary" onClick={() => void forget(v)}>Forget</button>
          </div>
        ))}
      </div>
    </section>
  );
}
