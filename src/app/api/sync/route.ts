import { after } from "next/server";
import { requireOwner } from "@/lib/server/auth";
import { adminDb } from "@/lib/server/db";
import { appUrl, missingEnv } from "@/lib/server/env";
import { askToListen } from "@/lib/server/voices";

export const dynamic = "force-dynamic";

/** Called on every app open: confirms the owner, tells the scheduler where the app lives, reports server health. */
export async function POST(req: Request) {
  const owner = await requireOwner(req);
  if (owner instanceof Response) return owner;
  const db = adminDb();
  // The three calls are independent, so they run together: app start-up waits for one round trip, not three.
  // set_owner: the database rules admit only this account; saving it here keeps them in step with OWNER_USER_ID.
  // Before the newest supabase/setup.sql is run that function does not exist yet; that is reported, not fatal.
  const [set, savedOwner, state] = await Promise.all([
    db.rpc("set_app_url", { p_url: appUrl(req) }),
    db.rpc("set_owner", { p_owner: owner.userId }),
    db.rpc("scheduler_state"),
  ]);
  // Conversations whose voices are still to be listened to: ones from before, or a try that did not finish.
  after(() => askToListen(owner.userId, req));
  return Response.json({
    ok: true,
    userId: owner.userId,
    missing: missingEnv(),
    databaseReady: !set.error && !state.error,
    databaseError: set.error?.message ?? state.error?.message ?? null,
    scheduler: state.data ?? null,
    ownerSaved: !savedOwner.error,
  });
}
