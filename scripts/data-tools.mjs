import { backup, DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, copyFileSync, createReadStream, createWriteStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, readSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { loadRuntimeEnvironment, runtimeDirectory } from "./runtime-paths.mjs";
import { CURRENT_SCHEMA_VERSION, TRANSFER_VERSION, assertV2DataDirectory, databaseNeedsInitialization } from "../lib/storage-format.mjs";
import { canonicalProviderUrl } from "../lib/endpoint-identity.mjs";
import { getEnvironmentVariable } from "../lib/environment.mjs";

const names = ["rubidium.sqlite", "session-secret.txt"];
const encryptedMagic = Buffer.from("RUBIDIUM-OPS-BACKUP-2\n", "ascii");
const encryptedSaltBytes = 16;
const encryptedIvBytes = 12;
const encryptedTagBytes = 16;
const encryptedHeaderBytes = encryptedMagic.length + encryptedSaltBytes + encryptedIvBytes;
const encryptionKeyFileNames = [...names, "manifest.json"];
const encryptedFileNames = encryptionKeyFileNames.map((name) => `${name}.enc`);
const MIN_BACKUP_KEY_BYTES = 16;
const MAX_BACKUP_KEY_BYTES = 1024;
const backupScryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const mebibyte = 1024 * 1024;
export const MAX_SUPPORTED_SCHEMA_VERSION = CURRENT_SCHEMA_VERSION;
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** A portable snapshot has no WAL dependency or transient sidecars. */
function sealSnapshot(path) {
  const database = new DatabaseSync(path);
  try { database.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;"); }
  finally { database.close(); }
}

async function fileDigests(directory) {
  const files = {};
  for (const name of names) if (existsSync(join(directory, name))) files[name] = await digest(join(directory, name));
  return files;
}

function verifyConnection(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("Database integrity check failed");
  if (database.prepare("PRAGMA foreign_key_check").all().length) throw new Error("Database foreign keys are invalid");
  const version = database.prepare("PRAGMA user_version").get().user_version;
  if (version !== CURRENT_SCHEMA_VERSION) throw new Error(`Unsupported schema version ${version}`);
  for (const table of ["tasks", "deliveries", "settings"]) database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
  return version;
}

function verifyDatabase(path) {
  const database = new DatabaseSync(path, { readOnly: true });
  try { return verifyConnection(database); }
  finally { database.close(); }
}

function regularFile(path) {
  if (!lstatSync(path).isFile()) throw new Error(`Expected a regular file: ${path}`);
}

function isSameOrWithin(parent, candidate) {
  const path = relative(parent, candidate);
  return !isAbsolute(path) && path.split(sep, 1)[0] !== "..";
}

function canonicalPath(path) {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    return join(realpathSync(dirname(absolute)), basename(absolute));
  }
}

function createPrivateDirectory(path) {
  try { mkdirSync(path, { mode: 0o700 }); }
  catch (error) {
    if (error?.code === "EEXIST") throw new Error("Target directory already exists; choose a new directory");
    throw error;
  }
}

function validateBackupKey(password) {
  if (typeof password !== "string") throw new Error("RUBIDIUM_BACKUP_KEY must contain a string passphrase");
  const passwordBytes = Buffer.byteLength(password);
  if (passwordBytes < MIN_BACKUP_KEY_BYTES || passwordBytes > MAX_BACKUP_KEY_BYTES) {
    throw new Error(`RUBIDIUM_BACKUP_KEY must contain ${MIN_BACKUP_KEY_BYTES} to ${MAX_BACKUP_KEY_BYTES} UTF-8 bytes`);
  }
}

function backupKeyFromEnvironment() {
  const path = getEnvironmentVariable("BACKUP_KEY_FILE");
  if (!path) return getEnvironmentVariable("BACKUP_KEY");
  regularFile(path);
  const metadata = lstatSync(path);
  if ((metadata.mode & 0o077) !== 0) throw new Error("RUBIDIUM_BACKUP_KEY_FILE must not be accessible by group or other users");
  if (metadata.size > MAX_BACKUP_KEY_BYTES) throw new Error(`RUBIDIUM_BACKUP_KEY_FILE exceeds ${MAX_BACKUP_KEY_BYTES} bytes`);
  return readFileSync(path, "utf8");
}

function deriveBackupKey(password, salt) {
  validateBackupKey(password);
  return scryptSync(password, salt, 32, backupScryptOptions);
}

function encryptedMemoryLimit() {
  const configured = getEnvironmentVariable("BACKUP_MEMORY_LIMIT_MIB") ?? "256";
  if (!/^[1-9]\d*$/.test(configured) || Number(configured) > 1024) {
    throw new Error("RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB must be an integer from 1 to 1024 (default 256)");
  }
  if (typeof DatabaseSync.prototype.serialize !== "function" || typeof DatabaseSync.prototype.deserialize !== "function") {
    throw new Error("Encrypted operations require SQLite serialize/deserialize support; use Node 24.22.2 or newer. Disk staging is disabled.");
  }
  return Number(configured) * mebibyte;
}

function assertMemoryBudget(bytes, limit) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > limit) {
    throw new Error(`Encrypted operation exceeds the ${limit / mebibyte} MiB memory limit; allow more RAM with RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB (maximum 1024), or use plain operations only on protected encrypted storage. No disk staging fallback is available.`);
  }
  const available = process.availableMemory();
  if (available > 0 && bytes * 3 + 64 * mebibyte > available) {
    throw new Error("Insufficient available memory for encrypted operation; allow three times the snapshot size plus 64 MiB. No disk staging fallback is available.");
  }
}

