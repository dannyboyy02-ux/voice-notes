import { expect, test, type Page, type Route, type WebSocketRoute } from "@playwright/test";

const SUPABASE = "https://mock-project.supabase.test";
const USER_ID = "11111111-2222-4333-8444-555555555555";
const FOLDER_ID = "cccccccc-0000-4000-8000-000000000001";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "*",
  "access-control-allow-headers": "*",
  "access-control-expose-headers": "Location, Upload-Offset, Upload-Length, Tus-Resumable, Content-Range",
};

// Every page must work under the app's Content-Security-Policy: any refusal the browser logs fails the test.
let cspRefusals: string[] = [];
test.beforeEach(({ page }) => {
  cspRefusals = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) cspRefusals.push(m.text()); });
});
test.afterEach(() => { expect(cspRefusals).toEqual([]); });

const UPLOAD_COLUMNS = ["id", "user_id", "started_at", "time_zone", "duration_ms", "storage_path", "mime_type", "bytes", "part", "folder_id"];
type Mock = { kicks: number; uploadedBytes: number; uploadLength: number; pieces: number; objectName: string; rows: Record<string, unknown>[]; uploadAuth: string };

/** Stands in for Supabase (login, resumable storage, database) and this app's own sync route. */
async function mockBackend(page: Page): Promise<Mock> {
  const mock: Mock = { kicks: 0, uploadedBytes: 0, uploadLength: 0, pieces: 0, objectName: "", rows: [], uploadAuth: "" };
  const json = (route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) =>
    route.fulfill({ status, headers: { ...CORS, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  await page.route("**/api/config", (route) =>
    json(route, { supabaseUrl: SUPABASE, supabaseAnonKey: "anon-key", vapidPublicKey: null, missing: [] }));
  await page.route("**/api/sync", (route) => json(route, { ok: true, userId: USER_ID, missing: [], databaseReady: true }));
  await page.route("**/api/kick", (route) => { mock.kicks++; return json(route, { accepted: true }, 202); });
  await page.route("**/api/zeus", (route) => {
    const body = route.request().postDataJSON() as { recordingId: string | null; messages: { content: string }[] };
    return route.fulfill({ status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: `You asked: ${body.messages.at(-1)?.content} (scope: ${body.recordingId ?? "all"})` });
  });

  await page.route(`${SUPABASE}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });

    if (url.pathname === "/auth/v1/token") {
      const now = Math.floor(Date.now() / 1000);
      const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
      const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER_ID, role: "authenticated", exp: now + 3600 })}.sig`;
      const user = { id: USER_ID, aud: "authenticated", role: "authenticated", email: "me@example.com", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
      return json(route, { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "refresh", user });
    }

    if (url.pathname.startsWith("/storage/v1/upload/resumable")) {
      const tus = { ...CORS, "tus-resumable": "1.0.0" };
      const size = req.postDataBuffer()?.length ?? 0;
      if (req.method() === "POST") {
        mock.uploadAuth = req.headers()["authorization"] ?? "";
        mock.uploadLength = Number(req.headers()["upload-length"]);
        const meta = Object.fromEntries((req.headers()["upload-metadata"] ?? "").split(",").map((kv) => {
          const [k, v] = kv.trim().split(" ");
          return [k, Buffer.from(v ?? "", "base64").toString()];
        }));
        mock.objectName = `${meta.bucketName}/${meta.objectName}`;
        mock.uploadedBytes = size;
        if (size) mock.pieces++;
        return route.fulfill({ status: 201, headers: { ...tus, location: `${SUPABASE}/storage/v1/upload/resumable/upload-1`, "upload-offset": String(mock.uploadedBytes) } });
      }
      if (req.method() === "PATCH") {
        mock.uploadedBytes += size;
        mock.pieces++;
        return route.fulfill({ status: 204, headers: { ...tus, "upload-offset": String(mock.uploadedBytes) } });
      }
      return route.fulfill({ status: 200, headers: { ...tus, "upload-offset": String(mock.uploadedBytes), "upload-length": String(mock.uploadLength) } });
    }

    if (url.pathname === "/rest/v1/recordings") {
      // As in supabase/setup.sql, the phone may write only these columns; the database refuses any other.
      const refused = (cols: string[], allowed: string[]) => cols.filter((c) => !allowed.includes(c));
      const denied = (cols: string[]) => json(route, { code: "42501", message: `permission denied for table recordings (${cols.join(", ")})` }, 403);
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
        const bad = refused(rows.flatMap(Object.keys), UPLOAD_COLUMNS);
        if (bad.length) return denied(bad);
        for (const row of rows) {
          if (!mock.rows.some((r) => r.id === row.id)) mock.rows.push({ title: null, deleted_at: null, status: "uploaded", ...row });
        }
        return json(route, [], 201);
      }
      if (req.method() === "PATCH") {
        const target = url.searchParams.get("id")?.replace("eq.", "");
        const patch = req.postDataJSON() as Record<string, unknown>;
        const bad = refused(Object.keys(patch), ["folder_id", "deleted_at"]);
        if (bad.length) return denied(bad);
        mock.rows = mock.rows.map((r) => (r.id === target ? { ...r, ...patch } : r));
        return json(route, [], 200);
      }
      if (req.method() === "DELETE") {
        const gone = url.searchParams.get("id")?.replace("eq.", "");
        mock.rows = mock.rows.filter((r) => r.id !== gone);
        return json(route, [], 200);
      }
      const wantsObject = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      const id = url.searchParams.get("id")?.replace("eq.", "");
      const filter = url.searchParams.get("deleted_at");
      const rows = (id ? mock.rows.filter((r) => r.id === id) : mock.rows).filter((r) =>
        filter === "is.null" ? !r.deleted_at : filter === "not.is.null" ? !!r.deleted_at : true);
      return json(route, wantsObject ? (rows[0] ?? null) : rows, 200, { "content-range": `0-${rows.length}/${rows.length}` });
    }
    if (url.pathname === "/rest/v1/folders") {
      const folder = { id: FOLDER_ID, name: "Imports", created_at: new Date().toISOString() };
      return json(route, (req.headers()["accept"] ?? "").includes("vnd.pgrst.object") ? folder : [folder], 200, { "content-range": "0-0/1" });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) return json(route, {});
    if (url.pathname.startsWith("/rest/v1/")) return json(route, [], 200, { "content-range": "*/0" });
    return json(route, {});
  });
  return mock;
}

test("records with a fake microphone and reaches uploaded", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");

  // Login is email and password typed in the app.
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();

  const button = page.getByTestId("record-button");
  await expect(button).toHaveAttribute("aria-label", "Start recording");
  await button.click();
  await expect(button).toHaveAttribute("aria-label", "Pause recording");

  // Chunks are written to on-phone storage while recording, before anything is uploaded.
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });
  const whileRecording = await page.evaluate(
    () => new Promise<{ chunks: number; state: string }>((resolve, reject) => {
      const open = indexedDB.open("voice-notes");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(["sessions", "chunks"]);
        const sessions = tx.objectStore("sessions").getAll();
        const chunks = tx.objectStore("chunks").count();
        tx.oncomplete = () => resolve({ chunks: chunks.result, state: sessions.result[0]?.state });
      };
    }),
  );
  expect(whileRecording.state).toBe("recording");
  expect(whileRecording.chunks).toBeGreaterThanOrEqual(1);
  expect(mock.uploadedBytes).toBe(0);

  await page.getByTestId("stop-button").click();

  // The recording appears with the server status "uploaded".
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
  const row = mock.rows[0] as { id: string; status: string; bytes: number; storage_path: string; time_zone: string; user_id: string; mime_type: string };
  expect(row.status).toBe("uploaded");
  expect(row.user_id).toBe(USER_ID);
  expect(row.time_zone).toBeTruthy();

  // The audio went straight to storage as a resumable upload, whole, under the owner's folder.
  expect(mock.uploadLength).toBeGreaterThan(1000);
  expect(mock.uploadedBytes).toBe(mock.uploadLength);
  expect(row.bytes).toBe(mock.uploadLength);
  expect(mock.objectName).toBe(`audio/${row.storage_path}`);
  expect(row.storage_path.startsWith(`${USER_ID}/${row.id}.`)).toBe(true);
  expect(mock.uploadAuth).toMatch(/^Bearer /);

  // The phone tells the server at once, so processing does not wait for the scheduler's next minute.
  expect(mock.kicks).toBe(1);

  // Only after the server confirmed the row is the audio removed from the phone.
  await expect(page.getByTestId("local-session")).toHaveCount(0);
  const left = await page.evaluate(
    () => new Promise<number>((resolve) => {
      const open = indexedDB.open("voice-notes");
      open.onsuccess = () => {
        const count = open.result.transaction("chunks").objectStore("chunks").count();
        count.onsuccess = () => resolve(count.result);
      };
    }),
  );
  expect(left).toBe(0);
});

