import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { DeliveryError } from "../lib/bark";
import { sendNotification } from "../lib/notification";
import { DEFAULT_SETTINGS } from "../lib/types";

const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-notification-"));
process.env.RUBIDIUM_DATA_DIR = directory;
let db: typeof import("../lib/db");
let scheduler: typeof import("../lib/scheduler");
before(async () => { db = await import("../lib/db"); scheduler = await import("../lib/scheduler"); });
beforeEach(() => {
  const raw = db.__rawDatabaseForTests();
  raw.exec("DELETE FROM deliveries; DELETE FROM tasks; DELETE FROM devices WHERE id <> 'default'; DELETE FROM runtime_state;");
  raw.exec("UPDATE devices SET type = 'bark', endpoint = 'https://bark.example', topic = '', device_key = 'test-credential' WHERE id = 'default'");
  db.writeSettings(DEFAULT_SETTINGS);
});
after(() => rmSync(directory, { recursive: true, force: true }));

const due = new Date("2030-01-01T01:00:00.000Z");
function pendingDelivery(deviceId = "default") {
  const task = db.createTask({
    name: "Durable notification", startsAt: due.toISOString(), preset: "once", cron: "0 9 * * *", repeatCount: 1, deviceId,
  }, new Date("2030-01-01T00:00:00.000Z"));
  db.queueTaskBatch(task.id, due);
  return db.listDeliveries({ page: 1, pageSize: 50 }).deliveries.find((delivery) => delivery.taskId === task.id)!;
}

function rejectAcknowledgementPersistence(): void {
  db.__rawDatabaseForTests().exec(`CREATE TRIGGER reject_acknowledgement BEFORE UPDATE OF sent_count ON tasks
    WHEN NEW.sent_count > OLD.sent_count BEGIN SELECT RAISE(ABORT, 'acknowledgement persistence unavailable'); END;`);
}

test("an acknowledgement persistence failure preserves its lease and counts one eventual delivery", async (context) => {
  context.mock.method(console, "error", () => {});
  const original = pendingDelivery();
  const raw = db.__rawDatabaseForTests();
  let requests = 0;
  rejectAcknowledgementPersistence();
  try {
    await assert.rejects(scheduler.processOneDelivery(due, async () => { requests += 1; }), /acknowledgement persistence unavailable/);
    const row = raw.prepare("SELECT status, attempts, lease_until, last_error FROM deliveries WHERE id = ?").get(original.id)!;
    assert.equal(row.status, "sending");
    assert.equal(row.attempts, 0);
    assert.equal(row.lease_until, new Date(due.getTime() + 120_000).toISOString());
    assert.equal(row.last_error, null);
    assert.equal(db.deliveryAttempts(original.id)[0].outcome, "sending");
    assert.equal(db.getTask(original.taskId)?.sentCount, 0);
  } finally {
    raw.exec("DROP TRIGGER reject_acknowledgement");
  }
  assert.equal(await scheduler.processOneDelivery(new Date(due.getTime() + 121_000), async () => { requests += 1; }), true);
  assert.equal(requests, 2, "a lost durable acknowledgement can require an at-least-once retry");
  assert.equal(db.getTask(original.taskId)?.sentCount, 1);
  assert.equal(db.getTask(original.taskId)?.queuedCount, 1);
  assert.deepEqual(db.deliveryAttempts(original.id).map((attempt) => attempt.outcome), ["sent", "interrupted"]);
  assert.equal(db.listDeliveries({ page: 1, pageSize: 1 }).deliveries[0].attempts, 2);
});

test("an acknowledgement persistence failure makes the scheduler unhealthy", async (context) => {
  context.mock.method(console, "error", () => {});
  pendingDelivery();
  rejectAcknowledgementPersistence();
  try {
    await scheduler.runSchedulerCycle(due, async () => {});
    assert.equal(db.readRuntimeState("scheduler_error"), "cycle_failed");
    assert.equal(scheduler.schedulerHealth(), false);
  } finally {
    db.__rawDatabaseForTests().exec("DROP TRIGGER reject_acknowledgement");
  }
});

for (const { type, failure } of [
  { type: "bark" as const, failure: new DeliveryError("old credential rejected", { kind: "permanent", status: 401 }) },
  { type: "ntfy" as const, failure: new DeliveryError("old endpoint throttled", { status: 429, retryAt: new Date(due.getTime() + 3_600_000) }) },
]) {
  test(`a ${type} repair during an in-flight failure retries the live channel without the old hold`, async (context) => {
    context.mock.method(console, "error", () => {});
    const channel = db.saveChannel({ name: "Live channel", type, endpoint: "https://notify.example", topic: type === "ntfy" ? "alerts" : "", credential: "old-credential" });
    const mirror = db.saveChannel({ name: "Old channel identity", type, endpoint: channel.endpoint, topic: channel.topic, credential: "old-credential" });
    const original = pendingDelivery(channel.id);
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let reject!: (error: Error) => void;
    const response = new Promise<void>((_resolve, rejectResponse) => { reject = rejectResponse; });
    const operation = scheduler.processOneDelivery(due, async (settings) => {
      assert.equal(settings.deviceKey, "old-credential");
      started();
      await response;
    });
    try {
      await ready;
      db.saveChannel({ ...channel, credential: "repaired-credential" });
      reject(failure);
      assert.equal(await operation, true);
      const failed = db.listDeliveries({ page: 1, pageSize: 1 }).deliveries[0];
      assert.equal(failed.manualOnly, false, "an old credential failure cannot undo the completed repair");
      assert.equal(failed.nextAttemptAt, new Date(due.getTime() + 5000).toISOString());
      assert.deepEqual(db.coolingDownChannelIds(new Date(due.getTime() + 5000)), [mirror.id], "the old endpoint hold still applies to channels using the failed identity");
      assert.equal(await scheduler.processOneDelivery(new Date(due.getTime() + 5000), async (settings) => {
        assert.equal(settings.deviceKey, "repaired-credential");
      }), true);
      assert.equal(db.getTask(original.taskId)?.sentCount, 1);
      assert.deepEqual(db.deliveryAttempts(original.id).map((attempt) => attempt.outcome), ["sent", "failed"]);
    } finally {
      reject(failure);
      await operation;
    }
  });
}

test("a Bark application-level request timeout retries automatically and preserves both attempts", async (context) => {
  context.mock.method(console, "error", () => {});
  const original = pendingDelivery();
  let requests = 0;
  const deliver: typeof sendNotification = (settings, title, body) => sendNotification(settings, title, body, async () => {
    requests += 1;
    return Response.json({ code: requests === 1 ? 408 : 200 });
  });
  assert.equal(await scheduler.processOneDelivery(due, deliver), true);
  const failed = db.listDeliveries({ page: 1, pageSize: 1 }).deliveries[0];
  assert.equal(failed.manualOnly, false, "a provider request timeout cannot require manual repair");
  assert.equal(failed.nextAttemptAt, new Date(due.getTime() + 5000).toISOString());
  assert.equal(await scheduler.processOneDelivery(new Date(due.getTime() + 5000), deliver), true);
  assert.equal(requests, 2);
  assert.equal(db.getTask(original.taskId)?.sentCount, 1);
  assert.deepEqual(db.deliveryAttempts(original.id).map((attempt) => attempt.outcome), ["sent", "failed"]);
});
