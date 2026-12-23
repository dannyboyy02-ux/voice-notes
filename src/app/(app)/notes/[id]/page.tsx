"use client";

import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import { useApp } from "@/components/AppShell";
import { useRecorder } from "@/components/RecorderProvider";
import Bolt from "@/components/Bolt";
import ConversationMenu, { dateLabel } from "@/components/ConversationMenu";
import { MoreIcon } from "@/components/icons";
import ItemEditor from "@/components/ItemEditor";
import { PlayerBar, usePlayer } from "@/components/Player";
import SpeakerSheet from "@/components/SpeakerSheet";
import { api } from "@/lib/client/supabase";
import { duration, stamp, when } from "@/lib/format";
import { readPieces, seamText } from "@/lib/merge";
import { ASSISTANT_NAME, CHEAP_MODEL } from "@/lib/models";
import { explainFailure } from "@/lib/pipeline/explain";
import { STATUS_LABEL } from "@/lib/pipeline/steps";
import { currentLine, sourcesFor } from "@/lib/playback";
import { applyNames, readNames, speakerName, type SpeakerNames } from "@/lib/speakers";
import { ITEM_COLUMNS, type Item, type Recording, type Utterance } from "@/lib/types";

// The chat is loaded only when its tab is opened, so a conversation opens without it.
const ZeusChat = dynamic(() => import("@/components/ZeusChat"), { loading: () => <p className="muted">Loading…</p> });

type Tab = "summary" | "transcript" | "zeus";
const TABS: { id: Tab; label: React.ReactNode; name: string }[] = [
  { id: "summary", label: "Summary", name: "Summary" },
  { id: "transcript", label: "Transcript", name: "Transcript" },
  // The Zeus tab shows the app's lightning bolt, pulsing gently so the small mark is noticed; its name is still read out as "Zeus".
  { id: "zeus", label: <Bolt size={28} className="bolt-pulse" />, name: ASSISTANT_NAME },
];

/**
 * One conversation. Along the top: when it was and how long, with three dots for Share, Copy transcript,
 * Move to folder, Export and Delete. Beneath the title, three tabs: Summary (with its to-dos, reminders
 * and the audio), Transcript, and Zeus (a chat about this conversation alone). There is no back button:
 * the tab bar at the foot of the screen is the way out.
 */
