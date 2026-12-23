"use client";

import Link from "next/link";
import { useApp } from "./AppShell";

/** The top of a screen: its name, large, its own round buttons, and the way to Settings. */
export default function ScreenTop({ title, children }: { title: string; children?: React.ReactNode }) {
  const { email } = useApp();
  return (
    <div className="top">
      <h1>{title}</h1>
      <div className="top-buttons">
        {children}
        <Link className="icon-btn avatar" href="/settings" aria-label="Settings">{(email[0] ?? "V").toUpperCase()}</Link>
      </div>
    </div>
  );
}
