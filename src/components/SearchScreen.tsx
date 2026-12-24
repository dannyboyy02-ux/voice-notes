"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { clearSearches, keepSearch, loadSearches } from "@/lib/client/searches";
import { dayName, runningClock } from "@/lib/format";
import { useApp } from "./AppShell";
import { ClockIcon } from "./icons";
import LoadProblem from "./LoadProblem";
import SectionHead from "./SectionHead";

type Hit = { recording_id: string; title: string | null; started_at: string; kind: string; at_ms: number | null; snippet: string };

const KIND: Record<string, string> = { summary: "Summary", transcript: "Transcript", todo: "To-Do", reminder: "Reminder" };

/** The search function marks matches with [[ ]]. Rendered as text, so transcript content can never inject markup. */
function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\[\[.*?\]\])/g).map((part, i) =>
        part.startsWith("[[") ? <mark key={i}>{part.slice(2, -2)}</mark> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

/** The search function returns at most this many matches. */
const MOST = 50;

/**
 * Search, opened from a magnifying glass. It covers the screen, shows results as you type, and lists
 * your recent searches while the box is empty. A search is kept when you press Search, open a result,
 * or leave after it found something. Opened from inside a folder, it searches that folder only.
 */
export default function SearchScreen({ onClose, folder }: { onClose: () => void; folder?: { id: string; name: string; recordingIds: string[] } }) {
  const { db } = useApp();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  // True when an older database could not search the folder itself, so some matches may be missing.
  const [partial, setPartial] = useState(false);
  const [problem, setProblem] = useState(false);
  const [again, setAgain] = useState(0);
  const [recent, setRecent] = useState<string[]>(() => loadSearches());
  const folderId = folder?.id;
  const idsKey = folder?.recordingIds.join(",") ?? "";
  const inFolder = useMemo(() => new Set(idsKey ? idsKey.split(",") : []), [idsKey]);

  useEffect(() => {
    const q = query.trim();
    let live = true;
    const t = setTimeout(async () => {
      if (q.length < 2) { setHits(null); setPartial(false); setProblem(false); return; }
      let found: Hit[] = [];
      let cut = false;
      const scoped = folderId ? await db.rpc("search_notes", { q, folder: folderId }) : null;
      if (scoped && !scoped.error) {
        found = (scoped.data as Hit[]) ?? [];
        if (live) setProblem(false);
      } else {
        const every = await db.rpc("search_notes", { q });
        if (live) setProblem(Boolean(every.error));
        if (every.error) return;
        const all = (every.data as Hit[]) ?? [];
        // A database set up before folder search existed: search everything and keep this folder's matches.
        found = folderId ? all.filter((h) => inFolder.has(h.recording_id)) : all;
        cut = Boolean(folderId) && all.length >= MOST;
      }
      if (live) { setHits(found); setPartial(cut); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [db, query, folderId, inFolder, again]);

  // The page behind stays still while search is open.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, []);

  const close = () => {
    if (hits?.length) keepSearch(query);
    onClose();
  };

  return (
    <div className="search-screen" role="dialog" aria-modal="true" aria-label={folder ? `Search in ${folder.name}` : "Search"} data-testid="search-screen">
      <div className="search-inner">
        <form className="top search-top" role="search" onSubmit={(e) => { e.preventDefault(); setRecent(keepSearch(query)); }}>
          <input
            className="input"
            type="search"
            enterKeyHint="search"
            autoFocus
            placeholder={folder ? `Search ${folder.name}` : "Search"}
            aria-label={folder ? `Search in ${folder.name}` : "Search notes"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") close(); }}
            data-testid="search"
          />
          <button type="button" className="text-btn" onClick={close}>Cancel</button>
        </form>

        {problem && <LoadProblem what="the results" onRetry={() => setAgain((n) => n + 1)} />}
        {hits ? (
          <section className="section">
            <h2>{hits.length === 0 ? "No results" : `${hits.length} result${hits.length === 1 ? "" : "s"}`}</h2>
            {hits.length > 0 && (
              <div className="group">
                {hits.map((h, i) => (
                  <Link key={i} className="item list-link" href={`/notes/${h.recording_id}${h.at_ms !== null ? `?t=${h.at_ms}` : ""}`} onClick={() => keepSearch(query)} data-testid="hit">
                    <span className="item-title">{h.title ?? "Untitled recording"}</span>
                    <span className="small muted one-line">{dayName(h.started_at)} · {KIND[h.kind] ?? h.kind}{h.at_ms !== null ? ` · ${runningClock(h.at_ms)}` : ""}</span>
                    <span className="small"><Snippet text={h.snippet} /></span>
                  </Link>
                ))}
              </div>
            )}
            {partial && <p className="small muted" data-testid="search-partial">Some matches in this folder may be missing. The database needs its update.</p>}
          </section>
        ) : !problem && recent.length > 0 && (
          <section className="section">
            <SectionHead title="Recent"><button className="text-btn" onClick={() => setRecent(clearSearches())}>Clear</button></SectionHead>
            <div className="group">
              {recent.map((s) => (
                <button key={s} className="line" onClick={() => setQuery(s)} data-testid="recent-search"><ClockIcon /><span>{s}</span></button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
