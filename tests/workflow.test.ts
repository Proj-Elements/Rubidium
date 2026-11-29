import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { logError } from "../lib/logging";
import { taskInputSchema } from "../lib/validation";

const directory = mkdtempSync(join(tmpdir(), "barker-workflow-"));
process.env.RUBIDIUM_DATA_DIR = directory;
after(() => rmSync(directory, { recursive: true, force: true }));
let db: typeof import("../lib/db");
let scheduler: typeof import("../lib/scheduler");
before(async () => {
  db = await import("../lib/db");
  scheduler = await import("../lib/scheduler");
});
beforeEach(() => {
  db.__rawDatabaseForTests().exec("DELETE FROM deliveries; DELETE FROM tasks;");
});

const input = {
  name: "Morning review", description: "Original message", startsAt: "2030-10-19T01:30:00Z",
  preset: "daily" as const, cron: "30 9 * * *", repeatCount: 10, endDate: null,
};
const created = new Date("2030-10-18T00:00:00Z");
const due = new Date("2030-10-19T01:30:00Z");

test("task and outbox writes enforce Bark's encoded payload limit without restricting Ntfy", () => {
  const bark = db.saveChannel({ name: "Payload test", type: "bark", endpoint: "https://bark.example", credential: "k".repeat(300) });
  const large = taskInputSchema.parse({ ...input, deviceId: bark.id, description: "文".repeat(970),
    notification: { group: "组".repeat(100), sound: "铃".repeat(80), icon: `https://example.test/${"i".repeat(270)}` } });
  assert.throws(() => db.createTask(large, created), { status: 400 });
  const task = db.createTask({ ...large, description: "short" }, created);
  assert.throws(() => db.updateTask(task.id, large, created, task.revision), { status: 400 });
  assert.deepEqual(db.getTask(task.id), task);
  db.queueTaskBatch(task.id, due);
  const delivery = db.recentDeliveries()[0];
  assert.throws(() => db.editDelivery(delivery.id, large.name, large.description, delivery.updatedAt, due), { status: 400 });
  assert.deepEqual(db.recentDeliveries()[0], delivery);
  db.editDelivery(delivery.id, large.name, "corrected", delivery.updatedAt, due);
  const ntfy = db.saveChannel({ name: "Ntfy payload", type: "ntfy", endpoint: "https://ntfy.example", topic: "test" });
  assert.equal(db.createTask({ ...large, deviceId: ntfy.id }, created).description, large.description);
});

test("idempotent creation still replays after the original channel is retired", () => {
  const channel = db.saveChannel({ name: "Retired", type: "ntfy", endpoint: "https://ntfy.example", topic: "test" });
  const original = { ...input, deviceId: channel.id };
  const key = "retired_channel_request";
  const task = db.createTask(original, created, key);
  const edited = db.updateTask(task.id, { ...input, deviceId: "default" }, created, task.revision);
  db.removeChannel(channel.id, channel.revision);
  assert.deepEqual(db.createTask(original, created, key), edited);
  assert.equal(db.listTasks().length, 1);
});

test("queued messages keep their original payload after a task is edited", async () => {
  const task = db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(due);
  db.updateTask(task.id, { ...input, name: "Renamed", description: "Changed message" }, new Date("2030-10-19T02:00:00Z"));
  const delivery = db.claimDelivery(due);
  assert.equal(delivery?.name, input.name);
  assert.equal(delivery?.description, input.description);
});

test("archive keeps pending messages deliverable and never discards history", async () => {
  const task = db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(due);
  assert.equal(db.deleteTask(task.id, due), true);
  assert.equal(db.getTask(task.id)?.status, "archived");
  assert.equal(db.getTask(task.id)?.nextRunAt, null);
  assert.equal(db.deliverySummary().pending, 1);
  await scheduler.processOneDelivery(due, async () => {});
  assert.equal(db.getTask(task.id)?.sentCount, 1);
  assert.equal(db.deliverySummary().pending, 0);
});

test("pause stops future scheduling, resume skips paused time, pending delivery survives", async () => {
  const task = db.createTask(input, created);
  db.setTaskStatus(task.id, "paused", due);
  assert.equal(db.deliverySummary().pending, 1);
  const resumed = db.setTaskStatus(task.id, "active", new Date("2030-10-23T02:00:00Z"));
  assert.equal(resumed?.nextRunAt, "2030-10-24T01:30:00.000Z");
  assert.equal(db.deliverySummary().pending, 1);
});

