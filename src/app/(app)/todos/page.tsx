"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useApp } from "@/components/AppShell";
import ItemEditor from "@/components/ItemEditor";
import LoadProblem from "@/components/LoadProblem";
import { applyNames, readNames } from "@/lib/speakers";
import { PlusIcon, SearchIcon } from "@/components/icons";
import ScreenTop from "@/components/ScreenTop";
import SectionHead from "@/components/SectionHead";
import SearchScreen from "@/components/SearchScreen";
import SwipeItem from "@/components/SwipeItem";
import type { PushState } from "@/lib/client/push";
import { hasNativeReminders } from "@/lib/client/reminders";
import { APPLE_MAX_ITEMS, appleRemindersLink } from "@/lib/apple";
import { byDoneAt, doneToday, startOfToday } from "@/lib/done";
import { dayName, localIso, when } from "@/lib/format";
import { ITEM_COLUMNS, type Item } from "@/lib/types";

/** Older completed items load this many at a time. */
const EARLIER_PAGE = 50;

function Row({ item, onToggle, onEdit, onChange }: { item: Item; onToggle: (i: Item) => void; onEdit: (i: Item) => void; onChange: (i: Item, values: Partial<Item>) => Promise<void> }) {
  const done = item.state === "done";
  // Read once when the row appears: colour only, and the list is read again whenever the app comes back.
  const [now] = useState(() => Date.now());
  const late = !done && !!item.due_at && new Date(item.due_at).getTime() < now;
  const parts = [
    item.due_at && !done && <span key="due" className={`date${late ? " late" : ""}`}>{when(item.due_at)}</span>,
    done && item.done_at && !doneToday(item) && <span key="done">{dayName(item.done_at)}</span>,
    // Where it came from. Tapping it opens the recording at that moment.
    item.recording_id && item.recording && (
      <Link key="from" className="source" href={`/notes/${item.recording_id}${item.at_ms !== null ? `?t=${item.at_ms}` : ""}`} data-testid="item-source">{item.recording.title ?? "Recording"}</Link>
    ),
    item.apple_sent_at && !done && <span key="apple">Apple Reminders</span>,
  ].filter(Boolean);
  return (
    <SwipeItem item={item} onChange={(values) => onChange(item, values)} onEdit={() => onEdit(item)}>
    <div className="item" data-testid="item">
      <label className="hit"><input type="checkbox" checked={done} onChange={() => onToggle(item)} aria-label={`Done: ${item.text}`} /></label>
      <div className="item-body">
        {/* Tap the wording to change it or its date. */}
        <button className={`item-text${done ? " done" : ""}`} onClick={() => onEdit(item)} aria-label={`Edit: ${item.text}`} data-testid="item-edit">{applyNames(item.text, readNames(item.recording?.speaker_names))}</button>
        {parts.length > 0 && <div className="small muted one-line">{parts.map((p, i) => <Fragment key={i}>{i > 0 && " · "}{p}</Fragment>)}</div>}
      </div>
    </div>
    </SwipeItem>
  );
}

