import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "barker-auth-"));
process.env.RUBIDIUM_DATA_DIR = directory;
process.env.RUBIDIUM_PASSWORD = "test-access-password";
process.env.RUBIDIUM_SETUP_TOKEN = "";
process.env.RUBIDIUM_ALLOW_SETUP = "";
after(() => rmSync(directory, { recursive: true, force: true }));

let auth: typeof import("../lib/auth");
before(async () => { auth = await import("../lib/auth"); });

test("password, signed session and expiry", () => {
  assert.equal(auth.verifyPassword("wrong", 1000, "auth-case"), false);
  assert.equal(auth.verifyPassword("test-access-password", 1001, "auth-case"), true);
  const token = auth.createSessionToken(1000);
  assert.equal(auth.isValidSessionToken(token, 1001), true);
  assert.equal(auth.isValidSessionToken(token, 1000 + 12 * 60 * 60 * 1000), false);
  assert.equal(auth.isValidSessionToken(`${token}broken`, 1001), false);
});

test("locked clients cannot bypass throttling with a correct password", () => {
  for (let i = 0; i < 5; i += 1) auth.verifyPassword("bad", 1000 + i, "limited-client");
  assert.equal(auth.verifyPassword("bad", 1100, "limited-client"), false);
  assert.equal(auth.verifyPassword("test-access-password", 1101, "limited-client"), false);
  assert.equal(auth.verifyPassword("test-access-password", 601_005, "limited-client"), true);
});

test("failed login state stays bounded when clients rotate addresses", (context) => {
  context.after(() => auth.__resetFailedLoginsForTests());
  const base = 10_000_000_000_000;
  for (let i = 0; i < 5000; i += 1) auth.verifyPassword("bad", base + i, `rotating-client-${i}`);
  const size = auth.__failedLoginsSizeForTests();
  assert.ok(size > 0 && size <= 1000, `failed-login map is not bounded: ${size} entries`);
  assert.ok(auth.loginRetryAfter("another-fresh-address", base + 10_101) > 0);
  assert.equal(auth.verifyPassword("test-access-password", base + 31_000, "another-fresh-address"), true);
  const client = "rotating-client-after-cap";
  for (let i = 0; i < 5; i += 1) assert.equal(auth.verifyPassword("bad", base + 31_000 + i, client), false);
  assert.equal(auth.verifyPassword("bad", base + 31_100, client), false);
  assert.equal(auth.verifyPassword("test-access-password", base + 31_101, client), false);
  assert.equal(auth.verifyPassword("test-access-password", base + 31_100 + 601_000, client), true);
  // Entries whose window and lockout have both expired are pruned.
  assert.equal(auth.__pruneFailedLoginsForTests(base + 3_600_000), 0);
});

test("logout revokes the persisted session", () => {
  const token = auth.createSessionToken();
  assert.equal(auth.isValidSessionToken(token), true);
  auth.revokeSessionToken(token);
  assert.equal(auth.isValidSessionToken(token), false);
});

