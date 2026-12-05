import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse, parseAllDocuments } from "yaml";
import { parseVersion, platformTag, releasePlan, registryTags } from "../scripts/release-guard.mjs";

const sha = "a".repeat(40);

test("release plans refuse immutable tag reuse and parse strict SemVer", () => {
  assert.throws(() => parseVersion("01.2.3"), /Invalid SemVer/);
  assert.throws(() => parseVersion("1.2.3-01"), /Invalid SemVer/);
  assert.equal(parseVersion("1.2.3-rc.1+linux.20261112").build, "linux.20261112");
  assert.throws(() => releasePlan("owner/repo", "1.2.3+linux", sha, []), /build metadata/);
  assert.throws(() => releasePlan("owner/repo", "1.2.3", sha, ["1.2.3"]), /immutable/);
  assert.throws(() => releasePlan("owner/repo", "1.2.3", sha, [`sha-${sha}`]), /immutable/);
  assert.equal(platformTag("1.2.3-rc.1", sha, "amd64"), `sha-${sha}-1.2.3-rc.1-amd64`);
  assert.throws(() => platformTag("1.2.3", sha, "riscv64"), /platform release identity/);
});

test("older stable releases cannot move latest backward", () => {
  const plan = releasePlan("owner/repo", "1.2.3", sha, ["1.3.0", "1.2.4", "2.0.0"]);
  assert.equal(plan.channels.includes("latest"), false);
  assert.equal(plan.channels.includes("1.2"), false);
  assert.deepEqual(plan.channels, ["1.2.3", `sha-${sha}`]);
});

test("prereleases publish immutable tags without stable channels", () => {
  const plan = releasePlan("owner/repo", "2.0.0-alpha", sha, ["1.2.1"]);
  assert.deepEqual(plan.channels, ["2.0.0-alpha", `sha-${sha}`]);
  assert.equal(plan.image, "ghcr.io/owner/repo");
});

test("registry pagination follows only same-origin expected next links", async () => {
  const urls = [];
  const fetcher = async (input) => {
    urls.push(String(input));
    if (String(input).includes("/token")) return Response.json({ token: "read-token" });
    if (urls.length === 2) return Response.json({ tags: ["1.0.0"] }, { headers: { link: '<https://ghcr.io/v2/owner/repo/tags/list?n=100&last=1.0.0>; rel="next"' } });
    return Response.json({ tags: ["1.1.0"] });
  };
  assert.deepEqual(await registryTags("owner/repo", "user", "token", fetcher), ["1.0.0", "1.1.0"]);
  assert.equal(urls.length, 3);
  await assert.rejects(registryTags("owner/repo", "user", "token", async (input) => String(input).includes("/token")
    ? Response.json({ token: "read-token" })
    : Response.json({ tags: [] }, { headers: { link: '<https://evil.test/list>; rel="next"' } })), /Unexpected registry/);
});

