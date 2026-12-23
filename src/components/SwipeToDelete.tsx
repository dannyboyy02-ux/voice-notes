"use client";

import SwipeRow from "./SwipeRow";

/** A row that slides left to a Delete button, which has to be tapped. */
export default function SwipeToDelete({ children, onDelete, label, onLongPress }: { children: React.ReactNode; onDelete: () => void | Promise<void>; label: string; onLongPress?: () => void }) {
  return <SwipeRow label={label} left={{ name: "Delete", tone: "delete", run: onDelete }} onLongPress={onLongPress}>{children}</SwipeRow>;
}