export default function TodosPage() {
  const { db, trash, names, refreshOverdue, notify, push, switchPush } = useApp();
  const [editing, setEditing] = useState<Item | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [apple, setApple] = useState(false);
  // Completed before today: not loaded until asked for. withDoneAt is false on a database set up before
  // completion times existed, where Done shows the 15 newest completed items as it used to.
  const [earlier, setEarlier] = useState<{ list: Item[]; read: number; more: boolean } | null>(null);
  const [withDoneAt, setWithDoneAt] = useState(true);
  const [sent, setSent] = useState<string[]>([]);
  const [newText, setNewText] = useState("");
  const [writing, setWriting] = useState(false);
  const newField = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(false);
  const [problem, setProblem] = useState(false);

  const source = `recording:recordings(title, started_at${trash ? ", deleted_at" : ""}${names ? ", speaker_names" : ""})`;
  const load = useCallback(async () => {
    // Open items and today's completed ones are read separately, so completed items piling up can never
    // push an open one off the list.
    const [{ data: open, error }, today, { data: settings }] = await Promise.all([
      db.from("items").select(`${ITEM_COLUMNS}, ${source}`)
        .eq("is_test", false).in("state", ["suggested", "active"]).order("created_at", { ascending: false }).limit(500),
      db.from("items").select(`${ITEM_COLUMNS}, done_at, ${source}`)
        .eq("is_test", false).eq("state", "done").gte("done_at", startOfToday().toISOString()).order("done_at", { ascending: false }),
      db.from("settings").select("apple_reminders").maybeSingle(),
    ]);
    setProblem(Boolean(error));
    if (error) return;
    let done = today.data as unknown as Item[] | null;
    setWithDoneAt(!today.error);
    if (today.error) {
      // A database without completion times (the setup script not yet run again): Done as it used to be.
      const old = await db.from("items").select(`${ITEM_COLUMNS}, ${source}`)
        .eq("is_test", false).eq("state", "done").order("created_at", { ascending: false }).limit(15);
      done = old.data as unknown as Item[] | null;
    }
    // Items from a recording that is in Trash are hidden until it is restored.
    setItems([...((open as unknown as Item[]) ?? []), ...(done ?? [])].filter((i) => !i.recording?.deleted_at));
    setEarlier(null);
    setApple(settings?.apple_reminders ?? false);
    refreshOverdue();
  }, [db, source, refreshOverdue]);

  const showEarlier = async () => {
    const read = earlier?.read ?? 0;
    let q = db.from("items").select(`${ITEM_COLUMNS}${withDoneAt ? ", done_at" : ""}, ${source}`).eq("is_test", false).eq("state", "done");
    if (withDoneAt) q = q.order("done_at", { ascending: false, nullsFirst: false });
    const { data } = await q.order("created_at", { ascending: false }).range(read, read + EARLIER_PAGE - 1);
    const page = (data as unknown as Item[] | null) ?? [];
    // What Done today already shows, or Trash hides, is left out.
    // (An item ticked done meanwhile moves the rest down by one, so a page can repeat one already listed.)
    const shown = new Set([...(items ?? []), ...(earlier?.list ?? [])].map((i) => i.id));
    const fresh = page.filter((i) => !shown.has(i.id) && !doneToday(i) && !i.recording?.deleted_at);
    setEarlier({ list: [...(earlier?.list ?? []), ...fresh], read: read + page.length, more: page.length === EARLIER_PAGE });
  };
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load]);

  const patch = async (ids: string[], values: Partial<Item>) => {
    // The database stamps the completion time itself; this copy only places the item on screen meanwhile.
    const stamp = values.state ? { done_at: values.state === "done" ? new Date().toISOString() : null } : {};
    // An older completed item opened again moves up to the open lists.
    const reopened = values.state && values.state !== "done" ? (earlier?.list ?? []).filter((i) => ids.includes(i.id)) : [];
    setItems((list) => [...(list?.map((i) => (ids.includes(i.id) ? { ...i, ...values, ...stamp } : i)) ?? []), ...reopened.map((i) => ({ ...i, ...values, ...stamp }))]);
    // Earlier pages are read by position in the done list; an item leaving it moves the rest up by one, so the
    // position read so far moves back with it, or the next page would skip an item.
    if (reopened.length) setEarlier((e) => e && { ...e, list: e.list.filter((i) => !ids.includes(i.id)), read: Math.max(0, e.read - reopened.length) });
    const { error } = await db.from("items").update(values).in("id", ids);
    // The screen changed first; if the save failed, put it back as the database has it and say so.
    if (error) { notify("That change did not save. Check the connection and try again."); await load(); }
    refreshOverdue();
  };
  const toggle = (i: Item) => patch([i.id], { state: i.state === "done" ? "active" : "done" });

  const header = <ScreenTop title="To-Dos"><button className="icon-btn" onClick={() => setSearching(true)} aria-label="Search" data-testid="search-button"><SearchIcon /></button></ScreenTop>;
  const unread = problem && <LoadProblem what="your to-dos" onRetry={load} />;
  if (!items) return <>{header}{unread}</>;
  const nowMs = Date.now();
  const active = items.filter((i) => i.state === "active");
  const dated = active.filter((i) => i.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
  const overdue = dated.filter((i) => new Date(i.due_at!).getTime() < nowMs);
  const upcoming = dated.filter((i) => new Date(i.due_at!).getTime() >= nowMs);
  const undated = active.filter((i) => !i.due_at);
  const review = items.filter((i) => i.state === "suggested");
  const doneItems = items.filter((i) => doneToday(i)).sort(byDoneAt);
  const forApple = active.filter((i) => !i.apple_sent_at).slice(0, APPLE_MAX_ITEMS);

  const sendToApple = async () => {
    const batch = forApple;
    const link = appleRemindersLink(batch.map((i) => ({ title: i.text, due: i.due_at ? localIso(i.due_at) : undefined, notes: i.quote ?? undefined })));
    // The app cannot see whether the Shortcut worked, so items are marked sent and can be undone.
    await patch(batch.map((i) => i.id), { apple_sent_at: new Date().toISOString() });
    setSent(batch.map((i) => i.id));
    window.location.href = link;
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;
    // The new item comes back from the insert and goes straight onto the list: no reload of everything.
    const { data, error } = await db.from("items").insert({ type: "todo", text: newText.trim(), state: "active" }).select(ITEM_COLUMNS).single();
    if (error || !data) return notify("Could not add it. Check the connection and try again.");
    // Left open for the next one.
    setNewText("");
    newField.current?.focus();
    setItems((list) => [data as Item, ...(list ?? [])]);
  };

  // iPhone opens the keyboard only for a field focused within the tap itself, so it is drawn at once.
  const startWriting = () => { flushSync(() => setWriting(true)); newField.current?.focus(); };

  const change = (i: Item, values: Partial<Item>) => patch([i.id], values);
  const row = (i: Item) => <Row key={i.id} item={i} onToggle={toggle} onEdit={setEditing} onChange={change} />;
  const section = (title: string, list: Item[]) =>
    list.length > 0 && (
      <section className="section">
        <SectionHead title={title}>{list.length}</SectionHead>
        <div className="group">{list.map(row)}</div>
      </section>
    );
  const canTurnOn = push === "off" || (push === "denied" && hasNativeReminders());
  const PUSH_NOTE: Partial<Record<PushState, string>> = {
    off: "Notifications are off",
    denied: canTurnOn ? "Notifications are off" : "Notifications are off in iPhone Settings",
    "needs-install": "No notifications in this browser",
    "not-configured": "Notifications are not set up",
  };

  return (
    <>
      {header}
      {unread}
      {/* Said here, beside the reminders it is about, and only when one is coming that would not be heard. */}
      {PUSH_NOTE[push] && upcoming.length > 0 && (
        <div className="banner" data-testid="push-banner">
          <span>{PUSH_NOTE[push]}</span>
          {canTurnOn && <button className="btn small" onClick={() => void switchPush(true)}>Turn On</button>}
        </div>
      )}
      {sent.length > 0 && (
        <div className="banner ok" data-testid="apple-undo">
          <span>Sent {sent.length} to Apple Reminders</span>
          <button className="btn small secondary" onClick={async () => { await patch(sent, { apple_sent_at: null }); setSent([]); }}>Undo</button>
        </div>
      )}
      {section("Overdue", overdue)}
      {section("Upcoming", upcoming)}

      <section className="section">
        <SectionHead title="No date">{undated.length || null}</SectionHead>
        <div className="group">
          {writing ? (
            <form className="new-item line" onSubmit={add}>
              <span className="blank" />
              <input ref={newField} value={newText} onChange={(e) => setNewText(e.target.value)} onBlur={() => { if (!newText.trim()) setWriting(false); }} aria-label="New To-Do" enterKeyHint="done" />
              {newText.trim() && <button className="btn small">Add</button>}
            </form>
          ) : (
            <button className="new-item line" onClick={startWriting} data-testid="new-todo"><span className="plus"><PlusIcon size={20} weight={2.6} /></span><span>New To-Do</span></button>
          )}
          {undated.map(row)}
        </div>
      </section>

      {[["Needs a date", review.filter((i) => i.type === "reminder")] as const, ["Suggested", review.filter((i) => i.type !== "reminder")] as const].map(([title, list]) => list.length > 0 && (
        <section className="section hint" key={title}>
          <SectionHead title={title}>{list.length}</SectionHead>
          <div className="group">
            {list.map((i) => (
              <SwipeItem key={i.id} item={i} onChange={(values) => change(i, values)} onEdit={() => setEditing(i)}>
              <div className="item" data-testid="review-item">
                <div className="item-body">
                  <button className="item-text" onClick={() => setEditing(i)}>{i.text}</button>
                  {i.said && <span className="small muted">“{i.said}”</span>}
                </div>
                {i.type === "reminder"
                  ? <button className="btn small secondary" onClick={() => setEditing(i)}>Set Date</button>
                  : <button className="btn small secondary" onClick={() => patch([i.id], { state: "active", needs_review: false })}>Add</button>}
              </div>
              </SwipeItem>
            ))}
          </div>
        </section>
      ))}

      {apple && forApple.length > 0 && <button className="btn secondary" onClick={sendToApple} data-testid="apple-send">Send {forApple.length} to Apple Reminders</button>}

      {section(withDoneAt ? "Done today" : "Done", doneItems)}

      {/* Completed before today: kept, and here on request. Each stays in its conversation and in search too. */}
      {!earlier ? (
        <button className="text-btn" style={{ alignSelf: "center" }} onClick={() => void showEarlier()} data-testid="show-earlier">Show Earlier</button>
      ) : (
        <section className="section" data-testid="earlier">
          <h2>Done earlier</h2>
          {earlier.list.length === 0 ? <p className="muted">None</p> : <div className="group">{earlier.list.map(row)}</div>}
          {earlier.more && <button className="text-btn" onClick={() => void showEarlier()}>Show More</button>}
        </section>
      )}
      {editing && <ItemEditor item={editing} onClose={() => setEditing(null)} onChange={(values) => change(editing, values)} onSaved={(c) => {
        setItems((list) => list?.map((x) => (x.id === c.id ? { ...x, ...c } : x)) ?? null);
        setEarlier((e) => e && { ...e, list: e.list.map((x) => (x.id === c.id ? { ...x, ...c } : x)) });
      }} />}
      {searching && <SearchScreen onClose={() => setSearching(false)} />}
    </>
  );
}
