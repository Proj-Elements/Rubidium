import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Dashboard, Task } from "../lib/types";
import { validApiPayload } from "../lib/ui";

const directory = mkdtempSync(join(tmpdir(), "barker-api-"));
process.env.RUBIDIUM_DATA_DIR = directory;
process.env.RUBIDIUM_PASSWORD = "api-test-password-1234";
process.env.RUBIDIUM_SETUP_TOKEN = "";
process.env.RUBIDIUM_ALLOW_SETUP = "";
let auth: typeof import("../lib/auth");
let tasks: typeof import("../app/api/tasks/route");
let task: typeof import("../app/api/tasks/[id]/route");
let settings: typeof import("../app/api/settings/route");
let deliveries: typeof import("../app/api/deliveries/route");
let preview: typeof import("../app/api/tasks/preview/route");
let overview: typeof import("../app/api/overview/route");
let session: typeof import("../app/api/session/route");
let database: typeof import("../lib/db");
let health: typeof import("../app/api/health/route");
let cancellation: typeof import("../app/api/deliveries/[id]/cancel/route");
let attempts: typeof import("../app/api/deliveries/[id]/attempts/route");
let deliveryRetry: typeof import("../app/api/deliveries/[id]/retry/route");
let audit: typeof import("../app/api/audit/route");
let channels: typeof import("../app/api/channels/route");
let channelTest: typeof import("../app/api/channels/[id]/test/route");
let security: typeof import("../app/api/security/route");
let upcoming: typeof import("../app/api/upcoming/route");
let dataExport: typeof import("../app/api/data/export/route");
let dataImport: typeof import("../app/api/data/import/route");
before(async () => {
  auth = await import("../lib/auth"); tasks = await import("../app/api/tasks/route"); task = await import("../app/api/tasks/[id]/route");
  settings = await import("../app/api/settings/route"); deliveries = await import("../app/api/deliveries/route");
  preview = await import("../app/api/tasks/preview/route"); overview = await import("../app/api/overview/route"); session = await import("../app/api/session/route");
  database = await import("../lib/db");
  health = await import("../app/api/health/route");
  cancellation = await import("../app/api/deliveries/[id]/cancel/route");
  attempts = await import("../app/api/deliveries/[id]/attempts/route");
  deliveryRetry = await import("../app/api/deliveries/[id]/retry/route");
  audit = await import("../app/api/audit/route");
  channels = await import("../app/api/channels/route"); channelTest = await import("../app/api/channels/[id]/test/route");
  security = await import("../app/api/security/route"); upcoming = await import("../app/api/upcoming/route");
  dataExport = await import("../app/api/data/export/route"); dataImport = await import("../app/api/data/import/route");
});
after(() => rmSync(directory, { recursive: true, force: true }));

