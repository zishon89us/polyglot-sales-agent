# Gate 4 review: degraded mode (M3 unit U15, second part)

Date: 2026-11-29. Reviewed: pull request #356 as first committed (the
code and the design note together). The reviewer was an independent
agent that did not write either, working in a copy of the repository
with no network. The report is below as it was returned, unedited. The
author's response follows it.

## The report

**What I read, ran and did not check.** Read: the design note, the design review and the author's response, US-C15 (criteria 6 to 8), the Gate 4 checklist, migration 0020 (up and down), `packages/db/src/service.ts` whole, `providerWait`/`failTurn`, `lease.ts`, `beat`, `packages/db/src/jobs.ts` and `packages/core/src/jobs.ts` whole, `tenant.ts`, the degraded parts of `turn.ts`, `handlers.ts`, `main.ts`, the worker loop (`apps/worker/src/worker.ts`), migration 0019, the policies on `jobs`/`tenants`/`sessions`, `retryDeadJob`, the `health` wrapper in `packages/ai/src/bounded.ts`, the "degraded mode" tests, and every document the diff touches. Ran, unmodified: `disclosure.test.ts` whole, 244 passed; `packages/db/test` plus `apps/api/src/app.test.ts`, 570 passed in 11 files; the "degraded mode" subset, 19 passed. Ran 28 mutants (table below) and one temporary probe test for R1; every file was restored and `git status` is clean. Not checked: the Bedrock adapter's `health`; anything with two real connections (R2 and the lock analysis are from reading, not from a run); the first part's note beyond what `failTurn` needs; `apps/ops` beyond `retryDeadJob`; the issues (#314, #356, #357) themselves.

No High finding.

## Findings

**R1 — Medium — `/tmp/review-u15b/packages/db/migrations/0020_degraded_mode.up.sql`, index `jobs_one_provider_health`; `ensureHealthJob` and the H3 insert in `/tmp/review-u15b/packages/db/src/service.ts`. The application role can occupy the one health-job slot, and degraded mode then has no check.**
The index is on `(type)` for any tenant, and the `tenant_insert` policy of migration 0002 lets `psa_app` insert any type but `operator-alert` for its own tenant, with no upper limit on `run_at`.
1. As `psa_app` with tenant A set: `INSERT INTO jobs (type, tenant_id, payload, run_at) VALUES ('provider-health', A, '{}', now() + interval '10 years')`. It succeeds.
2. The service becomes degraded. H3's insert and every heartbeat's insert hit the index and `ON CONFLICT DO NOTHING` swallows them silently.
3. No check ever runs. The service stays degraded with the provider up, for every tenant, and no tenant gets a recovery notice.

