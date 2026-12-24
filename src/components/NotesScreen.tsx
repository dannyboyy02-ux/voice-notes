"use client";

import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import { megabytes, time } from "@/lib/format";
import { deleteSession, patchSession, type LocalSession } from "@/lib/recorder/store";
import { recordingElsewhere } from "@/lib/recorder/tabs";
import { useApp } from "./AppShell";
import ConversationList, { CONVERSATION_COLUMNS, type ConversationRow, type ExtraRow } from "./ConversationList";
import { ImportIcon, SearchIcon } from "./icons";
import ImportButton from "./ImportButton";
import { useRecorder } from "./RecorderProvider";
import ScreenTop from "./ScreenTop";
import SearchScreen from "./SearchScreen";
import SwipeToDelete from "./SwipeToDelete";

const PAGE = 100;

/** Notes, where the app opens: every conversation by day, and among them any recording still on this phone. */
export default function NotesScreen() {
  const { db, trash, folders, merging, notify } = useApp();
  const { changed, local, progress, engaged, elsewhere, upload, refreshLocal } = useRecorder();
  const [recordings, setRecordings] = useState<ConversationRow[] | null>(null);
  const [problem, setProblem] = useState(false);
  const [searching, setSearching] = useState(false);
  // Conversations are shown 100 at a time; "Show More" adds the next 100.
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

  const recover = async (s: LocalSession) => {
    // Checked again at the tap: taking a recording that is still running would lose the rest of it.
    if (await recordingElsewhere()) return refreshLocal();
    await patchSession(s.id, { state: "stopped", durationMs: Math.max(0, s.lastChunkAt - new Date(s.startedAt).getTime()) });
    await refreshLocal();
    void upload(s.id);
  };
  const discard = async (s: LocalSession) => {
    if (!confirm("Delete this recording? It has not been uploaded.")) return;
    await deleteSession(s.id);
    await refreshLocal();
  };

  // "Unfinished" means left over from an earlier launch, never the recording that is in progress or still saving, here or in another tab.
  const orphans = local.filter((s) => s.state === "recording" && !engaged && elsewhere === false);
  const pending = local.filter((s) => s.state !== "recording");
  const onPhone = (s: LocalSession): ExtraRow => {
    const orphan = s.state === "recording";
    const failed = s.note?.startsWith("Upload did not finish");
    const name = s.note?.startsWith("Imported: ") ? s.note.slice(10) : orphan ? "Unfinished recording" : "New recording";
    return {
      key: s.id,
      startedAt: s.startedAt,
      row: (
        <SwipeToDelete key={s.id} label={name} onDelete={() => discard(s)}>
          <div className="with-action" data-testid={orphan ? "recover" : "local-session"}>
            <div className="item list-link">
              <span className="item-title">{name}{s.part > 1 ? ` (part ${s.part})` : ""}</span>
              <span className="small muted">{time(s.startedAt)} · {megabytes(s.bytes)}</span>
              {!orphan && (
                <span className={`state${failed ? " failed" : ""}`}>
                  {s.state === "uploading" ? `Uploading ${Math.round((progress[s.id] ?? 0) * 100)}%` : failed ? s.note : "Waiting to upload"}
                </span>
              )}
            </div>
            {orphan ? <button className="btn small" onClick={() => void recover(s)}>Recover</button>
              : s.state === "stopped" && <button className="btn small secondary" onClick={() => void upload(s.id)}>{failed ? "Retry" : "Upload"}</button>}
          </div>
        </SwipeToDelete>
      ),
    };
  };
  const extra = [...orphans, ...pending].map(onPhone);
  // A recording whose upload is just finishing is in both places for a moment: shown once.
  const ids = new Set(extra.map((x) => x.key));
  const rows = (recordings ?? []).filter((r) => !ids.has(r.id));

  return (
    <>
      <ScreenTop title="Notes">
        <button className="icon-btn" onClick={() => setSearching(true)} aria-label="Search" data-testid="search-button"><SearchIcon /></button>
        <ImportButton onMessage={(text) => notify(text)}><ImportIcon /></ImportButton>
      </ScreenTop>
      {problem && (
        <div className="banner" role="status" data-testid="load-problem">
          <span>Could not load your notes</span>
          <button className="btn small secondary" onClick={() => void load()}>Try Again</button>
        </div>
      )}
      <ConversationList rows={rows} extra={extra} partial={(recordings?.length ?? 0) >= shown} onChanged={load} />
      {recordings && !problem && rows.length + extra.length === 0 && <p className="muted">No notes yet</p>}
      {(recordings?.length ?? 0) >= shown && (
        <button className="btn secondary" onClick={() => setShown((n) => n + PAGE)} data-testid="show-more">Show More</button>
      )}
      {searching && <SearchScreen onClose={() => setSearching(false)} />}
    </>
  );
}
