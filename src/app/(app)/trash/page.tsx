"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppShell";
import LoadProblem from "@/components/LoadProblem";
import { InnerTop } from "@/components/ScreenTop";
import { eraseRecording, restoreRecording } from "@/lib/client/recordings";

type Trashed = { id: string; title: string | null; started_at: string; deleted_at: string; storage_path: string | null; merged_into?: string | null };
const KEEP_DAYS = 30;

export default function TrashPage() {
  const { db, trash, merging, notify } = useApp();
  const [list, setList] = useState<Trashed[] | null>(null);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(0);

  const [unread, setUnread] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await db.from("recordings").select(`id, title, started_at, deleted_at, storage_path${merging ? ", merged_into" : ""}`)
      .not("deleted_at", "is", null).eq("is_test", false).order("deleted_at", { ascending: false });
    setUnread(Boolean(error));
    if (error) return;
    setList((data as unknown as Trashed[]) ?? []);
    setNow(Date.now());
  }, [db, merging]);
  useEffect(() => {
    let live = true;
    (async () => { if (live && trash) await load(); })();
    return () => { live = false; };
  }, [load, trash]);

  const drop = (id: string) => setList((l) => l?.filter((x) => x.id !== id) ?? null);
  const daysLeft = (deletedAt: string) => Math.max(0, KEEP_DAYS - Math.floor((now - new Date(deletedAt).getTime()) / 86_400_000));

  return (
    <>
      <InnerTop back={{ href: "/settings", name: "Settings" }} title="Trash" />
      {!trash ? (
        <div className="banner">Trash needs the database update. Until then, deleting erases at once.</div>
      ) : (
        <>
          {unread && <LoadProblem what="Trash" onRetry={load} />}
          {message && <div className="banner">{message}</div>}
          {list && (list.length === 0 ? (
            <p className="muted">Empty</p>
          ) : (
            <section className="group">
              {list.map((r) => (
                <div className="item" key={r.id} data-testid="trashed">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="item-title">{r.title ?? "Recording"}</div>
                    <div className="small muted">{daysLeft(r.deleted_at)} days left</div>
                    {r.merged_into && <div className="small muted" data-testid="trashed-merged">Merged</div>}
                    <div className="row" style={{ marginTop: 8 }}>
                      <button className="btn small secondary" onClick={async () => { const p = await restoreRecording(db, r.id); if (p) return setMessage(p); drop(r.id); notify("Restored to Notes"); }}>Restore</button>
                      <button
                        className="btn small secondary" style={{ color: "var(--rec)" }}
                        onClick={async () => {
                          if (!confirm(r.merged_into
                            ? "Erase this recording for good? The conversation it was merged into keeps its transcript but loses this recording's audio. This cannot be undone."
                            : "Erase this recording for good? This cannot be undone.")) return;
                          const p = await eraseRecording(db, r);
                          if (p) setMessage(p); else drop(r.id);
                        }}
                      >
                        Erase
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </>
      )}
    </>
  );
}