function portableSnapshot(bytes) {
  if (bytes.length < 100 || !bytes.subarray(0, 16).equals(Buffer.from("SQLite format 3\0"))
    || ![1, 2].includes(bytes[18]) || ![1, 2].includes(bytes[19])) {
    throw new Error("Invalid serialized SQLite snapshot");
  }
  bytes[18] = 1;
  bytes[19] = 1;
  return bytes;
}

function snapshotBuffer(database) {
  const bytes = database.serialize();
  return portableSnapshot(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

async function encryptBackupFile(source, destination, password) {
  const salt = randomBytes(encryptedSaltBytes);
  const iv = randomBytes(encryptedIvBytes);
  const key = deriveBackupKey(password, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  try {
    writeFileSync(destination, Buffer.concat([encryptedMagic, salt, iv]), { flag: "wx", mode: 0o600 });
    const chunks = function* () {
      for (let offset = 0; offset < source.length; offset += 64 * 1024) yield source.subarray(offset, offset + 64 * 1024);
    };
    await pipeline(Readable.from(chunks()), cipher, createWriteStream(destination, { flags: "a", mode: 0o600 }));
    appendFileSync(destination, cipher.getAuthTag());
    chmodSync(destination, 0o600);
  } catch (error) {
    rmSync(destination, { force: true });
    throw error;
  } finally { key.fill(0); }
}

function readExactly(descriptor, length, position) {
  const value = Buffer.alloc(length);
  let readOffset = 0;
  while (readOffset < length) {
    const bytesRead = readSync(descriptor, value, readOffset, length - readOffset, position + readOffset);
    if (!bytesRead) throw new Error("Encrypted backup file is truncated");
    readOffset += bytesRead;
  }
  return value;
}

async function decryptBackupFile(source, password, limit) {
  regularFile(source);
  const descriptor = openSync(source, "r");
  let plain;
  let key;
  try {
    const fileSize = fstatSync(descriptor).size;
    if (fileSize < encryptedHeaderBytes + encryptedTagBytes + 1) throw new Error("Encrypted backup file is truncated");
    const length = fileSize - encryptedHeaderBytes - encryptedTagBytes;
    assertMemoryBudget(length, limit);
    const header = readExactly(descriptor, encryptedHeaderBytes, 0);
    const tag = readExactly(descriptor, encryptedTagBytes, fileSize - encryptedTagBytes);
    if (!header.subarray(0, encryptedMagic.length).equals(encryptedMagic)) throw new Error("Encrypted backup file format is invalid");
    const saltStart = encryptedMagic.length;
    const ivStart = saltStart + encryptedSaltBytes;
    key = deriveBackupKey(password, header.subarray(saltStart, ivStart));
    const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(ivStart));
    decipher.setAuthTag(tag);
    plain = Buffer.alloc(length);
    let offset = 0;
    const output = new Writable({
      write(chunk, encoding, callback) {
        if (offset + chunk.length > plain.length) return callback(new Error("Encrypted backup exceeds its declared size"));
        chunk.copy(plain, offset);
        offset += chunk.length;
        callback();
      },
    });
    await pipeline(createReadStream(source, { fd: descriptor, autoClose: false, start: encryptedHeaderBytes, end: fileSize - encryptedTagBytes - 1 }), decipher, output);
    if (offset !== length) throw new Error("Encrypted backup file is truncated");
    return plain;
  } catch (error) {
    plain?.fill(0);
    if (String(error?.message).toLowerCase().includes("authenticate data")) throw new Error("Backup key is incorrect or encrypted file is damaged");
    throw error;
  } finally { key?.fill(0); closeSync(descriptor); }
}

export async function backupData(source, destination) {
  if (existsSync(destination)) throw new Error("Backup destination already exists; choose a new directory");
  const sourcePath = canonicalPath(source);
  const destinationPath = canonicalPath(destination);
  if (isSameOrWithin(sourcePath, destinationPath)) throw new Error("Backup destination must be outside the source data directory");
  assertV2DataDirectory(source);
  regularFile(join(source, "rubidium.sqlite"));
  verifyDatabase(join(source, "rubidium.sqlite"));
  createPrivateDirectory(destination);
  try {
    const database = new DatabaseSync(join(source, "rubidium.sqlite"), { readOnly: true });
    try { await backup(database, join(destination, "rubidium.sqlite")); }
    finally { database.close(); }
    sealSnapshot(join(destination, "rubidium.sqlite"));
    chmodSync(join(destination, "rubidium.sqlite"), 0o600);
    for (const name of names.slice(1)) {
      if (!existsSync(join(source, name))) continue;
      regularFile(join(source, name));
      copyFileSync(join(source, name), join(destination, name));
      chmodSync(join(destination, name), 0o600);
    }
    const version = verifyDatabase(join(destination, "rubidium.sqlite"));
    const files = await fileDigests(destination);
    writeFileSync(join(destination, "manifest.json"), JSON.stringify({ format: TRANSFER_VERSION, schemaVersion: version, createdAt: new Date().toISOString(), files }, null, 2), { mode: 0o600 });
    chmodSync(join(destination, "manifest.json"), 0o600);
    return { files: Object.keys(files), schemaVersion: version };
  } catch (error) { rmSync(destination, { recursive: true, force: true }); throw error; }
}

export async function backupDataEncrypted(source, destination, password) {
  validateBackupKey(password);
  if (existsSync(destination)) throw new Error("Backup destination already exists; choose a new directory");
  const sourcePath = canonicalPath(source);
  const destinationPath = canonicalPath(destination);
  if (isSameOrWithin(sourcePath, destinationPath)) throw new Error("Backup destination must be outside the source data directory");
  const limit = encryptedMemoryLimit();
  const files = new Map();
  let created = false;
  try {
    for (const name of ["barker.sqlite", "barker.sqlite-wal", "barker.sqlite-shm", "barker.sqlite-journal", "access-password.txt"]) {
      if (lstatSync(join(source, name), { throwIfNoEntry: false })) throw new Error("Rubidium v1 data detected; v1 migration is not supported");
    }
    const path = join(source, "rubidium.sqlite");
    regularFile(path);
    const uri = pathToFileURL(path);
    uri.searchParams.set("immutable", "1");
    const preflight = new DatabaseSync(uri, { readOnly: true });
    try { databaseNeedsInitialization(preflight); }
    finally { preflight.close(); }
    const database = new DatabaseSync(path, { readOnly: true });
    let version;
    try {
      database.exec("PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192; BEGIN");
      database.prepare("SELECT name FROM sqlite_schema LIMIT 1").get();
      const bytes = database.prepare("PRAGMA page_count").get().page_count * database.prepare("PRAGMA page_size").get().page_size;
      assertMemoryBudget(bytes, limit);
      version = verifyConnection(database);
      files.set("rubidium.sqlite", snapshotBuffer(database));
    } finally { database.close(); }
    let total = files.get("rubidium.sqlite").length;
    assertMemoryBudget(total, limit);
    const secret = join(source, "session-secret.txt");
    if (existsSync(secret)) {
      regularFile(secret);
      const descriptor = openSync(secret, "r");
      try {
        const length = fstatSync(descriptor).size;
        assertMemoryBudget(total + length, limit);
        files.set("session-secret.txt", readExactly(descriptor, length, 0));
        total += length;
      } finally { closeSync(descriptor); }
    }
    const checksums = Object.fromEntries([...files].map(([name, bytes]) => [name, createHash("sha256").update(bytes).digest("hex")]));
    const manifest = Buffer.from(JSON.stringify({ format: TRANSFER_VERSION, schemaVersion: version, createdAt: new Date().toISOString(), files: checksums }, null, 2));
    files.set("manifest.json", manifest);
    assertMemoryBudget(total + manifest.length, limit);
    createPrivateDirectory(destination);
    created = true;
    for (const [name, bytes] of files) await encryptBackupFile(bytes, join(destination, `${name}.enc`), password);
    return { files: readdirSync(destination).sort(), schemaVersion: version };
  } catch (error) {
    if (created) rmSync(destination, { recursive: true, force: true });
    throw error;
  } finally {
    for (const bytes of files.values()) bytes.fill(0);
  }
}

function resetRestoredRuntime(database) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const channelKeys = new Set(database.prepare("SELECT endpoint, device_key, type, topic FROM devices").all().flatMap((channel) => {
      if (channel.type !== "bark" && channel.type !== "ntfy") return [];
      const legacyIdentity = channel.type === "ntfy"
        ? `${channel.endpoint}\n${channel.device_key}\nntfy:${channel.topic}`
        : `${channel.endpoint}\n${channel.device_key}`;
      const endpoint = canonicalProviderUrl(channel.type, channel.endpoint, channel.topic).toString();
      const canonicalIdentity = `${endpoint}\n${channel.device_key}${channel.type === "ntfy" ? `\nntfy:${channel.topic}` : ""}`;
      return [legacyIdentity, canonicalIdentity].map((identity) => `endpoint:${createHash("sha256").update(identity).digest("hex")}`);
    }));
    const liveCooldowns = database.prepare("SELECT key, value FROM runtime_state WHERE key GLOB 'endpoint:*' AND CAST(value AS INTEGER) > ?")
      .all(Date.now()).filter(({ key, value }) => channelKeys.has(key) && Number.isSafeInteger(Number(value)));
    database.exec("DELETE FROM sessions; DELETE FROM api_tokens; DELETE FROM runtime_state");
    const insertCooldown = database.prepare("INSERT INTO runtime_state (key, value) VALUES (?, ?)");
    for (const { key, value } of liveCooldowns) insertCooldown.run(key, value);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}

export async function restoreData(source, destination) {
  if (existsSync(destination)) throw new Error("Restore target must be a new data directory; existing data is never overwritten");
  const sourcePath = canonicalPath(source);
  const destinationPath = canonicalPath(destination);
  if (isSameOrWithin(sourcePath, destinationPath)) throw new Error("Restore target must be outside the backup directory");
  regularFile(join(source, "manifest.json"));
  const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
  if (manifest.format !== TRANSFER_VERSION || manifest.schemaVersion !== CURRENT_SCHEMA_VERSION || !manifest.files || typeof manifest.files !== "object" || !("rubidium.sqlite" in manifest.files)) throw new Error("Invalid backup manifest");
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (!names.includes(name)) throw new Error(`Unexpected backup file ${name}`);
    if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) throw new Error(`Invalid checksum in backup manifest: ${name}`);
    regularFile(join(source, name));
  }
  const listedFiles = new Set([...Object.keys(manifest.files), "manifest.json"]);
  if (readdirSync(source).some((name) => !listedFiles.has(name))) throw new Error("Backup contains unexpected files or files missing from its manifest");
  createPrivateDirectory(destination);
  try {
    for (const [name, expected] of Object.entries(manifest.files)) {
      const copy = join(destination, name);
      copyFileSync(join(source, name), copy);
      chmodSync(copy, 0o600);
      if (await digest(copy) !== expected) throw new Error(`Backup checksum mismatch: ${name}`);
    }
    assertV2DataDirectory(destination);
    sealSnapshot(join(destination, "rubidium.sqlite"));
    const sourceVersion = verifyDatabase(join(destination, "rubidium.sqlite"));
    if (manifest.schemaVersion !== sourceVersion) throw new Error("Backup manifest schema version does not match the database");
    const database = new DatabaseSync(join(destination, "rubidium.sqlite"));
    try { resetRestoredRuntime(database); }
    finally { database.close(); }
    verifyDatabase(join(destination, "rubidium.sqlite"));
    const restoredFiles = await fileDigests(destination);
    writeFileSync(join(destination, "manifest.json"), JSON.stringify({
      format: TRANSFER_VERSION,
      schemaVersion: sourceVersion,
      createdAt: new Date().toISOString(),
      restoredFrom: typeof manifest.createdAt === "string" ? manifest.createdAt : null,
      files: restoredFiles,
    }, null, 2), { mode: 0o600 });
    chmodSync(join(destination, "manifest.json"), 0o600);
    return { restored: true };
  } catch (error) { rmSync(destination, { recursive: true, force: true }); throw error; }
}

