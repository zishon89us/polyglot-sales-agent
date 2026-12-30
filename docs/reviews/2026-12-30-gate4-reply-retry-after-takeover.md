# Gate 4 review: a reply being sent at a take is not tried again (#457)

Reviewer: an independent subagent that did not write the change, on
2026-12-30, in a copy of the repository; it ran three test files,
seven mutants and a probe of its own. Its Part B is the narrow check
of two fixes made after the review of #456. Its report is below,
unedited. The author's response follows it.

---

# Gate 4 review: a reply being sent at a take is not tried again

**Verdict: no High finding. One Medium (S1) needs a decision before merge; six Low. Part B: H1 and H2 are both fixed.**

The UPDATE does what rule A2 says on the paths the tests name, and all five mutants of it were killed. S1 is a conflict between A2 as built and A4 that no test covers.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| S1 | Medium | `packages/db/src/outbound.ts:1985-2001`; `packages/db/src/handover.ts:245-256`; note rules A2 and A4 (lines 113, 115) | A reply kept at a limit handover gets two different fates when staff then take the session (A4, `made: "held"`). If it is still `pending` at the take, it is sent after the take, because A4 says "nothing is discarded". If it was `sending` at the take and comes back for a retry, the new UPDATE discards it. The customer then gets "A person will reply." and never the kept reply. The note's A2 wording ("the reason `staff` is on the handover") allows the discard, but A4 contradicts it, and no test covers either half. | Temporary probe in `takeover.test.ts` (removed). Case A (limit handover with `keepReplies`, reply `sending`, take, retryable refusal): reply `discarded`, system-reply `pending`. Case B (same, reply `pending` at the take): `claimNextSend` returned the assistant reply and then the system reply, and both ended `sent`. | Decide which rule wins. Either an A4 take also discards `pending` replies with no unknown outcome, as the hand-back in A5 already does. Or the retry is discarded only when the reply was created before a take made by the trigger `staff`. State the choice in A4 and add both cases as tests. |
| S2 | Low | `packages/db/src/outbound.ts:2094`; `apps/worker/src/handlers.ts:435-440` | `recordSend` still returns `{ next: "retry", waitMs }` for a reply it has just discarded. The worker defers the send job by 2 s or 8 s and reports nothing. The re-run finds nothing to send, which is harmless and cannot loop. But a message queued behind it (a staff message, once U14 exists) waits that long for nothing, and no log line says a reply was dropped. | Read of the handler: `decision.next === "retry"` returns `{ deferMs: decision.waitMs }`; there is no `report` call for this case. | Return a distinct decision, or `deferMs: 0` plus a `report("reply-discarded", …)` line, when the UPDATE's row count is 1. |
| S3 | Low | `packages/db/test/hand-back.test.ts:667-720` | The lock-order test asserts nothing about what the acts did. A run where every take answers `not-found` or `not-holder` and `finishTurn` answers `lost-lease` passes. The "≤ 1 open handover" check cannot fail on its own, because the unique index would turn a violation into a rejected promise, which the first assertion already catches. `recordSend` is not among the acts. | Read of the test: only `status === "rejected"` and the count are asserted. | Assert per run that at least one take returned `taken`, and on odd runs that the release or the hand-back returned its own result. Add a `recordSend` retry to the acts. |
| S4 | Low | `packages/db/test/takeover.test.ts` ("an outcome nobody knows…"); `hand-back.test.ts` | Gaps in the A2 tests: (a) the unknown-outcome case asserts only "not discarded", not that the reply is `pending` and claimable; (b) no case for a hand-back and a reply at the same stamp, so `>=` against `>` is unpinned; (c) no case for a retry after a release (reason `staff`, no holder), or for a failed or last-attempt outcome after a take. | Read of the tests. I did not run the `>` mutant. | Add those cases. |
| S5 | Low | `packages/db/src/outbound.ts:1994-1996` | The first EXISTS covers only `waiting` and `in-progress`. A staff handover that leaves those states other than by hand-back (the session ends and it becomes `detached`) sets no `turns_counted_from`, so a retry arriving then is kept. This needs a session to end within the 2 s or 8 s retry wait, so it is close to impossible; it is also not stated in the note. | `turns_counted_from` is written only at `hold.ts:446` (hand-back). | State it in A2 as accepted, or match on any handover of the session that ever had `staff`. |
| S6 | Low | `packages/db/test/hold-ends.test.ts:179-213` | The forced-order test polls `pg_stat_activity` for at most about 2 s (200 × 10 ms). On a loaded machine it can throw "not 2 waiting". When it throws, the `taking` and `removing` promises are never awaited. It counts any backend of the database waiting on a lock, not the two it means; that is fine in a private database. It cannot hang, because `finally` rolls the blocker back. | Read of the test; it passed once here. | Raise the budget to 10 s or more, and await or `allSettled` both promises in `finally`. |
| S7 | Low | `packages/db/src/signin.ts:501-509` | (a) If the `SELECT … FROM users … FOR NO KEY UPDATE` returns no row, nothing is locked and the code goes on silently. (b) A sign-out now waits behind any act that holds the user's row `FOR SHARE` (a take, release or hand-back waiting for a conversation's lock), with no `lock_timeout`. The wait is bounded only by those transactions being short. (c) The new `now` option of `endSession` is not passed by any test in this diff; `auth.ts` passes `now()`. | Read of the code. The tests run as the app role and pass, so privilege and row-level security allow the lock on the ordinary path. | Note (b) in section 7. Add one case that passes `now` with a run-out session judged on the injected clock. |

