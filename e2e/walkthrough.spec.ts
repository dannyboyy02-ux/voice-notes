import { expect, test, type Page, type Route } from "@playwright/test";
import type { Ask, Heard, Person, VoicesRequest } from "../src/lib/voice-types";
import { mergeItems, planMerge, type MergeItem, type MergeSource } from "../src/lib/merge";

/**
 * A walk through every screen with realistic data: several recordings in different states,
 * a transcript with two speakers, and to-dos in every section. It checks the things a person
 * would look for on each screen, and saves screenshots when SHOT is set.
 */
const SUPABASE = "https://mock-project.supabase.test";
const USER_ID = "11111111-2222-4333-8444-555555555555";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "Content-Range" };
const hours = (n: number) => new Date(Date.now() + n * 3600_000).toISOString();

// Every page must work under the app's Content-Security-Policy: any refusal the browser logs fails the test.
let cspRefusals: string[] = [];
test.beforeEach(({ page }) => {
  cspRefusals = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) cspRefusals.push(m.text()); });
});
test.afterEach(() => { expect(cspRefusals).toEqual([]); });

type Row = Record<string, unknown>;
const REC = { budget: "aaaaaaaa-0000-4000-8000-000000000001", dock: "aaaaaaaa-0000-4000-8000-000000000002", failed: "aaaaaaaa-0000-4000-8000-000000000003", busy: "aaaaaaaa-0000-4000-8000-000000000004" };

function seed() {
  const base = { user_id: USER_ID, time_zone: "America/New_York", part: 1, attempts: 0, failed_step: null, last_error: null, is_test: false, deleted_at: null, folder_id: null, audio_deleted_at: null, bytes: 4_800_000, mime_type: "audio/mp4" };
  const recordings: Row[] = [
    { ...base, id: REC.budget, status: "ready", title: "2027 Budget Review: Equipment and Fuel", summary: "The team refined budget and revenue projections for storage trailers, yard moves and fuel across sites, and agreed to recheck the fuel assumptions before Friday.", started_at: hours(-26), duration_ms: 3_600_000, storage_path: `${USER_ID}/${REC.budget}.m4a`, speakers: 3, model_used: "claude-opus-5-5", input_tokens: 21400, output_tokens: 5800, llm_cost_usd: 0.2016, stt_cost_usd: 0.23, ready_at: hours(-25) },
    { ...base, id: REC.dock, status: "ready", title: "Call with Sam about the dock", summary: "Sam can repair the dock the week of the 16th. You owe him the survey first.", started_at: hours(-50), duration_ms: 1_080_000, storage_path: `${USER_ID}/${REC.dock}.m4a`, speakers: 2, model_used: "claude-opus-5-5", input_tokens: 6100, output_tokens: 1500, llm_cost_usd: 0.0544, stt_cost_usd: 0.069, ready_at: hours(-49) },
    { ...base, id: REC.failed, status: "failed", failed_step: "transcribing", attempts: 3, last_error: "The speech service reported an error.", title: null, summary: null, started_at: hours(-3), duration_ms: 42_000, storage_path: `${USER_ID}/${REC.failed}.m4a`, speakers: null, model_used: null, llm_cost_usd: null, stt_cost_usd: null, ready_at: null },
    { ...base, id: REC.busy, status: "transcribing", attempts: 1, title: null, summary: null, started_at: hours(-0.05), duration_ms: 95_000, storage_path: `${USER_ID}/${REC.busy}.m4a`, speakers: null, model_used: null, llm_cost_usd: null, stt_cost_usd: null, ready_at: null },
  ];
  const item = (id: number, o: Row): Row => ({ id: `bbbbbbbb-0000-4000-8000-00000000000${id}`, user_id: USER_ID, recording_id: REC.dock, type: "todo", due_at: null, due_local: null, said: null, quote: null, at_ms: null, state: "active", needs_review: false, notified_at: null, apple_sent_at: null, is_test: false, created_at: hours(-49), ...o });
  const items: Row[] = [
    item(1, { type: "reminder", text: "Renew boat registration", due_at: hours(-30), recording_id: null, created_at: hours(-80) }),
    item(2, { text: "Email Sam the property survey", quote: "I'll send you the survey tonight", at_ms: 412000 }),
    item(3, { type: "reminder", text: "Call the county about the permit", due_at: hours(20), said: "Thursday morning", at_ms: 655000 }),
    item(4, { type: "reminder", text: "Check in with Sam on timing", said: "sometime next week", state: "suggested", needs_review: true }),
    item(5, { text: "Investigate whether the Corona invoices posted to account 60650 were assigned to the correct account and confirm the appropriate classification", recording_id: REC.budget, created_at: hours(-25) }),
    item(6, { text: "Order filter for the furnace", state: "done", done_at: hours(-80), recording_id: null, created_at: hours(-90) }),
    item(7, { text: "Book the dock inspection", state: "done", done_at: new Date().toISOString(), created_at: hours(-49) }),
  ];
  const utterances: Row[] = [
    { recording_id: REC.dock, idx: 0, speaker: "A", start_ms: 412000, end_ms: 416000, text: "I'll send you the survey tonight." },
    { recording_id: REC.dock, idx: 1, speaker: "B", start_ms: 417000, end_ms: 421000, text: "Great. Then I can start the 16th." },
    { recording_id: REC.dock, idx: 2, speaker: "A", start_ms: 655000, end_ms: 661000, text: "Remind me Thursday morning to call the county about the permit." },
  ];
  return { recordings, items, utterances, folders: [] as Row[], settings: { model_mode: "auto", apple_reminders: true } as Row, searches: [] as Row[], oldSearch: false, offline: false, dropped: {} as Record<string, number>, zeusAsked: [] as Row[], actions: [] as Row[],
    zeusReply: "Two things are outstanding.\n\n1. Email Sam the property survey.\n2. Call the county about the permit, due tomorrow morning.\n\n✓ Added reminder: Call Sam (Fri 13 Nov, 3:00 PM)\n",
    itemPatches: [] as Row[],
    // Voices: what the app asked for, what is there, and whether a change fails.
    voices: [] as VoicesRequest[], asks: [] as Ask[], people: [] as Person[], voicesDown: false,
    // Plays a database set up before completion times existed: no done_at column.
    noDoneAt: false };
}

