"use client";

import Link from "next/link";
import { useApp } from "./AppShell";
import { BackIcon } from "./icons";

/** The bar at the top of a screen: its name, its own buttons, and the way to Settings. */
export default function ScreenTop({ title, children }: { title: string; children?: React.ReactNode }) {
  const { email } = useApp();
  return (
    <div className="top">
      <h1>{title}</h1>
      <div className="top-buttons">
        {children}
        <Link className="icon-btn" href="/settings" aria-label="Settings"><span className="avatar">{(email[0] ?? "V").toUpperCase()}</span></Link>
      </div>
    </div>
  );
}

/** The bar of a screen reached from another: the way back, its name, and its own buttons. */
export function InnerTop({ back, title, children }: { /** Where back leads. */ back: { href: string; name: string } | (() => void); title?: string; children?: React.ReactNode }) {
  return (
    <div className="top inner">
      {typeof back === "function"
        ? <button className="icon-btn" onClick={back} aria-label="Back" data-testid="back"><BackIcon /></button>
        : <Link className="icon-btn" href={back.href} aria-label={`Back to ${back.name}`} data-testid="back"><BackIcon /></Link>}
      {title && <h1>{title}</h1>}
      {children && <div className="top-buttons">{children}</div>}
    </div>
  );
}
