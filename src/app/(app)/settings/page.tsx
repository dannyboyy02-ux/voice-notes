"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import AppleWatch from "@/components/AppleWatch";
import { lastMainScreen, useApp } from "@/components/AppShell";
import { BellIcon, BoltIcon, ChevronIcon, ClockIcon, InfoIcon, MicIcon, MoonIcon, PeopleIcon, PickIcon, SwipeLeftIcon, SwipeRightIcon, TodoIcon, TrashIcon } from "@/components/icons";
import { forgetReminders } from "@/lib/client/reminders";
import { forgetWatch } from "@/lib/client/watch";
import { applyTheme, readTheme, type Theme } from "@/lib/client/theme";
import { duration } from "@/lib/format";
import type { ModelMode } from "@/lib/models";
import { readSwipe, saveSwipe, SWIPE_CHOICES, SWIPE_DEFAULTS, type SwipeAction, type SwipeSide } from "@/lib/swipes";
import { QUIET_CHOICES, readQuietMinutes, saveQuietMinutes } from "@/lib/recorder/quiet";

type Usage = { seconds: number; count: number };
const MODES: [ModelMode, string][] = [["auto", "Automatic"], ["best", "Best"], ["cheapest", "Cheapest"]];
const THEMES: [Theme, string][] = [["dark", "Dark"], ["light", "Light"], ["auto", "Automatic"]];
const noSubscribe = () => () => {};
const quietName = (m: number) => (m === 0 ? "Never" : m < 1 ? `${Math.round(m * 60)} sec` : `${m} min`);