async function mockBackend(page: Page) {
  const db = seed();
  const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
    route.fulfill({ status, headers: { ...CORS, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  await page.route("**/api/config", (r) => json(r, { supabaseUrl: SUPABASE, supabaseAnonKey: "anon-key", vapidPublicKey: null, missing: [] }));
  await page.route("**/api/sync", (r) => json(r, { ok: true, userId: USER_ID, missing: [], databaseReady: true }));
  await page.route("**/api/kick", (r) => json(r, { accepted: true }, 202));
  await page.route("**/api/voices", (r) => {
    if (db.offline) return r.abort("connectionfailed");
    const asked = r.request().postDataJSON() as VoicesRequest;
    db.voices.push(asked);
    if (asked.do === "who") {
      const here = asked.recordingId;
      return json(r, here ? { asks: db.asks.filter((a) => a.name).map((a) => ({ ...a, voices: a.voices.filter((v) => v.recordingId === here) })).filter((a) => a.voices.length), people: [] } : { asks: db.asks, people: db.people });
    }
    if (db.voicesDown) return json(r, { error: "server" }, 500);
    const settle = (ids: string[]) => { db.asks = db.asks.map((a) => ({ ...a, voices: a.voices.filter((v) => !ids.includes(v.id)) })).filter((a) => a.voices.length); };
    if (asked.do === "name") {
      const heard = db.asks.flatMap((a) => a.voices).filter((v) => asked.voices.includes(v.id));
      for (const v of heard) db.recordings = db.recordings.map((x) => (x.id === v.recordingId ? { ...x, speaker_names: { ...(x.speaker_names as Row | null), [v.speaker]: asked.name } } : x));
      const before = db.people.find((p) => p.name === asked.name)?.conversations ?? 0;
      db.people = [...db.people.filter((p) => p.name !== asked.name), { name: asked.name, conversations: before + heard.length }];
      // Those left out are still nobody.
      const left = db.asks.flatMap((a) => a.voices).filter((v) => asked.not?.includes(v.id));
      settle([...asked.voices, ...(asked.not ?? [])]);
      db.asks.push(...left.map((v) => ({ name: null, voices: [v] })));
    }
    if (asked.do === "no") settle(asked.voices);
    if (asked.do === "rename") db.people = db.people.map((p) => (p.name === asked.from ? { ...p, name: asked.to } : p));
    if (asked.do === "forget") db.people = db.people.filter((p) => p.name !== asked.name);
    return json(r, { ok: true });
  });
  await page.route("**/api/recordings/*/action", (r) => {
    db.actions.push({ id: new URL(r.request().url()).pathname.split("/")[3], ...(r.request().postDataJSON() as Row) });
    return json(r, { ok: true });
  });
  await page.route("**/api/zeus", (r) => { db.zeusAsked.push(r.request().postDataJSON() as Row); return r.fulfill({ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: db.zeusReply }); });

  await page.route(`${SUPABASE}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const q = url.searchParams;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const wantsObject = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const eq = (k: string) => (q.get(k)?.startsWith("eq.") ? q.get(k)!.slice(3) : null);
    const inList = (k: string) => (q.get(k)?.startsWith("in.(") ? q.get(k)!.slice(4, -1).split(",").map((v) => v.replace(/"/g, "")) : null);
    const send = (rows: Row[]) => json(route, wantsObject ? (rows[0] ?? null) : rows, 200, { "content-range": `0-${Math.max(0, rows.length - 1)}/${rows.length}` });
    // A dropped connection, as when a phone has just woken: database requests fail without an answer.
    if (db.offline && url.pathname.startsWith("/rest/v1/")) { db.dropped[url.pathname] = (db.dropped[url.pathname] ?? 0) + 1; return route.abort("connectionfailed"); }

    if (url.pathname === "/auth/v1/token") {
      const now = Math.floor(Date.now() / 1000);
      const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const user = { id: USER_ID, aud: "authenticated", role: "authenticated", email: "daniel@example.com", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
      return json(route, { access_token: `${b64({ alg: "HS256" })}.${b64({ sub: USER_ID, exp: now + 3600 })}.sig`, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r", user });
    }
    if (url.pathname.startsWith("/storage/v1/object/sign/")) return json(route, { signedURL: "/object/sign/audio/x?token=t" });
    if (url.pathname === "/rest/v1/rpc/server_status") return json(route, { scheduler_last_run_at: hours(-0.01), last_tick_at: null, connected: true });
    if (url.pathname === "/rest/v1/rpc/search_notes") {
      const asked = req.postDataJSON() as Row;
      db.searches.push(asked);
      // A database set up before folder search existed has no function that takes a folder.
      if (db.oldSearch && "folder" in asked) return json(route, { code: "PGRST202", message: "Could not find the function public.search_notes(folder, q) in the schema cache" }, 404);
      return json(route, [
        { recording_id: REC.dock, title: "Call with Sam about the dock", started_at: hours(-50), kind: "transcript", at_ms: 412000, snippet: "I'll send you the [[survey]] tonight.", rank: 0.5 },
        { recording_id: REC.dock, title: "Call with Sam about the dock", started_at: hours(-50), kind: "todo", at_ms: 412000, snippet: "Email Sam the property [[survey]]", rank: 0.4 },
      ]);
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) return json(route, {});

    if (url.pathname === "/rest/v1/recordings") {
      if (req.method() === "PATCH") {
        // As in supabase/setup.sql, the phone may change only these columns of a recording.
        const bad = Object.keys(req.postDataJSON() as Row).filter((c) => !["folder_id", "deleted_at", "title", "speaker_names"].includes(c));
        if (bad.length) return json(route, { code: "42501", message: `permission denied for table recordings (${bad.join(", ")})` }, 403);
        const ids = inList("id") ?? [eq("id")];
        db.recordings = db.recordings.map((r) => (ids.includes(r.id as string) ? { ...r, ...(req.postDataJSON() as Row) } : r));
        return json(route, []);
      }
      if (req.method() === "DELETE") { db.recordings = db.recordings.filter((r) => r.id !== eq("id")); return json(route, []); }
      let rows = db.recordings.slice().sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
      if (eq("id")) rows = rows.filter((r) => r.id === eq("id"));
      if (eq("folder_id")) rows = rows.filter((r) => r.folder_id === eq("folder_id"));
      if (q.get("folder_id") === "is.null") rows = rows.filter((r) => !r.folder_id);
      if (eq("status")) rows = rows.filter((r) => r.status === eq("status"));
      if (q.get("deleted_at") === "is.null") rows = rows.filter((r) => !r.deleted_at);
      if (q.get("deleted_at") === "not.is.null") rows = rows.filter((r) => r.deleted_at);
      return send(rows);
    }
    if (url.pathname === "/rest/v1/folders") {
      if (req.method() === "POST") {
        const made = { id: `cccccccc-0000-4000-8000-00000000000${db.folders.length + 1}`, created_at: new Date().toISOString(), ...(req.postDataJSON() as Row) };
        db.folders.push(made);
        return json(route, wantsObject ? made : [made], 201);
      }
      if (req.method() === "PATCH") { db.folders = db.folders.map((f) => (f.id === eq("id") ? { ...f, ...(req.postDataJSON() as Row) } : f)); return json(route, []); }
      if (req.method() === "DELETE") {
        db.folders = db.folders.filter((f) => f.id !== eq("id"));
        db.recordings = db.recordings.map((r) => (r.folder_id === eq("id") ? { ...r, folder_id: null } : r));
        return json(route, []);
      }
      return send(db.folders.filter((f) => !eq("id") || f.id === eq("id")).sort((a, b) => String(a.name).localeCompare(String(b.name))));
    }
    if (url.pathname === "/rest/v1/items") {
      if (db.noDoneAt && ((q.get("select") ?? "").includes("done_at") || q.has("done_at") || (q.get("order") ?? "").includes("done_at"))) {
        return json(route, { code: "42703", message: "column items.done_at does not exist" }, 400);
      }
      if (req.method() === "POST") {
        const made = { id: `bbbbbbbb-0000-4000-8000-9${String(db.items.length).padStart(11, "0")}`, recording_id: null, due_at: null, said: null, quote: null, at_ms: null, needs_review: false, notified_at: null, apple_sent_at: null, created_at: new Date().toISOString(), ...(req.postDataJSON() as Row) };
        db.items.unshift(made);
        // Like the database: the inserted row comes back when the app asks for it.
        return json(route, wantsObject ? made : [made], 201);
      }
      if (req.method() === "PATCH") {
        const ids = inList("id") ?? [eq("id")];
        const change = req.postDataJSON() as Row;
        db.itemPatches.push({ ids, ...change });
        // As the database trigger does: stamped when an item becomes done, cleared when it is opened again.
        const stamp = (i: Row): Row => (db.noDoneAt || !("state" in change) ? {} : change.state === "done" ? { done_at: i.state === "done" ? i.done_at : new Date().toISOString() } : { done_at: null });
        db.items = db.items.map((i) => (ids.includes(i.id as string) ? { ...i, ...change, ...stamp(i) } : i));
        return json(route, []);
      }
      let rows = db.items.slice();
      if (eq("id")) rows = rows.filter((i) => i.id === eq("id"));
      if (eq("recording_id")) rows = rows.filter((i) => i.recording_id === eq("recording_id"));
      if (inList("state")) rows = rows.filter((i) => inList("state")!.includes(i.state as string));
      if (q.get("state") === "neq.dismissed") rows = rows.filter((i) => i.state !== "dismissed");
      if (eq("type")) rows = rows.filter((i) => i.type === eq("type"));
      if (eq("state")) rows = rows.filter((i) => i.state === eq("state"));
      if (q.get("done_at")?.startsWith("gte.")) rows = rows.filter((i) => i.done_at && String(i.done_at) >= q.get("done_at")!.slice(4));
      if (q.get("due_at")?.startsWith("lt.")) rows = rows.filter((i) => i.due_at && String(i.due_at) < q.get("due_at")!.slice(3));
      if ((q.get("select") ?? "").includes("recording:recordings")) {
        rows = rows.map((i) => {
          const r = db.recordings.find((x) => x.id === i.recording_id);
          return { ...i, recording: r ? { title: r.title, started_at: r.started_at, deleted_at: r.deleted_at } : null };
        });
      }
      // A database without the column cannot return it.
      if (db.noDoneAt) rows = rows.map((i) => Object.fromEntries(Object.entries(i).filter(([k]) => k !== "done_at")));
      const after = q.get("due_at")?.startsWith("gt.") ? q.get("due_at")!.slice(3) : null;
      if (after) rows = rows.filter((x) => x.due_at && String(x.due_at) > after);
      return send(rows);
    }
    if (url.pathname === "/rest/v1/voices") return send(db.people.map((p) => ({ name: p.name })));
    if (url.pathname === "/rest/v1/utterances") return send(db.utterances.filter((u) => u.recording_id === eq("recording_id")));
    if (url.pathname === "/rest/v1/settings") {
      if (req.method() === "POST") { db.settings = { ...db.settings, ...(req.postDataJSON() as Row) }; return json(route, [], 201); }
      return send([db.settings]);
    }
    if (url.pathname.startsWith("/rest/v1/")) return json(route, [], 200, { "content-range": "*/0" });
    return json(route, {});
  });
  return db;
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/walk-${name}.png`, fullPage: true });
};

test("walk through every screen with realistic data", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|favicon/.test(m.text())) errors.push(m.text()); });
  const db = await mockBackend(page);
  // Lets the walk read back what "Copy transcript" put on the clipboard.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  // Sign in
  await page.goto("/");
  await expect(page.getByLabel("Email")).toBeVisible();
  await shot(page, "01-login");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();

  // Notes: every recording by day, in every state, and what is overdue marked on the To-Dos tab
  await expect(page.getByTestId("overdue-badge")).toHaveText("1");
  await expect(page.getByRole("link", { name: "Notes" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("note")).toHaveCount(4);
  await expect(page.getByTestId("note").first()).toContainText("New recording");
  await expect(page.getByTestId("note").first()).toContainText("Writing the transcript…");
  await expect(page.getByTestId("note").nth(1)).toContainText("Untitled recording");
  await expect(page.getByTestId("note").nth(1)).toContainText("Transcript failed");
  await expect(page.getByTestId("note").nth(2)).toContainText("2027 Budget Review");
  await expect(page.getByTestId("note").nth(2)).toContainText("· 1 hr");
  await expect(page.getByTestId("note").nth(2)).not.toContainText("0 min");
  // A failed one can be tried again from the list.
  await page.getByTestId("retry").click();
  await expect.poll(() => db.actions.at(-1)).toEqual({ id: REC.failed, action: "retry" });
  // Nothing on the screen explains itself.
  await expect(page.getByText(/Tap the|Swipe left|hold for/)).toHaveCount(0);
  await shot(page, "03-notes");
  // Search lives behind the magnifying glass at the top right, beside the arrow that imports audio.
  await expect(page.getByTestId("search")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import audio" })).toBeVisible();
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("search")).toBeFocused();
  await page.getByTestId("search").fill("survey");
  await expect(page.getByTestId("hit")).toHaveCount(2);
  await expect(page.locator("mark").first()).toHaveText("survey");
  // Results read like the rest of the app: a short day and plain words, not a raw date or an internal label.
  await expect(page.getByTestId("hit").nth(1)).toContainText("To-Do · 6:52");
  await expect(page.getByTestId("hit").first()).not.toContainText("/2026");
  await shot(page, "04-search");

  // A search hit opens the recording at that moment, on its Transcript tab
  await page.getByTestId("hit").first().click();
  await expect(page.getByTestId("note-title")).toHaveText("Call with Sam about the dock");
  await expect(page.getByTestId("tab-transcript")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Speaker B")).toBeVisible();
  await shot(page, "05a-note-transcript");

  // The player floats above the tabs. Tapping a line plays from that moment; speed steps up.
  await expect(page.getByTestId("player")).toBeVisible();
  await page.getByTestId("line").filter({ hasText: "Remind me Thursday morning" }).click();
  await expect(page.getByTestId("player-time")).toContainText(/^10:55/);
  await page.getByTestId("player-speed").click();
  await expect(page.getByTestId("player-speed")).toHaveText("1.25×");
  // The phone's lock screen is given the conversation's title.
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe("Call with Sam about the dock");

  // Naming the speakers: the transcript shows the names from then on, and the name is saved on the conversation.
  await page.getByTestId("name-speakers").click();
  await expect(page.getByTestId("speaker-sheet")).toContainText("I'll send you the survey tonight.");
  await page.getByLabel("Name for Speaker A").fill("Dan");
  await page.getByLabel("Name for Speaker B").fill("  Sam  ");
  await shot(page, "05c-naming");
  await page.getByTestId("speaker-save").click();
  await expect(page.getByTestId("speaker-sheet")).toHaveCount(0);
  await expect(page.getByTestId("line").first()).toContainText("Dan");
  await expect(page.getByText("Speaker B")).toHaveCount(0);
  expect(db.recordings.find((r) => r.id === REC.dock)!.speaker_names).toEqual({ A: "Dan", B: "Sam" });
  // The names are read from the conversation, so nothing else is sent.
  expect(db.voices.filter((v) => v.do !== "who")).toEqual([]);
  await shot(page, "05d-named");

  // The title: tap to rename.
  await page.getByTestId("note-title").click();
  await page.getByTestId("title-input").fill("Dock repair with Sam");
  await page.getByTestId("title-input").press("Enter");
  await expect(page.getByTestId("note-title")).toHaveText("Dock repair with Sam");
  expect(db.recordings.find((r) => r.id === REC.dock)!.title).toBe("Dock repair with Sam");
  db.recordings.find((r) => r.id === REC.dock)!.title = "Call with Sam about the dock"; // later steps look for the original title
  db.recordings.find((r) => r.id === REC.dock)!.speaker_names = null;
  await page.reload();

  // Summary tab: the summary, its to-dos and reminders, the audio and what the reading cost
  await page.getByTestId("tab-summary").click();
  await expect(page.getByTestId("note-summary")).toContainText("Sam can repair the dock the week of the 16th.");
  await expect(page.getByTestId("transcript")).toHaveCount(0);
  await expect(page.getByText("Email Sam the property survey")).toBeVisible();
  await expect(page.getByTestId("player")).toBeVisible();

  // A to-do: tap its wording to change it, or give it a date.
  await page.getByTestId("item-edit").filter({ hasText: "Email Sam the property survey" }).click();
  await page.getByLabel("What").fill("Email Sam the signed property survey");
  await page.getByTestId("item-save").click();
  await expect(page.getByTestId("item-editor")).toHaveCount(0);
  await expect(page.getByText("Email Sam the signed property survey")).toBeVisible();
  expect(db.itemPatches.at(-1)).toMatchObject({ text: "Email Sam the signed property survey" });
  db.items.find((i) => i.text === "Email Sam the signed property survey")!.text = "Email Sam the property survey";
  db.itemPatches = [];
  await page.reload();
  await page.getByTestId("tab-summary").click();
  // No model, token or cost line under the summary.
  await expect(page.getByText(/Read by|tokens in/)).toHaveCount(0);
  // Read by the best model already, so there is nothing to redo.
  await expect(page.getByTestId("redo")).toHaveCount(0);
  await shot(page, "05-note");

  // Read by the cheaper model: Redo is offered, and asks for the best model to read it again
  const dockRow = db.recordings.find((r) => r.id === REC.dock)!;
  dockRow.model_used = "claude-haiku-5-5";
  await page.reload();
  await page.getByTestId("tab-summary").click();
  await expect(page.getByTestId("redo")).toHaveText("Rewrite Summary");
  await page.getByTestId("redo").click();
  await expect.poll(() => db.actions.at(-1)).toEqual({ id: REC.dock, action: "redo" });
  dockRow.model_used = "claude-opus-5-5";

  // Zeus: a chat about this conversation alone, with the question box just above the tabs.
  await expect(page.getByTestId("tab-zeus")).toHaveText("Zeus");
  await page.getByTestId("tab-zeus").click();
  await expect(page.getByTestId("player")).toHaveCount(0); // one thing floats there at a time
  await expect(page.getByLabel("Ask Zeus")).toHaveAttribute("placeholder", "Ask about this conversation");
  await expect(page.getByTestId("zeus-scope")).toHaveCount(0);
  const noteBar = (await page.getByTestId("chat-bar").boundingBox())!;
  const noteMic = (await page.getByTestId("record-button").boundingBox())!;
  expect(noteBar.y + noteBar.height).toBeLessThanOrEqual(noteMic.y);
  expect(noteMic.y - (noteBar.y + noteBar.height)).toBeLessThan(24);
  await page.getByRole("button", { name: "Who agreed to do what?" }).click();
  await expect(page.getByTestId("turn-assistant")).toContainText("Two things are outstanding.");
  expect(db.zeusAsked.at(-1)).toMatchObject({ recordingId: REC.dock });
  await shot(page, "05b-note-zeus");
  // A to-do Zeus adds inside this conversation belongs to it (the server ties it; here the mock database
  // stands in), and the Summary tab shows it as soon as it is opened.
  db.items.push({ id: "bbbbbbbb-0000-4000-8000-000000000099", user_id: USER_ID, recording_id: REC.dock, type: "todo", text: "Send Sam the gate code", due_at: null, due_local: null, said: null, quote: null, at_ms: null, state: "active", needs_review: false, notified_at: null, apple_sent_at: null, is_test: false, created_at: new Date().toISOString() });
  // Leaving the tab and coming back picks the chat up where it was.
  await page.getByTestId("tab-summary").click();
  await expect(page.getByText("Send Sam the gate code")).toBeVisible();
  db.items = db.items.filter((i) => i.text !== "Send Sam the gate code"); // later counts assume the original items
  await expect(page.getByTestId("zeus-chat")).toHaveCount(0);
  await page.getByTestId("tab-zeus").click();
  await expect(page.getByTestId("turn-user")).toHaveText(/Who agreed to do what\?/);
  await expect(page.getByTestId("turn-assistant")).toHaveCount(1);

  // Three dots: the same choices as press-and-hold, on the conversation's own screen
  await page.getByRole("button", { name: "Conversation options" }).click();
  await expect(page.getByTestId("peek")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Move to folder/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Move to Trash/ })).toBeVisible();
  await shot(page, "05c-note-menu");
  await page.getByRole("button", { name: "Copy transcript" }).click();
  await expect(page.getByTestId("sheet-message")).toContainText("Transcript copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("[06:52] Speaker A: I'll send you the survey tonight.");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("sheet")).toHaveCount(0);

  // The way out: the arrow at the top
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();

  // A moment that falls inside a line, not on its start, still lands on that line
  await page.goto(`/notes/${REC.dock}?t=414500`);
  await expect(page.locator("#u-412000")).toHaveClass(/jump/);
  // A failed recording offers Retry
  await page.goto(`/notes/${REC.failed}`);
  await expect(page.getByTestId("note-status")).toContainText("Transcript failed");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await shot(page, "06-note-failed");
  // A refused API key, exactly as the phone showed it on 17 December 2026: said in plain words, with the raw
  // reply under Details, and the long reply no longer pushes Retry off the screen.
  const failed = db.recordings.find((r) => r.id === REC.failed)!;
  Object.assign(failed, { failed_step: "extracting", last_error: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_011Ci4Dr3RfNFuJfVKL2yumo"}' });
  await page.reload();
  await expect(page.getByTestId("note-status")).toContainText("Claude refused the app's API key");
  await expect(page.getByTestId("note-status")).toContainText("ANTHROPIC_API_KEY");
  await expect(page.getByRole("button", { name: "Retry" })).toBeInViewport({ ratio: 1 });
  await page.getByTestId("error-details").locator("summary").click();
  await expect(page.getByTestId("error-details")).toContainText("invalid x-api-key");
  const banner = (await page.getByTestId("note-status").boundingBox())!;
  expect(banner.x + banner.width).toBeLessThanOrEqual(390);
  await shot(page, "06b-note-key-refused");

  // When the list cannot load (offline, say), Notes says so instead of claiming there are no conversations.
  db.offline = true;
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByTestId("load-problem")).toContainText("Could not load your notes", { timeout: 20_000 });
  db.offline = false;
  await page.getByTestId("load-problem").getByRole("button", { name: "Try Again" }).click();
  await expect(page.getByTestId("load-problem")).toHaveCount(0);
  await expect(page.getByTestId("note").first()).toBeVisible();

  // The earlier search was kept, and is offered again the next time search is opened
  await page.getByRole("link", { name: "Notes" }).click();
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByTestId("recent-search")).toHaveText(["survey"]);
  await shot(page, "04b-recent-searches");
  await page.getByTestId("recent-search").click();
  await expect(page.getByTestId("hit")).toHaveCount(2);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("search-screen")).toHaveCount(0);
  await expect(page.getByTestId("note")).toHaveCount(4);

  // To-Dos: every section, with where each item came from. Search is at the top right here too.
  await page.getByRole("link", { name: "To-Dos" }).click();
  await expect(page.getByRole("link", { name: "To-Dos" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Overdue" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upcoming" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs a date" })).toBeVisible();
  await expect(page.getByTestId("item-source").first()).toHaveText("Call with Sam about the dock");
  await expect(page.getByTestId("item-source").first()).toHaveAttribute("href", `/notes/${REC.dock}?t=655000`);
  // A reminder is coming and this phone cannot be notified, so it says so, here.
  await expect(page.getByTestId("push-banner")).toBeVisible();
  await expect(page.getByTestId("apple-send")).toContainText("Send 4 to Apple Reminders");
  await shot(page, "07-todos");
  // Done today holds what was completed today; older completed items are not on the screen.
  const doneToday = page.locator("section", { has: page.getByText("Done today", { exact: true }) });
  await expect(doneToday.getByTestId("item")).toHaveCount(1);
  await expect(doneToday).toContainText("Book the dock inspection");
  await expect(page.getByText("Order filter for the furnace")).toHaveCount(0);
  // Completing an item moves it to Done today, most recent first
  await page.getByLabel("Done: Email Sam the property survey").check();
  await expect.poll(() => db.items.find((i) => i.text === "Email Sam the property survey")?.state).toBe("done");
  await expect(doneToday.getByTestId("item")).toHaveCount(2);
  await expect(doneToday.getByTestId("item").first()).toContainText("Email Sam the property survey");
  // Older completed items are kept and come back on request; opening one again returns it to the open list.
  await page.getByTestId("show-earlier").click();
  const earlier = page.getByTestId("earlier");
  await expect(earlier).toContainText("Done earlier");
  await expect(earlier.getByTestId("item")).toHaveCount(1);
  await expect(earlier).toContainText("Order filter for the furnace");
  await shot(page, "07b-todos-earlier");
  // A click, not uncheck(): the row leaves this list the moment it is opened again.
  await earlier.getByLabel("Done: Order filter for the furnace").click();
  await expect.poll(() => db.items.find((i) => i.text === "Order filter for the furnace")?.state).toBe("active");
  await expect(earlier.getByTestId("item")).toHaveCount(0);
  await expect(page.locator("section", { has: page.getByText("No date", { exact: true }) })).toContainText("Order filter for the furnace");
  // An unclear reminder waits for its date; setting one makes it a real reminder
  await page.getByRole("button", { name: "Set Date" }).click();
  await page.getByLabel("When").fill("2030-05-01T09:00");
  await page.getByTestId("item-save").click();
  await expect.poll(() => db.items.find((i) => i.text === "Check in with Sam on timing")).toMatchObject({ state: "active", type: "reminder", needs_review: false, due_local: "2030-05-01 09:00" });
  await expect(page.locator("section", { has: page.getByText("Upcoming", { exact: true }) })).toContainText("Check in with Sam on timing");
  await expect(page.getByRole("heading", { name: "Needs a date" })).toHaveCount(0);
  // Adding one by hand
  // The plus opens the line to write on, ready to type, and stays for the next one until left empty.
  await expect(page.getByRole("textbox", { name: "New To-Do" })).toHaveCount(0);
  await page.getByTestId("new-todo").click();
  await expect(page.getByRole("textbox", { name: "New To-Do" })).toBeFocused();
  await page.keyboard.type("Buy furnace filters");
  await shot(page, "07c-writing");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Buy furnace filters")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "New To-Do" })).toBeFocused();
  await page.getByRole("textbox", { name: "New To-Do" }).blur();
  await expect(page.getByTestId("new-todo")).toBeVisible();

  // Zeus
  await page.getByRole("link", { name: "Zeus" }).click();
  await expect(page.getByRole("heading", { name: "Zeus", exact: true })).toBeVisible();
  // An empty chat fits the screen exactly, notices included: nothing to scroll.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  await shot(page, "08-zeus-start");
  await page.getByRole("button", { name: "What decisions and actions are outstanding?" }).click();
  await expect(page.getByTestId("turn-assistant")).toContainText("✓ Added reminder: Call Sam");
  await shot(page, "09-zeus-answer");

  // Settings, in both looks
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("account-email")).toHaveText("daniel@example.com");
  await expect(page.getByTestId("usage")).toHaveText("1 hr 20 min");
  // The explanations live on the About page now, not on Settings itself.
  await expect(page.getByText(/estimate|\$|Auto uses Claude Haiku|Audio is sent to AssemblyAI|Account id/)).toHaveCount(0);
  await shot(page, "10-settings");
  await page.getByTestId("theme").selectOption({ label: "Light" });
  await shot(page, "11-settings-light");
  await page.getByTestId("done").click();
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByTestId("note").first()).toBeVisible();
  await shot(page, "11b-notes-light");
  await page.getByRole("link", { name: "To-Dos" }).click();
  await expect(page.getByRole("link", { name: "To-Dos" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Overdue" })).toBeVisible();
  await shot(page, "12-todos-light");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByTestId("theme").selectOption({ label: "Dark" });

  // Trash
  await page.getByTestId("trash-link").click();
  await expect(page.getByText("Empty", { exact: true })).toBeVisible();
  await shot(page, "13-trash");
  await page.getByTestId("back").click();
  await expect(page.getByTestId("account-email")).toBeVisible();

  // About: everything explained in one place, with how the server is doing and the estimated cost
  await page.getByRole("link", { name: "About" }).click();
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(page.getByTestId("heartbeat")).toHaveText("1 min ago");
  await expect(page.getByTestId("cost")).toHaveText("$0.55");
  await expect(page.getByTestId("about-ai")).toContainText("Automatic uses Claude Haiku 5.5");
  await expect(page.getByTestId("about-cost")).toContainText("not your AssemblyAI or Claude bill");
  await expect(page.getByTestId("about-privacy")).toContainText("Audio is sent to AssemblyAI");
  await expect(page.getByTestId("about-zeus")).toContainText("Claude Sonnet 5.5");
  await expect(page.getByTestId("about-items")).toContainText("stays there until midnight");
  await expect(page.getByTestId("about-recording")).toContainText("Leaving the app open in the background");
  await expect(page.getByTestId("about-conversations")).toContainText("Swipe a conversation left to delete it");
  await expect(page.getByTestId("account-id")).toHaveText(USER_ID);
  await page.getByRole("button", { name: "Copy account id" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(USER_ID);
  await shot(page, "14b-about");
  await page.getByTestId("back").click();
  await expect(page.getByTestId("account-email")).toBeVisible();

  // Phone check, opened from About, sits outside the tab bar, so it must offer its own way back
  await page.getByRole("link", { name: "About" }).click();
  await page.getByRole("link", { name: "Phone check" }).click();
  await expect(page.getByRole("heading", { name: "Phone check" })).toBeVisible();
  await shot(page, "14-phone-check");
  await page.getByTestId("back").click();
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();

  // Same for the notification-keys page
  await page.goto("/keys");
  await page.getByTestId("back").click();
  await expect(page.getByRole("heading", { name: "Notes" })).toBeVisible();

  // Press and hold a conversation: Share, Move to folder, Export
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page).toHaveURL(/\/notes$/);
  const dock = page.getByTestId("note").filter({ hasText: "Call with Sam about the dock" });
  await dock.scrollIntoViewIfNeeded();
  const box = (await dock.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 20);
  await page.mouse.down();
  await expect(page.getByTestId("sheet")).toBeVisible();
  await page.mouse.up();
  // Letting go after a hold must not open the conversation.
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByTestId("sheet")).toContainText("Call with Sam about the dock");
  // The card at the top says what the conversation is before anything is done with it.
  await expect(page.getByTestId("peek")).toContainText("18 min · 2 speakers");
  await expect(page.getByTestId("peek")).toContainText("Sam can repair the dock the week of the 16th.");
  await shot(page, "15-hold-menu");

  // Export the transcript as a text file
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export transcript/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Call with Sam about the dock.txt");
  const text = await (await import("node:fs/promises")).readFile(await file.path(), "utf8");
  // It was ticked off earlier in this walk, and the export says so.
  expect(text).toContain("[x] Email Sam the property survey");
  expect(text).toMatch(/\[ \] Call the county about the permit \(\w{3}, \w{3} \d/);
  expect(text).toContain("[06:52] Speaker A: I'll send you the survey tonight.");
  await expect(page.getByTestId("sheet-message")).toContainText("Saved Call with Sam about the dock.txt");

  // Share: this test browser has no share sheet, so the summary is copied and the app says so
  await page.getByRole("button", { name: /^Share/ }).click();
  await expect(page.getByTestId("sheet-message")).toContainText(/copied|Could not share or copy/);

  // Move to a new folder
  await page.getByRole("button", { name: /Move to folder/ }).click();
  await expect(page.getByTestId("folder-choices")).toHaveCount(0);
  await page.getByLabel("New folder name").fill("Dock project");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("sheet")).toHaveCount(0);
  await expect(dock.getByTestId("row-folder")).toHaveText("Dock project");
  expect(db.recordings.find((r) => r.id === REC.dock)?.folder_id).toBe(db.folders[0].id);

  // A right-click (or the phone's own long-press event) opens the same menu; move a second one into the existing folder
  await page.getByTestId("note").filter({ hasText: "2027 Budget Review" }).click({ button: "right" });
  await page.getByRole("button", { name: /Move to folder/ }).click();
  await page.getByTestId("folder-choices").getByRole("button", { name: "Dock project" }).click();
  await expect(page.getByTestId("row-folder")).toHaveCount(2);

  // Folders tab: the folder, its count, its conversations; rename; remove one; delete the folder
  await page.getByRole("link", { name: "Folders" }).click();
  await expect(page.getByTestId("folder")).toContainText("Dock project");
  await expect(page.getByTestId("folder")).toHaveText("Dock project2 notes");
  await expect(page.getByTestId("unfiled")).toHaveText("Not in a folder2 notes");
  await shot(page, "16-folders");
  await page.getByTestId("folder").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dock project");
  await expect(page.getByTestId("note")).toHaveCount(2);
  // Inside a folder the rows do not repeat the folder's name.
  await expect(page.getByTestId("row-folder")).toHaveCount(0);
  await shot(page, "17-folder");
  await page.getByTestId("note").filter({ hasText: "Call with Sam about the dock" }).click();
  await expect(page.getByTestId("note-title")).toHaveText("Call with Sam about the dock");
  await expect(page.getByTestId("note-when")).toContainText("Dock project");
  // Back goes to where it was opened from: the folder.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dock project");
  // Top right of a folder: search, import, and three dots holding Add conversations, Rename folder and Delete folder
  await expect(page.getByRole("button", { name: "Search this folder" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import audio" })).toBeVisible();
  await page.getByRole("button", { name: "Folder options" }).click();
  await expect(page.getByTestId("folder-menu")).toContainText("2 conversations");
  await expect(page.getByRole("button", { name: "Add conversations" })).toBeVisible();
  await shot(page, "17b-folder-menu");
  await page.getByRole("button", { name: "Rename folder" }).click();
  await expect(page.getByTestId("folder-menu")).toHaveCount(0);
  await page.getByLabel("Folder name").fill("Dock repair");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dock repair");
  await page.getByTestId("note").filter({ hasText: "2027 Budget Review" }).click({ button: "right" });
  await page.getByRole("button", { name: /Move to folder/ }).click();
  await page.getByRole("button", { name: "Remove from folder" }).click();
  await expect(page.getByTestId("note")).toHaveCount(1);

  // Add conversations: everything not already here is offered; a picked one joins the folder
  await page.getByRole("button", { name: "Folder options" }).click();
  await page.getByRole("button", { name: "Add conversations" }).click();
  await expect(page.getByTestId("add-choices").locator("label")).toHaveCount(3);
  await expect(page.getByTestId("add-choices")).not.toContainText("Call with Sam about the dock");
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await page.getByTestId("add-choices").getByText("2027 Budget Review").click();
  await shot(page, "17c-add-conversations");
  await page.getByRole("button", { name: "Add 1" }).click();
  await expect(page.getByTestId("add-sheet")).toHaveCount(0);
  await expect(page.getByTestId("note")).toHaveCount(2);
  expect(db.recordings.find((r) => r.id === REC.budget)?.folder_id).toBe(db.folders[0].id);

  // Search inside a folder asks the database for this folder only
  await page.getByRole("button", { name: "Search this folder" }).click();
  await expect(page.getByTestId("search")).toHaveAttribute("placeholder", "Search Dock repair");
  await page.getByTestId("search").fill("survey");
  await expect(page.getByTestId("hit")).toHaveCount(2);
  expect(db.searches.at(-1)).toEqual({ q: "survey", folder: db.folders[0].id });
  // On a database from before folder search, it searches everything and keeps this folder's matches
  db.oldSearch = true;
  await page.getByTestId("search").fill("survey tonight");
  await expect.poll(() => db.searches.at(-1)).toEqual({ q: "survey tonight" });
  expect(db.searches.at(-2)).toEqual({ q: "survey tonight", folder: db.folders[0].id });
  await expect(page.getByTestId("hit")).toHaveCount(2);
  await expect(page.getByTestId("search-partial")).toHaveCount(0);
  db.oldSearch = false;
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("search-screen")).toHaveCount(0);

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Folder options" }).click();
  await page.getByRole("button", { name: "Delete folder" }).click();
  await expect(page.getByRole("heading", { name: "Folders" })).toBeVisible();
  await expect(page.getByTestId("folder")).toHaveCount(0);
  // Deleting a folder keeps its conversations.
  expect(db.recordings).toHaveLength(4);
  expect(db.recordings.every((r) => r.folder_id === null)).toBe(true);

  // Folders tab: no how-to text and no name box until the plus at the top right is tapped
  await expect(page.getByText(/To file a conversation/)).toHaveCount(0);
  await expect(page.getByLabel("New folder name")).toHaveCount(0);
  await page.getByRole("button", { name: "New folder" }).click();
  await expect(page.getByLabel("New folder name")).toBeFocused();
  await expect(page.getByRole("button", { name: "Create" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("New folder name")).toHaveCount(0);
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("New folder name").fill("Taxes");
  await shot(page, "18-new-folder");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("New folder name")).toHaveCount(0);
  await expect(page.getByTestId("folder")).toHaveText("TaxesEmpty");
  // What is in no folder has a screen of its own, with nothing to rename or delete.
  await page.getByTestId("unfiled").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not in a folder");
  await expect(page.getByTestId("note")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Folder options" })).toHaveCount(0);

  expect(errors, `browser errors: ${errors.join(" | ")}`).toEqual([]);
});

test("the notifications notice and the overdue badge never flash on or off by mistake", async ({ page }) => {
  const db = await mockBackend(page);
  // A phone with notifications working: permission given, keys set up on the server, a subscription that takes a moment to look up.
  await page.route("**/api/config", (r) => r.fulfill({ json: { supabaseUrl: SUPABASE, supabaseAnonKey: "anon-key", vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U", missing: [] } }));
  await page.addInitScript(() => {
    const sub = { endpoint: "https://push.example.test/abc", toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }) };
    const reg = { pushManager: { getSubscription: () => new Promise((done) => setTimeout(() => done(sub), 500)), subscribe: async () => sub } };
    // The test browser always refuses notifications, so the permission is stood in for as well.
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" });
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: async () => reg, ready: Promise.resolve(reg), addEventListener() {}, removeEventListener() {} } });
    // Write down every time a notice comes or goes, however briefly.
    const log: string[] = [];
    const here: Record<string, boolean> = {};
    (window as unknown as { notices: string[] }).notices = log;
    new MutationObserver(() => {
      for (const id of ["push-banner", "overdue-badge"]) {
        const now = Boolean(document.querySelector(`[data-testid="${id}"]`));
        if (now !== Boolean(here[id])) { here[id] = now; log.push(`${id} ${now ? "shown" : "hidden"}`); }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const notices = () => page.evaluate(() => (window as unknown as { notices: string[] }).notices);

  await page.goto("/todos");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("item").first()).toBeVisible();
  await expect(page.getByTestId("overdue-badge")).toBeVisible();
  // Long enough for the notifications check (half a second here) to have finished.
  await page.waitForTimeout(1200);
  // Opening the app: notifications are on, so their notice must never have appeared, not even for a moment.
  expect(await notices()).toEqual(["overdue-badge shown"]);

  // The phone wakes with no connection yet. Nothing is known to have changed, so nothing on screen may change.
  db.offline = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  // The notifications save fails at once. The reminders look-up is tried four times in all before it gives up.
  await expect.poll(() => db.dropped["/rest/v1/push_subscriptions"] ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => db.dropped["/rest/v1/items"] ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(500);
  expect(await notices()).toEqual(["overdue-badge shown"]);
  await expect(page.getByTestId("overdue-badge")).toHaveText("1");

  // Back online, the next look confirms the same state, still without a flicker.
  db.offline = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(1200);
  expect(await notices()).toEqual(["overdue-badge shown"]);
});

test("Zeus asks before removing an item or marking it done, and names the item from the database", async ({ page }) => {
  const db = await mockBackend(page);
  const SURVEY = "bbbbbbbb-0000-4000-8000-000000000002";
  const COUNTY = "bbbbbbbb-0000-4000-8000-000000000003";
  // What the server streams when Zeus calls remove_item and update_item(done): markers, not changes.
  db.zeusReply = `I can do both.\n\u27E6confirm:remove:${SURVEY}\u27E7\n\u27E6confirm:complete:${COUNTY}\u27E7\nEach is waiting for your tap.\n`;
  await page.goto("/zeus");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Ask Zeus").fill("Remove the survey to-do and mark the county call done");
  await page.getByRole("button", { name: "Send" }).click();

  const cards = page.getByTestId("zeus-confirm");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText("Remove: Email Sam the property survey?");
  await expect(cards.nth(1)).toContainText("Mark Done: Call the county about the permit?");
  await expect(page.getByTestId("turn-assistant")).toContainText("Each is waiting for your tap.");
  await expect(page.getByTestId("turn-assistant")).not.toContainText("confirm:");
  // Nothing has changed yet.
  expect(db.itemPatches).toEqual([]);
  await shot(page, "10-zeus-confirm");

  await cards.nth(0).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByTestId("turn-assistant")).toContainText("✓ Removed: Email Sam the property survey");
  await expect.poll(() => db.items.find((i) => i.id === SURVEY)?.state).toBe("dismissed");
  await expect(cards).toHaveCount(1);

  await cards.nth(0).getByRole("button", { name: "Keep" }).click();
  await expect(page.getByTestId("turn-assistant")).toContainText("Not changed: Call the county about the permit");
  await expect(cards).toHaveCount(0);
  expect(db.items.find((i) => i.id === COUNTY)?.state).toBe("active");
  expect(db.itemPatches).toEqual([{ ids: [SURVEY], state: "dismissed" }]);

  // The saved chat keeps the outcomes, so reopening it offers nothing to tap again.
  const saved = await page.evaluate(() => localStorage.getItem("voice-notes-zeus-chats") ?? "");
  expect(saved).toContain("✓ Removed: Email Sam the property survey");
  expect(saved).toContain("Not changed: Call the county about the permit");
  expect(saved).not.toContain("\u27E6");
  await page.reload();
  await page.getByRole("button", { name: "Earlier chats" }).click();
  await page.getByTestId("saved-chat").click();
  await expect(page.getByTestId("turn-assistant")).toContainText("✓ Removed: Email Sam the property survey");
  await expect(cards).toHaveCount(0);
});

test("every change Zeus makes has an Undo, and an answer can be stopped", async ({ page }) => {
  const db = await mockBackend(page);
  const COUNTY = "bbbbbbbb-0000-4000-8000-000000000003";
  const before = Buffer.from(JSON.stringify({ text: "Call the county about the permit" })).toString("base64url");
  db.items = db.items.map((i) => (i.id === COUNTY ? { ...i, text: "Call the county planning office" } : i));
  // What the server streams after Zeus rewords an item: the ✓ line and an Undo marker only the server can write.
  db.zeusReply = `Reworded it.\n\n✓ Updated "Call the county about the permit": reworded \u27E6undo:${COUNTY}:${before}\u27E7\n`;
  await page.goto("/zeus");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Ask Zeus").fill("Reword the county call");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("turn-assistant")).not.toContainText("undo:");
  await page.getByTestId("zeus-undo").click();
  await expect(page.getByTestId("turn-assistant")).toContainText("reworded · Undone");
  await expect(page.getByTestId("zeus-undo")).toHaveCount(0);
  expect(db.itemPatches).toEqual([{ ids: [COUNTY], text: "Call the county about the permit" }]);
  expect(db.items.find((i) => i.id === COUNTY)?.text).toBe("Call the county about the permit");

  // A slow answer: Stop ends it at once, keeps the chat, and the bar is ready for the next question.
  await page.unroute("**/api/zeus");
  await page.route("**/api/zeus", () => new Promise(() => {}));
  await page.getByLabel("Ask Zeus").fill("Summarise everything");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByTestId("zeus-stop").click();
  await expect(page.getByTestId("turn-assistant").last()).toContainText("(Stopped.)");
  await expect(page.getByTestId("zeus-stop")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
});

test("before the setup script is run again, Done works as it used to", async ({ page }) => {
  const db = await mockBackend(page);
  db.noDoneAt = true;
  await page.goto("/todos");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  // No completion times: the old "Done" list, newest created first, with every completed item.
  const done = page.locator("section", { has: page.getByRole("heading", { name: "Done", exact: true }) });
  await expect(done.getByTestId("item")).toHaveCount(2);
  await expect(done).toContainText("Order filter for the furnace");
  await expect(page.getByText("Done today", { exact: true })).toHaveCount(0);
  // Open items still load, and ticking still works.
  await expect(page.getByRole("heading", { name: "Overdue" })).toBeVisible();
  await page.getByLabel("Done: Email Sam the property survey").check();
  await expect.poll(() => db.items.find((i) => i.text === "Email Sam the property survey")?.state).toBe("done");
  await expect(done.getByTestId("item")).toHaveCount(3);
});

/**
 * Stands in for the server's merge route in the browser tests, using the real merge planner on the mock
 * database: the preview, and on commit a merged conversation with the originals moved to Trash.
 */
async function mockMerge(page: Page, db: ReturnType<typeof seed>) {
  const posted: Row[] = [];
  await page.route("**/api/recordings/merge", async (route) => {
    const body = route.request().postDataJSON() as { ids: string[]; order?: string[]; speakers?: Record<string, string>; commit?: boolean };
    posted.push(body);
    const sources: MergeSource[] = body.ids.map((id) => {
      const r = db.recordings.find((x) => x.id === id)!;
      return {
        id, title: r.title as string | null, started_at: r.started_at as string, duration_ms: r.duration_ms as number | null,
        lines: db.utterances.filter((u) => u.recording_id === id).map((u) => ({ speaker: u.speaker as string, start_ms: u.start_ms as number, end_ms: u.end_ms as number, text: u.text as string })),
      };
    });
    const plan = planMerge(sources, { order: body.order, speakers: body.speakers });
    const view = { order: plan.order, segments: plan.segments, pieces: plan.pieces, warnings: plan.warnings, duration_ms: plan.duration_ms, speakers: plan.speakers, lines: plan.lines.length };
    if (!body.commit) return route.fulfill({ json: { ...view, databaseReady: true } });
    const id = "dddddddd-0000-4000-8000-000000000001";
    const first = db.recordings.find((r) => r.id === plan.order[0])!;
    db.recordings.push({ ...first, id, status: "ready", title: "Dock repair and the 2027 budget", summary: "Merged.", duration_ms: plan.duration_ms, storage_path: null, merged_from: plan.pieces, deleted_at: null });
    plan.lines.forEach((l, idx) => db.utterances.push({ recording_id: id, idx, ...l }));
    for (const it of mergeItems(db.items.filter((i) => body.ids.includes(i.recording_id as string)) as unknown as (MergeItem & Row)[], plan)) {
      db.items.push({ ...it, id: `eeeeeeee-0000-4000-8000-${String(db.items.length).padStart(12, "0")}`, recording_id: id });
    }
    db.recordings = db.recordings.map((r) => (body.ids.includes(r.id as string) ? { ...r, deleted_at: new Date().toISOString(), merged_into: id } : r));
    return route.fulfill({ json: { id, ...view } });
  });
  return posted;
}

test("two conversations merge into one, with the join shown, speakers matched and the originals in Trash", async ({ page }) => {
  const db = await mockBackend(page);
  const posted = await mockMerge(page, db);
  // The budget meeting's transcript: its Speaker A is the same person as the dock call's Speaker A.
  db.utterances.push(
    { recording_id: REC.budget, idx: 0, speaker: "A", start_ms: 0, end_ms: 5000, text: "Let's go through the 2027 equipment budget line by line." },
    { recording_id: REC.budget, idx: 1, speaker: "B", start_ms: 6000, end_ms: 11000, text: "Fuel is the line that moved most, about eight percent." },
  );
  await page.goto("/notes");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();

  // Press and hold the dock call, then Merge
  await page.getByTestId("note").filter({ hasText: "Call with Sam about the dock" }).click({ button: "right" });
  await page.getByTestId("merge-with").click();
  await expect(page).toHaveURL(/\/merge\?with=/);
  // Only finished conversations are offered; the failed and the still-transcribing ones are not.
  await expect(page.getByTestId("merge-candidate")).toHaveCount(1);
  await page.getByTestId("merge-candidate").getByRole("checkbox").check();
  await page.getByTestId("merge-preview").click();

  // The preview: in the order they were recorded, the gap between them, and who is who.
  const segs = page.getByTestId("merge-segment");
  await expect(segs).toHaveCount(2);
  await expect(segs.nth(0)).toContainText("1. Call with Sam about the dock");
  await expect(segs.nth(1)).toContainText("2. 2027 Budget Review");
  await expect(segs.nth(1).getByTestId("merge-seam")).toContainText(/hr .* after the one above/);
  await expect(page.getByTestId("merge-summary")).toContainText("4 speakers");
  await shot(page, "20-merge-preview");
  await segs.nth(1).getByLabel("Speaker A in 2027 Budget Review: Equipment and Fuel").selectOption("A");
  await expect(page.getByTestId("merge-summary")).toContainText("3 speakers");
  expect(posted.at(-1)!.speakers).toEqual({ [`${REC.budget}:A`]: "A" });

  // Reordering is the owner's call, and the preview follows it.
  await segs.nth(1).getByRole("button", { name: /Move .* up/ }).click();
  await expect(segs.nth(0)).toContainText("1. 2027 Budget Review");
  await segs.nth(0).getByRole("button", { name: /Move .* down/ }).click();
  await expect(segs.nth(0)).toContainText("1. Call with Sam about the dock");

  await page.getByTestId("merge-commit").click();
  await expect(page).toHaveURL(/\/notes\/dddddddd-0000-4000-8000-000000000001/);
  await expect(page.getByTestId("note-title")).toHaveText("Dock repair and the 2027 budget");

  // The transcript shows where each recording begins, and the matched speaker keeps one name.
  await page.getByTestId("tab-transcript").click();
  const seams = page.getByTestId("seam");
  await expect(seams).toHaveCount(2);
  await expect(seams.nth(0)).toContainText("Recording 1 of 2: Call with Sam about the dock");
  await expect(seams.nth(1)).toContainText("Recording 2 of 2: 2027 Budget Review");
  await expect(seams.nth(1)).toContainText(/· 23 hr \d+ min after recording 1 ended/);
  await expect(page.getByTestId("transcript")).toContainText("3 speakers");
  await shot(page, "21-merged-transcript");

  // One player for the whole merged conversation: a line from the second recording plays at its place on the joined timeline.
  await expect(page.getByTestId("player")).toBeVisible();
  await page.getByTestId("line").filter({ hasText: "Fuel is the line that moved most" }).click();
  await expect(page.getByTestId("player-time")).toContainText(/^18:06/);

  // The to-dos came across, with their place in the merged timeline.
  const survey = db.items.find((i) => i.recording_id === "dddddddd-0000-4000-8000-000000000001" && i.text === "Email Sam the property survey");
  expect(survey?.at_ms).toBe(412000);

  // The originals are in Trash, marked as merged, and gone from Notes.
  await page.getByRole("link", { name: "Notes" }).click();
  await expect(page.getByTestId("note").filter({ hasText: "Call with Sam about the dock" })).toHaveCount(0);
  await expect(page.getByTestId("note").filter({ hasText: "Dock repair and the 2027 budget" })).toHaveCount(1);
  await page.goto("/trash");
  await expect(page.getByTestId("trashed-merged")).toHaveCount(2);
});

/** A minute of real (silent) audio behind every signed link, so playback actually runs. */
async function silentAudio(page: Page) {
  const rate = 8000, n = rate * 60, wav = Buffer.alloc(44 + n, 128);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(n, 40);
  await page.route("**/object/sign/audio/x**", (route) => {
    const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers()["range"] ?? "");
    const from = m ? Number(m[1]) : 0, to = m?.[2] ? Number(m[2]) : wav.length - 1;
    return route.fulfill({ status: m ? 206 : 200, body: wav.subarray(from, to + 1), headers: { "content-type": "audio/wav", "accept-ranges": "bytes", ...(m ? { "content-range": `bytes ${from}-${to}/${wav.length}` } : {}) } });
  });
}

test("the lock screen's player controls drive the app's player, and a recording takes over from playback", async ({ page }) => {
  await mockBackend(page);
  await silentAudio(page);
  // Stands in for the lock screen: keeps the buttons the app hands to the phone, so the test can press them.
  await page.addInitScript(() => {
    const buttons: Record<string, ((d: object) => void) | null> = {};
    const real = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (a, h) => { buttons[a] = h as never; real(a, h); };
    (window as unknown as { buttons: unknown }).buttons = buttons;
  });
  const press = (action: string, d: object = {}) => page.evaluate(([a, x]) => (window as unknown as { buttons: Record<string, (d: object) => void> }).buttons[a as string](x as object), [action, d] as const);
  const lock = () => page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title ?? null, state: navigator.mediaSession.playbackState, play: Boolean((window as unknown as { buttons: Record<string, unknown> }).buttons.play) }));
  const at = async () => ((await page.getByTestId("player-time").locator("span").first().textContent()) ?? "0:0").split(":").reduce((t, x) => t * 60 + Number(x), 0);

  await page.goto(`/notes/${REC.dock}`);
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("tab-transcript").click();
  const toggle = page.getByTestId("player-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-label", "Pause");
  await expect.poll(lock).toEqual({ title: "Call with Sam about the dock", state: "playing", play: true });

  await press("seekforward");
  await expect.poll(at).toBeGreaterThanOrEqual(15);
  await press("seekto", { seekTime: 40 });
  await expect.poll(at).toBeGreaterThanOrEqual(40);
  await press("seekbackward", { seekOffset: 10 });
  await expect.poll(at).toBeLessThan(40);
  await press("pause");
  await expect(toggle).toHaveAttribute("aria-label", "Play");
  await expect.poll(async () => (await lock()).state).toBe("paused");
  await press("play");
  await expect(toggle).toHaveAttribute("aria-label", "Pause");
  expect(await at()).toBeGreaterThanOrEqual(30);

  // Recording takes over: the lock screen shows the recording instead of the player, and nothing can be played into the microphone.
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("bar-timer")).toBeVisible();
  await expect.poll(lock).toEqual({ title: "Recording", state: "none", play: true });
  await page.getByTestId("recording-close").click();
  await expect(page.getByTestId("strip")).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await page.getByRole("link", { name: "Notes" }).click();
  await page.getByTestId("note").filter({ hasText: "Call with Sam about the dock" }).click();
  await page.getByTestId("tab-transcript").click();
  await expect(page.getByTestId("transcript")).toBeVisible();
  await expect(toggle).toHaveCount(0);
  expect((await lock()).title).toBe("Recording"); // opening a conversation does not take the band away
  await page.getByTestId("stop-button").click();
  await expect.poll(lock).toEqual({ title: null, state: "none", play: false });
});

test("a to-do is swiped to complete or delete it, and Settings changes what each way does", async ({ page }) => {
  const db = await mockBackend(page);
  await page.goto("/todos");
  await page.getByLabel("Email").fill("daniel@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  const SURVEY = "Email Sam the property survey";
  const found = (text: string) => db.items.find((i) => i.text === text)!;
  const row = (text: string) => page.getByTestId("swipe-row").filter({ hasText: text });
  const swipe = async (text: string, by: number) => {
    await row(text).scrollIntoViewIfNeeded();
    const box = (await row(text).boundingBox())!;
    const x = by > 0 ? box.x + 60 : box.x + box.width - 60;
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + by, box.y + box.height / 2, { steps: 8 });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/swipe-${by}.png` });
    await page.mouse.up();
  };

  // A short swipe only shows the button. It neither changes the item nor opens its editor; a tap closes it.
  await swipe(SURVEY, 100);
  await expect(page.getByRole("button", { name: `Done ${SURVEY}` })).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("item-editor")).toHaveCount(0);
  expect(found(SURVEY).state).toBe("active");
  await page.waitForTimeout(400);
  await row(SURVEY).getByTestId("item-edit").click();
  await expect(page.getByTestId("item-editor")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Done ${SURVEY}` })).toHaveCSS("opacity", "0");

  // The button works, and so does Undo.
  await swipe(SURVEY, 100);
  await page.getByRole("button", { name: `Done ${SURVEY}` }).click();
  await expect.poll(() => found(SURVEY).state).toBe("done");
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => found(SURVEY).state).toBe("active");

  // A long swipe does it at once.
  await swipe(SURVEY, -260);
  await expect.poll(() => found(SURVEY).state).toBe("dismissed");
  await expect(row(SURVEY)).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("Deleted");
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(SURVEY)).toHaveCount(1);
  expect(found(SURVEY).state).toBe("active");

  // Settings changes both ways, and they are remembered.
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("swipe-right")).toHaveValue("done");
  await expect(page.getByTestId("swipe-left")).toHaveValue("delete");
  await page.getByTestId("swipe-right").selectOption({ label: "Off" });
  await page.getByTestId("swipe-left").selectOption({ label: "Tomorrow" });
  await page.reload();
  await expect(page.getByTestId("swipe-left")).toHaveValue("tomorrow");
  await page.getByRole("link", { name: "To-Dos" }).click();
  await swipe(SURVEY, 260);
  await swipe(SURVEY, -260);
  const nine = new Date(); nine.setDate(nine.getDate() + 1); nine.setHours(9, 0, 0, 0);
  await expect.poll(() => found(SURVEY)).toMatchObject({ state: "active", type: "reminder", due_at: nine.toISOString() });
  await expect(page.locator("section", { has: page.getByText("Upcoming", { exact: true }) })).toContainText(SURVEY);

  // The same inside the conversation it came from, where Undo takes the date away again.
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => found(SURVEY)).toMatchObject({ type: "todo", due_at: null });
  await page.goto(`/notes/${REC.dock}`);
  await swipe(SURVEY, -260);
  await expect.poll(() => found(SURVEY).due_at).toBe(nine.toISOString());
  await expect(row(SURVEY)).toContainText("Tomorrow, 9:00 AM");
});

