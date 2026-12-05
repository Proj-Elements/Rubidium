import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveDiffBase, selectBrowserTests, selectChecks } from "../scripts/ci-scope.mjs";

test("missing push baselines fail closed rather than selecting an empty diff", () => {
  const git = (...args) => {
    if (args[0] === "rev-parse" && args[2] === "head^{commit}") return "head";
    throw new Error("revision unavailable");
  };
  for (const event of ["push", "pull_request", "merge_group"]) {
    assert.throws(() => resolveDiffBase("removed-sha", "head", event, git), /Diff baseline removed-sha is unavailable/);
  }
});

test("initial pushes require a distinct resolved main ancestor", () => {
  const git = (...args) => {
    if (args[0] === "rev-parse") {
      const revision = args[2].replace(/\^\{commit\}$/, "");
      if (new Set(["origin/main", "head"]).has(revision)) return revision;
    }
    if (args[0] === "merge-base") return "ancestor";
    throw new Error("revision unavailable");
  };
  assert.equal(resolveDiffBase("0".repeat(40), "head", "push", git), "ancestor");
  assert.throws(() => resolveDiffBase("0".repeat(40), "head", "push", (...args) => {
    if (args[0] === "rev-parse" && args[2] === "head^{commit}") return "head";
    throw new Error("no main baseline");
  }), /Diff baseline origin\/main is unavailable/);
  assert.throws(() => resolveDiffBase("0".repeat(40), "head", "push", (...args) => {
    if (args[0] === "rev-parse") return args[2];
    if (args[0] === "merge-base") return "head";
    throw new Error("unexpected command");
  }), /no distinct trusted baseline/);
});

test("database changes verify backups and new server modules receive owning checks", () => {
  assert.ok(selectChecks(["lib/db.ts"]).tests.includes("tests/data-tools.test.mjs"));
  assert.ok(selectChecks(["lib/db/core.ts"]).tests.includes("tests/data-transfer.test.ts"));
  assert.ok(selectChecks(["lib/db.ts"]).tests.includes("tests/backend-review.test.ts"));
  assert.ok(selectChecks(["lib/cron.ts"]).tests.includes("tests/cron-review.test.ts"));
  assert.ok(selectChecks(["lib/http.ts"]).tests.includes("tests/mcp.test.ts"));
  assert.deepEqual(selectChecks(["scripts/password-reset.mjs"]).tests, ["tests/password-reset.test.ts"]);
  assert.equal(selectChecks(["scripts/password-reset.mjs"]).container, true);
  assert.ok(selectChecks(["app/api/data/import/route.ts"]).tests.includes("tests/data-transfer.test.ts"));
  assert.ok(selectChecks(["lib/new-module.ts"]).tests.includes("tests/api.test.ts"));
});

test("beta backend regressions remain selected for their source owners", () => {
  for (const file of ["lib/scheduler.ts", "lib/db.ts", "lib/bark.ts", "lib/notification.ts", "lib/types.ts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/beta-notification.test.ts"), file);
  }
  for (const file of ["lib/storage-format.mjs", "lib/storage-format.d.mts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/beta-storage.test.ts"), file);
  }
});

test("environment helper changes run their configuration tests and container smoke", () => {
  assert.deepEqual(selectChecks(["lib/environment.mjs"]), {
    tests: ["tests/environment.test.ts"], source: true, container: true, browser: false,
  });
});

test("endpoint identity changes verify providers, cooldowns, restore and runner packaging", () => {
  for (const file of ["lib/endpoint-identity.mjs", "lib/endpoint-identity.d.mts"]) {
    const selected = selectChecks([file]);
    for (const owner of ["bark.test.ts", "ntfy.test.ts", "scheduler.test.ts", "workflow.test.ts", "backend-review.test.ts", "beta-notification.test.ts", "data-tools.test.mjs", "artifact.test.mjs"]) {
      assert.ok(selected.tests.includes(`tests/${owner}`), `${file} -> ${owner}`);
    }
    assert.equal(selected.source, true, file);
    assert.equal(selected.container, true, file);
  }
  for (const file of ["Dockerfile", "scripts/data-tools.mjs"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/artifact.test.mjs"), file);
  }
});

test("provider and credential changes select their persistence and import regressions", () => {
  for (const file of ["lib/contracts.ts", "lib/ntfy.ts", "lib/bark.ts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/backend-review.test.ts"), file);
  }
  for (const owner of ["ntfy", "validation", "data-transfer"]) {
    assert.ok(selectChecks(["lib/contracts.ts"]).tests.includes(`tests/${owner}.test.ts`), owner);
  }
});

