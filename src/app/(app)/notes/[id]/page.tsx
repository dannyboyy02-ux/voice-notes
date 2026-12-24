"use client";

import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import { useApp } from "@/components/AppShell";
import SectionHead from "@/components/SectionHead";
import { AboveBar } from "@/components/TabBar";
import { useRecorder } from "@/components/RecorderProvider";
import ConversationMenu, { dateLabel } from "@/components/ConversationMenu";
import { BackIcon, MoreIcon } from "@/components/icons";
import ItemEditor from "@/components/ItemEditor";
import LoadProblem from "@/components/LoadProblem";
import { InnerTop } from "@/components/ScreenTop";
import SwipeItem from "@/components/SwipeItem";
import { PlayerBar, usePlayer } from "@/components/Player";
import SpeakerSheet from "@/components/SpeakerSheet";
import WhoIsThis from "@/components/WhoIsThis";
import { api } from "@/lib/client/supabase";
import { dateTime, duration, runningClock, when } from "@/lib/format";
import { readPieces, seamText } from "@/lib/merge";
import { ASSISTANT_NAME, CHEAP_MODEL } from "@/lib/models";
import { explainFailure } from "@/lib/pipeline/explain";
import { statusLabel } from "@/lib/pipeline/steps";
import { currentLine, sourcesFor } from "@/lib/playback";
import { applyNames, readNames, speakerName, type SpeakerNames } from "@/lib/speakers";
import { decline, questionOf } from "@/lib/who";
import { undoValues } from "@/lib/swipes";
import { ITEM_COLUMNS, type Item, type Recording, type Utterance } from "@/lib/types";

// The chat is loaded only when its tab is opened, so a conversation opens without it.
const ZeusChat = dynamic(() => import("@/components/ZeusChat"), { loading: () => <p className="muted">Loading…</p> });

/** How long after a conversation is ready a question about its voices may still come. */
const SETTLE_MS = 60_000;

type Tab = "summary" | "transcript" | "zeus";
const TABS: { id: Tab; label: string }[] = [
  { id: "summary", label: "Summary" },
  { id: "transcript", label: "Transcript" },
  { id: "zeus", label: ASSISTANT_NAME },
];

/** Going back to where this conversation was opened from, or to Notes when it was opened by a notification or a link. */
function useBack() {
  const router = useRouter();
  return () => { if (window.history.length > 1) router.back(); else router.push("/notes"); };
}

/**
 * One conversation: back and three dots (Share, Copy transcript, Move to folder, Export and Delete), its title,
 * when it was and how long, and three parts: Summary (with its to-dos), Transcript, and Zeus (a chat about this
 * conversation alone). The audio player floats above the bottom bar.
 */
