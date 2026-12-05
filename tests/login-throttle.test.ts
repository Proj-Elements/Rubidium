import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "rubidium-login-throttle-"));
const base = 2_000_000_000_000;
Object.assign(process.env, {
  RUBIDIUM_DATA_DIR: directory,
  RUBIDIUM_PASSWORD: "durable-throttle-password",
  RUBIDIUM_SESSION_SECRET: "durable-throttle-signing-key",
  RUBIDIUM_SETUP_TOKEN: "",
  RUBIDIUM_ALLOW_SETUP: "",
  RUBIDIUM_TRUST_PROXY: "",
});

let auth: typeof import("../lib/auth");
let throttle: typeof import("../lib/db/login-throttle");
let database: typeof import("../lib/db/core");
before(async () => {
  auth = await import("../lib/auth");
  throttle = await import("../lib/db/login-throttle");
  database = await import("../lib/db/core");
});
beforeEach(() => auth.__resetFailedLoginsForTests());
after(() => rmSync(directory, { recursive: true, force: true }));

function restart(code: string): Record<string, unknown> {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
    const auth = await import('./lib/auth.ts');
    ${code}
  `], { cwd: process.cwd(), env: process.env, encoding: "utf8", timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim()) as Record<string, unknown>;
}

test("a client lockout survives restart and still blocks the correct password", () => {
  for (let attempt = 0; attempt < 5; attempt += 1) auth.verifyPassword("incorrect", base, "same-browser");
  assert.deepEqual(restart(`console.log(JSON.stringify({
    accepted: auth.verifyPassword(process.env.RUBIDIUM_PASSWORD, ${base + 1}, 'same-browser'),
    retry: auth.loginRetryAfter('same-browser', ${base + 1})
  }));`), { accepted: false, retry: 600 });
});

test("cookie rotation cannot reset the aggregate budget across restarts", () => {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const client = auth.loginClientKey(new Request("http://localhost/api/session"), base);
    auth.verifyPassword("incorrect", base, client.key);
  }
  assert.deepEqual(restart(`
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const client = auth.loginClientKey(new Request('http://localhost/api/session'), ${base});
      auth.verifyPassword('incorrect', ${base}, client.key);
    }
    console.log(JSON.stringify({ accepted: auth.verifyPassword(process.env.RUBIDIUM_PASSWORD, ${base + 1}, 'fresh-browser'), retry: auth.loginRetryAfter('fresh-browser', ${base + 1}) }));
  `), { accepted: false, retry: 30 });
  assert.deepEqual(restart(`console.log(JSON.stringify({
    accepted: auth.verifyPassword(process.env.RUBIDIUM_PASSWORD, ${base + 2}, 'another-browser'),
    retry: auth.loginRetryAfter('another-browser', ${base + 2})
  }));`), { accepted: false, retry: 30 });
  assert.equal(auth.verifyPassword(process.env.RUBIDIUM_PASSWORD!, base + 30_001, "after-cooldown"), true);
});

for (const scope of ["aggregate", "client"] as const) {
test(`simultaneous processes share a single ${scope} password-check budget`, { timeout: 15_000 }, async () => {
  const workers = Array.from({ length: 4 }, (_, worker) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
      import crypto from 'node:crypto';
      import { syncBuiltinESMExports } from 'node:module';
      let comparisons = 0;
      const compare = crypto.timingSafeEqual;
      crypto.timingSafeEqual = (...args) => { comparisons += 1; return compare(...args); };
      syncBuiltinESMExports();
      const auth = await import('./lib/auth.ts');
      auth.initializeAuth();
      console.log('ready');
      await new Promise(resolve => process.stdin.once('data', resolve));
      for (let attempt = 0; attempt < ${scope === "aggregate" ? 400 : 4}; attempt += 1) {
        const key = ${scope === "aggregate" ? `'worker-${worker}-' + attempt` : "'shared-browser'"};
        auth.verifyPassword('incorrect', ${base}, key);
      }
      console.log(JSON.stringify({ retry: auth.loginRetryAfter(${scope === "aggregate" ? `'final-${worker}'` : "'shared-browser'"}, ${base}), comparisons }));
      process.stdin.destroy();
    `], { cwd: process.cwd(), env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { errors += chunk; });
    const ready = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.stdout.on("data", (chunk: string) => {
        output += chunk;
        if (output.includes("ready\n")) resolve();
      });
      child.once("exit", (code) => { if (code !== 0) reject(new Error(errors)); });
    });
    const done = new Promise<{ retry: number; comparisons: number }>((resolve, reject) => {
      child.on("error", reject);
      child.once("close", (code) => {
        if (code !== 0) reject(new Error(errors));
        else {
          try { resolve(JSON.parse(output.trim().split("\n").at(-1)!)); }
          catch (error) { reject(error); }
        }
      });
    });
    return { child, ready, done };
  });
  try {
    await Promise.all(workers.map(({ ready }) => ready));
    for (const { child } of workers) child.stdin.end("go\n");
    const results = await Promise.all(workers.map(({ done }) => done));
    const retryAfter = scope === "aggregate" ? 30 : 600;
    assert.ok(results.some(({ retry }) => retry === retryAfter));
    assert.equal(results.reduce((total, { comparisons }) => total + comparisons, 0), scope === "aggregate" ? 1000 : 5);
    assert.equal(auth.loginRetryAfter(scope === "aggregate" ? "parent-browser" : "shared-browser", base), retryAfter);
    assert.ok(auth.__failedLoginsSizeForTests() <= 1000);
  } finally {
    for (const { child } of workers) if (child.exitCode === null) child.kill();
  }
});
}