function request(path: string, method = "GET", body?: unknown, authorized = true, extraHeaders: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${path}`, { method, headers: { host: "localhost:3000", "content-type": "application/json", ...(authorized ? { cookie: `rubidium_session=${auth.createSessionToken()}` } : {}), ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const input = { name: "API reminder", description: "First line\nSecond line", startsAt: "2030-11-05T09:00:00+08:00", preset: "weekdays" as const, cron: "0 9 * * 1-5", repeatCount: 3, endDate: null };

test("all workspace data endpoints reject unauthorized reads and mutations", async () => {
  for (const handler of [tasks.GET, settings.GET, deliveries.GET, overview.GET]) assert.equal((await handler(request("/api", "GET", undefined, false))).status, 401);
  assert.equal((await tasks.POST(request("/api/tasks", "POST", input, false))).status, 401);
  assert.equal((await settings.PUT(request("/api/settings", "PUT", {}, false))).status, 401);
});

test("password login sets an HttpOnly session and logout clears it", async () => {
  const response = await session.POST(request("/api/session", "POST", { password: "api-test-password-1234" }, false));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly; SameSite=Lax/);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  const logout = await session.DELETE(request("/api/session", "DELETE", undefined, false, { cookie }));
  assert.match(logout.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.equal((await (await session.GET(request("/api/session", "GET", undefined, false, { cookie }))).json()).authenticated, false);
});

test("session status describes the browser session, not an API credential", async () => {
  const authorization = `Bearer ${auth.createApiToken("Session status reader", "read", 1)}`;
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  for (const [headers, authenticated] of [[{ authorization }, false], [{ cookie, authorization }, false], [{ cookie }, true]] as const) {
    const response = await session.GET(request("/api/session", "GET", undefined, false, headers));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).authenticated, authenticated);
  }
});

test("logout only clears cookies for browser requests and remains idempotent without a session", async () => {
  const authorization = `Bearer ${auth.createApiToken("Logout client", "read", 1)}`;
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  const logout = (headers: Record<string, string>) => session.DELETE(request("/api/session", "DELETE", undefined, false, headers));
  const explicitHeaders: Record<string, string>[] = [{ authorization }, { authorization, cookie }];
  for (const headers of explicitHeaders) {
    const response = await logout(headers);
    assert.equal(response.status, 401);
    assert.equal(response.headers.has("set-cookie"), false);
  }
  assert.equal(auth.isValidSessionToken(auth.getCookieValue(cookie)), true);
  assert.equal((await logout({})).status, 200);
});

test("repeated login failures only lock the browser holding the signed limiter cookie", async () => {
  const firstStatus = await session.GET(request("/api/session", "GET", undefined, false));
  const firstLimiter = firstStatus.headers.get("set-cookie")?.split(";")[0];
  assert.ok(firstLimiter?.startsWith("rubidium_login_limiter="));
  let failed: Response | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    failed = await session.POST(request("/api/session", "POST", { password: "wrong password" }, false, { cookie: firstLimiter! }));
  }
  assert.equal(failed?.status, 429);
  assert.ok(Number(failed?.headers.get("retry-after")) > 0);
  const firstCookie = request("/api/session", "POST", { password: "api-test-password-1234" }, false, { cookie: firstLimiter! });
  const correct = await session.POST(firstCookie);
  assert.equal(correct.status, 429);

  const secondStatus = await session.GET(request("/api/session", "GET", undefined, false));
  const secondLimiter = secondStatus.headers.get("set-cookie")?.split(";")[0];
  assert.ok(secondLimiter?.startsWith("rubidium_login_limiter="));
  const otherBrowserLogin = await session.POST(request("/api/session", "POST", { password: "api-test-password-1234" }, false, { cookie: secondLimiter! }));
  assert.equal(otherBrowserLogin.status, 200);

  const change = await security.POST(request("/api/security", "POST", { action: "password", current: "api-test-password-1234", next: "new-api-test-password" }, true, {
    cookie: `rubidium_session=${auth.createSessionToken()}; ${firstLimiter}`,
  }));
  assert.equal(change.status, 429);
  assert.ok(Number(change.headers.get("retry-after")) > 0);
  assert.equal((await change.json()).errorKey, "errors.currentPasswordInvalid");
});

test("the shared login lockout covers rotating cookies and password changes without revoking existing access", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 2_000_000_000_000 });
  auth.__resetFailedLoginsForTests();
  context.after(() => auth.__resetFailedLoginsForTests());
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  const token = auth.createApiToken("Existing access during lockout", "read", 1);
  for (let attempt = 0; attempt < 999; attempt += 1) auth.verifyPassword("wrong", Date.now(), `budget-client-${attempt}`);
  const threshold = await session.POST(request("/api/session", "POST", { password: "wrong" }, false));
  assert.equal(threshold.status, 429);
  assert.equal(threshold.headers.get("retry-after"), "30");
  for (const forwarded of ["192.0.2.10", "192.0.2.11"]) {
    const blocked = await session.POST(request("/api/session", "POST", { password: "api-test-password-1234" }, false, { "x-real-ip": forwarded }));
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("retry-after"), "30");
    assert.ok(blocked.headers.getSetCookie().some((value) => value.startsWith("rubidium_login_limiter=")));
  }
  const change = await security.POST(request("/api/security", "POST", {
    action: "password", current: "api-test-password-1234", next: "unused-new-password",
  }, false, { cookie }));
  assert.equal(change.status, 429);
  assert.equal(change.headers.get("retry-after"), "30");
  assert.equal((await tasks.GET(request("/api/tasks", "GET", undefined, false, { cookie }))).status, 200);
  assert.equal((await tasks.GET(request("/api/tasks", "GET", undefined, false, { authorization: `Bearer ${token}` }))).status, 200);
  context.mock.timers.tick(30_001);
  const recovered = await session.POST(request("/api/session", "POST", { password: "api-test-password-1234" }, false));
  assert.equal(recovered.status, 200);
});

test("settings contain preferences only and never channel credentials", async () => {
  const value = { title: "Rubidium", sound: "", group: "Personal", icon: "", displayTimeZone: "UTC", historyRetentionDays: 0 };
  const revision = database.settingsRevision();
  assert.equal((await settings.PUT(request("/api/settings", "PUT", { ...value, revision }))).status, 200);
  const payload = await (await settings.GET(request("/api/settings"))).json();
  assert.deepEqual(payload.settings, value);
  for (const key of ["endpoint", "deviceKey", "deviceKeyConfigured"]) assert.equal(key in payload.settings || key in payload, false);
});

test("single task reads require data authorization and return complete or missing tasks", async () => {
  const created = database.createTask({ ...input, name: "Single task lookup" });
  const context = { params: Promise.resolve({ id: created.id }) };
  const lookup = (id: string, authorized = true, headers: Record<string, string> = {}) =>
    task.GET(request(`/api/tasks/${id}`, "GET", undefined, authorized, headers), { params: Promise.resolve({ id }) });

  assert.equal((await lookup(created.id, false)).status, 401);
  const reader = auth.createApiToken("Single task reader", "read", 1);
  const response = await lookup(created.id, false, { authorization: `Bearer ${reader}` });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).task, created);
  assert.ok(response.headers.get("x-request-id"));

  const sessionCookie = `rubidium_session=${auth.createSessionToken()}`;
  assert.equal((await task.GET(request(`/api/tasks/${created.id}`, "GET", undefined, false, { cookie: sessionCookie }), context)).status, 200);
  assert.equal((await lookup(created.id, false, { cookie: sessionCookie, authorization: "Bearer invalid-token" })).status, 401);
  assert.equal((await lookup("x".repeat(101))).status, 400);
  assert.equal((await lookup("missing-task")).status, 404);

  database.deleteTask(created.id, new Date(), created.revision);
  assert.equal((await lookup(created.id)).status, 200);
  database.permanentlyDeleteTask(created.id, database.getTask(created.id)!.revision);
  assert.equal((await lookup(created.id)).status, 404);
});

test("single task GET resolves complete agenda entries omitted from the overview sample", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2029-11-03T00:00:00.000Z") });
  const fixtures: Task[] = [];
  try {
    for (let index = 0; index < 6; index += 1) {
      fixtures.push(database.createTask({
        ...input,
        name: `Agenda lookup ${index}`,
        startsAt: "2029-11-05T09:00:00+08:00",
        preset: "once",
        cron: "0 9 * * *",
        repeatCount: 1,
      }));
    }
    const overviewResponse = await overview.GET(request("/api/overview"));
    assert.equal(overviewResponse.status, 200);
    const sampled = await overviewResponse.json() as Dashboard;
    const fixturesInSample = sampled.tasks.filter((candidate) => fixtures.some((fixture) => fixture.id === candidate.id));
    assert.equal(fixturesInSample.length, 4);
    const upcomingResponse = await upcoming.GET(request("/api/upcoming"));
    assert.equal(upcomingResponse.status, 200);
    const agenda = await upcomingResponse.json() as { items: Array<{ taskId: string }> };
    const omitted = fixtures.find((fixture) => !sampled.tasks.some((candidate) => candidate.id === fixture.id));
    assert.ok(omitted);
    assert.ok(agenda.items.some((item) => item.taskId === omitted.id));

    const path = `/api/tasks/${omitted.id}`;
    const response = await task.GET(request(path), { params: Promise.resolve({ id: omitted.id }) });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, { task: omitted });
    assert.equal(validApiPayload(path, payload), true);
    assert.equal(validApiPayload(path, { task: { ...omitted, notification: undefined } }), false);
  } finally {
    for (const fixture of fixtures) {
      database.deleteTask(fixture.id, new Date(), fixture.revision);
      database.permanentlyDeleteTask(fixture.id, database.getTask(fixture.id)!.revision);
    }
  }
});

test("overview reports pending manual-only deliveries as needing attention", async (testContext) => {
  const baseline = database.deliverySummary();
  const raw = database.__rawDatabaseForTests();
  const now = new Date();
  const reminder = database.createTask({
    ...input,
    name: "Needs attention API",
    startsAt: new Date(now.getTime() + 60_000).toISOString(),
    preset: "once",
    repeatCount: 1,
  }, now);
  testContext.after(() => {
    raw.prepare("DELETE FROM deliveries WHERE task_id = ?").run(reminder.id);
    raw.prepare("DELETE FROM tasks WHERE id = ?").run(reminder.id);
  });
  database.queueTaskBatch(reminder.id, new Date(reminder.startsAt), 1);
  const queued = database.listDeliveries({ page: 1, pageSize: 10, q: reminder.name }).deliveries[0];
  assert.ok(queued);
  assert.equal(database.deliverySummary().needsAttention, baseline.needsAttention);

  raw.prepare("UPDATE deliveries SET attempts = 1, manual_only = 1, last_error = 'manual repair required' WHERE id = ?").run(queued.id);
  const summary = database.deliverySummary();
  assert.equal(summary.pending, baseline.pending + 1);
  assert.equal(summary.retrying, baseline.retrying);
  assert.equal(summary.needsAttention, baseline.needsAttention + 1);
  assert.equal(summary.nextRetryAt, baseline.nextRetryAt);

  const response = await overview.GET(request("/api/overview"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.deliveries.retrying, baseline.retrying);
  assert.equal(payload.deliveries.needsAttention, baseline.needsAttention + 1);

  assert.equal(database.retryDelivery(queued.id, now), true);
  const retried = await overview.GET(request("/api/overview"));
  assert.equal(retried.status, 200);
  const retriedPayload = await retried.json();
  assert.equal(retriedPayload.deliveries.needsAttention, baseline.needsAttention);
  assert.equal(retriedPayload.deliveries.retrying, baseline.retrying + 1);

  raw.prepare("UPDATE deliveries SET manual_only = 1 WHERE id = ?").run(queued.id);
  assert.equal(database.cancelDelivery(queued.id, now), true);
  assert.deepEqual(database.deliverySummary(), baseline);
  for (const status of ["expired", "sent"]) {
    raw.prepare("UPDATE deliveries SET status = ? WHERE id = ?").run(status, queued.id);
    assert.deepEqual(database.deliverySummary(), baseline);
  }
});

test("create, preview, pause, edit and archive form a complete authenticated workflow", async (testContext) => {
  testContext.mock.timers.enable({ apis: ["Date"], now: new Date(input.startsAt) });
  const previewResponse = await preview.POST(request("/api/tasks/preview", "POST", input));
  assert.equal(previewResponse.status, 200);
  const dates = (await previewResponse.json()).dates;
  assert.equal(dates.length, 3);
  const created = await tasks.POST(request("/api/tasks", "POST", input));
  assert.equal(created.status, 201);
  const entity = (await created.json()).task;
  assert.equal(entity.nextRunAt, dates[0]);
  const context = { params: Promise.resolve({ id: entity.id }) };
  assert.equal((await task.PATCH(request(`/api/tasks/${entity.id}`, "PATCH", { status: "paused", revision: entity.revision }), context)).status, 200);
  assert.equal((await task.PUT(request(`/api/tasks/${entity.id}`, "PUT", { ...input, name: "Updated", revision: entity.revision + 1 }), context)).status, 200);
  assert.equal((await task.DELETE(request(`/api/tasks/${entity.id}`, "DELETE", undefined, true, { "if-match": String(entity.revision + 2) }), context)).status, 200);
  const listing = await (await tasks.GET(request("/api/tasks?status=archived&page=1"))).json();
  assert.equal(listing.tasks[0].name, "Updated");
  assert.equal(listing.tasks[0].status, "archived");
});

test("settings reject stale revisions and all removed v1 credential fields without mutation", async () => {
  const previous = database.readSettingsState();
  assert.equal((await settings.PUT(request("/api/settings", "PUT", { ...previous.settings, revision: previous.revision - 1 }))).status, 409);
  for (const field of [{ endpoint: "https://other.test" }, { deviceKey: "" }, { deviceKey: "secret" }, { clearDeviceKey: false }, { deviceKey: null }, { deviceKey: 42 }]) {
    const response = await settings.PUT(request("/api/settings", "PUT", { ...previous.settings, ...field, revision: previous.revision }));
    assert.equal(response.status, 400);
    assert.deepEqual(database.readSettingsState(), previous);
  }
});

test("history retention settings persist and reject values outside the supported range", async () => {
  const current = database.readSettingsState();
  const first = await settings.PUT(request("/api/settings", "PUT", { ...current.settings, historyRetentionDays: 45, revision: current.revision }));
  assert.equal(first.status, 200);
  assert.equal((await (await settings.GET(request("/api/settings"))).json()).settings.historyRetentionDays, 45);

  const updated = database.readSettingsState();
  const invalid = await settings.PUT(request("/api/settings", "PUT", { ...updated.settings, historyRetentionDays: 36501, revision: updated.revision }));
  assert.equal(invalid.status, 400);
});

test("task mutation requires revisions and idempotent creation does not duplicate a request", async () => {
  const key = "idempotent-task-creation-key";
  const first = await tasks.POST(request("/api/tasks", "POST", input, true, { "idempotency-key": key }));
  const second = await tasks.POST(request("/api/tasks", "POST", input, true, { "idempotency-key": key }));
  const entity = (await first.json()).task;
  assert.equal((await second.json()).task.id, entity.id);
  assert.equal((await tasks.POST(request("/api/tasks", "POST", { ...input, name: "Different" }, true, { "idempotency-key": key }))).status, 409);
  const context = { params: Promise.resolve({ id: entity.id }) };
  assert.equal((await task.PATCH(request(`/api/tasks/${entity.id}`, "PATCH", { status: "paused" }), context)).status, 428);
  assert.equal((await task.PATCH(request(`/api/tasks/${entity.id}`, "PATCH", { status: "paused", revision: 999 }), context)).status, 409);
});

test("database write failures log once with a request ID and return a sanitized 500", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const raw = database.__rawDatabaseForTests();
  const authenticatedRequest = request("/api/tasks", "POST", input);
  raw.exec("PRAGMA query_only=ON");
  try {
    const response = await tasks.POST(authenticatedRequest);
    assert.equal(response.status, 500);
    assert.doesNotMatch(JSON.stringify(await response.json()), /readonly|sqlite|SQLITE/i);
    assert.equal(logged.mock.callCount(), 1);
    const record = JSON.parse(String(logged.mock.calls[0].arguments[0]));
    assert.equal(record.event, "api.failed");
    assert.equal(record.requestId, response.headers.get("x-request-id"));
  } finally { raw.exec("PRAGMA query_only=OFF"); }
});

test("invalid pagination, dates, limits, and nonexistent task IDs return errors", async () => {
  assert.equal((await tasks.GET(request("/api/tasks?page=Infinity"))).status, 400);
  assert.equal((await deliveries.GET(request("/api/deliveries?pageSize=100000"))).status, 400);
  assert.equal((await tasks.POST(request("/api/tasks", "POST", { ...input, repeatCount: 0 }))).status, 400);
  assert.equal((await preview.POST(request("/api/tasks/preview", "POST", { ...input, endDate: "2020-01-01", repeatCount: null }))).status, 400);
  assert.equal((await task.DELETE(request("/api/tasks/missing", "DELETE"), { params: Promise.resolve({ id: "missing" }) })).status, 404);
  assert.equal((await upcoming.GET(request("/api/upcoming?after=2030-11-05T01:00:00Z"))).status, 400);
  assert.equal((await upcoming.GET(request("/api/upcoming?task=cursor-without-time"))).status, 400);
  assert.equal((await upcoming.GET(request("/api/upcoming?task=invalid-date&after=2030-02-31T01:00:00Z"))).status, 400);
});

test("bulk status writes prevalidate the batch and roll back on storage errors", async () => {
  const first = database.createTask({ ...input, name: "Atomic first" });
  const second = database.createTask({ ...input, name: "Atomic second" });
  const items = [first, second].map(({ id, revision }) => ({ id, revision }));
  const patch = (status: unknown, batch: unknown[]) => tasks.PATCH(request("/api/tasks", "PATCH", { status, items: batch }));
  assert.equal((await patch(["paused"], items)).status, 400);
  assert.equal((await patch("paused", [items[0], null])).status, 400);
  assert.equal(database.getTask(first.id)?.status, "active");
  assert.equal((await patch("paused", [items[0], { ...items[0], id: ` ${first.id} ` }])).status, 400);
  assert.equal((await patch("paused", [{ id: "x".repeat(101), revision: 1 }])).status, 400);
  assert.equal(database.getTask(first.id)?.status, "active");
  const raw = database.__rawDatabaseForTests();
  raw.exec("CREATE TRIGGER fail_batch BEFORE UPDATE OF status ON tasks WHEN NEW.name = 'Atomic second' BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
  try {
    assert.equal((await patch("paused", items)).status, 500);
    assert.equal(database.getTask(first.id)?.status, "active");
  } finally { raw.exec("DROP TRIGGER fail_batch"); }
  const response = await patch("paused", [items[0], { ...items[1], revision: items[1].revision + 1 }]);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).results.map((item: { success: boolean }) => item.success), [true, false]);
  assert.equal(database.getTask(first.id)?.status, "paused");
  assert.equal(database.getTask(second.id)?.status, "active");
});

test("bulk permanent deletion only removes archived tasks with matching revisions", async () => {
  const archived = database.createTask({ ...input, name: "Archived bulk delete" });
  database.deleteTask(archived.id, new Date(), archived.revision);
  const stale = database.createTask({ ...input, name: "Stale bulk delete" });
  database.deleteTask(stale.id, new Date(), stale.revision);
  const active = database.createTask({ ...input, name: "Active bulk delete" });
  const archivedTask = database.getTask(archived.id)!;
  const staleTask = database.getTask(stale.id)!;
  const activeTask = database.getTask(active.id)!;
  const deletion = (items: unknown[], authorized = true) => tasks.DELETE(request("/api/tasks", "DELETE", { items }, authorized));

  assert.equal((await deletion([{ id: archived.id, revision: archivedTask.revision }], false)).status, 401);
  assert.equal((await deletion([{ id: archived.id, revision: archivedTask.revision }, { id: archived.id, revision: archivedTask.revision }])).status, 400);
  const response = await deletion([
    { id: archived.id, revision: archivedTask.revision },
    { id: stale.id, revision: staleTask.revision + 1 },
    { id: active.id, revision: activeTask.revision },
  ]);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.results.map((item: { success: boolean }) => item.success), [true, false, false]);
  assert.equal(database.getTask(archived.id), null);
  assert.ok(database.getTask(stale.id));
  assert.ok(database.getTask(active.id));
});

test("security audit requires a session and channel updates require a non-empty ID", async () => {
  const token = auth.createApiToken("API reader", "read", 1);
  assert.equal((await tasks.GET(request("/api/tasks", "GET", undefined, false, { authorization: `Bearer ${token}` }))).status, 200);
  assert.equal((await audit.GET(request("/api/audit", "GET", undefined, false, { authorization: `Bearer ${token}` }))).status, 401);
  assert.equal((await audit.GET(request("/api/audit"))).status, 200);
  const channel = { name: "Test channel", type: "bark", endpoint: "https://example.test", credential: "test-device-key" };
  assert.equal((await channels.POST(request("/api/channels", "POST", { ...channel, id: "" }))).status, 400);
  assert.equal((await channels.POST(request("/api/channels", "POST", channel))).status, 201);
});

test("a lowercase read-only Bearer token cannot fall back to a browser cookie for writes", async () => {
  const token = auth.createApiToken("Mixed credentials reader", "read", 1);
  const count = database.listTasks().length;
  const response = await tasks.POST(request("/api/tasks", "POST", input, true, { authorization: `bearer ${token}` }));
  assert.equal(response.status, 401);
  assert.equal(database.listTasks().length, count);
  assert.equal((await tasks.GET(request("/api/tasks", "GET", undefined, false, { authorization: `bearer ${token}` }))).status, 200);
});

test("browser-only security and audit reject explicit credentials even alongside a valid cookie", async () => {
  const token = auth.createApiToken("Browser-only boundary reader", "read", 1);
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  const raw = database.__rawDatabaseForTests();
  const count = raw.prepare("SELECT COUNT(*) total FROM api_tokens").get()?.total;
  for (const authorization of [`bearer ${token}`, "Bearer revoked-credential", "Bearer", "Basic invalid-credential", ""]) {
    const headers = { cookie, authorization };
    const securityResponse = await security.GET(request("/api/security", "GET", undefined, false, headers));
    const auditResponse = await audit.GET(request("/api/audit", "GET", undefined, false, headers));
    const response = await security.POST(request("/api/security", "POST", {
      action: "token", name: "Forbidden escalation", scope: "write", days: 0,
    }, false, headers));
    assert.deepEqual({
      statuses: [securityResponse.status, auditResponse.status, response.status],
      tokenCount: raw.prepare("SELECT COUNT(*) total FROM api_tokens").get()?.total,
    }, { statuses: [401, 401, 401], tokenCount: count });
  }
  assert.equal((await security.GET(request("/api/security", "GET", undefined, false, { cookie }))).status, 200);
  assert.equal((await audit.GET(request("/api/audit", "GET", undefined, false, { cookie }))).status, 200);
});

test("security actions recheck session authorization after a stalled body is read", async () => {
  const sessionToken = auth.createSessionToken();
  const cookie = `rubidium_session=${sessionToken}`;
  let releaseBody!: () => void;
  let signalBodyRead!: () => void;
  const bodyRead = new Promise<void>((resolve) => { signalBodyRead = resolve; });
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      signalBodyRead();
      return new Promise<void>((resolve) => {
        releaseBody = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ action: "token", name: "after-revocation", scope: "write", days: 0 })));
          controller.close();
          resolve();
        };
      });
    },
  }, { highWaterMark: 0 });
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    duplex: "half",
    headers: { host: "localhost:3000", "content-type": "application/json", cookie },
    body,
  };
  const raw = database.__rawDatabaseForTests();
  const tokenCount = Number(raw.prepare("SELECT COUNT(*) total FROM api_tokens").get()?.total);
  const pendingResponse = security.POST(new Request("http://localhost:3000/api/security", init));

  await bodyRead;
  auth.revokeSessionToken(sessionToken);
  releaseBody();

  const response = await pendingResponse;
  assert.equal(response.status, 401);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM api_tokens").get()?.total), tokenCount);
});

test("browser-only data transfer rejects explicit credentials before reading the body", async () => {
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  const reader = auth.createApiToken("Transfer boundary reader", "read", 1);
  const writer = auth.createApiToken("Transfer boundary writer", "write", 1);
  const before = database.listAuditEvents();
  const results: Array<{ path: string; status: number; bodyUsed: boolean }> = [];
  for (const [path, handler] of [["/api/data/export", dataExport.POST], ["/api/data/import", dataImport.POST]] as const) {
    for (const authorization of [`Bearer ${reader}`, `Bearer ${writer}`, "Bearer revoked-credential", "Basic invalid", ""]) {
      const transferRequest = request(path, "POST", {}, false, { cookie, authorization });
      const response = await handler(transferRequest);
      results.push({ path, status: response.status, bodyUsed: transferRequest.bodyUsed });
    }
    assert.equal((await handler(request(path, "POST", {}, false, { cookie }))).status, 400, "cookie-only requests reach input validation");
    assert.equal((await handler(request(path, "POST", {}, false))).status, 401);
  }
  assert.deepEqual(results, results.map(({ path }) => ({ path, status: 401, bodyUsed: false })), "explicit credentials must not reach snapshot processing");
  assert.deepEqual(database.listAuditEvents(), before);
});

test("testing a missing channel returns a resource-not-found response", async () => {
  const response = await channelTest.POST(request("/api/channels/missing-channel/test", "POST", {}), { params: Promise.resolve({ id: "missing-channel" }) });
  assert.equal(response.status, 404);
});

test("channel API protects credentials, checks revisions, and tests without queue records", async (context) => {
  const payload = {
    name: "API Ntfy", type: "ntfy", endpoint: "https://ntfy.example/base", topic: "api_alerts", credential: "private-channel-token",
  };
  assert.equal((await channels.GET(request("/api/channels", "GET", undefined, false))).status, 401);
  const readToken = auth.createApiToken("Channel reader", "read", 0);
  assert.equal((await channels.GET(request("/api/channels", "GET", undefined, false, { authorization: `Bearer ${readToken}` }))).status, 200);
  assert.equal((await channels.POST(request("/api/channels", "POST", payload, false, { authorization: `Bearer ${readToken}` }))).status, 401);
  assert.equal((await channels.POST(request("/api/channels", "POST", { ...payload, topic: "not valid" }))).status, 400);

  const createdResponse = await channels.POST(request("/api/channels", "POST", payload));
  assert.equal(createdResponse.status, 201);
  const created = (await createdResponse.json()).channel;
  assert.equal(created.credentialConfigured, true);
  assert.equal(JSON.stringify(created).includes(payload.credential), false);
  const listing = await (await channels.GET(request("/api/channels"))).json();
  assert.equal(JSON.stringify(listing).includes(payload.credential), false);
  assert.ok(listing.channels.some((channel: { id: string }) => channel.id === created.id));

  const update = { ...payload, id: created.id, credential: "", revision: created.revision };
  assert.equal((await channels.PUT(request("/api/channels", "PUT", { ...update, revision: 999 }))).status, 409);
  const updatedResponse = await channels.PUT(request("/api/channels", "PUT", { ...update, name: "API Ntfy Updated" }));
  assert.equal(updatedResponse.status, 200);
  const updated = (await updatedResponse.json()).channel;
  assert.equal(updated.name, "API Ntfy Updated");
  assert.equal(updated.credentialConfigured, true);

  const raw = database.__rawDatabaseForTests();
  const before = Number(raw.prepare("SELECT COUNT(*) AS count FROM deliveries").get()?.count);
  const fetchMock = context.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), "https://ntfy.example/base/api_alerts");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${payload.credential}`);
    return Response.json({ id: "api-test-message", event: "message", topic: "api_alerts" });
  });
  const tested = await channelTest.POST(request(`/api/channels/${created.id}/test`, "POST", {}), { params: Promise.resolve({ id: created.id }) });
  assert.equal(tested.status, 200);
  assert.equal((await tested.json()).delivered, true);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) AS count FROM deliveries").get()?.count), before);

  const clearedResponse = await channels.PUT(request("/api/channels", "PUT", {
    ...update, revision: updated.revision, clearCredential: true,
  }));
  assert.equal(clearedResponse.status, 200);
  const cleared = (await clearedResponse.json()).channel;
  assert.equal(cleared.credentialConfigured, false);
  assert.equal(JSON.stringify(cleared).includes(payload.credential), false);

  assert.equal((await channels.DELETE(request(`/api/channels?id=${created.id}`, "DELETE", undefined, true, { "if-match": String(updated.revision) }))).status, 409);
  assert.equal((await channels.DELETE(request(`/api/channels?id=${created.id}`, "DELETE", undefined, true, { "if-match": String(cleared.revision) }))).status, 200);

  const defaultChannel = listing.channels.find((channel: { isDefault: boolean }) => channel.isDefault);
  const preferencesBeforeChannelEdit = database.readSettingsState();
  const defaultUpdate = await channels.PUT(request("/api/channels", "PUT", {
    id: "default", name: defaultChannel.name, type: "bark", endpoint: defaultChannel.endpoint, topic: "", credential: "default-channel-secret", revision: defaultChannel.revision,
  }));
  assert.equal(defaultUpdate.status, 200);
  const configuredDefault = (await defaultUpdate.json()).channel;
  assert.deepEqual(database.readSettingsState(), preferencesBeforeChannelEdit);
  assert.equal(JSON.stringify(configuredDefault).includes("default-channel-secret"), false);
  const clearedDefault = await channels.PUT(request("/api/channels", "PUT", {
    id: "default", name: configuredDefault.name, type: "bark", endpoint: configuredDefault.endpoint, topic: "", credential: "", clearCredential: true, revision: configuredDefault.revision,
  }));
  assert.equal(clearedDefault.status, 200);
  const defaultBark = (await clearedDefault.json()).channel;
  assert.equal(defaultBark.credentialConfigured, false);

  const switchedToNtfyResponse = await channels.PUT(request("/api/channels", "PUT", {
    id: "default", name: "Primary Ntfy", type: "ntfy", endpoint: "https://ntfy.default.example", topic: "primary_alerts", credential: "", revision: defaultBark.revision,
  }));
  assert.equal(switchedToNtfyResponse.status, 200);
  const defaultNtfy = (await switchedToNtfyResponse.json()).channel;
  assert.equal(defaultNtfy.name, "Primary Ntfy");
  assert.equal(defaultNtfy.type, "ntfy");
  assert.equal(database.deliverySettings("default").channelType, "ntfy");

  fetchMock.mock.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), "https://ntfy.default.example/primary_alerts");
    assert.equal(new Headers(init?.headers).get("authorization"), null);
    return Response.json({ id: "primary-test-message", event: "message", topic: "primary_alerts" });
  });
  const defaultTest = await channelTest.POST(request("/api/channels/default/test", "POST", {}), { params: Promise.resolve({ id: "default" }) });
  assert.equal(defaultTest.status, 200);

  const preferences = database.readSettingsState();
  const updatedPreferences = await settings.PUT(request("/api/settings", "PUT", {
    ...preferences.settings, group: "Independent preference", revision: preferences.revision,
  }));
  assert.equal(updatedPreferences.status, 200);
  assert.deepEqual(database.listChannels()[0], defaultNtfy, "preferences must not mutate channels or their revisions");

  const switchedBack = await channels.PUT(request("/api/channels", "PUT", {
    id: "default", name: "Primary Bark", type: "bark", endpoint: "https://primary-bark.example", topic: "", credential: "primary-device-key", revision: database.listChannels()[0].revision,
  }));
  assert.equal(switchedBack.status, 200);
  assert.equal((await switchedBack.json()).channel.type, "bark");
  assert.equal(database.deliverySettings("default").deviceKey, "primary-device-key");
});

