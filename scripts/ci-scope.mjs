import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rules = [
  [/^lib\/auth\.ts$|^app\/api\/session\//, ["auth", "api", "mcp"]],
  [/^lib\/(?:auth|db\/login-throttle)\.ts$|^app\/api\/(?:session|security)\//, ["login-throttle"]],
  [/^app\/api\/session\//, ["setup"]],
  [/^lib\/(?:auth|db\/security)\.ts$/, ["setup", "password-reset"]],
  [/^lib\/password-override\.(?:mjs|d\.mts)$/, ["auth", "setup", "password-reset"]],
  [/^lib\/environment\.(?:mjs|d\.mts)$/, ["environment"]],
  [/^lib\/endpoint-identity\.(?:mjs|d\.mts)$/, ["bark", "ntfy", "scheduler", "workflow", "backend-review", "beta-notification", "data-tools", "artifact"]],
  [/^lib\/storage-format\.(?:mjs|d\.mts)$/, ["db-init", "persistence", "data-transfer", "data-tools", "password-reset", "beta-storage"]],
  [/^lib\/(errors|storage)\.ts$/, ["auth", "bark", "db-init", "scheduler", "workflow", "api", "persistence", "shutdown"]],
  [/^lib\/(ui|resource)\.ts$|^components\/use-resource\.ts$/, ["ui"]],
  [/^lib\/(i18n|locale-server|password-policy)\.ts$/, ["i18n", "ui", "auth"]],
  [/^lib\/locales\/[^/]+\.json$/, ["i18n"]],
  [/^lib\/password-policy\.ts$/, ["password-policy", "data-transfer", "setup", "password-reset"]],
  [/^lib\/task-draft\.ts$/, ["task-draft"]],
  [/^app\/(?!api\/)|^components\//, ["ui"]],
  [/^lib\/bark\.ts$|^app\/api\/channels\/[^/]+\/test\//, ["bark", "ntfy", "scheduler", "workflow", "beta-notification"]],
  [/^lib\/(ntfy|notification)\.ts$/, ["bark", "ntfy", "scheduler", "api", "mcp", "beta-notification"]],
  [/^lib\/(bark|ntfy|contracts)\.ts$/, ["backend-review"]],
  [/^lib\/contracts\.ts$/, ["ntfy", "validation", "data-transfer"]],
  [/^lib\/cron\.ts$/, ["cron", "cron-review", "validation", "scheduler", "workflow", "api", "persistence"]],
  [/^lib\/db(?:\.ts|\/)/, ["auth", "db-init", "scheduler", "workflow", "api", "persistence", "shutdown", "data-tools", "data-transfer", "repairs", "backend-review", "mcp", "beta-notification"]],
  [/^lib\/types\.ts$/, ["bark", "ntfy", "cron", "cron-review", "validation", "scheduler", "workflow", "api", "ui", "data-tools", "repairs", "db-init", "persistence", "backend-review", "beta-notification"]],
  [/^lib\/(contracts|logging)\.ts$/, ["http", "api", "ui", "auth", "repairs"]],
  [/^lib\/(errors|logging)\.ts$/, ["logging"]],
  [/^lib\/validation\.ts$/, ["validation", "api", "workflow"]],
  [/^app\/api\/mcp\//, ["mcp"]],
  [/^lib\/http\.ts$|^app\/api\//, ["http", "api"]],
  [/^lib\/(?:ui|http|db\/deliveries)\.ts$|^app\/api\/deliveries\//, ["delivery-errors"]],
  [/^lib\/http\.ts$/, ["mcp"]],
  [/^lib\/scheduler\.ts$|^instrumentation\.ts$/, ["scheduler", "workflow", "persistence", "shutdown", "repairs", "ntfy", "backend-review", "beta-notification"]],
  [/^app\/api\/health\/|^lib\/scheduler\.ts$|^instrumentation\.ts$/, ["api"]],
  [/^scripts\/ci-scope\.mjs$|^\.github\/workflows\/ci\.yml$/, ["ci-scope", "release"]],
  [/^scripts\/licensed-ci-policy\.mjs$|^\.github\/workflows\/ci\.yml$/, ["licensed-ci"]],
  [/^scripts\/release-guard\.mjs$|^\.github\/workflows\/release(?:-candidate)?\.yml$/, ["release", "ci-scope"]],
  [/^scripts\/generate-third-party-notices\.mjs$|^THIRD_PARTY_NOTICES\.md$/, ["release"]],
  [/^scripts\/data-tools\.mjs$|^tests\/encrypted-backup-cases\.mjs$/, ["data-tools"]],
  [/^Dockerfile$|^scripts\/data-tools\.mjs$/, ["artifact"]],
  [/^scripts\/password-reset\.mjs$|^app\/api\/security\//, ["password-reset"]],
  [/^lib\/data-transfer\.ts$|^app\/api\/data\/|^tests\/data-transfer\.test\.ts$/, ["data-transfer"]],
  [/^scripts\/(runtime-paths|build-preflight)\.mjs$/, ["data-tools", "artifact", "shutdown", "db-init"]],
  [/^scripts\/runtime-paths\.mjs$/, ["password-reset", "environment"]],
  [/^scripts\/start-server\.mjs$/, ["scheduler", "workflow", "persistence", "shutdown"]],
  [/^scripts\/browser-server\.mjs$/, ["shutdown"]],
  [/^scripts\/verify-standalone\.mjs$|^next\.config\.ts$/, ["artifact"]],
  [/^package\.json$|^pnpm-lock\.yaml$|^pnpm-workspace\.yaml$/, ["auth", "bark", "cron", "validation", "http", "ui", "db-init", "scheduler", "workflow", "api", "persistence", "release", "data-tools", "shutdown"]],
];

const browserRules = [
  [/^lib\/auth\.ts$|^app\/api\/session\//, ["setup", "logout"]],
  [/^app\/api\/(?:overview|upcoming)\//, ["workspace", "scheduling-contracts"]],
  [/^app\/api\/(?:overview|upcoming|tasks\/\[id\])\/route\.ts$|^app\/page\.tsx$|^components\/(?:agenda-details|reminder-details|workspace|workspace-context)\.tsx$|^lib\/(?:contracts|types|ui)\.ts$/, ["agenda-contracts", "workspace"]],
  [/^app\/(?:api\/)?tasks\/|^components\/(?:task-editor|calendar-field|time-zone-picker|use-unsaved|unsaved-navigation-dialog)\.tsx?$/, ["workspace", "scheduling-contracts"]],
  [/^components\/tasks(?:\/|$)/, ["workspace", "scheduling-contracts", "rebuild-e2e"]],
  [/^components\/task-editor\//, ["workspace", "scheduling-contracts", "rebuild-e2e"]],
  [/^components\/use-unsaved\.tsx$/, ["history-contracts"]],
  [/^app\/(?:api\/)?deliveries\//, ["workspace", "history-contracts"]],
  [/^app\/api\/data\/|^lib\/data-transfer\.ts$|^components\/data-transfer\.tsx$/, ["data-transfer"]],
  [/^app\/api\/(?:channels|settings)\/|^components\/channel-manager\.tsx$/, ["channels", "history-contracts"]],
  [/^app\/(?:api\/)?settings\//, ["settings-save-isolation"]],
  [/^lib\/db(?:\.ts|\/settings\.ts)$/, ["settings-save-isolation"]],
  [/^lib\/db(?:\.ts|\/(?:dashboard|deliveries)\.ts)$/, ["workspace"]],
  [/^app\/api\/security\/|^components\/security-manager\.tsx$/, ["security"]],
  [/^app\/settings\//, ["channels", "security", "data-transfer", "history-contracts"]],
  [/^app\/(?:layout\.tsx$|(?:tasks|deliveries|settings)\/layout\.tsx$)/, ["title", "workspace"]],
  [/^lib\/(?:contracts|types)\.ts$/, ["workspace", "channels", "security", "data-transfer", "scheduling-contracts", "history-contracts"]],
  [/^lib\/ui\.ts$/, ["workspace", "record-filter", "scheduling-contracts", "history-contracts"]],
  [/^lib\/resource\.ts$|^components\/use-resource\.ts$/, ["workspace", "record-filter"]],
  [/^lib\/(?:i18n|locale-server)\.ts$|^lib\/locales\/|^components\/(?:locale-provider|language-switcher)\.tsx$/, ["i18n"]],
  [/^components\/(?:record-list|selection|pagination|floating-scrollbar)\.tsx$/, ["toolbar", "record-filter", "responsive", "floating-scrollbar"]],
  [/^components\/(?:app-shell|brand)\.tsx$/, ["workspace", "responsive", "title", "logout", "source-link", "api-mcp-links"]],
  [/^components\/theme-provider\.tsx$/, ["theme"]],
  [/^app\/globals\.css$/, ["responsive", "theme", "toolbar"]],
  [/^app\/icon\./, ["favicon"]],
  [/^app\/page\.tsx$/, ["workspace", "title"]],
  [/^(?:proxy|next\.config|playwright\.config)\.ts$|^scripts\/browser-server\.mjs$|^package\.json$|^pnpm-lock\.yaml$/, ["workspace", "setup", "responsive"]],
];

/** Select browser owners explicitly; unknown UI components get the workspace integration check. */
export function selectBrowserTests(files) {
  const tests = new Set();
  for (const file of files) {
    if (/^tests\/browser\/[^/]+\.spec\.ts$/.test(file)) tests.add(file);
    const owners = browserRules.filter(([pattern]) => pattern.test(file));
    for (const [, names] of owners) names.forEach((name) => tests.add(`tests/browser/${name}.spec.ts`));
    if (!owners.length && /^(?:app\/(?!api\/)|components\/)/.test(file)) tests.add("tests/browser/workspace.spec.ts");
  }
  return [...tests].sort();
}

/** Select owning test modules and integration checks; never default to a global suite. */
export function selectChecks(files) {
  const tests = new Set();
  for (const file of files) {
    if (/^lib\//.test(file) && !rules.some(([pattern]) => pattern.test(file))) {
      for (const name of ["api", "scheduler", "workflow", "persistence", "repairs"]) tests.add(`tests/${name}.test.ts`);
    }
    for (const [pattern, names] of rules) {
      if (pattern.test(file)) names.forEach((name) => tests.add(`tests/${name}.test.${["artifact", "ci-scope", "release", "data-tools", "shutdown", "licensed-ci"].includes(name) ? "mjs" : "ts"}`));
    }
    if (/^tests\/[^/]+\.test\.(ts|mjs)$/.test(file)) tests.add(file);
  }
  const source = files.some((file) => /^(app\/|components\/|lib\/|scripts\/(build-preflight|setup-heroui|runtime-paths|verify-standalone)\.mjs$|(?:instrumentation|proxy|next\.config)\.ts$|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|tsconfig\.json$|postcss\.config\.mjs$|eslint\.config\.mjs$)/.test(file));
  const container = files.some((file) => /^(Dockerfile$|\.dockerignore$|docker-compose(?:\.ghcr)?\.yml$|scripts\/(build-preflight|setup-heroui|container-smoke|runtime-paths|verify-standalone|start-server|data-tools|password-reset)\.mjs$|(?:instrumentation|proxy|next\.config)\.ts$|lib\/(?:environment|password-override|storage-format|endpoint-identity)\.(?:mjs|d\.mts)$|lib\/db\/|lib\/(auth|bark|contracts|cron|db|errors|http|logging|scheduler|storage|types|validation)\.ts$|app\/api\/|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$)/.test(file));
  const browser = selectBrowserTests(files).length > 0;
  const audit = files.some((file) => /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.cjs|scripts\/(?:ci-scope|setup-heroui)\.mjs|\.github\/workflows\/(?:ci|release|release-candidate)\.yml)$/.test(file));
  return { tests: [...tests].sort(), source, container, browser, ...(audit ? { audit: true } : {}) };
}

export function resolveDiffBase(baseInput, head, event, git) {
  const initialPush = /^0+$/.test(baseInput);
  let base = initialPush ? "origin/main" : baseInput;
  let useMergeBase = initialPush || event === "pull_request" || event === "merge_group";
  const resolves = (revision) => {
    try { git("rev-parse", "--verify", `${revision}^{commit}`); return true; }
    catch { return false; }
  };
  if (!resolves(base)) {
    throw new Error(`Diff baseline ${base} is unavailable`);
  }
  const diffBase = useMergeBase ? git("merge-base", base, head) : base;
  if (initialPush && diffBase === head) throw new Error("Initial push has no distinct trusted baseline; refusing an empty check selection");
  return diffBase;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const [baseInput, head, event] = process.argv.slice(2);
  if (!head || !baseInput) throw new Error("A concrete base and head are required");
  git("rev-parse", "--verify", `${head}^{commit}`);
  const base = resolveDiffBase(baseInput, head, event, git);
  const files = git("diff", "--name-only", "--no-renames", "-z", base, head).split("\0").filter(Boolean);
  const checks = selectChecks(files);
  // Deleted test modules still affect owners but cannot be executed themselves.
  const tree = new Set(git("ls-tree", "-r", "--name-only", head).split("\n"));
  checks.tests = checks.tests.filter((file) => tree.has(file));
  checks.browserTests = selectBrowserTests(files).filter((file) => tree.has(file));
  checks.browser = checks.browserTests.length > 0;
  console.log(JSON.stringify({ base, head, files, ...checks }, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `tests=${JSON.stringify(checks.tests)}\nsource=${checks.source}\ncontainer=${checks.container}\nbrowser=${checks.browser}\nbrowser_tests=${JSON.stringify(checks.browserTests)}\naudit=${checks.audit === true}\n`);
  }
}