for (const [width, size] of [[390, 17], [375, 19]]) test(`every row keeps to one line on a ${width}-point phone with ${size}-point text`, async ({ page }) => {
  const db = await mockBackend(page);
  // The longest things that happen: a month of meetings, a long folder name.
  db.recordings[0].duration_ms = 52_500_000;
  db.folders.push({ id: "cccccccc-0000-4000-8000-000000000001", user_id: USER_ID, name: "Ohio inbound and storage trailers", created_at: new Date().toISOString() });
  db.recordings.find((r) => r.id === REC.dock)!.folder_id = "cccccccc-0000-4000-8000-000000000001";
  db.people = [{ name: "Christopher Montgomery-Fitzgerald", conversations: 128 }];
  db.asks = [
    { name: "Christopher Montgomery-Fitzgerald", voices: [heard(1, REC.dock, "B")] },
    { name: null, voices: [heard(2, REC.budget, "B", { title: "2027 Budget Review: Equipment and Fuel for Every Yard" }), heard(3, REC.failed, "A")] },
  ];
  await page.addInitScript((px) => document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = `${px}px`; }), size);
  await page.setViewportSize({ width, height: 844 });
  /** What spilled onto a second line, and, among the app's own words, what was cut short. */
  const faults = (ownWords: boolean) => page.evaluate((ownWords) => {
    const out: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>(".line:not(.ask-this, .pick) > span, .one-line, .when, .btn, .text-btn, .count, .swipe-action, .section h2")) {
      // Where each run of words sits. The empty space a link takes in around it does not count.
      const tops: number[] = [];
      const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const words = document.createRange();
        words.selectNodeContents(texts.currentNode);
        for (const box of words.getClientRects()) if (box.width) tops.push(box.top);
      }
      if (!tops.length) continue;
      if (Math.max(...tops) - Math.min(...tops) > parseFloat(getComputedStyle(e).fontSize) * 0.9) out.push(`two lines: ${e.textContent}`);
      if (ownWords && e.scrollWidth > e.clientWidth + 1) out.push(`cut: ${e.textContent}`);
    }
    if (document.documentElement.scrollWidth > innerWidth) out.push("wider than the screen");
    return out;
  }, ownWords);

  await page.goto("/settings");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("usage")).toHaveText(/14 hr/);
  expect(await faults(true)).toEqual([]);
  await page.getByTestId("about-link").click();
  await expect(page.getByTestId("cost")).toContainText("$");
  expect(await faults(true)).toEqual([]);
  for (const [path, ready] of [["/notes", "note"], ["/todos", "item"], ["/folders", "folder"], ["/people", "ask"], [`/notes/${REC.dock}`, "who"]]) {
    await page.goto(path);
    await expect(page.getByTestId(ready).first()).toBeVisible();
    expect(await faults(false)).toEqual([]);
  }
  await page.goto("/people");
  await page.getByTestId("ask").first().getByRole("button", { name: /^2027|^Christopher|^Unnamed/ }).click();
  await expect(page.getByTestId("ask-sheet")).toBeVisible();
  expect(await faults(false)).toEqual([]);
});

