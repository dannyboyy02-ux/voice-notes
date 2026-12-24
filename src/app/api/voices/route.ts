import { after } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/server/auth";
import { rememberVoices } from "@/lib/server/voice-samples";
import { voicesEnabled } from "@/lib/server/voices";
import { readNames } from "@/lib/speakers";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ recordingId: z.string().uuid(), names: z.record(z.string().max(8), z.string().max(80)) });

/**
 * Called when the owner names speakers: their voices are remembered for later recordings (when voice
 * recognition is set up). Answers at once; the work happens afterwards.
 */
export async function POST(req: Request) {
  const owner = await requireOwner(req);
  if (owner instanceof Response) return owner;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request" }, { status: 400 });
  if (!voicesEnabled()) return Response.json({ ok: true, enabled: false });
  const names = readNames(parsed.data.names);
  after(() => rememberVoices(owner.userId, parsed.data.recordingId, names).then(
    (done) => { if (done.length) console.log("voices remembered", done.length); },
    (e) => console.warn("voices", e instanceof Error ? e.message : String(e)),
  ));
  return Response.json({ ok: true, enabled: true }, { status: 202 });
}