test("password binding changes select auth, setup, reset and container checks", () => {
  for (const file of ["lib/password-override.mjs", "lib/password-override.d.mts"]) {
    assert.deepEqual(selectChecks([file]), {
      tests: ["tests/auth.test.ts", "tests/password-reset.test.ts", "tests/setup.test.ts"], source: true, container: true, browser: false,
    });
  }
  for (const file of ["lib/auth.ts", "lib/db/security.ts", "app/api/security/route.ts"]) assert.ok(selectChecks([file]).tests.includes("tests/password-reset.test.ts"));
});

test("UI-only changes build the app without running backend suites", () => {
  assert.deepEqual(selectChecks(["components/nav.tsx", "app/globals.css"]), { tests: ["tests/ui.test.ts"], source: true, container: false, browser: true });
});

test("scheduler changes select owning workflows and restart tests", () => {
  assert.deepEqual(selectChecks(["lib/scheduler.ts"]), {
    tests: ["tests/api.test.ts", "tests/backend-review.test.ts", "tests/beta-notification.test.ts", "tests/ntfy.test.ts", "tests/persistence.test.ts", "tests/repairs.test.ts", "tests/scheduler.test.ts", "tests/shutdown.test.mjs", "tests/workflow.test.ts"],
    source: true,
    container: true,
    browser: false,
  });
});

test("API changes select contract tests and container smoke", () => {
  const checks = selectChecks(["app/api/tasks/route.ts"]);
  assert.deepEqual(checks.tests, ["tests/api.test.ts", "tests/http.test.ts"]);
  assert.equal(checks.source, true);
  assert.equal(checks.container, true);
});

test("MCP route changes select MCP protocol and permission tests", () => {
  assert.ok(selectChecks(["app/api/mcp/route.ts"]).tests.includes("tests/mcp.test.ts"));
});

test("login budgets, delivery errors and encrypted backup helpers retain owning coverage", () => {
  for (const file of ["lib/auth.ts", "lib/db/login-throttle.ts", "app/api/session/route.ts", "app/api/security/route.ts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/login-throttle.test.ts"), file);
  }
  for (const file of ["lib/ui.ts", "lib/http.ts", "lib/db/deliveries.ts", "app/api/deliveries/[id]/retry/route.ts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/delivery-errors.test.ts"), file);
  }
  assert.deepEqual(selectChecks(["tests/encrypted-backup-cases.mjs"]).tests, ["tests/data-tools.test.mjs"]);
});

test("logger and redaction changes run the structured logging regressions", () => {
  for (const file of ["lib/logging.ts", "lib/errors.ts"]) assert.ok(selectChecks([file]).tests.includes("tests/logging.test.ts"));
});

test("shared types select every importing test owner", () => {
  assert.deepEqual(selectChecks(["lib/types.ts"]), {
    tests: ["tests/api.test.ts", "tests/backend-review.test.ts", "tests/bark.test.ts", "tests/beta-notification.test.ts", "tests/cron-review.test.ts", "tests/cron.test.ts", "tests/data-tools.test.mjs", "tests/db-init.test.ts", "tests/ntfy.test.ts", "tests/persistence.test.ts", "tests/repairs.test.ts", "tests/scheduler.test.ts", "tests/ui.test.ts", "tests/validation.test.ts", "tests/workflow.test.ts"],
    source: true,
    container: true,
    browser: true,
  });
});

test("Ntfy modules select provider and dispatcher tests", () => {
  assert.deepEqual(selectChecks(["lib/ntfy.ts", "lib/notification.ts"]).tests, ["tests/api.test.ts", "tests/backend-review.test.ts", "tests/bark.test.ts", "tests/beta-notification.test.ts", "tests/mcp.test.ts", "tests/ntfy.test.ts", "tests/scheduler.test.ts"]);
});

test("documentation-only changes do not trigger unrelated application checks", () => {
  assert.deepEqual(selectChecks(["README.md", "AGENTS.md"]), { tests: [], source: false, container: false, browser: false });
});

