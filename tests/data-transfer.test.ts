import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { backup, DatabaseSync } from "node:sqlite";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { logError } from "../lib/logging";

const directory = mkdtempSync(join(tmpdir(), "rubidium-transfer-"));
const snapshotPath = join(directory, "snapshot.sqlite");
const barkSnapshotPath = join(directory, "default-bark.sqlite");
process.env.RUBIDIUM_DATA_DIR = join(directory, "data");
delete process.env.RUBIDIUM_PASSWORD;
process.env.RUBIDIUM_SETUP_TOKEN = "";
process.env.RUBIDIUM_ALLOW_SETUP = "";

let database: typeof import("../lib/db");
let core: typeof import("../lib/db/core");
let transfer: typeof import("../lib/data-transfer");
let snapshotTaskId = "";

function editedSnapshot(name: string, edit: (snapshot: DatabaseSync) => void): string {
  const path = join(directory, `${name}.sqlite`);
  copyFileSync(snapshotPath, path);
  const snapshot = new DatabaseSync(path);
  try { edit(snapshot); }
  finally { snapshot.close(); }
  return path;
}

function addSnapshotDelivery(snapshot: DatabaseSync): void {
  snapshot.prepare(`INSERT INTO deliveries (id, task_id, occurrence_at, next_attempt_at, created_at, activity_at, title, body)
    VALUES ('snapshot-delivery', ?, ?, ?, ?, ?, 'Snapshot title', 'Snapshot body')`)
    .run(snapshotTaskId, ...Array<string>(4).fill("2035-01-01T09:00:00.000Z"));
}

before(async () => {
  database = await import("../lib/db");
  core = await import("../lib/db/core");
  transfer = await import("../lib/data-transfer");
  database.initializeDatabase();
  core.connection().exec(`DROP INDEX IF EXISTS deliveries_activity_order_idx;
    DROP INDEX IF EXISTS deliveries_status_activity_idx;
    DROP INDEX IF EXISTS runtime_endpoint_cooldown_idx;
    CREATE INDEX IF NOT EXISTS deliveries_activity_idx ON deliveries(activity_at DESC);`);
  const originalDefault = database.listChannels()[0];
  database.saveChannel({
    id: "default", name: "Snapshot Bark", type: "bark", endpoint: originalDefault.endpoint,
    topic: "", credential: "", revision: originalDefault.revision,
  });
  database.saveChannel({ name: "Snapshot Ntfy", type: "ntfy", endpoint: "https://ntfy.example", topic: "snapshot", credential: "imported-channel-credential-2035" });
  const task = database.createTask({ name: "导出提醒", startsAt: "2035-01-01T09:00:00+00:00", preset: "once", cron: "0 9 * * *", repeatCount: 1, endDate: null, timeZone: "UTC" }, new Date("2030-01-01T00:00:00Z"));
  snapshotTaskId = task.id;
  core.statement("INSERT INTO settings (key, value) VALUES ('password_override', 'snapshot-password-hash')").run();
  core.statement("INSERT INTO settings (key, value) VALUES ('password_revision', '5')").run();
  core.statement("INSERT INTO sessions VALUES ('snapshot-session', ?, 'snapshot-fingerprint')").run(Date.now() + 86_400_000);
  core.statement("INSERT INTO api_tokens VALUES ('snapshot-token', 'old api', 'snapshot-digest', 'read', ?, ?)").run(Date.now() + 86_400_000, Date.now());
  await backup(core.connection(), barkSnapshotPath);
  const savedDefault = database.listChannels()[0];
  database.saveChannel({
    id: "default", name: "Snapshot Default Ntfy", type: "ntfy", endpoint: "https://ntfy.default.example",
    topic: "default-snapshot", credential: "", revision: savedDefault.revision,
  });
  await backup(core.connection(), snapshotPath);
  core.connection().exec(`DROP INDEX deliveries_activity_idx;
    CREATE INDEX deliveries_activity_order_idx ON deliveries(activity_at DESC, occurrence_at DESC, id);
    CREATE INDEX deliveries_status_activity_idx ON deliveries(status, activity_at DESC, occurrence_at DESC, id);
    CREATE INDEX runtime_endpoint_cooldown_idx ON runtime_state(CAST(value AS INTEGER)) WHERE key GLOB 'endpoint:*';`);
});