test("keeps the audio on the phone when the upload fails, and recovers on reopen", async ({ page }) => {
  const mock = await mockBackend(page);
  // Storage is down for now.
  await page.route(`${SUPABASE}/storage/v1/upload/resumable**`, (route) =>
    route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: CORS }) : route.fulfill({ status: 400, headers: CORS, body: "bad request" }));
  await page.goto("/");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  const button = page.getByTestId("record-button");
  await button.click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });
  await page.getByTestId("stop-button").click();

  await expect(page.getByTestId("local-session")).toContainText("Upload did not finish", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(0);

  // Storage comes back. Reopening the app sends what was saved on the phone.
  await page.unroute(`${SUPABASE}/storage/v1/upload/resumable**`);
  await page.reload();
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
  expect(mock.uploadedBytes).toBe(mock.uploadLength);
  await expect(page.getByTestId("local-session")).toHaveCount(0);
});

test("recovers a recording after the app is closed mid-recording", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });

  // The app dies without Stop being tapped.
  await page.reload();
  await expect(page.getByTestId("recover")).toContainText("Unfinished recording");
  expect(mock.rows).toHaveLength(0);
  await page.getByRole("button", { name: "Recover" }).click();

  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
  expect(mock.uploadedBytes).toBeGreaterThan(100);
  expect(mock.uploadedBytes).toBe(mock.uploadLength);
});

test("a second tab shows a running recording as running, cannot disturb it, and can finish it", async ({ page, context }) => {
  const mock = await mockBackend(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });

  const second = await context.newPage();
  const mock2 = await mockBackend(second);
  await second.goto("/");
  await expect(second.getByTestId("elsewhere")).toContainText("Recording in another tab");
  await expect(second.getByTestId("recover")).toHaveCount(0);
  await second.getByTestId("record-button").click();
  await expect(second.getByTestId("rec-notice")).toContainText("Already recording in another tab");
  await expect(second.getByTestId("bar-timer")).toHaveCount(0);
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");

  await second.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page.getByTestId("bar-timer")).toHaveCount(0, { timeout: 10_000 });
  await expect(second.getByTestId("elsewhere")).toHaveCount(0, { timeout: 10_000 });
  // Sent once, by whichever tab got there first, and nothing is left behind in either.
  await expect.poll(() => mock.rows.length + mock2.rows.length, { timeout: 20_000 }).toBe(1);
  for (const p of [page, second]) {
    await expect(p.getByTestId("local-session")).toHaveCount(0);
    await expect(p.getByTestId("recover")).toHaveCount(0);
  }
  const sent = mock.rows.length ? mock : mock2;
  expect(sent.uploadedBytes).toBe(sent.uploadLength);
});