## Answers to the questions

**A1 (what a retry leaves, and whether the condition is right).**
- A retry leaves `status = 'pending'`, `sending_at = NULL`, `send_not_before = now + 2 s or 8 s`, `send_attempts` unchanged, and `unknown_outcomes` raised by 1 only for an unknown outcome.
- The UPDATE fires only for an assistant reply that `apply` has just put to `pending` with `unknown_outcomes = 0`. That is only a retryable refusal with no earlier unknown outcome. It never fires for `sent`, `failed` or an unknown outcome.
- The discarded row has `send_not_before = NULL`, the same as M3's discard at `handover.ts:251-255` and the hand-back's at `hold.ts:441`.
- The return value and the worker's use of it are S2.

**A2 (the two EXISTS clauses).**
- `turns_counted_from` is nullable and written only by the hand-back, so a session with no staff never matches the second clause.
- Both `created_at` (`outbound.ts:483-485`, explicit, from `stamp`) and `turns_counted_from` come from `stamp`, which is `clock_timestamp()` or the injected time. Same clock.
- A reply created after a hand-back whose retry must be kept is tested, and mutant M5 shows the test bites.
- A kept reply later taken by staff is S1.
- A fallback reply: `guardrail_fallbacks` and the two-fallbacks rule run only under `decision.next === "sent"`, so a discarded row is never read there.

**A3 (reopening inbound messages).** After this discard the customer's messages stay handled, with `answered_by` pointing to the discarded reply. That is the same as after a take's discard and a hand-back's discard, neither of which reopens anything. Only `beginTurn`'s discard reopens (`outbound.ts:222-229`).

**A4 (the lock-order test).**
- The acts are concurrent: the pool has 6 connections for 4 or 6 acts.
- `withTenant` has no retry, so a deadlock would surface as a rejected promise (40P01) and the assertion would show it.
- The weaknesses are S3.
- The new UPDATE takes no new lock: it writes only the message row already locked, and reads handovers and sessions unlocked under the conversation's lock, which the take and the hand-back also hold.

**A5.** See the mutants below.

## Part B

**H1: fixed.** `ranOut()` now runs after the sign-in, and the test asserts two session rows before the sign-out and the `signed-out` audit entry. Mutant MB1 fails it.

**H2: fixed.** `endSession` takes the user's row and then the session's. Mutant MB2 fails the two-at-once test at run 0.

