"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppShell";
import { dateLabel } from "@/components/ConversationMenu";
import { api } from "@/lib/client/supabase";
import { duration } from "@/lib/format";
import { UpIcon } from "@/components/icons";
import LoadProblem from "@/components/LoadProblem";
import { InnerTop } from "@/components/ScreenTop";
import { MAX_MERGE, type AudioPiece, type PlanSegment } from "@/lib/merge";

type Candidate = { id: string; title: string | null; started_at: string; duration_ms: number | null };
type Preview = {
  order: string[]; segments: PlanSegment[]; pieces: AudioPiece[]; warnings: string[];
  duration_ms: number; speakers: number; lines: number; databaseReady: boolean; names?: Record<string, Record<string, string>>;
};

const nameOf = (r: { title: string | null }) => r.title ?? "Untitled recording";
const length = (ms: number | null) => (ms ? duration(ms / 1000) : "");

function seamLine(s: PlanSegment): string {
  if (s.seam.kind === "first") return "First";
  if (s.seam.kind === "gap") {
    if (s.seam.gap_ms === null) return "After the one above";
    const min = Math.round(s.seam.gap_ms / 60000);
    return min < 1 ? "Straight after the one above" : `${duration(s.seam.gap_ms / 1000)} after the one above`;
  }
  if (s.seam.contained) return "All of it is already in the one above";
  const lines = s.seam.dropped;
  return `Overlaps the one above${s.seam.by === "clock" ? " by a moment" : ""} · ${lines} shared line${lines === 1 ? "" : "s"} kept once`;
}

/**
 * Merging conversations: pick the ones to put together, then check the preview (order, where each joins
 * the one before it, who is who) before merging. The server works the plan out again when merging.
 */