/** Makes a page behave as the app opened from its iPhone Home Screen icon (or as the iPhone app), and keeps the Safari addresses it opens. */
async function homeScreenApp(page: Page, iPhoneApp = false) {
  await page.addInitScript((iPhoneApp) => {
    const w = window as unknown as { opened: string[]; away: (h: boolean) => void };
    let hidden = false;
    Object.defineProperty(navigator, "standalone", { get: () => !iPhoneApp });
    Object.defineProperty(navigator, "userAgent", { get: () => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)${iPhoneApp ? " VoiceNotesApp/1" : ""}` });
    Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
    w.away = (h) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };
    w.opened = [];
    document.addEventListener("click", (e) => {
      const href = (e.target as HTMLAnchorElement).href;
      if (typeof href === "string" && href.startsWith("x-safari-")) { e.preventDefault(); w.opened.push(href); }
    }, true);
  }, iPhoneApp);
}

/** Stands in for Supabase Realtime: passes broadcasts between the pages that joined the same channel. */
function realtimeHub() {
  const joined: { ws: WebSocketRoute; topic: string }[] = [];
  const passed: { event: string; payload: unknown }[] = [];
  const attach = (page: Page) => page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    ws.onClose(() => { for (let i = joined.length - 1; i >= 0; i--) if (joined[i].ws === ws) joined.splice(i, 1); });
    ws.onMessage((raw) => {
      if (typeof raw === "string") {
        const [joinRef, ref, topic, event] = JSON.parse(raw) as string[];
        if (event === "phx_join") joined.push({ ws, topic });
        ws.send(JSON.stringify([joinRef, ref, topic, "phx_reply", { status: "ok", response: event === "phx_join" ? { postgres_changes: [] } : {} }]));
        return;
      }
      // Broadcasts are sent in a packed form: seven length bytes, then the names, then the message.
      const [, a, b, c, d, e] = raw;
      let at = 7 + a + b;
      const text = (n: number) => { const t = raw.subarray(at, at + n).toString(); at += n; return t; };
      const topic = text(c), event = text(d);
      at += e;
      const payload = JSON.parse(raw.subarray(at).toString()) as unknown;
      passed.push({ event, payload });
      for (const j of joined) if (j.ws !== ws && j.topic === topic) j.ws.send(JSON.stringify([null, null, topic, "broadcast", { type: "broadcast", event, payload }]));
    });
  });
  return { attach, passed };
}

test("the app shows and steers the recording that Safari makes, and lists it when it is sent", async ({ page, browser }) => {
  const hub = realtimeHub();
  // Separate storage, as on iPhone.
  const other = await browser.newContext({ permissions: ["microphone"], viewport: { width: 390, height: 844 } });
  const safari = await other.newPage();
  await mockBackend(page);
  const mock = await mockBackend(safari);
  await hub.attach(page);
  await hub.attach(safari);
  await homeScreenApp(page);
  await signIn(page);
  await signIn(safari);
  await expect(safari.getByTestId("record-button")).toBeVisible();

  await page.getByTestId("record-button").click();
  const address = await page.evaluate(() => (window as unknown as { opened: string[] }).opened[0]);
  await page.evaluate(() => (window as unknown as { away: (h: boolean) => void }).away(true));
  await safari.goto("about:blank");
  await safari.goto(address.replace("x-safari-", ""));
  await expect(safari.getByTestId("bar-timer")).toContainText("Recording", { timeout: 10_000 });
  expect(new URL(safari.url()).hash).toBe("");

  // Back in the app: the same recording, with the same clock and buttons.
  await page.evaluate(() => (window as unknown as { away: (h: boolean) => void }).away(false));
  await expect(page.getByTestId("bar-timer")).toContainText("Recording", { timeout: 10_000 });
  // Nothing on either screen explains itself, and no sound level is drawn where none is heard.
  await expect(page.getByText(/Safari|go back/)).toHaveCount(0);
  await expect(safari.getByText(/Safari|go back/)).toHaveCount(0);
  await expect(page.getByTestId("recording-screen")).toBeVisible();
  await expect(page.getByTestId("levels")).toHaveCount(0);
  await expect(safari.getByTestId("levels")).toHaveCount(1);
  await expect.poll(async () => Math.abs((await seconds(page)) - (await seconds(safari)))).toBeLessThanOrEqual(1);
  await page.getByTestId("record-button").click();
  await expect(safari.getByTestId("bar-timer")).toContainText("Paused");
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  await page.getByTestId("record-button").click();
  await expect(safari.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");

  // Closed and opened again, the app finds the recording.
  await page.reload();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording", { timeout: 10_000 });
  await page.waitForTimeout(2500);

  await page.getByTestId("stop-button").click();
  await expect(safari.getByTestId("bar-timer")).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId("bar-timer")).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => mock.rows.length, { timeout: 20_000 }).toBe(1);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("voice-notes-safari")), { timeout: 10_000 }).toBeNull();
  await expect(page.getByTestId("rec-notice")).toHaveCount(0);
  await expect.poll(() => safari.evaluate(() => navigator.mediaSession.metadata?.title ?? null)).toBeNull();

  // Only the recorder's state and button presses passed between them.
  const kinds = new Set(hub.passed.map((m) => (m.payload as { kind?: string; ask?: string }).kind ?? (m.payload as { ask: string }).ask));
  expect([...kinds].sort()).toEqual(["done", "pause", "recording", "resume", "sending", "state", "stop"]);
  await other.close();
});

/** Stands in for the iPhone app's own recorder (ios/VoiceNotes), which survives a reload of the page. */
async function nativeRecorder(page: Page, bytes: number) {
  await page.addInitScript((bytes) => {
    const saved = JSON.parse(sessionStorage.getItem("native") ?? "null") as { phase: string; done: object[] } | null;
    const startedAt = Date.now() - 61_000;
    const app = { phase: saved?.phase ?? "idle", done: saved?.done ?? [], asked: [] as string[], refuse: false };
    const keep = () => sessionStorage.setItem("native", JSON.stringify({ phase: app.phase, done: app.done }));
    const status = () => ({ phase: app.phase, held: false, activeMs: app.phase === "idle" ? 0 : 61_000, startedAt, bytes: 0, level: 0.5 });
    const voiceNotes = () => (window as unknown as { voiceNotes: { heard: (s: object) => void; collect: () => Promise<void> } }).voiceNotes;
    const finish = async () => {
      app.phase = "idle";
      app.done = [{ id: "aaaaaaaa-0000-4000-8000-00000000000a", startedAt, timeZone: "America/New_York", reason: "stopped",
        parts: [{ id: "aaaaaaaa-0000-4000-8000-00000000000a", mimeType: "audio/mp4", bytes, durationMs: 61_000 }] }];
      keep();
      await voiceNotes().collect();
    };
    const postMessage = async (m: { ask: string; offset: number }) => {
      if (m.ask !== "status" && m.ask !== "read") app.asked.push(m.ask);
      if (m.ask === "start") { if (app.refuse) throw new Error("NotAllowed"); app.phase = "recording"; }
      if (m.ask === "pause") app.phase = "paused";
      if (m.ask === "resume") app.phase = "recording";
      if (m.ask === "finish") void finish();
      if (m.ask === "finished") return JSON.stringify(app.done);
      if (m.ask === "read") return btoa("x".repeat(Math.min(1024 * 1024, bytes - m.offset)));
      if (m.ask === "taken") { app.done = []; keep(); return true; }
      keep();
      return JSON.stringify(status());
    };
    Object.assign(window, { webkit: { messageHandlers: { recorder: { postMessage } } }, app: Object.assign(app, { finish, say: () => voiceNotes().heard(status()), pause: () => { app.phase = "paused"; keep(); voiceNotes().heard(status()); } }) });
  }, bytes);
}
type App = { app: { asked: string[]; refuse: boolean; done: object[]; finish: () => Promise<void>; pause: () => void } };

test("the iPhone app's own recorder is shown and steered here, survives a reload, and is sent when finished on the lock screen", async ({ page }) => {
  const bytes = 2_500_000;
  const mock = await mockBackend(page);
  await homeScreenApp(page, true);
  await nativeRecorder(page, bytes);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("timer")).toContainText("1:0");
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([]); // never through Safari
  expect(await page.evaluate(() => navigator.mediaSession.metadata)).toBeNull(); // one band on the lock screen: the app's own
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await page.evaluate(() => (window as unknown as App).app.pause()); // on the lock screen
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  // Put away and opened again while paused: the sound so far is still drawn.
  await page.getByTestId("recording-close").click();
  await page.getByTestId("strip-open").click();
  await expect(page.getByTestId("levels")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("strip")).toContainText("Paused");
  expect(mock.rows).toHaveLength(0);

  // Finished on the lock screen. The app waits for this to return, so by then the recording has been sent.
  await page.evaluate(() => (window as unknown as App).app.finish());
  expect(mock.rows).toHaveLength(1);
  expect(mock.rows[0]).toMatchObject({ id: "aaaaaaaa-0000-4000-8000-00000000000a", mime_type: "audio/mp4", duration_ms: 61_000, bytes, part: 1, time_zone: "America/New_York" });
  expect(mock.uploadedBytes).toBe(bytes);
  expect(await page.evaluate(() => (window as unknown as App).app.done)).toEqual([]);
  await expect(page.getByTestId("strip")).toHaveCount(0);

  await page.goto("/settings");
  await expect(page.getByTestId("push-state")).toHaveText("Off");
});

test("a recording the iPhone app finished while this page was away is collected on opening, and a refused microphone is said", async ({ page }) => {
  const mock = await mockBackend(page);
  await homeScreenApp(page, true);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("native")) return;
    const part = { id: "bbbbbbbb-0000-4000-8000-00000000000b", mimeType: "audio/mp4", bytes: 5000, durationMs: 9000 };
    sessionStorage.setItem("native", JSON.stringify({ phase: "idle", done: [{ id: part.id, startedAt: Date.now() - 60_000, timeZone: "UTC", reason: "interrupted", parts: [part] }] }));
  });
  await nativeRecorder(page, 5000);
  await signIn(page);
  await expect.poll(() => mock.rows.length, { timeout: 10_000 }).toBe(1);
  await expect(page.getByTestId("rec-notice")).toContainText("cut off");
  await page.evaluate(() => { (window as unknown as App).app.refuse = true; });
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("rec-error")).toContainText("not allowed");
});

/** Stands in for the iPhone app's part that looks after watch recordings. Null: an iPhone app from before that. */
async function watchApp(page: Page, status: object | null) {
  await page.addInitScript((first) => {
    const app = { asked: [] as object[], status: JSON.parse(sessionStorage.getItem("watch") ?? "null") ?? first };
    const postMessage = async (m: { ask: string }) => {
      if (m.ask === "status") return JSON.stringify({ phase: "idle", held: false, activeMs: 0, startedAt: 0, bytes: 0 });
      if (m.ask === "finished") return "[]";
      app.status = JSON.parse(sessionStorage.getItem("watch") ?? "null") ?? app.status;
      if (!m.ask.startsWith("watch") || !app.status) throw new Error("Not available.");
      if (m.ask !== "watchStatus") app.asked.push(m);
      if (m.ask === "watchConnect") app.status = { ...app.status, connected: true };
      if (m.ask === "watchRetry") app.status = { ...app.status, waiting: [] };
      if (m.ask === "watchForget") { app.status = { ...app.status, connected: false }; sessionStorage.setItem("forgot", "1"); }
      sessionStorage.setItem("watch", JSON.stringify(app.status));
      return m.ask === "watchForget" ? true : JSON.stringify(app.status);
    };
    Object.assign(window, { webkit: { messageHandlers: { recorder: { postMessage } } }, watch: app });
  }, status);
}
type WatchWindow = { watch: { asked: object[]; status: object } };

test("signing in on the iPhone connects the Apple Watch by itself, and Settings shows what is on its way", async ({ page }) => {
  await mockBackend(page);
  let codes = 0, refuse = false;
  await page.route("**/api/watch-session", (route) => { codes++; return route.fulfill(refuse ? { status: 502, json: {} } : { status: 200, json: { code: `code-${codes}` } }); });
  await homeScreenApp(page, true);
  const startedAt = Date.now();
  await watchApp(page, { installed: true, connected: false, waiting: [
    { id: "a", startedAt, state: "uploading" }, { id: "b", startedAt: startedAt - 86_400_000, state: "waiting", problem: "No connection" }] });
  await signIn(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as WatchWindow).watch.asked)).toEqual([{ ask: "watchConnect", code: "code-1" }]);

  await page.goto("/settings");
  await expect(page.getByTestId("watch-state")).toHaveText("Connected");
  await expect(page.getByTestId("watch-waiting")).toHaveText("2");
  await expect(page.getByTestId("watch-recording").nth(0)).toContainText(/^Today .*Uploading$/);
  await expect(page.getByTestId("watch-recording").nth(1)).toContainText(/^Yesterday .*Waiting$/);
  await page.getByTestId("watch").screenshot({ path: "test-results/watch-connected.png" });
  await page.getByTestId("watch-problem").getByRole("button", { name: "Try Again" }).click();
  await expect(page.getByTestId("watch-recording")).toHaveCount(0);
  expect(codes).toBe(1); // connected already: no new sign-in is made

  // The server cannot give a code now: that is said, and not asked over and over.
  refuse = true;
  await page.evaluate(() => { sessionStorage.setItem("watch", JSON.stringify({ installed: true, connected: false, waiting: [] })); });
  await page.reload();
  await expect(page.getByTestId("watch-state")).toHaveText("Not connected");
  await page.waitForTimeout(6000);
  expect(codes).toBe(2);
  refuse = false;
  await page.getByRole("button", { name: "Try Again" }).click();
  await expect(page.getByTestId("watch-state")).toHaveText("Connected");

  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("forgot"))).toBe("1");
});

test("an iPhone app from before the watch, and an iPhone without one, show nothing about it and make no sign-in", async ({ page }) => {
  await mockBackend(page);
  await homeScreenApp(page, true);
  let codes = 0;
  await page.route("**/api/watch-session", (route) => { codes++; return route.fulfill({ status: 200, json: { code: "x" } }); });
  await watchApp(page, null);
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByTestId("account-email")).toContainText("me@example.com");
  await expect(page.getByTestId("watch")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("watch", JSON.stringify({ installed: false, connected: false, waiting: [] })));
  await page.reload();
  await expect(page.getByTestId("account-email")).toContainText("me@example.com");
  await expect(page.getByTestId("watch")).toHaveCount(0);
  expect(codes).toBe(0);
});

test("a refused sign-in check signs out this page only, so the iPhone app can go on sending", async ({ page }) => {
  await mockBackend(page);
  await signIn(page);
  await expect(page.getByTestId("record-button")).toBeVisible();
  const ended: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/auth/v1/logout")) ended.push(new URL(r.url()).searchParams.get("scope") ?? "global"); });
  await page.route("**/api/sync", (route) => route.fulfill({ status: 401, json: { error: "not_signed_in" } }));
  await page.reload();
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(ended).toEqual(["local"]);
});

test("the Home Screen app on an iPhone hands recording to Safari, and can record in place if Safari does not open", async ({ page }) => {
  await mockBackend(page);
  await homeScreenApp(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^x-safari-http:\/\/localhost:3100\/\?record=\d{13}#[0-9a-f-]{36}$/);
  await expect(page.getByTestId("bar-timer")).toHaveCount(0); // nothing is recorded in this window

  await expect(page.getByTestId("safari-failed")).toBeVisible({ timeout: 5000 });
  await page.getByRole("button", { name: "Record Here" }).click();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("safari-failed")).toHaveCount(0);
});

test("Safari opened by the Home Screen app starts recording by itself, once, with the lock-screen band", async ({ page }) => {
  await mockBackend(page);
  await signIn(page);
  await expect(page.getByTestId("record-button")).toBeVisible();
  // As in Safari: without a tap, a sound file may not play, but a live stream may while the microphone is on.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.srcObject) return Promise.reject(new DOMException("no tap", "NotAllowedError"));
      (window as unknown as { live: HTMLMediaElement }).live = this;
      return play.call(this);
    };
  });
  await page.goto(`/?record=${Date.now()}`);
  await expect(page.getByTestId("bar-timer")).toContainText("Recording", { timeout: 10_000 });
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Pause recording");
  await expect.poll(() => page.evaluate(() => {
    const live = (window as unknown as { live?: HTMLMediaElement }).live;
    return [!!live && !live.paused, navigator.mediaSession.metadata?.title ?? null];
  }), { timeout: 15_000 }).toEqual([true, "Recording"]);

  // The tab is reloaded: the recording it cut off is offered back, and no new one starts.
  expect(new URL(page.url()).search).toBe("");
  await page.reload();
  await expect(page.getByTestId("recover")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("bar-timer")).toHaveCount(0);
});

test("Safari opened by the Home Screen app asks for a tap when it may not start by itself, and leaves an old address alone", async ({ page }) => {
  await mockBackend(page);
  await signIn(page);
  await expect(page.getByTestId("record-button")).toBeVisible();
  await page.goto(`/?record=${Date.now() - 120_000}`);
  await expect(page.getByTestId("record-button")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("bar-timer")).toHaveCount(0);

  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let first = true;
    navigator.mediaDevices.getUserMedia = (c) => { if (first) { first = false; return Promise.reject(new DOMException("refused", "NotAllowedError")); } return real(c); };
  });
  await page.goto(`/?record=${Date.now()}`);
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Record", { timeout: 10_000 });
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Pause recording");
});

test("when the recording tab is closed, the other tab offers to recover it", async ({ page, context }) => {
  await mockBackend(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });
  const second = await context.newPage();
  const mock2 = await mockBackend(second);
  await second.goto("/");
  await expect(second.getByTestId("elsewhere")).toBeVisible();
  await page.close();
  await expect(second.getByTestId("recover")).toContainText("Unfinished recording", { timeout: 10_000 });
  await second.getByRole("button", { name: "Recover" }).click();
  await expect.poll(() => mock2.rows.length, { timeout: 20_000 }).toBe(1);
});

test("Zeus answers a question and keeps the conversation on screen", async ({ page }) => {
  await mockBackend(page);
  await page.goto("/zeus");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();

  // The question box says what it is for, and nothing on screen explains it.
  await expect(page.getByRole("heading", { name: "Zeus", exact: true })).toBeVisible();
  await expect(page.getByTestId("zeus-scope")).toHaveCount(0);
  await expect(page.getByLabel("Ask Zeus")).toHaveAttribute("placeholder", "Ask Zeus");
  await expect(page.getByText(/runs on Claude|You can also ask|Asking across your recordings/)).toHaveCount(0);
  // The question bar rests at the foot of the screen, just clear of the raised microphone.
  const barBox = (await page.getByTestId("chat-bar").boundingBox())!;
  const micBox = (await page.getByTestId("record-button").boundingBox())!;
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(micBox.y);
  expect(micBox.y - (barBox.y + barBox.height)).toBeLessThan(24);
  await page.getByLabel("Ask Zeus").fill("What did Sam say about the dock?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("turn-user")).toHaveText(/What did Sam say about the dock\?/);
  await expect(page.getByTestId("turn-assistant")).toContainText("You asked: What did Sam say about the dock? (scope: all)");

  await page.getByLabel("Ask Zeus").fill("And when?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("turn-assistant")).toHaveCount(2);
  await expect(page.getByTestId("turn-assistant").nth(1)).toContainText("You asked: And when?");

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/zeus.png` });
  // The chat is kept on the phone and can be reopened from Earlier chats.
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByTestId("turn-user")).toHaveCount(0);
  await page.getByRole("button", { name: "Earlier chats" }).click();
  await expect(page.getByTestId("saved-chat")).toHaveCount(1);
  await expect(page.getByTestId("saved-chat")).toContainText("What did Sam say about the dock?");
  await page.getByTestId("saved-chat").click();
  await expect(page.getByTestId("turn-assistant")).toHaveCount(2);
});

