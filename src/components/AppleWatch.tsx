"use client";

import { useEffect, useState } from "react";
import { retryWatch, watch, type WatchStatus } from "@/lib/client/watch";
import { dayName, time } from "@/lib/format";

const STATES = { arriving: "Arriving", uploading: "Uploading", waiting: "Waiting" };

/** Recordings on their way from the Apple Watch. Shown only on an iPhone whose watch has the app. */
export default function AppleWatch() {
  const [status, setStatus] = useState<WatchStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const changing = Boolean(status?.installed && (status.waiting.length || !status.connected));

  useEffect(() => {
    let live = true;
    const look = () => { if (document.visibilityState === "visible") void watch().then((s) => { if (live) setStatus(s); }); };
    look();
    document.addEventListener("visibilitychange", look);
    const again = changing ? setInterval(look, 5000) : undefined;
    return () => { live = false; document.removeEventListener("visibilitychange", look); clearInterval(again); };
  }, [changing]);

  if (!status?.installed) return null;
  const problems = status.connected ? [...new Set(status.waiting.flatMap((r) => r.problem ?? []))] : ["No connection to the server"];
  const tryAgain = async () => {
    setBusy(true);
    setStatus(await retryWatch());
    setBusy(false);
  };

  return (
    <section className="section" data-testid="watch">
      <h2>Apple Watch</h2>
      <div className="group">
        <div className="line"><span>Connection</span><span className="value" style={status.connected ? { color: "var(--ok)" } : undefined} data-testid="watch-state">{status.connected ? "Connected" : "Not connected"}</span></div>
        {status.waiting.length > 0 && <div className="line"><span>Waiting</span><span className="value" data-testid="watch-waiting">{status.waiting.length}</span></div>}
        {status.waiting.map((r) => {
          const at = new Date(r.startedAt).toISOString();
          return <div className="line" key={r.id} data-testid="watch-recording"><span>{dayName(at)} {time(at)}</span><span className="value">{STATES[r.state]}</span></div>;
        })}
        {problems.map((problem) => (
          <div className="line" key={problem} data-testid="watch-problem"><span style={{ whiteSpace: "normal" }}>{problem}</span><button className="btn small secondary" disabled={busy} onClick={() => void tryAgain()}>Try Again</button></div>
        ))}
      </div>
    </section>
  );
}