/** One speaker of one conversation, as the server tells it: with a second of audio unless it says otherwise. */
const heard = (n: number, recordingId: string, speaker: string, o: Partial<Heard> = {}): Heard => ({
  id: `eeeeeeee-0000-4000-8000-00000000000${n}`, recordingId, speaker, title: "Call with Sam about the dock", startedAt: hours(-50),
  clip: { url: `${SUPABASE}/storage/v1/object/sign/audio/x?token=${n}`, from_ms: 2_000, to_ms: 3_000 }, quote: "Great. Then I can start the 16th.", ...o,
});

async function signInAt(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Stands in for the iPhone app's reminders (ios/VoiceNotes/Reminders.swift). */
async function iPhoneApp(page: Page, start: "off" | "denied" | "too old") {
  await page.addInitScript((start) => {
    Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) VoiceNotesApp/1" });
    if (start === "too old") return;
    const app = { state: start as string, asked: [] as string[], waiting: [] as { title: string; body: string; at: number }[] };
    Object.assign(window, { app, webkit: { messageHandlers: { reminders: { postMessage: async (m: { ask: string; reminders?: string }) => {
      app.asked.push(m.ask);
      if ((m.ask === "on" || m.ask === "off") && app.state !== "denied") app.state = m.ask;
      if (m.ask === "off") app.waiting = [];
      if (m.ask === "set") app.waiting = app.state === "on" ? JSON.parse(m.reminders!) : [];
      return app.state;
    } } } } });
  }, start);
}
type NativeApp = { app: { state: string; asked: string[]; waiting: { title: string; body: string; at: number }[] } };