test("ordinary verification runs after the reservation commits without holding a SQLite write lock", () => {
  assert.equal(throttle.verifyWithLoginThrottle("unlocked-verification", base, () => {
    assert.equal(database.connection().isTransaction, false);
    const writer = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { DatabaseSync } from 'node:sqlite';
      import { join } from 'node:path';
      const database = new DatabaseSync(join(process.env.RUBIDIUM_DATA_DIR, 'rubidium.sqlite'));
      database.exec('PRAGMA busy_timeout=100; BEGIN IMMEDIATE');
      database.prepare("INSERT OR REPLACE INTO runtime_state (key, value) VALUES ('parallel-write', 'succeeded')").run();
      database.exec('COMMIT');
      database.close();
    `], { cwd: process.cwd(), env: process.env, encoding: "utf8", timeout: 5000 });
    assert.equal(writer.status, 0, writer.stderr);
    return true;
  }), true);
  assert.equal(database.statement("SELECT value FROM runtime_state WHERE key = 'parallel-write'").get()?.value, "succeeded");
});

for (const scope of ["client", "aggregate"] as const) {
  test(`known ${scope} lockout rejects while another process holds the SQLite write lock`, { timeout: 10_000 }, async () => {
    const clientKey = "blocked-during-write";
    for (let attempt = 0; attempt < (scope === "client" ? 5 : 1000); attempt += 1) {
      throttle.verifyWithLoginThrottle(scope === "client" ? clientKey : `locked-aggregate-${attempt}`, base, () => false);
    }
    const writer = spawn(process.execPath, ["--input-type=module", "--eval", `
      import { DatabaseSync } from 'node:sqlite';
      import { join } from 'node:path';
      const database = new DatabaseSync(join(process.env.RUBIDIUM_DATA_DIR, 'rubidium.sqlite'));
      database.exec('BEGIN IMMEDIATE');
      console.log('locked');
      await new Promise(resolve => process.stdin.once('data', resolve));
      database.exec('ROLLBACK');
      database.close();
      process.stdin.destroy();
    `], { cwd: process.cwd(), env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    writer.stderr.setEncoding("utf8").on("data", (chunk: string) => { errors += chunk; });
    const locked = new Promise<void>((resolve, reject) => {
      writer.once("error", reject);
      writer.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        if (output.includes("locked\n")) resolve();
      });
      writer.once("exit", () => { if (!output.includes("locked\n")) reject(new Error(errors || "Writer exited before locking")); });
    });
    const finished = new Promise<number | null>((resolve) => writer.once("close", resolve));
    try {
      await locked;
      let passwordChecks = 0;
      const started = performance.now();
      assert.equal(throttle.verifyWithLoginThrottle(clientKey, base, () => { passwordChecks += 1; return true; }), false);
      assert.equal(passwordChecks, 0);
      assert.ok(performance.now() - started < 1000, "known lockouts must not wait for SQLite's two-second busy timeout");
      assert.equal(writer.exitCode, null, "the competing writer still holds its transaction");
      assert.equal(auth.loginRetryAfter(clientKey, base), scope === "client" ? 600 : 30);
    } finally {
      writer.stdin.end("release\n");
      assert.equal(await finished, 0, errors);
    }
  });
}

test("a worker exit during verification leaves its reserved attempt durable", () => {
  for (let attempt = 0; attempt < 4; attempt += 1) auth.verifyPassword("incorrect", base, "crashing-browser");
  const crashed = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
    const { verifyWithLoginThrottle } = await import('./lib/db/login-throttle.ts');
    verifyWithLoginThrottle('crashing-browser', ${base}, () => process.exit(73));
  `], { cwd: process.cwd(), env: process.env, encoding: "utf8", timeout: 10_000 });
  assert.equal(crashed.status, 73, crashed.stderr);
  assert.equal(auth.loginRetryAfter("crashing-browser", base), 600);
  assert.equal(auth.verifyPassword(process.env.RUBIDIUM_PASSWORD!, base, "crashing-browser"), false);
});

test("successful verification refunds only its shared reservation and cannot clear a later client failure", () => {
  const attempts = () => JSON.parse(String(database.statement("SELECT value FROM runtime_state WHERE key = 'auth:login:global'").get()?.value)).count;
  assert.equal(throttle.verifyWithLoginThrottle("interleaved-browser", base, () => {
    assert.equal(throttle.verifyWithLoginThrottle("interleaved-browser", base, () => false), false);
    return true;
  }), true);
  assert.equal(attempts(), 1);
  for (let attempt = 0; attempt < 4; attempt += 1) auth.verifyPassword("incorrect", base, "interleaved-browser");
  assert.equal(auth.loginRetryAfter("interleaved-browser", base), 600);
  assert.equal(auth.verifyPassword(process.env.RUBIDIUM_PASSWORD!, base, "unrelated-browser"), true);
  assert.equal(attempts(), 5);
  assert.equal(auth.loginRetryAfter("interleaved-browser", base), 600);
});

test("a successful newer client attempt cannot refund an earlier unfinished shared reservation", () => {
  assert.equal(throttle.verifyWithLoginThrottle("shared-client", base, () => {
    assert.equal(throttle.verifyWithLoginThrottle("shared-client", base, () => true), true);
    return false;
  }), false);
  assert.equal(auth.__failedLoginsSizeForTests(), 0);
  const aggregate = JSON.parse(String(database.statement("SELECT value FROM runtime_state WHERE key = 'auth:login:global'").get()?.value));
  assert.equal(aggregate.count, 1);
});

test("a delayed successful result cannot refund a new aggregate window", () => {
  assert.equal(throttle.verifyWithLoginThrottle("slow-browser", base, () => {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      throttle.verifyWithLoginThrottle(`next-window-${attempt}`, base + 600_001, () => false);
    }
    return true;
  }), true);
  assert.equal(auth.loginRetryAfter("fresh-browser", base + 600_001), 30);
});