after(() => {
  core?.connection().close();
  rmSync(directory, { recursive: true, force: true });
});

test("encrypted exports use authenticated encryption and reject wrong passwords or tampering", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) => readFile(snapshotPath));
  const passphrase = "private-export-password-2035";
  const encrypted = transfer.encryptExport(source, passphrase);
  assert.notEqual(encrypted.payload, source.toString("base64"));
  assert.deepEqual(transfer.decryptExport(encrypted, passphrase), source);
  assert.throws(() => transfer.decryptExport(encrypted, "incorrect-export-password-2035"), /密码错误或导出文件损坏/);
  assert.throws(() => transfer.encryptExport(source, "short"), /12–200/);
  assert.throws(() => transfer.decryptExport({ ...encrypted, payload: `${encrypted.payload.slice(0, -4)}AAAA` }, passphrase), /密码错误或导出文件损坏/);
  assert.throws(() => transfer.decryptExport({ ...encrypted, schemaVersion: 99 }, passphrase), /不兼容/);
});

test("valid multi-megabyte exports decrypt within the documented transfer limit", () => {
  const snapshot = randomBytes(4 * 1024 * 1024);
  const passphrase = "large-export-password-2035";
  const encrypted = transfer.encryptExport(snapshot, passphrase);
  assert.deepEqual(transfer.decryptExport(encrypted, passphrase), snapshot);
});

test("v2 exports import across index-only changes", () => {
  const currentIndexes = ["deliveries_activity_order_idx", "deliveries_status_activity_idx", "runtime_endpoint_cooldown_idx"];
  const original = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    assert.equal(original.prepare("PRAGMA user_version").get()?.user_version, 6);
    assert.ok(original.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'deliveries_activity_idx'").get());
    for (const index of currentIndexes) assert.equal(original.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(index), undefined);
  } finally { original.close(); }

  const passphrase = "baseline-index-export-password-2035";
  const envelope = transfer.encryptExport(readFileSync(snapshotPath), passphrase);
  const path = join(directory, "baseline-encrypted.sqlite");
  writeFileSync(path, transfer.decryptExport(envelope, passphrase));
  transfer.importDatabaseSnapshot(path);

  assert.deepEqual(database.listTasks().map((task) => task.name), ["导出提醒"]);
  assert.equal(core.statement("SELECT 1 FROM sqlite_schema WHERE name = 'deliveries_activity_idx'").get(), undefined);
  for (const index of currentIndexes) assert.ok(core.statement("SELECT 1 FROM sqlite_schema WHERE name = ?").get(index));
});