test("Notifications in Settings is a switch, and in the iPhone app it hands the app the reminders to come", async ({ page }) => {
  const db = await mockBackend(page);
  await iPhoneApp(page, "off");
  await signInAt(page, "/todos");
  const waiting = () => page.evaluate(() => (window as unknown as NativeApp).app.waiting.map((r) => `${r.title}: ${r.body}`));
  const COUNTY = "Reminder from a recording: Call the county about the permit";
  // To-Dos says so where it matters, and the button there works too.
  await expect(page.getByTestId("push-banner")).toContainText("Notifications are off");
  await page.getByTestId("push-banner").getByRole("button", { name: "Turn On" }).click();
  await expect(page.getByTestId("push-banner")).toHaveCount(0);
  await expect.poll(waiting).toEqual([COUNTY]); // not the overdue one, nor the one without a date
  // Completed, it will not be announced. Opened again, it will.
  const county = page.getByTestId("item").filter({ hasText: "Call the county" });
  await county.getByRole("checkbox").click();
  await expect.poll(waiting).toEqual([]);
  await county.getByRole("checkbox").click();
  await expect.poll(waiting).toEqual([COUNTY]);

  await page.getByRole("link", { name: "Settings" }).click();
  const toggle = page.getByTestId("push-toggle");
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  expect(await waiting()).toEqual([]);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(waiting).toEqual([COUNTY]);
  await expect(page).toHaveURL(/\/settings$/);
  // A look-up that fails takes nothing away from what the phone already has.
  db.offline = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(() => db.dropped["/rest/v1/items"] ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  expect(await waiting()).toEqual([COUNTY]);
  // Signing out takes them off the phone.
  db.offline = false;
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("the Notifications switch says why when it cannot go on", async ({ page }) => {
  await mockBackend(page);
  await iPhoneApp(page, "too old");
  await signInAt(page, "/settings");
  await page.getByTestId("push-toggle").click();
  await expect(page.getByTestId("toast")).toContainText("newest Voice Notes app");
  await expect(page.getByTestId("push-toggle")).not.toBeChecked();
});

test("a refusal in iPhone is taken to iPhone's own switch, and the change is seen on coming back", async ({ page }) => {
  await mockBackend(page);
  await iPhoneApp(page, "denied");
  await signInAt(page, "/settings");
  const toggle = page.getByTestId("push-toggle");
  await toggle.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as NativeApp).app.asked)).toContain("on"); // the app opens iPhone's settings
  await expect(toggle).not.toBeChecked();
  await page.evaluate(() => { (window as unknown as NativeApp).app.state = "on"; document.dispatchEvent(new Event("visibilitychange")); });
  await expect(toggle).toBeChecked();
});

