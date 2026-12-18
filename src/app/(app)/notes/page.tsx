"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppShell";
import ConversationList, { CONVERSATION_COLUMNS } from "@/components/ConversationList";
import type { ConversationRow } from "@/components/ConversationMenu";
import HomeHeader from "@/components/HomeHeader";
import { useRecorder } from "@/components/RecorderProvider";
import { useLive } from "@/lib/client/use-live";

const PAGE = 100;

export default function NotesPage() {
  const { db, trash, folders, merging } = useApp();
  const { changed } = useRecorder();
  const [recordings, setRecordings] = useState<ConversationRow[] | null>(null);
  const [problem, setProblem] = useState(false);
  // Conversations are shown 100 at a time; "Show more" adds the next 100.
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    // Only the columns the list shows: not the transcript index, costs or error text of every recording.
    let q = db.from("recordings").select(`${CONVERSATION_COLUMNS}${folders ? ", folder_id" : ""}${merging ? ", merged_from" : ""}`).eq("is_test", false);
    if (trash) q = q.is("deleted_at", null);
    const { data, error } = await q.order("started_at", { ascending: false }).limit(shown);
    // A failed load (offline, signed out) keeps what was on screen and says so, rather than claiming there is nothing.
    setProblem(Boolean(error));
    if (!error) setRecordings((data as unknown as ConversationRow[]) ?? []);
    else setRecordings((r) => r ?? []);
  }, [db, trash, folders, merging, shown]);
  // Reloads on open and whenever an upload (a recording or an import) finishes.
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load, changed]);

  // While something is still being transcribed, keep its status fresh; and refresh on coming back to the app.
  const busy = recordings?.some((r) => r.status !== "ready" && r.status !== "failed") ?? false;
  useLive(load, busy ? 3000 : null);

  return (
    <>
      <HomeHeader />
      {problem && (
        <div className="banner rec" role="status" data-testid="load-problem">
          <span>Could not load your conversations. Check the connection.</span>
          <button className="btn small" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!recordings ? (
        <p className="muted">Loading…</p>
      ) : recordings.length === 0 ? (
        problem ? null :
        <p className="muted">No recordings yet.</p>
      ) : (
        <section className="card">
          <ConversationList rows={recordings} testid="note" onChanged={load} />
          {recordings.length >= shown && (
            <button className="btn secondary" onClick={() => setShown((n) => n + PAGE)} data-testid="show-more">Show more</button>
          )}
        </section>
      )}
    </>
  );
}