test("release and CI workflow YAML parse with the expected publication gates", () => {
  const release = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const candidate = parse(readFileSync(".github/workflows/release-candidate.yml", "utf8"));
  const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  assert.equal(release.jobs.image.if, "github.event_name == 'push' && github.ref_type == 'tag' && github.event.created && startsWith(github.ref, 'refs/tags/v')");
  assert.match(release.jobs.image.steps.find((step) => step.id === "publish").run, /sha-\$GITHUB_SHA-\$VERSION-\$architecture/);
  assert.match(release.jobs.verify.steps.find((step) => step.name === "Verify version syntax and package agreement").run, /git cat-file -t/);
  const versionCheck = release.jobs.verify.steps.find((step) => step.name === "Verify version syntax and package agreement").run;
  assert.ok(versionCheck.includes('git fetch --no-tags origin "refs/tags/$RELEASE_NAME:refs/verification/release-tag"'));
  assert.ok(versionCheck.includes("refs/verification/release-tag^{commit}"));
  assert.match(versionCheck, /git merge-base --is-ancestor "\$tag_commit" refs\/remotes\/origin\/main/);
  assert.equal(ci.concurrency["cancel-in-progress"], "${{ github.event_name == 'pull_request' }}");
  assert.equal(ci.concurrency.group, "${{ github.workflow }}-${{ github.event_name }}-${{ github.event.pull_request.number || github.ref }}-${{ github.event.pull_request.number && 'pr' || github.sha }}");
  const scope = ci.jobs.scope.steps.find((step) => step.id === "select");
  assert.equal(scope.env.HEAD, "${{ github.sha }}");
  assert.deepEqual(candidate.permissions, { contents: "read" });
  assert.equal(candidate.jobs.container.needs, "audit");
  assert.equal(candidate.jobs.container.environment, "licensed-build");
  assert.match(candidate.jobs.container.if, /github\.ref_protected/);
  assert.match(candidate.jobs.audit.steps.find((step) => step.name === "Audit all and production dependencies").run, /pnpm audit --prod --audit-level low/);
  assert.doesNotMatch(JSON.stringify(candidate.jobs.audit), /HEROUI_KEY|secrets\./);
  assert.match(candidate.jobs.container.steps.find((step) => step.name === "Build and smoke each candidate platform").run, /for architecture in amd64 arm64/);
  assert.match(candidate.jobs.container.steps.find((step) => step.name === "Build and smoke each candidate platform").run, /container-smoke\.mjs/);
  assert.match(candidate.jobs.container.steps.find((step) => step.name === "Build and smoke each candidate platform").run, /--secret id=HEROUI_KEY,env=HEROUI_KEY/);
  assert.doesNotMatch(candidate.jobs.container.steps.find((step) => step.name === "Build and smoke each candidate platform").run, /docker (?:login|push)\b/);
  const steps = release.jobs.image.steps;
  assert.equal(JSON.parse(readFileSync("package.json", "utf8")).license, "AGPL-3.0-only");
  assert.match(steps.find((step) => step.name === "Build and smoke each candidate platform").run, /org\.opencontainers\.image\.licenses=AGPL-3\.0-only/);
  assert.match(steps.find((step) => step.id === "publish").run, /org\.opencontainers\.image\.licenses=AGPL-3\.0-only/);
  assert.match(readFileSync("Dockerfile", "utf8"), /\/app\/LICENSE \/app\/THIRD_PARTY_NOTICES\.md/);
  assert.equal(release.concurrency, undefined);
  assert.deepEqual(release.jobs.image.concurrency, { group: "release-publication", "cancel-in-progress": false });
  assert.ok(steps.findIndex((step) => step.name === "Promote tested digest to stable channels") > steps.findIndex((step) => step.name === "Pull and verify published digest on each platform"));
  assert.doesNotMatch(steps.find((step) => step.id === "publish").run, /JSON.parse\(process.env.CHANNELS\)/);
  for (const step of [steps.find((step) => step.id === "publish"), steps.find((step) => step.name === "Promote tested digest to stable channels")]) {
    assert.match(step.run, /--format '\{\{json \.Manifest\.Digest\}\}' \|\s+jq -er/);
  }
  assert.equal(ci.jobs["licensed-checks"].steps.some((step) => step.name === "Check affected browser interactions"), true);
  assert.equal(ci.jobs["licensed-checks"].environment, "licensed-build");
  assert.match(ci.jobs["licensed-checks"].if, /github\.repository == 'Proj-Elements\/Rubidium'/);
  assert.match(ci.jobs["licensed-checks"].if, /github\.ref_protected/);
  assert.match(ci.jobs["licensed-checks"].steps.find((step) => step.name === "Check affected browser interactions").run, /\['exec', 'playwright', 'test', \.\.\.tests\]/);
  assert.match(ci.jobs.checks.steps[0].run, /UNVERIFIED/);
  assert.match(ci.jobs.checks.steps[0].run, /AFFECTED_RESULT/);
  for (const name of ["scope", "affected-checks", "audit", "checks"]) {
    assert.doesNotMatch(JSON.stringify(ci.jobs[name]), /HEROUI_KEY|secrets\./, `${name} must be secret-free`);
  }
  assert.match(ci.jobs.audit.steps.find((step) => step.name === "Audit all and production dependencies").run, /pnpm audit --prod --audit-level low/);
  assert.deepEqual(release.jobs.verify.needs, ["audit", "event-guard"]);
  assert.equal(release.jobs.verify.environment, "licensed-build");
  assert.equal(release.jobs.image.environment, "licensed-build");
  assert.match(release.jobs.verify.if, /github\.ref_protected/);
  assert.match(release.jobs.verify.if, /github\.event_name == 'workflow_dispatch'/);
  assert.match(release.jobs.audit.steps.find((step) => step.name === "Audit all and production dependencies").run, /pnpm audit --audit-level low/);
  assert.doesNotMatch(JSON.stringify(release.jobs.audit), /HEROUI_KEY|secrets\./);
  assert.equal(release.jobs.audit["timeout-minutes"] > 0, true);
  for (const workflow of [ci, release, candidate]) {
    for (const job of Object.values(workflow.jobs)) {
      assert.ok(job["timeout-minutes"] > 0);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
        if (step.run) {
          const syntax = spawnSync("bash", ["-n"], { input: step.run, encoding: "utf8" });
          assert.equal(syntax.status, 0, `${step.name ?? step.run}: ${syntax.stderr}`);
        }
        if (step.run === "pnpm test") assert.equal(step.if, "github.event_name == 'push' && github.ref_type == 'tag' && github.event.created");
      }
    }
  }
});

