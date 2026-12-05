import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Delivery } from "../lib/types";

const directory = mkdtempSync(join(tmpdir(), "rubidium-delivery-errors-"));
process.env.RUBIDIUM_DATA_DIR = directory;
process.env.RUBIDIUM_PASSWORD = "delivery-errors-test-password";
process.env.RUBIDIUM_SESSION_SECRET = "delivery-errors-test-session-secret";
process.env.RUBIDIUM_SETUP_TOKEN = "";
process.env.RUBIDIUM_ALLOW_SETUP = "";

let database: typeof import("../lib/db");
let retry: typeof import("../app/api/deliveries/[id]/retry/route");
let cookie: string;

before(async () => {
  database = await import("../lib/db");
  const auth = await import("../lib/auth");
  retry = await import("../app/api/deliveries/[id]/retry/route");
  cookie = `rubidium_session=${auth.createSessionToken()}`;
});

after(() => {
  try {
    database?.__rawDatabaseForTests().close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function queueDelivery(name: string): Delivery {
  const created = new Date("2030-01-01T00:00:00.000Z");
  const reminder = database.createTask({
    name,
    startsAt: "2030-01-01T01:00:00.000Z",
    preset: "once",
    cron: "0 9 * * *",
    repeatCount: 1,
  }, created);
  assert.equal(database.queueTaskBatch(reminder.id, new Date(reminder.startsAt), 1), 1);
  const delivery = database.listDeliveries({ page: 1, pageSize: 1, q: name }).deliveries[0];
  assert.ok(delivery);
  return delivery;
}

function requestRetry(id: string): Promise<Response> {
  return retry.POST(new Request(`http://localhost:3000/api/deliveries/${id}/retry`, {
    method: "POST",
    headers: { host: "localhost:3000", "content-type": "application/json", cookie },
    body: "{}",
  }), { params: Promise.resolve({ id }) });
}

test("the retry handler returns a stable error key for every ineligible delivery state", async () => {
  const raw = database.__rawDatabaseForTests();
  const snapshot = raw.prepare("SELECT * FROM deliveries WHERE id = ?");
  for (const status of ["sending", "sent", "cancelled", "expired", "pending"] as const) {
    const delivery = queueDelivery(`Retry conflict ${status}`);
    raw.prepare("UPDATE deliveries SET status = ?, expires_at = ? WHERE id = ?")
      .run(status, status === "pending" ? "1970-01-01T00:00:00.000Z" : null, delivery.id);
    const before = snapshot.get(delivery.id);

    const response = await requestRetry(delivery.id);
    assert.equal(response.status, 409, status);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    const payload = await response.json();
    assert.equal(payload.errorKey, "delivery.retryUnavailable", status);
    assert.equal(typeof payload.error, "string");
    assert.deepEqual(snapshot.get(delivery.id), before, "rejected retries must not change the delivery");
  }
});

test("retry success and missing deliveries retain distinct response contracts", async () => {
  const delivery = queueDelivery("Retry eligible delivery");
  const queued = await requestRetry(delivery.id);
  assert.equal(queued.status, 200);
  assert.deepEqual(await queued.json(), { queued: true });

  const missing = await requestRetry("missing-delivery");
  assert.equal(missing.status, 404);
  const payload = await missing.json();
  assert.equal(typeof payload.error, "string");
  assert.equal(payload.errorKey, undefined);
});
