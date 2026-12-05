import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const script = resolve("scripts/verify-standalone.mjs");

function check(files) {
  const directory = mkdtempSync(join(tmpdir(), "barker-artifact-"));
  try {
    const root = join(directory, ".next/standalone");
    mkdirSync(join(root, "data"), { recursive: true });
    for (const file of files) writeFileSync(join(root, file), "synthetic fixture");
    return spawnSync(process.execPath, [script], { cwd: directory, encoding: "utf8" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("standalone verification accepts runtime code without private state", () => {
  assert.equal(check(["server.js"]).status, 0);
});

test("standalone verification rejects databases, WAL, keys and environment files", () => {
  for (const file of ["data/rubidium.sqlite", "data/rubidium.sqlite-wal", "data/rubidium.sqlite.bak", "data/barker.sqlite", "data/barker.sqlite-wal", "data/barker.sqlite.bak", "data/access-password.txt", "data/session-secret.txt", ".env", ".env.local", ".envrc"]) {
    const result = check([file]);
    assert.equal(result.status, 1, file);
    assert.match(result.stderr, /Runtime data must not be included/);
  }
});

test("runner-packaged data commands load all runtime helper dependencies", () => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-runner-commands-"));
  try {
    const runner = readFileSync("Dockerfile", "utf8").split("FROM base AS runner")[1];
    assert.ok(runner);
    const copies = runner.matchAll(/^COPY --from=builder --chown=nextjs:nodejs \/app\/((?:lib|scripts)\/\S+\.mjs) (\.\/(?:lib|scripts)\/\S+\.mjs)$/gm);
    for (const [, source, destination] of copies) {
      const target = join(directory, destination);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", "await import('./scripts/data-tools.mjs'); await import('./scripts/password-reset.mjs');"], {
      cwd: directory, encoding: "utf8", timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