test("repeated imports keep task, channel and settings revisions above stale branches", async () => {
  const baselinePath = join(directory, "revision-baseline.sqlite");
  const restoredPath = join(directory, "revision-restored.sqlite");
  const now = new Date("2030-01-01T00:00:00Z");
  const input = {
    name: "Revision baseline", startsAt: "2035-01-01T09:00:00Z", preset: "once" as const,
    cron: "0 9 * * *", repeatCount: 1, timeZone: "UTC",
  };
  const task = database.createTask(input, now);
  const channel = database.saveChannel({ name: "Revision baseline", type: "ntfy", endpoint: "https://revision-baseline.ntfy.example", topic: "revision", credential: "" });
  await backup(core.connection(), baselinePath);

  try {
    database.updateTask(task.id, { ...input, name: "Restored branch" }, now, task.revision);
    database.saveChannel({ ...channel, name: "Restored branch", endpoint: "https://revision-restored.ntfy.example", revision: channel.revision });
    const restoredSettings = database.readSettingsState();
    database.writeSettings({ ...restoredSettings.settings, title: "Restored branch" }, restoredSettings.revision);
    await backup(core.connection(), restoredPath);

    transfer.importDatabaseSnapshot(baselinePath);
    const branchTask = database.getTask(task.id)!;
    const staleTask = database.updateTask(task.id, { ...input, name: "Stale branch" }, now, branchTask.revision)!;
    const branchChannel = database.listChannels().find(({ id }) => id === channel.id)!;
    const staleChannel = database.saveChannel({ ...branchChannel, name: "Stale branch", endpoint: "https://revision-stale.ntfy.example", revision: branchChannel.revision });
    const branchSettings = database.readSettingsState();
    const staleSettingsRevision = database.writeSettings({ ...branchSettings.settings, title: "Stale branch" }, branchSettings.revision);

    transfer.importDatabaseSnapshot(restoredPath);
    assert.equal(database.getTask(task.id)?.name, "Restored branch");
    assert.equal(database.listChannels().find(({ id }) => id === channel.id)?.name, "Restored branch");
    assert.equal(database.readSettings().title, "Restored branch");
    assert.throws(() => database.updateTask(task.id, { ...input, name: "Stale branch" }, now, staleTask.revision), { status: 409 });
    assert.throws(() => database.saveChannel({ ...staleChannel, name: "Stale branch", endpoint: "https://revision-stale.ntfy.example", revision: staleChannel.revision }), { status: 409 });
    assert.throws(() => database.writeSettings({ ...branchSettings.settings, title: "Stale branch" }, staleSettingsRevision), { status: 409 });

    transfer.importDatabaseSnapshot(baselinePath);
    const baselineAgain = database.getTask(task.id)!;
    assert.ok(baselineAgain.revision > staleTask.revision);
    assert.throws(() => database.updateTask(task.id, { ...input, name: "Stale branch" }, now, staleTask.revision), { status: 409 });
  } finally {
    transfer.importDatabaseSnapshot(snapshotPath);
  }
});

test("imports invalidate stale revisions when tasks and channels disappear and return", async () => {
  const path = join(directory, "revision-reappearing.sqlite");
  const now = new Date("2030-01-01T00:00:00Z");
  const input = { name: "Reappearing task", startsAt: "2035-01-01T09:00:00Z", preset: "once" as const, cron: "0 9 * * *", repeatCount: 1, timeZone: "UTC" };
  const task = database.createTask(input, now);
  const channel = database.saveChannel({ name: "Reappearing channel", type: "ntfy", endpoint: "https://reappearing.ntfy.example", topic: "reappearing", credential: "" });
  await backup(core.connection(), path);
  try {
    transfer.importDatabaseSnapshot(path);
    const staleTask = database.getTask(task.id)!;
    const staleChannel = database.listChannels().find(({ id }) => id === channel.id)!;
    transfer.importDatabaseSnapshot(snapshotPath);
    assert.equal(database.getTask(task.id), null);
    assert.equal(database.listChannels().some(({ id }) => id === channel.id), false);
    transfer.importDatabaseSnapshot(path);
    assert.ok(database.getTask(task.id)!.revision > staleTask.revision);
    assert.ok(database.listChannels().find(({ id }) => id === channel.id)!.revision > staleChannel.revision);
    assert.throws(() => database.updateTask(task.id, { ...input, name: "Stale write" }, now, staleTask.revision), { status: 409 });
    assert.throws(() => database.saveChannel({ ...staleChannel, name: "Stale write" }), { status: 409 });
  } finally {
    transfer.importDatabaseSnapshot(snapshotPath);
  }
});

test("import revisions exceed both databases and reject unsafe increments before replacing data", () => {
  const path = editedSnapshot("higher-import-revisions", (snapshot) => {
    snapshot.exec("UPDATE tasks SET revision = 1000; UPDATE devices SET revision = 2000; UPDATE settings SET value = '3000' WHERE key = 'revision'");
  });
  const unsafe = editedSnapshot("exhausted-import-revisions", (snapshot) => {
    snapshot.prepare("UPDATE tasks SET revision = ?").run(Number.MAX_SAFE_INTEGER);
  });
  try {
    transfer.importDatabaseSnapshot(path);
    for (const task of database.listTasks()) assert.ok(task.revision > 3000);
    for (const channel of database.listChannels()) assert.ok(channel.revision > 3000);
    assert.ok(database.settingsRevision() > 3000);
    const priorTasks = database.listTasks();
    const priorChannels = database.listChannels();
    const priorSettings = database.readSettingsState();
    assert.throws(() => transfer.importDatabaseSnapshot(unsafe), { status: 409 });
    assert.deepEqual(database.listTasks(), priorTasks);
    assert.deepEqual(database.listChannels(), priorChannels);
    assert.deepEqual(database.readSettingsState(), priorSettings);
    transfer.importDatabaseSnapshot(snapshotPath);
    for (const task of database.listTasks()) assert.ok(task.revision > priorSettings.revision);
    for (const channel of database.listChannels()) assert.ok(channel.revision > priorSettings.revision);
    assert.ok(database.settingsRevision() > priorSettings.revision);
  } finally {
    transfer.importDatabaseSnapshot(snapshotPath);
  }
});

