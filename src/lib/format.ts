/** A running clock as iPhone writes it: 0:03, 12:45, 1:02:09. */
export function runningClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}
export function stamp(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
export function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
export function duration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
}
const timeOf = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dateOf = (d: Date, now: Date) => d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
/** Whole days from today to that day, by the calendar: -1 is yesterday, however late it is. */
function daysAway(d: Date, now: Date): number {
  const midnight = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((midnight(d) - midnight(now)) / 86_400_000);
}
/** The day as people say it: Today, Yesterday, Tomorrow, a weekday within a week, or else the date. */
export function dayName(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const away = daysAway(d, now);
  if (away === 0) return "Today";
  if (away === -1) return "Yesterday";
  if (away === 1) return "Tomorrow";
  return Math.abs(away) < 7 ? d.toLocaleDateString([], { weekday: "long" }) : dateOf(d, now);
}
/** When something is due: Tomorrow, 10:28 AM. */
export function when(iso: string, now = new Date()): string {
  return `${dayName(iso, now)}, ${timeOf(new Date(iso))}`;
}
/** Dec 21, 12:28 PM */
export function dateTime(iso: string, now = new Date()): string {
  return `${dateOf(new Date(iso), now)}, ${timeOf(new Date(iso))}`;
}
export function time(iso: string): string {
  return timeOf(new Date(iso));
}
export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "1 min ago";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}
/** Local wall-clock time in the form the Shortcut and date inputs use. */
export function localIso(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A reminder taken from a recording says so, so one planted by someone else's words is easy to spot. */
export const reminderTitle = (item: { recording_id: string | null }) => (item.recording_id ? "Reminder from a recording" : "Reminder");