export async function restoreDataEncrypted(source, destination, password) {
  validateBackupKey(password);
  if (existsSync(destination)) throw new Error("Restore target must be a new data directory; existing data is never overwritten");
  const sourcePath = canonicalPath(source);
  const destinationPath = canonicalPath(destination);
  if (isSameOrWithin(sourcePath, destinationPath)) throw new Error("Restore target must be outside the encrypted backup directory");
  const files = readdirSync(source).sort();
  if (files.some((name) => !encryptedFileNames.includes(name)) || !files.includes("rubidium.sqlite.enc") || !files.includes("manifest.json.enc")) {
    throw new Error("Encrypted backup is missing required files or contains unexpected files");
  }
  const limit = encryptedMemoryLimit();
  let total = 0;
  for (const name of files) {
    regularFile(join(source, name));
    const size = lstatSync(join(source, name)).size - encryptedHeaderBytes - encryptedTagBytes;
    if (size < 1) throw new Error("Encrypted backup file is truncated");
    total += size;
  }
  assertMemoryBudget(total, limit);
  const plainFiles = new Map();
  let restoredBytes;
  let created = false;
  try {
    let remaining = limit;
    for (const encryptedName of files) {
      const plainName = encryptedName.slice(0, -4);
      const bytes = await decryptBackupFile(join(source, encryptedName), password, remaining);
      plainFiles.set(plainName, bytes);
      remaining -= bytes.length;
    }
    const manifest = JSON.parse(plainFiles.get("manifest.json").toString("utf8"));
    if (manifest.format !== TRANSFER_VERSION || manifest.schemaVersion !== CURRENT_SCHEMA_VERSION || !manifest.files
      || typeof manifest.files !== "object" || Array.isArray(manifest.files) || !("rubidium.sqlite" in manifest.files)) {
      throw new Error("Invalid backup manifest");
    }
    for (const [name, expected] of Object.entries(manifest.files)) {
      if (!names.includes(name) || !plainFiles.has(name)) throw new Error(`Unexpected or missing backup file ${name}`);
      if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) throw new Error(`Invalid checksum in backup manifest: ${name}`);
      if (createHash("sha256").update(plainFiles.get(name)).digest("hex") !== expected) throw new Error(`Backup checksum mismatch: ${name}`);
    }
    if (plainFiles.size !== Object.keys(manifest.files).length + 1) throw new Error("Backup contains unexpected files or files missing from its manifest");
    const database = new DatabaseSync(":memory:");
    let version;
    try {
      database.deserialize(portableSnapshot(plainFiles.get("rubidium.sqlite")));
      database.exec("PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192");
      version = verifyConnection(database);
      if (manifest.schemaVersion !== version) throw new Error("Backup manifest schema version does not match the database");
      const pageSize = database.prepare("PRAGMA page_size").get().page_size;
      const maxPages = Math.floor((limit - total + plainFiles.get("rubidium.sqlite").length) / pageSize);
      database.exec(`PRAGMA max_page_count=${maxPages}`);
      resetRestoredRuntime(database);
      verifyConnection(database);
      const size = database.prepare("PRAGMA page_count").get().page_count * database.prepare("PRAGMA page_size").get().page_size;
      assertMemoryBudget(size + total - plainFiles.get("rubidium.sqlite").length, limit);
      restoredBytes = snapshotBuffer(database);
    } finally { database.close(); }
    const outputFiles = new Map([["rubidium.sqlite", restoredBytes]]);
    if (plainFiles.has("session-secret.txt")) outputFiles.set("session-secret.txt", plainFiles.get("session-secret.txt"));
    const checksums = Object.fromEntries([...outputFiles].map(([name, bytes]) => [name, createHash("sha256").update(bytes).digest("hex")]));
    createPrivateDirectory(destination);
    created = true;
    for (const [name, bytes] of outputFiles) {
      writeFileSync(join(destination, name), bytes, { flag: "wx", mode: 0o600 });
    }
    writeFileSync(join(destination, "manifest.json"), JSON.stringify({
      format: TRANSFER_VERSION, schemaVersion: version, createdAt: new Date().toISOString(),
      restoredFrom: typeof manifest.createdAt === "string" ? manifest.createdAt : null, files: checksums,
    }, null, 2), { flag: "wx", mode: 0o600 });
    return { restored: true };
  } catch (error) {
    if (created) rmSync(destination, { recursive: true, force: true });
    throw error;
  } finally {
    restoredBytes?.fill(0);
    for (const bytes of plainFiles.values()) bytes.fill(0);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  loadRuntimeEnvironment();
  const [mode, target, sourceArgument] = process.argv.slice(2);
  const modes = ["backup", "restore", "backup-encrypted", "restore-encrypted"];
  if (!modes.includes(mode) || !target) throw new Error("Usage: node scripts/data-tools.mjs backup|restore|backup-encrypted|restore-encrypted NEW_TARGET_DIR [SOURCE_DIR]");
  const source = sourceArgument ? resolve(sourceArgument) : runtimeDirectory();
  const destination = resolve(target);
  if (!existsSync(dirname(destination))) throw new Error("Target parent directory does not exist");
  const result = mode === "backup" ? await backupData(source, destination)
    : mode === "restore" ? await restoreData(source, destination)
      : mode === "backup-encrypted" ? await backupDataEncrypted(source, destination, backupKeyFromEnvironment())
        : await restoreDataEncrypted(source, destination, backupKeyFromEnvironment());
  console.log(JSON.stringify(result));
}