test("swiping a recording left moves it to Trash, where it can be restored", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  const button = page.getByTestId("record-button");
  await button.click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-bytes", /^[1-9]/, { timeout: 15_000 });
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("note")).toHaveCount(1, { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/record.png` });
  const row = page.getByTestId("note");
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + box.width - 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 200, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  // The swipe itself must not open the note.
  await expect(page).toHaveURL(/\/$/);

  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/swiped.png` });
  await page.getByRole("button", { name: /^Delete / }).click();
  await expect(page.getByTestId("note")).toHaveCount(0);
  // It is marked deleted, not erased.
  expect(mock.rows).toHaveLength(1);
  expect(mock.rows[0].deleted_at).toBeTruthy();

  // Deleting says so, with Undo straight back out of Trash.
  await expect(page.getByTestId("toast")).toContainText("Moved to Trash");
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("note")).toHaveCount(1);
  expect(mock.rows[0].deleted_at).toBeNull();
  await expect(page.getByTestId("toast")).toHaveCount(0);
  // Delete again, and this time leave it in Trash.
  {
    const again = (await row.boundingBox())!;
    await page.mouse.move(again.x + again.width - 40, again.y + again.height / 2);
    await page.mouse.down();
    await page.mouse.move(again.x + again.width - 200, again.y + again.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.getByRole("button", { name: /^Delete / }).click();
    await expect(page.getByTestId("note")).toHaveCount(0);
    expect(mock.rows[0].deleted_at).toBeTruthy();
  }

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByTestId("account-email")).toHaveText("me@example.com");
  await expect(page.getByTestId("trash-link")).toContainText("Trash1");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/settings.png`, fullPage: true });
  await page.getByTestId("trash-link").click();
  await expect(page.getByTestId("trashed")).toHaveCount(1);
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("trashed")).toHaveCount(0);
  expect(mock.rows[0].deleted_at).toBeNull();

  // From another screen, one tap on the microphone starts recording and fills the screen with it.
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Start recording");
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toBeVisible();
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Pause recording");
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");

  // A stray tap: stopped at once, it is not kept, not uploaded, and the screen says so.
  const before = mock.rows.length;
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("rec-notice")).toContainText("Under 2 seconds");
  await expect(page.getByTestId("record-button")).toHaveAttribute("aria-label", "Start recording");
  await expect(page.getByTestId("local-session")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(mock.rows.length).toBe(before);
  const left = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("voice-notes");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(["sessions", "chunks"]);
      const sessions = tx.objectStore("sessions").count();
      const chunks = tx.objectStore("chunks").count();
      tx.oncomplete = () => resolve(sessions.result + chunks.result);
    };
  }));
  expect(left).toBe(0);
});

test("the look is dark by default and can be switched to light", async ({ page }) => {
  await mockBackend(page);
  await page.goto("/settings");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await expect(page.getByTestId("theme")).toHaveValue("dark");
  expect(await background()).toBe("rgb(14, 20, 27)");
  await page.getByTestId("theme").selectOption({ label: "Light" });
  expect(await background()).toBe("rgb(248, 246, 241)");
  // The choice is remembered on the next open.
  await page.reload();
  await expect(page.getByTestId("theme")).toHaveValue("light");
  expect(await background()).toBe("rgb(248, 246, 241)");
});

test("pause stops the clock, the microphone resumes, and stop ends the recording", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
  const button = page.getByTestId("record-button");
  const seconds = async () => {
    const [m, sec] = ((await page.getByTestId("timer").textContent()) ?? "0:0").split(":").map(Number);
    return m * 60 + sec;
  };

  // Idle: no red record button on the page any more, only the microphone, in the middle of the bar.
  await expect(page.getByTestId("recording-screen")).toHaveCount(0);
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await expect(button).toHaveCSS("background-color", "rgb(163, 189, 210)");
  const micBox = (await button.boundingBox())!;
  expect(micBox.x + micBox.width / 2).toBeCloseTo(390 / 2, 0);
  await button.click();
  await expect(button).toHaveAttribute("aria-label", "Pause recording");
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await page.waitForTimeout(2200);

  // Pause: the button turns back into a microphone, and the clock stands still.
  await button.click();
  await expect(button).toHaveAttribute("aria-label", "Resume recording");
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/paused.png` });
  const atPause = await seconds();
  expect(atPause).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(2500);
  expect(await seconds()).toBe(atPause);

  // Put away, the recording is a strip with the same clock and buttons, and the bar has no second microphone.
  await page.getByTestId("recording-close").click();
  await expect(page.getByTestId("recording-screen")).toHaveCount(0);
  await expect(page.getByTestId("strip")).toContainText("Paused");
  await expect(button).toHaveCount(1);
  // The microphone's place now leads back to the recording. It never ends one.
  await page.getByTestId("show-recording").click();
  await expect(page.getByTestId("recording-screen")).toBeVisible();
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  await page.getByTestId("recording-close").click();
  expect(await seconds()).toBe(atPause);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/strip.png` });
  await page.getByRole("link", { name: "Folders" }).click();
  await expect(page.getByRole("heading", { name: "Folders" })).toBeVisible();
  await page.getByTestId("strip-open").click();
  await expect(page.getByTestId("recording-screen")).toBeVisible();

  // Resume: the clock carries on from where it stopped, not from the wall clock.
  await button.click();
  await expect(button).toHaveAttribute("aria-label", "Pause recording");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/recording.png` });
  await page.waitForTimeout(3200);
  const afterResume = await seconds();
  expect(afterResume).toBeGreaterThan(atPause);
  expect(afterResume).toBeLessThan(atPause + 5);

  // Stop ends it and the recording uploads; its length leaves out the paused time.
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
  const durationMs = mock.rows[0].duration_ms as number;
  expect(durationMs).toBeGreaterThan(4500);
  expect(durationMs).toBeLessThan(7600);
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-label", "Start recording");
});

