import { requireOwner } from "@/lib/server/auth";
import { adminDb } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/**
 * A one-time code with which the iPhone app starts a sign-in of its own, so that it can send Apple Watch recordings
 * while its page is asleep. Given only to the owner, who is signed in on that page already: there is nothing to type.
 * The page's own sign-in cannot be shared, because its refresh token works once and two users of it would end it.
 */
export async function POST(req: Request) {
  const owner = await requireOwner(req);
  if (owner instanceof Response) return owner;
  const { admin } = adminDb().auth;
  const { data: found } = await admin.getUserById(owner.userId);
  // Makes the code only; no email is sent.
  const { data } = found.user?.email ? await admin.generateLink({ type: "magiclink", email: found.user.email }) : { data: null };
  const code = data?.properties?.hashed_token;
  if (!code) return Response.json({ error: "no_code" }, { status: 502 });
  return Response.json({ code }, { headers: { "Cache-Control": "no-store" } });
}