test("API credentials support permanent validity without changing finite expiry", async () => {
  const create = (name: string, days: number) => security.POST(request("/api/security", "POST", { action: "token", name, scope: "read", days }));
  const permanentResponse = await create("Permanent API token", 0);
  assert.equal(permanentResponse.status, 200);
  const permanent = (await permanentResponse.json()).token as string;
  const permanentRequest = () => new Request("http://localhost/api/tasks", { headers: { authorization: `Bearer ${permanent}` } });
  assert.equal(auth.requestIsAuthorized(permanentRequest()), true);

  const finiteResponse = await create("Finite API token", 1);
  assert.equal(finiteResponse.status, 200);
  const finite = (await finiteResponse.json()).token as string;
  const raw = database.__rawDatabaseForTests();
  raw.prepare("UPDATE api_tokens SET expires_at = ? WHERE name = ?").run(Date.now() - 1, "Finite API token");
  assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { headers: { authorization: `Bearer ${finite}` } })), false);

  const state = await (await security.GET(request("/api/security"))).json();
  assert.equal(state.tokens.some((item: { name: string }) => item.name === "Finite API token"), false);
  assert.equal(state.tokens.find((item: { name: string }) => item.name === "Permanent API token").expiresAt, 0);
  assert.equal((await create("Cleanup API token", 0)).status, 200);
  assert.equal(raw.prepare("SELECT COUNT(*) count FROM api_tokens WHERE name = ?").get("Finite API token")?.count, 0);
  assert.equal(auth.requestIsAuthorized(permanentRequest()), true);

  for (const days of [-1, 366, 1.5]) assert.equal((await create(`Invalid ${days}`, days)).status, 400);
});

