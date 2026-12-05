# Rubidium quality optimization follow-up

Date: **2026-12-05, Asia/Shanghai**. Branch: `codex/rubidium-quality-audit-fixes`.
Starting point: `ec818a968f3dddd1ecff8c343b54c2d9e31d1151`.
Reviewed application candidate: `99b8dbd` (full SHA is available in Git); later report-only commits do not change the application.
The immutable `v2.0.0` release remains unchanged. No merge, release or deployment is claimed.

## Overall: 8.6/10, previously 8.3

The improvement follows concrete security, backup and CI changes. It does not mean that all prior risks are closed. The twelve equally weighted scores below average **8.575**, rounded to **8.6**; these remain subjective engineering assessments, not statistical reliability measurements. The preceding independent review and historical findings remain in [the reassessment](quality-reassessment-v2.0.0.md).

| Area | Previous | Current | Basis for this round |
| --- | ---: | ---: | --- |
| Architecture and contracts | 8.8 | **8.9** | Retry-conflict localization now uses a structured error key rather than matching a Chinese sentence. No broad architecture reassessment was performed. |
| Database and persistence | 9.1 | **9.1** | Existing transaction, revision and restore contracts remain covered; unchanged score. |
| Scheduling and delivery reliability | 8.9 | **8.9** | Cooldown restoration and queue regressions continue passing; no new production delivery evidence. |
| Authentication and security | 8.1 | **8.6** | Durable atomic attempt reservations prevent restart/process rotation from resetting shared budgets. Known locked requests avoid writer contention. Cookie identities and shared-lockout availability still have limits. |
| HTTP API and MCP | 8.8 | **8.9** | Actual retry handlers return a stable error key; tests cover ineligible states, unchanged data and client prose independence. External MCP interoperability remains unverified. |
| Notification providers | 8.8 | **8.8** | No new live-provider/device receipt evidence; unchanged score. |
| Frontend structure and maintainability | 8.5 | **8.5** | No structural frontend changes; unchanged score. |
| UI behavior and accessibility | 8.8 | **8.8** | 24 affected Chromium/WebKit checks pass. This is not a new comprehensive accessibility review. |
| Tests and verification | 9.0 | **9.1** | Added real competing-process tests and forced-kill backup probes; Linux ARM64/AMD64 backup checks and hosted public checks now have observed results. |
| CI and release engineering | 4.0 | **6.0** | Same-repository pre-merge validation is implemented with explicit approval, exact merge SHA and live PR checks; public hosted tests/audits pass. Licensed execution and required protection remain unconfigured, so local code quality does not warrant a high readiness score. |
| Runtime, deployment and backups | 8.0 | **8.8** | Operational encryption no longer stages plaintext on disk; legacy format compatibility and both Linux architectures are tested. Memory limits, SHM coordination on rejected WAL, and the missing full application-image smoke remain deductions. |
| Documentation, localization and licensing | 8.3 | **8.5** | Limits, prerequisites and error contracts are explicit. No new legal-license or complete translation audit is claimed. |

The independent follow-up reviewer rated the local CI guard **8.8/10** after two policy issues were addressed, and the memory-based backup/restore implementation **9.0/10**. They also reproduced writer contention in the first durable-throttle version; that finding was fixed and retested. These scoped scores do not override the hosted/configuration deductions above.

## Changes and verification

| Commit | Change | Evidence |
| --- | --- | --- |
| `0873d03` | Eligible same-repository PRs use the approved exact merge commit. Live PR state is checked with `gh api` before dependencies install. Forks, drafts, stale head/base/merge identities, manual events and licensed merge queues are rejected. | 46 policy/selector/release checks passed at this commit, plus independent review. Queue eligibility was removed after the reviewer identified unchecked member provenance. |
| `72615e6` | Login budgets move from process memory into bounded SQLite runtime state. A transaction reserves both client and aggregate budgets before hashing; interrupted attempts retain their shared reservation. Successful requests refund only their own valid generation. | Restart, rotating-cookie, four-process, storage-failure, refund-race and capacity regressions pass. No attempted password or raw client identifier is stored. Schema remains 6. |
| `99b8dbd` | Already-locked clients are rejected through a read-only path before requesting a SQLite write lock; attempts that proceed still recheck and reserve atomically. | Two real child-writer regressions failed before the fix with roughly two-second busy errors. Afterward they return without hashing while the writer retains its transaction. Final auth/API/throttle run: **70/70**. |
| `3ece1c4` | Encrypted operational backup/restore uses SQLite serialization and authenticated decryption in bounded memory. Destination output is created only after validation; format 2 remains compatible. | Normal WAL, wrong key, corrupted ciphertext, authenticated checksum mismatch, limits, missing runtime API and four SIGKILL stages are covered. **9/9** backup cases pass on each Linux architecture as well as locally. |
| `ba473f9` | Delivery retry conflicts carry `errorKey: delivery.retryUnavailable`; the client no longer inspects exact Chinese prose. | Real-handler tests cover sending/sent/cancelled/expired/expired-pending states, no mutation on rejection, success and missing records. Client tests survive changed or absent prose. |
| `17302ae` | CI selects the new throttle, error-contract and encrypted-backup regression owners; memory-limit configuration is documented. | Selector tests and the hosted affected-module run pass. |