test("every row in Settings does what it is called, and Done goes back to where Settings was opened", async ({ page }) => {
  await mockBackend(page);
  await signInAt(page, "/folders");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("theme")).toBeVisible();
  // A row that leads somewhere leads to the screen of that name. Anything else is changed right here.
  const links = await page.locator("a.line").evaluateAll((list) => list.map((a) => [a.querySelector("span")!.textContent!, a.getAttribute("href")!]));
  expect(links.length).toBeGreaterThan(0);
  for (const [name, href] of links) {
    expect(href).not.toContain("#");
    await page.locator("a.line", { hasText: name }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    await page.getByTestId("back").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  }
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.getByTestId("theme")).toBeVisible(); // one stray tap does not sign out
  await page.getByTestId("done").click();
  await expect(page).toHaveURL(/\/folders$/);
});

test("without a connection no screen claims to be empty, and each has a way to try again and a way out", async ({ page }) => {
  const db = await mockBackend(page);
  await signInAt(page, `/notes/${REC.dock}`);
  await expect(page.getByTestId("note-summary")).toBeVisible();
  // The phone wakes with no connection yet: an open conversation stays open.
  db.offline = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByTestId("load-problem")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("note-summary")).toBeVisible();
  db.offline = false;
  await page.getByRole("button", { name: "Try Again" }).click();
  await expect(page.getByTestId("load-problem")).toHaveCount(0);
  // One that does not exist still has its way back.
  await page.goto("/notes/99999999-0000-4000-8000-000000000000");
  await expect(page.getByText("This conversation was not found")).toBeVisible();
  await expect(page.getByTestId("back")).toBeVisible();
  // The other screens, opened without a connection.
  await page.goto("/settings");
  await expect(page.getByTestId("theme")).toBeVisible();
  db.offline = true;
  await page.getByTestId("people-link").click();
  await expect(page.getByTestId("load-problem")).toContainText("People", { timeout: 20_000 });
  await expect(page.getByTestId("no-people")).toHaveCount(0);
  await page.getByTestId("back").click();
  await page.getByTestId("trash-link").click();
  await expect(page.getByTestId("load-problem")).toContainText("Trash", { timeout: 20_000 });
  await expect(page.getByText("Empty")).toHaveCount(0);
  for (const [tab, what] of [["To-Dos", "your to-dos"], ["Folders", "your folders"], ["Notes", "your notes"]]) {
    await page.locator("nav.tabs a", { hasText: tab }).click();
    await expect(page.getByTestId("load-problem")).toContainText(what, { timeout: 20_000 });
  }
  await page.getByTestId("search-button").click();
  await page.getByTestId("search").fill("survey");
  await expect(page.getByTestId("load-problem").last()).toContainText("the results", { timeout: 20_000 });
  await expect(page.getByText("No results")).toHaveCount(0);
});