test("the opening animation plays once, then gives way to the app", async ({ page }) => {
  await mockBackend(page);
  await page.goto("/");
  const splash = page.getByTestId("splash");
  await expect(splash).toBeVisible();
  if (process.env.SHOT) {
    for (const ms of [120, 260, 330, 620, 900]) {
      const waitFor = ms - (await page.evaluate(() => performance.now()));
      if (waitFor > 0) await page.waitForTimeout(waitFor);
      await page.screenshot({ path: `${process.env.SHOT}/splash-${ms}.png` });
    }
  }
  // It hands over on its own: the sign-in form appears and the splash is gone.
  await expect(page.getByLabel("Email")).toBeVisible({ timeout: 5000 });
  await expect(splash).toHaveCount(0);

  // Reopening in the same session does not replay the full animation.
  const started = Date.now();
  await page.reload();
  await expect(page.getByLabel("Email")).toBeVisible({ timeout: 5000 });
  expect(Date.now() - started).toBeLessThan(1100);
});

test("with reduced motion the opening screen is a still bolt with no flash", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockBackend(page);
  await page.goto("/");
  await expect(page.getByTestId("splash")).toBeVisible();
  const animations = await page.evaluate(() => ({
    bolt: getComputedStyle(document.querySelector(".splash-bolt")!).animationName,
    flash: getComputedStyle(document.querySelector(".splash-flash")!).animationName,
  }));
  expect(animations).toEqual({ bolt: "none", flash: "none" });
});