test("browser sessions are capped, expired entries are cleaned, and listings are paginated", async () => {
  const raw = database.__rawDatabaseForTests();
  raw.exec("DELETE FROM sessions");
  const tokens = Array.from({ length: 23 }, () => auth.createSessionToken());
  const sessionId = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")).id as string;
  const cookie = `rubidium_session=${tokens.at(-1)}`;
  raw.prepare("INSERT INTO sessions (id, expires_at, fingerprint) VALUES (?, ?, ?)").run("expired-session", Date.now() - 1, "expired-fingerprint");
  const getPage = async (page: string) => security.GET(new Request(`http://localhost:3000/api/security?page=${page}`, {
    headers: { host: "localhost:3000", cookie },
  }));

  const first = await getPage("1");
  assert.equal(first.status, 200);
  const firstPayload = await first.json();
  assert.deepEqual(firstPayload.sessionPagination, { page: 1, pageSize: 10, total: 23 });
  assert.equal(firstPayload.sessions.length, 10);
  assert.equal(firstPayload.sessions[0].id, sessionId(tokens[22]));
  assert.equal(raw.prepare("SELECT COUNT(*) count FROM sessions WHERE id = 'expired-session'").get()?.count, 0);

  const secondPayload = await (await getPage("2")).json();
  assert.equal(secondPayload.sessionPagination.page, 2);
  assert.equal(secondPayload.sessions.length, 10);
  assert.equal(firstPayload.sessions.some((item: { id: string }) => secondPayload.sessions.some((next: { id: string }) => next.id === item.id)), false);
  const clamped = await (await getPage("999")).json();
  assert.deepEqual(clamped.sessionPagination, { page: 3, pageSize: 10, total: 23 });
  assert.equal(clamped.sessions.length, 3);
  for (const value of ["0", "Infinity", "1.5"]) assert.equal((await getPage(value)).status, 400);

  raw.exec("DELETE FROM sessions");
  const recentTokens = Array.from({ length: 105 }, () => auth.createSessionToken());
  assert.equal(raw.prepare("SELECT COUNT(*) count FROM sessions").get()?.count, 100);
  assert.equal(raw.prepare("SELECT 1 FROM sessions WHERE id = ?").get(sessionId(recentTokens[0])), undefined);
  assert.ok(raw.prepare("SELECT 1 FROM sessions WHERE id = ?").get(sessionId(recentTokens.at(-1)!)));

  const insertLegacySession = raw.prepare("INSERT INTO sessions (id, expires_at, fingerprint) VALUES (?, ?, ?)");
  for (let index = 0; index < 10; index += 1) insertLegacySession.run(`legacy-session-${index}`, Date.now() + 60_000, "legacy-fingerprint");
  assert.equal(raw.prepare("SELECT COUNT(*) count FROM sessions").get()?.count, 110);
  const bounded = await security.GET(new Request("http://localhost:3000/api/security?page=1", {
    headers: { host: "localhost:3000", cookie: `rubidium_session=${recentTokens.at(-1)}` },
  }));
  assert.equal(bounded.status, 200);
  assert.deepEqual((await bounded.json()).sessionPagination, { page: 1, pageSize: 10, total: 100 });
  assert.equal(raw.prepare("SELECT COUNT(*) count FROM sessions").get()?.count, 100);
  assert.equal(raw.prepare("SELECT 1 FROM sessions WHERE id = ?").get(sessionId(recentTokens[5])), undefined);
});

