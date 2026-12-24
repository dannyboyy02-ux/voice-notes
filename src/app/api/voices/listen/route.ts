import { after } from "next/server";
import { missingEnv } from "@/lib/server/env";
import { compareAll } from "@/lib/server/voice-listen";
import { askToListen, passIsGood } from "@/lib/server/voices";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Compares the voices in a conversation with the people named in others. Called only by this server itself
 * (askToListen), after a transcript is saved, when the owner names someone and when the app opens. Its own route because it alone carries ffmpeg and the voice model.
 */
export async function POST(req: Request) {
  if (missingEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "OWNER_USER_ID"]).length || !passIsGood(req.headers.get("x-listen-pass"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const owner = process.env.OWNER_USER_ID!.trim();
  after(async () => {
    if (await compareAll(owner)) await askToListen(owner, req);
  });
  return Response.json({ accepted: true }, { status: 202 });
}
