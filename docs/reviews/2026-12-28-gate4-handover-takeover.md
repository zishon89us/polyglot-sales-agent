# Gate 4 review: a staff user takes a conversation over (#454)

Reviewer: an independent subagent that did not write the change, on
2026-12-28, in a copy of the repository; it ran the new test file and
four mutants. Its report is below, unedited. The author's response
follows it.

---

# Gate 4 review: a staff user takes a conversation over

**Verdict: no High finding. Two Medium (one behaviour, one test gap) and seven Low; fit to merge once T1 and T2 are fixed or accepted in writing.** `takeover.test.ts` passes 24/24 and `handover-staff.test.ts` 14/14 on the unchanged tree. T1 was found by reading only and has not been reproduced.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| T1 | Medium | `packages/db/src/outbound.ts` `applyRateLimit` (about 727-888; the insert at about 863) | A turn can still send the customer a system message in a session staff have just taken. A1 says every place a turn ends checks for a handover; this one does not. | The worker calls `joinHandover` (turn.ts:591) and then `applyRateLimit` (turn.ts:660) in separate transactions. A take that commits between them is not seen: `applyRateLimit` checks the lease and `openSession` only, then inserts a `system-reply` rate notice, discards pending replies and marks the batch `rate_paused`. `waitingHandover` is called only at outbound.ts:380, 597, 1032 and 1231. The window is narrow (no model call in it) and the message is a notice, not an answer, hence Medium. No test covers it. | In `applyRateLimit`, after the lease check, call `waitingHandover`; if set, mark the batch handled, release the lease and return a handed-over value. Add a test with a take between the two steps. |
| T2 | Medium | `packages/db/src/hold.ts:24-28`; `takeover.test.ts` | Half of the "signed in" rule is untested: the 12-hour total limit. | Mutant 1 removed the `created_at + totalMs` clause and all 24 tests passed. Every test session has `created_at = last_used_at`, so only the idle limit is ever exercised. With the clause lost, a hold would stay in force past the dashboard session's real end. | Add a case with `last_used_at` recent and `created_at` over 12 hours old: a second user takes it, and `silenceRanOut` ends the hold. Add a boundary case at exactly the limit (`<` here against `>=` in signin.ts). |
| T3 | Low | `outbound.ts:1430-1437`; `takeover.test.ts:456` | The A15 check for an `in-progress` handover is untested. | Mutant 2 narrowed the check to `state IN ('waiting')` and all 24 passed. The state is not reachable until A7 is built, so this is latent. | Add the A15 case with the handover set to `in-progress`, as the test at line 299 does. |
| T4 | Low | `takeover.test.ts:434` | The test name says "its messages are dealt with" but nothing asserts it. | It asserts only `end === "handed-over"` and `sent()` empty; there is no check of `handled_at`. | Assert zero inbound rows with `handled_at IS NULL`, as line 264 does. |
| T5 | Low | `takeover.test.ts` (missing cases) | Section 7's concurrency tests and several orders asked about are not there. | Missing: a take against `finishTurn` and against `storeInbound` run concurrently (only sequential cases at 434 and 456); the emergency path with a hold not in force; a take of an unheld `in-progress` handover; a staff-only handover detached at session end and then re-attached by a customer trigger (told once) or by a take (told nothing); what the customer is sent in the emergency case at line 540. Removing `lockContactOf` from `takeOver` would break no test. | Add the both-orders loop of section 7 for take against a turn's end and against `storeInbound`, plus the listed cases. |
| T6 | Low | `packages/db/src/handover.ts:271-272`, `toldThisAttachment` | Dead branch: `toldThisAttachment` can never be true where it is called. | It is reached only when the open handover's reasons are `staff` alone, and nothing tells the customer for such a handover. In `joinHandover`, `given.tapped ||` is likewise redundant: the tap's trigger has already told, so `live.rowCount` is 1. Harmless, untested. | Keep as a guard and say so in a comment, or remove. |
| T7 | Low | `docs/STATUS.md:1565-1567` | "a conversation taken over stays the staff's until its session ends" is not true of the code. | `silenceRanOut` ends a hold whose holder's sessions ran out (1 hour idle) at the customer's next message, and the handover detaches 24 hours later while the session lives on; the test at line 517 shows exactly this. Lines 1564-1565, "a turn in flight stores no reply", are also contradicted by T1. | Reword: silent until the session ends, or until 24 hours after a hold that lapsed. |
| T8 | Low | `hold.ts:204` (`already`); `docs/STATUS.md:1567` | A lapsed hold comes back in force when its holder signs in again, and the asker's own lapsed hold is answered `already`. D4 says a hold "never comes back". | The clearing at sign-in is not built. The note's status paragraph lists "sign-in" as not built; STATUS names only "removal and sign-out". | Name sign-in in STATUS. Until it is built, optionally have `takeOver` end and re-take the asker's own hold when it is not in force, so the audit log shows it. |
| T9 | Low | `hold.ts:186-192` | `takeOver` accepts any user row that is not removed, including an invited user with no password, and does not require a live dashboard session. | The check is `removed_at IS NULL` only. Such a hold is immediately not in force, so it cannot block anyone, but it still silences the session. Not reachable without a route. | Leave for the route to guarantee, and state that in the function's comment; or require `signedIn` for the asker. |