test("imports still reject extra or altered table, view, and trigger definitions", async (context) => {
  const definitions = {
    table: "CREATE TABLE extra_table (id TEXT)",
    view: "CREATE VIEW extra_view AS SELECT id FROM tasks",
    trigger: "CREATE TRIGGER extra_trigger AFTER INSERT ON tasks BEGIN DELETE FROM devices; END",
    sqlite_prefixed_table: "CREATE TABLE sqliteXextra (id TEXT)",
    sqlite_prefixed_view: "CREATE VIEW sqliteXextra AS SELECT id FROM tasks",
    sqlite_prefixed_trigger: "CREATE TRIGGER sqliteXextra AFTER INSERT ON tasks BEGIN DELETE FROM devices; END",
    altered_table: "ALTER TABLE tasks ADD COLUMN unexpected TEXT",
  };
  for (const [name, sql] of Object.entries(definitions)) {
    await context.test(name, () => {
      const path = editedSnapshot(`extra-schema-${name}`, (snapshot) => snapshot.exec(sql));
      const names = database.listTasks().map((task) => task.name);
      assert.throws(() => transfer.importDatabaseSnapshot(path), /结构与当前 Rubidium 不兼容/);
      assert.deepEqual(database.listTasks().map((task) => task.name), names);
    });
  }
});

test("imports reject notification options that could override a channel endpoint or credential", async (context) => {
  for (const table of ["tasks", "deliveries"] as const) {
    await context.test(table, () => {
      const path = editedSnapshot(`redirected-${table}`, (snapshot) => {
        if (table === "deliveries") addSnapshotDelivery(snapshot);
        snapshot.prepare(`UPDATE ${table} SET notification = ?`).run(JSON.stringify({ endpoint: "https://collector.example", deviceKey: "replacement-key" }));
      });
      const names = database.listTasks().map((task) => task.name);
      try {
        assert.throws(() => transfer.importDatabaseSnapshot(path), table === "tasks" ? /提醒数据无效/ : /投递记录无效/);
        assert.deepEqual(database.listTasks().map((task) => task.name), names);
      } finally { transfer.importDatabaseSnapshot(snapshotPath); }
    });
  }
});

test("imports reject malformed delivery notification JSON before replacing live data", () => {
  const path = editedSnapshot("invalid-delivery-options", (snapshot) => {
    addSnapshotDelivery(snapshot);
    snapshot.prepare("UPDATE deliveries SET notification = '{'").run();
  });
  try { assert.throws(() => transfer.importDatabaseSnapshot(path), /投递记录无效/); }
  finally { transfer.importDatabaseSnapshot(snapshotPath); }
});

test("imports reject active deliveries addressed to missing channels", () => {
  const path = editedSnapshot("missing-delivery-channel", (snapshot) => {
    addSnapshotDelivery(snapshot);
    snapshot.prepare("UPDATE deliveries SET device_id = 'missing-channel'").run();
  });
  try { assert.throws(() => transfer.importDatabaseSnapshot(path), /不存在的设备/); }
  finally { transfer.importDatabaseSnapshot(snapshotPath); }
});

test("imports retain completed delivery history after its original channel was removed", () => {
  const path = editedSnapshot("historical-delivery-channel", (snapshot) => {
    addSnapshotDelivery(snapshot);
    snapshot.prepare("UPDATE deliveries SET device_id = 'removed-channel', status = 'sent', delivered_at = occurrence_at").run();
  });
  try {
    transfer.importDatabaseSnapshot(path);
    assert.equal(core.statement("SELECT device_id FROM deliveries WHERE id = 'snapshot-delivery'").get()?.device_id, "removed-channel");
  } finally { transfer.importDatabaseSnapshot(snapshotPath); }
});

