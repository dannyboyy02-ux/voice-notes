"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/lib/client/use-live";
import AddConversations from "@/components/AddConversations";
import { useApp } from "@/components/AppShell";
import ConversationList, { CONVERSATION_COLUMNS, type ConversationRow } from "@/components/ConversationList";
import { ImportIcon, MoreIcon, SearchIcon } from "@/components/icons";
import ImportButton from "@/components/ImportButton";
import { useRecorder } from "@/components/RecorderProvider";
import LoadProblem from "@/components/LoadProblem";
import { InnerTop } from "@/components/ScreenTop";
import SearchScreen from "@/components/SearchScreen";
import { useEscape } from "@/lib/client/use-escape";
import type { Folder } from "@/lib/types";

/** The address of the notes that are in no folder: /folders/none. It has no name to change and nothing to add or delete. */
const NONE = "none";
/** The most conversations a folder lists. */
const MOST = 200;

/**
 * One folder. Along the top: back, the folder's name, then search (this folder only), import (the file
 * is filed here) and three dots for Add conversations, Rename folder and Delete folder.
 */
export default function FolderPage() {
  const { db, trash, notify } = useApp();
  const { changed } = useRecorder();
  const { id } = useParams<{ id: string }>();
  const unfiled = id === NONE;
  const router = useRouter();
  const [folder, setFolder] = useState<Folder | null | undefined>(undefined);
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [unread, setUnread] = useState(false);
  const [panel, setPanel] = useState<"menu" | "add" | "search" | null>(null);
  useEscape(useCallback(() => setPanel(null), []));

  const load = useCallback(async () => {
    let q = db.from("recordings").select(`${CONVERSATION_COLUMNS}, folder_id`).eq("is_test", false);
    q = unfiled ? q.is("folder_id", null) : q.eq("folder_id", id);
    if (trash) q = q.is("deleted_at", null);
    const [f, r] = await Promise.all([
      unfiled ? { data: { id: NONE, name: "Not in a folder", created_at: "" }, error: null } : db.from("folders").select("id, name, created_at").eq("id", id).maybeSingle(),
      q.order("started_at", { ascending: false }).limit(MOST),
    ]);
    setUnread(Boolean(f.error || r.error));
    if (f.error || r.error) return;
    setFolder((f.data as Folder) ?? null);
    setRows((r.data as unknown as ConversationRow[]) ?? []);
  }, [db, trash, id, unfiled]);
  // Reloads on open and whenever an upload (an import made here, say) finishes.
  useEffect(() => {
    let live = true;
    (async () => { if (live) await load(); })();
    return () => { live = false; };
  }, [load, changed]);

  // While something here is still being transcribed, keep its status fresh.
  const busy = rows.some((r) => r.status !== "ready" && r.status !== "failed");
  useLive(load, busy ? 3000 : null);

  const back = { href: "/folders", name: "folders" };
  const failed = unread && <LoadProblem what="this folder" onRetry={load} />;
  if (folder === undefined) return <><InnerTop back={back} />{failed}</>;
  if (folder === null) return <><InnerTop back={back} /><p className="muted">This folder was not found</p></>;

  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = (renaming ?? "").trim();
    if (!clean) return;
    const { error } = await db.from("folders").update({ name: clean }).eq("id", id);
    if (error) return setProblem(`Could not rename: ${error.message}`);
    setRenaming(null);
    await load();
  };
  const remove = async () => {
    setPanel(null);
    if (!confirm(`Delete the folder "${folder.name}"? Its ${rows.length} conversation${rows.length === 1 ? "" : "s"} are kept.`)) return;
    const { error } = await db.from("folders").delete().eq("id", id);
    if (error) return setProblem(`Could not delete the folder: ${error.message}`);
    router.push("/folders");
  };

  return (
    <>
      <InnerTop back={back} title={folder.name}>
          <button className="icon-btn" onClick={() => setPanel("search")} aria-label="Search this folder" data-testid="search-button"><SearchIcon /></button>
          {!unfiled && <ImportButton folderId={folder.id} onMessage={(text) => notify(text)}><ImportIcon /></ImportButton>}
          {!unfiled && <button className="icon-btn" onClick={() => setPanel("menu")} aria-label="Folder options" aria-haspopup="dialog" data-testid="folder-options"><MoreIcon /></button>}
      </InnerTop>
      {failed}
      {problem && <div className="banner">{problem}</div>}
      {renaming !== null && (
        <form className="row" onSubmit={rename}>
          <input className="input" maxLength={60} value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Folder name" autoFocus />
          <button className="btn" disabled={!renaming.trim()}>Save</button>
          <button type="button" className="btn secondary" onClick={() => setRenaming(null)}>Cancel</button>
        </form>
      )}
      {rows.length === 0
        ? (unfiled ? <p className="muted">None</p> : <button className="btn secondary" onClick={() => setPanel("add")}>Add Conversations</button>)
        : <ConversationList rows={rows} showFolder={false} partial={rows.length >= MOST} onChanged={load} />}

      {panel === "menu" && (
        <div className="sheet-back" onClick={() => setPanel(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label={`Options for the folder ${folder.name}`} onClick={(e) => e.stopPropagation()} data-testid="folder-menu">
            <div className="sheet-title">
              <b className="two-line">{folder.name}</b>
              <span className="small muted">{rows.length} conversation{rows.length === 1 ? "" : "s"}</span>
            </div>
            <div className="group">
              <button className="line" onClick={() => setPanel("add")}><span>Add conversations</span></button>
              <button className="line" onClick={() => { setPanel(null); setProblem(""); setRenaming(folder.name); }}><span>Rename folder</span></button>
              <button className="line danger" onClick={remove}><span>Delete folder</span></button>
            </div>
            <button className="btn secondary" onClick={() => setPanel(null)}>Close</button>
          </div>
        </div>
      )}
      {panel === "add" && <AddConversations folder={folder} onClose={() => setPanel(null)} onAdded={load} />}
      {panel === "search" && <SearchScreen folder={{ id: folder.id, name: folder.name, recordingIds: rows.map((r) => r.id) }} onClose={() => setPanel(null)} />}
    </>
  );
}
