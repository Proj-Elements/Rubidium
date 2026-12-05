# Rubidium v2.0.0 independent reassessment

> Historical 8.3 assessment. The [subsequent optimization report](quality-optimization-v2.0.0.md) records the current 8.6 assessment, additional fixes, hosted checks and remaining limits.

Review date: **2026-12-05, Asia/Shanghai**.

- Immutable release baseline: `v2.0.0`, `7915ca2d43adf215653799fb8fd40bd66561cc1f`.
- Independently reassessed starting point: `8e029dbe3e391d83fb1b5a491df4a9c71c51ddde`.
- Final assessed candidate: `aa3c2912ff711ecba188f7505ad9729f361c2a6d`, branch `codex/rubidium-quality-audit-fixes`.
- Application changes were validated together at `da7e273`; subsequent commits document limits and correct one browser-test selector. That test passed in both engines, with TypeScript and affected ESLint passing.
- This report concerns the review branch, not the unchanged published release or a production deployment.

## Overall: 8.3/10

**The previous 9.5/10 scorecard is superseded. The evidence does not justify 9.8 or 10.0.** The independent pass found two P1 application/deployment defects, multiple P2 defects, and a hosted CI configuration substantially weaker than the prior score implied. The confirmed P1 defects and the feasible code fixes listed below are committed. Login throttling, encrypted-backup staging, and licensed CI still have material limits.

Scores are engineering judgments, not measured defect probabilities. The twelve area scores average **8.258/10**, rounded to **8.3**. Each area has equal weight; the overall score does not excuse a weak security or delivery gate. A score around 9 requires strong implementation plus relevant passing checks. The remaining risks and operational gaps prevent a 9.8 assessment; finite testing cannot establish defect-free software.

Four independent reviewers examined the committed starting point: security/API, backend reliability, frontend, and CI/runtime/documentation. They reported materially lower scores than the old scorecard. Fix authors then reassessed their own areas; the integrating reviewer inspected changes and validated the combined candidate. Those post-fix opinions are not represented as four new independent audits of the final tree.

## Scores by area

| Area | Final score | Evidence and remaining deduction |
| --- | ---: | --- |
| Architecture and contracts | **8.8** | Domain modules, shared schemas and operation-specific response validation provide useful boundaries. Editor/list responsibilities are separated. Some client errors still depend on server prose, and UI modules retain substantial interaction state. |
| Database and persistence | **9.1** | Transactions, revisions, schema validation and rollback have passing regressions. Import now chooses versions above both databases, including repeated disappear/reappear scenarios, and rejects unsafe increments. Power-loss and maximum-size import behavior were not comprehensively exercised. |
| Scheduling and delivery reliability | **8.9** | Bounded catch-up, leases, stale-worker rejection, retries and current-channel routing are tested. Canonical destinations share cooldowns; old and new identities survive restore. This combines the scheduling reviewer's 8.7 and post-fix queue score of 9.1, without claiming exactly-once receipt or production capacity. |
| Authentication and security | **8.1** | The stalled-body session-revocation P1 is fixed transactionally. Ordinary cookie expiry no longer shortens a browser lockout. Deliberate cookie deletion, process-local counters and shared lockout availability remain limitations. |
| HTTP API and MCP | **8.8** | Scopes, origin checks, strict UTF-8/body limits, revisions, sanitized errors and MCP delegation are covered. Security/delivery/session clients now reject other operations' envelopes; malformed 401 responses trigger authentication handling. An external MCP-client matrix remains untested. |
| Notification providers | **8.8** | Invalid Ntfy token68 credentials are rejected before header serialization, including corrupt persisted values. Deterministic Bark redirects/unsupported media responses require repair. Acknowledgements, payload limits and cooldowns have tests and loopback probes. Real provider/device receipt remains unverified. |
| Frontend structure and maintainability | **8.5** | Editor, preview, actions and collections are modular; replacement guards are centralized. The independent baseline was 8.0. Stateful interactions and indirect contracts remain a maintenance cost. |
| UI behavior and accessibility | **8.8** | Chromium/WebKit verify cutoff validation, palette guards, mobile wrapping, history, settings, transfers, channels and security. The termination radiogroup has a name. Comprehensive assistive-technology, contrast and physical-touch evaluation is absent. |
| Tests and verification | **9.0** | **403/403 Node tests** pass on **24.22.2**. **74 selected browser cases** pass after correcting an ambiguous test locator. Typecheck, ESLint, build and standalone checks pass. Previous suites missed real defects and do not cover every production failure mode. |
| CI and release engineering | **4.0** | Baseline false greens, candidate-tree mismatch, push concurrency and owner gaps are fixed locally. Audits and the aggregate fail closed. Source PRs/merge queues still have no safe licensed validation path; main/environment prerequisites are incomplete, with no verified hosted candidate success. |
| Runtime, deployment and backups | **8.0** | Compose uses its persistent mount; formats and restore checks remain compatible. Docker packages the new restore helper, verified by an isolated runner-file import test. Encrypted operations can leave plaintext staging after forced termination; a fresh candidate image was not built/smoked. |
| Documentation, localization and licensing | **8.3** | Deployment/restore, body limits, CI migration status and limiter limits are corrected. DST wording, countdown units and reviewed diagnostics are localized. Notices match dependencies. This is not a complete translation, downloaded-payload integrity or legal-license audit. |

