"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { checkPush, enablePush, type PushState } from "@/lib/client/push";
import { api, getConfig, getSupabase } from "@/lib/client/supabase";
import RecorderProvider from "./RecorderProvider";
import Splash from "./Splash";
import TabBar from "./TabBar";

type App = { db: SupabaseClient; userId: string; email: string; trash: boolean; folders: boolean; merging: boolean; names: boolean; /** pyannoteAI is set up on the server. */ voiceRecognition: boolean; push: PushState; /** Null means "could not tell": what was known stays. */ setPush: (p: PushState | null) => void; refreshOverdue: () => void;
  /** A short message above the bottom bar for a few seconds, with Undo when `undo` is given. */
  notify: (text: string, undo?: () => unknown) => void };
const Ctx = createContext<App | null>(null);
export function useApp(): App {
  const app = useContext(Ctx);
  if (!app) throw new Error("useApp outside AppShell");
  return app;
}

type Features = { trash: boolean; folders: boolean; merging: boolean; names: boolean };
const FEATURE_COLUMNS: Record<keyof Features, string> = { trash: "deleted_at", folders: "folder_id", merging: "merged_from", names: "speaker_names" };

/**
 * Which features the database supports: each needs columns added by a newer supabase/setup.sql, and without
 * them the app works as before. One query when the script is current (the usual case); one per feature otherwise.
 */
async function probeFeatures(client: SupabaseClient): Promise<Features> {
  const keys = Object.keys(FEATURE_COLUMNS) as (keyof Features)[];
  const all = await client.from("recordings").select(Object.values(FEATURE_COLUMNS).join(", ")).limit(1);
  if (!all.error) return { trash: true, folders: true, merging: true, names: true };
  const each = await Promise.all(keys.map((k) => client.from("recordings").select(FEATURE_COLUMNS[k]).limit(1)));
  return Object.fromEntries(keys.map((k, i) => [k, !each[i].error])) as Features;
}

type Gate =
  | { kind: "loading" }
  | { kind: "setup"; missing: string[] }
  | { kind: "login" }
  | { kind: "not-owner"; userId: string; configured: boolean }
  | { kind: "ready"; userId: string; email: string; trash: boolean; folders: boolean; merging: boolean; names: boolean; voiceRecognition: boolean; warning: string | null };


