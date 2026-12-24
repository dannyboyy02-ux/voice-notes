import { z } from "zod";
import { MAX_NAME } from "@/lib/speakers";
import { requireOwner } from "@/lib/server/auth";
import { decline, forgetPerson, nameVoices, renamePerson, who } from "@/lib/server/voices";

export const dynamic = "force-dynamic";

const Name = z.string().trim().min(1).max(MAX_NAME * 2);
const Ids = z.array(z.string().uuid()).max(1000);
const Body = z.discriminatedUnion("do", [
  z.object({ do: z.literal("who"), recordingId: z.string().uuid().optional() }),
  z.object({ do: z.literal("name"), name: Name, voices: Ids.min(1), not: Ids.optional() }),
  z.object({ do: z.literal("no"), voices: Ids.min(1), name: Name.nullable() }),
  z.object({ do: z.literal("rename"), from: Name, to: Name }),
  z.object({ do: z.literal("forget"), name: Name }),
]);

/** Everything the owner sees and says about voices (src/lib/voice-types.ts). */
export async function POST(req: Request) {
  const owner = await requireOwner(req);
  if (owner instanceof Response) return owner;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "bad_request" }, { status: 400 });
  const body = parsed.data, me = owner.userId;
  try {
    if (body.do === "who") return Response.json(await who(me, body.recordingId));
    if (body.do === "name") await nameVoices(me, body.name, body.voices, body.not ?? []);
    if (body.do === "no") await decline(me, body.voices, body.name);
    if (body.do === "rename") await renamePerson(me, body.from, body.to);
    if (body.do === "forget") await forgetPerson(me, body.name);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