test("failed session issuance leaves the existing session inventory intact", async () => {
  const { connection } = await import("../lib/db/core");
  const existing = auth.createSessionToken();
  const database = connection();
  const inventory = database.prepare("SELECT id FROM sessions ORDER BY id");
  const before = inventory.all();
  database.exec(`CREATE TEMP TRIGGER fail_session_audit BEFORE INSERT ON audit_events WHEN NEW.action = 'session.create'
    BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
  try {
    assert.throws(() => auth.createSessionToken(), /audit unavailable/);
    assert.deepEqual(inventory.all(), before);
    assert.equal(auth.isValidSessionToken(existing), true);
  } finally { database.exec("DROP TRIGGER fail_session_audit"); }
});

test("Bearer schemes are case-insensitive and declared tokens retain their scope over cookies", () => {
  const readToken = auth.createApiToken("Auth scope reader", "read", 1);
  const writeToken = auth.createApiToken("Auth scope writer", "write", 1);
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  for (const scheme of ["Bearer", "bearer", "BEARER", "bEaReR"]) {
    for (const separator of [" ", "   "]) {
      const headers = { authorization: `${scheme}${separator}${readToken}`, cookie };
      assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { headers })), true);
      assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { method: "POST", headers })), false);
      assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", {
        method: "POST", headers: { authorization: `${scheme}${separator}${writeToken}`, cookie },
      })), true);
    }
  }
  for (const authorization of ["Bearer", "bearer invalid-token", `Bearer\t${readToken}`]) {
    assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { headers: { authorization, cookie } })), false);
  }
  assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { headers: { cookie } })), true);
});

test("unsupported or malformed explicit authorization cannot fall back to a session cookie", () => {
  const cookie = `rubidium_session=${auth.createSessionToken()}`;
  for (const authorization of ["", "Basic invalid-credential", "Bearer=invalid-credential", "BearerInvalid"]) {
    assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", {
      method: "POST", headers: { authorization, cookie },
    })), false, JSON.stringify(authorization));
  }
});

test("signed limiter cookies isolate browser failures without trusting forwarded addresses", () => {
  delete process.env.RUBIDIUM_TRUST_PROXY;
  const firstRequest = new Request("http://localhost:3000/api/session", {
    headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "5.6.7.8" },
  });
  const first = auth.loginClientKey(firstRequest, 20_000);
  assert.ok(first.cookie);
  assert.match(first.cookie, /HttpOnly; SameSite=Strict/);
  assert.match(first.cookie, /Path=\/api/);
  assert.doesNotMatch(first.cookie, /Secure/);

  const cookie = first.cookie.split(";")[0];
  const sameBrowser = auth.loginClientKey(new Request("http://localhost:3000/api/session", { headers: { cookie, "x-real-ip": "9.9.9.9" } }), 20_001);
  assert.equal(sameBrowser.key, first.key);
  assert.ok(sameBrowser.cookie);

  const second = auth.loginClientKey(new Request("http://localhost:3000/api/session"), 20_001);
  assert.notEqual(second.key, first.key);
  assert.equal(auth.verifyPassword("wrong", 20_002, first.key), false);
  for (let attempt = 0; attempt < 4; attempt += 1) auth.verifyPassword("wrong", 20_003 + attempt, first.key);
  assert.ok(auth.loginRetryAfter(first.key, 20_008) > 0);
  assert.equal(auth.loginRetryAfter(second.key, 20_008), 0);
  assert.equal(auth.verifyPassword("test-access-password", 20_009, second.key), true);

  const forged = auth.loginClientKey(new Request("http://localhost:3000/api/session", {
    headers: { cookie: "rubidium_login_limiter=attacker-controlled.signature" },
  }), 20_010);
  assert.notEqual(forged.key, "browser:attacker-controlled");
  assert.ok(forged.cookie);
  const expired = auth.loginClientKey(new Request("http://localhost:3000/api/session", { headers: { cookie } }), 1_220_001);
  assert.notEqual(expired.key, first.key);
  assert.ok(expired.cookie);
});

test("signed limiter cookies refresh without changing the client ID before a lockout would outlive expiry", (context) => {
  context.after(() => auth.__resetFailedLoginsForTests());
  auth.__resetFailedLoginsForTests();
  delete process.env.RUBIDIUM_TRUST_PROXY;
  const base = 10_000_000_000_000;
  const initial = auth.loginClientKey(new Request("http://localhost:3000/api/session"), base);
  assert.ok(initial.cookie);
  let cookie = initial.cookie.split(";")[0];
  const payload = cookie.split("=")[1].split(".")[0];
  const initialId = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).id;
  const firstExpiry = Number(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).exp);
  assert.match(initial.cookie, /Max-Age=1200/);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const now = firstExpiry - 5 + attempt;
    const current = auth.loginClientKey(new Request("http://localhost:3000/api/session", { headers: { cookie } }), now);
    assert.equal(current.key, initial.key);
    assert.ok(current.cookie);
    cookie = current.cookie.split(";")[0];
    const refreshedPayload = cookie.split("=")[1].split(".")[0];
    const refreshed = JSON.parse(Buffer.from(refreshedPayload, "base64url").toString("utf8"));
    assert.equal(refreshed.id, initialId);
    assert.equal(refreshed.exp, now + 1_200_000);
    assert.equal(auth.verifyPassword("wrong", now, current.key), false);
  }

  const retry = auth.loginClientKey(new Request("http://localhost:3000/api/session", { headers: { cookie } }), firstExpiry + 1000);
  assert.equal(retry.key, initial.key);
  assert.ok(auth.loginRetryAfter(retry.key, firstExpiry + 1000) > 0);
  assert.equal(auth.verifyPassword("test-access-password", firstExpiry + 1000, retry.key), false);
});

test("changing the password invalidates persisted sessions across process restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "barker-password-rotation-"));
  const execute = (password: string, code: string) => spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
    cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: dir, RUBIDIUM_PASSWORD: password, RUBIDIUM_SESSION_SECRET: "rotation-session-secret" }, encoding: "utf8",
  });
  try {
    const first = execute("first-password-value", "const auth = await import('./lib/auth.ts'); console.log(auth.createSessionToken());");
    assert.equal(first.status, 0, first.stderr);
    const token = first.stdout.trim();
    const second = execute("second-password-value", `const auth = await import('./lib/auth.ts'); console.log(JSON.stringify(auth.isValidSessionToken(${JSON.stringify(token)})));`);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(JSON.parse(second.stdout.trim()), false);
    const restored = execute("first-password-value", `const auth = await import('./lib/auth.ts'); console.log(JSON.stringify(auth.isValidSessionToken(${JSON.stringify(token)})));`);
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal(JSON.parse(restored.stdout.trim()), false, "restoring the previous password must not revive its sessions");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("password rotation replaces its log secret and does not register the superseded environment password after restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "barker-password-log-rotation-"));
  const previous = "previous-password-for-log-test";
  const next = "replacement-password-for-log-test";
  const run = (code: string) => spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
    cwd: process.cwd(),
    env: { ...process.env, RUBIDIUM_DATA_DIR: dir, RUBIDIUM_PASSWORD: previous, RUBIDIUM_SETUP_TOKEN: "", RUBIDIUM_SESSION_SECRET: "password-log-session-secret" },
    encoding: "utf8",
  });
  try {
    const rotated = run(`
      const auth = await import('./lib/auth.ts');
      const logging = await import('./lib/logging.ts');
      const messages = [];
      console.error = (message) => messages.push(message);
      auth.initializeAuth();
      logging.logError('before-rotation', new Error(process.env.RUBIDIUM_PASSWORD));
      auth.changePassword(process.env.RUBIDIUM_PASSWORD, ${JSON.stringify(next)}, 'log-rotation-test');
      logging.logError('after-rotation', new Error(process.env.RUBIDIUM_PASSWORD + '|' + ${JSON.stringify(next)}));
      console.log(JSON.stringify({ messages, sources: logging.__logSecretSourceCountForTests('auth:password') }));
    `);
    assert.equal(rotated.status, 0, rotated.stderr);
    const first = JSON.parse(rotated.stdout.trim()) as { messages: string[]; sources: number };
    assert.equal(first.sources, 1);
    assert.doesNotMatch(first.messages[0], new RegExp(previous));
    assert.match(first.messages[1], new RegExp(previous));
    assert.doesNotMatch(first.messages[1], new RegExp(next));

    const restarted = run(`
      const auth = await import('./lib/auth.ts');
      const logging = await import('./lib/logging.ts');
      const messages = [];
      console.error = (message) => messages.push(message);
      auth.initializeAuth();
      logging.logError('after-restart', new Error(process.env.RUBIDIUM_PASSWORD));
      console.log(JSON.stringify({ messages, sources: logging.__logSecretSourceCountForTests('auth:password') }));
    `);
    assert.equal(restarted.status, 0, restarted.stderr);
    const second = JSON.parse(restarted.stdout.trim()) as { messages: string[]; sources: number };
    assert.equal(second.sources, 0);
    assert.match(second.messages[0], new RegExp(previous));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("initial setup password is redacted and replaced when it rotates", () => {
  const dir = mkdtempSync(join(tmpdir(), "barker-setup-log-rotation-"));
  const first = "initial-password-for-log-test";
  const next = "rotated-setup-password-for-log-test";
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
    const auth = await import('./lib/auth.ts');
    const logging = await import('./lib/logging.ts');
    const messages = [];
    console.error = (message) => messages.push(message);
    auth.initializeAuth();
    auth.initializePassword(${JSON.stringify(first)});
    logging.logError('setup-password', new Error(${JSON.stringify(first)}));
    auth.changePassword(${JSON.stringify(first)}, ${JSON.stringify(next)}, 'setup-log-rotation');
    logging.logError('rotated-password', new Error(${JSON.stringify(first)} + '|' + ${JSON.stringify(next)}));
    console.log(JSON.stringify({ messages, sources: logging.__logSecretSourceCountForTests('auth:password') }));
  `], {
    cwd: process.cwd(),
    env: { ...process.env, RUBIDIUM_DATA_DIR: dir, RUBIDIUM_PASSWORD: "", RUBIDIUM_SETUP_TOKEN: "", RUBIDIUM_ALLOW_SETUP: "1", RUBIDIUM_SESSION_SECRET: "setup-log-session-secret" },
    encoding: "utf8",
  });
  try {
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout.trim()) as { messages: string[]; sources: number };
    assert.equal(output.sources, 1);
    assert.doesNotMatch(output.messages[0], new RegExp(first));
    assert.match(output.messages[1], new RegExp(first));
    assert.doesNotMatch(output.messages[1], new RegExp(next));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("oversized configured passwords fail startup instead of creating an unusable login", () => {
  const dir = mkdtempSync(join(tmpdir(), "barker-long-password-"));
  try {
    const result = runAuthModule(dir, { RUBIDIUM_PASSWORD: "x".repeat(301) });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /at most 300/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("session cookies follow HTTP or HTTPS and malformed cookies are ignored", () => {
  assert.equal(auth.getCookieValue("rubidium_session=%bad"), null);
  assert.equal(auth.requestUsesHttps(new Request("http://localhost:3000")), false);
  assert.doesNotMatch(auth.setSessionCookie("abc"), /Secure/);
  assert.match(auth.setSessionCookie("abc", true), /Secure/);
});

test("proxy headers are ignored unless explicitly trusted", () => {
  const request = new Request("http://localhost:3000", {
    headers: { "x-forwarded-proto": "https", "x-forwarded-for": "1.2.3.4, 5.6.7.8", "x-real-ip": "9.9.9.9" },
  });
  delete process.env.RUBIDIUM_TRUST_PROXY;
  assert.equal(auth.requestUsesHttps(request), false);
  assert.equal(auth.clientKeyFor(request), "local");
  process.env.RUBIDIUM_TRUST_PROXY = "1";
  assert.equal(auth.requestUsesHttps(request), true);
  assert.equal(auth.clientKeyFor(request), "9.9.9.9");
  assert.equal(auth.clientKeyFor(new Request("http://localhost:3000", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } })), "5.6.7.8");
  delete process.env.RUBIDIUM_TRUST_PROXY;
});

function runAuthModule(dir: string, extraEnv: Record<string, string>) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--eval", "import('./lib/auth.ts').then((auth) => auth.initializeAuth()).catch((error) => { console.error(error.message); process.exit(1); });"],
    {
      cwd: process.cwd(),
      env: { ...process.env, RUBIDIUM_DATA_DIR: dir, RUBIDIUM_PASSWORD: "test-access-password", RUBIDIUM_SESSION_SECRET: "", ...extraEnv },
      encoding: "utf8",
    },
  );
  return { status: result.status, stderr: result.stderr };
}