test("manual retry makes a failed delivery due immediately without resetting attempts", async () => {
  db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(due);
  await scheduler.processOneDelivery(due, async () => { throw new Error("offline"); });
  const item = db.listDeliveries({ page: 1, pageSize: 20, status: "retrying" }).deliveries[0];
  assert.equal(item.attempts, 1);
  assert.equal(db.retryDelivery(item.id, due), true);
  assert.equal(db.claimDelivery(due)?.attempts, 1);
});

test("downtime is backfilled but bounded; duplicate cycles cannot create duplicate occurrences", async () => {
  const task = db.createTask(input, created);
  const late = new Date("2030-10-22T02:00:00Z");
  assert.equal(await scheduler.enqueueDueOccurrences(late), 4);
  assert.equal(await scheduler.enqueueDueOccurrences(late), 0);
  assert.equal(db.getTask(task.id)?.queuedCount, 4);
});

test("edit preview excludes existing occurrences and respects the remaining count without writing", async () => {
  const task = db.createTask({ ...input, repeatCount: 3 }, created);
  await scheduler.enqueueDueOccurrences(due);
  const preview = db.previewTaskUpdate(task.id, { ...input, repeatCount: 3 }, new Date("2030-10-20T01:30:00Z"));
  assert.deepEqual(preview?.map((date) => date.toISOString()), ["2030-10-21T01:30:00.000Z"]);
  assert.equal(db.getTask(task.id)?.queuedCount, 1, "preview must never enqueue or change data");
  const updated = db.updateTask(task.id, { ...input, repeatCount: 3 }, new Date("2030-10-20T01:30:00Z"));
  assert.equal(updated?.nextRunAt, preview?.[0]?.toISOString());
});

test("lowering a repeat limit can finish a task without discarding pending messages", async () => {
  const task = db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(due);
  assert.deepEqual(db.previewTaskUpdate(task.id, { ...input, repeatCount: 1 }, due), []);
  assert.equal(db.updateTask(task.id, { ...input, repeatCount: 1 }, due)?.status, "completed");
  assert.equal(db.deliverySummary().pending, 1);
});

test("a successful newer message does not hide another message's failure", async () => {
  const task = db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(new Date("2030-10-20T01:30:00Z"));
  const first = db.claimDelivery(new Date("2030-10-20T01:30:00Z"))!;
  db.markDeliveryFailed(first.id, first.leaseUntil, 1, "Earlier message offline", new Date("2030-10-20T01:30:00Z"));
  let newerMessageSent = false;
  await scheduler.processOneDelivery(new Date("2030-10-20T01:30:00Z"), async () => { newerMessageSent = true; });
  assert.equal(newerMessageSent, true);
  assert.equal(db.getTask(task.id)?.sentCount, 1);
  assert.equal(db.getTask(task.id)?.lastError, "Earlier message offline");
});

test("valid JSON with invalid settings fields safely falls back to defaults", () => {
  for (const value of [null, [], { title: 123 }, { displayTimeZone: "invalid" }]) {
    db.__rawDatabaseForTests().prepare("UPDATE settings SET value = ? WHERE key = 'default'").run(JSON.stringify(value));
    assert.equal(db.readSettings().title, "Rubidium 提醒");
    assert.equal(db.readSettings().displayTimeZone, "Asia/Shanghai");
  }
});

test("a corrupt settings revision is repaired instead of producing NaN conflicts", () => {
  const previous = db.settingsRevision();
  db.__rawDatabaseForTests().prepare("UPDATE settings SET value = 'broken' WHERE key = 'revision'").run();
  assert.equal(db.settingsRevision(), 1);
  db.__rawDatabaseForTests().prepare("UPDATE settings SET value = ? WHERE key = 'revision'").run(String(previous));
});

test("writing settings restores a missing revision row instead of creating a permanent stale-version loop", () => {
  const raw = db.__rawDatabaseForTests();
  const previousSettings = raw.prepare("SELECT value FROM settings WHERE key = 'default'").get() as { value: string };
  const previousRevision = db.settingsRevision();
  raw.prepare("DELETE FROM settings WHERE key = 'revision'").run();
  try {
    assert.equal(db.writeSettings(db.readSettings(), 1), 2);
    assert.equal(db.settingsRevision(), 2);
  } finally {
    raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('default', ?)").run(previousSettings.value);
    raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('revision', ?)").run(String(previousRevision));
  }
});