test("phone check reports formats and builds the Shortcuts link", async ({ page }) => {
  await page.goto("/phone-check");
  await expect(page.getByTestId("env")).toContainText("Will record as");
  await expect(page.getByTestId("shortcut-link")).toHaveAttribute("href", /^shortcuts:\/\/run-shortcut\?name=Add%20From%20Voice%20Notes&input=text&text=/);
});

test("imports an audio file from another app and sends it through the same upload", async ({ page }) => {
  const mock = await mockBackend(page);
  // Import lives at the top right of Notes (and of a folder).
  await page.goto("/notes");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("import-button")).toBeVisible();

  // Something that is not audio is refused with the reason.
  await page.getByTestId("import-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.getByTestId("toast")).toContainText("not an audio file");
  expect(mock.rows).toHaveLength(0);

  // A real audio file (the app's own sample) uploads and is saved as a recording, like one made here.
  await page.getByTestId("import-input").setInputFiles("public/selftest-sample.mp3");
  await expect(page.getByTestId("toast")).toContainText("Importing 1 file");
  await expect(page.getByTestId("upload-status")).toHaveCount(1, { timeout: 15_000 });
  expect(mock.objectName).toMatch(new RegExp(`^audio/${USER_ID}/[0-9a-f-]{36}\\.mp3$`));
  expect(mock.uploadedBytes).toBe(35649);
  expect(mock.rows).toHaveLength(1);
  expect(mock.rows[0]).toMatchObject({ mime_type: "audio/mpeg", bytes: 35649, status: "uploaded", part: 1 });
  expect(Number(mock.rows[0].duration_ms)).toBeGreaterThan(5000);
  expect(mock.kicks).toBeGreaterThan(0);
  await expect(page.getByTestId("local-session")).toHaveCount(0);
});