test("health requires a writable database and a fresh enabled scheduler", async () => {
  const previous = process.env.RUBIDIUM_DISABLE_SCHEDULER;
  const raw = database.__rawDatabaseForTests();
  try {
    process.env.RUBIDIUM_DISABLE_SCHEDULER = "1";
    database.writeRuntimeState("scheduler_heartbeat", String(Date.now()));
    assert.equal((await health.GET()).status, 503);
    delete process.env.RUBIDIUM_DISABLE_SCHEDULER;
    assert.equal((await health.GET()).status, 200);
    raw.exec("PRAGMA query_only=ON");
    assert.equal((await health.GET()).status, 503);
    raw.exec("PRAGMA query_only=OFF");
    database.writeRuntimeState("scheduler_heartbeat", String(Date.now() - 16_000));
    assert.equal((await health.GET()).status, 503);
    database.writeRuntimeState("scheduler_heartbeat", String(Date.now() + 60_000));
    assert.equal((await health.GET()).status, 503);
  } finally {
    raw.exec("PRAGMA query_only=OFF");
    if (previous === undefined) delete process.env.RUBIDIUM_DISABLE_SCHEDULER;
    else process.env.RUBIDIUM_DISABLE_SCHEDULER = previous;
  }
});

test("authentication storage failures return 500 rather than logging the user out", async () => {
  const authenticated = request("/api/tasks");
  const raw = database.__rawDatabaseForTests();
  raw.exec("ALTER TABLE sessions RENAME TO sessions_unavailable");
  try { assert.equal((await tasks.GET(authenticated)).status, 500); }
  finally { raw.exec("ALTER TABLE sessions_unavailable RENAME TO sessions"); }
});