function Merge() {
  const { db, trash } = useApp();
  const router = useRouter();
  const base = useSearchParams().get("with");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<string[]>(base ? [base] : []);
  const [order, setOrder] = useState<string[] | undefined>(undefined);
  const [speakers, setSpeakers] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<Preview | null>(null);
  const [step, setStep] = useState<"pick" | "preview">("pick");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const [unread, setUnread] = useState(false);

  const read = useCallback(async () => {
    let q = db.from("recordings").select("id, title, started_at, duration_ms").eq("is_test", false).eq("status", "ready");
    if (trash) q = q.is("deleted_at", null);
    const { data, error } = await q.order("started_at", { ascending: false }).limit(200);
    setUnread(Boolean(error));
    if (!error) setCandidates((data as Candidate[]) ?? []);
  }, [db, trash]);
  useEffect(() => {
    let live = true;
    (async () => { if (live) await read(); })();
    return () => { live = false; };
  }, [read]);

  const load = useCallback(async (next: { order?: string[]; speakers: Record<string, string> }) => {
    setBusy(true);
    setProblem("");
    const res = await api<Preview & { error?: string; message?: string }>("/api/recordings/merge", { ids: picked, order: next.order, speakers: next.speakers }).catch(() => null);
    setBusy(false);
    if (!res) return setProblem("No connection. Try again.");
    if (res.status !== 200) {
      setProblem(res.data.message ?? (res.data.error === "not_ready" ? "One of these is still being processed or is in Trash." : `Could not preview the merge (${res.data.error ?? res.status}).`));
      return;
    }
    setPlan(res.data);
    setOrder(res.data.order);
    setStep("preview");
  }, [picked]);

  if (!candidates) return <><InnerTop back={() => router.back()} title="Merge" />{unread && <LoadProblem what="your conversations" onRetry={read} />}</>;
  const baseRow = candidates.find((c) => c.id === base);
  const anchor = Date.parse(baseRow?.started_at ?? candidates[0]?.started_at ?? "1970-01-01T00:00:00Z");
  // The likeliest partners first: the conversations recorded closest in time.
  const others = candidates.filter((c) => c.id !== base).sort((a, b) => Math.abs(Date.parse(a.started_at) - anchor) - Math.abs(Date.parse(b.started_at) - anchor));
  const full = picked.length >= MAX_MERGE;

  if (step === "pick") {
    return (
      <>
        <InnerTop back={() => router.back()} title="Merge" />
        {baseRow && (
          <section className="card" style={{ gap: 2 }}>
            <b>{nameOf(baseRow)}</b>
            <div className="small muted">{dateLabel(baseRow.started_at)}{baseRow.duration_ms ? ` · ${length(baseRow.duration_ms)}` : ""}</div>
          </section>
        )}
        <section className="section">
          <h2>{baseRow ? "With" : "Conversations"}</h2>
          {others.length === 0 && <p className="muted">No other conversations</p>}
          {others.length > 0 && <div className="group">{others.map((c) => {
            const on = picked.includes(c.id);
            return (
              <label className="item" key={c.id} data-testid="merge-candidate">
                <input type="checkbox" checked={on} disabled={!on && full} onChange={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))} aria-label={`Merge ${nameOf(c)}`} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>{nameOf(c)}</div>
                  <div className="small muted">{dateLabel(c.started_at)}{c.duration_ms ? ` · ${length(c.duration_ms)}` : ""}</div>
                </div>
              </label>
            );
          })}</div>}
        </section>
        {problem && <div className="banner">{problem}</div>}
        <button className="btn" disabled={picked.length < 2 || busy} onClick={() => { setOrder(undefined); setSpeakers({}); void load({ speakers: {} }); }} data-testid="merge-preview">
          {busy ? "Comparing…" : "Next"}
        </button>
      </>
    );
  }

  const segs = plan!.segments;
  const move = (i: number, by: -1 | 1) => {
    const next = [...(order ?? plan!.order)];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    void load({ order: next, speakers });
  };
  const match = (segId: string, label: string, as: string) => {
    const next = { ...speakers };
    if (as) next[`${segId}:${label}`] = as;
    else delete next[`${segId}:${label}`];
    setSpeakers(next);
    void load({ order, speakers: next });
  };
  const commit = async () => {
    setBusy(true);
    setProblem("");
    const res = await api<{ id?: string; error?: string; message?: string }>("/api/recordings/merge", { ids: picked, order, speakers, commit: true }).catch(() => null);
    setBusy(false);
    if (!res) return setProblem("No connection. Check Notes before trying again: the merge may have gone through.");
    if (res.status === 200 && res.data.id) return router.push(`/notes/${res.data.id}`);
    setProblem(res.data.error === "database_update_needed"
      ? "The database needs its update before conversations can be merged."
      : res.data.message ?? `Could not merge (${res.data.error ?? res.status}). Nothing was changed.`);
  };

  return (
    <>
      <InnerTop back={() => setStep("pick")} title={`Merge ${segs.length}`} />
      <p className="small muted" data-testid="merge-summary">
        {duration(plan!.duration_ms / 1000)} · {plan!.lines} lines · {plan!.speakers} speaker{plan!.speakers === 1 ? "" : "s"}
      </p>
      {plan!.warnings.map((w) => <div className="banner" key={w} data-testid="merge-warning">{w}</div>)}

      {segs.map((s, i) => {
        // Earlier speakers this recording's speakers can be matched to.
        const earlier = [...new Set(segs.slice(0, i).flatMap((x) => x.speakers.map((p) => p.as)))];
        return (
          <section className="card" key={s.id} data-testid="merge-segment">
            <div className="spread">
              <div style={{ minWidth: 0 }}>
                <div><b>{i + 1}. {nameOf(s)}</b></div>
                <div className="small muted">{dateLabel(s.started_at)}{s.duration_ms ? ` · ${length(s.duration_ms)}` : ""}</div>
              </div>
              <span className="row">
                <button className="icon-btn" style={{ background: "var(--panel)" }} disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${nameOf(s)} up`}><UpIcon /></button>
                <button className="icon-btn" style={{ background: "var(--panel)", transform: "scaleY(-1)" }} disabled={busy || i === segs.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${nameOf(s)} down`}><UpIcon /></button>
              </span>
            </div>
            {i > 0 && <div className={`small ${s.seam.kind === "overlap" ? "" : "muted"}`} data-testid="merge-seam">{seamLine(s)}</div>}
            {i > 0 && s.speakers.length > 0 && (
              <>
                <div className="label">Who is who</div>
                {s.speakers.map((p) => {
                  const chosen = speakers[`${s.id}:${p.label}`] ?? "";
                  return (
                    <div key={p.label} data-testid="merge-speaker">
                      <div className="spread">
                        <span>{plan!.names?.[s.id]?.[p.label] ?? `Speaker ${p.label}`}</span>
                        <select className="select" value={chosen} disabled={busy} onChange={(e) => match(s.id, p.label, e.target.value)} aria-label={`Speaker ${p.label} in ${nameOf(s)}`}>
                          <option value="">{chosen ? "Someone new" : `Someone new (${p.as})`}</option>
                          {earlier.map((a) => <option key={a} value={a}>Same as Speaker {a}</option>)}
                        </select>
                      </div>
                      {p.samples.map((t, k) => <div className="small muted" key={k}>“{t}”</div>)}
                    </div>
                  );
                })}
              </>
            )}
            {i === 0 && s.speakers.length > 0 && (
              <div className="small muted">Speakers {s.speakers.map((p) => p.as).join(", ")}: {s.speakers.map((p) => `“${p.samples[0] ?? ""}”`).slice(0, 2).join(" ")}</div>
            )}
          </section>
        );
      })}

      {!plan!.databaseReady && <div className="banner" data-testid="merge-db">The database needs its update before conversations can be merged</div>}
      {problem && <div className="banner">{problem}</div>}
      <button className="btn" disabled={busy || !plan!.databaseReady} onClick={commit} data-testid="merge-commit">{busy ? "Merging…" : "Merge"}</button>
    </>
  );
}

export default function MergePage() {
  return <Suspense><Merge /></Suspense>;
}
