import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { parse } from "yaml";
import { CURRENT_SCHEMA_VERSION } from "../lib/db/core.ts";
import { endpointStateKey } from "../lib/db.ts";
import { backupData, backupDataEncrypted, MAX_SUPPORTED_SCHEMA_VERSION, restoreData, restoreDataEncrypted } from "../scripts/data-tools.mjs";
import "./encrypted-backup-cases.mjs";

const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const backupKey = "test-data-tools-encryption-key-2030";
const legacyEndpointStateKey = (channel) => {
  const identity = channel.channelType === "ntfy"
    ? `${channel.endpoint}\n${channel.deviceKey}\nntfy:${channel.topic}`
    : `${channel.endpoint}\n${channel.deviceKey}`;
  return `endpoint:${createHash("sha256").update(identity).digest("hex")}`;
};

test("Compose keeps the runtime data directory inside its persistent mount", () => {
  const compose = parse(readFileSync("docker-compose.yml", "utf8"));
  const service = compose.services.rubidium;
  assert.equal(service.environment.RUBIDIUM_DATA_DIR, "/app/data");
  assert.deepEqual(service.volumes, ["${RUBIDIUM_DATA_SOURCE:-rubidium-v2-data}:/app/data"]);
  assert.match(readFileSync(".env.example", "utf8"), /^RUBIDIUM_DATA_SOURCE=rubidium-v2-data$/m);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "barker-data-tools-"));
  const source = join(root, "source");
  mkdirSync(source);
  const database = new DatabaseSync(join(source, "rubidium.sqlite"));
  database.exec(`
    PRAGMA user_version = 6;
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE tasks (id TEXT PRIMARY KEY);
    CREATE TABLE deliveries (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id));
    CREATE TABLE sessions (id TEXT PRIMARY KEY);
    CREATE TABLE api_tokens (id TEXT PRIMARY KEY);
    CREATE TABLE runtime_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, endpoint TEXT NOT NULL, device_key TEXT NOT NULL, revision INTEGER NOT NULL, type TEXT NOT NULL, topic TEXT NOT NULL);
    INSERT INTO settings VALUES ('default', '{}');
    INSERT INTO tasks VALUES ('task');
    INSERT INTO deliveries VALUES ('delivery', 'task');
    INSERT INTO sessions VALUES ('session');
    INSERT INTO runtime_state VALUES ('scheduler_heartbeat', '1');
    INSERT INTO devices VALUES ('default', 'Default', 'https://api.day.app', '', 1, 'bark', '');
  `);
  database.close();
  writeFileSync(join(source, "session-secret.txt"), "test-data-tools-session-secret", { mode: 0o644 });
  return { root, source };
}