## Answers to the questions

1. **takeOver against section 4 and A2-A4: sound.**
   - A missing or other-tenant conversation makes `lockContactOf` lock nothing (the subquery is null under RLS), and `lockConversation` then returns `not-found`.
   - The asker's `FOR SHARE` re-checks `removed_at` after waiting, under read committed.
   - For a session that is over, `openSession` clears the hold first, so the answer is `no-active-session`, not `not-holder`; that is right, since nothing is held any more.
   - The hold `UPDATE` uses `result.handoverId`, so after a 14-day close it writes the new row. State is always `waiting` or `in-progress` there, so no check can fail.
   - A handover attached to another session throws before any write.
   - `hold_ended_at` left set during a later hold is read only on the unheld path of `silenceRanOut` and is overwritten by the next `endHold`.
2. **`signedIn` is the exact negation of `ENDED`** (`<` against `>=`, both limits, same constants). `psa_app` has SELECT and a tenant policy on `user_sessions` (migration 0021). The positive case is proved as the app role by the tests at lines 322 and 506.
3. **The `told` rule: every order gives what A9 and A3 say.**
   - Take then tap: one message, at the tap.
   - Tap then take: one, at the tap.
   - Take then model trigger: one, at the trigger.
   - Take then emergency: the emergency text, or "a person will reply" if the emergency text was sent within the hour.
   - Trigger on an `in-progress` handover: none.
   - Detached staff-only handover re-attached by a customer trigger: one, and none at the next plain message.
   - Detached staff-only handover re-attached by a take: none.
   - Handovers that never had `staff`: both expressions reduce to the M3 code. `needsEmergency` is unchanged.
4. **`silenceRanOut` is identical to the old code for a handover with no hold.** `greatest` ignores the null, and the comparison and text cast are the same. It runs under the same locks in both callers. `in-progress` continues as handed over. A null actor is accepted by `audit_log` (the test at line 525 passes).
5. **After `runTool` gives up, nothing is left stuck.**
   - The worker returns `lost-lease`, the job ends as `turn-skipped`, nothing is stored or retried, and the lease is free.
   - The messages stay unhandled until the next customer message, whose turn joins the handover and marks them, or until the session's end.
   - No assistant answer can reach the held session; the only message that can is T1's notice.
   - The `catch` path needs no check: the first transaction holds the conversation row, so a take lands before it (caught) or after its rollback. In the second case only a `failed` tool row is stored, and the next step catches the handover.
   - A tool that ran before the take stays done while its reply is dropped; that is A15's accepted limit.
