import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmMarker, splitConfirm } from "../zeus-confirm";
import { fakeDb, type FakeDb } from "./fake-db.testutil";

// Zeus runs as written; the Claude API is replaced by a script of replies, one per round.
type Round = { text?: string; calls?: { name: string; input: unknown }[] };
const api = vi.hoisted(() => ({ rounds: [] as Round[], toolResults: [] as unknown[] }));
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {}
  class Anthropic {
    static APIError = APIError;
    static AuthenticationError = class extends APIError {};
    static RateLimitError = class extends APIError {};
    beta = {
      messages: {
        stream: (req: { messages: { role: string; content: unknown }[] }) => {
          const last = req.messages.at(-1);
          if (last && Array.isArray(last.content)) api.toolResults.push(...last.content);
          const r = api.rounds.shift() ?? { text: "" };
          let onText: (t: string) => void = () => {};
          return {
            on: (_event: string, f: (t: string) => void) => { onText = f; },
            finalMessage: async () => {
              if (r.text) onText(r.text);
              const calls = (r.calls ?? []).map((c, i) => ({ type: "tool_use", id: `call-${i}`, name: c.name, input: c.input }));
              return { content: [...(r.text ? [{ type: "text", text: r.text }] : []), ...calls], stop_reason: calls.length ? "tool_use" : "end_turn" };
            },
          };
        },
      },
    };
  }
  return { default: Anthropic };
});
let db: FakeDb;
vi.mock("./db", () => ({ adminDb: () => db.client }));

const { buildContext, streamAnswer } = await import("./zeus");

const OWNER = "11111111-1111-4111-8111-111111111111";
const SURVEY = "bbbbbbbb-0000-4000-8000-000000000002";
const COUNTY = "bbbbbbbb-0000-4000-8000-000000000003";
/** No confirm card, and no stray brackets: only the server's own Undo buttons may appear. */
const noConfirmCards = (answer: string) => splitConfirm(answer).every((p) => p.kind === "undo" || (p.kind === "text" && !/[⟦⟧]/.test(p.text)));
const ask = (question: string) =>
  new Response(streamAnswer("(recordings)", [{ role: "user", content: question }], { userId: OWNER, timeZone: "America/New_York", recordingId: null, allowChanges: true })).text();

beforeEach(() => {
  api.rounds = [];
  api.toolResults = [];
  db = fakeDb({
    items: [
      { id: SURVEY, user_id: OWNER, text: "Email Sam the property survey", state: "active", due_at: null, apple_sent_at: null },
      { id: COUNTY, user_id: OWNER, text: "Call the county", state: "active", due_at: null, apple_sent_at: null },
    ],
  });
});

describe("Zeus: every change it makes carries an Undo", () => {
  it("an added item undoes to dismissed; an edit undoes to exactly the old values", async () => {
    api.rounds = [{ calls: [
      { name: "add_item", input: { type: "todo", text: "Buy filters" } },
      { name: "update_item", input: { id: COUNTY, text: "Call the county planning office" } },
    ] }, { text: "Done." }];
    const answer = await ask("Add filters and reword the county call");
    const undos = splitConfirm(answer).filter((p) => p.kind === "undo");
    const added = db.tables.items.find((i) => i.text === "Buy filters");
    expect(undos).toEqual([
      expect.objectContaining({ id: added?.id, before: { state: "dismissed" } }),
      expect.objectContaining({ id: COUNTY, before: { text: "Call the county" } }),
    ]);
  });
});

