import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repository = "Proj-Elements/Rubidium";
const validSha = (value) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

export function assertLicensedCandidate(context, event) {
  if (context.repository !== repository || event?.repository?.full_name !== repository
    || !validSha(context.sha) || context.checkoutSha !== context.sha) {
    throw new Error("Licensed checks require the canonical repository and exact checked-out candidate");
  }
  if (context.eventName === "push" && context.ref === "refs/heads/main"
    && event.ref === context.ref && event.after === context.sha && !event.deleted && context.refProtected === true) {
    return "protected-main";
  }
  const pull = event.pull_request;
  if (context.eventName === "pull_request" && Number.isSafeInteger(event.number) && event.number > 0
    && context.ref === `refs/pull/${event.number}/merge` && pull?.state === "open" && pull.draft === false
    && pull.head?.repo?.full_name === repository && pull.base?.repo?.full_name === repository
    && pull.base.ref === "main" && validSha(pull.head.sha) && validSha(pull.base.sha)
    && pull.merge_commit_sha === context.sha) {
    return "reviewed-repository-pull-request";
  }
  throw new Error("Licensed checks reject fork, draft, stale, manual and unsupported candidates");
}

export function assertCurrentPullRequest(context, event, current) {
  if (assertLicensedCandidate(context, event) !== "reviewed-repository-pull-request"
    || current?.number !== event.number || current.state !== "open" || current.draft !== false
    || current.head?.repo?.full_name !== repository || current.base?.repo?.full_name !== repository
    || current.base.ref !== "main" || current.head.sha !== event.pull_request.head.sha
    || current.base.sha !== event.pull_request.base.sha || current.merge_commit_sha !== context.sha) {
    throw new Error("Pull request changed after this candidate was selected; review and run its current merge commit");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const context = {
    repository: process.env.GITHUB_REPOSITORY,
    sha: process.env.GITHUB_SHA,
    checkoutSha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    eventName: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    refProtected: process.env.GITHUB_REF_PROTECTED === "true",
  };
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const candidate = assertLicensedCandidate(context, event);
  if (context.eventName === "pull_request") {
    const current = JSON.parse(execFileSync("gh", ["api", `repos/${repository}/pulls/${event.number}`], {
      encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024,
    }));
    assertCurrentPullRequest(context, event, current);
  }
  console.log(`Licensed environment-approved candidate: ${candidate} ${process.env.GITHUB_SHA}`);
}