/** A setting with a few choices: the phone's own menu opens over the row. */
function Choice({ icon, name, value, options, onPick, testid }: { icon: React.ReactNode; name: string; value: string; options: [string, string][]; onPick: (value: string) => void; testid: string }) {
  return (
    <div className="line choice">
      {icon}<span>{name}</span>
      <span className="value" aria-hidden="true">{options.find(([id]) => id === value)?.[1]}<PickIcon /></span>
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label={name} data-testid={testid}>
        {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </div>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { db, userId, email, trash, push, switchPush, notify } = useApp();
  const savedTheme = useSyncExternalStore(noSubscribe, readTheme, () => "dark" as Theme);
  const savedQuiet = useSyncExternalStore(noSubscribe, readQuietMinutes, () => 10);
  const savedRight = useSyncExternalStore(noSubscribe, () => readSwipe("right"), () => SWIPE_DEFAULTS.right);
  const savedLeft = useSyncExternalStore(noSubscribe, () => readSwipe("left"), () => SWIPE_DEFAULTS.left);
  const [swipes, setSwipes] = useState<Partial<Record<SwipeSide, SwipeAction>>>({});
  const [quiet, setQuiet] = useState<number | null>(null);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [mode, setMode] = useState<ModelMode>("auto");
  const [apple, setApple] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [inTrash, setInTrash] = useState<number | null>(null);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
      const [s, u, t] = await Promise.all([
        db.from("settings").select("model_mode, apple_reminders").maybeSingle(),
        // Everything recorded this month, including recordings now in Trash: they were still paid for.
        db.from("recordings").select("duration_ms").eq("is_test", false).gte("started_at", monthStart.toISOString()),
        trash
          ? db.from("recordings").select("id", { count: "exact", head: true }).not("deleted_at", "is", null).eq("is_test", false)
          : Promise.resolve({ count: null }),
      ]);
      if (!live) return;
      if (s.data) { setMode(s.data.model_mode); setApple(s.data.apple_reminders); }
      if (u.data) setUsage({ count: u.data.length, seconds: u.data.reduce((n, r) => n + (r.duration_ms ?? 0) / 1000, 0) });
      setInTrash(t.count ?? null);
    })();
    return () => { live = false; };
  }, [db, trash]);

  const save = async (patch: { model_mode?: ModelMode; apple_reminders?: boolean }) => {
    const before = { mode, apple };
    const next = { model_mode: patch.model_mode ?? mode, apple_reminders: patch.apple_reminders ?? apple };
    setMode(next.model_mode);
    setApple(next.apple_reminders);
    const { error } = await db.from("settings").upsert({ user_id: userId, ...next, updated_at: new Date().toISOString() });
    if (!error) return;
    // Not saved, so not shown as if it were.
    setMode(before.mode);
    setApple(before.apple);
    notify("Could not save. Check the connection.");
  };
  const pickSwipe = (side: SwipeSide) => (v: string) => { saveSwipe(side, v as SwipeAction); setSwipes((s) => ({ ...s, [side]: v as SwipeAction })); };
  const quietNow = quiet ?? savedQuiet;

  return (
    <>
      <div className="top"><h1>Settings</h1><button className="btn" onClick={() => router.push(lastMainScreen())} data-testid="done">Done</button></div>

      <section className="section">
        <h2>Profile</h2>
        <div className="group">
          <div className="line" style={{ minHeight: 72 }}>
            <div className="avatar big" aria-hidden="true">{(email[0] ?? "V").toUpperCase()}</div>
            <span data-testid="account-email">{email || "Signed in"}</span>
          </div>
        </div>
      </section>

      <section className="section">
        <h2>Recording</h2>
        <div className="group">
          <div className="line"><MicIcon size={22} weight={1.8} /><span>This month</span><span className="value" data-testid="usage">{usage && (usage.count ? duration(usage.seconds) : "None")}</span></div>
          <Choice icon={<ClockIcon />} name="Stop after silence" value={String(quietNow)} testid="quiet-stop"
            // A value set some other way (the browser tests use seconds) still shows.
            options={[...new Set([...QUIET_CHOICES, quietNow])].sort((a, b) => a - b).map((m) => [String(m), quietName(m)])}
            onPick={(v) => { saveQuietMinutes(Number(v)); setQuiet(Number(v)); }} />
        </div>
      </section>
      <AppleWatch />

      <section className="section">
        <h2>To-Dos</h2>
        <div className="group">
          <Choice icon={<SwipeRightIcon />} name="Swipe right" value={swipes.right ?? savedRight} options={SWIPE_CHOICES} testid="swipe-right" onPick={pickSwipe("right")} />
          <Choice icon={<SwipeLeftIcon />} name="Swipe left" value={swipes.left ?? savedLeft} options={SWIPE_CHOICES} testid="swipe-left" onPick={pickSwipe("left")} />
          <label className="line">
            <TodoIcon size={22} weight={1.8} /><span>Apple Reminders</span>
            <input type="checkbox" role="switch" className="switch" checked={apple} onChange={(e) => save({ apple_reminders: e.target.checked })} data-testid="apple-toggle" />
          </label>
        </div>
      </section>

      <section className="section">
        <h2>App</h2>
        <div className="group">
          <Choice icon={<MoonIcon />} name="Appearance" value={theme ?? savedTheme} options={THEMES} testid="theme" onPick={(v) => { applyTheme(v as Theme); setTheme(v as Theme); }} />
          <label className="line">
            <BellIcon /><span>Notifications</span>
            <input type="checkbox" role="switch" className="switch" checked={push === "on"} disabled={push === "checking" || switching} onChange={async (e) => { setSwitching(true); await switchPush(e.target.checked); setSwitching(false); }} data-testid="push-toggle" />
          </label>
          <Choice icon={<BoltIcon size={22} weight={1.8} />} name="AI model" value={mode} options={MODES} testid="model-mode" onPick={(v) => void save({ model_mode: v as ModelMode })} />
        </div>
      </section>

      <section className="group">
        <Link className="line" href="/people" data-testid="people-link"><PeopleIcon /><span>People</span><span className="value"><ChevronIcon /></span></Link>
        <Link className="line" href="/trash" data-testid="trash-link"><TrashIcon /><span>Trash</span><span className="value">{inTrash || ""}<ChevronIcon /></span></Link>
        <Link className="line" href="/about" data-testid="about-link"><InfoIcon /><span>About</span><span className="value"><ChevronIcon /></span></Link>
      </section>
      <button className="btn secondary" onClick={async () => { if (!confirm("Sign out of Voice Notes?")) return; await forgetReminders(); await forgetWatch(); await db.auth.signOut(); window.location.reload(); }}>Sign Out</button>
    </>
  );
}