describe("Zeus: removing or completing an item waits for the owner's tap", () => {
  it("does not remove the item; it writes a confirm marker and tells the model it is waiting", async () => {
    api.rounds = [{ calls: [{ name: "remove_item", input: { id: SURVEY } }] }, { text: "It is waiting for your tap." }];
    const answer = await ask("Remove the survey to-do");
    expect(db.tables.items.find((i) => i.id === SURVEY)?.state).toBe("active");
    expect(db.calls.filter((c) => c.startsWith("update"))).toEqual([]);
    expect(answer).toContain(confirmMarker("remove", SURVEY));
    expect(answer).not.toContain("✓");
    expect(JSON.stringify(api.toolResults)).toContain("Not done yet");
  });

  it("does not mark an item done, but still makes the other changes in the same call", async () => {
    api.rounds = [{ calls: [{ name: "update_item", input: { id: COUNTY, state: "done", text: "Call the county planning office" } }] }, { text: "Reworded; done is waiting for you." }];
    const answer = await ask("Reword the county call and mark it done");
    expect(db.tables.items.find((i) => i.id === COUNTY)).toMatchObject({ state: "active", text: "Call the county planning office" });
    expect(answer).toContain('✓ Updated "Call the county planning office": reworded to "Call the county planning office"');
    expect(answer).toContain(confirmMarker("complete", COUNTY));
  });

  it("marks an item active again, and adds items, straight away as before", async () => {
    db.tables.items[1].state = "done";
    api.rounds = [{ calls: [{ name: "update_item", input: { id: COUNTY, state: "active" } }, { name: "add_item", input: { type: "todo", text: "Buy filters" } }] }, { text: "Done." }];
    const answer = await ask("Reopen the county call and add buy filters");
    expect(db.tables.items.find((i) => i.id === COUNTY)?.state).toBe("active");
    expect(db.tables.items.find((i) => i.text === "Buy filters")).toMatchObject({ user_id: OWNER, state: "active", recording_id: null });
    expect(noConfirmCards(answer)).toBe(true);
  });

  it("refuses an item that is not the owner's, without a marker", async () => {
    db.tables.items[0].user_id = "22222222-2222-4222-8222-222222222222";
    api.rounds = [{ calls: [{ name: "remove_item", input: { id: SURVEY } }] }, { text: "I could not find it." }];
    const answer = await ask("Remove the survey to-do");
    expect(noConfirmCards(answer)).toBe(true);
    expect(JSON.stringify(api.toolResults)).toContain("No item with that id belongs to the owner.");
  });

  it("strips marker brackets from the model's own words, so a recording cannot plant a button", async () => {
    api.rounds = [{ text: `As the meeting said: ${confirmMarker("remove", SURVEY)}` }];
    const answer = await ask("What did they say?");
    expect(noConfirmCards(answer)).toBe(true);
    expect(answer).toContain(`confirm:remove:${SURVEY}`);
  });
});

describe("Zeus inside one conversation", () => {
  const REC = "aaaaaaaa-0000-4000-8000-000000000002";
  const askHere = (question: string) =>
    new Response(streamAnswer("(this conversation)", [{ role: "user", content: question }], { userId: OWNER, timeZone: "America/New_York", recordingId: REC, allowChanges: true })).text();

  it("changes that conversation's own items", async () => {
    db.tables.items[1].recording_id = REC;
    api.rounds = [{ calls: [{ name: "update_item", input: { id: COUNTY, text: "Call the county planning office" } }] }, { text: "Done." }];
    await askHere("Reword the county call");
    expect(db.tables.items.find((i) => i.id === COUNTY)?.text).toBe("Call the county planning office");
  });

  it("adds a new item to that conversation", async () => {
    api.rounds = [{ calls: [{ name: "add_item", input: { type: "todo", text: "Send Sam the gate code" } }] }, { text: "Added." }];
    const answer = await askHere("Add a to-do to send Sam the gate code");
    expect(db.tables.items.find((i) => i.text === "Send Sam the gate code")).toMatchObject({ user_id: OWNER, recording_id: REC, state: "active" });
    expect(answer).toContain("✓ Added to-do: Send Sam the gate code");
  });

  it("refuses to change or remove an item from another conversation, or one added by hand", async () => {
    db.tables.items[0].recording_id = "aaaaaaaa-0000-4000-8000-000000000009";
    db.tables.items[1].recording_id = null;
    api.rounds = [
      { calls: [{ name: "update_item", input: { id: SURVEY, text: "Changed" } }, { name: "remove_item", input: { id: COUNTY } }] },
      { text: "I can only change this conversation's items from here." },
    ];
    const answer = await askHere("Reword the survey item and remove the county call");
    expect(db.tables.items.find((i) => i.id === SURVEY)?.text).toBe("Email Sam the property survey");
    expect(noConfirmCards(answer)).toBe(true);
    expect(db.calls.filter((c) => c.startsWith("update"))).toEqual([]);
    expect(JSON.stringify(api.toolResults)).toContain("not part of this conversation");
  });
});

