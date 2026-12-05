# Rubidium v2.0.0 Quality Review

> Historical report, superseded by [the independent reassessment](quality-reassessment-v2.0.0.md). The former 9.5 score and no-open-P1 conclusion did not withstand the deeper review. Use the reassessment's scores, fixes and unresolved risks for the current review branch.

Review date: 2026-12-05 (Asia/Shanghai)
Baseline: immutable `v2.0.0`, commit `7915ca2d43adf215653799fb8fd40bd66561cc1f`
Reviewed candidate: `codex/rubidium-quality-audit-fixes`, including fixes through `6124a61`
Review type: source, regression, build, dependency and browser review; no production deployment.

## Overall Score: 9.5/10

This is a quality score for the repository implementation, not a warranty that
the app is defect-free. The review combined full source inspection, four
independent subsystem reviews, reproduced defects, focused regressions, and
verification of the final local candidate. Scores use a 0–10 scale: 9.5 means
strong implementation and regression controls with explicit operational limits;
it does not mean every environment or upstream service was exercised.

| Area | Score | Assessment |
| --- | ---: | --- |
| Architecture and contracts | **9.5** | Shared validation contracts and a thin database facade give routes, UI, scheduler and MCP consistent boundaries. Database operations and reminder-editor/list responsibilities now live in domain modules rather than very large files. |
| Database and persistence | **9.6** | SQLite writes use transactions, revision checks and rollback; schema/startup checks and backup/restore validation protect existing data. The database facade is split into task, channel, settings, delivery, dashboard and runtime modules. |
| Scheduling and delivery reliability | **9.6** | Lease recovery, idempotent queueing, bounded catch-up, DST-aware forecasts, live channel identity and retry cooldowns have extensive focused regressions. Restore retains only current, unexpired provider cooldowns. |
| Authentication and security | **9.5** | Session/token scopes, origin checks, secret redaction, bounded body parsing and encrypted transfer are covered. Login throttling now uses signed per-browser limiter cookies by default and trusted proxy addresses only when explicitly enabled; a shared ceiling still limits aggregate abuse. |
| HTTP API and MCP | **9.6** | Routes validate inputs, revisions and response envelopes; MCP reuses the API authorization/validation boundary. The full agenda now resolves unsampled tasks using an authenticated single-task read. |
| Notification providers | **9.5** | Bark/Ntfy payloads and acknowledgements are bounded and validated, redirects are not followed, and retry/cooldown behavior has regressions. Real provider delivery was not exercised in this review. |
| Frontend structure and maintainability | **9.5** | Reminder editing, task-list display/actions and persisted-draft conversion are separated into cohesive files. The task editor falls from 923 to 269 lines; the task page falls from 868 to 426 lines. |
| UI behavior and accessibility | **9.5** | Chromium/WebKit coverage now includes unsaved settings/history navigation, reminder draft retention, full-agenda lookup, partial bulk outcomes, long mobile content, and channel selection. Layout and keyboard behavior remain built on HeroUI/React Aria components. |
| Tests and verification | **9.6** | The final full Node suite passes 379 tests; 40 focused browser cases pass across Chromium and WebKit. TypeScript, ESLint, production build and standalone artifact checks pass. |
| CI and release engineering | **9.5** | CI separates secret-free affected tests from licensed checks, audits dependency changes, and fails closed with `UNVERIFIED` when licensed verification was skipped. Release candidates and publication are audit-gated. GitHub environment and required-check settings still need live configuration/verification. |
| Runtime, deployment and backups | **9.5** | The standalone image remains non-root with persistent storage, startup checks, graceful shutdown and validated backup/restore. A fresh container image/smoke test was not possible locally because `HEROUI_KEY` was unavailable. |
| Documentation, localization and licensing | **9.5** | English, Simplified Chinese and Traditional Chinese remain covered; contributor, proxy/rate-limit, deployment, API/MCP and license boundaries are documented. The license key is not placed in source or public validation jobs. |