The backend reviewer separately rated database 9.0, scheduling 8.7, queues 9.1, providers 9.1 and browser transfer 9.2 after fixes. Their backup compatibility score of 9.1 did not account for the operations reviewer's plaintext-staging finding; the final runtime/backup score incorporates both. The frontend author's provisional composite was 8.7 before the integrating reviewer ran the licensed local browser checks.

## Confirmed defects fixed in this round

| Severity | Reproduction / consequence | Fix and evidence |
| --- | --- | --- |
| **P1** | A security request passed authorization, waited for its body, then minted a permanent write token after session revocation. | `21ef378`: recheck after parsing and serialize authorization/action. Stalled-body regression returns 401 and creates no token. |
| **P1, conditional** | Compose accepted a data directory outside `/app/data`; replacing the container could discard its database and keys. | `0147e65`, `a0ce746`: fixed runtime mount path, configurable source and matching restore guide. Resolved Compose config ignores unsafe overrides. No destructive container replacement was performed. |
| P2 | Import reused stale task/channel/settings versions, allowing old edits to overwrite restored state. | `03fa2cf`, `9408296`: monotonic versions across both databases and repeated imports; unsafe increments fail without replacement. |
| P2 | Equivalent URLs bypassed one another's provider cooldown. | `a1b8418`, `da7e273`: canonical publish URL, legacy compatibility, restore preservation and Docker helper packaging. |
| P2 | Bark retried HTTP 308/415 without any possible request change. | `04d5426`: repair-required classification; 408/425/429/5xx remain retryable. |
| P2 | Unicode Ntfy tokens failed before HTTP dispatch and were retried indefinitely. | `220883f`: token68 validation on save/send, including persisted configuration; no request sent and manual repair required. |
| P2 | Ordinary limiter-cookie expiry ended a lockout prematurely. | `cfcc2ac`: signed renewal preserves identity through the failure window and lockout. Deliberate deletion remains possible. |
| P2 | Empty date termination silently made a finite reminder unlimited. | `33b3fa0`: save, preview and draft compilation require a cutoff; browser checks prove no PUT and unchanged saved limits. |
| P2 | Command-palette creation replaced an unsaved edit without confirmation. | `c3709bb`: central guards, with both-engine regressions. |
| P2 | Long valid group/sound overrides overflowed the internal mobile drawer. | `ebc20eb`: wrapping cells; internal scroll-width checks pass in both engines. |
| P2 | Clients accepted other operations' response envelopes; malformed 401 bodies skipped authentication handling. | `9679664`, `0fd309e`: method-specific validation and early unauthorized notification. |
| P2 | DST changed the date labeled “Tomorrow”; translations hid retry-conflict reasons. | `fd7d36d`, `c92b9d6`: calendar arithmetic and specific localized explanation. |
| P2/P3 | Unnamed termination control, mixed countdown units/diagnostics, and “today” wording on future days. | `d078c8d`, `f05e735`, `4d95505`, `db8559c`: labels, locale units and reviewed mappings with tests. |
| P2 | Missing baselines could compare a candidate to itself; PR scope used the head rather than tested merge tree; queued pushes could lose validation. | `d9d52ca`, `3ac2a0e`, `175ae5f`, `da7e273`: fail closed, use candidate SHA, separate push concurrency and map test owners. |
| Dependency advisory | Fresh audit found Windows command injection GHSA-w3gc-668g-rf8f in `cross-spawn@7.1.0`; no reachable service exploit was established. | `cb5a9ea`: pin 7.1.1, pnpm-generated lockfile and refreshed notices. Final full/production audits are clean. |

Fixes were committed by issue. No release tag was moved/created and no deployment was performed.

## Open risks and closure criteria

