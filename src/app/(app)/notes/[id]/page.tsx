"use client";

import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import { useApp } from "@/components/AppShell";
import Bolt from "@/components/Bolt";
import ConversationMenu, { dateLabel } from "@/components/ConversationMenu";
import { MoreIcon } from "@/components/icons";
import { api } from "@/lib/client/supabase";
import { duration, stamp, when } from "@/lib/format";
import { readPieces, seamText, type AudioPiece } from "@/lib/merge";
import { ASSISTANT_NAME, CHEAP_MODEL } from "@/lib/models";
import { explainFailure } from "@/lib/pipeline/explain";
import { STATUS_LABEL } from "@/lib/pipeline/steps";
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
  const [audioUrl, setAudioUrl] = useState("");
  const [message, setMessage] = useState("");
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
  const play = async () => {
    if (!rec.storage_path) return;
    const { data, error } = await db.storage.from("audio").createSignedUrl(rec.storage_path, 3600);
    if (error || !data) setMessage("Could not load the audio.");
    else setAudioUrl(data.signedUrl);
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
            <div>
              {i.text}{" "}
              {i.due_at && <span className="pill">{when(i.due_at)}</span>}
              {!i.due_at && i.said && <span className="pill warn">“{i.said}”</span>}
            </div>
          </div>
        ))}
      </>
    );
  const speakerNames = [...new Set(lines.map((l) => l.speaker))];
  // A merged conversation: its recordings, each with its own audio, and a divider where each begins.
  const pieces = readPieces(rec.merged_from);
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
      <h1 data-testid="note-title">{rec.title ?? "Untitled recording"}</h1>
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

      {tab === "summary" && (
        <>
          {rec.summary ? <p data-testid="note-summary">{rec.summary}</p> : <p className="muted">No summary yet. {waiting}</p>}

          {items.length > 0 && (
            <section className="card">
              {group("To-dos", items.filter((i) => i.type === "todo" && i.state !== "suggested"))}
              {group("Reminders", items.filter((i) => i.type === "reminder" && i.state !== "suggested"))}
              {group("Needs a look", items.filter((i) => i.state === "suggested"))}
            </section>
          )}

          <section className="card">
            {pieces && <MergedAudio pieces={pieces} />}
            {rec.storage_path && !audioUrl && <button className="btn secondary" onClick={play}>Play audio</button>}
            {audioUrl && <audio controls src={audioUrl} style={{ width: "100%" }} />}
            {rec.audio_deleted_at && <p className="small muted">The audio was deleted 30 days after processing. The transcript stays.</p>}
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
            <div className="label">{speakerNames.length > 1 ? `${speakerNames.length} speakers` : "One speaker"}</div>
            {lines.map((l, i) => (
              <div key={l.idx}>
                {pieces && (i === 0 || (lines[i - 1].segment ?? 0) !== (l.segment ?? 0)) && (
                  <div className="seam" data-testid="seam">{seamText(pieces, l.segment ?? 0, dateLabel)}</div>
                )}
                <div id={`u-${l.start_ms}`} style={nearest === l.start_ms ? { background: "var(--warn-soft)", borderRadius: 8, padding: 4 } : undefined}>
                  <span className="spk">Speaker {l.speaker}</span> <span className="small muted">{stamp(l.start_ms)}</span>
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

/**
 * The audio of a merged conversation: one player per recording it was made from, each playing only the
 * stretch that is used (a stretch heard in two recordings plays from the first). The files stay with the
 * originals, so a recording whose audio has been deleted shows that instead.
 */
function MergedAudio({ pieces }: { pieces: AudioPiece[] }) {
  const { db } = useApp();
  const [urls, setUrls] = useState<Record<number, string | null>>({});
  const play = async (i: number) => {
    const { data: row } = await db.from("recordings").select("storage_path").eq("id", pieces[i].recording_id).maybeSingle();
    const path = (row as { storage_path: string | null } | null)?.storage_path;
    if (!path) return setUrls((u) => ({ ...u, [i]: null }));
    const { data } = await db.storage.from("audio").createSignedUrl(path, 3600);
    const p = pieces[i];
    setUrls((u) => ({ ...u, [i]: data ? `${data.signedUrl}#t=${(p.from_ms / 1000).toFixed(1)},${(p.to_ms / 1000).toFixed(1)}` : null }));
  };
  return (
    <>
      <div className="label">Audio, recording by recording</div>
      {pieces.map((p, i) => (
        <div key={i} data-testid="merged-audio">
          <div className="spread">
            <span className="small">{i + 1}. {p.title ?? "Untitled recording"} <span className="muted">· {dateLabel(p.started_at)}</span></span>
            {urls[i] === undefined && <button className="btn small secondary" onClick={() => play(i)}>Play</button>}
          </div>
          {urls[i] === null && <p className="small muted">This recording&apos;s audio is no longer kept.</p>}
          {urls[i] && <audio controls src={urls[i]!} style={{ width: "100%" }} />}
        </div>
      ))}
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
