"use client";

import { useEffect, useState } from "react";
import { megabytes } from "@/lib/format";
import type { LocalSession } from "@/lib/recorder/store";
import { askToFinish } from "@/lib/recorder/tabs";

/** Shown when the app is opened again while another tab is still recording. */
export default function ElsewhereCard({ session }: { session: LocalSession | undefined }) {
  const [asked, setAsked] = useState<"no" | "waiting" | "unanswered">("no");
  useEffect(() => {
    if (asked !== "waiting") return;
    const t = setTimeout(() => setAsked("unanswered"), 10_000);
    return () => clearTimeout(t);
  }, [asked]);

  return (
    <section className="card" data-testid="elsewhere">
      <h2>Still recording in another tab</h2>
      <p className="small">
        {session ? `Started at ${new Date(session.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. ${megabytes(session.bytes)} saved on this phone so far.` : "Your recording is carrying on there."}
      </p>
      {asked === "unanswered" && <p className="small">That tab is not answering. Switch to it and tap the red square.</p>}
      <button className="btn" disabled={asked === "waiting"} onClick={() => { setAsked("waiting"); askToFinish(); }}>
        {asked === "waiting" ? "Finishing…" : "Finish and save"}
      </button>
    </section>
  );
}
