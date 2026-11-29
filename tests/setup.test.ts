import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "rubidium-setup-"));
process.env.RUBIDIUM_DATA_DIR = directory;
process.env.RUBIDIUM_SESSION_SECRET = "rubidium-setup-session-secret";
delete process.env.RUBIDIUM_PASSWORD;
delete process.env.RUBIDIUM_SETUP_TOKEN;
delete process.env.RUBIDIUM_ALLOW_SETUP;

let auth: typeof import("../lib/auth");
let session: typeof import("../app/api/session/route");
before(async () => {
  auth = await import("../lib/auth");
  session = await import("../app/api/session/route");
});
after(() => rmSync(directory, { recursive: true, force: true }));

function request(body?: unknown, cookie?: string): Request {
  return new Request("http://localhost:3000/api/session", {
    method: body ? "POST" : "GET",
    headers: { host: "localhost:3000", ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("first boot requires one-time setup and persists only a password hash", async () => {
  const initial = await session.GET(request());
  assert.deepEqual(await initial.json(), { authenticated: false, initialized: false, setupEnabled: false, setupTokenRequired: false });

  const login = await session.POST(request({ password: "not-configured-password" }));
  assert.equal(login.status, 428);
  assert.equal((await session.POST(request({ mode: "setup", password: "first-install-password-2030" }))).status, 403);
  assert.equal(auth.passwordIsConfigured(), false);

  const setupToken = "first-install-bootstrap-token-2030";
  process.env.RUBIDIUM_SETUP_TOKEN = setupToken;
  assert.deepEqual(await (await session.GET(request())).json(), { authenticated: false, initialized: false, setupEnabled: true, setupTokenRequired: true });
  assert.equal((await session.POST(request({ mode: "setup", password: "first-install-password-2030" }))).status, 403);
  assert.equal((await session.POST(request({ mode: "setup", password: "first-install-password-2030", setupToken: "wrong-bootstrap-token-2030" }))).status, 403);
  assert.equal(auth.passwordIsConfigured(), false);

  const weak = await session.POST(request({ mode: "setup", password: "short", setupToken }));
  assert.equal(weak.status, 400);
  assert.match((await weak.json()).error, /至少需要 8 个字符/);
  assert.equal(auth.passwordIsConfigured(), false);
  assert.equal((await session.POST(request({ mode: "setup", password: "first-install-password-2030", setupToken, timeZone: "Invalid/Zone" }))).status, 400);
  assert.equal(auth.passwordIsConfigured(), false);

  const password = "first-install-password-2030";
  const setup = await session.POST(request({ mode: "setup", password, setupToken, timeZone: "Europe/Paris" }));
  assert.equal(setup.status, 200);
  assert.match(setup.headers.get("set-cookie") ?? "", /HttpOnly; SameSite=Lax/);
  assert.equal(auth.verifyPassword(password), true);
  assert.equal((await import("../lib/db")).readSettings().displayTimeZone, "Europe/Paris");
  assert.equal(auth.verifyPassword("another-password-value"), false);
  assert.equal(existsSync(join(directory, "access-password.txt")), false);
  const override = JSON.parse((await import("../lib/db")).passwordOverride()!) as { hash: string };
  assert.equal(override.hash.length, 64);
  assert.equal(JSON.stringify(override).includes(password), false);

  const cookie = setup.headers.get("set-cookie")!.split(";")[0];
  assert.deepEqual(await (await session.GET(request(undefined, cookie))).json(), { authenticated: true, initialized: true, setupEnabled: false, setupTokenRequired: false });
  const token = auth.getCookieValue(cookie);
  assert.ok(token);
  const restored = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `const auth = await import('./lib/auth.ts'); console.log(JSON.stringify({ configured: auth.passwordIsConfigured(), accepted: auth.verifyPassword(${JSON.stringify(password)}), session: auth.isValidSessionToken(${JSON.stringify(token)}) }));`], {
    cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: directory, RUBIDIUM_PASSWORD: "", RUBIDIUM_SESSION_SECRET: "rubidium-setup-session-secret" }, encoding: "utf8",
  });
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(JSON.parse(restored.stdout.trim()), { configured: true, accepted: true, session: true });
  const changedPassword = "changed-setup-password-2030";
  auth.changePassword(password, changedPassword, "setup-password-change");
  assert.equal(auth.verifyPassword(password), false);
  assert.equal(auth.verifyPassword(changedPassword), true);
  assert.equal(auth.isValidSessionToken(token), false);
  assert.equal((await session.POST(request({ mode: "setup", password }))).status, 409);
  assert.equal((await session.POST(request({ password: changedPassword }))).status, 200);
});

test("explicit setup override enables initialization without a bootstrap token", () => {
  const allowDirectory = mkdtempSync(join(tmpdir(), "rubidium-setup-allow-"));
  const code = `
    const session = await import('./app/api/session/route.ts');
    const request = (body) => new Request('http://localhost:3000/api/session', { method: body ? 'POST' : 'GET', headers: { host: 'localhost:3000', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const stateResponse = await session.GET(request());
    const state = await stateResponse.json();
    const result = await session.POST(request({ mode: 'setup', password: 'explicit-setup-override-password-2030' }));
    console.log(JSON.stringify({ state, status: result.status }));
  `;
  try {
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
      cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: allowDirectory, RUBIDIUM_PASSWORD: "", RUBIDIUM_SETUP_TOKEN: "", RUBIDIUM_ALLOW_SETUP: "1", RUBIDIUM_SESSION_SECRET: "rubidium-setup-allow-session" }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), {
      state: { authenticated: false, initialized: false, setupEnabled: true, setupTokenRequired: false }, status: 200,
    });
  } finally { rmSync(allowDirectory, { recursive: true, force: true }); }
});