test("delivery cancellation and attempt history follow authentication and retention contracts", async () => {
  const reminder = database.createTask({ ...input, name: "Cancellation API", preset: "daily", cron: "0 9 * * *", startsAt: "2030-11-05T09:00:00+08:00" });
  database.queueTaskBatch(reminder.id, new Date(reminder.nextRunAt!), 1);
  const item = database.listDeliveries({ page: 1, pageSize: 10, q: "Cancellation API" }).deliveries[0];
  const context = { params: Promise.resolve({ id: item.id }) };
  const historyPath = `/api/deliveries/${item.id}/attempts`;
  const cancelPath = `/api/deliveries/${item.id}/cancel`;
  assert.equal((await attempts.GET(request(historyPath, "GET", undefined, false), context)).status, 401);
  assert.equal((await cancellation.POST(request(cancelPath, "POST", {}, false), context)).status, 401);
  assert.equal((await cancellation.POST(request(cancelPath, "POST", {}, true, { origin: "https://evil.example" }), context)).status, 403);
  assert.deepEqual(await (await attempts.GET(request(historyPath), context)).json(), { attempts: [] });
  assert.equal((await deliveries.PATCH(request("/api/deliveries", "PATCH", { action: ["cancel"], ids: [item.id] }))).status, 400);
  assert.equal((await cancellation.POST(request("/api/deliveries/missing/cancel", "POST", {}), { params: Promise.resolve({ id: "missing" }) })).status, 404);
  assert.equal((await cancellation.POST(request(cancelPath, "POST", {}), context)).status, 200);
  assert.equal((await cancellation.POST(request(cancelPath, "POST", {}), context)).status, 409);
  const listing = await (await deliveries.GET(request("/api/deliveries?status=cancelled&q=Cancellation%20API&page=999"))).json();
  assert.equal(listing.page, 1);
  assert.equal(listing.total, 1);
  assert.equal(listing.deliveries[0].taskName, "Cancellation API");
  assert.equal(database.getTask(reminder.id)?.queuedCount, 1);
  assert.equal(database.getTask(reminder.id)?.sentCount, 0);
});