test("backup tooling tracks and round-trips the current application schema", async () => {
  assert.equal(MAX_SUPPORTED_SCHEMA_VERSION, CURRENT_SCHEMA_VERSION);
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  const sourceDatabase = new DatabaseSync(join(source, "rubidium.sqlite"));
  sourceDatabase.exec(`
    PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};
    ALTER TABLE tasks ADD COLUMN device_id TEXT NOT NULL DEFAULT 'default';
    ALTER TABLE deliveries ADD COLUMN device_id TEXT NOT NULL DEFAULT 'default';
    INSERT INTO devices VALUES ('ntfy-id', 'Ntfy', 'https://ntfy.sh', 'secret-token', 1, 'ntfy', 'rubidium');
  `);
  sourceDatabase.close();

  try {
    const result = await backupData(source, backup);
    assert.equal(result.schemaVersion, CURRENT_SCHEMA_VERSION);
    await restoreData(backup, restored);
    const restoredDatabase = new DatabaseSync(join(restored, "rubidium.sqlite"), { readOnly: true });
    try {
      assert.equal(restoredDatabase.prepare("PRAGMA user_version").get().user_version, CURRENT_SCHEMA_VERSION);
      const channel = restoredDatabase.prepare("SELECT type, topic FROM devices WHERE id = 'ntfy-id'").get();
      assert.equal(channel.type, "ntfy");
      assert.equal(channel.topic, "rubidium");
    } finally { restoredDatabase.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CLI backs up and restores a real current application database", () => {
  const root = mkdtempSync(join(tmpdir(), "rubidium-current-backup-"));
  const source = join(root, "source");
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  const setupCode = `
    import { CURRENT_SCHEMA_VERSION, initializeDatabase } from "./lib/db/core.ts";
    import { createTask, saveChannel } from "./lib/db.ts";
    initializeDatabase();
    const channel = saveChannel({ name: "Backup channel", type: "ntfy", endpoint: "https://ntfy.sh", topic: "backup", credential: "test-backup-token" });
    const task = createTask({ name: "Backup task", startsAt: "2035-01-01T09:00:00+08:00", timeZone: "Asia/Shanghai", preset: "daily", cron: "0 9 * * *", repeatCount: 2, deviceId: channel.id }, new Date("2034-01-01T00:00:00Z"));
    console.log(JSON.stringify({ version: CURRENT_SCHEMA_VERSION, taskId: task.id }));
  `;
  const environment = { ...process.env, RUBIDIUM_DATA_DIR: source };
  try {
    const setup = spawnSync(process.execPath, ["--import", "tsx", "--eval", setupCode], { cwd: process.cwd(), env: environment, encoding: "utf8" });
    assert.equal(setup.status, 0, setup.stderr);
    const initialized = JSON.parse(setup.stdout.trim());
    assert.equal(initialized.version, CURRENT_SCHEMA_VERSION);

    const backupResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "backup", backup, source], { cwd: process.cwd(), env: environment, encoding: "utf8" });
    assert.equal(backupResult.status, 0, backupResult.stderr);
    assert.equal(JSON.parse(backupResult.stdout).schemaVersion, CURRENT_SCHEMA_VERSION);
    const restoreResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "restore", restored, backup], { cwd: process.cwd(), env: environment, encoding: "utf8" });
    assert.equal(restoreResult.status, 0, restoreResult.stderr);
    assert.deepEqual(JSON.parse(restoreResult.stdout), { restored: true });

    const verifyCode = `
      import { DatabaseSync } from "node:sqlite";
      const database = new DatabaseSync(${JSON.stringify(join(restored, "rubidium.sqlite"))}, { readOnly: true });
      const version = database.prepare("PRAGMA user_version").get().user_version;
      const integrity = database.prepare("PRAGMA integrity_check").all();
      const foreignKeys = database.prepare("PRAGMA foreign_key_check").all();
      const reference = database.prepare("SELECT devices.type, devices.topic FROM tasks JOIN devices ON devices.id = tasks.device_id WHERE tasks.id = ?").get(${JSON.stringify(initialized.taskId)});
      if (version !== ${CURRENT_SCHEMA_VERSION} || integrity.length !== 1 || integrity[0].integrity_check !== "ok" || foreignKeys.length || reference?.type !== "ntfy" || reference?.topic !== "backup") process.exitCode = 1;
      database.close();
      console.log(JSON.stringify({ version, integrity: integrity[0]?.integrity_check, foreignKeyErrors: foreignKeys.length, channelType: reference?.type, topic: reference?.topic }));
    `;
    const verification = spawnSync(process.execPath, ["--input-type=module", "--eval", verifyCode], { cwd: process.cwd(), encoding: "utf8" });
    assert.equal(verification.status, 0, verification.stderr);
    assert.deepEqual(JSON.parse(verification.stdout.trim()), {
      version: CURRENT_SCHEMA_VERSION, integrity: "ok", foreignKeyErrors: 0, channelType: "ntfy", topic: "backup",
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore rejects a newer schema without changing the backup or leaving a target", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const target = join(root, "restored");
  try {
    await backupData(source, backup);
    const database = new DatabaseSync(join(backup, "rubidium.sqlite"));
    database.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION + 1}`);
    database.close();
    const manifestPath = join(backup, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.schemaVersion = CURRENT_SCHEMA_VERSION + 1;
    manifest.files["rubidium.sqlite"] = digest(join(backup, "rubidium.sqlite"));
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const backupDigest = digest(join(backup, "rubidium.sqlite"));

    await assert.rejects(restoreData(backup, target), /Invalid backup manifest|Unsupported schema version/);
    assert.equal(existsSync(target), false);
    assert.equal(digest(join(backup, "rubidium.sqlite")), backupDigest);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("backup and restore are checksummed, private, and never overwrite data", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  try {
    const result = await backupData(source, backup);
    assert.equal(result.schemaVersion, 6);
    assert.deepEqual(result.files, ["rubidium.sqlite", "session-secret.txt"]);
    assert.equal(statSync(backup).mode & 0o777, 0o700);
    for (const file of ["rubidium.sqlite", "session-secret.txt", "manifest.json"]) assert.equal(statSync(join(backup, file)).mode & 0o777, 0o600);
    await assert.rejects(backupData(source, backup), /already exists/);
    await restoreData(backup, restored);
    assert.equal(statSync(restored).mode & 0o777, 0o700);
    for (const file of ["rubidium.sqlite", "session-secret.txt", "manifest.json"]) assert.equal(statSync(join(restored, file)).mode & 0o777, 0o600);
    const manifest = JSON.parse(readFileSync(join(restored, "manifest.json"), "utf8"));
    assert.equal(manifest.schemaVersion, 6);
    for (const [name, checksum] of Object.entries(manifest.files)) assert.equal(checksum, digest(join(restored, name)));
    const database = new DatabaseSync(join(restored, "rubidium.sqlite"), { readOnly: true });
    assert.equal(database.prepare("SELECT COUNT(*) count FROM tasks").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM deliveries").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM sessions").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM runtime_state").get().count, 0);
    database.close();
    await assert.rejects(restoreData(backup, restored), /new data directory/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore preserves only unexpired endpoint cooldowns matching restored channels", async (context) => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const restored = join(root, "restored");
  const now = Date.now();
  context.mock.method(Date, "now", () => now);
  const future = String(now + 60 * 60 * 1000);
  const bark = { channelType: "bark", endpoint: "https://bark.example", deviceKey: "restore-credential", topic: "" };
  const ntfy = { ...bark, channelType: "ntfy", endpoint: "https://ntfy.example", topic: "restored" };
  const matchingKeys = [endpointStateKey(bark), endpointStateKey(ntfy), legacyEndpointStateKey(bark), legacyEndpointStateKey(ntfy)];
  const staleIdentities = [
    { ...bark, endpoint: "https://old.example" },
    { ...bark, deviceKey: "old-credential" },
    { ...ntfy, topic: "old-topic" },
    { ...ntfy, channelType: "bark" },
  ];
  try {
    const database = new DatabaseSync(join(source, "rubidium.sqlite"));
    try {
      const insertChannel = database.prepare("INSERT INTO devices VALUES (?, ?, ?, ?, 1, ?, ?)");
      const insertState = database.prepare("INSERT OR REPLACE INTO runtime_state (key, value) VALUES (?, ?)");
      const channels = [
        { id: "bark", channel: bark, until: future },
        { id: "ntfy", channel: ntfy, until: future },
        ...[String(now - 1), String(now), `${future}invalid`, "Infinity", String(Number.MAX_SAFE_INTEGER + 1)].map((until, index) => ({
          id: `invalid-${index}`, channel: { ...bark, deviceKey: `invalid-${index}` }, until,
        })),
      ];
      for (const { id, channel, until } of channels) {
        insertChannel.run(id, id, channel.endpoint, channel.deviceKey, channel.channelType, channel.topic);
        insertState.run(endpointStateKey(channel), until);
        insertState.run(legacyEndpointStateKey(channel), until);
      }
      for (const channel of staleIdentities) insertState.run(endpointStateKey(channel), future);
      for (const key of ["scheduler_heartbeat", "scheduler_error", "scheduler_enqueue_error", "health_probe", "other_state"]) {
        insertState.run(key, future);
      }
      database.exec("INSERT INTO api_tokens VALUES ('token')");
    } finally { database.close(); }

    await backupData(source, backup);
    const backupDigest = digest(join(backup, "rubidium.sqlite"));
    await restoreData(backup, restored);

    const restoredDatabase = new DatabaseSync(join(restored, "rubidium.sqlite"), { readOnly: true });
    try {
      assert.deepEqual(
        restoredDatabase.prepare("SELECT key, value FROM runtime_state ORDER BY key").all().map(({ key, value }) => ({ key, value })),
        matchingKeys.sort().map((key) => ({ key, value: future })),
      );
      assert.equal(restoredDatabase.prepare("SELECT COUNT(*) count FROM sessions").get().count, 0);
      assert.equal(restoredDatabase.prepare("SELECT COUNT(*) count FROM api_tokens").get().count, 0);
    } finally { restoredDatabase.close(); }
    assert.equal(digest(join(backup, "rubidium.sqlite")), backupDigest);
    const manifest = JSON.parse(readFileSync(join(restored, "manifest.json"), "utf8"));
    assert.equal(manifest.files["rubidium.sqlite"], digest(join(restored, "rubidium.sqlite")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const encrypted of [false, true]) {
  test(`${encrypted ? "encrypted" : "plain"} operations restore keeps Retry-After blocking queued sends until expiry`, async () => {
    const root = mkdtempSync(join(tmpdir(), "rubidium-restore-cooldown-"));
    const source = join(root, "source");
    const backup = join(root, "backup");
    const restored = join(root, "restored");
    const setupCode = `
      import assert from "node:assert/strict";
      import * as db from "./lib/db.ts";
      import { sendNotification } from "./lib/notification.ts";
      import { processOneDelivery } from "./lib/scheduler.ts";
      const due = new Date(Math.ceil(Date.now() / 60_000) * 60_000);
      const channel = db.saveChannel({ name: "Cooldown", type: "ntfy", endpoint: "https://ntfy.example", topic: "restore", credential: "restore-token" });
      for (const name of ["First message", "Second message"]) {
        const task = db.createTask({ name, startsAt: due.toISOString(), preset: "once", cron: "0 9 * * *", repeatCount: 1, deviceId: channel.id }, new Date(due.getTime() - 60_000));
        assert.equal(db.queueTaskBatch(task.id, due), 1);
      }
      let requests = 0;
      const throttled = (settings, title, body) => sendNotification(settings, title, body, async () => {
        requests += 1;
        return new Response(null, { status: 429, headers: { "Retry-After": "3600" } });
      });
      assert.equal(await processOneDelivery(due, throttled), true);
      assert.equal(await processOneDelivery(due, throttled), false);
      assert.equal(requests, 1);
      const key = db.endpointStateKey(db.deliverySettings(channel.id));
      const until = Number(db.readRuntimeState(key));
      assert.ok(until > due.getTime());
      assert.equal(db.deliverySummary().pending, 2);
      console.log(JSON.stringify({ channelId: channel.id, key, until, due: due.toISOString() }));
    `;
    try {
      const setup = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", setupCode], {
        cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: source }, encoding: "utf8",
      });
      assert.equal(setup.status, 0, setup.stderr);
      const saved = JSON.parse(setup.stdout.trim());
      if (encrypted) {
        await backupDataEncrypted(source, backup, backupKey);
        await restoreDataEncrypted(backup, restored, backupKey);
      } else {
        await backupData(source, backup);
        await restoreData(backup, restored);
      }
      const verificationCode = `
        import assert from "node:assert/strict";
        import * as db from "./lib/db.ts";
        import { processOneDelivery } from "./lib/scheduler.ts";
        const saved = ${JSON.stringify(saved)};
        assert.equal(db.readRuntimeState(saved.key), String(saved.until));
        assert.deepEqual(db.coolingDownChannelIds(new Date(saved.due)), [saved.channelId]);
        let sends = 0;
        const deliver = async () => { sends += 1; };
        assert.equal(await processOneDelivery(new Date(saved.due), deliver), false);
        assert.equal(await processOneDelivery(new Date(saved.until - 1), deliver), false);
        assert.equal(sends, 0);
        assert.equal(db.deliverySummary().pending, 2);
        assert.equal(await processOneDelivery(new Date(saved.until), deliver), true);
        assert.equal(sends, 1);
        assert.equal(db.deliverySummary().pending, 1);
      `;
      const verified = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", verificationCode], {
        cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: restored }, encoding: "utf8",
      });
      assert.equal(verified.status, 0, verified.stderr);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test("encrypted operations backups protect secrets and reject bad keys or damaged files", async () => {
  const { root, source } = fixture();
  const backup = join(root, "encrypted-backup");
  const restored = join(root, "restored");
  const damaged = join(root, "damaged-backup");
  const damagedTarget = join(root, "damaged-target");
  const wrongKeyTarget = join(root, "wrong-key-target");
  const existingTarget = join(root, "existing-target");
  try {
    const result = await backupDataEncrypted(source, backup, backupKey);
    assert.deepEqual(result.files, ["manifest.json.enc", "rubidium.sqlite.enc", "session-secret.txt.enc"]);
    assert.equal(statSync(backup).mode & 0o777, 0o700);
    for (const file of result.files) {
      assert.equal(statSync(join(backup, file)).mode & 0o777, 0o600);
      const encrypted = readFileSync(join(backup, file)).toString("utf8");
      assert.doesNotMatch(encrypted, /test-data-tools-password|test-data-tools-session-secret/);
    }

    await restoreDataEncrypted(backup, restored, backupKey);
    assert.equal(readFileSync(join(restored, "session-secret.txt"), "utf8"), "test-data-tools-session-secret");
    const database = new DatabaseSync(join(restored, "rubidium.sqlite"), { readOnly: true });
    assert.equal(database.prepare("SELECT COUNT(*) count FROM tasks").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) count FROM sessions").get().count, 0);
    database.close();

    await assert.rejects(restoreDataEncrypted(backup, wrongKeyTarget, "wrong-backup-encryption-key"), /incorrect or encrypted file is damaged/);
    assert.equal(existsSync(wrongKeyTarget), false);

    cpSync(backup, damaged, { recursive: true });
    const damagedDatabase = readFileSync(join(damaged, "rubidium.sqlite.enc"));
    damagedDatabase[damagedDatabase.length - 1] ^= 1;
    writeFileSync(join(damaged, "rubidium.sqlite.enc"), damagedDatabase);
    await assert.rejects(restoreDataEncrypted(damaged, damagedTarget, backupKey), /incorrect or encrypted file is damaged/);
    assert.equal(existsSync(damagedTarget), false);

    mkdirSync(existingTarget);
    writeFileSync(join(existingTarget, "keep.txt"), "existing data");
    await assert.rejects(restoreDataEncrypted(backup, existingTarget, backupKey), /never overwritten/);
    assert.equal(readFileSync(join(existingTarget, "keep.txt"), "utf8"), "existing data");
    await assert.rejects(backupDataEncrypted(source, join(root, "short-key-backup"), "short"), /16 to 1024 UTF-8 bytes/);
    assert.equal(existsSync(join(root, "short-key-backup")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("encrypted backup CLI reads passphrases from the environment or a private key file", () => {
  const { root, source } = fixture();
  const backup = join(root, "encrypted-cli-backup");
  const restored = join(root, "encrypted-cli-restored");
  const environment = { ...process.env, RUBIDIUM_BACKUP_KEY: backupKey };
  try {
    const backedUp = spawnSync(process.execPath, ["scripts/data-tools.mjs", "backup-encrypted", backup, source], { cwd: process.cwd(), env: environment, encoding: "utf8" });
    assert.equal(backedUp.status, 0, backedUp.stderr);
    assert.equal(JSON.parse(backedUp.stdout).schemaVersion, 6);
    assert.doesNotMatch(backedUp.stdout, new RegExp(backupKey));
    const restoredResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "restore-encrypted", restored, backup], { cwd: process.cwd(), env: environment, encoding: "utf8" });
    assert.equal(restoredResult.status, 0, restoredResult.stderr);
    assert.deepEqual(JSON.parse(restoredResult.stdout), { restored: true });

    const keyFile = join(root, "backup-key");
    const fileBackup = join(root, "encrypted-file-key-backup");
    const fileRestored = join(root, "encrypted-file-key-restored");
    writeFileSync(keyFile, backupKey, { mode: 0o600 });
    const fileEnvironment = { ...process.env, RUBIDIUM_BACKUP_KEY_FILE: keyFile };
    delete fileEnvironment.RUBIDIUM_BACKUP_KEY;
    const fileBackupResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "backup-encrypted", fileBackup, source], { cwd: process.cwd(), env: fileEnvironment, encoding: "utf8" });
    assert.equal(fileBackupResult.status, 0, fileBackupResult.stderr);
    assert.doesNotMatch(fileBackupResult.stdout, new RegExp(backupKey));
    const fileRestoreResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "restore-encrypted", fileRestored, fileBackup], { cwd: process.cwd(), env: fileEnvironment, encoding: "utf8" });
    assert.equal(fileRestoreResult.status, 0, fileRestoreResult.stderr);

    chmodSync(keyFile, 0o644);
    const insecureBackup = join(root, "insecure-key-backup");
    const insecureResult = spawnSync(process.execPath, ["scripts/data-tools.mjs", "backup-encrypted", insecureBackup, source], { cwd: process.cwd(), env: fileEnvironment, encoding: "utf8" });
    assert.notEqual(insecureResult.status, 0);
    assert.match(insecureResult.stderr, /must not be accessible/);
    assert.equal(existsSync(insecureBackup), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore rejects tampered backup content", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  try {
    await backupData(source, backup);
    writeFileSync(join(backup, "session-secret.txt"), "tampered");
    await assert.rejects(restoreData(backup, join(root, "restored")), /checksum/);
    rmSync(join(root, "restored"), { recursive: true, force: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore rejects credential files omitted from the backup manifest", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const target = join(root, "restored");
  try {
    await backupData(source, backup);
    const manifestPath = join(backup, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    delete manifest.files["session-secret.txt"];
    writeFileSync(manifestPath, JSON.stringify(manifest), { mode: 0o600 });
    await assert.rejects(restoreData(backup, target), /manifest|unexpected files/);
    assert.equal(existsSync(target), false);
    assert.equal(readFileSync(join(backup, "session-secret.txt"), "utf8"), "test-data-tools-session-secret");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore rejects unexpected files in a valid backup", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const target = join(root, "restored");
  try {
    await backupData(source, backup);
    writeFileSync(join(backup, "unexpected.txt"), "extra");
    await assert.rejects(restoreData(backup, target), /unexpected files/);
    assert.equal(existsSync(target), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("backup and restore refuse targets nested inside their source", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  try {
    await assert.rejects(backupData(source, join(source, "backup")), /outside the source/);
    await assert.rejects(backupData(source, join(source, "..cache")), /outside the source/);
    await backupData(source, backup);
    await assert.rejects(restoreData(backup, join(backup, "restored")), /outside the backup/);
    await assert.rejects(restoreData(backup, join(backup, "..cache")), /outside the backup/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("backup CLI refuses an existing target", () => {
  const { root, source } = fixture();
  const target = join(root, "backup");
  mkdirSync(target);
  try {
    const result = spawnSync(process.execPath, ["scripts/data-tools.mjs", "backup", target, source], { cwd: process.cwd(), encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /already exists/);
    assert.equal(existsSync(join(target, "manifest.json")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a live WAL database produces a portable backup without sidecars", async () => {
  const { root, source } = fixture();
  const live = new DatabaseSync(join(source, "rubidium.sqlite"));
  try {
    live.exec("PRAGMA journal_mode=WAL; INSERT INTO tasks VALUES ('uncheckpointed');");
    assert.equal(existsSync(join(source, "rubidium.sqlite-wal")), true);
    await backupData(source, join(root, "snapshot"));
    for (const suffix of ["-wal", "-shm"]) assert.equal(existsSync(join(root, "snapshot", `rubidium.sqlite${suffix}`)), false);
    await restoreData(join(root, "snapshot"), join(root, "restore"));
    const restored = new DatabaseSync(join(root, "restore", "rubidium.sqlite"));
    assert.equal(restored.prepare("SELECT COUNT(*) count FROM tasks").get().count, 2);
    restored.close();
  } finally { live.close(); rmSync(root, { recursive: true, force: true }); }
});

test("v1 backup manifests and renamed schema5 databases are rejected without a target", async () => {
  const { root, source } = fixture();
  const backup = join(root, "backup");
  const target = join(root, "target");
  try {
    await backupData(source, backup);
    const manifestPath = join(backup, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, format: 1 }));
    await assert.rejects(restoreData(backup, target), /Invalid backup manifest/);
    assert.equal(existsSync(target), false);
    const database = new DatabaseSync(join(source, "rubidium.sqlite"));
    database.exec("PRAGMA user_version=5"); database.close();
    const original = digest(join(source, "rubidium.sqlite"));
    await assert.rejects(backupData(source, target), /v1 migration is not supported/);
    assert.equal(existsSync(target), false);
    assert.equal(digest(join(source, "rubidium.sqlite")), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("restore rejects a renamed v1 WAL database without adding sidecars to its backup", async () => {
  const { root, source } = fixture();
  const snapshot = join(root, "backup");
  const target = join(root, "target");
  try {
    await backupData(source, snapshot);
    const path = join(snapshot, "rubidium.sqlite");
    const database = new DatabaseSync(path);
    database.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=5");
    database.close();
    const manifestPath = join(snapshot, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.files["rubidium.sqlite"] = digest(path);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const files = readdirSync(snapshot).sort();
    const original = files.map((name) => readFileSync(join(snapshot, name)));
    // Expected: reject before opening the source with ordinary read-only WAL
    // access. Alpha creates WAL/SHM files while rejecting this schema5 backup.
    await assert.rejects(restoreData(snapshot, target), /Unsupported.*schema|v1 migration/);
    assert.equal(existsSync(target), false);
    assert.deepEqual(readdirSync(snapshot).sort(), files);
    files.forEach((name, index) => assert.deepEqual(readFileSync(join(snapshot, name)), original[index]));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a checkpointed v2 WAL backup remains unchanged and reusable after restore", async () => {
  const { root, source } = fixture();
  const snapshot = join(root, "snapshot");
  try {
    await backupData(source, snapshot);
    const path = join(snapshot, "rubidium.sqlite");
    const database = new DatabaseSync(path);
    database.exec("PRAGMA journal_mode=WAL");
    database.close();
    const manifestPath = join(snapshot, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.files["rubidium.sqlite"] = digest(path);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const files = readdirSync(snapshot).sort();
    await restoreData(snapshot, join(root, "first"));
    assert.deepEqual(readdirSync(snapshot).sort(), files);
    await restoreData(snapshot, join(root, "second"));
    assert.equal(digest(path), manifest.files["rubidium.sqlite"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