test("release workflow changes trigger release and selector tests", () => {
  assert.deepEqual(selectChecks([".github/workflows/release.yml"]).tests, ["tests/ci-scope.test.mjs", "tests/release.test.mjs"]);
});

test("licensed candidate policy and workflow changes verify candidate boundaries", () => {
  assert.deepEqual(selectChecks(["scripts/licensed-ci-policy.mjs"]).tests, ["tests/licensed-ci.test.mjs"]);
  assert.ok(selectChecks([".github/workflows/ci.yml"]).tests.includes("tests/licensed-ci.test.mjs"));
});

test("release candidates and license notices select their contracts and dependency audit", () => {
  for (const file of [".github/workflows/release-candidate.yml", "scripts/generate-third-party-notices.mjs"]) {
    const selected = selectChecks([file]);
    assert.ok(selected.tests.includes("tests/release.test.mjs"), file);
    if (file.includes("workflow")) assert.ok(selected.tests.includes("tests/ci-scope.test.mjs"), file);
  }
  for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", "scripts/setup-heroui.mjs"]) {
    assert.equal(selectChecks([file]).audit, true, file);
  }
  assert.equal(selectChecks(["docs/contributing.md"]).audit, undefined);
});

test("runtime storage and browser launch changes trigger their end-to-end checks", () => {
  assert.equal(selectChecks(["lib/storage.ts"]).container, true);
  assert.equal(selectChecks(["scripts/browser-server.mjs"]).browser, true);
  assert.deepEqual(selectChecks(["scripts/browser-server.mjs"]).tests, ["tests/shutdown.test.mjs"]);
  const runtime = selectChecks(["scripts/runtime-paths.mjs"]);
  assert.ok(runtime.tests.includes("tests/password-reset.test.ts"));
  assert.ok(runtime.tests.includes("tests/environment.test.ts"));
});

test("build and runtime helpers select production builds and container smoke", () => {
  for (const file of ["scripts/runtime-paths.mjs", "scripts/build-preflight.mjs", "scripts/setup-heroui.mjs", "lib/db/core.ts", "lib/logging.ts"]) {
    const checks = selectChecks([file]);
    assert.equal(checks.source, true, file);
    assert.equal(checks.container, true, file);
  }
  for (const file of ["lib/contracts.ts", "proxy.ts", "next.config.ts"]) {
    const checks = selectChecks([file]);
    assert.equal(checks.container, true, file);
    assert.equal(checks.browser, true, file);
  }
});

test("added tests and CI selector changes are checked directly", () => {
  assert.deepEqual(selectChecks(["tests/cron.test.ts", "scripts/ci-scope.mjs"]).tests, ["tests/ci-scope.test.mjs", "tests/cron.test.ts", "tests/release.test.mjs"]);
});

test("browser selection runs the owning interaction and includes newly added specs", () => {
  assert.deepEqual(selectBrowserTests(["components/data-transfer.tsx"]), ["tests/browser/data-transfer.spec.ts"]);
  assert.deepEqual(selectBrowserTests(["app/api/mcp/route.ts"]), []);
  assert.deepEqual(selectBrowserTests(["tests/browser/new-contract.spec.ts"]), ["tests/browser/new-contract.spec.ts"]);
  assert.deepEqual(selectBrowserTests(["components/new-widget.tsx"]), ["tests/browser/workspace.spec.ts"]);
  assert.deepEqual(selectBrowserTests(["README.md"]), []);
});

test("browser selection covers task and history contracts without unrelated global checks", () => {
  const tasks = selectBrowserTests(["components/task-editor.tsx", "app/api/tasks/preview/route.ts"]);
  assert.ok(tasks.includes("tests/browser/scheduling-contracts.spec.ts"));
  assert.ok(tasks.includes("tests/browser/workspace.spec.ts"));
  assert.equal(tasks.includes("tests/browser/favicon.spec.ts"), false);
  assert.ok(selectBrowserTests(["app/api/deliveries/route.ts"]).includes("tests/browser/history-contracts.spec.ts"));
  for (const route of ["app/api/overview/route.ts", "app/api/upcoming/route.ts"]) {
    assert.deepEqual(selectBrowserTests([route]), ["tests/browser/agenda-contracts.spec.ts", "tests/browser/scheduling-contracts.spec.ts", "tests/browser/workspace.spec.ts"]);
  }
});

