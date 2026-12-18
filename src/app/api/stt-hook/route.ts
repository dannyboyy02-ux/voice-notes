import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { STT_HOOK_HEADER, sttHookSecret } from "@/lib/server/stt";
import { runUntilIdle } from "@/lib/server/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * The speech service calls this the moment a transcript is ready. It carries the secret the server gave the
 * service when the job was sent; anything else is refused. It only starts the usual worker passes (the same as
 * the phone's quick start), which read the transcript from the service themselves: nothing in the call is trusted.
 */
export async function POST(req: Request) {
  const sent = Buffer.from(req.headers.get(STT_HOOK_HEADER) ?? "");
  let expected: Buffer;
  try { expected = Buffer.from(sttHookSecret()); } catch { return new Response(null, { status: 503 }); }
  if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) return new Response(null, { status: 403 });
  const owner = process.env.OWNER_USER_ID?.trim();
  if (owner) after(() => runUntilIdle(owner).then(() => undefined));
  return Response.json({ ok: true });
}