| Severity / status | Location | Remaining risk and next step |
| --- | --- | --- |
| **P2, open** | `lib/auth.ts:156`, `lib/auth.ts:273` | Dropping the limiter cookie creates a fresh identity. After 1000 failures, the shared 30-second lock can deny legitimate logins; counters are process-local. Use accurate trusted-proxy identity and edge throttling. Closure needs a tested strategy covering rotation, restarts, multiple processes and legitimate-user availability. Never trust arbitrary forwarded headers. |
| **P2, open** | `scripts/data-tools.mjs:201`, `scripts/data-tools.mjs:296` | Encrypted operations stage plaintext. Normal/error cleanup works, but SIGKILL/crash can leave a private database and signing key; a reviewer reproduced residue with synthetic data. Use sufficiently sized private tmpfs or encrypted temporary storage. Closure requires forced-termination tests throughout snapshot/encryption without persistent plaintext. Documentation does not eliminate the defect. |
| **Release blocker, open** | `.github/workflows/ci.yml:126`, `.github/workflows/ci.yml:220` | Licensed checks require a protected main push, so source PRs and merge queues fail `UNVERIFIED`. Making this a required merge check now creates a deadlock. Implement reviewed candidate validation without exposing secrets or licensed artifacts to untrusted code; do not bypass or relabel absent verification. |
| **Configuration blocker, open** | GitHub environment / main | Environment key absent, repository key still present, main unprotected, only one collaborator found. Re-provision the key, remove the repository copy after migration, provide an eligible independent reviewer and protect main consistently with a working validation path. GitHub cannot return stored secret values. |
| **Verification gap** | Deployment/providers | No fresh licensed image, multiarchitecture smoke, real device receipt, production soak, maximum-size transfer matrix or power-loss certification. Mocks and packaging imports do not establish these outcomes. |

**No P0 was confirmed. Two confirmed P1 defects were fixed. No additional open P1 was confirmed in the application paths reviewed; this does not establish defect absence, and CI blockers still prevent release assurance.**

## GitHub inspection and configuration

All environment operations used **gh CLI**. Successful reads confirmed admin permission, main as the default branch, no protection/rulesets, a repository `HEROUI_KEY`, and an empty `licensed-build` secret list.

The environment now allows branch `main` and tags `v*`; PR-merge and queue patterns were removed. Reviewer is `MournInk`; self-review and administrator bypass are disabled. Settings and the two remaining policies were successfully read back. Only `MournInk` was found as collaborator, so their own runs currently have no eligible independent approver.

No key was retrieved, copied, logged or deleted; an empty environment cannot substitute for migration. No collaborator was added, check bypassed, or release/deployment dispatched. Later API rereads returned `EOF`, including an HTTP/1 retry; those failures are not fresh configuration verification.

The historical [v2.0.0 release run](https://github.com/Proj-Elements/Rubidium/actions/runs/47302904305) succeeded for `7915ca2d`, not this candidate. It provides no hosted verification of the fixes.

Publishing the review branch was attempted with `git push origin HEAD:refs/heads/codex/rubidium-quality-audit-fixes` after committing the report. It failed with `SSL_ERROR_SYSCALL` connecting to `github.com:443`; accompanying gh API requests returned `EOF`. The report and fixes are committed locally. Remote publication, a PR and hosted candidate validation are not claimed.

## Final validation evidence

| Check | Result and scope |
| --- | --- |
| Node tests | `TZ=Asia/Shanghai node --import tsx --test tests/*.test.ts tests/*.test.mjs`: **403 passed, 0 failed**, Node **24.22.2**. |
| Static checks | `pnpm exec next typegen`, `pnpm typecheck`, `pnpm lint`, `git diff --check`: passed on integrated code. Typecheck/affected ESLint also passed after the browser-test correction. |
| Production build | `RUBIDIUM_DATA_DIR=<temporary directory> RUBIDIUM_DISABLE_SCHEDULER=1 pnpm build`: passed with already installed licensed components. No runtime database, keys or `.env` in standalone output. This does not verify clean licensed installation. |
| Browser interactions | 14 affected spec files, Chromium/WebKit, **74 cases**. Initial: 72 pass, two ambiguous-locator failures. Narrowing the locator and asserting unchanged saved data made both affected cases pass. No production change was needed for this test failure. |
| Render evidence | Desktop/light/dark/mobile artifacts and viewport/internal-drawer width checks. Representative mobile overview and desktop editor captures were inspected. Physical devices and comprehensive accessibility remain unverified. |
| Audits | Final full and production `pnpm audit --json`: **0 known advisories** each. Time-specific advisory data does not audit the separate Pro payload. |
| Compose | Unsafe `RUBIDIUM_DATA_DIR=/tmp/unsafe` plus a host restore path still resolves runtime data to its mounted `/app/data`. No live container replacement. |
| Container | **Not passed**: `pnpm test:container` could not find `rubidium:local`; a build requires the unavailable local key. Runner-file imports pass but are narrower than building/smoking the image. |
| Hosted candidate | **Not verified**; historical green release evidence is for a different commit. |

Reviewer-reported supplementary evidence includes provider loopback requests, import/rollback probes, eight-process idempotency, a synthetic 100,000-history/10,000-pending benchmark, and 3,744 instant/DST, 4,536 exception-date and 720 forecast comparisons with no mismatches. These scope-specific probes are not additional unique tests to add to 403, or production throughput measurements.

Follow-up criteria are tracked in `docs/configuration.md`, `docs/data-management.md` and `docs/contributing.md`. Closing risks and obtaining missing evidence is the route to a higher score.
