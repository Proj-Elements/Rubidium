import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { backupData, backupDataEncrypted, restoreData, restoreDataEncrypted } from "../scripts/data-tools.mjs";

const backupKey = "encrypted-staging-regression-passphrase";
const secret = "synthetic-backup-channel-and-signing-secret";
const magic = Buffer.from("RUBIDIUM-OPS-BACKUP-2\n");
const script = resolve("scripts/data-tools.mjs");

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "rubidium-encrypted-memory-"));
  const source = join(root, "source");
  const scratch = join(root, "disk-tmp");
  mkdirSync(source);
  mkdirSync(scratch);
  const database = new DatabaseSync(join(source, "rubidium.sqlite"));
  database.exec(`
    PRAGMA user_version=6;
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY);
    CREATE TABLE deliveries (id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id));
    CREATE TABLE sessions (id TEXT PRIMARY KEY);
    CREATE TABLE api_tokens (id TEXT PRIMARY KEY);
    CREATE TABLE runtime_state (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE devices (id TEXT PRIMARY KEY, endpoint TEXT, device_key TEXT, type TEXT, topic TEXT);
    INSERT INTO tasks VALUES ('task');
    INSERT INTO deliveries VALUES ('delivery', 'task');
    INSERT INTO sessions VALUES ('old-session');
    INSERT INTO api_tokens VALUES ('old-token');
    INSERT INTO runtime_state VALUES ('scheduler_heartbeat', '1');
  `);
  database.prepare("INSERT INTO devices VALUES (?, ?, ?, ?, ?)").run("default", "https://bark.example", secret, "bark", "");
  database.close();
  writeFileSync(join(source, "session-secret.txt"), secret, { mode: 0o600 });
  return { root, source, scratch };
}

function run(mode, source, destination, environment = {}) {
  return spawnSync(process.execPath, [script, mode, destination, source], {
    env: { ...process.env, RUBIDIUM_BACKUP_KEY: backupKey, ...environment },
    encoding: "utf8", timeout: 20_000,
  });
}

function encryptV2(bytes) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(backupKey, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([magic, salt, iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
  } finally { key.fill(0); }
}

function decryptV2(bytes) {
  assert.ok(bytes.subarray(0, magic.length).equals(magic));
  const key = scryptSync(backupKey, bytes.subarray(magic.length, magic.length + 16), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(magic.length + 16, magic.length + 28));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(magic.length + 28, -16)), decipher.final()]);
  } finally { key.fill(0); }
}

test("encrypted live WAL backups and restores work without a usable TMPDIR", async () => {
  const { root, source, scratch } = fixture();
  const encrypted = join(root, "encrypted");
  const restored = join(root, "restored");
  const live = new DatabaseSync(join(source, "rubidium.sqlite"));
  try {
    live.exec("PRAGMA journal_mode=WAL; INSERT INTO tasks VALUES ('uncheckpointed');");
    assert.ok(existsSync(join(source, "rubidium.sqlite-wal")));
    const unavailableTemp = join(scratch, "not-a-directory");
    writeFileSync(unavailableTemp, "TMPDIR must not be used");
    const backedUp = run("backup-encrypted", source, encrypted, { TMPDIR: unavailableTemp });
    assert.equal(backedUp.status, 0, backedUp.stderr);
    const recovery = run("restore-encrypted", encrypted, restored, { TMPDIR: unavailableTemp });
    assert.equal(recovery.status, 0, recovery.stderr);
    assert.deepEqual(readdirSync(scratch), ["not-a-directory"]);
    const database = new DatabaseSync(join(restored, "rubidium.sqlite"));
    try {
      assert.equal(database.prepare("SELECT count(*) count FROM tasks").get().count, 2);
      assert.equal(database.prepare("SELECT count(*) count FROM sessions").get().count, 0);
      assert.equal(database.prepare("SELECT count(*) count FROM api_tokens").get().count, 0);
      assert.equal(database.prepare("SELECT count(*) count FROM runtime_state").get().count, 0);
      assert.equal(database.prepare("PRAGMA journal_mode").get().journal_mode, "delete");
    } finally { database.close(); }
    assert.equal(readFileSync(join(restored, "session-secret.txt"), "utf8"), secret);
    assert.equal(statSync(restored).mode & 0o777, 0o700);
  } finally { live.close(); rmSync(root, { recursive: true, force: true }); }
});