Lock order, no cycle found:
- `finishSignIn` (`judge`) and `useLink` take the user's row `FOR NO KEY UPDATE` before deleting sessions, the same order as `endSession`.
- `useSession` takes only a session row and reads users without a lock, so there is no cycle with `endSession`.
- `takeOver` and `attachedFor` take the user's row `FOR SHARE` first, holding nothing.
- `endHoldsOf` goes user row then handover row, the same order as a removal.
- A foreign key's `KEY SHARE` does not conflict with `NO KEY UPDATE`.

**B3.** The forced-order test does force "the take has the user's row, the removal waits". The blocker holds only the conversation's row. The take has already taken its user's row `FOR SHARE` and the contact, then waits on `lockConversation`. The removal can then wait only on the user's row. If the removal went first, the take would answer `no-such-user` and the test would fail.

**New findings:** S6 and S7.

## Mutants tried

All source files were restored with `git checkout`; `git status` is clean and `.vitest` is removed.

| Mutant | File run | Result |
|---|---|---|
| M1: the UPDATE never runs | `takeover.test.ts` | Killed: "is not touched by the take; … it is discarded" |
| M2: `'staff' = ANY(h.reasons)` dropped | `takeover.test.ts` | Killed: "with no take … handed over with no staff in it" |
| M3: `unknown_outcomes = 0` dropped | `takeover.test.ts` | Killed: "an outcome nobody knows…" |
| M4: second EXISTS never true | `hand-back.test.ts` | Killed: "being sent through a take and a hand-back" |
| M5: second EXISTS is `turns_counted_from IS NOT NULL` | `hand-back.test.ts` | Killed: "a reply of after the hand-back … is tried again" |
| MB1: ended sessions count as live at sign-out | `hold-ends.test.ts` | Killed: "the other session having run out…" |
| MB2: no user-row lock in `endSession` (run together with MB1) | `hold-ends.test.ts` | Killed: "signing out of their two sessions at once", run 0 |

Baselines: takeover 35/35, hand-back 26/26, hold-ends 14/14.

One temporary probe was added to `takeover.test.ts` for S1 and removed with `git checkout`.

## Checked and found sound

- No ordinary path with no staff is touched: a null `turns_counted_from` and the `staff` condition keep it out, and M2 and M5 prove the tests hold that.
- The stale path in `claimNextSend` (`outbound.ts:1796-1816`) resends a reply once with `unknown_outcomes` raised by 1. That matches the note's "left as M3 leaves it".
- `apply` cannot miss: the row is locked `FOR UPDATE` in `sending` just before.
- The UPDATE runs before the `sent` block and cannot affect disclosure, early receipts or the fallback count.
- The token-rejected write still happens for a discarded reply, which is correct.

## Not checked

- `apps/api` route tests and the worker's own tests; only the three `packages/db` files were run.
- Whether `STATUS` and the note's "built so far" text match this change.
- `finishPasswordChange` and `removeUser` bodies were read only at grep level (lock statements), not line by line.
- The `>=` against `>` mutant, and repeat runs of the concurrency tests to look for flakes; each ran once.
- A reply `sending` at a non-staff handover ("requested") is still retried after "a person will reply". That is M3's behaviour and A2 says it stays; I did not check it against M3's note.

---

## Author's response

No High finding. The fixes are checked by the author only.

| Id | Answer |
| --- | --- |
| S1 | **Decided for A4: such a take discards nothing, so the retry is kept.** The retry is now discarded only when a take made the handover (its first reason is `staff`), or after a hand-back. A reply kept at a limit in a session staff then take is sent whether it waited or was being sent; a test runs both. The note's A2 says so, and names what this leaves: a take that attaches a detached handover again |
| S2 | Not changed, and stated in the note: the step still answers "try again", so its job comes back once and finds nothing, and no log line says a reply was dropped |
| S3 | In part: each run asserts that one of the two takes got the conversation. A send's retry is not among the acts |
| S4 | (a) fixed. (b), (c) not done |
| S5 | Stated in the note as accepted |
| S6 | Fixed (in #456's test file, here): ten seconds, and both calls are awaited whatever happens |
| S7 | Not changed. (b) is true: a sign-out waits behind a take, a release or a hand-back of the same user that waits for a conversation |