The area scores average to 9.54/10; the reported overall score is rounded down
to **9.5/10**.

## Severity Review

**No open P0 or P1 finding was confirmed in the final reviewed candidate.** A
previously confirmed P1 (saving notification preferences also changed the
unsaved history-retention policy, potentially deleting records) was fixed in
`45ef16d` with a browser regression. The deeper review found P2 issues; the
following are now fixed on this branch:

| Prior severity | Defect | Resolution |
| --- | --- | --- |
| P2 | Unknown full-agenda tasks could not open their details. | Added authorized `GET /api/tasks/{id}`, strict task payload validation, and Chromium/WebKit full-agenda regressions (`8a3879a`). |
| P2 | Manual-only failed deliveries were reported as a healthy queue. | Added an explicit attention count, localized KPI state and API/UI regressions (`9707555`). |
| P2 | Bulk status revision conflicts appeared successful and cleared selection. | Validate unique bounded IDs, report per-item failures and retain failed selections (`086cde7`). |
| P2 | Notification-channel picker duplicated the default channel. | Render the default once and mark it on the configured channel (`97478a7`). |
| P2 | All default-proxy browser users shared one five-failure login lockout. | Introduced purpose-signed, expiring limiter cookies, retained the aggregate ceiling, and applied the same per-browser key to password changes (`08be9a1`). |
| P2 | Task editor and task list concentrated unrelated state/rendering. | Extracted domain-specific DB, editor, draft and task-list modules (`46eeefb`, `74d294b`, `f2284b4`). |
| P2 | Browser history and settings tabs could lose unsaved-work protection. | Preserve dirty sources until their component unmounts and guard tab history transitions (`bf17d3d`). |
| P2 | Successful responses for a task GET could pass with unrelated delete/bulk envelopes. | Validate task endpoints according to HTTP method and require a complete task for GET (`bdb42e2`). |
| P2 | Reminder editor navigation could discard a draft before confirmation; long URLs overflowed the details drawer. | Defer editor close until navigation confirmation and allow long content to wrap (`74d294b`, `f6ba320`). |
| P2 | CI could not safely expose the licensed Pro key to fork PR code; dependency findings were not a required scoped gate. | Split public no-lifecycle checks from protected licensed checks, add audit gates and document the manual environment boundary (`6124a61`). |

The last CI item intentionally does not claim that a fork PR received licensed
build/browser/container verification: the workflow reports `UNVERIFIED` unless
the protected licensed job runs. Configure the GitHub `licensed-build`
environment and required-check policy described in `docs/contributing.md` before
relying on this workflow. The release-candidate environment also requires the
same repository-side setup.

## Verification Evidence

- `pnpm test`: **379 passed, 0 failed**.
- Browser checks: **40 passed** across Chromium and WebKit for the changed workspace, task editor, settings/history and responsive behavior.
- `pnpm typecheck`, `pnpm lint`, and `git diff --check`: passed.
- `RUBIDIUM_DATA_DIR=<temporary directory> RUBIDIUM_DISABLE_SCHEDULER=1 pnpm build`: passed; standalone output contains no runtime database, credentials or `.env` files.
- `pnpm audit --json` and `pnpm audit --prod --json`: zero known advisories in both dependency sets.
- Local Docker build/smoke: **not verified**. `docker build` requires the licensed `HEROUI_KEY`, which was not available in this environment. This is not reported as a passing container test.
- Remote GitHub workflow, protected environment, required-check configuration, real Bark/Ntfy delivery and production deployment: **not verified** in this local review.

## Commit Boundaries

Fixes were committed separately by issue rather than bundled: `8a3879a`,
`9707555`, `086cde7`, `97478a7`, `08be9a1`, `46eeefb`, `74d294b`, `f2284b4`,
`bf17d3d`, `bdb42e2`, `f6ba320` and `6124a61`. These are local commits on the
review branch; this review did not publish a release or deploy the application.
