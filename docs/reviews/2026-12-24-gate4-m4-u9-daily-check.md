# Gate 4 review: M4 unit U9 part two (daily check) and the H9 fix

## Part A: the daily check of stored channel credentials

**Verdict: not ready to merge. One High (G1): the current credentials can silently lose their chain until the next worker start, and I reproduced it. Everything else holds: tenant isolation, grants, secrets, the two-worker and retry cases, and all five requested mutants are killed.**

### Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High (loses checks silently; needs a transient failure at the wrong moment, so unlikely) | `packages/db/src/channel.ts:378-382` (`queueNextCheck`); note "As built" bullet 3 (`m4-u9-channel-credentials.md:253-257`); comment at `channel.ts:376-377` | "Do not queue if one already waits" is tested by tenant and type only, so the job that waits can be a stale one. The current credentials' job then queues nothing, the stale one ends, and the account has no chain. | Sequence: store A, store B a minute later (F6's own case). A day on, A's job fails once for the database and `failJob` puts it back as `queued` with a backoff. B's job runs inside that backoff, sees A's job waiting and queues no next. A's job then ends as stale. Reproduced with a temporary test (removed): after B's job ran `done` with one call to the channel, the only `channel-check` row left was A's stale one. No alert is raised and nothing dies; only the sweep at the next start restores it. The sweep has the same blind spot (`channel.ts:480-482`): a stale queued job makes it skip the account. The note's sentence "until the store that replaced them queued its own, which it always has" is untrue here, because the store's own job is the one that just declined to queue. The code comment says something different again (the sweep restores it). | Tell the jobs apart by credentials. Put `credentialsId` in the job's `subject_id` at all three enqueues; the application role may already insert and select that column, and index `jobs_subject` covers it. Then test "a queued job with this `subject_id`" in `queueNextCheck` and in the sweep. Cancelling the tenant's queued checks at a store is not enough alone: a stale job that is running and then fails is queued again. Add a test for this order and correct the note's bullet and the comment. |
| G2 | Medium | `apps/worker/src/main.ts:198` | The sweep runs before `runWorker` inside the start's `try`, so any throw ends the worker as `could-not-start` and no job of any kind runs. It is one transaction per tenant, in series, each taking a row lock under `lock_timeout` (`packages/db/src/connect.ts:43`). One held account row or one blip stops message sending for every tenant. | Read only, not run. | Catch and log a code, then start anyway; or run the sweep as a periodic step of the worker. A periodic sweep would also shorten the gap K27 leaves after a dead job, which today lasts until the next restart. |
| G3 | Low | `packages/db/src/channel.ts:481`; `apps/worker/src/channel-check.test.ts:277-307` | No test holds the sweep's `'running'` state: the mutant that drops it passes all 11 tests. The docstring claims "none waiting or running". | Mutant f below. | Add an F5 case with a job in state `running`. |
| G4 | Low | `apps/worker/src/channel-check.test.ts:309-335` and "As built" | Several stated behaviours have no test: K25's alert before the next check (a failure between the two); two workers at once (the row lock is what makes it safe); the sweep against a concurrent store; F6 in the other run order (this is G1). The retry test's last assertions are loose (`>= 2` checks, `>= 1` alert), though it does kill mutant b. | Read. | Add the G1 order at least; tighten the counts to exact numbers. |
| G5 | Low | `apps/worker/src/channel-check.ts:84-87`; sweep | An account of a channel this worker lacks costs one dead job and one alert per worker start, and the dead rows pile up. A worker that restarts in a loop sends one alert per restart per such account. The note states the behaviour but not that it has no bound. | Read; the test at line 357 holds the dead end. | Have the sweep skip an account that already has a dead `channel-check`, or say "not bounded by restarts" in the note. |
| G6 | Low (document) | Note K26 against `channel.ts:481` | K26 says "no waiting `channel-check`"; the code says queued or running. | Read. | Align the wording. |

### Answers to the questions

1. **Correctness.** G1 is the only loss I found.
   - **Two workers on two jobs of the same credentials:** both writes take the account's row lock, so the second sees the first's next job and queues none. One chain is left.
   - **A retry after the result is written:** leaves one next check (tested).
   - **A lost worker:** the job is reclaimed while still `running`, so it does not block the next being queued.
   - **A store during a check:** the result is dropped by the `credentials_id` guard in `writeCheckResultIn`. No result is written for replaced credentials on any path.
   - **A dead job:** no chain until the next start, as K27 says; for an unverified account, until credentials are entered again, as "As built" says.
   - **Side effect of a retry:** it asks the channel again and raises `indeterminate_run` again; the note says so.
