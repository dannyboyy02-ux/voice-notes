"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useApp } from "./AppShell";
import { useEscape } from "@/lib/client/use-escape";
import { ClockIcon, PlusIcon, SendIcon } from "./icons";
import ScreenTop from "./ScreenTop";
import SectionHead from "./SectionHead";
import SwipeToDelete from "./SwipeToDelete";
import { AboveBar } from "./TabBar";
import ZeusAnswer from "./ZeusConfirm";
import { chatTitle, loadChats, removeChat, saveChat, type SavedChat, type Turn } from "@/lib/client/chats";
import { accessToken } from "@/lib/client/supabase";
import { when } from "@/lib/format";
import { ASSISTANT_NAME } from "@/lib/models";
import { settleConfirm } from "@/lib/zeus-confirm";

const STARTERS_ALL = ["What decisions and actions are outstanding?", "What should I prioritize this week?", "What reminders are coming up?"];
const STARTERS_ONE = ["What was decided?", "Who agreed to do what?", "What was left unresolved?"];

/**
 * The chat with Zeus. On its own screen it has earlier chats and a new chat along the top. Embedded in a
 * conversation's Zeus part it is always about that conversation, and picks up the last chat held about it
 * on this phone. The question box floats just above the bottom bar.
 */
export default function ZeusChat({ initialNoteId, title = null, embedded = false }: { initialNoteId: string | null; title?: string | null; embedded?: boolean }) {
  const { db, refreshOverdue } = useApp();
  const noteParam = initialNoteId;
  // Inside a conversation, carry on from the last chat about it rather than starting blank each visit.
  const [resumed] = useState<SavedChat | undefined>(() => (embedded && initialNoteId ? loadChats().find((c) => c.noteId === initialNoteId) : undefined));
  const [chatId, setChatId] = useState(() => resumed?.id ?? crypto.randomUUID());
  const [noteId, setNoteId] = useState<string | null>(noteParam);
  const [noteTitle, setNoteTitle] = useState<string | null>(title);
  const [turns, setTurns] = useState<Turn[]>(() => resumed?.turns ?? []);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<SavedChat[] | null>(null);
  const stopper = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!noteId || title) return;
    let live = true;
    (async () => {
      const { data } = await db.from("recordings").select("title").eq("id", noteId).maybeSingle();
      if (live) setNoteTitle(data?.title ?? "this recording");
    })();
    return () => { live = false; };
  }, [db, noteId, title]);

  // Keeps the newest words in view, just above the question bar at the foot of the screen.
  useEffect(() => { if (turns.length) window.scrollTo(0, document.documentElement.scrollHeight); }, [turns]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const asked: Turn[] = [...turns, { role: "user", content: text }];
    setTurns([...asked, { role: "assistant", content: "" }]);
    setDraft("");
    setBusy(true);
    let answer = "";
    const stop = new AbortController();
    stopper.current = stop;
    const show = (content: string) => { answer = content; setTurns([...asked, { role: "assistant", content }]); };
    try {
      const res = await fetch("/api/zeus", {
        method: "POST",
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ recordingId: noteId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, messages: asked }),
        signal: stop.signal,
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        show(`(${ASSISTANT_NAME} could not answer: ${err.error ?? res.status}.)`);
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let got = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          got += decoder.decode(value, { stream: true });
          show(got);
        }
        if (!got.trim()) show(`(${ASSISTANT_NAME} returned an empty answer. Try again.)`);
      }
    } catch {
      // Stopped by the owner: keep what had arrived. Anything else is a lost connection.
      if (stop.signal.aborted) show(`${answer.trimEnd()}${answer.trim() ? "\n\n" : ""}(Stopped.)`);
      else show(`(${ASSISTANT_NAME} could not be reached. Check your connection and try again.)`);
    }
    stopper.current = null;
    // Zeus may have changed to-dos, so the overdue count is checked again.
    refreshOverdue();
    saveChat({
      id: chatId, title: chatTitle(asked[0].content), noteId, noteTitle,
      turns: [...asked, { role: "assistant", content: answer }], updatedAt: new Date().toISOString(),
    });
    setBusy(false);
  };

  // The owner tapped a change Zeus proposed: the card becomes a plain line, and the saved chat keeps it.
  const settle = (index: number, raw: string, outcome: string) => {
    const next = turns.map((t, i) => (i === index ? { ...t, content: settleConfirm(t.content, raw, outcome) } : t));
    setTurns(next);
    saveChat({ id: chatId, title: chatTitle(next[0].content), noteId, noteTitle, turns: next, updatedAt: new Date().toISOString() });
  };

  const newChat = () => { setChatId(crypto.randomUUID()); setTurns([]); setNoteId(noteParam); setHistory(null); };
  const open = (c: SavedChat) => { setChatId(c.id); setTurns(c.turns); setNoteId(c.noteId); setNoteTitle(c.noteTitle); setHistory(null); };

  const starters = noteId ? STARTERS_ONE : STARTERS_ALL;
  return (
    <div className="chat" data-testid="zeus-chat">
      {!embedded ? (
        <ScreenTop title={ASSISTANT_NAME}>
          <button className="icon-btn" onClick={() => setHistory(loadChats())} disabled={busy} aria-label="Earlier chats" data-testid="chat-history"><ClockIcon /></button>
          {turns.length > 0 && <button className="icon-btn" onClick={newChat} disabled={busy} aria-label="New chat"><PlusIcon /></button>}
        </ScreenTop>
      ) : turns.length > 0 && (
        <button className="text-btn" style={{ alignSelf: "flex-end", margin: "-10px 0" }} onClick={newChat} disabled={busy}>New Chat</button>
      )}
      {/* Shown only when the chat is about one recording, so it is clear which one and how to widen it. */}
      {noteId && !embedded && (
        <div className="spread small" data-testid="zeus-scope">
          <span className="muted two-line">{noteTitle ?? "…"}</span>
          <Link href="/zeus" className="text-btn" style={{ textDecoration: "none", display: "flex", alignItems: "center", flex: "none" }} onClick={() => { setNoteId(null); setTurns([]); setChatId(crypto.randomUUID()); }}>All Notes</Link>
        </div>
      )}

      {turns.length === 0 && (
        <section className="section">
          <SectionHead title="Ask about">{noteId ? "This note" : "All notes"}</SectionHead>
          <div className="group">
            {starters.map((s) => <button key={s} className="line ask-this" onClick={() => ask(s)}><span>{s}</span></button>)}
          </div>
        </section>
      )}

      {turns.map((t, i) => (
        <div key={i} className={`turn ${t.role}`} data-testid={`turn-${t.role}`} aria-live={t.role === "assistant" && i === turns.length - 1 ? "polite" : undefined}>
          {!t.content ? (busy && i === turns.length - 1 ? <span className="muted">Thinking…</span> : "")
            : t.role === "assistant" ? <ZeusAnswer content={t.content} disabled={busy} onSettle={(raw, outcome) => settle(i, raw, outcome)} />
              : t.content}
        </div>
      ))}

      <AboveBar>
        <form className="ask raised" onSubmit={(e) => { e.preventDefault(); void ask(draft); }} data-testid="chat-bar">
          <input placeholder={noteId ? "Ask about this conversation" : `Ask ${ASSISTANT_NAME}`} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`Ask ${ASSISTANT_NAME}`} enterKeyHint="send" />
          {busy
            ? <button type="button" className="icon-btn" onClick={() => stopper.current?.abort()} aria-label="Stop" data-testid="zeus-stop"><i /></button>
            : <button className={`icon-btn${draft.trim() ? " ready" : ""}`} disabled={!draft.trim()} aria-label="Send"><SendIcon /></button>}
        </form>
      </AboveBar>
      {history && <Earlier list={history} onOpen={open} onRemove={(id) => setHistory(removeChat(id))} onClose={() => setHistory(null)} />}
    </div>
  );
}

/** Chats held before, kept on this phone. */
function Earlier({ list, onOpen, onRemove, onClose }: { list: SavedChat[]; onOpen: (c: SavedChat) => void; onRemove: (id: string) => void; onClose: () => void }) {
  useEscape(onClose);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Earlier chats" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title"><h2>Earlier Chats</h2></div>
        {list.length === 0 ? <p className="muted" style={{ padding: "0 4px" }}>None</p> : (
          <div className="group">
            {list.map((c) => (
              <SwipeToDelete key={c.id} label={c.title} onDelete={() => onRemove(c.id)}>
                <button className="item list-link" style={{ width: "100%", background: "none", border: 0, textAlign: "left", cursor: "pointer" }} onClick={() => onOpen(c)} data-testid="saved-chat">
                  <span>{c.title}</span>
                  <span className="small muted one-line">{when(c.updatedAt)}{c.noteTitle ? ` · ${c.noteTitle}` : ""}</span>
                </button>
              </SwipeToDelete>
            ))}
          </div>
        )}
        <button className="btn secondary" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