test("bulk delivery changes roll back earlier items on a storage failure", async (context) => {
  const name = "Bulk delivery rollback";
  const reminder = database.createTask({ ...input, name }, new Date(input.startsAt));
  database.queueTaskBatch(reminder.id, new Date("2030-11-08T01:00:00Z"), 2);
  const listing = () => database.listDeliveries({ page: 1, pageSize: 10, q: name }).deliveries;
  const ids = listing().map(({ id }) => id);
  assert.equal(ids.length, 2);
  const raw = database.__rawDatabaseForTests();
  raw.exec(`CREATE TRIGGER fail_bulk_cancel BEFORE UPDATE OF status ON deliveries
    WHEN NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM deliveries WHERE task_id = NEW.task_id AND status = 'cancelled')
    BEGIN SELECT RAISE(ABORT, 'storage failure'); END`);
  context.mock.method(console, "error", () => {});
  const cancel = (batch: string[]) => deliveries.PATCH(request("/api/deliveries", "PATCH", { action: "cancel", ids: batch }));
  try {
    assert.equal((await cancel(ids)).status, 500);
    assert.deepEqual(listing().map(({ status }) => status), ["pending", "pending"]);
    assert.equal(database.listAuditEvents().some(({ action, target }) => action === "delivery.cancel" && ids.includes(target)), false);
  } finally { raw.exec("DROP TRIGGER fail_bulk_cancel"); }
  const response = await cancel([ids[0], "missing-delivery", ids[1]]);
  assert.deepEqual((await response.json()).results.map((item: { success: boolean }) => item.success), [true, false, true]);
});

