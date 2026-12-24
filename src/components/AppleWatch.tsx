"use client";

import { useEffect, useState } from "react";
import { connectWatch, retryWatch, watchStatus, type WatchStatus } from "@/lib/client/watch";
import { dayName, time } from "@/lib/format";
import { useApp } from "./AppShell";

const STATES = { arriving: "Arriving", uploading: "Uploading", waiting: "Waiting" };

/** Recordings on their way from the Apple Watch. Shown only inside an iPhone app that knows the watch. */
export default function AppleWatch() {
  const { email, notify } = useApp();
  const [status, setStatus] = useState<WatchStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const moving = Boolean(status?.waiting.length);

  useEffect(() => {
    let live = true;
    const look = () => { if (document.visibilityState === "visible") void watchStatus().then((s) => { if (live) setStatus(s); }); };
    look();
    document.addEventListener("visibilitychange", look);
    const again = moving ? setInterval(look, 5000) : undefined;
    return () => { live = false; document.removeEventListener("visibilitychange", look); clearInterval(again); };
  }, [moving]);

  if (!status) return null;
  const run = (what: () => Promise<WatchStatus>) => async () => {
    setBusy(true);
    try { setStatus(await what()); } catch { notify("The iPhone app did not answer. Try again."); }
    setBusy(false);
  };
  const connect = run(() => connectWatch(status.email || email));
  const problems = [...new Set(status.waiting.flatMap((r) => r.problem ?? []))];

  return (
    <section className="section" data-testid="watch">
      <h2>Apple Watch</h2>
      <div className="group">
        <div className="line">
          <span>Connection</span>
          {status.connected ? <span className="value" style={{ color: "var(--ok)" }} data-testid="watch-state">Connected</span>
            : <button className={`btn small${status.needsSignIn ? "" : " secondary"}`} disabled={busy} onClick={connect} data-testid="watch-connect">{status.needsSignIn ? "Sign in again" : "Connect"}</button>}
        </div>
        {moving && <div className="line"><span>Waiting</span><span className="value" data-testid="watch-waiting">{status.waiting.length}</span></div>}
        {status.waiting.map((r) => {
          const at = new Date(r.startedAt).toISOString();
          return <div className="line" key={r.id} data-testid="watch-recording"><span>{dayName(at)} {time(at)}</span><span className="value">{STATES[r.state]}</span></div>;
        })}
        {/* Without a sign-in there is only one way forward, and it is above. */}
        {status.connected && problems.map((problem) => (
          <div className="line" key={problem} data-testid="watch-problem"><span style={{ whiteSpace: "normal" }}>{problem}</span><button className="btn small secondary" disabled={busy} onClick={run(retryWatch)}>Try Again</button></div>
        ))}
      </div>
    </section>
  );
}
