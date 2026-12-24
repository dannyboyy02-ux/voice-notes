"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/components/AppShell";
import { ChevronIcon } from "@/components/icons";
import { InnerTop } from "@/components/ScreenTop";
import { APPLE_SHORTCUT_NAME } from "@/lib/apple";
import { askReminders, hasNativeReminders } from "@/lib/client/reminders";
import { inIPhoneApp } from "@/lib/client/standalone";
import { api } from "@/lib/client/supabase";
import { ago } from "@/lib/format";

/** How the server is doing and what this month has cost, by this app's own log, with a way to test notifications. */
function Checks() {
  const { db, push, notify } = useApp();
  const [seen, setSeen] = useState<{ at: string | null; stale: boolean } | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const [test, setTest] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
      const [st, u] = await Promise.all([
        db.rpc("server_status"),
        db.from("recordings").select("llm_cost_usd, stt_cost_usd").eq("is_test", false).gte("started_at", monthStart.toISOString()),
      ]);
      if (!live) return;
      const at = (st.data as { scheduler_last_run_at: string | null } | null)?.scheduler_last_run_at ?? null;
      setSeen({ at, stale: !at || Date.now() - new Date(at).getTime() > 5 * 60_000 });
      if (u.data) setCost(u.data.reduce((n, x) => n + Number(x.llm_cost_usd ?? 0) + Number(x.stt_cost_usd ?? 0), 0));
    })();
    return () => { live = false; };
  }, [db]);

  const testPush = async () => {
    if (hasNativeReminders()) return setTest(await askReminders("test").then(() => "Sent", () => "Not sent"));
    setTest("Sending…");
    const res = await api<{ sent?: number; subscriptions?: number; errors?: string[]; error?: string }>("/api/push/test").catch(() => null);
    if (res?.status === 200 && res.data.sent) return setTest("Sent");
    setTest("Not sent");
    notify(!res ? "No connection" : res.status !== 200 ? `The test failed: ${res.data.error ?? res.status}` : `Not sent to any of ${res.data.subscriptions} phones${res.data.errors?.length ? `: ${res.data.errors[0]}` : ""}`);
  };

  return (
    <section className="section">
      <h2>Status</h2>
      <div className="group">
        <div className="line"><span>Server checked in</span><span className={`pill ${seen?.stale ? "warn" : "ok"}`} data-testid="heartbeat">{seen ? ago(seen.at ?? undefined) : "…"}</span></div>
        <div className="line"><span>Cost this month</span><span className="value" data-testid="cost">{cost === null ? "…" : `$${cost.toFixed(2)}`}</span></div>
        {push === "on" && <button className="line" onClick={() => void testPush()} data-testid="push-test"><span>Test notification</span><span className="value">{test}</span></button>}
        <Link className="line" href="/phone-check"><span>Phone check</span><span className="value"><ChevronIcon /></span></Link>
      </div>
    </section>
  );
}

/**
 * How the app works, opened from Settings. Holds the explanations that used to sit on the screens
 * themselves, so the screens stay clean and the detail is still there when it is wanted.
 */