test("memory snapshots retain the existing format-2 encryption and plain restore contract", async () => {
  const { root, source } = fixture();
  const encrypted = join(root, "encrypted");
  const decoded = join(root, "decoded");
  const legacy = join(root, "legacy");
  try {
    await backupDataEncrypted(source, encrypted, backupKey);
    mkdirSync(decoded);
    for (const name of readdirSync(encrypted)) writeFileSync(join(decoded, name.slice(0, -4)), decryptV2(readFileSync(join(encrypted, name))));
    const manifest = JSON.parse(readFileSync(join(decoded, "manifest.json"), "utf8"));
    assert.equal(manifest.format, 2);
    for (const [name, checksum] of Object.entries(manifest.files)) {
      assert.equal(createHash("sha256").update(readFileSync(join(decoded, name))).digest("hex"), checksum);
    }
    await restoreData(decoded, join(root, "plain-restored"));
    await backupData(source, join(root, "plain-backup"));
    mkdirSync(legacy);
    for (const name of readdirSync(join(root, "plain-backup"))) {
      writeFileSync(join(legacy, `${name}.enc`), encryptV2(readFileSync(join(root, "plain-backup", name))));
    }
    await restoreDataEncrypted(legacy, join(root, "legacy-restored"), backupKey);
    assert.equal(readFileSync(join(root, "legacy-restored", "session-secret.txt"), "utf8"), secret);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("wrong keys, corrupt ciphertext and incorrect authenticated checksums create no restore output", async () => {
  const { root, source, scratch } = fixture();
  const encrypted = join(root, "encrypted");
  try {
    await backupDataEncrypted(source, encrypted, backupKey);
    const savedFiles = readdirSync(encrypted).map((name) => [name, readFileSync(join(encrypted, name))]);
    const existingBackup = run("backup-encrypted", source, encrypted, { TMPDIR: scratch });
    assert.notEqual(existingBackup.status, 0);
    assert.match(existingBackup.stderr, /already exists/);
    for (const [name, bytes] of savedFiles) assert.deepEqual(readFileSync(join(encrypted, name)), bytes);
    const target = join(root, "restored");
    const wrongKey = run("restore-encrypted", encrypted, target, { TMPDIR: scratch, RUBIDIUM_BACKUP_KEY: "incorrect-passphrase-for-recovery" });
    assert.notEqual(wrongKey.status, 0);
    assert.match(wrongKey.stderr, /incorrect or encrypted file is damaged/);
    assert.equal(existsSync(target), false);
    const databasePath = join(encrypted, "rubidium.sqlite.enc");
    const original = readFileSync(databasePath);
    const damaged = Buffer.from(original);
    damaged[damaged.length - 1] ^= 1;
    writeFileSync(databasePath, damaged);
    const corrupt = run("restore-encrypted", encrypted, target, { TMPDIR: scratch });
    assert.notEqual(corrupt.status, 0);
    assert.equal(existsSync(target), false);
    writeFileSync(databasePath, original);
    const manifestPath = join(encrypted, "manifest.json.enc");
    const manifest = JSON.parse(decryptV2(readFileSync(manifestPath)).toString("utf8"));
    manifest.files["rubidium.sqlite"] = "0".repeat(64);
    writeFileSync(manifestPath, encryptV2(Buffer.from(JSON.stringify(manifest))));
    const badChecksum = run("restore-encrypted", encrypted, target, { TMPDIR: scratch });
    assert.notEqual(badChecksum.status, 0);
    assert.match(badChecksum.stderr, /checksum mismatch/);
    assert.equal(existsSync(target), false);
    assert.deepEqual(readdirSync(scratch), []);
    mkdirSync(target);
    writeFileSync(join(target, "keep.txt"), "existing data");
    const exists = run("restore-encrypted", encrypted, target, { TMPDIR: scratch });
    assert.notEqual(exists.status, 0);
    assert.equal(readFileSync(join(target, "keep.txt"), "utf8"), "existing data");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("encrypted operation memory limits fail before output and never fall back to disk", async () => {
  const { root, source, scratch } = fixture();
  const database = new DatabaseSync(join(source, "rubidium.sqlite"));
  database.exec("CREATE TABLE padding (data BLOB); INSERT INTO padding VALUES (zeroblob(2097152));");
  database.close();
  try {
    const rejected = join(root, "too-large");
    const environment = { RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB: "1", TMPDIR: scratch };
    const oversizedBackup = run("backup-encrypted", source, rejected, environment);
    assert.notEqual(oversizedBackup.status, 0);
    assert.match(oversizedBackup.stderr, /exceeds the 1 MiB memory limit/);
    assert.equal(existsSync(rejected), false);
    const encrypted = join(root, "encrypted");
    await backupDataEncrypted(source, encrypted, backupKey);
    const oversizedRestore = run("restore-encrypted", encrypted, rejected, environment);
    assert.notEqual(oversizedRestore.status, 0);
    assert.match(oversizedRestore.stderr, /exceeds the 1 MiB memory limit/);
    assert.equal(existsSync(rejected), false);
    for (const value of ["0", "1025", "1.5", "invalid"]) {
      const invalid = run("backup-encrypted", source, rejected, { ...environment, RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB: value });
      assert.notEqual(invalid.status, 0);
      assert.match(invalid.stderr, /must be an integer from 1 to 1024/);
      assert.equal(existsSync(rejected), false);
    }
    assert.deepEqual(readdirSync(scratch), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("unavailable SQLite memory APIs and insufficient RAM fail without a disk fallback", () => {
  const { root, source, scratch } = fixture();
  const target = join(root, "encrypted");
  const probes = [
    { hook: 'import { DatabaseSync } from "node:sqlite"; DatabaseSync.prototype.serialize = undefined;', error: /use Node 24\.22\.2 or newer/ },
    { hook: 'process.availableMemory = () => 1;', error: /Insufficient available memory/ },
  ];
  try {
    for (const { hook, error } of probes) {
      const result = run("backup-encrypted", source, target, { TMPDIR: scratch, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(hook)}` });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, error);
      assert.equal(existsSync(target), false);
      assert.deepEqual(readdirSync(scratch), []);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function killHook(stage) {
  const hook = `
    import fs from "node:fs";
    import crypto from "node:crypto";
    import { DatabaseSync } from "node:sqlite";
    import { syncBuiltinESMExports } from "node:module";
    const checkpoint = () => { fs.writeSync(1, "KILL_CHECKPOINT:${stage}\\n"); process.kill(process.pid, "SIGKILL"); };
    const stage = ${JSON.stringify(stage)};
    if (stage === "snapshot") {
      const serialize = DatabaseSync.prototype.serialize;
      DatabaseSync.prototype.serialize = function (...args) { const result = Reflect.apply(serialize, this, args); checkpoint(); return result; };
    }
    if (stage === "encrypt") {
      const createWriteStream = fs.createWriteStream;
      fs.createWriteStream = function (...args) { const result = Reflect.apply(createWriteStream, fs, args); if (String(args[0]).endsWith("/rubidium.sqlite.enc")) checkpoint(); return result; };
    }
    if (stage === "decrypt") {
      const createDecipheriv = crypto.createDecipheriv;
      let decrypted = 0;
      crypto.createDecipheriv = function (...args) { const result = Reflect.apply(createDecipheriv, crypto, args); result.once("end", () => { if (++decrypted === 2) checkpoint(); }); return result; };
    }
    if (stage === "deserialize") {
      const deserialize = DatabaseSync.prototype.deserialize;
      DatabaseSync.prototype.deserialize = function (...args) { const result = Reflect.apply(deserialize, this, args); checkpoint(); return result; };
    }
    syncBuiltinESMExports();
  `;
  return `--import=data:text/javascript,${encodeURIComponent(hook)}`;
}

for (const stage of ["snapshot", "encrypt", "decrypt", "deserialize"]) {
  test(`SIGKILL during ${stage} leaves no plaintext staging on disk`, async () => {
    const { root, source, scratch } = fixture();
    const live = new DatabaseSync(join(source, "rubidium.sqlite"));
    live.exec("PRAGMA journal_mode=WAL; INSERT INTO tasks VALUES ('live-wal-row');");
    try {
      const restoring = ["decrypt", "deserialize"].includes(stage);
      const encrypted = join(root, "encrypted");
      if (restoring) await backupDataEncrypted(source, encrypted, backupKey);
      const target = restoring ? join(root, "restored") : encrypted;
      const result = run(restoring ? "restore-encrypted" : "backup-encrypted", restoring ? encrypted : source, target, {
        TMPDIR: scratch, NODE_OPTIONS: killHook(stage),
      });
      assert.equal(result.error, undefined);
      assert.equal(result.signal, "SIGKILL", result.stderr);
      assert.match(result.stdout, new RegExp(`KILL_CHECKPOINT:${stage}`));
      assert.deepEqual(readdirSync(scratch), [], "no staging or WAL-preflight plaintext may reach TMPDIR");
      if (restoring) assert.equal(existsSync(target), false);
      if (existsSync(encrypted)) {
        for (const name of readdirSync(encrypted)) {
          assert.ok(name.endsWith(".enc"));
          const bytes = readFileSync(join(encrypted, name));
          assert.equal(bytes.includes(Buffer.from(secret)), false);
          assert.equal(bytes.includes(Buffer.from("SQLite format 3")), false);
        }
      }
      assert.deepEqual(readdirSync(root).sort(), ["disk-tmp", ...(existsSync(encrypted) ? ["encrypted"] : []), "source"].sort());
    } finally { live.close(); rmSync(root, { recursive: true, force: true }); }
  });
}
