"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { deleteRecording, restoreRecording } from "@/lib/client/recordings";
import { api } from "@/lib/client/supabase";
import { dayName, duration, time } from "@/lib/format";
import { statusLabel } from "@/lib/pipeline/steps";
import type { Folder } from "@/lib/types";
import { useApp } from "./AppShell";
import ConversationMenu, { type ConversationRow } from "./ConversationMenu";
import SectionHead from "./SectionHead";
import SwipeToDelete from "./SwipeToDelete";

export type { ConversationRow } from "./ConversationMenu";
export const CONVERSATION_COLUMNS = "id, title, summary, started_at, duration_ms, status, failed_step, part, storage_path, speakers";

/** A row that is not a conversation yet, such as a recording still on this phone, placed among them by its time. */
export type ExtraRow = { key: string; startedAt: string; row: React.ReactNode };

/**
 * Conversations, grouped by day. Swipe a row left to delete it; press and hold it for a closer look at it
 * (when, how long, how many speakers, its summary) with Share, Copy, Move to folder, Export and Delete beneath.
 */
export default function ConversationList({ rows, extra = [], showFolder = true, partial = false, onChanged }: { rows: ConversationRow[]; extra?: ExtraRow[]; /** False inside a folder, where naming the folder on every row says nothing. */ showFolder?: boolean; /** True when older ones were left out, so the last day shown may hold more and its count is not given. */ partial?: boolean; onChanged: () => void | Promise<void> }) {
  const { db, trash, folders, notify } = useApp();
  const [folderList, setFolderList] = useState<Folder[]>([]);
  // Goes up when the menu may have made or renamed a folder, so the names shown on rows are read again.
  const [folderTick, setFolderTick] = useState(0);
  const [open, setOpen] = useState<ConversationRow | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  useEffect(() => {
    if (!folders) return;
    let live = true;
    db.from("folders").select("id, name, created_at").order("name").then(({ data }) => { if (live) setFolderList((data as Folder[]) ?? []); });
    return () => { live = false; };
  }, [db, folders, folderTick]);

  const remove = async (r: ConversationRow) => {
    const failed = await deleteRecording(db, r, trash);
    if (failed) notify(`Could not delete it: ${failed}`);
    else if (trash) notify("Moved to Trash", async () => { await restoreRecording(db, r.id); await onChanged(); });
    else notify("Deleted");
    await onChanged();
  };
  const retry = async (r: ConversationRow) => {
    setRetrying(r.id);
    const res = await api<{ error?: string }>(`/api/recordings/${r.id}/action`, { action: "retry" }).catch(() => null);
    if (res?.status !== 200) notify(`Could not try again: ${res?.data.error ?? "no connection"}`);
    await onChanged();
    setRetrying(null);
  };

  const folderLabel = (id: string | null | undefined) => (showFolder && id ? folderList.find((f) => f.id === id)?.name : undefined);

  const conversation = (r: ConversationRow) => {
    const busy = r.status !== "ready" && r.status !== "failed";
    const inFolder = folderLabel(r.folder_id);
    const title = r.title ?? (busy ? "New recording" : "Untitled recording");
    return (
      <SwipeToDelete key={r.id} label={r.title ?? "recording"} onLongPress={() => setOpen(r)} onDelete={() => remove(r)}>
        <div className="with-action">
          <Link className="item list-link" href={`/notes/${r.id}`} data-testid="note" draggable={false}>
            <span className="item-title">{title}{r.part > 1 ? ` (part ${r.part})` : ""}</span>
            <span className="small muted one-line">
              {time(r.started_at)}
              {r.duration_ms ? ` · ${duration(r.duration_ms / 1000)}` : ""}
              {inFolder ? <> · <span data-testid="row-folder">{inFolder}</span></> : null}
            </span>
            {r.status !== "ready"
              ? <span className={`state${r.status === "failed" ? " failed" : ""}`} data-testid="upload-status">{statusLabel(r)}</span>
              : r.summary && <span className="small muted two-line">{r.summary}</span>}
          </Link>
          {r.status === "failed" && <button className="btn small secondary" disabled={retrying === r.id} onClick={() => void retry(r)} data-testid="retry">{retrying === r.id ? "Retrying…" : "Retry"}</button>}
        </div>
      </SwipeToDelete>
    );
  };

  const all = [...extra, ...rows.map((r) => ({ key: r.id, startedAt: r.started_at, row: conversation(r) }))]
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  const days: { name: string; rows: ExtraRow[] }[] = [];
  for (const x of all) {
    const name = dayName(x.startedAt);
    if (days.at(-1)?.name === name) days.at(-1)!.rows.push(x);
    else days.push({ name, rows: [x] });
  }

  return (
    <>
      {days.map((d, i) => (
        <section className="section" key={d.name}>
          <SectionHead title={d.name}>{partial && i === days.length - 1 ? null : `${d.rows.length} note${d.rows.length === 1 ? "" : "s"}`}</SectionHead>
          <div className="group">{d.rows.map((x) => x.row)}</div>
        </section>
      ))}
      {open && (
        <ConversationMenu
          row={open}
          onClose={() => setOpen(null)}
          onChanged={async () => { setFolderTick((n) => n + 1); await onChanged(); }}
        />
      )}
    </>
  );
}