function runAuthProcess(env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--eval", "import('./lib/auth.ts').then((auth) => { auth.initializeAuth(); const { readFileSync } = require('node:fs'); console.log(readFileSync(process.env.RUBIDIUM_DATA_DIR + '/session-secret.txt', 'utf8').trim()); }).catch((error) => { console.error(error); process.exitCode = 1; });"],
      { cwd: process.cwd(), env },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr || `Auth worker exited with ${code}`)));
  });
}

test("empty or weak secret files fail fast instead of allowing a login bypass", () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "barker-secret-empty-"));
  writeFileSync(join(emptyDir, "session-secret.txt"), "\n", { mode: 0o600 });
  const empty = runAuthModule(emptyDir, {});
  rmSync(emptyDir, { recursive: true, force: true });
  assert.notEqual(empty.status, 0);
  assert.match(empty.stderr, /empty or too short/);

  const weakEnvDir = mkdtempSync(join(tmpdir(), "barker-secret-env-"));
  const weak = runAuthModule(weakEnvDir, { RUBIDIUM_SESSION_SECRET: "short" });
  rmSync(weakEnvDir, { recursive: true, force: true });
  assert.notEqual(weak.status, 0);
  assert.match(weak.stderr, /at least 16 characters/);
});

test("concurrent first boot agrees on a single generated session secret", async () => {
  const dir = mkdtempSync(join(tmpdir(), "barker-secret-race-"));
  const env = { ...process.env, RUBIDIUM_DATA_DIR: dir, RUBIDIUM_PASSWORD: "test-access-password", RUBIDIUM_SESSION_SECRET: "" };
  let secrets: string[] = [];
  try {
    secrets = await Promise.all(Array.from({ length: 4 }, () => runAuthProcess(env)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(secrets.length, 4);
  assert.equal(new Set(secrets).size, 1, "all workers must share one secret");
});

test("Secure cookie only follows an explicit trust decision", () => {
  const request = new Request("http://localhost:3000", { headers: { "x-forwarded-proto": "https" } });
  delete process.env.RUBIDIUM_TRUST_PROXY;
  delete process.env.RUBIDIUM_COOKIE_SECURE;
  assert.equal(auth.requestUsesHttps(request), false, "spoofable header alone must not force Secure");
  process.env.RUBIDIUM_COOKIE_SECURE = "1";
  assert.equal(auth.requestUsesHttps(request), true);
  delete process.env.RUBIDIUM_COOKIE_SECURE;
  process.env.RUBIDIUM_TRUST_PROXY = "1";
  assert.equal(auth.requestUsesHttps(request), true);
  delete process.env.RUBIDIUM_TRUST_PROXY;
});

test("v1 session cookies are rejected even when their token is valid", () => {
  const token = auth.createSessionToken();
  assert.equal(auth.requestIsAuthorized(new Request("http://localhost/api/tasks", { headers: { cookie: `barker_session=${token}` } })), false);
});
