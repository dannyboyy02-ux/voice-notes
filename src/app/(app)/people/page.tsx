"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppShell";
import ClipButton from "@/components/ClipButton";
import { ChevronIcon } from "@/components/icons";
import LoadProblem from "@/components/LoadProblem";
import { AskSheet, PersonSheet } from "@/components/PeopleSheets";
import { InnerTop } from "@/components/ScreenTop";
import SectionHead from "@/components/SectionHead";
import { api } from "@/lib/client/supabase";
import { useClips } from "@/lib/client/use-clips";
import { useLive } from "@/lib/client/use-live";
import type { Ask, Person, Who } from "@/lib/voice-types";

/** How many voices without a name show at first. */
const FIRST = 8;
const heardIn = (a: Ask) => new Set(a.voices.map((v) => v.recordingId)).size;
const conversations = (n: number) => `${n} conversation${n === 1 ? "" : "s"}`;

/** Everyone the app knows by voice, and the voices it has heard that have no name yet. */
export default function PeoplePage() {
  const { notify } = useApp();
  const [who, setWho] = useState<Who | null>(null);
  const [unread, setUnread] = useState(false);
  const [all, setAll] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const clips = useClips(notify);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    const res = await api<Who>("/api/voices", { do: "who" }).catch(() => null);
    // An answer from before the last change would put back what was just settled.
    if (mine !== latest.current) return;
    const ok = res?.status === 200;
    setUnread(!ok);
    if (ok) setWho({ asks: [...res.data.asks].sort((a, b) => heardIn(b) - heardIn(a)), people: res.data.people });
  }, []);
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load]);
  useLive(load, null);

  const names = who?.people.map((p) => p.name) ?? [];
  // What was settled goes at once; the rest of the screen follows when the server has answered.
  const settle = (next: (w: Who) => Who) => {
    setWho((w) => w && next(w));
    setAsk(null);
    setPerson(null);
    void load();
  };

  return (
    <>
      <InnerTop back={{ href: "/settings", name: "Settings" }} title="People" />
      {unread && <LoadProblem what="People" onRetry={load} />}
      {!who && !unread && <p className="muted">Loading…</p>}
      {who && !who.asks.length && !who.people.length && <p className="muted" data-testid="no-people">No one yet</p>}
      {who && who.asks.length > 0 && (
        <section className="section" data-testid="asks">
          <SectionHead title="Who is this?">{who.asks.length}</SectionHead>
          <div className="group">
            {(all ? who.asks : who.asks.slice(0, FIRST)).map((a) => {
              const name = a.name ? `${a.name}?` : "Unnamed";
              const n = heardIn(a);
              const where = n === 1 ? a.voices[0].title ?? "Untitled recording" : conversations(n);
              return (
                <div className="heard" key={a.voices[0].id} data-testid="ask">
                  <ClipButton clips={clips} voice={a.voices.find((v) => v.clip)} name={`${a.name ?? "the voice"} in ${where}`} />
                  <button onClick={() => { clips.stop(); setAsk(a); }} aria-haspopup="dialog">
                    <span className="words"><b className="one-line">{name}</b><span className="small muted one-line">{where}</span></span>
                    <ChevronIcon className="muted" />
                  </button>
                </div>
              );
            })}
            {!all && who.asks.length > FIRST && <button className="line ask-this" onClick={() => setAll(true)} data-testid="all-asks"><span>Show All</span></button>}
          </div>
        </section>
      )}
      {who && who.people.length > 0 && (
        <section className="section" data-testid="people">
          <SectionHead title="People">{who.people.length}</SectionHead>
          <div className="group">
            {who.people.map((p) => (
              <button className="line" key={p.name} onClick={() => { clips.stop(); setPerson(p); }} aria-haspopup="dialog" data-testid="person">
                <span>{p.name}</span><span className="value">{p.conversations > 0 && conversations(p.conversations)}<ChevronIcon /></span>
              </button>
            ))}
          </div>
        </section>
      )}
      {ask && <AskSheet ask={ask} names={names} onDone={() => settle((w) => ({ ...w, asks: w.asks.filter((a) => a !== ask) }))} onClose={() => setAsk(null)} />}
      {person && <PersonSheet person={person} names={names} onClose={() => setPerson(null)}
        onDone={(name) => settle((w) => ({ ...w, people: w.people.filter((p) => p.name !== name).flatMap((p) => (p !== person ? [p] : name ? [{ ...p, name }] : [])) }))} />}
    </>
  );
}
