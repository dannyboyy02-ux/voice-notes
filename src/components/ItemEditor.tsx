"use client";

import { useState } from "react";
import { useEscape } from "@/lib/client/use-escape";
import { localIso } from "@/lib/format";
import type { Item } from "@/lib/types";
import { useApp } from "./AppShell";

/** Changing a to-do or reminder: its wording and its date and time (giving a to-do a time makes it a reminder), or removing it. */
export default function ItemEditor({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: (changed: Partial<Item> & { id: string }) => void }) {
  useEscape(onClose);
  const { db, refreshOverdue } = useApp();
  const [text, setText] = useState(item.text);
  const [when, setWhen] = useState(item.due_at ? localIso(item.due_at) : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const write = async (patch: Partial<Item>) => {
    setBusy(true);
    const { error } = await db.from("items").update(patch).eq("id", item.id);
    setBusy(false);
    if (error) return setProblem(`Could not save: ${error.message}`);
    refreshOverdue();
    onSaved({ id: item.id, ...patch });
    onClose();
  };
  const save = () => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) return setProblem("It needs some words");
    const due = when ? new Date(when) : null;
    if (due && Number.isNaN(due.getTime())) return setProblem("That date is not valid.");
    const changedTime = (due?.toISOString() ?? null) !== (item.due_at ? new Date(item.due_at).toISOString() : null);
    const patch: Partial<Item> = { text: clean };
    if (changedTime) {
      // A new time is a new alarm: it alerts again, and an unclear item it settles is no longer "needs a look".
      Object.assign(patch, { due_at: due?.toISOString() ?? null, due_local: when ? when.replace("T", " ") : null, notified_at: null, needs_review: false });
      if (due) patch.type = "reminder";
    }
    // Saved by its owner, it is no longer a guess, with or without a date.
    if (item.state === "suggested") Object.assign(patch, { state: "active", needs_review: false });
    void write(patch);
  };

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Edit item" onClick={(e) => e.stopPropagation()} data-testid="item-editor">
        <div className="sheet-title"><h2>{item.due_at || item.type === "reminder" ? "Reminder" : "To-Do"}</h2></div>
        <label className="label" htmlFor="item-text">What</label>
        <textarea id="item-text" className="input" rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
        <label className="label" htmlFor="item-when">When</label>
        <div className="row">
          <input id="item-when" className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          {when && <button className="btn small secondary" onClick={() => setWhen("")}>Clear</button>}
        </div>
        {problem && <div className="banner rec">{problem}</div>}
        <div className="row">
          <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={save} data-testid="item-save">Save</button>
          <button className="btn secondary" onClick={onClose}>Cancel</button>
        </div>
        <button className="text-btn" style={{ color: "var(--rec)", alignSelf: "center" }} disabled={busy} onClick={() => void write({ state: "dismissed" })} data-testid="item-remove">Remove</button>
      </div>
    </div>
  );
}