2. **Role and grants.** Yes. The application role may select `id, type, tenant_id, subject_id, state`, and the new queries use only `tenant_id`, `type` and `state`. The insert policy allows any type but `operator-alert` with `run_at` no more than a minute in the past. The tests run these paths as `psa_app`. Nothing crosses tenants: the sweep reads only `tenants.id` as the cross role, the handler uses the job's own tenant and compares `accountId`, and alerts name the job's tenant. The same role can delete its own queued check (policy `tenant_cancel`), which ends a chain; that is of H10's kind and the note does not say it for this job.
3. **Secrets.** Nothing. The handler logs nothing, its errors are fixed codes, payloads hold two identifiers, alerts hold the tenant's id, and the two emails end with `Tenant: <id>` only. The run log in `main.ts` holds ids, the job's type and counts.
4. **The sweep at start.** A throw stops the worker (G2). Two workers at once are safe by the row lock. An unknown channel is G5.
5. **Tests.** See the mutants. Unheld behaviour is in G3 and G4.
6. **Documents.** `STATUS.md`, the `indeterminate_run` row of `data-model.md` and the US-D6 row of `traceability.md` are true of the code. The note is untrue in "As built" bullet 3 (G1) and loose in K26 (G6).

### Mutants

Each was run alone against the named file and restored. The baseline is 11 of 11 passing.

| Mutant | Result | Caught by |
| --- | --- | --- |
| a. `recordDailyCheck`: `>` for `>=` | Killed | F2, and the retry test |
| b. `queueNextCheck`: always queue | Killed | The retry test only ("leaves one next check, not two") |
| c. Handler: drop the `credentialsId` comparison | Killed | F3/F6 |
| d. `storeCredentials`: drop the enqueue | Killed | K23 and eight others |
| e. Sweep: drop `verified_at IS NOT NULL` | Killed | F5 |
| f. Sweep: `state IN ('queued')` only | **Survived** | Nothing (G3) |
| g. Store: drop `indeterminate_run = 0` | Killed | `packages/db/test/channel.test.ts`, "a store over an account whose checks could not tell starts the count again" |

### Not checked

- Typecheck and lint (typecheck does not work in this copy).
- The other changed test files (`apps/api/src/channel.test.ts`, `worker.test.ts`, `channel-notice.test.ts`) were not run; `packages/db/test/channel.test.ts` ran only under mutant g.
- The reproduction stopped once B's job had left only A's stale job; the stale job's own end is what F3 already tests.
- `runWorker`'s loop and the alert email handler end to end.
- Migration 0024 beyond the `indeterminate_run` lines, and the down migrations.
- The mock channel's `checkCredentials`.
- The rest of `STATUS.md` and the note outside sections 4, 10 and 11.

`git status --short` is empty.

## Part B: H9 after the rewrite

H9 now says: at a send only 401 or code 190 counts; at a check only 401; a stale result is dropped. Its residual risk says a token refused at a check with another status stays verified until a send is refused as the token's, and that a 401 for a passing fault would still unverify. This is true of the code. `packages/channel-whatsapp/src/check.ts:69-77` returns `rejected` for a 401 alone, and every other 4xx is `indeterminate` (`rate-limited` or `refused`) with the body unread. `packages/channel-whatsapp/src/send.ts:191-202` classes 429, 408 and 5xx first and then returns `TOKEN_REJECTED` only for a 401 or code 190, as K9 and K18 say. The two `rejected` answers given with no call made (`bad-sender`, `bad-credentials`) are not channel errors, so they do not contradict the row. Two small things are incomplete, not untrue: since part two, a later daily check answering 401 also ends the "stays verified" state, and a daily `ok` also verifies again, where the row names only an owner's check or re-entry.

**Verdict: fixed.**

## Author's response

G1 was High; a narrow review checked its fix, and its report follows. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed as proposed: a check's job has its credentials' identifier as `subject_id`, at all three places one is queued, and both "does one wait?" questions ask it of those credentials. A test runs the reviewer's order. Author's mutants: asking by tenant alone again fails that test, in `queueNextCheck` and in the sweep. The note's bullet and the comment are corrected. |
| G2 | Fixed: a sweep that fails is logged as one `loop-error` line naming the job's type, and the worker starts. Not made periodic: after a dead check the account waits for the next start, as K27 says. |
| G3 | Fixed: a test holds the `running` state. Author's mutant (queued only) fails it. |
| G4 | In part: the G1 order and K25's order (the alert before the next check, a failure between) are tested, and the retry test's counts are exact. Not tested: two workers at one moment, and the sweep against a store at one moment; both rest on the account's row lock, by reading. |
| G5 | Stated in the note: one dead job and one alert for each start, with no bound. |
| G6 | Fixed: K26 says waits or runs. |
| Question 2, the role deleting its own check | Stated in the note. |
| Part B's two "incomplete" points on H9 | Not changed here: H9 is true as it reads. |

---

# Narrow review: Gate 4 finding G1 (stale `channel-check` job blocks the current chain)

## Verdict: fixed

I found no order in which the current credentials end with no waiting or running check because of a stale job, and none that leaves two chains for good. The working tree is clean (`git status --short` empty).

## 1. Enqueues, queries, column

- **Enqueues:** there are exactly three outside tests, all in `/tmp/review-b2/packages/db/src/channel.ts`, and each sets `subjectId` to the credentials' identifier:
  - `storeCredentials` (line 159)
  - `queueNextCheck` (line 392)
  - `queueMissingChecks` (line 500)
