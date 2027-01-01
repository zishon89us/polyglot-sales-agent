# Gate 4 review: a handover ends by a timer (M4 unit U12, second part)

- **Date:** 2027-01-02
- **Reviewed:** pull request #474 at commit `HEAD` of `feat/m4-u12-timers` before this file was added
- **Reviewer:** an independent agent that did not write the code, working in a copy with the tests available to run
- **Result:** one High finding (a rule with no test; the code was right), three Medium, five Low, four notes. The author's response and a narrow review of the High finding's fix follow the report.

## Part A: the report, unedited

```text
GATE 4 REVIEW: M4 U12, second part (a handover ends by a timer)

RAN: packages/db/test/handover-timers.test.ts unchanged (19 passed); apps/worker/src/handover-timers.test.ts
(6 passed); five cases of apps/worker/src/disclosure.test.ts (passed); `pnpm -s run typecheck` (no output,
no error); 24 mutants plus reruns; 3 probes appended to test files and then restored.
NOT RUN: the whole suite, sessions.test.ts, close.test.ts, hand-back.test.ts, the rest of disclosure.test.ts.
`git -C /tmp/review-t status --short` prints nothing at the end. About 25 tool calls used.

VERDICT: I found no wrong behaviour in the timers themselves. I found no path that leaves a handover
with no timer for ever, no self-requeue for ever, no hot loop and no deadlock. The one High is a gap
in the tests: the worker's two handlers can be swapped or emptied and every test stays green.

----------------------------------------------------------------------------------------------------
FINDINGS
----------------------------------------------------------------------------------------------------

T1  HIGH (untested rule; the code is right today)
    apps/worker/src/handover-timers.ts:34-41; apps/worker/src/handover-timers.test.ts
    Nothing tests that each job type reaches its own function, or reaches anything at all.
    How I know:
      - M18: the `end-handed-over-session` handler calls expireDetachedHandover -> 6 passed.
      - M19: the `expire-handover` handler body does nothing -> 6 passed.
      - grep: no test but this file uses handoverTimerHandlers, and it checks only the keys and the
        refusal of a bad payload, against a database proxy that rejects everything.
      - packages/db/test calls the two functions directly, never through a claimed job.
    Effect if broken: neither timer does anything in production. The job completes as "done", so
    there is no dead job and no alert, and the hourly pass queues it again for ever.
    Fix: one worker test with a real database that queues through applyHandoverTrigger, runs
    runNextJob(cross, handoverTimerHandlers(app), { clock }) at 24 hours and at 15 days, and asserts
    detached and then closed-unanswered/expired. It should also assert that an `expire-handover` job
    for an attached handover changes nothing.

T2  MEDIUM (untested rule)
    packages/db/src/handover.ts:243-245
    L2 says a job is queued when a handover is "attached again, or taken over from detached". No test
    fails if it is queued only on creation.
    How I know: M15 (`if (made === "created") await queueSessionEnd(...)`) -> 19 passed in
    handover-timers.test.ts, and 50 passed in takeover.test.ts plus handover-staff.test.ts.
    The test "attached again before its time" calls ends(4 * DAY + 1) directly, so it never looks at
    whether a job exists.
    Medium, not High, because the hourly pass would give the job back within the hour, so the session
    ends at most an hour late.
    Fix: in that test, after the re-attachment, assert one END job due at 4 days. Add the same for
    takeOver of a detached handover.

T3  MEDIUM
    packages/db/src/handover-ends.ts:132-177 (the two loops), comment at :149
    One failing handover aborts the whole pass, for every later handover and every later tenant.
    The comment "a handover being acted on holds up only itself" is false.
    How I know: a probe appended to handover-timers.test.ts (restored). Two attached handovers with no
    jobs; another connection held `FOR UPDATE` on the one with the lowest id; the pass ran on a pool
    with lock_timeout=400. It printed:
      "PROBE rejected 55P03; timers queued 0 of 2 handovers"
    The production pool sets lock_timeout (packages/db/src/connect.ts:43), so the same happens there.
    Both loops are `ORDER BY id` with no try/catch, so the same handovers and tenants lose out each
    time. A persistent failure in one tenant (for example a statement timeout on its listing query)
    denies L9 to every tenant after it for ever. The only sign is one warn line per hour that names
    `expire-handover` (main.ts:216), which is the wrong name for half the cases.
    Not proven: that any failure is persistent in practice. A single lock timeout heals at the next
    hour.
    Fix: catch per handover and per tenant, carry on, count the failures and report once (or rethrow
    an aggregate at the end). Consider `FOR NO KEY UPDATE SKIP LOCKED`: a handover someone is acting
    on is by definition being handled. Add a test like the probe.

T4  MEDIUM (test quality)
    packages/db/test/handover-timers.test.ts, the L9 describe
    Whether the pass visits more than one tenant is decided by a coin.
    How I know: M12 (`tenants.rows.slice(0, 1)`) run five times gave pass, fail, pass, pass, fail.
    M13 (`slice(-1)`) passed. M14 (`slice(1)`) failed. Tenant ids are random, all handovers belong to
    one tenant, and the pass orders by id.
    No test asserts that a job queued by the pass carries its own handover's tenant_id either.
    Fix: give both tenants a handover with no job; assert one job each with the right tenant_id.

T5  LOW (untested rule)
    packages/db/src/handover-timers.ts:37
    L2's "rounded up" is untested. M1 (ceil -> floor in queueSessionEnd) -> 19 passed. The L3 twin is
    tested (M2 caught).
    With floor the job could run up to 1 ms early and requeue itself at the same past time until the
    millisecond has gone by: a hot loop, bounded at 1 ms.
    Fix: copy the "123 microseconds" test for sessions.last_message_at.

T6  LOW
    apps/worker/src/handover-timers.ts:67
    `repeatedly` runs two or more passes at once when a pass outlasts the interval.
    How I know: a probe (restored) with a 3.5 s pass and a 1 s interval printed
    "PROBE most passes at once: 4".
    Harmless to the data, because the row lock and the re-check hold (M10 and M11 were caught). With
    T3 it multiplies lock waits.
    Fix: an in-flight flag, or a loop of pass then sleep(everyMs, signal) as runWorker does.

T7  LOW
    apps/worker/src/main.ts:209-219 and :237; apps/worker/src/handover-timers.ts:56-70
    Start and stop, by reading and one probe:
    (a) `await repeatedly(...)` holds back runWorker until the first pass has gone through every
        tenant and handover, one transaction each. On the first deployment that is every open
        handover. The pass takes no signal, so SIGTERM during it is not honoured until it ends.
    (b) On abort the interval is cleared, but a pass in flight is not awaited. main then calls
        closeDatabase(app) and closeDatabase(cross) under it. Each handover's transaction is atomic,
        so no data harm; expect a stray "loop-error" warn after "stopped", or a delayed exit.
    (c) If `failed` throws, the error escapes. Probe: "first pass with a throwing reporter: rejected
        log". At start that lands in main's catch as could-not-start and exit(1). On a tick it is an
        unhandled rejection from `void once()`. The reporter is `log` to stdout, so this is unlikely.
    Fix: do not await the first pass (or bound it), keep the promise of the pass in flight and await
    it before closeDatabase, and wrap `failed` in try/catch.

T8  LOW
    packages/db/src/handover-timers.ts:22-23, :40, :67
    Two guards are untested, and a null time becomes 1970.
    - M4 (drop `AND s.ended_at IS NULL`) -> 19 passed.
    - M5 (drop `AND state = 'detached'` in queueExpiry) -> 19 passed.
    - `ms()` tests only for undefined. A row whose computed time is SQL NULL gives
      new Date(Number(null)), which is 1970-01-01: a job due at once. Not reachable today, because
      the state guard and the check "a detached handover has its time" stand in front, but nothing
      tests those guards.
    Fix: treat null as undefined in `ms`; a test that queueExpiry on a waiting handover returns false
    and queues nothing.

T9  LOW (documents)
    - docs/design/architecture.md:524-526 still says creating or cancelling timers happens in one
      transaction "so a timer cannot outlive the state it belongs to". The two rows below it now say
      "never cancelled", and these timers do outlive their state by design (L10).
    - architecture.md:536, the "Session end" row, does not mention the hourly pass, though the pass
      covers it too. Neither row says "at each start of a worker".
    - docs/design/notes/m4-u12-handover-ends.md, line 1 and following: "Status: built ..." and, in the
      same paragraph, "Nothing of it is built". Section 8 also still says "none is built".
    - packages/db/src/handover-ends.ts:149: the comment T3 shows to be false.
    - packages/db/src/handover-timers.ts:29: "The caller holds the conversation's lock" is not true of
      the pass, which holds only the handover's row. Harmless: a stale time only makes the job early,
      and it requeues.

T10 NOTE (design consequence, section 5 h)
    A handover whose job always fails gets a new job from the pass every hour. Each dies after its
    attempts with an operator alert. That is one alert and one dead row per hour per such handover,
    without end. The design accepts it; nobody has said what bounds it.

T11 NOTE
    packages/db/src/handover-timers.ts:66, handover-ends.ts:103, handover.ts:178
    14 days is `timestamptz + n * interval '1 day'`. That is calendar arithmetic in the session's
    TimeZone, so 335 or 337 hours across a clock change if a connection's zone has one. The three
    places use the same expression, so they agree as long as all connections share a zone. I did not
    check what zone the pools set.

T12 NOTE
    packages/db/src/handover-timers.ts:96-106
    expireHandover writes the audit entry whether or not its UPDATE matched a row. Both callers hold
    the row and have seen it detached, so it is right today. Checking rowCount would make "one entry
    per expiry" hold by construction.

T13 NOTE (tests)
    Section 5 b is tested one call after another only. No test has two transactions (a timer job
    against an inbound message or a takeover; the pass against a running job), unlike 5 c for close.

----------------------------------------------------------------------------------------------------
WHAT I CHECKED AND FOUND SOUND (by reading unless a mutant is named)
----------------------------------------------------------------------------------------------------
- Every way in and out. Handovers are inserted, and session_id set, only in applyHandoverTrigger.
  `detached` is set only in openSession and detachHandover. sessions.ended_at is set only in
  openSession. Each queues the right job in the same transaction. hand-back and close set
  session_id to NULL (hold.ts:409), so an old END job finds "nothing".
- No hot loop. "again" is reached only when the moment is after `at`, the new run_at is ceil of that
  moment, and both the claim and `stamp` read the database's clock.
- No self-requeue for ever: END requeues only while the session is open and attached (once a day).
  EXPIRE requeues only while detached and not yet due.
- Lock order. Timer jobs take contact, conversation, then the handover row, then the session (in
  openSession). namedFor and takeOver take contact, conversation, session, then handover. The
  handover/session order differs, but every such path holds the conversation's lock first, so they
  cannot interleave. The pass and endHoldsOf take handover rows only and wait for nothing else while
  holding one. I did not trace every writer of sessions in outbound.ts for the conversation lock.
- Tenant isolation. The cross role only lists tenant ids. All reads and all queueing run in
  withTenant. A job for another tenant's handover finds nothing (tested). The payload is validated
  before any query (M20 and M21 caught). The tenant comes from the job's row.
- Audit. expireHandover is the only place that writes `expired`. All three paths (timer, trigger,
  takeover via applyHandoverTrigger) go through it (M3 caught, in two tests). A close by staff of a
  handover 14 days old keeps the staff reason (tested).
- disclosure.test.ts: the five assertions are still exact lists (`toEqual([{type: "end-handed-over-
  session"}])`), so they are not weakened: any extra job still fails them.

----------------------------------------------------------------------------------------------------
MUTANTS (DT = packages/db/test/handover-timers.test.ts; WT = apps/worker/src/handover-timers.test.ts)
----------------------------------------------------------------------------------------------------
 #   file                 change                                               run  result
 M1  db handover-timers   queueSessionEnd ceil -> floor                        DT   NOT caught
 M2  db handover-timers   queueExpiry ceil -> floor                            DT   caught
 M3  db handover-timers   expireHandover writes no audit entry                 DT   caught (2 tests)
 M4  db handover-timers   queueSessionEnd: drop `s.ended_at IS NULL`           DT   NOT caught
 M5  db handover-timers   queueExpiry: drop `state = 'detached'`               DT   NOT caught
 M6  db handover-ends     L2 "again" without queueing                          DT   caught (2)
 M7  db handover-ends     expiry due `<=` -> `<`                               DT   caught
 M8  db handover-ends     L3 "again" without queueing                          DT   caught (2)
 M9  db handover-ends     pass ignores `running` jobs                          DT   caught
 M10 db handover-ends     pass: no re-check of jobs under the row lock         DT   caught
 M11 db handover-ends     pass: no row lock                                    DT   caught
 M12 db handover-ends     pass: first tenant only (slice(0,1))                 DT   NOT caught 3 of 5
 M13 db handover-ends     pass: last tenant only (slice(-1))                   DT   NOT caught (1 run)
 M14 db handover-ends     pass: skips first tenant (slice(1))                  DT   caught (1 run; luck)
 M15 db handover.ts       queueSessionEnd only when made === "created"         DT   NOT caught
                          same mutant, takeover.test.ts + handover-staff.test.ts    NOT caught
 M16 db handover.ts       detachHandover: no queueExpiry                       DT   caught
 M17 db sessions.ts       openSession: no queueExpiry                          DT   caught (3)
 M18 worker timers        END handler calls expireDetachedHandover             WT   NOT caught
 M19 worker timers        EXPIRE handler does nothing                          WT   NOT caught
 M20 worker timers        named(): no identifier check                         WT   caught
 M21 worker timers        final: true -> false                                 WT   caught
 M22 worker timers        repeatedly: no clearInterval on abort                WT   caught
 M23 worker timers        repeatedly: no `signal.aborted` check                WT   caught
 M24 worker timers        repeatedly: a pass's error is not caught             WT   caught
 Every mutant was restored with `git checkout -- <file>`.

----------------------------------------------------------------------------------------------------
NOT LOOKED AT
----------------------------------------------------------------------------------------------------
- closeHandover, close.test.ts and migration 0030 (out of scope as instructed).
- outbound.ts beyond its call sites of detachHandover and applyHandoverTrigger. In particular I did
  not check whether every statement there that locks a session or a handover holds the
  conversation's lock first.
- The RLS policies on jobs and audit_log themselves (inferred from tests that pass).
- docs/design/data-model.md, the plan, traceability, API and OpenAPI.
- state-machines.md beyond the passages on timers, H2 and "The hold, as built".
- sessions.test.ts, hand-back.test.ts, close.test.ts and all but five cases of disclosure.test.ts were
  not run, so I cannot say the whole suite is green.
- Behaviour under a real multi-worker load, and the time zone setting of the pools (T11).
```

## Part B: the author's response

The High finding, T1, was a missing test and is fixed by a test. A
narrow review of that fix is Part C. Every other fix is **checked by
the author only**; the mutants the reviewer found not caught were run
again by the author after the fixes, with the results below.

| Id | Severity | Answer |
| --- | --- | --- |
| T1 | High | **Fixed.** A worker test against a real database: the pass queues the job, the worker claims it with `runNextJob` and the real handlers, and the handover goes from waiting to detached to closed as expired. It also shows that each job does nothing to a handover in the other's state. M18 and M19 are now caught, and so is the expiry handler ending a session |
| T2 | Medium | **Fixed.** The re-attachment test asserts one job for the new session's end, due at the right time; a new test does the same for a takeover of a detached handover. M15 is caught (2 tests) |
| T3 | Medium | **Fixed.** A handover whose row is held is passed over (`SKIP LOCKED`) and gets its job at the next pass. A tenant or a handover that fails no longer stops the others; the pass then throws once, with the code `handover-timers-incomplete`. Tests for both. The false comment is gone, and the log line names both jobs |
| T4 | Medium | **Fixed.** Both tenants have a handover with no job; the test asserts one job each, in its own handover's tenant. M12 and M13 are caught |
| T5 | Low | **Fixed.** The 123-microsecond test, for a session's end. M1 is caught |
| T6 | Low | **Fixed.** One pass at a time; a time that comes while a pass runs is let go. Test |
| T7 | Low | **Fixed.** (a) The worker no longer waits for the first pass. (b) It waits for a pass that is running before it closes the database. (c) A reporter that throws is ignored. Tests for (b) and (c). **Not fixed:** a pass in flight is not interrupted by the stop signal; the worker waits for it |
| T8 | Low | **Fixed.** A null time is no time. Tests for both guards. M4 and M5 are caught. **A mutant of the null check alone is not caught,** because no state the database allows reaches it; it is a second guard |
| T9 | Low | **Fixed.** The architecture's paragraph on timers, its two rows, the note's status and section 8, and the two comments |
| T10 | Note | **Left, and recorded here.** A handover whose job always fails gives one dead job and one alert an hour. Nothing bounds it. An operator who sees the alert is meant to act; a bound is a later choice |
| T11 | Note | **Fixed.** The pools set no time zone, so the three places now add `24 hours` times 14, which no clock change alters |
| T12 | Note | **Fixed.** An expiry that closed no row writes no entry, and says so. Test |
| T13 | Note | **Partly.** One test has a timer's job wait on a second transaction that holds the conversation, and then read what that one left. The pass against a running job, and a takeover against a timer, are still tested one call after another only |

### A change to what was designed

Rule L9 said each handover's row is held while its job is looked for.
After T3 a held row is passed over, and a failure does not stop the
pass. The note's row L9 now says so.

### The author's mutants, after the fixes

`DT` is `packages/db/test/handover-timers.test.ts` (26 tests); `WT`
is `apps/worker/src/handover-timers.test.ts` (8 tests). One at a
time, each file restored afterwards.

| Mutant | Run | Tests that failed |
| --- | --- | --- |
| M1: a session's end rounded down | DT | 1 |
| M4: no check that the session is open | DT | 1 |
| M5: no check that the handover is detached | DT | 1 |
| M12: the first tenant only | DT | 6 |
| M13: the last tenant only | DT | 2 |
| M15: a job only when a handover is created | DT | 2 |
| M18: the session-end handler expires | WT | 1 |
| M19: the expiry handler does nothing | WT | 1 |
| New: the expiry handler ends a session | WT | 1 |
| New: a tenant's failure stops the pass | DT | 1 |
| New: an audit entry with no row closed | DT | 1 |
| New: two passes at once | WT | 1 |
| New: a null time read as a date | DT | **0 (not caught; see T8)** |

## Part C: a narrow review of the fix to T1

A second independent agent read the fix to T1 and nothing else. It
could not run tests. Its report, unedited:

```text
T1: put right

Basis: by reading only; nothing was run. Files read: /tmp/review-n/apps/worker/src/handover-timers.ts, /tmp/review-n/apps/worker/src/handover-timers.test.ts, /tmp/review-n/packages/db/src/handover-ends.ts, handover-timers.ts, jobs.ts (lines 60-329), sessions.ts (openSession), and seedTenant in /tmp/review-n/packages/db/test/harness.ts.

1. Is T1 put right? Yes. All three mutants fail an assertion in the new test (line numbers in handover-timers.test.ts).
   - Mutant 1 (END handler calls expireDetachedHandover): fails at line 256, `expect(await queued()).toEqual([END_HANDED_OVER_SESSION_JOB])`. The handover is waiting, so expireDetachedHandover answers "nothing" and queues nothing; the claimed job is deleted on completion, so the queue is []. Lines 254 and 255 still pass.
   - Mutant 2 (EXPIRE handler does nothing): fails at line 281, `expect(await handover()).toEqual({ state: "closed-unanswered", reason: "expired", attached: false })`; the state is still "detached". Lines 249-251 pass under this mutant, because that step expects no change.
   - Mutant 3 (EXPIRE handler calls endHandedOverSession): fails at line 281 as well, NOT at 249-251. At line 249 the wrong function answers "again" and replaceJob swaps the queued END job for a new END job, so lines 250 and 251 still hold. At line 280 the handover is detached, endHandedOverSession answers "nothing", and the state stays "detached".

2. Mutants that the new test plus the older tests would still not catch:
   a. Swallowed error: `try { await endHandedOverSession(...) } catch {}` (same for the other handler). No step makes the act throw, so every assertion holds. This is the second half of T1's stated effect (job completes as done with no alert); see R1.
   b. A handler that does both acts (END calls endHandedOverSession then expireDetachedHandover, or EXPIRE calls both). Every step passes, because each "other job" step is run while the other act is not yet due; see R2.
   c. Handover id taken from `job.subjectId` instead of `job.payload.handoverId`. The test inserts both with the same value, and the older `job()` helper (line 41) derives subjectId from the payload. Every queueing path sets them equal, so this is equivalent in practice; Note only.
   d. Wrong tenant id: only one tenant is seeded, so nothing proves the handler scopes by `job.tenantId`. I found no realistic wrong value a mutant could pass that still passes: null is refused by `named`, and any other id gives "nothing" and fails line 256. Not a finding.
   e. Missing `await` (`void endHandedOverSession(...)`): the job completes before the act. The test would very probably fail at 256 or 264 because the act takes many round trips, but that is a race, not a guarantee.

3. Does it pass for a wrong reason? No, with two weak steps.
   - `run()` cannot answer "done" when nothing was claimed: it returns "none" when `ran` is false, and a throwing handler gives "retry" or "dead".
   - "done" alone only says a job was claimed and the handler returned undefined. The discriminating assertions are the state and queue checks at 256, 264-265, 281 and 286-293.
   - Lines 249-251 and 273-274 hold whether or not the handler did anything, and 249-251 also hold under mutant 3. They show only "no harm when the other act is not due".
   - The helper does not cause a wrong claim. It sets every queued job of the other type 900 days out and the wanted type to now, CLAIM takes only queued jobs with `run_at` due, and there is never more than one queued job of a type at any `run()` call (replaceJob cancels before it enqueues). `run()` does not assert the claimed job's type, which would be a cheap extra check.
   - The helper overwrites `run_at`, so this test says nothing about when a timer is due. The file header says that is tested in packages/db/test/handover-timers.test.ts, which I did not read.

4. Is any High finding open in the fix itself? None found.

New findings

R1 - Medium - apps/worker/src/handover-timers.test.ts, lines 237-294 (handlers at handover-timers.ts 34-41). No test shows that a failure of the act fails the job; mutant 2a survives. To put right: add one case per handler where the act throws and assert the run is not "done". For example, give `handoverTimerHandlers` a Database whose pool rejects while `runNextJob` claims on the real `workerPool`, then expect "retry" and the job still queued with `last_error` set.

R2 - Low - same file, lines 242-251 and 267-274. The title's "neither job does the other's work" is not shown: a handler that does both acts passes, and mutant 3 is caught only by the final step. In production the extra act is guarded by its own due check, so the effect is small. To put right, reorder two steps:
   - Run the stale EXPIRE job after the 25-hour shift at 259-262 and before the END job; expect still `waiting`/attached and queue [END].
   - Run the stale END job after the 15-day shift at 277-279 and before the EXPIRE job; expect still `detached` and no `handover.expired` audit row.

R3 - Note - same file, lines 230-234. `run()` does not check `ran.job.type === type`. It is correct today by construction; returning or asserting the type would keep it correct if seeding later queues other jobs.

What would settle the rest: running mutants 2a and 2b against the suite would confirm R1 and R2, which I judged by reading only.
```

### The author's response to Part C

T1 is put right and no High finding is open. The three new findings
are fixed, **checked by the author only**:

| Id | Severity | Answer |
| --- | --- | --- |
| R1 | Medium | **Fixed.** For each handler, an act that fails (a database that cannot be reached) ends the run as `retry`, with the job kept and its error recorded. The author ran both "swallowed error" mutants: each fails 1 test |
| R2 | Low | **Fixed.** The two steps are reordered as proposed: each job is run when the other's act is due, and does not do it. The author ran both "does both acts" mutants: each fails 1 test |
| R3 | Note | **Fixed.** `run()` asserts the type of the job that ran |

The full `make check` (4,485 tests) ran before these three test
changes; after them only the worker's test file was run locally (10
tests), and CI ran the whole suite.