test("an audio file imported from inside a folder is filed in that folder", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto(`/folders/${FOLDER_ID}`);
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Imports");
  await expect(page.getByTestId("note")).toHaveCount(0);

  await page.getByTestId("import-input").setInputFiles("public/selftest-sample.mp3");
  await expect(page.getByTestId("toast")).toContainText("Importing 1 file");
  // The row saved on the server carries the folder, and the folder's list picks it up without a reload.
  await expect.poll(() => mock.rows.length, { timeout: 15_000 }).toBe(1);
  expect(mock.rows[0]).toMatchObject({ folder_id: FOLDER_ID, mime_type: "audio/mpeg", status: "uploaded" });
  await expect(page.getByTestId("note")).toHaveCount(1);
});

/** Swaps the microphone for a near-silent one: a faint, steady hiss well below speech, like an empty room. */
async function quietMicrophone(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const hiss = ctx.createConstantSource();
      hiss.offset.value = 0.0003; // about -70 dB: not digital silence, nowhere near talking
      const out = ctx.createMediaStreamDestination();
      hiss.connect(out);
      hiss.start();
      return out.stream;
    };
  });
}
async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Email").fill("me@example.com");
  await page.getByLabel("Password").fill("pw");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("a recording nobody is talking in warns, can be kept going, then stops by itself and is saved", async ({ page }) => {
  const mock = await mockBackend(page);
  await quietMicrophone(page);
  // Six seconds of quiet, so the warning shows for the last two.
  await page.addInitScript(() => localStorage.setItem("voice-notes-quiet-stop", "0.1"));
  await signIn(page);

  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-quiet", "on");
  await expect(page.getByTestId("quiet-warning")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("quiet-warning")).toContainText(/Stopping in 0:0[12]/);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quiet-warning.png` });

  // Keep recording: the warning goes and the quiet count starts again.
  await page.getByTestId("keep-recording").click();
  await expect(page.getByTestId("quiet-warning")).toHaveCount(0);
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page.getByTestId("stop-button")).toBeVisible();

  // Left alone, it stops itself, says so, and the recording uploads like any other.
  await expect(page.getByTestId("rec-notice")).toContainText("ended after 6 seconds of silence", { timeout: 15_000 });
  await expect(page.getByTestId("stop-button")).toHaveCount(0);
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
  expect(mock.rows[0].duration_ms as number).toBeGreaterThan(9000);
});

test("pausing stops the quiet count", async ({ page }) => {
  await mockBackend(page);
  await quietMicrophone(page);
  await page.addInitScript(() => localStorage.setItem("voice-notes-quiet-stop", "0.1"));
  await signIn(page);
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(3000);
  await page.getByTestId("record-button").click(); // pause
  await page.waitForTimeout(6000);
  // Paused longer than the limit, and still recording.
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await expect(page.getByTestId("quiet-warning")).toHaveCount(0);
  await page.getByTestId("record-button").click(); // resume: the count starts from zero
  await page.waitForTimeout(3000);
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await page.getByTestId("stop-button").click();
});

test("a recording with sound in it never stops by itself, and the setting can be switched off", async ({ page }) => {
  await mockBackend(page);
  await page.addInitScript(() => { if (!localStorage.getItem("voice-notes-quiet-stop")) localStorage.setItem("voice-notes-quiet-stop", "0.05"); });
  await signIn(page);

  // The test browser's stand-in microphone beeps steadily, which counts as sound.
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(7000);
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await expect(page.getByTestId("quiet-warning")).toHaveCount(0);
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("stop-button")).toHaveCount(0);

  // Settings offers Never and 5 to 30 minutes, kept on this phone.
  await page.getByRole("link", { name: "Settings" }).click();
  const choice = page.getByTestId("quiet-stop");
  await expect(choice.locator("option")).toHaveText(["Never", "3 sec", "5 min", "10 min", "15 min", "30 min"]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/quiet-setting.png` });
  await choice.selectOption("0");
  expect(await page.evaluate(() => localStorage.getItem("voice-notes-quiet-stop"))).toBe("0");
  await page.getByTestId("done").click();
  await page.goto("/");
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("recording-screen")).toHaveAttribute("data-quiet", "off");
  await expect(page.getByTestId("levels")).toBeVisible(); // the sound still shows
  await page.getByTestId("stop-button").click();
});

test("the app opens without signal, ready to record", async ({ page, context }) => {
  await mockBackend(page);
  await signIn(page);
  await expect(page.getByTestId("record-button")).toBeVisible();
  // The service worker takes charge of the page, and keeps a copy of it as it loads.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.getByTestId("record-button")).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  await context.setOffline(true);
  await page.reload();
  // Opened from the kept copy: the Record screen and the microphone, though nothing can reach the network.
  await expect(page.getByTestId("record-button")).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => fetch(`/manifest.webmanifest?offline-check=${Date.now()}`).then(() => "online", () => "offline"))).toBe("offline");
  await context.setOffline(false);
});

/** Lets a test lock the "phone": hides the page and, if asked, mutes the microphone as iPhone does. */
async function lockablePhone(page: Page) {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let muted = false;
    let hidden = false;
    let track: MediaStreamTrack | null = null;
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await real(c);
      track = stream.getAudioTracks()[0];
      Object.defineProperty(track, "muted", { get: () => muted });
      return stream;
    };
    Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
    (window as unknown as { phone: unknown }).phone = {
      hide: (h: boolean) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); },
      mute: (m: boolean) => { muted = m; track?.dispatchEvent(new Event(m ? "mute" : "unmute")); },
    };
  });
}
type Phone = { phone: { hide: (h: boolean) => void; mute: (m: boolean) => void } };
const phone = (page: Page, what: "hide" | "mute", on: boolean) => page.evaluate(([w, o]) => (window as unknown as Phone).phone[w as "hide" | "mute"](o as boolean), [what, on] as const);
const seconds = async (page: Page) => ((await page.getByTestId("timer").textContent()) ?? "").split(":").reduce((t, n) => t * 60 + Number(n), 0);