test("a slow Bark request does not block materializing newly due reminders", async () => {
  db.createTask(input, created);
  let release!: () => void;
  let started!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const send = async () => { started(); await blocked; };
  const first = scheduler.runSchedulerCycle(due, send);
  await ready;
  const second = scheduler.runSchedulerCycle(new Date("2030-10-20T01:30:00Z"), send);
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(db.listDeliveries({ page: 1, pageSize: 10 }).total, 2);
  } finally {
    release();
    await Promise.all([first, second]);
  }
});

test("cancelling and expiring messages retain history without counting as delivered", async () => {
  const task = db.createTask({ ...input, maxLatenessMinutes: 1 }, created);
  await scheduler.enqueueDueOccurrences(due);
  const first = db.listDeliveries({ page: 1, pageSize: 10 }).deliveries[0];
  assert.equal(db.cancelDelivery(first.id, due), true);
  assert.equal(db.cancelDelivery(first.id, due), false);
  assert.equal(db.claimDelivery(due), null);
  await scheduler.enqueueDueOccurrences(new Date("2030-10-20T01:32:00Z"));
  const listing = db.listDeliveries({ page: 1, pageSize: 10 });
  assert.equal(listing.deliveries.find((item) => item.id === first.id)?.status, "cancelled");
  assert.equal(listing.deliveries.find((item) => item.id !== first.id)?.status, "expired");
  assert.equal(db.getTask(task.id)?.queuedCount, 2);
  assert.equal(db.getTask(task.id)?.sentCount, 0);
});

test("attempt history records failure, lease interruption, and eventual acknowledgement", async () => {
  const task = db.createTask(input, created);
  await scheduler.enqueueDueOccurrences(due);
  const first = db.claimDelivery(due)!;
  db.markDeliveryFailed(first.id, first.leaseUntil, 1, "offline", due);
  const secondAt = new Date(due.getTime() + 5000);
  db.claimDelivery(secondAt);
  const thirdAt = new Date(secondAt.getTime() + 120001);
  const third = db.claimDelivery(thirdAt)!;
  db.markDeliverySent(third.id, third.leaseUntil, thirdAt);
  assert.deepEqual(db.deliveryAttempts(first.id).map((item) => item.outcome), ["sent", "interrupted", "failed"]);
  assert.equal(db.getTask(task.id)?.sentCount, 1);
});

test("history pruning preserves cumulative scheduling budgets and pending messages", async () => {
  const task = db.createTask({ ...input, repeatCount: 3 }, created);
  await scheduler.enqueueDueOccurrences(due);
  const first = db.claimDelivery(due)!;
  db.markDeliverySent(first.id, first.leaseUntil, due);
  await scheduler.enqueueDueOccurrences(new Date("2030-10-20T01:30:00Z"));
  assert.equal(db.pruneHistory("2030-10-21T00:00:00.000Z"), 1);
  assert.equal(db.deliveryAttempts(first.id).length, 0);
  assert.equal(db.deliverySummary().pending, 1);
  assert.equal(db.getTask(task.id)?.sentCount, 1);
  assert.equal(db.getTask(task.id)?.queuedCount, 2);
  await scheduler.enqueueDueOccurrences(new Date("2030-10-21T01:30:00Z"));
  assert.equal(db.getTask(task.id)?.status, "completed");
  assert.equal(db.getTask(task.id)?.queuedCount, 3);
});

test("invalid preferences do not change channel credentials, including after rotation", (context) => {
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  const valid = { ...db.readSettings(), title: "Rubidium", sound: "", group: "", icon: "", historyRetentionDays: 0 };
  const channel = db.saveChannel({ ...db.listChannels()[0], endpoint: "https://bark.test", credential: "previous/key" });
  db.__rawDatabaseForTests().prepare("UPDATE settings SET value = ? WHERE key = 'default'").run(JSON.stringify({ ...valid, icon: "bad icon" }));
  assert.equal(db.deliverySettings("default").endpoint, channel.endpoint);
  assert.equal(db.deliverySettings("default").deviceKey, "previous/key");
  assert.equal(db.readSettings().icon, "");
  const task = db.createTask(input, created);
  db.__rawDatabaseForTests().prepare("UPDATE tasks SET last_error = ? WHERE id = ?").run(`upstream exposed previous/key ${encodeURIComponent("previous/key")}`, task.id);
  db.saveChannel({ ...channel, credential: "replacement-key" });
  assert.doesNotMatch(db.getTask(task.id)?.lastError ?? "", /previous/);
  logError("test.default-channel-secret", new Error("previous/key replacement-key"));
  const logged = messages.pop() ?? "";
  assert.match(logged, /previous\/key/);
  assert.doesNotMatch(logged, /replacement-key/);
});