6. **Tenancy and privacy: no cross-tenant path found.** Every statement runs in `withTenant` under RLS, and the holder foreign key is on `(tenant_id, id)`. Audit details hold only `made`, `why` and user ids. `subject_id` has no foreign key.
7. **Concurrency: no lock cycle found.** The two-takes test does race on separate pool connections (max 6), serialised by the contact lock, but it cannot show a deadlock because both sides take the same order. `removeUser` and sign-in take the user row `FOR NO KEY UPDATE` and no contact or conversation lock. One cost: the asker's sign-in or password change waits while their take waits on a conversation row.

## Mutants tried

Each source file was restored with `git checkout --` after its run; `git status` is clean and no `.vitest` directory remains.

| # | Mutant | Result |
| --- | --- | --- |
| 1 | `signedIn`: drop the 12-hour total-limit clause (hold.ts) | **Survived**, 24/24 (T2) |
| 2 | `runTool`: check `state IN ('waiting')` only (outbound.ts) | **Survived**, 24/24 (T3) |
| 3 | `takeOver`: drop `&& open.in_force` from `not-holder` (hold.ts) | Killed by "takes it once the holder's sessions have run out" |
| 4 | `silenceRanOut`: a hold in force no longer stops the 24 hours (hold.ts) | Killed by "a held handover is not detached…" and "an emergency after 24 hours of a hold…" |

Not run, judged by reading: `owes` always true and removing the `runTool` check would each be killed (lines 203/257 and 456).

## Checked and found sound

- Section 4's "Take over" row, A2, A3 (including the 14-day close and `no-active-session`) and A4.
- Discarding of pending replies only when the session becomes handed over.
- The hold columns against the four checks of migration 0028.
- `endHold` as the single place that ends a hold on an attached handover.
- Audit entries for a take, a replacement and a lapsed hold.
- Lock order: user, contact, conversation, handover.

## Not checked

- T1 was not reproduced by a test.
- The M3 suites (`handover.test.ts`, `sessions.test.ts`, the worker tests) were not run; "no M3 change" rests on reading the two expressions.
- The retry of a `sending` reply, release, hand-back, A7, A12 and the routes (out of scope).
- `removeUser` in full: only its row-lock statements were read.
- The `<` against `>=` boundary of `signedIn` at exactly the limit.
- Whether `docs/` other than STATUS.md and the note's status paragraph match the code.

---

## Author's response

No High finding. The fixes are checked by the author only.

| Id | Answer |
| --- | --- |
| T1 | **Fixed.** The rate limit's step looks for a handover after its lease, and if the session was taken marks the batch as dealt with, gives the lease up and answers `handed-over`; the worker ends the turn as it does at step 10. A test takes over between the two steps: no notice is sent |
| T2 | Fixed: a session made twelve hours ago and used a minute ago, and one not used for an hour, each tested a millisecond before its limit (in force) and at it (not) |
| T3 | Fixed: the tool case with the handover in progress |
| T4 | Fixed: the case asserts no message is left not dealt with |
| T5 | In part. Added: a take at once with a customer's message and a turn's end, six runs; a take of an unheld handover staff answered; a staff-only handover attached again by a take (told nothing) and by a customer's trigger (told once); what the emergency case tells. **Not added:** the emergency path with a hold not in force; a test that fails without the contact's lock (the lock-order test of the note's section 7 is not built) |
| T6 | Kept as a guard, with a comment saying it cannot be true today |
| T7 | Fixed: STATUS says until the session ends, or 24 hours after the holder's sessions ran out and the customer wrote |
| T8 | STATUS names sign-in, and says a lapsed hold is in force again if its holder signs in first. The asker's own hold stays `already`: the function's comment says that being signed in is the route's to check |
| T9 | Left to the route, and said in the function's comment and in STATUS |