test("deleting a to-do from its editor can be undone, as with a swipe", async ({ page }) => {
  const db = await mockBackend(page);
  await signInAt(page, "/todos");
  const row = page.getByTestId("item").filter({ hasText: "property survey" });
  await row.getByTestId("item-edit").click();
  await page.getByTestId("item-remove").click();
  await expect(row).toHaveCount(0);
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  expect(db.items.find((i) => i.text === "Email Sam the property survey")!.state).toBe("active");
});

test("tapping the tab you are on goes back to the top, and small words are easy to hit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await mockBackend(page);
  await signInAt(page, "/todos");
  await expect(page.getByTestId("item").first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.getByRole("link", { name: "To-Dos" }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  // The wording and the conversation it came from sit one above the other: each has its own full share of the row.
  const heights = await page.locator(".item-text, .source").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(32);
});

test("People names a voice across conversations, with a wrong match left out", async ({ page }) => {
  const db = await mockBackend(page);
  await silentAudio(page);
  db.people = [{ name: "Dan", conversations: 4 }];
  db.asks = [
    { name: null, voices: [heard(1, REC.failed, "A", { title: null, clip: null })] },
    { name: "Sam", voices: [heard(2, REC.dock, "B"), heard(3, REC.budget, "C", { title: "2027 Budget Review", quote: "Fuel moved most." })] },
    // Enough others that the list is cut short.
    ...[4, 5, 6, 7, 8, 9, 0].map((n) => ({ name: null, voices: [heard(n, REC.dock, "A")] })),
  ];
  await signInAt(page, "/settings");
  await expect(page.getByTestId("people-link")).toHaveText("People");
  await page.getByTestId("people-link").click();

  // The voice heard in the most conversations comes first, and a long list stays short until asked.
  const asks = page.getByTestId("ask");
  await expect(asks).toHaveCount(8);
  await expect(asks.first()).toContainText("Sam?");
  await expect(asks.first()).toContainText("2 conversations");
  await expect(asks.nth(1)).toContainText("Unnamed");
  await expect(asks.nth(1)).toContainText("Untitled recording");
  await expect(asks.nth(1).getByTestId("clip")).toBeDisabled(); // its audio is no longer kept
  await page.getByTestId("all-asks").click();
  await expect(asks).toHaveCount(9);
  await expect(page.getByTestId("all-asks")).toHaveCount(0);
  await expect(page.getByTestId("person")).toHaveText("Dan4 conversations");
  await shot(page, "22-people");

  // A few seconds of a voice: it stops by itself, and one takes over from another.
  const play = asks.first().getByTestId("clip"), other = asks.nth(2).getByTestId("clip");
  await play.click();
  await expect(play).toHaveAttribute("aria-label", /^Stop/);
  await expect(play).toHaveAttribute("aria-label", /^Play/, { timeout: 10_000 });
  await play.click();
  await other.click();
  await expect(other).toHaveAttribute("aria-label", /^Stop/);
  await expect(play).toHaveAttribute("aria-label", /^Play/);
  await other.click();
  await expect(other).toHaveAttribute("aria-label", /^Play/);

  // The way out changes nothing.
  const sheet = page.getByTestId("ask-sheet");
  await asks.first().getByText("Sam?").click();
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("Sam");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  await asks.first().getByText("Sam?").click();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  await asks.first().getByText("Sam?").click();
  await expect(sheet.getByTestId("heard")).toHaveCount(2);
  await expect(sheet.getByTestId("heard").nth(1)).toContainText("Fuel moved most.");
  await shot(page, "23-who-is-this");
  // Nothing to save without a name, or with everything left out.
  const save = page.getByTestId("people-save");
  await sheet.getByLabel("Name", { exact: true }).fill(" ");
  await expect(save).toBeDisabled();
  await sheet.getByLabel("Name", { exact: true }).fill("Sam Reed");
  await sheet.getByLabel("Same person in 2027 Budget Review").uncheck();
  await sheet.getByLabel("Same person in Call with Sam about the dock").uncheck();
  await expect(save).toBeDisabled();
  await sheet.getByLabel("Same person in Call with Sam about the dock").check();

  // A failure is told where it happened, and what was typed stays.
  db.voicesDown = true;
  await save.click();
  await expect(sheet.getByRole("alert")).toContainText("Could not save");
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("Sam Reed");
  db.voicesDown = false;
  await save.click();
  await expect(sheet).toHaveCount(0);
  expect(db.voices.filter((v) => v.do === "name").at(-1)).toEqual({ do: "name", name: "Sam Reed", voices: [heard(2, "", "").id], not: [heard(3, "", "").id] });
  await expect(page.getByTestId("person").filter({ hasText: "Sam Reed" })).toContainText("1 conversation");
  await expect(page.getByText("Sam?")).toHaveCount(0);
  expect(db.recordings.find((r) => r.id === REC.dock)!.speaker_names).toEqual({ B: "Sam Reed" });
  expect(db.recordings.find((r) => r.id === REC.budget)!.speaker_names).toBeUndefined();
});

test("People: a voice is not asked about again, a person is renamed, and a voice is forgotten", async ({ page }) => {
  const db = await mockBackend(page);
  db.people = [{ name: "Dan", conversations: 4 }, { name: "Sam", conversations: 0 }];
  db.asks = [{ name: null, voices: [heard(1, REC.dock, "B")] }];
  await signInAt(page, "/people");
  await page.getByTestId("ask").getByText("Unnamed").click();
  // Heard in one conversation only, so there is nothing to leave out.
  await expect(page.getByTestId("ask-sheet").getByRole("checkbox")).toHaveCount(0);
  await page.getByTestId("never-ask").click();
  await expect(page.getByTestId("ask-sheet")).toHaveCount(0);
  await expect(page.getByTestId("asks")).toHaveCount(0);
  expect(db.voices).toContainEqual({ do: "no", voices: [heard(1, "", "").id], name: null });

  const sheet = page.getByTestId("person-sheet"), person = page.getByTestId("person");
  await expect(person.filter({ hasText: "Sam" })).toHaveText("Sam"); // every conversation they were in is deleted
  await person.filter({ hasText: "Sam" }).click();
  await expect(page.getByTestId("people-save")).toBeDisabled();
  await shot(page, "24-person");
  await sheet.getByLabel("Name", { exact: true }).fill("Sam Reed");
  await page.getByTestId("people-save").click();
  await expect(sheet).toHaveCount(0);
  await expect(person.filter({ hasText: "Sam Reed" })).toHaveCount(1);
  expect(db.voices).toContainEqual({ do: "rename", from: "Sam", to: "Sam Reed" });

  // Taking a name someone else has makes them one person, so it is asked first.
  await person.filter({ hasText: "Sam Reed" }).click();
  await sheet.getByLabel("Name", { exact: true }).fill("dan");
  page.once("dialog", (d) => void d.dismiss());
  await page.getByTestId("people-save").click();
  await expect(sheet).toBeVisible();
  expect(db.voices.filter((v) => v.do === "rename")).toHaveLength(1);

  // So is forgetting.
  page.once("dialog", (d) => void d.dismiss());
  await page.getByTestId("forget-voice").click();
  await expect(sheet).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("forget-voice").click();
  await expect(sheet).toHaveCount(0);
  await expect(person).toHaveText("Dan4 conversations");
  expect(db.voices).toContainEqual({ do: "forget", name: "Sam Reed" });
  await person.click();
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("forget-voice").click();
  await expect(page.getByTestId("no-people")).toBeVisible();
  await page.getByTestId("back").click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId("people-link")).toHaveText("People");
});

