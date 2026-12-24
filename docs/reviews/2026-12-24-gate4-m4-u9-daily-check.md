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
