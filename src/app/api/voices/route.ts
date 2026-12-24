import { after } from "next/server";
import { requireOwner } from "@/lib/server/auth";
import { askToListen } from "@/lib/server/voices";

export const dynamic = "force-dynamic";

/** Called when the owner has named someone: conversations with speakers still unnamed are compared with that voice. */
export async function POST(req: Request) {
  const owner = await requireOwner(req);
  if (owner instanceof Response) return owner;
  after(() => askToListen(owner.userId, req));
  return Response.json({ ok: true }, { status: 202 });
}
