import assert from "node:assert/strict";
import { test } from "node:test";
import { assertCurrentPullRequest, assertLicensedCandidate } from "../scripts/licensed-ci-policy.mjs";

const repository = { full_name: "Proj-Elements/Rubidium" };
const candidateSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const headSha = "c".repeat(40);
const context = { repository: repository.full_name, sha: candidateSha, checkoutSha: candidateSha };
const pullContext = { ...context, eventName: "pull_request", ref: "refs/pull/7/merge", refProtected: false };
const pullEvent = {
  repository, number: 7, action: "synchronize",
  pull_request: {
    state: "open", draft: false, merge_commit_sha: candidateSha,
    head: { repo: repository, sha: headSha }, base: { repo: repository, ref: "main", sha: baseSha },
  },
};

test("licensed candidates use the exact merge tree of an open same-repository PR", () => {
  assert.equal(assertLicensedCandidate(pullContext, pullEvent), "reviewed-repository-pull-request");
  for (const updates of [{ checkoutSha: headSha }, { sha: headSha, checkoutSha: headSha }, { ref: "refs/heads/main" }, { repository: "fork/Rubidium" }]) {
    assert.throws(() => assertLicensedCandidate({ ...pullContext, ...updates }, pullEvent));
  }
  for (const updates of [
    { head: { repo: { full_name: "fork/Rubidium" }, sha: headSha } }, { draft: true }, { state: "closed" },
    { base: { repo: repository, ref: "other", sha: baseSha } }, { merge_commit_sha: headSha },
    { head: { repo: repository, sha: "invalid" } },
  ]) assert.throws(() => assertLicensedCandidate(pullContext, { ...pullEvent, pull_request: { ...pullEvent.pull_request, ...updates } }));
  assert.throws(() => assertLicensedCandidate(pullContext, { ...pullEvent, repository: { full_name: "fork/Rubidium" } }));
});

test("licensed main pushes require protection and matching event identity", () => {
  const pushContext = { ...context, eventName: "push", ref: "refs/heads/main", refProtected: true };
  const pushEvent = { repository, ref: pushContext.ref, after: candidateSha, deleted: false };
  assert.equal(assertLicensedCandidate(pushContext, pushEvent), "protected-main");
  for (const updates of [{ refProtected: false }, { eventName: "workflow_dispatch" }, { ref: "refs/heads/codex/task" }, { eventName: "pull_request_target" }]) {
    assert.throws(() => assertLicensedCandidate({ ...pushContext, ...updates }, pushEvent));
  }
  assert.throws(() => assertLicensedCandidate(pushContext, { ...pushEvent, after: headSha }));
  assert.throws(() => assertLicensedCandidate(pushContext, { ...pushEvent, deleted: true }));
});

test("licensed merge groups stay rejected without member provenance verification", () => {
  const queueContext = { ...context, eventName: "merge_group", ref: "refs/heads/gh-readonly-queue/main/pr-7-test" };
  const queueEvent = { repository, action: "checks_requested", merge_group: {
    base_ref: "refs/heads/main", base_sha: baseSha, head_sha: candidateSha, head_ref: queueContext.ref,
  } };
  assert.throws(() => assertLicensedCandidate(queueContext, queueEvent));
  for (const updates of [{ base_ref: "refs/heads/other" }, { head_sha: headSha }, { head_ref: "refs/heads/codex/task" }, { base_sha: "invalid" }]) {
    assert.throws(() => assertLicensedCandidate(queueContext, { ...queueEvent, merge_group: { ...queueEvent.merge_group, ...updates } }));
  }
  assert.throws(() => assertLicensedCandidate(queueContext, { ...queueEvent, action: "destroyed" }));
});

test("licensed PR validation rejects live closure, draft, retargeting and newer commits", () => {
  const current = { ...pullEvent.pull_request, number: pullEvent.number };
  assert.doesNotThrow(() => assertCurrentPullRequest(pullContext, pullEvent, current));
  for (const updates of [
    { state: "closed" }, { draft: true }, { number: 8 }, { merge_commit_sha: null },
    { head: { repo: repository, sha: "d".repeat(40) } },
    { base: { repo: repository, ref: "main", sha: "e".repeat(40) } },
    { base: { repo: repository, ref: "other", sha: baseSha } },
    { head: { repo: { full_name: "fork/Rubidium" }, sha: headSha } },
  ]) assert.throws(() => assertCurrentPullRequest(pullContext, pullEvent, { ...current, ...updates }));
});
