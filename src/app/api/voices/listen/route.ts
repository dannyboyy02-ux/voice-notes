import { after } from "next/server";
import { missingEnv } from "@/lib/server/env";
import { listenToAll } from "@/lib/server/voice-listen";
import { askToListen, passIsGood } from "@/lib/server/voices";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Listens to the voices in new conversations. Called only by this server itself (askToListen), after a transcript
 * is saved and when the app opens. Its own route because it alone carries ffmpeg and the voice model.
 */
export async function POST(req: Request) {
  if (missingEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "OWNER_USER_ID"]).length || !passIsGood(req.headers.get("x-listen-pass"))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const owner = process.env.OWNER_USER_ID!.trim();
  after(async () => {
    if (await listenToAll(owner)) await askToListen(owner, req);
  });
  return Response.json({ accepted: true }, { status: 202 });
}