test("client storage is bounded without evicting live lockouts or unrelated runtime state", () => {
  database.statement("INSERT OR REPLACE INTO runtime_state (key, value) VALUES ('endpoint:preserved', '123')").run();
  database.statement("INSERT OR REPLACE INTO runtime_state (key, value) VALUES ('scheduler.heartbeat', 'preserved')").run();
  for (let attempt = 0; attempt < 5; attempt += 1) auth.verifyPassword("incorrect", base, "locked-browser");
  for (let attempt = 0; attempt < 995; attempt += 1) auth.verifyPassword("incorrect", base, `rotating-browser-${attempt}`);
  for (let attempt = 0; attempt < 1000; attempt += 1) auth.verifyPassword("incorrect", base + 30_001, `next-burst-browser-${attempt}`);
  assert.equal(auth.__failedLoginsSizeForTests(), 1000);
  assert.equal(auth.loginRetryAfter("locked-browser", base + 30_001), 570);
  assert.equal(auth.__pruneFailedLoginsForTests(base + 1_200_000), 0);
  assert.equal(database.statement("SELECT value FROM runtime_state WHERE key = 'endpoint:preserved'").get()?.value, "123");
  assert.equal(database.statement("SELECT value FROM runtime_state WHERE key = 'scheduler.heartbeat'").get()?.value, "preserved");
  assert.equal(database.statement("PRAGMA user_version").get()?.user_version, 6);
});

