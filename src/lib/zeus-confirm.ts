/**
 * Changes Zeus may only propose: removing an item or marking it done. The server writes a marker into the
 * answer instead of making the change, and the chat shows a button; nothing changes until the owner taps it.
 * The marker brackets are stripped from everything the model writes, so only the server can produce one.
 * Kept free of server imports so the chat screen and the tests can use it.
 */
export type ConfirmAction = "remove" | "complete";
export type UndoValues = Record<string, string | number | boolean | null>;
export type ConfirmPart =
  | { kind: "text"; text: string }
  | { kind: "confirm"; action: ConfirmAction; id: string; raw: string }
  | { kind: "undo"; id: string; before: UndoValues; raw: string };

const OPEN = "⟦"; // ⟦
const CLOSE = "⟧"; // ⟧
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MARKER = new RegExp(`${OPEN}(?:confirm:(remove|complete):(${UUID})|undo:(${UUID}):([A-Za-z0-9_-]{1,2000}))${CLOSE}`, "gi");

/** Base64url of UTF-8 JSON, the same in the browser and on the server. */
function pack(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unpack(text: string): UndoValues | null {
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as UndoValues) : null;
  } catch {
    return null;
  }
}

/** Follows a change Zeus made: an Undo button that puts the item back as it was (only the server writes one). */
export const undoMarker = (id: string, before: UndoValues) => `${OPEN}undo:${id.toLowerCase()}:${pack(before)}${CLOSE}`;

/** The columns an Undo may set back: an item's own wording, time and state, nothing else. */
export const UNDO_COLUMNS = ["text", "type", "due_at", "due_local", "state", "needs_review", "notified_at", "notified_via"] as const;

export const confirmMarker = (action: ConfirmAction, id: string) => `${OPEN}confirm:${action}:${id.toLowerCase()}${CLOSE}`;

/** Removes the marker brackets from model-written text, so a recording or the model cannot forge a marker. */
export const stripMarkerChars = (text: string) => text.replace(/[⟦⟧]/g, "");

/** Splits an answer into its text and the changes waiting for the owner. */
export function splitConfirm(content: string): ConfirmPart[] {
  const parts: ConfirmPart[] = [];
  let at = 0;
  for (const m of content.matchAll(MARKER)) {
    if (m.index > at) parts.push({ kind: "text", text: content.slice(at, m.index) });
    if (m[1]) parts.push({ kind: "confirm", action: m[1].toLowerCase() as ConfirmAction, id: m[2].toLowerCase(), raw: m[0] });
    else {
      const raw = unpack(m[4]);
      // Only an item's own columns can be set back, whatever the marker holds.
      const before = raw && Object.fromEntries(Object.entries(raw).filter(([k]) => (UNDO_COLUMNS as readonly string[]).includes(k)));
      if (before && Object.keys(before).length) parts.push({ kind: "undo", id: m[3].toLowerCase(), before, raw: m[0] });
    }
    at = m.index + m[0].length;
  }
  // A marker still arriving in the stream is not shown half-written.
  const tail = content.slice(at).replace(/\u27E6[^\u27E7]*$/, "");
  if (tail) parts.push({ kind: "text", text: tail });
  return parts;
}

/** The answer with one waiting change replaced by what became of it, as it is kept in the saved chat. */
export const settleConfirm = (content: string, raw: string, outcome: string) => {
  const at = content.indexOf(raw);
  return at < 0 ? content : content.slice(0, at) + outcome + content.slice(at + raw.length);
};

/** The line kept in the chat once the owner has decided. */
export function outcomeLine(action: ConfirmAction, text: string, confirmed: boolean): string {
  if (!confirmed) return `Not changed: ${text}`;
  return action === "remove" ? `✓ Removed: ${text}` : `✓ Marked done: ${text}`;
}

/** What the tool result tells the model, so it does not claim the change was made. */
export const WAITING_FOR_OWNER =
  "Not done yet. The app is showing the owner a button to confirm this change; it happens only if they tap it. Tell the owner in a few words that it is waiting for their tap, and do not say it is done.";