Confirmed by a temporary test (inserted as `psa_app`, set degraded, called `beat`: the only `provider-health` job was the tenant's, ten years out). No code path does this today; it needs a fault or a compromise of the application role, which is why it is not High. It is the one place where a tenant-scoped role can hold the whole service.
Change: add `AND tenant_id IS NULL` to the index predicate, and refuse `provider-health` in `tenant_insert` as `operator-alert` is refused. Add the test.

**R2 — Low — `afterHealthCheck`, the `SELECT ... (FAILING) ... FOR UPDATE OF v`. The "count still 5 or more" re-check reads a count from before the wait for the lock.**
The count is a sub-select in the same statement that locks the row. Under READ COMMITTED only the locked row is re-read after a wait; the sub-select (sessions, and its own scan of `service_state.counted_from`) keeps the statement's snapshot.
1. Workers A and B each finish a failing turn, each counts 5, each makes a check. A's succeeds, B's fails.
2. A's transaction sets `counted_from = now` and commits while B's statement waits on the row.
3. B re-reads `state = normal`, but `failing` is still 5 from the old snapshot and old `counted_from`. B enters degraded mode though the count was just restarted.

Harm is small (30 seconds of degraded mode on a check that did fail), but the re-check does not do what the note's H3 and the response to D5 say in the one race it exists for.
Change: lock the row in one statement (`SELECT state, operator_hold ... FOR UPDATE`), then count in a second.

**R3 — Low — `tenantNotice` in `/tmp/review-u15b/apps/worker/src/handlers.ts` with `tellDegraded`. A recovery notice with no degraded notice.**
1. H3 sets `recovery_owed` and queues `notify-tenant-degraded`.
2. The notice job is delayed past the recovery (the writer fails and backs off 2 to 32 seconds, which M4's mail can do; or a single worker is inside a long turn).
3. H5 queues `notify-tenant-recovered`. The degraded job then runs, finds `normal` and is dropped (T3).
4. The tenant reads "recovered" about an outage it was never told of, and `degraded_told_at` silences the next outage for an hour.

The note admits this for a job that dies (#357) but not for T3's own drop. Change: say it in section 1, or have the dropped job leave a trace so the recovery notice can read "was degraded from X to Y".

**R4 — Low — the count after a failed turn in `handlers.ts` (`failingSessions` / `afterHealthCheck` inside the turn's job). A fault in the service-wide bookkeeping fails the tenant's job.**
1. A `retry-turn` job's turn fails at the provider and commits `failTurn`.
2. `failingSessions` or `afterHealthCheck` throws (a database blip, a lock timeout).
3. The job is failed and run again in 2 seconds as a retry: the provider is called again 2 seconds later instead of 60 to 90, and attempts are spent on work that was already stored.

Change: wrap the count and check in a try/catch that reports and goes on; the note already says the next failing turn counts again.

**R5 — Low — `retryDeadJob` in `/tmp/review-u15b/packages/db/src/operator.ts` against the new index.** `ops jobs retry` on a dead `provider-health` job while a live one exists (the heartbeat will have queued one) now fails with a raw 23505. The design review named this case under D4. Change: catch it and say "one is already queued", or refuse the type.

**R6 — Low — `FAILING`, `tellDegraded` and the recovery's DELETE/INSERT in `service.ts`. No index serves `awaiting_retry_since IS NOT NULL`.** `sessions` has only `sessions_one_open`. Every failing turn in `normal`, and every 30-second check (inside the transaction that holds the state's row), scans `sessions` across all tenants; `tellDegraded` probes it once per tenant not told in the last hour. Change: a partial index, e.g. `ON sessions (tenant_id) WHERE awaiting_retry_since IS NOT NULL`.

**R7 — Low — turn.ts, the `degraded` block: G1 and G2 act on the state read in `providerWait`, with no re-read.** Only G3 re-reads. A turn that read `degraded`, then the recovery commits: an unmarked batch whose oldest message is 15 minutes old (a backlog) is handed over with `provider-failure`, where in `normal` it would have been answered. A narrow window; say it in the note or re-read before G2.

**R8 — Low — stale marks are not excluded.** `FAILING`, `tellDegraded` and the recovery select on `awaiting_retry_since IS NOT NULL` alone; the mark is cleared only by 0019's trigger, and `openSession` ends a session without clearing it. If a marked session ever ends with its messages unhandled (its deadline job died), its tenant is told every hour of every outage and it gets a retry job at every recovery. I did not construct such a session. Change: grant and filter on `ended_at IS NULL`, or clear the mark when a session is ended.

**R9 — Low — documents.**
- `/tmp/review-u15b/docs/requirements/traceability.md`, US-C15: the new text sits beside the old "Criteria 6 to 8, degraded mode, are not built (#314)". Both cannot be true.
- `/tmp/review-u15b/docs/requirements/glossary.md`, "Awaiting retry": still ends "and degraded mode is not built"; it also says the mark is cleared when the session ends, which no code does (R8).
- `/tmp/review-u15b/docs/STATUS.md`: only the heading changed; there is no entry for this part, though section 7 of the note lists STATUS. The first part's entry still says "Degraded mode is not built".
- `/tmp/review-u15b/packages/core/src/jobs.ts`, the comment on `JOB_CLAIM_MS`: the arithmetic (220 seconds) does not include the 5-second health call now made inside a turn's job. 225 is still under the 240-second handler limit; the margin and the comment should say so. The handler's abort signal is not passed to the check.
- State machines, "as built": does not say that in `degraded` an unmarked batch 15 minutes old is handed over (G2), nor G1's order.
- The response to D14 says tests were added for "a stale check" and "the hold". What exists is a stale job (H7) and a hold set before the job runs (H6). The cases D5 raised are untested: mutants 3, 4 and 23 are alive.

**R10 — Note — privileges.** `service_degraded()` is sound: SQL-standard body bound at creation, table schema-qualified, `search_path` pinned, EXECUTE revoked from PUBLIC, one boolean out. The application role learns only the service-wide state. `sessions.id` is granted to `psa_cross` only for `count(DISTINCT s.id)`; `count(*)` would do and the grant could be four columns.

**R11 — Note — several workers each make their own first check.** N workers finishing failing turns with the count at 5 make N health calls at once; the transaction sorts out the result (but see R2). Said as "not tested" in the note, not as behaviour.

## Mutants

Each run: `pnpm exec vitest run apps/worker/src/disclosure.test.ts -t "degraded mode"`.

| # | Mutant | Result |
| --- | --- | --- |
| 1 | handler: count `>=` to `>` | killed (H2, H3 x2) |
| 2 | drop `s.provider_failed_at > v.counted_from` | killed (H2) |
| 3 | drop the `row.state === given.from` re-check | **alive** |
| 4 | drop the `failing >= 5` re-check on entering | **alive** |
| 5 | no `counted_from` reset on a good check in `normal` | killed (H2) |
| 6 | skip `tellDegraded` in the held/failed branch | killed (H4/H5, H6, T1) |
| 7 | drop the one-hour condition | killed (T1) |
| 8 | skip the DELETE of retry timers at recovery | killed (H4/H5) |
| 9 | skip the INSERT of retry timers at recovery | killed (H4/H5) |
| 10 | do not clear `recovery_owed` | killed (H4/H5) |
| 11 | `healthy()` rethrows | killed (H3 throws) |
| 12 | held branch calls the provider | killed (H6) |
| 13 | remove the `degraded` branch in turn.ts | killed (6 tests) |
| 14 | reorder tap and overdue (G1/G2) | **alive** |
| 15 | remove the state re-read in `failTurn` | killed (G4) |
| 16 | remove `WHERE EXISTS` in `ensureHealthJob` | killed (heartbeat) |
| 17 | notice handler keeps a late degraded notice | killed (T3) |
| 18 | `called` always true | killed (G3) |
| 19 | recovery does not reset `counted_from` | **alive** |
| 20 | recovery takes no exclusive advisory lock | **alive** (said in section 8) |
| 21 | `failTurn` takes no shared lock | **alive** (said in section 8) |
| 22 | entering does not queue the health job | killed (H3) |
| 23 | the transaction ignores `row.held` | **alive** |
| 24 | tenants with no marked session are told | killed (4 tests) |
| 25 | `failingSessions` counts in `degraded` too | **alive** |
| 26 | health job not put back when "still" | killed (H4/H5, H6, T1) |
| 27 | H3 skips `tellDegraded` | killed (H3) |
| 28 | recovery queues no recovered notice | killed (H4/H5) |

20 killed, 8 alive. Rows with no test, or none that bites:
- H8: no test.
- H5's "one past its deadline is handed over": no test.
- H3's two re-checks and H5/H6's `held` re-check in the transaction: mutants 3, 4, 23.
- H5's `counted_from`: mutant 19.
- G1 before G2 for a tap on an overdue batch: mutant 14.
- G4 through the turn: tested only by calling `failTurn` directly, so "the turn goes on to call" in turn.ts is never run.
- The lock pair: mutants 20, 21.

No assertion found that cannot fail.

## Could not fault

- Deadlock between the recovery and `failTurn`: the recovery takes the advisory lock first and holds nothing while it waits. A degraded `failTurn` holds only its conversation's row before asking for the shared lock, and the recovery touches no conversation. `tellDegraded` and the recovery update `tenants` with a non-key lock, which does not conflict with the key-share locks of inserts into `jobs` and `messages`. `beginTurn`, `storeInbound` and 0019's trigger share no lock with `afterHealthCheck`.
- G4's state: `failTurn` returns `recovered` before anything is written; the lease stays the turn's; the transaction commits holding only the row lock; the re-read is a new statement under READ COMMITTED, so it sees the recovery's commit.
- A recovery against a running `retry-turn`: the running job is not deleted, the new one finds the conversation busy or idle, and the deadline timer is untouched, so P1 holds.
- `ON CONFLICT DO NOTHING` swallows nothing unrelated: the only unique constraints on `jobs` are the key and this index, and no other insert uses the type (apart from R1).
- `deferMs` leaves attempts as they were, so a held or long outage cannot kill the health job; a dead one leaves the index and the heartbeat queues another within 10 seconds; the heartbeat has its own loop.
- A health job left `running` by a dead worker: up to five minutes, as section 1 says.
- No call in degraded mode: the inline check is skipped (`called` false; the count is 0 in `degraded`), the held branch makes no check, and the fallback goes through the first part's fifteen-minute rule.
- Notices: at most once an hour, serialised by the state's row lock; recovery only to tenants owed.
- The down migration reverses the up.

## Author's response

**The fixes below were checked by the author only**: no reviewer has
read them.

| Finding | Response |
| --- | --- |
| R1 | Fixed in part: the index is for the health job of no tenant, so a job of that type queued by a tenant's role does not take its place; a test. The policy on `jobs` is not changed here: such a job, when it runs, makes one check as the real one would. Said in #357 |
| R2 | Fixed as proposed: the row is locked in one statement and the count is made in the next. Not tested with two connections |
| R3 | Not changed; said in the note, section 1, and in #357 |
| R4 | Fixed: a fault in the count or the check is caught and logged (`provider-failed count-fault`); the turn's job ends normally |
| R5 | Not changed (#357): the operator's commands are the third part's neighbourhood |
| R6 | Fixed: a partial index on the marked sessions |
| R7 | Not changed; said in the note, section 4 |
| R8 | Fixed: an ended session is not counted, told of or tried again; the cross-tenant role reads `ended_at` and no longer `id`; a test |
| R9 | Fixed: traceability, the glossary, STATUS, the comment in `jobs.ts` (225 seconds), the state machines. The response to D14 in the design review's record is not edited; what it called tests of "a stale check" and "the hold" were tests of a stale job and of a hold set before the job. Tests of the three re-checks are added now |
| R10 | Taken with R8: the count is `count(*)` and `id` is not granted |
| R11 | Said in the note, section 3 |

Mutants 3, 4, 14, 19, 23 and 25 are answered by new tests. Mutants 20
and 21 (the lock pair) stay alive, as section 8 says. Not tested still:
H8 (a health job that faults), H5's session past its deadline, and G4
through the turn. None was run again after the fixes.