test("a full table of live client locks denies fresh identities without hashing or evicting locks", () => {
  for (let attempt = 0; attempt < 5000; attempt += 1) {
    const now = base + Math.floor(attempt / 1000) * 30_001;
    throttle.verifyWithLoginThrottle(`locked-capacity-${Math.floor(attempt / 5)}`, now, () => false);
  }
  const afterGlobalCooldown = base + 150_005;
  assert.equal(auth.__failedLoginsSizeForTests(), 1000);
  assert.equal(auth.loginRetryAfter("new-at-capacity", afterGlobalCooldown), 450);
  assert.equal(throttle.verifyWithLoginThrottle("new-at-capacity", afterGlobalCooldown, () => assert.fail("full live-lock capacity must not hash")), false);
  assert.equal(auth.loginRetryAfter("locked-capacity-0", afterGlobalCooldown), 450);
  assert.equal(auth.__failedLoginsSizeForTests(), 1000);
  assert.equal(throttle.verifyWithLoginThrottle("new-after-expiry", base + 600_001, () => true), true);
});

test("a correct final-budget attempt refunds its reservation while previous failures remain", () => {
  for (let attempt = 0; attempt < 4; attempt += 1) auth.verifyPassword("incorrect", base, "last-client-slot");
  assert.equal(auth.verifyPassword(process.env.RUBIDIUM_PASSWORD!, base, "last-client-slot"), true);
  assert.equal(auth.loginRetryAfter("last-client-slot", base), 0);
  for (let attempt = 4; attempt < 999; attempt += 1) auth.verifyPassword("incorrect", base, `last-global-slot-${attempt}`);
  assert.equal(auth.verifyPassword(process.env.RUBIDIUM_PASSWORD!, base, "final-success"), true);
  assert.equal(auth.loginRetryAfter("final-success", base), 0);
  assert.equal(auth.verifyPassword("incorrect", base, "last-failure"), false);
  assert.equal(auth.loginRetryAfter("new-browser", base), 30);
});

test("persistent throttle state contains hashes of client identities and no passwords", () => {
  const client = "proxy:192.0.2.111";
  const candidate = "not-the-password-private-attempt";
  auth.verifyPassword(candidate, base, client);
  const rows = database.statement("SELECT key, value FROM runtime_state WHERE key GLOB 'auth:login:*'").all();
  assert.equal(rows.length, 2);
  assert.equal(JSON.stringify(rows).includes(client), false);
  assert.equal(JSON.stringify(rows).includes(candidate), false);
  assert.equal(JSON.stringify(rows).includes(process.env.RUBIDIUM_PASSWORD!), false);
});

test("persisted lockouts and malformed throttle state reject before password derivation", () => {
  for (let attempt = 0; attempt < 5; attempt += 1) throttle.verifyWithLoginThrottle("blocked-browser", base, () => false);
  assert.equal(throttle.verifyWithLoginThrottle("blocked-browser", base, () => assert.fail("locked client must not hash")), false);
  database.statement("UPDATE runtime_state SET value = ? WHERE key = 'auth:login:global'").run("{broken");
  assert.throws(() => throttle.verifyWithLoginThrottle("fresh-browser", base, () => assert.fail("unreadable budget must not hash")), SyntaxError);
  for (const state of [
    { count: 1000, firstFailureAt: base, lockedUntil: 0, sequence: 1000, generation: "a".repeat(36) },
    { count: 1, firstFailureAt: base, lockedUntil: base + 30_000, sequence: 1, generation: "a".repeat(36) },
    { count: 1, firstFailureAt: base, lockedUntil: 0, sequence: 0, generation: "a".repeat(36) },
  ]) {
    database.statement("UPDATE runtime_state SET value = ? WHERE key = 'auth:login:global'").run(JSON.stringify(state));
    assert.throws(() => throttle.verifyWithLoginThrottle("fresh-browser", base, () => assert.fail("inconsistent budget must not hash")), /Invalid persisted login throttle state/);
  }
});

test("a throttle write failure rolls back the reservation and never verifies the password", () => {
  const connection = database.connection();
  connection.exec(`CREATE TEMP TRIGGER fail_login_reservation BEFORE INSERT ON runtime_state WHEN NEW.key = 'auth:login:global'
    BEGIN SELECT RAISE(ABORT, 'throttle unavailable'); END`);
  try {
    assert.throws(() => throttle.verifyWithLoginThrottle("storage-failure", base, () => assert.fail("failed reservations must not hash")), /throttle unavailable/);
    assert.equal(auth.__failedLoginsSizeForTests(), 0);
  } finally { connection.exec("DROP TRIGGER fail_login_reservation"); }
});