test("channel credential rotation and deletion replace the active log secret", (context) => {
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  let channel = db.saveChannel({ name: "Rotating Bark", type: "bark", endpoint: "https://bark.example", topic: "", credential: "first-channel-device-key" });
  const first = "first-channel-device-key";
  const second = "second-channel-device-key";
  const capture = (value: string) => {
    logError("test.channel-secret", new Error(value));
    return messages.pop() ?? "";
  };
  try {
    assert.doesNotMatch(capture(first), new RegExp(first));
    channel = db.saveChannel({ id: channel.id, name: channel.name, type: "bark", endpoint: channel.endpoint, topic: "", credential: second, revision: channel.revision });
    const rotated = capture(`${first} ${second}`);
    assert.match(rotated, new RegExp(first));
    assert.doesNotMatch(rotated, new RegExp(second));
    db.removeChannel(channel.id, channel.revision);
    assert.match(capture(second), new RegExp(second));
  } finally {
    try { db.removeChannel(channel.id, channel.revision); } catch {}
  }
});

test("automatic history retention removes one bounded batch and preserves retrying work and counters", async () => {
  const raw = db.__rawDatabaseForTests();
  const task = db.createTask({ ...input, startsAt: "2040-10-19T01:30:00Z", repeatCount: null }, created);
  db.writeSettings({ ...db.readSettings(), historyRetentionDays: 30 });
  const insertDelivery = raw.prepare(`INSERT INTO deliveries
    (id, task_id, occurrence_at, status, attempts, next_attempt_at, created_at, delivered_at, title, body, activity_at, manual_only, device_id, notification)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'default', '{}')`);
  const oldActivity = "2028-01-01T00:00:00.000Z";
  for (let index = 0; index < 150; index += 1) {
    const status = index % 3 === 0 ? "sent" : index % 3 === 1 ? "cancelled" : "expired";
    const activity = new Date(Date.UTC(2027, 0, 1, 0, index)).toISOString();
    insertDelivery.run(`retention-ended-${index}`, task.id, activity, status,
      status === "sent" ? 1 : 0, oldActivity, oldActivity, status === "sent" ? activity : null, "Ended history", activity, 0);
  }
  insertDelivery.run("retention-retrying", task.id, "2028-01-01T04:00:00.000Z", "pending", 3, "2040-01-01T00:00:00.000Z", oldActivity, null, "Retrying", oldActivity, 1);
  insertDelivery.run("retention-sending", task.id, "2028-01-01T04:01:00.000Z", "sending", 1, "2040-01-01T00:00:00.000Z", oldActivity, null, "Sending", oldActivity, 0);
  raw.prepare("UPDATE deliveries SET lease_until = '2040-01-01T00:00:00.000Z' WHERE id = 'retention-sending'").run();
  raw.prepare("UPDATE tasks SET queued_count = 152, sent_count = 50 WHERE id = ?").run(task.id);
  raw.prepare(`INSERT INTO delivery_attempts (id, delivery_id, lease_token, started_at, finished_at, outcome)
    VALUES ('retention-attempt', 'retention-ended-0', 'retention-lease', ?, ?, 'sent')`).run("2027-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z");

  scheduler.__resetHistoryMaintenanceForTests();
  const now = new Date("2030-10-21T00:00:00Z");
  const started = performance.now();
  await scheduler.runSchedulerCycle(now, async () => {});
  assert.ok(performance.now() - started < 1000, "a history cleanup batch must not stall the scheduler for seconds");
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id LIKE 'retention-ended-%'").get()?.total), 50);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM delivery_attempts WHERE id = 'retention-attempt'").get()?.total), 0);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id IN ('retention-retrying', 'retention-sending')").get()?.total), 2);
  assert.deepEqual(db.getTask(task.id) && { queued: db.getTask(task.id)!.queuedCount, sent: db.getTask(task.id)!.sentCount }, { queued: 152, sent: 50 });

  await scheduler.runSchedulerCycle(now, async () => {});
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id LIKE 'retention-ended-%'").get()?.total), 0);
  assert.equal(Number(raw.prepare("SELECT COUNT(*) total FROM deliveries WHERE id IN ('retention-retrying', 'retention-sending')").get()?.total), 2);
  assert.deepEqual(db.getTask(task.id) && { queued: db.getTask(task.id)!.queuedCount, sent: db.getTask(task.id)!.sentCount }, { queued: 152, sent: 50 });
});