All changes are separate commits on the existing task branch. No branch history was rewritten.

## Local and hosted evidence

- **280 affected Node tests passed** together on Node **24.22.2** before the final contention correction. The subsequent **70-test auth/API/throttle** run passes after that correction; these counts overlap and must not be added as unique tests.
- Type generation, TypeScript, ESLint, production build and standalone artifact checks pass. TypeScript and affected ESLint also pass after the final one-line throttle correction. The production build uses the already installed licensed components and does not establish clean licensed dependency installation.
- **24 browser tests passed**, Chromium and WebKit, covering setup, logout, security, workspace and encrypted browser transfer. Unchanged visual areas were not subjected to another full UI audit.
- Operational encrypted-backup regressions: **9/9 on Linux ARM64** and **9/9 on Linux AMD64**, using the Node 24.22.2 Alpine image pinned by the Dockerfile. Containers had no network, a read-only root/workspace, 768 MiB memory and a disposable tmpfs. Four forced-termination phases left no plaintext staging. This verifies the operations scripts, not the full Rubidium application image.
- [Hosted push run for `17302ae`](https://github.com/Proj-Elements/Rubidium/actions/runs/47514699819): scope succeeded, **355 affected tests passed**, full/production dependency audits passed, licensed checks were skipped, and aggregate `checks` failed **UNVERIFIED**. This is an observed partial success, not a green application verification.
- [Final source push run for `99b8dbd`](https://github.com/Proj-Elements/Rubidium/actions/runs/47515778155): scope and affected tests succeeded after the contention correction. Dependency audit was inapplicable because dependency/workflow inputs did not change in that push; licensed checks were skipped and the aggregate again failed **UNVERIFIED**.
- The earlier [push run for `ec818a9`](https://github.com/Proj-Elements/Rubidium/actions/runs/47512824283) likewise passed public tests/audits and rejected the missing licensed result.
- GitHub publication is working again; this branch is pushed. The historical network failure remains recorded only in the earlier report. Hosted results are attributed to their exact SHAs, not silently reused for later candidates.

## Remaining limitations

1. **Shared-login availability remains an open P2.** Cookie deletion still obtains another client identity, but cannot reset the shared durable budget. Exhausting that budget can deny correct-password logins for 30 seconds; existing sessions/API tokens remain usable. Accurate trusted-proxy identity and edge throttling are still recommended. Password changes retain their pre-existing outer transaction during hashing. Separate databases do not share counters.
2. **Rejected-WAL sidecar preservation is incomplete.** Reading a schema-6 main file whose WAL contains an incompatible schema can create or change SHM coordination metadata before rejection. Reproduced cases preserved main/WAL bytes, produced no backup output and wrote no plaintext temporary snapshot. Exclusive/private-WAL alternatives either rejected live writers or did not give a universal immutability guarantee; they were not substituted for consistent live backups. This is not demonstrated data loss, but a strict all-source-files-unchanged guarantee remains unsupported.
3. **Encrypted operations now have an explicit memory bound.** Default plaintext limit is 256 MiB; `RUBIDIUM_BACKUP_MEMORY_LIMIT_MIB` accepts 1–1024. Over-limit or insufficient-memory requests fail without disk fallback. SQLite serialization support is feature-checked and verified on Node 24.22.2. Snapshots above 1 GiB need protected plain operations with a separately approved encryption process. OS swap/hibernation/core dumps and intentional final plaintext restore output are outside the no-staging guarantee. Forced termination may leave incomplete ciphertext/final output.
4. **Licensed hosted CI is still blocked by prerequisites.** The environment has no key; the repository-scoped key remains; main is unprotected; the only observed reviewer cannot approve their own run. This round did not widen environment patterns, remove protections, invent another reviewer or extract a secret. Provision the legitimate key in the environment, remove its repository copy after migration, arrange an eligible independent reviewer, enable the documented same-repository PR pattern, verify a real candidate, then enforce the main gate. Licensed merge queues remain disabled until member provenance can be verified.
5. **No full fresh application-image build/smoke, live provider receipt, production load/power-loss certification, or comprehensive accessibility evaluation was completed.** Linux operations-script tests do not substitute for those checks. Adjacent API errors still have localization gaps outside the repaired retry path.

No new P0/P1 was confirmed in this bounded follow-up. The improvement to 8.6 reflects verified fixes while retaining these deductions; it is not a claim that the repository is problem-free or ready for a 9.8–10.0 rating.
