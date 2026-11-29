import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { assertV2DataDirectory } from "../lib/storage-format.mjs";

function inventory(directory: string) {
  return readdirSync(directory).sort().map((name) => ({
    name, bytes: readFileSync(join(directory, name)), mode: statSync(join(directory, name)).mode,
  }));
}

test("preflight rejects an incompatible schema in WAL over a schema6 main file without changing source files", () => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-wal-rejection-"));
  const database = new DatabaseSync(join(directory, "rubidium.sqlite"));
  try {
    // Expected: inspect the committed WAL too. Alpha accepts this directory
    // because the checkpointed main file alone still reports schema 6.
    database.exec("PRAGMA journal_mode=WAL; CREATE TABLE current(value TEXT); PRAGMA user_version=6; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA user_version=5;");
    const original = inventory(directory);
    const directoryMode = statSync(directory).mode;
    assert.throws(() => assertV2DataDirectory(directory), /Unsupported database schema 5/);
    assert.deepEqual(inventory(directory), original);
    assert.equal(statSync(directory).mode, directoryMode);
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("preflight rejects orphaned database sidecars before initializing replacement storage", () => {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-orphan-sidecar-"));
    try {
      // Expected: a missing main file does not authorize discarding sidecars.
      // Alpha returns successfully and subsequently creates a new database.
      writeFileSync(join(directory, `rubidium.sqlite${suffix}`), "preserve existing sidecar", { mode: 0o640 });
      const original = inventory(directory);
      assert.throws(() => assertV2DataDirectory(directory), /sidecar|fresh v2 data directory/);
      assert.deepEqual(inventory(directory), original);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});

test("preflight treats dangling legacy file links as v1 data markers", () => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-v1-link-"));
  try {
    symlinkSync(join(directory, "missing-v1-database"), join(directory, "barker.sqlite"));
    assert.throws(() => assertV2DataDirectory(directory), /v1 data detected/);
    assert.deepEqual(readdirSync(directory), ["barker.sqlite"]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("preflight preserves an isolated v1 rollback journal", () => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-v1-journal-"));
  try {
    writeFileSync(join(directory, "barker.sqlite-journal"), "legacy journal");
    const original = inventory(directory);
    assert.throws(() => assertV2DataDirectory(directory), /v1 data detected/);
    assert.deepEqual(inventory(directory), original);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("preflight rechecks a failed probe only when another connection changed the inspected files", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-checkpoint-"));
  const database = new DatabaseSync(join(directory, "rubidium.sqlite"));
  try {
    database.exec("PRAGMA journal_mode=WAL; PRAGMA user_version=6; PRAGMA wal_checkpoint(TRUNCATE)");
    const prepare = DatabaseSync.prototype.prepare;
    let probes = 0;
    const probe = context.mock.method(DatabaseSync.prototype, "prepare", function (this: DatabaseSync, sql: string) {
      if (sql === "PRAGMA user_version" && ++probes === 1) {
        database.exec("CREATE TABLE first_boot(value TEXT); PRAGMA wal_checkpoint(TRUNCATE)");
        throw new Error("database disk image is malformed");
      }
      return prepare.call(this, sql);
    });
    assert.doesNotThrow(() => assertV2DataDirectory(directory));
    probe.mock.restore();
    database.exec("PRAGMA user_version=99; PRAGMA wal_checkpoint(TRUNCATE)");
    assert.throws(() => assertV2DataDirectory(directory), /Unsupported database schema 99/);
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("preflight recognizes sqlite-prefixed user objects in a schema0 database", () => {
  for (const definition of ["CREATE TABLE sqliteXlegacy(value TEXT)", "CREATE VIEW sqliteXlegacy AS SELECT 'preserve me' value"]) {
    const directory = mkdtempSync(join(tmpdir(), "rubidium-beta-user-schema-"));
    try {
      const database = new DatabaseSync(join(directory, "rubidium.sqlite"));
      database.exec(definition);
      database.close();
      const original = inventory(directory);
      assert.throws(() => assertV2DataDirectory(directory), /Unsupported database schema 0/);
      assert.deepEqual(inventory(directory), original);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
});