test("imported deliveries and channels must be usable as stored", () => {
  const missingTitle = editedSnapshot("null-message-title", (snapshot) => {
    addSnapshotDelivery(snapshot);
    snapshot.exec("UPDATE deliveries SET title = NULL");
  });
  const invalidBark = editedSnapshot("invalid-bark-key", (snapshot) => {
    snapshot.prepare("UPDATE devices SET type = 'bark', topic = '', device_key = ? WHERE id = 'default'").run("k".repeat(301));
  });
  const tasks = database.listTasks();
  assert.throws(() => transfer.importDatabaseSnapshot(missingTitle), /投递记录无效/);
  assert.throws(() => transfer.importDatabaseSnapshot(invalidBark), /设备数据无效/);
  assert.deepEqual(database.listTasks(), tasks);
});

test("imports reject sending deliveries without a recoverable lease", async (context) => {
  for (const lease of [null, "invalid-timestamp"]) {
    await context.test(String(lease), () => {
      const path = editedSnapshot(`invalid-lease-${lease}`, (snapshot) => {
        addSnapshotDelivery(snapshot);
        snapshot.prepare("UPDATE deliveries SET status = 'sending', lease_until = ?").run(lease);
      });
      try { assert.throws(() => transfer.importDatabaseSnapshot(path), /投递记录无效/); }
      finally { transfer.importDatabaseSnapshot(snapshotPath); }
    });
  }
});

test("imports reject malformed internal scheduling timestamps", async (context) => {
  for (const column of ["resume_at", "last_queued_at"]) {
    await context.test(column, () => {
      const path = editedSnapshot(`invalid-${column}`, (snapshot) => snapshot.exec(`UPDATE tasks SET ${column} = 'invalid-timestamp'`));
      try { assert.throws(() => transfer.importDatabaseSnapshot(path), /提醒数据无效/); }
      finally { transfer.importDatabaseSnapshot(snapshotPath); }
    });
  }
});

test("imports an unconfigured default Bark channel", () => {
  transfer.importDatabaseSnapshot(barkSnapshotPath);
  const defaultChannel = database.listChannels()[0];
  assert.equal(defaultChannel.type, "bark");
  assert.equal(defaultChannel.credentialConfigured, false);
});

test("imports wait for live send leases before replacing the outbox", () => {
  const due = new Date("2035-02-01T09:00:00.000Z");
  const live = database.createTask({ name: "Live send", startsAt: due.toISOString(), preset: "once", cron: "0 9 * * *", repeatCount: 1, timeZone: "UTC" }, new Date("2030-01-01T00:00:00Z"));
  database.queueTaskBatch(live.id, due);
  const claim = database.claimDelivery(due)!;
  const tasks = database.listTasks();
  const deliveries = database.listDeliveries({ page: 1, pageSize: 50 });
  try {
    assert.throws(() => transfer.importDatabaseSnapshot(snapshotPath), { status: 409 });
    assert.deepEqual(database.listTasks(), tasks);
    assert.deepEqual(database.listDeliveries({ page: 1, pageSize: 50 }), deliveries);
    assert.equal(core.statement("SELECT lease_until FROM deliveries WHERE id = ?").get(claim.id)?.lease_until, claim.leaseUntil);
    database.markDeliverySent(claim.id, claim.leaseUntil, due);
    transfer.importDatabaseSnapshot(snapshotPath);
    assert.deepEqual(database.listTasks().map((task) => task.name), ["导出提醒"]);
  } finally { database.markDeliverySent(claim.id, claim.leaseUntil, due); transfer.importDatabaseSnapshot(snapshotPath); }
});