function Login({ db, onDone }: { db: SupabaseClient; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="page">
      <h1>Voice Notes</h1>
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
          setBusy(false);
          if (error) setError(error.message);
          else onDone();
        }}
      >
        <label className="label" htmlFor="email">Email</label>
        <input id="email" className="input" type="email" autoComplete="username" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="label" htmlFor="password">Password</label>
        <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <div className="banner rec">{error}</div>}
        <button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <p className="small muted">This app has one account. New sign-ups are switched off.</p>
    </main>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [gate, setGate] = useState<Gate>({ kind: "loading" });
  const [db, setDb] = useState<SupabaseClient | null>(null);
  // Starts as "checking", not "off": the notice about notifications must not show before the app has looked.
  const [push, setPushState] = useState<PushState>("checking");
  // A look that could not tell (no connection) changes nothing, so the notice never comes or goes on a guess.
  const setPush = useCallback((next: PushState | null) => { if (next) setPushState(next); }, []);
  const [overdue, setOverdue] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [splashDone, setSplashDone] = useState(false);
  // The notifications warning can be put away for this visit; it returns the next time the app is opened.
  const [pushDismissed, setPushDismissed] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string; undo?: () => unknown } | null>(null);
  const notify = useCallback((text: string, undo?: () => unknown) => setToast({ id: Date.now(), text, undo }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), toast.undo ? 6000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // The opening animation plays in full once per launch. After that, loading shows it only for as long as loading takes.
  useEffect(() => {
    let seen = false;
    try { seen = sessionStorage.getItem("voice-notes-splash") === "1"; } catch { /* treat as first launch */ }
    const t = setTimeout(() => {
      setSplashDone(true);
      try { sessionStorage.setItem("voice-notes-splash", "1"); } catch { /* ignore */ }
    }, seen ? 0 : 1150);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const cfg = await getConfig().catch(() => null);
      if (!live) return;
      if (!cfg || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
        return setGate({ kind: "setup", missing: cfg?.missing ?? ["SUPABASE_URL", "SUPABASE_ANON_KEY"] });
      }
      const client = await getSupabase();
      const { data } = await client.auth.getSession();
      if (!live) return;
      setDb(client);
      if (!data.session) return setGate({ kind: "login" });
      // The server check and the database's feature checks run at the same time: start-up waits for the slower, not the sum.
      const [sync, features] = await Promise.all([
        api<{ userId?: string; yourUserId?: string; error?: string; missing?: string[]; databaseReady?: boolean; databaseError?: string; voiceRecognition?: boolean }>("/api/sync").catch(() => null),
        probeFeatures(client),
      ]);
      if (!live) return;
      if (sync?.status === 401) {
        await client.auth.signOut();
        return setGate({ kind: "login" });
      }
      if (sync?.status === 403) {
        return setGate({ kind: "not-owner", userId: sync.data.yourUserId ?? data.session.user.id, configured: sync.data.error === "not_owner" });
      }
      const warning = !sync
        ? "Could not reach the server. Recording still works; uploads wait until you are back online."
        : sync.data.missing?.length
          ? `Setup is not finished. Missing in Vercel: ${sync.data.missing.join(", ")}`
          : sync.data.databaseReady === false
            ? `The database setup script has not been run yet (${sync.data.databaseError ?? "unknown error"}).`
            : null;
      setGate({ kind: "ready", userId: data.session.user.id, email: data.session.user.email ?? "", ...features, voiceRecognition: Boolean(sync?.data.voiceRecognition), warning });
      setPush(await checkPush());
    })();
    return () => { live = false; };
  }, [attempt, setPush]);

  const userId = gate.kind === "ready" ? gate.userId : null;
  const trash = gate.kind === "ready" ? gate.trash : false;
  const refreshOverdue = useCallback(() => {
    if (!db || !userId) return;
    // Counted the same way the To-dos screen lists them: reminders from a recording in Trash are left out.
    db.from("items").select(`id${trash ? ", recording:recordings(deleted_at)" : ""}`).eq("type", "reminder").eq("state", "active")
      .eq("is_test", false).lt("due_at", new Date().toISOString()).limit(200)
      .then(({ data, error }) => {
        // A look-up that failed says nothing about reminders: the last count stays on screen.
        if (error) return;
        const rows = (data ?? []) as unknown as { recording?: { deleted_at: string | null } | null }[];
        setOverdue(rows.filter((r) => !r.recording?.deleted_at).length);
      });
  }, [db, userId, trash]);

  // Overdue items are checked on every open and every time the app comes back to the front.
  useEffect(() => {
    refreshOverdue();
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        refreshOverdue();
        checkPush().then(setPush);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshOverdue, pathname, setPush]);

  if (gate.kind === "loading" || !splashDone) return <Splash />;
  if (gate.kind === "setup") {
    return (
      <main className="page">
        <h1>Voice Notes</h1>
        <div className="card">
          <h2>Setup is not finished</h2>
          <p className="small">These environment variables are missing in the Vercel project. Add them, then redeploy.</p>
          <pre className="log">{gate.missing.join("\n")}</pre>
        </div>
        <Link className="btn secondary" href="/phone-check">Phone check</Link>
      </main>
    );
  }
  if (gate.kind === "login" && db) return <Login db={db} onDone={() => setAttempt((n) => n + 1)} />;
  if (gate.kind === "not-owner" && db) {
    return (
      <main className="page">
        <h1>Voice Notes</h1>
        <div className="card">
          <h2>{gate.configured ? "This is not the owner's account" : "One more setup step"}</h2>
          <p className="small">
            {gate.configured
              ? "The server only accepts the account whose id is saved as OWNER_USER_ID in Vercel."
              : "Save this id as OWNER_USER_ID in the Vercel project's environment variables, then redeploy."}
          </p>
          <pre className="log" data-testid="user-id">{gate.userId}</pre>
          <button className="btn secondary" onClick={() => navigator.clipboard.writeText(gate.userId)}>Copy id</button>
          <button className="btn secondary" onClick={async () => { await db.auth.signOut(); setAttempt((n) => n + 1); }}>Sign out</button>
        </div>
      </main>
    );
  }
  if (gate.kind !== "ready" || !db) return <main className="page"><p className="muted">Loading…</p></main>;

  const pushMessage: Partial<Record<PushState, string>> = {
    off: "Notifications are off, so reminders will not alert you.",
    denied: "Notifications are blocked for this app. Allow them in iPhone Settings > Notifications > Voice Notes.",
    "needs-install": "Add this app to your Home Screen to get reminder notifications.",
    "not-configured": "Notifications are not set up on the server yet.",
  };

  return (
    <Ctx.Provider value={{ db, userId: gate.userId, email: gate.email, trash: gate.trash, folders: gate.folders, merging: gate.merging, names: gate.names, voiceRecognition: gate.voiceRecognition, push, setPush, refreshOverdue, notify }}>
      <RecorderProvider userId={gate.userId}>
      <div className="page">
        {gate.warning && <div className="banner rec">{gate.warning}</div>}
        {overdue > 0 && pathname !== "/todos" && (
          <Link href="/todos" className="banner rec" style={{ textDecoration: "none" }} data-testid="overdue-banner">
            <span>{overdue} overdue reminder{overdue === 1 ? "" : "s"}</span><b>View</b>
          </Link>
        )}
        {pushMessage[push] && !pushDismissed && (
          <div className="banner" data-testid="push-banner">
            <span>{pushMessage[push]}</span>
            <span className="row">
              {push === "off" && <button className="btn small" onClick={async () => setPush(await enablePush())}>Turn on</button>}
              <button className="btn small secondary" onClick={() => setPushDismissed(true)} aria-label="Hide this notice">✕</button>
            </span>
          </div>
        )}
        {children}
      </div>
      {toast && (
        <div className="toast" role="status" data-testid="toast">
          <span>{toast.text}</span>
          {toast.undo && <button className="btn small" onClick={() => { const undo = toast.undo!; setToast(null); void undo(); }}>Undo</button>}
        </div>
      )}
      <TabBar />
      </RecorderProvider>
    </Ctx.Provider>
  );
}