function Note() {
  const { db, merging, notify, refreshOverdue } = useApp();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const back = useBack();
  const jumpTo = useSearchParams().get("t");
  const [rec, setRec] = useState<Recording | null | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);
  const [now, setNow] = useState(0);
  const [lines, setLines] = useState<Utterance[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [naming, setNaming] = useState<string[] | null>(null);
  const [knownNames, setKnownNames] = useState<string[]>([]);
  const [editing, setEditing] = useState<Item | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // Arriving at a moment in the conversation (from a search hit, say) opens on the transcript.
  const [tab, setTab] = useState<Tab>(jumpTo ? "transcript" : "summary");
  const [menu, setMenu] = useState(false);
  const [unread, setUnread] = useState(false);
  const [acting, setActing] = useState(false);
  const jumped = useRef(false);

  const load = useCallback(async () => {
    const [r, i, u] = await Promise.all([
      db.from("recordings").select("*").eq("id", id).maybeSingle(),
      db.from("items").select(ITEM_COLUMNS).eq("recording_id", id).neq("state", "dismissed").order("created_at"),
      db.from("utterances").select(`idx, speaker, start_ms, end_ms, text${merging ? ", segment" : ""}`).eq("recording_id", id).order("idx"),
    ]);
    const failed = Boolean(r.error || i.error || u.error);
    setUnread(failed);
    if (failed) return;
    setRec((r.data as Recording) ?? null);
    setItems((i.data as Item[]) ?? []);
    setNow(Date.now());
    setLines((u.data as unknown as Utterance[]) ?? []);
  }, [db, id, merging]);
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load]);
  const folderId = rec?.folder_id ?? null;
  useEffect(() => {
    if (!folderId) return;
    let live = true;
    void db.from("folders").select("name").eq("id", folderId).maybeSingle().then(({ data }) => { if (live) setFolder((data as { name: string } | null)?.name ?? null); });
    return () => { live = false; };
  }, [db, folderId]);

  const processing = !!rec && rec.status !== "ready" && rec.status !== "failed";
  const labels = [...new Set(lines.map((l) => l.speaker))];
  const question = rec && !processing ? questionOf(labels, rec) : null;
  // Voices are compared alongside the summary and may be done a little after it.
  const settling = rec?.status === "ready" && !question && !!rec.ready_at && now - new Date(rec.ready_at).getTime() < SETTLE_MS && labels.some((l) => !readNames(rec.speaker_names)[l]);
  useLive(load, processing ? 3000 : settling ? 5000 : null);

  const { engaged, recording } = useRecorder();
  // The audio: one player for the whole conversation (a merged one plays each original's stretch in turn).
  const pieces = rec ? readPieces(rec.merged_from) : null;
  const sources = rec && !rec.audio_deleted_at && (rec.storage_path || pieces) ? sourcesFor(rec, pieces) : [];
  const ownPath = rec?.storage_path ?? null;
  const sign = useCallback(async (recordingId: string) => {
    let path = recordingId === id ? ownPath : null;
    if (recordingId !== id) {
      const { data: row } = await db.from("recordings").select("storage_path").eq("id", recordingId).maybeSingle();
      path = (row as { storage_path: string | null } | null)?.storage_path ?? null;
    }
    if (!path) return null;
    const { data } = await db.storage.from("audio").createSignedUrl(path, 3600);
    return data?.signedUrl ?? null;
  }, [db, id, ownPath]);
  const totalMs = rec?.duration_ms ?? lines.at(-1)?.end_ms ?? 0;
  const player = usePlayer(sources, sign, totalMs, rec?.title || "Conversation", engaged);
  const starts = lines.map((l) => l.start_ms);
  const speaking = player.playing || player.ms > 0 ? currentLine(starts, player.ms) : -1;

  // While playing on the transcript, keep the line being spoken in view (only scrolling when it is off screen).
  useEffect(() => {
    if (!player.playing || tab !== "transcript" || speaking < 0) return;
    document.getElementById(`u-${starts[speaking]}`)?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the spoken line only
  }, [speaking, player.playing, tab]);

  // The moment asked for may fall inside a line rather than exactly on its start, so use the last line that begins at or before it.
  const wanted = jumpTo === null ? null : Number(jumpTo);
  const nearest = wanted === null || !lines.length ? null : (lines.filter((l) => l.start_ms <= wanted).at(-1) ?? lines[0]).start_ms;

  // Tapping an item or a search hit lands on the moment it was said.
  useEffect(() => {
    if (jumped.current || !jumpTo || !lines.length || tab !== "transcript") return;
    jumped.current = true;
    document.getElementById(`u-${nearest}`)?.scrollIntoView({ block: "center" });
  }, [jumpTo, lines, nearest, tab]);

  const failedToLoad = unread && <LoadProblem what="this conversation" onRetry={load} />;
  if (!rec) return <><InnerTop back={back} />{failedToLoad || (rec === null && <p className="muted">This conversation was not found</p>)}</>;

  const act = async (action: "retry" | "redo") => {
    setActing(true);
    const res = await api<{ error?: string }>(`/api/recordings/${id}/action`, { action }).catch(() => null);
    if (res?.status !== 200) notify(`Could not do that: ${res?.data.error ?? "no connection"}`);
    await load();
    setActing(false);
  };
  const names: SpeakerNames = readNames(rec.speaker_names);
  const openNaming = (labels: string[]) => {
    setNaming(labels);
    // Names used in other conversations are offered as suggestions.
    void db.from("recordings").select("speaker_names").not("speaker_names", "is", null).limit(200)
      .then(({ data }) => setKnownNames([...new Set(((data ?? []) as { speaker_names: unknown }[]).flatMap((r) => Object.values(readNames(r.speaker_names))))].sort()));
  };
  const saveNames = async (next: SpeakerNames): Promise<string | null> => {
    const { error } = await db.from("recordings").update({ speaker_names: next }).eq("id", id);
    if (error) return error.message.includes("speaker_names") ? "Naming speakers needs the newest database script. Run supabase/setup.sql once." : `Could not save: ${error.message}`;
    setRec((r) => (r ? { ...r, speaker_names: next } : r));
    // Other conversations may have the same voice.
    void api("/api/voices", {}).catch(() => {});
    return null;
  };
  const answer = async (yes: boolean) => {
    if (!question) return;
    if (yes) {
      const failed = await saveNames({ ...names, [question.speaker]: question.name });
      if (failed) notify("Could not save. Check the connection and try again.");
      return;
    }
    const declined_names = decline(rec.declined_names, question.speaker, question.name);
    const { error } = await db.from("recordings").update({ declined_names }).eq("id", id);
    if (error) return notify("Could not save. Check the connection and try again.");
    setRec((r) => (r ? { ...r, declined_names } : r));
  };
  const saveTitle = async () => {
    const clean = (titleDraft ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    setTitleDraft(null);
    if (!clean || clean === rec.title) return;
    const { error } = await db.from("recordings").update({ title: clean }).eq("id", id);
    if (error) return notify(error.message.includes("permission") ? "Renaming needs the newest database script. Run supabase/setup.sql once." : `Could not rename it: ${error.message}`);
    setRec((r) => (r ? { ...r, title: clean } : r));
  };
  const change = async (i: Item, values: Partial<Item>) => {
    const show = (v: Partial<Item>) => setItems((list) => list.map((x) => (x.id === i.id ? { ...x, ...v } : x)));
    show(values);
    const { error } = await db.from("items").update(values).eq("id", i.id);
    if (error) { notify("That change did not save. Check the connection and try again."); show(undoValues(i, values)); }
    refreshOverdue();
  };
  const toggle = (i: Item) => change(i, { state: i.state === "done" ? "active" : "done" });

  /** What is only suggested is told apart by its color and its button, so it has no heading of its own. */
  const group = (title: string, list: Item[], hint = false) =>
    list.length > 0 && (
      <section className={`section${hint ? " hint" : ""}`} aria-label={title}>
        {!hint && <SectionHead title={title}>{list.length}</SectionHead>}
        <div className="group">
          {list.map((i) => (
            <SwipeItem key={i.id} item={i} onChange={(values) => change(i, values)} onEdit={() => setEditing(i)}>
            <div className="item">
              {i.state !== "suggested" && <label className="hit"><input type="checkbox" checked={i.state === "done"} onChange={() => toggle(i)} aria-label={`Done: ${i.text}`} /></label>}
              <div className="item-body">
                <button className={`item-text${i.state === "done" ? " done" : ""}`} onClick={() => setEditing(i)} aria-label={`Edit: ${i.text}`} data-testid="item-edit">{applyNames(i.text, names)}</button>
                {i.due_at ? <span className="small"><span className={`date${i.state === "active" && new Date(i.due_at).getTime() < now ? " late" : ""}`}>{when(i.due_at)}</span></span>
                  : i.said && <span className="small muted">“{i.said}”</span>}
              </div>
              {i.state === "suggested" && <button className="btn small secondary" onClick={() => setEditing(i)}>{i.type === "reminder" ? "Set Date" : "Review"}</button>}
            </div>
            </SwipeItem>
          ))}
        </div>
      </section>
    );

  return (
    <>
      <div className="top inner">
        <button className="icon-btn" onClick={back} aria-label="Back" data-testid="back"><BackIcon /></button>
        {titleDraft === null ? (
          <h1><button className="title-edit" onClick={() => setTitleDraft(rec.title ?? "")} aria-label={`Rename: ${rec.title ?? "Untitled recording"}`} data-testid="note-title">{rec.title ?? (processing ? "New recording" : "Untitled recording")}</button></h1>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void saveTitle(); }}>
            <input className="input title-input" autoFocus maxLength={200} value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} onBlur={() => void saveTitle()} aria-label="Title" data-testid="title-input" />
          </form>
        )}
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Conversation options" aria-haspopup="dialog" data-testid="note-options"><MoreIcon /></button>
        <div className="seg" role="tablist" aria-label="Parts of this conversation">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => { setTab(t.id); if (t.id === "summary") void load(); }} data-testid={`tab-${t.id}`}>{t.label}</button>
          ))}
        </div>
      </div>
      <div className="when" data-testid="note-when">
        {dateTime(rec.started_at)}
        {rec.duration_ms ? ` · ${duration(rec.duration_ms / 1000)}` : ""}{rec.part > 1 ? ` · part ${rec.part}` : ""}{folderId && folder ? ` · ${folder}` : ""}
      </div>
      {failedToLoad}
      {rec.status !== "ready" && (
        <div className="banner" data-testid="note-status" role="status">
          <span>
            {statusLabel(rec)}
            {rec.status === "failed" && rec.last_error ? `: ${explainFailure(rec.failed_step, rec.last_error)}` : ""}
            {/* The raw error, for support, when it was put into plain words above. */}
            {rec.status === "failed" && rec.last_error && explainFailure(rec.failed_step, rec.last_error) !== rec.last_error && (
              <details className="small" data-testid="error-details"><summary>Details</summary><span className="mono">{rec.last_error}</span></details>
            )}
          </span>
          {rec.status === "failed" && <button className="btn small secondary" disabled={acting} onClick={() => act("retry")}>{acting ? "Retrying…" : "Retry"}</button>}
        </div>
      )}

      {tab !== "zeus" && sources.length > 0 && !recording && <AboveBar><PlayerBar player={player} totalMs={totalMs} /></AboveBar>}

      {question && tab !== "zeus" && <WhoIsThis key={`${question.speaker} ${question.name}`} question={question} player={sources.length && !engaged ? player : null} onAnswer={answer} />}

      {tab === "summary" && (
        <>
          {(rec.summary || !processing) && <div className="group">{rec.summary ? <p className="summary" data-testid="note-summary">{applyNames(rec.summary, names)}</p> : <p className="summary muted">No summary</p>}</div>}
          {group("To-Dos", items.filter((i) => i.state === "active" || i.state === "done"))}
          {group("Needs a date", items.filter((i) => i.state === "suggested" && i.type === "reminder"), true)}
          {group("Suggested", items.filter((i) => i.state === "suggested" && i.type !== "reminder"), true)}
          {(rec.audio_deleted_at || (player.missing && sources.length > 0)) && <p className="small muted" style={{ padding: "0 8px" }} data-testid="audio-missing">{rec.audio_deleted_at ? "Audio no longer kept" : "The audio could not be loaded"}</p>}
          {/* Offered only where the cheaper model did the reading: the best model would only read it the same again. */}
          {rec.model_used === CHEAP_MODEL && (rec.status === "ready" || rec.status === "failed") && lines.length > 0 && (
            <button className="btn secondary" disabled={acting} onClick={() => act("redo")} data-testid="redo">{acting ? "Starting…" : "Rewrite Summary"}</button>
          )}
        </>
      )}

      {tab === "transcript" && (
        lines.length > 0 ? (
          <section className="section" data-testid="transcript">
            <SectionHead title={labels.length > 1 ? `${labels.length} speakers` : "1 speaker"}>
              <button className="text-btn" onClick={() => openNaming(labels)} data-testid="name-speakers">{Object.keys(names).length ? "Rename speakers" : "Name speakers"}</button>
            </SectionHead>
            <div className="group">
            {lines.map((l, i) => (
              <div key={l.idx}>
                {pieces && (i === 0 || (lines[i - 1].segment ?? 0) !== (l.segment ?? 0)) && (
                  <div className="seam" data-testid="seam">{seamText(pieces, l.segment ?? 0, dateLabel)}</div>
                )}
                {/* Tap a line to play from there; the line being spoken is marked. */}
                <div id={`u-${l.start_ms}`} role="button" tabIndex={0} className={`line-play${i === speaking ? " now" : nearest === l.start_ms && speaking < 0 ? " jump" : ""}`}
                  onClick={() => player.playAt(l.start_ms)} onKeyDown={(e) => { if (e.key === "Enter") player.playAt(l.start_ms); }} aria-current={i === speaking ? "true" : undefined} data-testid="line">
                  <span className={`voice voice-${labels.indexOf(l.speaker) % 6}`} aria-hidden="true">{(names[l.speaker] ?? l.speaker)[0]?.toUpperCase()}</span>
                  <div className="said">
                    <div>
                      <button className="spk-name" onClick={(e) => { e.stopPropagation(); openNaming(labels); }} aria-label={`Name ${speakerName(l.speaker, names)}`}>{speakerName(l.speaker, names)}</button>{" "}
                      <span className="at">{runningClock(l.start_ms)}</span>
                    </div>
                    <div>{l.text}</div>
                  </div>
                </div>
              </div>
            ))}
            </div>
          </section>
        ) : !processing && <p className="muted">No transcript</p>
      )}

      {tab === "zeus" && (
        lines.length > 0
          ? <ZeusChat embedded initialNoteId={id} title={rec.title ?? "this recording"} />
          : !processing && <p className="muted">No transcript</p>
      )}

      {naming && (
        <SpeakerSheet labels={naming} names={names} known={knownNames} onSave={saveNames} onClose={() => setNaming(null)}
          samples={Object.fromEntries(naming.map((l) => [l, lines.filter((x) => x.speaker === l).slice(0, 2).map((x) => (x.text.length > 90 ? `${x.text.slice(0, 87)}…` : x.text))]))} />
      )}
      {editing && <ItemEditor item={editing} onClose={() => setEditing(null)} onChange={(values) => change(editing, values)} onSaved={(c) => setItems((list) => list.map((x) => (x.id === c.id ? { ...x, ...c } : x)))} />}
      {menu && (
        <ConversationMenu
          row={rec}
          peek={false}
          onClose={() => setMenu(false)}
          onChanged={load}
          onDeleted={() => router.push("/notes")}
        />
      )}
    </>
  );
}

export default function NotePage() {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>
      <Note />
    </Suspense>
  );
}
