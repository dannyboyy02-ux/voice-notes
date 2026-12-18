import "server-only";
import { createHmac } from "node:crypto";
import { AssemblyAI } from "assemblyai";
import { need } from "./env";

export type SttUtterance = { speaker: string; start: number; end: number; text: string };
export type SttState =
  | { status: "waiting" }
  | { status: "error"; error: string }
  | { status: "done"; utterances: SttUtterance[]; durationMs: number | null; speakers: number };

let client: AssemblyAI | null = null;
const aai = () => (client ??= new AssemblyAI({ apiKey: need("ASSEMBLYAI_API_KEY") }));

/**
 * Starts a pre-recorded transcription with speaker labels. Returns the job id straight away.
 * `keyterms` (names of people the owner talks with) help the service spell them right. Not every speech
 * model accepts them, so if the service refuses the job with them it is sent again without: a transcript
 * is never lost to this.
 */
export async function submitTranscript(audioUrl: string, keyterms: string[] = [], webhookUrl?: string): Promise<string> {
  // When the app's address is known, the service calls it the moment the transcript is ready (see /api/stt-hook),
  // instead of the transcript waiting for the next scheduled check.
  const base = { audio_url: audioUrl, speaker_labels: true, ...(webhookUrl ? { webhook_url: webhookUrl, webhook_auth_header_name: STT_HOOK_HEADER, webhook_auth_header_value: sttHookSecret() } : {}) };
  if (keyterms.length) {
    try {
      const t = await aai().transcripts.submit({ ...base, keyterms_prompt: keyterms });
      return t.id;
    } catch (e) {
      console.warn("keyterms refused, sending without", e instanceof Error ? e.message.slice(0, 200) : String(e));
    }
  }
  const t = await aai().transcripts.submit(base);
  return t.id;
}

/** The header the speech service sends back with its "transcript ready" call, and the secret in it. */
export const STT_HOOK_HEADER = "x-stt-hook";
/**
 * Worked out from the speech service's own API key, so there is nothing new to set up: only this server (and
 * the service, which is told it) knows it.
 */
export function sttHookSecret(): string {
  return createHmac("sha256", need("ASSEMBLYAI_API_KEY")).update("voice-notes stt hook v1").digest("hex");
}

/** The names worth teaching the speech service: names of remembered voices and speakers named before. Up to 100, each at most 6 words. */
export function keytermsFrom(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = raw.replace(/\s+/g, " ").trim();
    if (!n || n.split(" ").length > 6 || n.length > 50 || seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    out.push(n);
    if (out.length >= 100) break;
  }
  return out;
}

export async function getTranscript(id: string): Promise<SttState> {
  const t = await aai().transcripts.get(id);
  if (t.status === "error") return { status: "error", error: t.error ?? "The speech service reported an error." };
  if (t.status !== "completed") return { status: "waiting" };
  let utterances: SttUtterance[] = (t.utterances ?? []).map((u) => ({ speaker: u.speaker, start: u.start, end: u.end, text: u.text }));
  if (!utterances.length && t.text?.trim()) {
    utterances = [{ speaker: "A", start: 0, end: Math.round((t.audio_duration ?? 0) * 1000), text: t.text }];
  }
  return {
    status: "done",
    utterances,
    durationMs: t.audio_duration != null ? Math.round(t.audio_duration * 1000) : null,
    speakers: new Set(utterances.map((u) => u.speaker)).size,
  };
}

export async function deleteTranscript(id: string): Promise<void> {
  await aai().transcripts.delete(id);
}