test("v1 generated password files are rejected without initializing v2", () => {
  const legacyDirectory = mkdtempSync(join(tmpdir(), "rubidium-legacy-password-"));
  const password = "legacy-install-password-2030";
  writeFileSync(join(legacyDirectory, "access-password.txt"), `${password}\n`, { mode: 0o600 });
  try {
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `const auth = await import('./lib/auth.ts'); console.log(JSON.stringify({ configured: auth.passwordIsConfigured(), accepted: auth.verifyPassword(${JSON.stringify(password)}) }));`], {
      cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: legacyDirectory, RUBIDIUM_PASSWORD: "", RUBIDIUM_SESSION_SECRET: "rubidium-legacy-session-secret" }, encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /v1 migration is not supported/);
  } finally { rmSync(legacyDirectory, { recursive: true, force: true }); }
});

function runSetupWorker(dataDir: string, password: string): Promise<{ initialized: boolean; accepted: boolean }> {
  return new Promise((resolve, reject) => {
    const code = `const auth = await import('./lib/auth.ts'); const initialized = auth.initializePassword(${JSON.stringify(password)}); console.log(JSON.stringify({ initialized, accepted: auth.verifyPassword(${JSON.stringify(password)}) }));`;
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
      cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: dataDir, RUBIDIUM_PASSWORD: "", RUBIDIUM_SESSION_SECRET: "rubidium-race-session-secret" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status) => {
      if (status !== 0) { reject(new Error(stderr || `Setup worker exited with ${status}`)); return; }
      try { resolve(JSON.parse(stdout.trim()) as { initialized: boolean; accepted: boolean }); }
      catch { reject(new Error(`Invalid setup worker response: ${stdout}`)); }
    });
  });
}

test("simultaneous initial password writes have a single winner", async () => {
  const raceDirectory = mkdtempSync(join(tmpdir(), "rubidium-setup-race-"));
  try {
    const results = await Promise.all([
      runSetupWorker(raceDirectory, "first-racing-password-2030"),
      runSetupWorker(raceDirectory, "second-racing-password-2030"),
    ]);
    assert.equal(results.filter((result) => result.initialized).length, 1);
    assert.equal(results.filter((result) => result.accepted).length, 1);
  } finally { rmSync(raceDirectory, { recursive: true, force: true }); }
});

test("concurrent setup requests with the bootstrap token have one winner", () => {
  const raceDirectory = mkdtempSync(join(tmpdir(), "rubidium-setup-route-race-"));
  const code = `
    const session = await import('./app/api/session/route.ts');
    const request = (password) => new Request('http://localhost:3000/api/session', { method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'setup', password, setupToken: 'route-race-bootstrap-token-secret-2030' }) });
    const responses = await Promise.all([session.POST(request('first-route-racing-password-2030')), session.POST(request('second-route-racing-password-2030'))]);
    console.log(JSON.stringify(responses.map((response) => response.status).sort()));
  `;
  try {
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
      cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: raceDirectory, RUBIDIUM_PASSWORD: "", RUBIDIUM_SETUP_TOKEN: "route-race-bootstrap-token-secret-2030", RUBIDIUM_ALLOW_SETUP: "", RUBIDIUM_SESSION_SECRET: "rubidium-setup-route-race-session" }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), [200, 409]);
  } finally { rmSync(raceDirectory, { recursive: true, force: true }); }
});

test("inactive setup tokens do not block configured password login or sessions", () => {
  const password = "inactive-bootstrap-password-2030";
  const results = ["environment", "persisted"].map((kind) => {
    const code = `
      const auth = await import('./lib/auth.ts');
      const session = await import('./app/api/session/route.ts');
      ${kind === "persisted" ? `auth.initializePassword(${JSON.stringify(password)});` : ""}
      process.env.RUBIDIUM_SETUP_TOKEN = 'short';
      const login = await session.POST(new Request('http://localhost:3000/api/session', {
        method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json' },
        body: JSON.stringify({ password: ${JSON.stringify(password)} }),
      }));
      const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
      const state = await session.GET(new Request('http://localhost:3000/api/session', { headers: { cookie } }));
      console.log(JSON.stringify({ kind: ${JSON.stringify(kind)}, login: login.status, status: state.status, state: await state.json() }));
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", code], {
      cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: join(directory, `inactive-${kind}`),
        RUBIDIUM_PASSWORD: kind === "environment" ? password : "", RUBIDIUM_SETUP_TOKEN: "valid-bootstrap-token-for-setup-2030",
        RUBIDIUM_SESSION_SECRET: "inactive-bootstrap-session-secret",
      }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim());
  });
  assert.deepEqual(results, ["environment", "persisted"].map((kind) => ({ kind, login: 200, status: 200,
    state: { authenticated: true, initialized: true, setupEnabled: false, setupTokenRequired: false },
  })));
});

test("first boot still rejects weak setup token configuration", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", "const auth = await import('./lib/auth.ts'); auth.initializeAuth();"], {
    cwd: process.cwd(), env: { ...process.env, RUBIDIUM_DATA_DIR: join(directory, "weak-bootstrap"), RUBIDIUM_PASSWORD: "",
      RUBIDIUM_SETUP_TOKEN: "short", RUBIDIUM_SESSION_SECRET: "weak-bootstrap-session-secret",
    }, encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RUBIDIUM_SETUP_TOKEN must be 32-300 characters/);
});
