"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { deleteRecording, restoreRecording } from "@/lib/client/recordings";
import { exportFileName, shareText, transcriptText, type ExportHead, type ExportLine } from "@/lib/export";
import { dateTime, duration } from "@/lib/format";
import { statusLabel } from "@/lib/pipeline/steps";
import type { Folder, Recording } from "@/lib/types";
import { useEscape } from "@/lib/client/use-escape";
import { readNames } from "@/lib/speakers";
import { useApp } from "./AppShell";
import { CheckIcon, ChevronIcon } from "./icons";

export type ConversationRow = Pick<Recording, "id" | "title" | "summary" | "started_at" | "duration_ms" | "status" | "failed_step" | "part" | "storage_path"> & { speakers?: number | null; folder_id?: string | null; merged_from?: unknown };

export const dateLabel = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * What can be done with one conversation: Share, Copy transcript, Move to folder, Export and Delete.
 * It rises from the foot of the screen. Opened by pressing and holding a row in a list (where it starts
 * with a card about the conversation), or from the three dots on the conversation's own screen.
 */
export default function ConversationMenu({ row, peek = true, onClose, onChanged, onDeleted }: {
  row: ConversationRow;
  /** The card saying what the conversation is. Left out on the conversation's own screen, which already says it. */
  peek?: boolean;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  /** Called after the conversation is deleted, in place of onChanged, by a screen that must then leave. */
  onDeleted?: () => void;
}) {
  const { db, trash, folders, names, notify } = useApp();
  const router = useRouter();
  useEscape(onClose);
  const [folderList, setFolderList] = useState<Folder[]>([]);
  const [view, setView] = useState<"menu" | "move">("menu");
  const [message, setMessage] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  // Something the phone refused because too long had passed since the tap: one more tap finishes it.
  const [pending, setPending] = useState<{ label: string; run: () => Promise<void>; done?: string } | null>(null);

  useEffect(() => {
    if (!folders) return;
    let live = true;
    db.from("folders").select("id, name, created_at").order("name").then(({ data }) => { if (live) setFolderList((data as Folder[]) ?? []); });
    return () => { live = false; };
  }, [db, folders]);

  const folderName = (id: string | null | undefined) => (id ? folderList.find((f) => f.id === id)?.name : undefined);

  /** Runs something that needs the phone's share sheet or clipboard. A cancel is not an error. */
  const deliver = async (label: string, run: () => Promise<void>, done?: string) => {
    try {
      await run();
      setPending(null);
      if (done) setMessage(done);
    } catch (e) {
      const name = (e as Error).name;
      if (name === "AbortError") return;
      if (name === "NotAllowedError") setPending({ label, run, done });
      else setMessage(`Could not ${label.toLowerCase()}: ${(e as Error).message}`);
    }
  };

  const head = async (): Promise<ExportHead> => {
    const [{ data }, named] = await Promise.all([
      db.from("items").select("text, state, due_at").eq("recording_id", row.id).in("state", ["suggested", "active", "done"]).order("created_at"),
      names ? db.from("recordings").select("speaker_names").eq("id", row.id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const items = ((data as { text: string; state: string; due_at: string | null }[]) ?? []).map((i) => ({ text: i.text, done: i.state === "done", due: i.due_at ? dateLabel(i.due_at) : null }));
    return { title: row.title, dateLabel: dateLabel(row.started_at), summary: row.summary, items, names: readNames((named.data as { speaker_names?: unknown } | null)?.speaker_names) };
  };
  const transcript = async (): Promise<{ h: ExportHead; text: string }> => {
    const [h, lines] = await Promise.all([head(), db.from("utterances").select("speaker, start_ms, text").eq("recording_id", row.id).order("idx")]);
    return { h, text: transcriptText(h, (lines.data as ExportLine[]) ?? []) };
  };

  const share = async () => {
    setBusy(true);
    const h = await head();
    setBusy(false);
    const text = shareText(h);
    if (typeof navigator.share === "function") return deliver("Share", () => navigator.share({ title: h.title ?? "Recording", text }));
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Summary copied");
    } catch {
      setMessage("Could not share or copy it here");
    }
  };

  const copyTranscript = async () => {
    setBusy(true);
    const { text } = await transcript();
    setBusy(false);
    // Fetching the transcript takes a moment, and a phone may then want a fresh tap before it lets anything be copied.
    return deliver("Copy", () => navigator.clipboard.writeText(text), "Transcript copied");
  };

  const exportTranscript = async () => {
    setBusy(true);
    const { text } = await transcript();
    setBusy(false);
    const name = exportFileName(row.title, "txt");
    const blob = new Blob([text], { type: "text/plain" });
    const file = new File([blob], name, { type: "text/plain" });
    // On a phone the share sheet is how a file reaches Files, Mail or another app. Elsewhere it downloads.
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      return deliver("Export", () => navigator.share({ files: [file], title: name }));
    }
    saveBlob(blob, name);
    setMessage(`Saved ${name}`);
  };

  const exportAudio = async () => {
    if (!row.storage_path) return;
    setBusy(true);
    const name = exportFileName(row.title, row.storage_path.split(".").pop() ?? "m4a");
    const { data, error } = await db.storage.from("audio").createSignedUrl(row.storage_path, 300, { download: name });
    setBusy(false);
    if (error || !data) return setMessage("Could not load the audio.");
    const a = document.createElement("a");
    a.href = data.signedUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setMessage("Downloading the audio");
  };

  const move = async (folderId: string | null, name = folderName(folderId)) => {
    setBusy(true);
    const { error } = await db.from("recordings").update({ folder_id: folderId }).eq("id", row.id);
    setBusy(false);
    if (error) return setMessage(`Could not move it: ${error.message}`);
    notify(folderId ? `Moved to ${name}` : "Removed from the folder");
    onClose();
    await onChanged();
  };

  const createAndMove = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    const { data, error } = await db.from("folders").insert({ name }).select("id, name, created_at").single();
    setBusy(false);
    if (error || !data) return setMessage(`Could not create the folder: ${error?.message ?? "no reply"}`);
    await move((data as Folder).id, (data as Folder).name);
  };

  const remove = async () => {
    const failed = await deleteRecording(db, row, trash);
    if (failed) return setMessage(`Could not delete: ${failed}`);
    if (trash) notify("Moved to Trash", async () => { await restoreRecording(db, row.id); await onChanged(); });
    onClose();
    if (onDeleted) onDeleted();
    else await onChanged();
  };

  const title = row.title ?? "Untitled recording";

  return (
    <div className="sheet-back" onClick={onClose} data-testid="sheet-back">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`Options for ${row.title ?? "recording"}`} onClick={(e) => e.stopPropagation()} data-testid="sheet">
        {peek ? (
          <div className="card peek" data-testid="peek">
            <b className="two-line">{title}{row.part > 1 ? ` (part ${row.part})` : ""}</b>
            <span className="small muted one-line">
              {dateTime(row.started_at)}
              {row.duration_ms ? ` · ${duration(row.duration_ms / 1000)}` : ""}
              {row.speakers ? ` · ${row.speakers} speaker${row.speakers === 1 ? "" : "s"}` : ""}
            </span>
            {row.summary ? (
              <p className="small peek-summary">{row.summary}</p>
            ) : (
              <p className="small muted">{row.status === "ready" ? "No summary" : statusLabel(row)}</p>
            )}
          </div>
        ) : (
          <div className="sheet-title"><b className="two-line">{title}</b></div>
        )}
        {message && <div className="banner" data-testid="sheet-message">{message}</div>}
        {pending ? (
          <button className="btn" onClick={() => deliver(pending.label, pending.run, pending.done)}>{pending.label} Now</button>
        ) : view === "menu" ? (
          <div className="group">
            <button className="line" disabled={busy} onClick={share}><span>Share summary</span></button>
            <button className="line" disabled={busy} onClick={copyTranscript}><span>Copy transcript</span></button>
            <button className="line" disabled={busy} onClick={() => { setMessage(""); setView("move"); }}><span>Move to folder</span><span className="value long"><span className="one-line">{folderName(row.folder_id)}</span><ChevronIcon /></span></button>
            <button className="line" disabled={busy || row.status !== "ready"} onClick={() => router.push(`/merge?with=${row.id}`)} data-testid="merge-with">
              <span>Merge</span><span className="value"><ChevronIcon /></span>
            </button>
            <button className="line" disabled={busy} onClick={exportTranscript}><span>Export transcript</span></button>
            <button className="line" disabled={busy || !row.storage_path} onClick={exportAudio}><span>Export audio</span><span className="value">{row.storage_path ? "" : row.merged_from ? "Merged" : "No longer kept"}</span></button>
            <button className="line danger" disabled={busy} onClick={remove}><span>{trash ? "Move to Trash" : "Delete"}</span></button>
          </div>
        ) : !folders ? (
          <div className="banner">Folders need the database update</div>
        ) : (
          <>
            {(folderList.length > 0 || row.folder_id) && <div className="group" data-testid="folder-choices">
              {folderList.map((f) => (
                <button className="line" key={f.id} disabled={busy} onClick={() => move(f.id)}>
                  <span>{f.name}</span>{row.folder_id === f.id && <CheckIcon />}
                </button>
              ))}
              {row.folder_id && <button className="line" disabled={busy} onClick={() => move(null)}><span>Remove from folder</span></button>}
            </div>}
            <form className="row" onSubmit={(e) => { e.preventDefault(); void createAndMove(); }}>
              <input className="input" placeholder="New folder" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New folder name" />
              <button className="btn" disabled={busy || !newName.trim()}>Create</button>
            </form>
          </>
        )}
        <button className="btn secondary" onClick={view === "move" && !pending ? () => { setView("menu"); setMessage(""); } : onClose}>{view === "move" && !pending ? "Back" : "Close"}</button>
      </div>
    </div>
  );
}