- **Other uses of the type:** only the handler registration in `apps/worker/src/main.ts` and the constant in `packages/core/src/access.ts`; nothing else queues one.
- **Queries:** both filter on `subject_id = $3`.
  - `queueNextCheck` (line 387) asks for `state = 'queued'`.
  - `queueMissingChecks` (line 492) asks for `state IN ('queued','running')`.
- **Column and rights** (`0002_jobs_and_lease.up.sql`):
  - `jobs.subject_id` is `uuid`, nullable, and `credentials_id` comes from `gen_random_uuid()`.
  - `psa_app` has INSERT and SELECT on `subject_id` and SELECT on `state`, and the row policies are scoped to the tenant.
  - The partial index `jobs_subject (tenant_id, type, subject_id) WHERE state = 'queued'` serves the `queueNextCheck` query.
  - Later migrations touching `jobs` (0010 is a comment only; 0020 adds a unique index on `type` for the provider-health job) do not affect this.
- **Collisions:** none. Every other use of `subject_id` on jobs is filtered by its own type:
  - `cancelJobs` / `replaceJob` in `jobs.ts`, whose only caller is `outbound.ts:1110` with a conversation;
  - the `RETRY_TURN_JOB` delete and insert in `service.ts:151-160`.
  - Nothing cancels `channel-check` jobs by subject.

## 2. Orders walked (by reading the code, not by running them, except where a test covers them)

All writers hold the account row `FOR NO KEY UPDATE` (`storeCredentials`, `writeCheckResultIn`, `deferDailyCheck`, the sweep), so the "does one wait?" check and the insert are serialised per account.

| Order | Result |
|---|---|
| Store A, store B, A's job fails once and waits, B's job runs, A's job runs (the reviewer's order) | B's run sees no queued job with B's subject and queues B's next. A's run is stale in the handler and queues nothing. One chain, of B. Covered by the "Gate 4, G1" test. |
| B's job is tried again after its result was written | The retry sees the next check (same subject) queued and adds none. One chain. Covered by the test at line 312. |
| The same, but the next check is already running when the retry writes | The retry queues one; the running one then sees it and queues none. One chain. |
| Sweep while a stale job waits and the current one is lost | The stale job is not counted, so one is queued for the current credentials; the stale job later ends queuing nothing. Covered by "Gate 4, G1 and G3". |
| Sweep while the current job is running | Counted, so no second. |
| Two jobs of the same subject both waiting (for example an operator requeues a dead one after a sweep) | The first to run queues nothing, the last queues one. Converges to one chain. |

## 3. Tests and mutants

Baseline: 14 of 14 pass.

| Mutant | Result | Failing test |
|---|---|---|
| (a) `queueNextCheck` without `AND subject_id = $3` | killed, 1 failed / 13 passed | "Gate 4, G1: a job of replaced credentials that still waits does not count as the next check…" (`expected [ {…} ] to deeply equal [ {…}, {…} ]`) |
| (b) `queueMissingChecks` without `AND subject_id = $3` | killed, 1 failed / 13 passed | "Gate 4, G1 and G3: the sweep counts a check that is running, and does not count one of replaced credentials" (`expected +0 to be 1`) |

## 4. The note

The "As built (part two)" bullet "The next check is not queued when one of the same credentials already waits…" is true of the code. So is the K26 bullet's "no check of the account's current credentials that waits or runs".

## New findings (this fix only)

- **Low, residual rather than introduced.** `queueNextCheck` still declines when another job of the same credentials waits. If the next check N ran while the original job J sat queued for a retry, and J then ended dead, the chain would be gone until the next start-up sweep. With the current constants this needs a worker outage of over half an hour plus J failing every remaining attempt: retries total about 62 s (2 s doubling, 5 retries), the claim is 5 min, and the shortest next check is 30 min. No action needed; a sentence in the note would do.
- **Low, deployment only.** A `channel-check` job queued by the first version (null `subject_id`) is counted by neither query. After an upgrade with such jobs waiting, the sweep queues one extra check per account, due at once. It converges to one chain, at the cost of one extra call to the channel. This is moot if the first version never ran against a real database, which I could not tell from the single commit.

## Not checked

- The order in which due jobs are claimed, and the rest of the queue runner beyond the retry constants.
- Real concurrency (two workers at once): reasoned from the row locks, not run.
- The G1 test sets `attempts = 1` and `run_at` by hand rather than failing A's job through the worker.
- Other findings of the first review (G2, G3 beyond the sweep's `running`, and the rest), the ops commands, the down migration, and any test file other than `channel-check.test.ts`.
- Whether a deployed database holds `channel-check` jobs with a null subject.

## Author's response to the narrow review

| Finding | Answer |
|---|---|
| Low, residual: a run tried again that then ends dead, after the next check already ran | Stated in the note's "As built (part two)". |
| Low, deployment: jobs of the first version with no subject | Moot: the first version was never merged or run anywhere but tests; it is the commit before this one in the same pull request. |