test("candidate gate fails closed for unavailable, skipped, failed and cancelled checks", () => {
  const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  assert.equal(ci.jobs.checks.if, "always()");
  assert.deepEqual(ci.jobs.checks.needs, ["scope", "affected-checks", "audit", "licensed-checks"]);
  const gate = ci.jobs.checks.steps[0].run;
  const directory = mkdtempSync(join(tmpdir(), "rubidium-ci-gate-"));
  const base = {
    ...process.env, GITHUB_STEP_SUMMARY: join(directory, "summary"),
    SCOPE_RESULT: "success", AFFECTED_RESULT: "skipped", AUDIT_RESULT: "skipped", LICENSED_RESULT: "skipped",
    TESTS: "[]", SOURCE: "false", CONTAINER: "false", BROWSER: "false", AUDIT: "false",
  };
  const run = (overrides = {}) => spawnSync("bash", ["-e", "-c", gate], { encoding: "utf8", env: { ...base, ...overrides } });
  try {
    assert.equal(run().status, 0, "documentation-only checks");
    assert.equal(run({ TESTS: '["tests/release.test.mjs"]', AFFECTED_RESULT: "success", AUDIT: "true", AUDIT_RESULT: "success" }).status, 0);
    const application = { TESTS: '["tests/ui.test.ts"]', AFFECTED_RESULT: "success", SOURCE: "true", BROWSER: "true", LICENSED_RESULT: "success" };
    assert.equal(run(application).status, 0, "verified licensed candidate");
    for (const result of ["skipped", "failure", "cancelled", ""]) {
      const unverified = run({ ...application, LICENSED_RESULT: result });
      assert.notEqual(unverified.status, 0, result);
      assert.match(unverified.stdout, /UNVERIFIED/);
      assert.notEqual(run({ AUDIT: "true", AUDIT_RESULT: result }).status, 0, `audit ${result}`);
      assert.notEqual(run({ TESTS: '["tests/api.test.ts"]', AFFECTED_RESULT: result }).status, 0, `tests ${result}`);
    }
    for (const invalid of [{ SOURCE: "" }, { AUDIT: "invalid" }, { TESTS: "null" }, { TESTS: "{}" }, { TESTS: "[1]" }, { SCOPE_RESULT: "failure" }]) {
      assert.notEqual(run(invalid).status, 0, JSON.stringify(invalid));
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("public jobs never receive licensed artifacts or cached dependencies", () => {
  const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  for (const name of ["scope", "affected-checks", "audit", "checks"]) {
    const job = ci.jobs[name];
    assert.equal(job.environment, undefined, name);
    assert.doesNotMatch(JSON.stringify(job), /secrets\.|ui:setup|download-artifact|actions\/cache/);
    for (const step of job.steps) {
      assert.equal(step.with?.cache, undefined, name);
      if (step.uses?.startsWith("actions/checkout@")) assert.equal(step.with["persist-credentials"], false, name);
      if (step.run?.startsWith("pnpm install")) assert.match(step.run, /--frozen-lockfile --ignore-scripts$/);
    }
  }
  const condition = ci.jobs["licensed-checks"].if;
  for (const fragment of ["github.repository == 'Proj-Elements/Rubidium'", "github.event_name == 'push'", "github.ref == 'refs/heads/main'", "github.ref_protected"]) {
    assert.ok(condition.includes(fragment), fragment);
  }
  assert.ok(condition.includes("github.event.pull_request.head.repo.full_name == github.repository"));
  assert.ok(condition.includes("github.event.pull_request.base.ref == 'main'"));
  assert.ok(condition.includes("!github.event.pull_request.draft"));
  assert.doesNotMatch(condition, /github\.event_name == 'merge_group'/);
  const licensed = ci.jobs["licensed-checks"];
  assert.equal(licensed.environment, "licensed-build");
  assert.deepEqual(licensed.permissions, { contents: "read", "pull-requests": "read" });
  assert.equal(licensed.steps[0].with.ref, "${{ github.sha }}");
  const identityStep = licensed.steps.findIndex((step) => step.run === "node scripts/licensed-ci-policy.mjs");
  assert.ok(identityStep > 0);
  assert.ok(identityStep < licensed.steps.findIndex((step) => step.name === "Install locked dependencies"));
  assert.doesNotMatch(JSON.stringify(licensed), /actions\/cache|upload-artifact|download-artifact/);
  assert.equal(ci.on.pull_request.types.includes("ready_for_review"), true);
  assert.equal(ci.on.pull_request_target, undefined);
  assert.equal(ci.on.workflow_run, undefined);
});

test("audit gates reject advisory and registry failures without license setup", () => {
  const directory = mkdtempSync(join(tmpdir(), "rubidium-audit-gate-"));
  const log = join(directory, "calls");
  writeFileSync(join(directory, "pnpm"), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$AUDIT_CALLS"\ncase "$*" in *--prod*) exit "$PROD_STATUS" ;; *) exit "$FULL_STATUS" ;; esac\n', { mode: 0o700 });
  try {
    for (const path of [".github/workflows/ci.yml", ".github/workflows/release.yml"]) {
      const workflow = parse(readFileSync(path, "utf8"));
      const script = workflow.jobs.audit.steps.find((step) => step.name === "Audit all and production dependencies").run;
      assert.doesNotMatch(script, /ignore-registry-errors|ignore-unfixable|\|\|\s*true/);
      const run = (full, production) => {
        writeFileSync(log, "");
        return spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env: {
          ...process.env, PATH: `${directory}:${process.env.PATH}`, AUDIT_CALLS: log,
          FULL_STATUS: String(full), PROD_STATUS: String(production),
        } });
      };
      assert.equal(run(0, 0).status, 0, path);
      assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["audit --audit-level low", "audit --prod --audit-level low"]);
      for (const status of [1, 2]) {
        assert.notEqual(run(status, 0).status, 0, `${path}: full audit failure ${status}`);
        assert.notEqual(run(0, status).status, 0, `${path}: production audit failure ${status}`);
      }
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("manual release guard rejects task and unprotected refs", () => {
  const release = parse(readFileSync(".github/workflows/release.yml", "utf8"));
  const script = release.jobs["event-guard"].steps[0].run;
  const run = (overrides = {}) => spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env: {
    ...process.env, EVENT: "workflow_dispatch", REPOSITORY: "Proj-Elements/Rubidium", REF: "refs/heads/main", REF_TYPE: "branch", REF_PROTECTED: "true", ...overrides,
  } });
  assert.equal(run().status, 0);
  assert.equal(run({ EVENT: "push", REF: "refs/tags/v2.0.1", REF_TYPE: "tag" }).status, 0);
  for (const overrides of [{ REF: "refs/heads/codex/task" }, { REF_PROTECTED: "false" }, { REPOSITORY: "fork/Rubidium" }, { EVENT: "pull_request" }]) {
    assert.notEqual(run(overrides).status, 0, JSON.stringify(overrides));
  }
});

test("transitive archive and process-spawn dependencies are pinned beyond published advisories", () => {
  const workspace = parse(readFileSync("pnpm-workspace.yaml", "utf8"));
  const lock = parseAllDocuments(readFileSync("pnpm-lock.yaml", "utf8"))
    .map((document) => document.toJSON())
    .find((document) => document?.overrides?.["cross-spawn"] === "7.1.1");
  assert.ok(lock);
  assert.equal(workspace.overrides["cross-spawn"], "7.1.1");
  assert.equal(workspace.overrides["heroui-pro>tar"], "8.0.2");
  assert.equal(workspace.overrides["heroui-setup@1.0.4>tar"], "8.0.2");
  assert.equal(workspace.overrides["@typescript-eslint/typescript-estree@8.71.2>minimatch"], "11.0.10");
  assert.ok(lock.packages["cross-spawn@7.1.1"]);
  assert.ok(lock.packages["tar@8.0.2"]);
  assert.ok(lock.packages["minimatch@11.0.10"]);
  const sdk = Object.entries(lock.snapshots).find(([name]) => name.startsWith("@modelcontextprotocol/sdk@1.32.2"))?.[1];
  const pro = Object.entries(lock.snapshots).find(([name]) => name.startsWith("@heroui-pro/react@1.0.0-beta.11"))?.[1];
  const setup = lock.snapshots["heroui-setup@1.0.4"];
  assert.equal(sdk.dependencies["cross-spawn"], "7.1.1");
  assert.equal(pro.dependencies["heroui-pro"], "1.0.0-beta.14");
  assert.equal(setup.dependencies.tar, "8.0.2");
});

test("deployment guides pin the application version and separate image and source installs", () => {
  const version = JSON.parse(readFileSync("package.json", "utf8")).version;
  assert.doesNotThrow(() => parseVersion(version));
  for (const path of ["README.md", "docs/api-mcp.md", "docs/deployment.md"]) {
    assert.match(readFileSync(path, "utf8"), new RegExp(`rubidium:${version}|${version}`), path);
  }
  for (const path of ["README.md", "docs/deployment.md"]) {
    const content = readFileSync(path, "utf8");
    assert.match(content, new RegExp(`docker pull ghcr.io/proj-elements/rubidium:${version}`));
    assert.match(content, /docker run -d --name rubidium/);
    assert.match(content, /docker compose up -d --build/);
    assert.doesNotMatch(content, /docker-compose\.ghcr|RUBIDIUM_IMAGE|docker push/);
    for (const snippet of content.matchAll(/```sh\n([\s\S]*?)\n```/g)) {
      const syntax = spawnSync("bash", ["-n"], { input: snippet[1], encoding: "utf8" });
      assert.equal(syntax.status, 0, `${path}: ${syntax.stderr}`);
    }
  }
  const compose = parse(readFileSync("docker-compose.yml", "utf8"));
  assert.equal(compose.services.rubidium.build.context, ".");
  assert.equal(compose.services.rubidium.image, "rubidium:local");
  assert.equal(compose.services.rubidium.environment.RUBIDIUM_DATA_DIR, "/app/data");
  assert.deepEqual(compose.services.rubidium.volumes, ["${RUBIDIUM_DATA_SOURCE:-rubidium-v2-data}:/app/data"]);
  assert.deepEqual(Object.keys(compose.volumes), ["rubidium-v2-data"]);
  const environment = readFileSync(".env.example", "utf8");
  assert.match(environment, /^RUBIDIUM_DATA_SOURCE=rubidium-v2-data$/m);
  assert.doesNotMatch(environment, /RUBIDIUM_IMAGE|docker-compose\.ghcr/);
});

test("third-party notices match pnpm production dependencies and preserve Pro licensing notes", () => {
  const notices = readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
  const pro = JSON.parse(readFileSync("node_modules/@heroui-pro/react/package.json", "utf8"));
  if (pro.license === "UNLICENSED") {
    const result = spawnSync("pnpm", ["licenses", "list", "--prod", "--json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    const rows = Object.entries(JSON.parse(result.stdout)).flatMap(([group, entries]) => entries.map((entry) => {
      const versions = Array.isArray(entry.versions) ? entry.versions.join(", ") : entry.version ?? "unknown";
      const license = entry.name === "@heroui-pro/react" && entry.license === "UNLICENSED" ? "Unknown" : entry.license ?? group;
      return `| ${entry.name} | ${versions} | ${license} |`;
    }));
    const recorded = notices.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Package ") && !line.startsWith("| ---"));
    assert.deepEqual(recorded.sort(), rows.sort(), "Public package inventory must match notices apart from the Pro placeholder license metadata");
  } else {
    const check = spawnSync(process.execPath, ["scripts/generate-third-party-notices.mjs", "--check"], { encoding: "utf8" });
    assert.equal(check.status, 0, check.stderr || check.stdout);
  }
  assert.match(notices, /\| @heroui-pro\/react \| 1\.0\.0-beta\.11 \| Unknown \|/);
  assert.match(notices, /\| heroui-pro \| 1\.0\.0-beta\.14 \| UNLICENSED \|/);
  assert.match(notices, /separate HeroUI Pro commercial license/);
});
