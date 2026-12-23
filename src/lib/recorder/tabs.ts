"use client";
/**
 * In a browser the app can be open in several tabs at once, all sharing the audio stored on the phone.
 * The tab that records holds a lock for as long as it records. The browser lets go of the lock by itself if that
 * tab is closed or killed, so another tab can tell a recording that is still running from one that was cut off.
 */
const RECORDING = "voice-notes-recording";
const CHANNEL = "voice-notes-recorder";
const FINISH = "finish";

const locks = (): LockManager | undefined => (typeof navigator === "undefined" ? undefined : navigator.locks);
let own = 0;

/** Marks this tab as recording. Returns the function that ends it. */
export function holdRecordingLock(): () => void {
  const manager = locks();
  if (!manager) return () => {};
  let release = () => {};
  const until = new Promise<void>((resolve) => { release = resolve; });
  const queue = new AbortController();
  own++;
  manager.request(RECORDING, { signal: queue.signal }, () => until).catch(() => {}).finally(() => { own--; });
  return () => { release(); queue.abort(); };
}

/** True while another tab is recording. Without lock support it is never known, and the answer is false. */
export async function recordingElsewhere(): Promise<boolean> {
  const manager = locks();
  if (!manager || own > 0) return false;
  const held = (await manager.query().catch(() => null))?.held ?? [];
  return own === 0 && held.some((l) => l.name === RECORDING);
}

/** One tab at a time uploads a recording. A second one waits, then finds the work already done. */
export async function whileUploading(id: string, work: () => Promise<void>): Promise<void> {
  const manager = locks();
  if (!manager) return work();
  await manager.request(`voice-notes-upload-${id}`, work);
}

function tellTabs(message: unknown): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(message);
  channel.close();
}
/** Asks the tab that is recording to finish and save. */
export const askToFinish = () => tellTabs(FINISH);
/** Passes on the link to the Home Screen app, when this tab was opened for a recording that another one is already making. */
export const passLink = (id: string) => tellTabs({ link: id });

export function onTabMessage(finish: () => void, linked: (id: string) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e: MessageEvent<unknown>) => {
    if (e.data === FINISH) finish();
    else if (typeof (e.data as { link?: unknown })?.link === "string") linked((e.data as { link: string }).link);
  };
  return () => channel.close();
}