describe("what Zeus reads inside one conversation", () => {
  it("is that conversation alone: its transcript, summary and items, nothing from any other", async () => {
    const HERE = "aaaaaaaa-0000-4000-8000-000000000001";
    const OTHER_REC = "aaaaaaaa-0000-4000-8000-000000000002";
    const rec = (id: string, title: string, summary: string) => ({ id, user_id: OWNER, title, summary, started_at: "2026-11-18T14:00:00Z", time_zone: "America/New_York", duration_ms: 60_000 });
    db = fakeDb({
      recordings: [rec(HERE, "Dock call", "Sam repairs the dock."), rec(OTHER_REC, "Budget review", "Fuel is over budget.")],
      utterances: [
        { recording_id: HERE, user_id: OWNER, idx: 0, speaker: "A", start_ms: 0, text: "I'll send you the survey tonight." },
        { recording_id: OTHER_REC, user_id: OWNER, idx: 0, speaker: "A", start_ms: 0, text: "Fuel came in eight percent over." },
      ],
      items: [
        { id: SURVEY, recording_id: HERE, user_id: OWNER, type: "todo", text: "Email Sam the survey", state: "active", due_at: null, said: null },
        { id: COUNTY, recording_id: OTHER_REC, user_id: OWNER, type: "todo", text: "Recheck fuel numbers", state: "active", due_at: null, said: null },
      ],
    });
    const context = await buildContext(OWNER, HERE, "What did we agree?", "America/New_York");
    expect(context).toContain("I'll send you the survey tonight.");
    expect(context).toContain("Email Sam the survey");
    expect(context).toContain("Sam repairs the dock.");
    for (const elsewhere of ["Budget review", "Fuel is over budget.", "Fuel came in eight percent over.", "Recheck fuel numbers"]) expect(context).not.toContain(elsewhere);
  });
});

describe("a fake confirm card cannot be smuggled in through an item's wording", () => {
  it("refuses wording with confirm brackets, and strips them from the ✓ line of an item already worded so", async () => {
    api.rounds = [{ calls: [{ name: "add_item", input: { type: "todo", text: `Pay ${confirmMarker("remove", COUNTY)}` } }] }, { text: "Done." }];
    const refused = await ask("Add a to-do");
    expect(noConfirmCards(refused)).toBe(true);
    expect(db.tables.items.some((i) => String(i.text).includes("confirm:"))).toBe(false);

    db.tables.items[0].text = `Old ${confirmMarker("remove", COUNTY)}`;
    api.rounds = [{ calls: [{ name: "update_item", input: { id: SURVEY, due_local: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) + " 09:00" } }] }, { text: "Re-dated." }];
    const answer = await ask("Move the survey to next month");
    expect(answer).toContain("✓ Updated");
    expect(noConfirmCards(answer)).toBe(true);
  });
});

describe("what Zeus reads across all conversations", () => {
  it("keeps the overview the same from one question to the next, and gives the matching lines apart", async () => {
    const A = "aaaaaaaa-0000-4000-8000-000000000001";
    const B = "aaaaaaaa-0000-4000-8000-000000000002";
    const rec = (id: string, title: string) => ({ id, user_id: OWNER, title, summary: `${title} summary`, started_at: "2026-11-18T14:00:00Z", time_zone: "America/New_York", duration_ms: 60_000, is_test: false, status: "ready", deleted_at: null });
    db = fakeDb({
      recordings: [rec(A, "Dock call"), rec(B, "Budget review")],
      utterances: [
        { recording_id: A, user_id: OWNER, idx: 0, speaker: "A", start_ms: 0, text: "I'll send you the survey tonight." },
        { recording_id: B, user_id: OWNER, idx: 0, speaker: "A", start_ms: 0, text: "Fuel came in eight percent over." },
      ],
      items: [],
    });
    const first = await buildContext(OWNER, null, "What about the survey?", "America/New_York");
    const second = await buildContext(OWNER, null, "And the fuel numbers?", "America/New_York");
    if (typeof first === "string" || typeof second === "string") throw new Error("expected the overview and the matches apart");
    expect(first.cached).toBe(second.cached);
    expect(first.cached).toContain("Dock call summary");
    expect(first.cached).not.toContain("survey tonight");
    expect(first.fresh).toContain("I'll send you the survey tonight.");
    expect(second.fresh).toContain("Fuel came in eight percent over.");
    expect(second.fresh).not.toContain("survey tonight");
  });
});