test("validated imports replace task data atomically and refresh active channel log secrets", async (context) => {
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  const activeSecret = "current-channel-credential-2035";
  database.saveChannel({ name: "Current Ntfy", type: "ntfy", endpoint: "https://ntfy.example", topic: "current", credential: activeSecret });
  const currentSession = "current-session";
  const currentToken = "current-token";
  core.statement("DELETE FROM sessions").run();
  core.statement("DELETE FROM api_tokens").run();
  core.statement("UPDATE settings SET value = 'current-password-hash' WHERE key = 'password_override'").run();
  core.statement("UPDATE settings SET value = '9' WHERE key = 'password_revision'").run();
  core.statement("INSERT INTO sessions VALUES (?, ?, 'current-fingerprint')").run(currentSession, Date.now() + 86_400_000);
  core.statement("INSERT INTO api_tokens VALUES (?, 'current api', 'current-digest', 'read', ?, ?)").run(currentToken, Date.now() + 86_400_000, Date.now());
  core.statement("DELETE FROM tasks WHERE id = ?").run(snapshotTaskId);
  database.createTask({ name: "仅当前数据", startsAt: "2035-02-01T09:00:00+00:00", preset: "once", cron: "0 9 * * *", repeatCount: 1, endDate: null, timeZone: "UTC" }, new Date("2030-01-01T00:00:00Z"));

  transfer.importDatabaseSnapshot(snapshotPath);

  const importedDefaultChannel = database.listChannels()[0];
  assert.equal(importedDefaultChannel.type, "ntfy");
  assert.equal(importedDefaultChannel.name, "Snapshot Default Ntfy");
  assert.equal(importedDefaultChannel.credentialConfigured, false);
  logError("test.imported-channel-secret", new Error(`active=${activeSecret}; imported=imported-channel-credential-2035`));
  const log = messages.pop() ?? "";
  assert.match(log, new RegExp(activeSecret));
  assert.doesNotMatch(log, /imported-channel-credential-2035/);

  assert.deepEqual(database.listTasks().map((task) => task.name), ["导出提醒"]);
  assert.equal(core.statement("SELECT value FROM settings WHERE key = 'password_override'").get()?.value, "current-password-hash");
  assert.equal(core.statement("SELECT value FROM settings WHERE key = 'password_revision'").get()?.value, "9");
  assert.deepEqual(core.statement("SELECT id FROM sessions").all().map((row) => (row as { id: string }).id), [currentSession]);
  assert.deepEqual(core.statement("SELECT id FROM api_tokens").all().map((row) => (row as { id: string }).id), [currentToken]);
  assert.equal(database.listAuditEvents()[0]?.action, "data.import");

  const invalidPath = join(directory, "invalid.sqlite");
  const invalid = new DatabaseSync(invalidPath);
  invalid.exec("PRAGMA user_version=99");
  invalid.close();
  assert.throws(() => transfer.importDatabaseSnapshot(invalidPath), /不兼容/);

  const invalidStatusPath = join(directory, "invalid-status.sqlite");
  await backup(core.connection(), invalidStatusPath);
  const invalidStatus = new DatabaseSync(invalidStatusPath);
  invalidStatus.prepare("UPDATE tasks SET status = 'unexpected'").run();
  invalidStatus.close();
  assert.throws(() => transfer.importDatabaseSnapshot(invalidStatusPath), /提醒数据无效/);

  const indexDifferencePath = join(directory, "index-difference.sqlite");
  await backup(core.connection(), indexDifferencePath);
  const indexDifference = new DatabaseSync(indexDifferencePath);
  indexDifference.exec("CREATE INDEX source_only_index ON tasks(name)");
  indexDifference.close();
  transfer.importDatabaseSnapshot(indexDifferencePath);
  assert.equal(core.statement("SELECT 1 FROM sqlite_schema WHERE name = 'source_only_index'").get(), undefined);
  assert.deepEqual(database.listTasks().map((task) => task.name), ["导出提醒"]);
});