test("locking the phone with the microphone cut off: the same recording carries on afterwards and says what was missed", async ({ page }) => {
  const mock = await mockBackend(page);
  await lockablePhone(page);
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true })); // opened from its Home Screen icon
  await signIn(page);
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(6000);
  await phone(page, "hide", true);
  await phone(page, "mute", true);
  await expect(page.getByTestId("bar-timer")).toContainText("Microphone off");
  const before = await seconds(page);
  await page.waitForTimeout(12_000); // well past the 4 seconds that used to end the recording
  expect(await seconds(page)).toBe(before);
  await phone(page, "hide", false);
  await phone(page, "mute", false);
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("rec-message")).toContainText(/off for about 0:1[23]\. That part was not recorded/, { timeout: 10_000 });
  expect(await seconds(page)).toBeLessThan(before + 9);
  await page.getByTestId("stop-button").click();
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1); // one conversation, not two
});

test("locking a phone that keeps the microphone on: nothing is missed, and nothing is said", async ({ page }) => {
  await mockBackend(page);
  await lockablePhone(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(11_000);
  await phone(page, "hide", true);
  await page.waitForTimeout(3000);
  await phone(page, "hide", false); // a glance, and locked again at once
  await page.waitForTimeout(300);
  await phone(page, "hide", true);
  await page.waitForTimeout(9000);
  await phone(page, "hide", false);
  await page.waitForTimeout(6000); // the next audio has arrived, and with it the check for anything missing
  expect(await seconds(page)).toBeGreaterThanOrEqual(29);
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect(page.getByTestId("rec-message")).toHaveCount(0);
  await page.getByTestId("stop-button").click();
});

test("the app put to sleep without warning: the clock is corrected from the audio that arrived", async ({ page }) => {
  await mockBackend(page);
  await lockablePhone(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(11_000);
  await phone(page, "hide", true);
  await page.waitForTimeout(500);
  // As if frozen for a minute: the phone's clock moves on, and no audio was made.
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 60_000; });
  await phone(page, "hide", false);
  await expect(page.getByTestId("rec-message")).toContainText(/off for about (0:5\d|1:0\d)\. That part was not recorded/, { timeout: 10_000 });
  expect(await seconds(page)).toBeLessThan(30);
  await expect(page.getByTestId("stop-button")).toBeVisible();
  await page.getByTestId("stop-button").click();
});

test("pausing while the phone holds the microphone stays paused when it is back", async ({ page }) => {
  await mockBackend(page);
  await lockablePhone(page);
  await signIn(page);
  await page.getByTestId("record-button").click();
  await page.waitForTimeout(3000);
  await phone(page, "mute", true);
  await page.getByTestId("record-button").click();
  await phone(page, "mute", false);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  await page.getByTestId("record-button").click();
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await page.getByTestId("stop-button").click();
});

test("the phone's own lock-screen band shows the recording, and its buttons pause and resume it", async ({ page }) => {
  const mock = await mockBackend(page);
  await lockablePhone(page);
  // Keeps what the app hands to the phone: the band's buttons, and the sound that earns it the band.
  await page.addInitScript(() => {
    const w = window as unknown as { buttons: Record<string, unknown>; loop: HTMLMediaElement | null; order: string[] };
    w.order = [];
    const place = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
    navigator.mediaSession.setPositionState = (s) => { w.order.push(s ? `length ${s.duration}` : "cleared"); place(s); };
    w.buttons = {};
    w.loop = null;
    const real = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (a, h) => { w.buttons[a] = h; real(a, h); };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (this.loop) { w.loop = this; w.order.push("play"); } return play.call(this); };
  });
  type W = { buttons: Record<string, (() => void) | null>; loop: HTMLMediaElement | null };
  const press = (a: "play" | "pause") => page.evaluate((x) => (window as unknown as W).buttons[x]!(), a);
  const band = () => page.evaluate(() => {
    const w = window as unknown as W;
    return { title: navigator.mediaSession.metadata?.title ?? null, playing: !!w.loop && !w.loop.paused, buttons: !!w.buttons.play && !!w.buttons.pause };
  });
  await signIn(page);
  await page.getByTestId("record-button").click();
  await expect.poll(band).toEqual({ title: "Recording", playing: true, buttons: true });
  // The band is told there is no length before any sound plays, so it never shows the silent loop's own.
  const order = await page.evaluate(() => (window as unknown as { order: string[] }).order);
  expect(order.slice(0, 2)).toEqual(["length Infinity", "play"]);
  expect(order.filter((x) => x.startsWith("length")).every((x) => x === "length Infinity")).toBe(true);
  await page.waitForTimeout(3000);

  // Locked: Pause and Play on the band work the recorder itself.
  await phone(page, "hide", true);
  await press("pause");
  await expect.poll(band).toEqual({ title: "Paused", playing: false, buttons: true });
  await expect(page.getByTestId("bar-timer")).toContainText("Paused");
  const at = await seconds(page);
  await page.waitForTimeout(2000);
  expect(await seconds(page)).toBe(at);
  await press("play");
  await expect.poll(band).toEqual({ title: "Recording", playing: true, buttons: true });
  await expect.poll(() => seconds(page)).toBeGreaterThan(at);

  // The phone cuts the microphone off: the band says so, and Play does not pretend otherwise.
  await phone(page, "mute", true);
  await expect.poll(band).toEqual({ title: "Microphone off", playing: false, buttons: true });
  await press("play");
  await page.waitForTimeout(300);
  expect((await band()).title).toBe("Microphone off");
  await phone(page, "hide", false);
  await phone(page, "mute", false);
  await expect.poll(band).toEqual({ title: "Recording", playing: true, buttons: true });

  // Something else on the phone stops the loop: the recording is untouched, and the band comes back.
  await page.evaluate(() => (window as unknown as W).loop!.pause());
  await expect(page.getByTestId("bar-timer")).toContainText("Recording");
  await expect.poll(async () => (await band()).playing, { timeout: 10_000 }).toBe(true);

  await page.getByTestId("stop-button").click();
  await expect.poll(band).toEqual({ title: null, playing: false, buttons: false });
  await expect(page.getByTestId("upload-status").first()).toHaveText("Writing the transcript…", { timeout: 20_000 });
  expect(mock.rows).toHaveLength(1);
});