test("a conversation asks who is speaking, one question at a time, and names nobody without a yes", async ({ page }) => {
  const db = await mockBackend(page);
  await silentAudio(page);
  db.asks = [
    { name: "Dan", voices: [heard(1, REC.dock, "A", { clip: null, quote: "I'll send you the survey tonight." })] },
    { name: "Sam", voices: [heard(2, REC.dock, "B"), heard(3, REC.budget, "C")] },
    { name: null, voices: [heard(4, REC.dock, "B")] },
  ];
  await signInAt(page, `/notes/${REC.dock}`);
  const who = page.getByTestId("who");
  await expect(who).toContainText("Is Speaker A Dan?");
  await expect(who).toContainText("I'll send you the survey tonight."); // no audio is kept, so what was said stands in
  await expect(who.getByTestId("clip")).toHaveCount(0);
  await shot(page, "25-is-this");
  await who.getByRole("button", { name: "No" }).click();
  await expect(who).toContainText("Is Speaker B Sam?");
  await expect.poll(() => db.voices).toContainEqual({ do: "no", voices: [heard(1, "", "").id], name: "Dan" });

  // A voice and the conversation's player never sound together.
  await page.getByTestId("tab-transcript").click();
  await expect(who).toBeVisible();
  await page.getByTestId("player-toggle").click();
  await expect(page.getByTestId("player-toggle")).toHaveAttribute("aria-label", "Pause");
  await who.getByTestId("clip").click();
  await expect(who.getByTestId("clip")).toHaveAttribute("aria-label", "Stop Speaker B");
  await expect(page.getByTestId("player-toggle")).toHaveAttribute("aria-label", "Play");
  await expect(who.getByTestId("clip")).toHaveAttribute("aria-label", "Play Speaker B", { timeout: 10_000 });
  await page.getByTestId("tab-zeus").click();
  await expect(who).toHaveCount(0);
  await page.getByTestId("tab-transcript").click();

  // A yes that could not be saved is taken back, and said.
  db.voicesDown = true;
  await who.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByTestId("toast")).toContainText("Could not save");
  await expect(who).toContainText("Is Speaker B Sam?");
  await expect(page.getByTestId("line").nth(1)).toContainText("Speaker B");
  db.voicesDown = false;
  await who.getByRole("button", { name: "Yes" }).click();
  await expect(who).toHaveCount(0);
  await expect(page.getByTestId("line").nth(1)).toContainText("Sam");
  // Only this conversation's voice: the other one it was heard in has not been looked at.
  await expect.poll(() => db.voices.at(-1)).toEqual({ do: "name", name: "Sam", voices: [heard(2, "", "").id] });
  // The server was asked once, however many tabs were looked at.
  expect(db.voices.filter((v) => v.do === "who")).toHaveLength(1);

  // Naming someone in the sheet settles the question about them.
  Object.assign(db.recordings.find((r) => r.id === REC.dock)!, { speaker_names: null });
  db.asks = [{ name: "Sam", voices: [heard(5, REC.dock, "B")] }];
  await page.reload();
  await expect(who).toContainText("Is Speaker B Sam?");
  await page.getByTestId("tab-transcript").click();
  await page.getByTestId("name-speakers").click();
  await page.getByLabel("Name for Speaker B").fill("Pat");
  db.asks = [{ name: "Dan", voices: [heard(6, REC.dock, "A")] }];
  await page.getByTestId("speaker-save").click();
  await expect(who).toContainText("Is Speaker A Dan?");

  // With everyone named there is nothing to ask the server.
  db.recordings.find((r) => r.id === REC.dock)!.speaker_names = { A: "Dan", B: "Sam" };
  db.voices = [];
  await page.reload();
  await expect(page.getByTestId("note-summary")).toBeVisible();
  await page.waitForTimeout(500);
  expect(db.voices).toEqual([]);
});

test("a new conversation asks once its voices have been listened to, a little after it is ready", async ({ page }) => {
  const db = await mockBackend(page);
  await signInAt(page, `/notes/${REC.busy}`);
  await expect(page.getByTestId("note-status")).toBeVisible();
  await page.waitForTimeout(500);
  expect(db.voices).toEqual([]); // nothing to ask while it is being written
  db.utterances.push({ recording_id: REC.busy, idx: 0, speaker: "A", start_ms: 0, end_ms: 4000, text: "Morning, it's me again." });
  Object.assign(db.recordings.find((r) => r.id === REC.busy)!, { status: "ready", title: "Morning call", summary: "A short call.", ready_at: new Date().toISOString() });
  await expect.poll(() => db.voices.length, { timeout: 15_000 }).toBe(1);
  await expect(page.getByTestId("who")).toHaveCount(0);
  db.asks = [{ name: "Sam", voices: [heard(1, REC.busy, "A")] }];
  await expect(page.getByTestId("who")).toContainText("Is Speaker A Sam?", { timeout: 20_000 });
  // Found, so it stops looking.
  const looks = db.voices.length;
  await page.waitForTimeout(10_000);
  expect(db.voices).toHaveLength(looks);
});