test("current settings, history, health and theme owners select dedicated checks", () => {
  for (const file of ["app/settings/page.tsx", "app/api/settings/route.ts"]) {
    assert.ok(selectBrowserTests([file]).includes("tests/browser/settings-save-isolation.spec.ts"), file);
  }
  assert.ok(selectBrowserTests(["components/use-unsaved.tsx"]).includes("tests/browser/history-contracts.spec.ts"));
  assert.ok(selectBrowserTests(["components/theme-provider.tsx"]).includes("tests/browser/theme.spec.ts"));
  const shell = selectBrowserTests(["components/app-shell.tsx"]);
  assert.ok(shell.includes("tests/browser/responsive.spec.ts"));
  assert.ok(shell.includes("tests/browser/logout.spec.ts"));
  for (const file of ["app/api/health/route.ts", "lib/scheduler.ts", "instrumentation.ts"]) {
    assert.ok(selectChecks([file]).tests.includes("tests/api.test.ts"), file);
  }
  for (const file of ["lib/db.ts", "lib/db/dashboard.ts", "lib/db/deliveries.ts"]) {
    assert.ok(selectBrowserTests([file]).includes("tests/browser/workspace.spec.ts"), file);
  }
  assert.ok(selectBrowserTests(["lib/db/settings.ts"]).includes("tests/browser/settings-save-isolation.spec.ts"));
});

test("task component subtrees select all task interaction owners", () => {
  for (const file of ["components/tasks/use-task-actions.ts", "components/tasks/task-confirmation.tsx", "components/tasks/task-collection.tsx", "components/task-editor/fields.tsx"]) {
    const selected = selectBrowserTests([file]);
    for (const owner of ["workspace", "scheduling-contracts", "rebuild-e2e"]) {
      assert.ok(selected.includes(`tests/browser/${owner}.spec.ts`), `${file} -> ${owner}`);
    }
  }
});

test("unit owner mappings cover locales, setup and password policy", () => {
  assert.ok(selectChecks(["lib/locales/en.json"]).tests.includes("tests/i18n.test.ts"));
  assert.ok(selectChecks(["app/api/session/route.ts"]).tests.includes("tests/setup.test.ts"));
  for (const owner of ["tests/password-policy.test.ts", "tests/data-transfer.test.ts"]) {
    assert.ok(selectChecks(["lib/password-policy.ts"]).tests.includes(owner), owner);
  }
});

test("task draft changes select their dedicated conversion tests", () => {
  assert.deepEqual(selectChecks(["lib/task-draft.ts"]).tests, ["tests/task-draft.test.ts"]);
});

test("agenda lookup changes select API and full-agenda interaction checks", () => {
  assert.ok(selectChecks(["app/api/tasks/[id]/route.ts"]).tests.includes("tests/api.test.ts"));
  for (const file of [
    "app/api/tasks/[id]/route.ts", "app/api/overview/route.ts", "app/api/upcoming/route.ts", "app/page.tsx",
    "components/agenda-details.tsx", "components/reminder-details.tsx", "components/workspace.tsx", "components/workspace-context.tsx",
    "lib/contracts.ts", "lib/types.ts", "lib/ui.ts", "tests/browser/agenda-contracts.spec.ts",
  ]) assert.ok(selectBrowserTests([file]).includes("tests/browser/agenda-contracts.spec.ts"), file);
  assert.ok(selectBrowserTests(["components/agenda-details.tsx"]).includes("tests/browser/workspace.spec.ts"));
  for (const file of ["app/api/channels/route.ts", "components/theme-provider.tsx", "README.md"]) {
    assert.equal(selectBrowserTests([file]).includes("tests/browser/agenda-contracts.spec.ts"), false, file);
  }
});

test("storage format boundaries select all runtime and transfer owners", () => {
  const selected = selectChecks(["lib/storage-format.mjs"]);
  assert.deepEqual(selected.tests, ["tests/beta-storage.test.ts", "tests/data-tools.test.mjs", "tests/data-transfer.test.ts", "tests/db-init.test.ts", "tests/password-reset.test.ts", "tests/persistence.test.ts"]);
  assert.equal(selected.container, true);
});