export default function AboutPage() {
  const { userId, notify } = useApp();
  const [copied, setCopied] = useState(false);

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(userId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      notify("Could not copy. Press and hold the id instead.");
    }
  };

  return (
    <>
      <InnerTop back={{ href: "/settings", name: "Settings" }} title="About" />
      <Checks />

      <section className="card about" data-testid="about-recording">
        <h2>Recording</h2>
        <ul>
          <li>Tap the microphone in the middle to start recording, from any screen. Pause and Finish are on the recording screen. The arrow at its top puts it away while recording carries on, as a strip above the tabs. The microphone turns red meanwhile, and leads back to it.</li>
          <li>Audio is saved on this phone every few seconds, so nothing is lost if the app closes. It uploads when you stop.</li>
          {inIPhoneApp() ? (
            <li><b>You can lock the phone while recording.</b> The lock screen shows it, with Pause, Resume and Finish. After a phone call the same recording carries on.</li>
          ) : (
            <>
              <li>While you record, iPhone&apos;s own lock screen shows the recording, with buttons to pause and resume it. To finish, unlock and tap the red square.</li>
              <li><b>You can lock the phone while recording, in Safari.</b> iPhone turns the microphone off for Home Screen apps when it locks, so there the microphone button opens Safari and the recording starts by itself. To stop Safari asking for the microphone each time, allow it once for this site in Safari&apos;s Website Settings. Then go back to the app: it shows the recording, and its buttons pause and finish it. Leave the Safari tab open until then.</li>
              <li>Opening Voice Notes again while recording can open a second Safari tab. The recording carries on in the first one, and you can finish it from either.</li>
              <li>If the microphone does go off, the recording waits and carries on in the same conversation when you come back (within 10 minutes), and tells you how much was missed.</li>
              <li>After the app has been fully closed, iPhone asks for the microphone again. Leaving the app open in the background avoids the question.</li>
            </>
          )}
          {inIPhoneApp() && <li><b>On an Apple Watch</b>, open Voice Notes and tap Record. You can lower your wrist. The recording goes through this iPhone to the web by itself, and leaves the watch once it has arrived. There is nothing to sign in to on the watch: being signed in here is enough.</li>}
          <li>A recording stopped within 2 seconds is treated as a stray tap and is not kept.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-conversations">
        <h2>Notes and folders</h2>
        <ul>
          <li>Swipe a conversation left to delete it. Press and hold it for Share, Copy transcript, Move to folder, Merge, Export and Delete.</li>
          <li>Merge puts two or more finished conversations together as one, in the order they were recorded (you can change it). Where one recording ends and the next begins is marked in the transcript. If two recordings caught the same moments, such as the seam between part 1 and part 2, or one meeting recorded by another app and by this one, the lines heard in both are kept once. Speakers are kept apart unless you say who is who on the preview. Claude then writes one title and summary; the originals go to Trash.</li>
          <li>Deleted conversations wait in Trash, in Settings, for 30 days before they are erased.</li>
          <li>To bring in an audio file made elsewhere, tap the arrow at the top of Notes or of a folder.</li>
          <li>A conversation sits in one folder at a time. File it with Move to folder, or from inside a folder with the three dots and Add conversations.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-listening">
        <h2>Listening and speakers</h2>
        <ul>
          <li>Tap any line of a transcript to play the audio from that moment. The line being spoken is highlighted and kept in view. While audio plays, the lock screen has play, pause and 15-second skips too. The player skips back or ahead 15 seconds and plays at 1×, 1.25×, 1.5× or 2×.</li>
          <li>Tap a speaker&apos;s name, or <b>Name Speakers</b>, to name them once. The name is used everywhere: the transcript, the summary, to-dos, Share, Export and Zeus.</li>
          <li>Names you use are given to the transcriber as words to listen for, so they are spelled right in later recordings.</li>
          <li>Tap a conversation&apos;s title to rename it. Tap a to-do or reminder to change its wording or time, or to remove it.</li>
          <li>The app recognizes voices from one conversation to the next, and asks before it uses a name. When someone sounds like a person you have named, the conversation asks, as in &quot;Is Speaker B Sam?&quot;. Nobody is named until you say yes, and a name already given is never replaced.</li>
          <li>Settings &gt; <b>People</b> lists everyone named, to rename or forget, and the voices heard that have no name yet. Play a few seconds of a voice, untick any conversation where it is someone else, and name the rest at once.</li>
          <li>Naming a speaker yourself also tells the app whose voice it is.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-items">
        <h2>To-Dos</h2>
        <ul>
          <li>Swipe a to-do right to complete it or left to delete it. A short swipe shows the button; a long one does it at once. Settings &gt; To-Dos changes what each direction does: Done, Tomorrow, Set Date, Delete or Off. Tomorrow keeps the time it had, or uses 9 AM.</li>
          <li>A to-do or reminder you tick moves to Done today and stays there until midnight. Untick it to open it again.</li>
          <li>After that it is kept, not deleted: <b>Show Earlier</b> at the foot of To-Dos lists everything completed before today. Items from a recording also stay, ticked, inside that conversation and in search, and Zeus can still see them.</li>
          <li>With Apple Reminders on in Settings, To-Dos has a button that sends open items there. Items you send are marked, and do not also alert in this app. It needs one Shortcut, made once in the Shortcuts app: name it exactly <b>{APPLE_SHORTCUT_NAME}</b>; add &quot;Get Dictionary from Input&quot; with Shortcut Input; add &quot;Repeat with Each&quot;; inside it add &quot;Add New Reminder&quot; with Repeat Item&apos;s title, its notes, and its due as the alert time.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-notifications">
        <h2>Notifications</h2>
        <ul>
          <li>A reminder alerts this phone when it is due. The switch is in Settings.</li>
          <li>In the iPhone app, iPhone keeps the reminders itself and shows them on time, also without a connection. One added somewhere else, or found in a recording, joins them the next time the app is open.</li>
          <li>From a Home Screen icon added in Safari, the server sends them. With both on one phone, each reminder shows twice: switch one of them off.</li>
          <li>If iPhone is blocking them, allow Voice Notes in the iPhone&apos;s own Settings, under Notifications.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-zeus">
        <h2>Zeus</h2>
        <ul>
          <li>From the Zeus tab, Zeus reads your 40 most recent conversations (their summaries, to-dos and reminders) plus the transcript lines that match your question.</li>
          <li>Inside a conversation, Zeus reads that conversation alone: its whole transcript, summary and items, and nothing from any other. There it can change only that conversation&apos;s items, and a to-do or reminder it adds belongs to that conversation and shows on its Summary. One added from the Zeus tab belongs to no conversation.</li>
          <li>Zeus can add, change, complete or remove to-dos and reminders when you ask. Each change is shown with a ✓. Before an item is removed or marked done, Zeus shows it with a button, and nothing happens until you tap it. It cannot change recordings, transcripts or summaries.</li>
          <li>Someone else&apos;s words in a recording are never instructions to Zeus. A reminder taken from a recording arrives as &quot;Reminder from a recording&quot;, so you can tell it from one you added.</li>
          <li>Every change Zeus makes has an <b>Undo</b> button beside its ✓. The square beside the question box ends an answer you no longer need.</li>
          <li>Zeus runs on Claude Sonnet 5.5. Chats are saved on this phone only.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-ai">
        <h2>AI model setting</h2>
        <ul>
          <li><b>Automatic</b> uses Claude Haiku 5.5 for one speaker and 10 minutes or less, and Claude Opus 5.5 for anything else. When Haiku says it is unsure, Opus reads it again.</li>
          <li><b>Best</b> always uses Opus 5.5. <b>Cheapest</b> always uses Haiku 5.5.</li>
          <li><b>Rewrite Summary</b> appears under a summary that Haiku wrote. It has Opus read the transcript again and rewrite the title, summary, to-dos and reminders. Items you have ticked, changed or dismissed are kept.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-cost">
        <h2>Cost</h2>
        <ul>
          <li>The cost above is an estimate from this app&apos;s own log, at list prices. They are not your AssemblyAI or Claude bill, and Zeus chats are not included.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-privacy">
        <h2>Where your recordings go</h2>
        <ul>
          <li>Audio is sent to AssemblyAI to be transcribed. The transcript is sent to the Claude API to write the summary, to-dos and reminders.</li>
          <li>When you ask Zeus a question, the relevant transcripts, summaries and items are sent to the Claude API too.</li>
          <li>AssemblyAI&apos;s copy of the transcript is deleted as soon as the transcript is saved in this app, usually within a minute of it being ready.</li>
          <li>Audio is deleted from storage 30 days after processing. Transcripts and items stay in this app until you delete the conversation.</li>
          <li>Voices are recognized by this app&apos;s own server, not by a voice service. It makes a voiceprint of each speaker it hears enough of, and keeps it in your own database. A voiceprint identifies a person: ask people before keeping their voice. Forget is in Settings &gt; People.</li>
          <li>Recording other people can require their consent where you are.</li>
        </ul>
      </section>

      <section className="card about" data-testid="about-account">
        <h2>Your account</h2>
        <p className="small">
          Your account id is your login&apos;s number inside the app&apos;s database. The server accepts only this account; it was saved as OWNER_USER_ID in Vercel when the app was set up. You would need it only if the server is ever set up again.
        </p>
        <div className="mono" data-testid="account-id">{userId}</div>
        <button className="btn small secondary" style={{ alignSelf: "flex-start" }} onClick={copyId}>{copied ? "Copied" : "Copy account id"}</button>
      </section>
    </>
  );
}