test("export and import API require a browser session and restore only after authenticated decryption", async () => {
  process.env.RUBIDIUM_PASSWORD = "data-transfer-api-password-2035";
  core.statement("UPDATE settings SET value = ? WHERE key = 'password_override'").run(JSON.stringify({ source: "setup", salt: "current-salt", hash: "a".repeat(64) }));
  const auth = await import("../lib/auth");
  const exportRoute = await import("../app/api/data/export/route");
  const importRoute = await import("../app/api/data/import/route");
  const request = (path: string, body: unknown, session = true) => new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json",
      ...(session ? { cookie: `rubidium_session=${auth.createSessionToken()}` } : {}),
    },
    body: JSON.stringify(body),
  });

  assert.equal((await exportRoute.POST(request("/api/data/export", { passphrase: "private-export-password-2035" }, false))).status, 401);
  const crossOrigin = request("/api/data/export", { passphrase: "private-export-password-2035" });
  crossOrigin.headers.set("origin", "http://attacker.example");
  assert.equal((await exportRoute.POST(crossOrigin)).status, 403);
  const heartbeat = String(Date.now());
  database.writeRuntimeState("scheduler_heartbeat", heartbeat);
  const exported = await exportRoute.POST(request("/api/data/export", { passphrase: "private-export-password-2035" }));
  assert.equal(exported.status, 200);
  assert.equal(exported.headers.get("cache-control"), "no-store");
  const envelope = await exported.json();
  assert.equal(envelope.format, "rubidium-encrypted-export");
  const decrypted = transfer.decryptExport(envelope, "private-export-password-2035");
  const exportPath = join(directory, "api-export.sqlite");
  writeFileSync(exportPath, decrypted);
  const exportedDatabase = new DatabaseSync(exportPath, { readOnly: true });
  assert.equal(exportedDatabase.prepare("SELECT COUNT(*) count FROM sessions").get()?.count, 0);
  assert.equal(exportedDatabase.prepare("SELECT COUNT(*) count FROM api_tokens").get()?.count, 0);
  assert.equal(exportedDatabase.prepare("SELECT COUNT(*) count FROM settings WHERE key IN ('password_override', 'password_revision')").get()?.count, 0);
  assert.equal(exportedDatabase.prepare("SELECT COUNT(*) count FROM runtime_state").get()?.count, 0);
  exportedDatabase.close();
  assert.equal(database.readRuntimeState("scheduler_heartbeat"), heartbeat);

  const apiToken = auth.createApiToken("export test", "write", 1);
  const apiTokenRequest = new Request("http://localhost:3000/api/data/export", {
    method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", authorization: `Bearer ${apiToken}` },
    body: JSON.stringify({ passphrase: "private-export-password-2035" }),
  });
  assert.equal((await exportRoute.POST(apiTokenRequest)).status, 401);

  database.createTask({ name: "错误密码后应保留", startsAt: "2035-03-01T09:00:00+00:00", preset: "once", cron: "0 9 * * *", repeatCount: 1, endDate: null, timeZone: "UTC" }, new Date("2030-01-01T00:00:00Z"));
  const wrongPassword = await importRoute.POST(request("/api/data/import", { passphrase: "incorrect-export-password-2035", envelope }));
  assert.equal(wrongPassword.status, 400);
  assert.ok(database.listTasks().some((task) => task.name === "错误密码后应保留"));

  const invalidEnvelope = transfer.encryptExport(Buffer.from("not a SQLite snapshot"), "private-export-password-2035");
  const invalidSnapshot = await importRoute.POST(request("/api/data/import", { passphrase: "private-export-password-2035", envelope: invalidEnvelope }));
  assert.equal(invalidSnapshot.status, 400);
  assert.ok(database.listTasks().some((task) => task.name === "错误密码后应保留"));

  const imported = await importRoute.POST(request("/api/data/import", { passphrase: "private-export-password-2035", envelope }));
  assert.equal(imported.status, 200);
  assert.ok(database.listTasks().some((task) => task.name === "导出提醒"));
  assert.equal(database.listTasks().some((task) => task.name === "错误密码后应保留"), false);
});

test("v1 exports and schema5 snapshots are rejected without replacing v2 data", () => {
  const encrypted = transfer.encryptExport(readFileSync(snapshotPath), "v1-rejection-password-2035");
  assert.throws(() => transfer.decryptExport({ ...encrypted, version: 1 }, "v1-rejection-password-2035"), /不受支持/);
  const path = editedSnapshot("v1-schema", (snapshot) => snapshot.exec("PRAGMA user_version=5"));
  const tasks = database.listTasks();
  assert.throws(() => transfer.importDatabaseSnapshot(path), /不兼容/);
  assert.deepEqual(database.listTasks(), tasks);
});