function Note() {
  const { db, merging, notify } = useApp();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const jumpTo = useSearchParams().get("t");
  const [rec, setRec] = useState<Recording | null | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);
  const [lines, setLines] = useState<Utterance[]>([]);
  const [message, setMessage] = useState("");
  const [naming, setNaming] = useState<string[] | null>(null);
  const [knownNames, setKnownNames] = useState<string[]>([]);
  const [editing, setEditing] = useState<Item | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // Arriving at a moment in the conversation (from a search hit, say) opens on the transcript.
  const [tab, setTab] = useState<Tab>(jumpTo ? "transcript" : "summary");
  const [menu, setMenu] = useState(false);
  const jumped = useRef(false);

  const load = useCallback(async () => {
    const [r, i, u] = await Promise.all([
      db.from("recordings").select("*").eq("id", id).maybeSingle(),
      db.from("items").select(ITEM_COLUMNS).eq("recording_id", id).neq("state", "dismissed").order("created_at"),
      db.from("utterances").select(`idx, speaker, start_ms, end_ms, text${merging ? ", segment" : ""}`).eq("recording_id", id).order("idx"),
    ]);
    setRec((r.data as Recording) ?? null);
    setItems((i.data as Item[]) ?? []);
    setLines((u.data as unknown as Utterance[]) ?? []);
  }, [db, id, merging]);
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load]);

  const processing = !!rec && rec.status !== "ready" && rec.status !== "failed";
  useLive(load, processing ? 3000 : null);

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
  const player = usePlayer(sources, sign, totalMs, rec?.title || "Conversation", useRecorder().engaged);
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

  if (rec === undefined) return <p className="muted">Loading…</p>;
  if (rec === null) return <p className="muted">This recording was not found.</p>;

  const act = async (action: "retry" | "redo") => {
    setMessage("");
    const res = await api<{ error?: string }>(`/api/recordings/${id}/action`, { action });
    if (res.status !== 200) setMessage(`Could not do that: ${res.data.error ?? res.status}`);
    else setMessage(action === "redo" ? "Redoing with the best model. This takes about a minute." : "Trying again.");
    await load();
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
    // Naming a speaker also teaches the app their voice, when voice recognition is set up (best effort).
    void api(`/api/voices`, { recordingId: id, names: next }).catch(() => {});
    return null;
  };
  const saveTitle = async () => {
    const clean = (titleDraft ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    setTitleDraft(null);
    if (!clean || clean === rec.title) return;
    const { error } = await db.from("recordings").update({ title: clean }).eq("id", id);
    if (error) return notify(error.message.includes("permission") ? "Renaming needs the newest database script. Run supabase/setup.sql once." : `Could not rename it: ${error.message}`);
    setRec((r) => (r ? { ...r, title: clean } : r));
  };
  const toggle = async (i: Item) => {
    const state = i.state === "done" ? "active" : "done";
    setItems((list) => list.map((x) => (x.id === i.id ? { ...x, state } : x)));
    const { error } = await db.from("items").update({ state }).eq("id", i.id);
    if (error) { notify("That change did not save. Check the connection and try again."); setItems((list) => list.map((x) => (x.id === i.id ? { ...x, state: i.state } : x))); }
  };

  const group = (title: string, list: Item[]) =>
    list.length > 0 && (
      <>
        <div className="label">{title}</div>
        {list.map((i) => (
          <div className="item" key={i.id}>
            <label className="hit"><input type="checkbox" checked={i.state === "done"} onChange={() => toggle(i)} aria-label={`Done: ${i.text}`} /></label>
            <button className="item-text" onClick={() => setEditing(i)} aria-label={`Edit: ${i.text}`} data-testid="item-edit">
              {applyNames(i.text, names)}{" "}
              {i.due_at && <span className="pill">{when(i.due_at)}</span>}
              {!i.due_at && i.said && <span className="pill warn">“{i.said}”</span>}
            </button>
          </div>
        ))}
      </>
    );
  const labels = [...new Set(lines.map((l) => l.speaker))];
  const waiting = processing ? "It appears here once the recording has been processed." : "There is none for this recording.";

  return (
    <>
      <div className="spread">
        <div className="small muted" data-testid="note-when">
          {new Date(rec.started_at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
          {rec.duration_ms ? ` · ${duration(rec.duration_ms / 1000)}` : ""}{rec.part > 1 ? ` · part ${rec.part}` : ""}
        </div>
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Conversation options" aria-haspopup="dialog" data-testid="note-options"><MoreIcon /></button>
      </div>
      {titleDraft === null ? (
        <h1><button className="title-edit" onClick={() => setTitleDraft(rec.title ?? "")} aria-label={`Rename: ${rec.title ?? "Untitled recording"}`} data-testid="note-title">{rec.title ?? "Untitled recording"}</button></h1>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void saveTitle(); }}>
          <input className="input title-input" autoFocus maxLength={200} value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} onBlur={() => void saveTitle()} aria-label="Title" data-testid="title-input" />
        </form>
      )}
      {rec.status !== "ready" && (
        <div className={`banner ${rec.status === "failed" ? "rec" : ""}`} data-testid="note-status" role="status">
          <span>
            {STATUS_LABEL[rec.status]}{processing ? "…" : ""}
            {rec.status === "failed" && rec.last_error ? `: ${explainFailure(rec.failed_step, rec.last_error)}` : ""}
            {processing && rec.attempts > 1 ? ` (attempt ${rec.attempts} of 3)` : ""}
            {/* The raw error, for support, when it was put into plain words above. */}
            {rec.status === "failed" && rec.last_error && explainFailure(rec.failed_step, rec.last_error) !== rec.last_error && (
              <details className="small" data-testid="error-details"><summary>Details</summary><span className="mono">{rec.last_error}</span></details>
            )}
          </span>
          {rec.status === "failed" && <button className="btn small" onClick={() => act("retry")}>Retry</button>}
        </div>
      )}
      {message && <div className="banner">{message}</div>}

      <div className="headers" role="tablist" aria-label="Parts of this conversation">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} aria-label={t.name} className={tab === t.id ? "on" : ""} onClick={() => { setTab(t.id); if (t.id === "summary") void load(); }} data-testid={`tab-${t.id}`}>{t.label}</button>
        ))}
      </div>
      {tab !== "zeus" && sources.length > 0 && <PlayerBar player={player} totalMs={totalMs} />}

      {tab === "summary" && (
        <>
          {rec.summary ? <p data-testid="note-summary">{applyNames(rec.summary, names)}</p> : <p className="muted">No summary yet. {waiting}</p>}

          {items.length > 0 && (
            <section className="card">
              {group("To-dos", items.filter((i) => i.type === "todo" && i.state !== "suggested"))}
              {group("Reminders", items.filter((i) => i.type === "reminder" && i.state !== "suggested"))}
              {group("Needs a look", items.filter((i) => i.state === "suggested"))}
            </section>
          )}

          <section className="card">
            {rec.audio_deleted_at && <p className="small muted">The audio was deleted 30 days after processing. The transcript stays.</p>}
            {player.missing && sources.length > 0 && <p className="small muted" data-testid="audio-missing">The audio is no longer kept. The transcript stays.</p>}
            {/* Redo has the best model read the transcript again. Offered only where the cheaper model did the
                reading: a recording the best model already read would just be read again by the same model. */}
            {rec.model_used === CHEAP_MODEL && (rec.status === "ready" || rec.status === "failed") && lines.length > 0 && (
              <button className="btn secondary" onClick={() => act("redo")} data-testid="redo">Redo</button>
            )}
          </section>
        </>
      )}

      {tab === "transcript" && (
        lines.length > 0 ? (
          <section className="card" data-testid="transcript">
            <div className="spread">
              <span className="label">{labels.length > 1 ? `${labels.length} speakers` : "One speaker"}</span>
              <button className="btn small secondary" onClick={() => openNaming(labels)} data-testid="name-speakers">{Object.keys(names).length ? "Rename speakers" : "Name speakers"}</button>
            </div>
            {lines.map((l, i) => (
              <div key={l.idx}>
                {pieces && (i === 0 || (lines[i - 1].segment ?? 0) !== (l.segment ?? 0)) && (
                  <div className="seam" data-testid="seam">{seamText(pieces, l.segment ?? 0, dateLabel)}</div>
                )}
                {/* Tap a line to play from there; the line being spoken is marked. */}
                <div id={`u-${l.start_ms}`} role="button" tabIndex={0} className={`line-play${i === speaking ? " now" : nearest === l.start_ms && speaking < 0 ? " jump" : ""}`}
                  onClick={() => player.playAt(l.start_ms)} onKeyDown={(e) => { if (e.key === "Enter") player.playAt(l.start_ms); }} aria-current={i === speaking ? "true" : undefined} data-testid="line">
                  <button className="spk-name" onClick={(e) => { e.stopPropagation(); openNaming(labels); }} aria-label={`Name ${speakerName(l.speaker, names)}`}>{speakerName(l.speaker, names)}</button>{" "}
                  <span className="small muted">{stamp(l.start_ms)}</span>
                  <div>{l.text}</div>
                </div>
              </div>
            ))}
          </section>
        ) : (
          <p className="muted">No transcript yet. {waiting}</p>
        )
      )}

      {tab === "zeus" && (
        lines.length > 0
          ? <ZeusChat embedded initialNoteId={id} title={rec.title ?? "this recording"} />
          : <p className="muted">{ASSISTANT_NAME} can answer questions about this conversation once it has a transcript.</p>
      )}

      {naming && (
        <SpeakerSheet labels={naming} names={names} known={knownNames} onSave={saveNames} onClose={() => setNaming(null)}
          samples={Object.fromEntries(naming.map((l) => [l, lines.filter((x) => x.speaker === l).slice(0, 2).map((x) => (x.text.length > 90 ? `${x.text.slice(0, 87)}…` : x.text))]))} />
      )}
      {editing && <ItemEditor item={editing} onClose={() => setEditing(null)} onSaved={(c) => setItems((list) => list.map((x) => (x.id === c.id ? { ...x, ...c } : x)).filter((x) => x.state !== "dismissed"))} />}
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