test("bulk history cleanup crosses bounded batches without deleting retrying deliveries", async () => {
  const task = database.createTask({ ...input, name: "Batched history cleanup" });
  const raw = database.__rawDatabaseForTests();
  const insert = raw.prepare(`INSERT INTO deliveries
    (id, task_id, occurrence_at, status, attempts, next_attempt_at, created_at, delivered_at, title, body, activity_at, manual_only, device_id, notification)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'default', '{}')`);
  const activity = new Date(Date.now() - 10 * 86_400_000).toISOString();
  for (let index = 0; index < 105; index += 1) {
    insert.run(`api-old-history-${index}`, task.id, new Date(Date.now() - (20 + index) * 60_000).toISOString(), "sent", 1, activity, activity, activity, "Old history", activity, 0);
  }
  insert.run("api-current-retry", task.id, activity, "pending", 3, new Date(Date.now() + 86_400_000).toISOString(), activity, null, "Retry work", activity, 1);
  raw.prepare("UPDATE tasks SET queued_count = 106, sent_count = 105 WHERE id = ?").run(task.id);

  const before = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const response = await deliveries.DELETE(request("/api/deliveries", "DELETE", { before, all: true }, true, {
    origin: "http://localhost:3000", "sec-fetch-site": "same-origin",
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 105 });
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id LIKE 'api-old-history-%'").get()?.total), 0);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id = 'api-current-retry'").get()?.total), 1);
  assert.deepEqual({ queued: database.getTask(task.id)?.queuedCount, sent: database.getTask(task.id)?.sentCount }, { queued: 106, sent: 105 });
});

test("history cleanup validates exact cutoff dates and boolean flags before deleting records", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2030-03-31T00:00:00Z") });
  const reminder = database.createTask({ ...input, startsAt: "2029-11-05T09:00:00+08:00", name: "Strict history cutoff" });
  const raw = database.__rawDatabaseForTests();
  const timestamp = "2030-03-02T00:00:00.000Z";
  const id = "strict-history-cutoff-record";
  raw.prepare(`INSERT INTO deliveries
    (id, task_id, occurrence_at, status, attempts, next_attempt_at, created_at, delivered_at, title, body, activity_at)
    VALUES (?, ?, ?, 'sent', 1, ?, ?, ?, 'History cutoff', '', ?)`)
    .run(id, reminder.id, timestamp, timestamp, timestamp, timestamp, timestamp);

  for (const body of [
    { before: "2030-02-31T00:00:00Z" },
    { before: "03/03/2030" },
    { before: "2030-03-03" },
    { before: "2030-03-03T00:00:00Z", all: "true" },
    { before: "2030-03-03T00:00:00Z", compact: 1 },
  ]) {
    const response = await deliveries.DELETE(request("/api/deliveries", "DELETE", body));
    assert.ok(raw.prepare("SELECT 1 FROM deliveries WHERE id = ?").get(id), "invalid cleanup input must not delete history");
    assert.equal(response.status, 400);
  }

  const response = await deliveries.DELETE(request("/api/deliveries", "DELETE", { before: "2030-03-03T08:00:00+08:00", all: false, compact: false }));
  assert.equal(response.status, 200);
  assert.equal(raw.prepare("SELECT 1 FROM deliveries WHERE id = ?").get(id), undefined);
});

test("delivery retry distinguishes a missing record from a state conflict", async () => {
  const missing = await deliveryRetry.POST(request("/api/deliveries/missing/retry", "POST", {}), { params: Promise.resolve({ id: "missing" }) });
  assert.equal(missing.status, 404);
  const reminder = database.createTask({ ...input, name: "Retry status API", preset: "daily", cron: "0 9 * * *", startsAt: "2030-11-05T09:00:00+08:00" });
  database.queueTaskBatch(reminder.id, new Date(reminder.nextRunAt!), 1);
  const item = database.listDeliveries({ page: 1, pageSize: 10, q: "Retry status API" }).deliveries[0];
  database.__rawDatabaseForTests().prepare("UPDATE deliveries SET status = 'sent' WHERE id = ?").run(item.id);
  const conflict = await deliveryRetry.POST(request(`/api/deliveries/${item.id}/retry`, "POST", {}), { params: Promise.resolve({ id: item.id }) });
  assert.equal(conflict.status, 409);
});
