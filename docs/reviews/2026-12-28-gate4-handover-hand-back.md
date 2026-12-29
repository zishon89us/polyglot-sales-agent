# Gate 4 review: releasing a hold and handing a conversation back (#455)

Reviewer: an independent subagent that did not write the change, on
2026-12-28, in a copy of the repository; it ran the new test file,
four mutants and probes of its own. Its report is below, unedited. The
author's response follows it, and then the narrow review of the High
finding's fix.

---

# Gate 4 review: releasing a hold and handing a conversation back

**Verdict: not ready to merge as it stands — one High finding (B1), reproduced by running it.** A turn that was in flight when staff took over and handed back still stores and queues its reply. The rest of the change matches the note and both migrations; the 16 tests pass and all four mutants are killed.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| B1 | High (narrow window: a take and a hand-back inside one turn's lease) | `packages/db/src/hold.ts:372-394` (`handBack`), with `packages/db/src/outbound.ts:388` and `:419-434` (`finishTurn`) | A turn in flight across a take and a hand-back answers an old message. `finishTurn` only asks whether the session is handed over now; after the hand-back it is not. The hand-back also marked every message handled, so the "newer message" rule finds nothing and cannot drop the reply. A1's claim that the check at every turn end keeps H3 no longer holds once a hand-back can undo the handover mid-turn. | Probe (temporary test, removed): message "first" at 0; `beginTurn` at 30 s; take at 1 min; customer writes "second, to the staff" at 90 s; hand-back at 2 min; `finishTurn(..., "an answer to first")` at 2 min 1 s returned `stored`. The reply row is `assistant-reply`, `pending`; both inbound rows are handled with `answered_by` null. The turn's trace also predates `turns_counted_from`, so it is not counted. | In `finishTurn`, and in the tool step of A15, store nothing when the session's `turns_counted_from` is at or after the time the turn began (`conversations.turn_started_at`), and release the lease. Add the test: take and hand-back between `beginTurn` and `finishTurn`, with and without a message during the hold. |
| B2 | Medium | `hold.ts:386-390` | The hand-back marks every unhandled inbound message of the session, including one that arrived before the take and that nobody read or answered. A mistaken take undone a second later leaves that customer unanswered until they write again. A5's rule text covers it ("every customer message of the session not yet dealt with"), but the code comment (`hold.ts:384`), the function's doc, `docs/STATUS.md:1562` and section 9 (h) all say only "what arrived while staff held it"; the maintainer is asked about less than is built. | Probe: "what is the price?" at 2 min, take at 2 min 0.5 s, hand-back at 2 min 1.5 s; the message is handled with `answered_by` null, and `beginTurn` at 3 min returns `idle`. No error and no stuck lease. | Either mark only messages with `created_at >= held_at` (or the attachment) and let the queued turn answer the rest, or state the pre-take case in the comment, STATUS and section 9 (h), and add a test that names it. |
| B3 | Low | `packages/db/test/hand-back.test.ts:332` | The title says "after its session ended, and once it is closed", but only the session-ended case is asserted. | Read the test. The closed case does behave as named: my probe got `handover-state` for both a hand-back and an owner's release on a `closed-unanswered` handover. | Add the two assertions after a hand-back, or cut the title. |
| B4 | Low | `outbound.ts:216` with `hold.ts:391` | Not run, read only. After a `limit` handover made at the turn cap with `keepReplies`, a reply may still be `pending`. A take of an attached handover discards nothing (A4). After the hand-back `turnsOf` is 0, so the next `beginTurn` discards that reply and reopens the messages it answered (`outbound.ts:223`), which the assistant then answers again. Needs a reply still unsent across take and hand-back, so rare. | `beginTurn` lines 205-229; `turnsOf` was the guard that kept that reply. | Have the hand-back leave such replies alone explicitly (or discard them without reopening), and test it. |
| B5 | Low | `hand-back.test.ts` (D6 block) | `turnsOf` is tested only through `modelUse`. Its second use, inside the `UPDATE messages` of `beginTurn`, has no test after a hand-back. Section 8's "a session at the cap answered after a hand-back" and "handed over for the budget is handed over again" have no test in the tree: nothing under `apps/` mentions `handBack` or `turns_counted_from`. | `grep -rl "handBack\|turns_counted_from" apps packages` gives only `hold.ts`, `outbound.ts`, `index.ts` and the test. | Add a worker-level test: 30 traces, hand-back, next message → model called. Add the budget case too. |
| B6 | Low | `hand-back.test.ts:237-245`, `:218-235` | No test for an agent releasing another's hold that is not in force (section 4: refused, `not-holder`). The code is right by reading (`role !== "owner"` is tested whether or not the hold is in force). | Read. | One assertion. |
| B7 | Low | `hold.ts:298` | `lockConversation`'s result is ignored. It cannot be false today: the id was just read in the same tenant and conversations are not deleted. The neighbouring `takeOver` checks it. | Read. | Return `not-found` on false, for symmetry. |
| B8 | Low | `outbound.ts:126` against `hold.ts:391` | `started_at` comes from the worker's clock, `turns_counted_from` from the database's `clock_timestamp()`. With skew, a turn begun just after a hand-back may go uncounted (or one from before be counted). One turn against a cap of 30. | `traces.ts:36`; `sessions.ts:51`. | None needed; state it in D6. |

## Answers to the questions

1. **`attachedFor`.** The order is as stated and matches `takeOver`. The join is right under row-level security: another tenant's handover is invisible, so `not-found` (tested). A session ended by `openSession` gives `handover-state`, which is section 6's "409 `handover-state` (not attached)". `answered`, `closed-unanswered`, `handed-back` and `detached` all give `handover-state`, not `not-holder` (probe).
2. **`releaseHold`.** Every cell of section 4's Release row matches. Roles are `'owner'` and `'agent'` (0021:25). `endHold` clears `held_by_user_id` and `held_at` together, sets `hold_ended_at`, and audits with actor = asker and `held_by` = old holder (tested). No path leaves `held_at` set.
3. **`handBack`.** Both results satisfy every check of 0013 and 0028:
   - `waiting` → `closed-unanswered`: session null, `ended_at` set, `answered_at` null, hold and `hold_ended_at` null, reason matches the shape.
   - `in-progress` → `handed-back`: session null, `ended_at` set, `answered_at` kept, reason null.
   - `handed-back-unanswered` is named in `state-machines.md:172` and `:527`.
   - A queued turn's `beginTurn` returns `idle` before taking a lease: no stuck lease, no error.
   - `rate_paused` messages are already handled, and both in-a-row counts are zeroed at any handover, so nothing more needs touching.
   - `joinHandover` gives `"none"` after a hand-back (tested).
4. **`turnsOf`.** `'-infinity'` resolves to `timestamptz` inside `coalesce`. Both uses are valid SQL: the aliases `a` and `c` are local to the subquery, and both run inside `withTenant`. Strictly greater, as D6 says. The worker's only cap decision is `apps/worker/src/turn.ts:743`, through `modelUse`, so the cap does restart for it.
5. **`answerHandover`.** `waiting` → `in-progress` only; checks satisfied; a second call returns false and keeps the first time (tested). Exported with no caller, which the note and STATUS state.
6. **Tenancy and privacy.** No cross-tenant path found. Audit details are `{why, held_by}` and `{answered}` only.
7. **Concurrency.** Hand-back and release take user row (share) → contact → conversation → session → handover; `storeInbound`, `takeOver` and a handing-over `finishTurn` take contact → conversation. No cycle found. The one-open index and the attached check rule out two open handovers or a handed-over session with none. The defect here is B1, a logical race rather than a deadlock.
8. **Tests.** 16 of 16 pass in about 2 s. The "24 hours count from the release" case is sound. Messages at 0, 10 h, 30 h, 43 h and 45 h keep the session open throughout. At 43 h 1 min a count from the attachment (1 min) would already have detached; from the release (20 h) it has not. At 45 h 1 min it has. The session's own end plays no part.
9. **Docs.** STATUS, the note's status paragraph and `data-model.md:428-440` match the code, except the "during the hold" wording in B2. "Decisions row 78" exists (`docs/decisions-needed.md:84`).

## Mutants tried

All in `/tmp/review-c`, each restored with `git checkout --`; `git status` is clean and no `.vitest` directory exists.

| Mutant | Caught by |
| --- | --- |
| `handBack` lets any user hand back | "only by the holder…" and "a release by an owner at once with the holder's hand-back" |
| Hand-back does not mark messages handled | "what arrived while staff held it is not answered…" |
| `turnsOf` `>` → `>=` | "a call that began at the very moment of the hand-back is of before it" |
| Owner check inverted in `releaseHold` | "an owner releases another user's hold; an agent does not", "…whose holder's sessions have run out", and the concurrent case |

Two temporary probe tests were appended to `hand-back.test.ts` and removed the same way (B1, B2, B3 evidence).

## Checked and found sound

- Every check constraint of 0013 and 0028 for both hand-back results and for `answerHandover`.
- Section 4's Release and Hand-back rows, cell by cell, against the code.
- `turnsOf` typing, scoping and both call sites; the worker's single cap decision.
- Row-level security on the unlocked read; refusal of a removed user and of another tenant's user.
- Audit entries: actor, old holder, no customer data.
- The lock order against `takeOver`, `storeInbound`, `beginTurn`, `finishTurn` and `joinHandover`, by reading.

## Not checked

- A "person will reply" message still `pending` when a re-attached handover is handed back seconds later: whether it is still sent after the assistant has the conversation again.
- `sessionHistory` excludes `received_while_not_answering` rows; whether messages marked by the hand-back and messages that went through `joinHandover` during the hold then appear in history consistently.
- Deadlock freedom under load: the lock-order test is not built, and I only read the code.
- `retry-turn` and `provider-deadline` jobs queued across a hand-back, beyond reading that their deadline is null with no unhandled message.
- `openapi.yaml`, `api.md` and the routes (not built).
- The migration's down file.
- `sessions.test.ts` and `takeover.test.ts` were not run.

---

## Author's response

| Id | Answer |
| --- | --- |
| B1 (High) | **Fixed at the second attempt.** The first fix had a take clear the conversation's lease; the narrow review below found that it dropped an emergency or a STOP a turn in flight was about to apply (N1), and that the mirror of B1 was open besides (N2). It was withdrawn. **The fix as it is:** every place a turn would store an answer, run a tool or send a notice asks, beside "is the session handed over", "was it handed back since this turn began" (`handedBackSince`: the hand-back's time against the conversation's `turn_started_at`), and if so stores nothing, marks its batch as dealt with and gives the lease up. This is the review's own proposal, applied at the turn's end, its first look, its fallback, the unreadable reply, the rate limit and the tool. A second narrow review, further below, checks it |
| B2 | Stated, not changed: the hand-back marks every unanswered message, the one from just before the take too. The comment, the function's description, STATUS, the note's A5 and choice (h) of row 78 now say so, and a test names it |
| B3 | Fixed: both assertions after a hand-back |
| B4 | Fixed: the hand-back discards an assistant reply that still waits, and opens nothing again; a test with a reply kept at a limit |
| B5 | Not done: no test at the worker of a session at the cap answered after a hand-back, nor of the budget. The count is tested through `modelUse`, which the worker's one decision reads |
| B6 | Fixed: an agent refused a hold not in force |
| B7 | Fixed |
| B8 | Stated in D6 |

Not looked at, of the review's "not checked": a "person will reply"
message still waiting when a handover attached again is handed back
seconds later (it is a system reply and is still sent); the history a
later turn reads.

---

# Part B: the narrow review of B1's first fix

By a second independent subagent, read only, of the first fix (a take
clearing the lease), which is **not** what the pull request holds.
Unedited.

# Narrow re-review of the B1 fix (take clears the lease)

**B1: fixed, with a new problem.** The reported scenario (turn begun, take, hand-back, turn ends) is closed. The fix opens one narrow regression (N1: an emergency or STOP can be dropped), and a sibling of B1 that the fix does not reach remains (N2). Nothing was run; everything below is from reading the code.

## 1. Is B1 closed?

Yes for the reported path. `takeOver` clears the lease under the conversation's row lock (`packages/db/src/hold.ts:228-231`, lock at `:188`), and `holdsLease` matches on the token (`packages/db/src/lease.ts:79-85`), so a null or re-taken lease fails every check.

Every writing function a turn calls checks the lease first, in the same transaction:

| Function | Lease check (`outbound.ts`) |
|---|---|
| `finishTurn` (all ends, fallback, handover, consent flag, `insertChecks`) | `:338` |
| `joinHandover` | `:601` |
| `takeConsent` | `:673` |
| `markNotAnswering` | `:724` |
| `applyRateLimit` | `:781` |
| `failTurn` | `:1036` |
| `raiseEmergency` | `:1173` |
| `answerUnreadable` | `:1236` |
| `runTool` main path / catch path | `:1443` / `:1506` |

- **No lease check, but harmless:** `renewTurn` (`:1328`) and `abandonTurn` (`:1519`) are conditional on the token; `providerWait`, `modelUse` and `sessionHistory` only read.
- **No unguarded writer found** in `outbound.ts:128-1527`.
- **Worker after `lost-lease`:** every site in `apps/worker/src/turn.ts` returns at once (`:400, 537, 571, 595, 634, 664, 701, 802, 823, 992`). The handler only reports `turn-skipped` and ends the job (`apps/worker/src/handlers.ts:299-306`). Nothing is sent or stored.
- **Model calls:** `renewTurn` precedes each one (`turn.ts:801, 822`), so no new call starts after a take. One already in flight completes and its trace is stored by the client; that code is not in the copy.

## 2. New problems

### N1 — High by your definition, millisecond window: an emergency (or STOP) in flight at a take is dropped

- **Sequence:** `beginTurn` commits; the take lands; `raiseEmergency` returns `lost-lease` (`outbound.ts:1173`, `turn.ts:571`); the job ends with no re-queue (`handlers.ts:299-306`).
- **Before the fix:** the turn kept its lease and `raiseEmergency` added the emergency to the staff handover, marked it urgent and sent the text.
- **Now:** no emergency text, handover not urgent, message left unhandled.
- **Is it read again?** Yes, if the customer writes again: `beginTurn` re-reads all unhandled messages of the session (`outbound.ts:231-236`), and the emergency scan runs over the whole batch before `joinHandover` (`turn.ts:351-356, 562`), so it is not marked blind.
- **When it is lost for good:** a hand-back comes first and marks it handled (`hold.ts:398-402`), or the customer writes nothing more.
- **Same hole for STOP:** `takeConsent` returns `lost-lease` (`turn.ts:400`), so an opt-out is not applied.
- **It also applies to `made: "held"`:** a customer writing an emergency into a waiting handover just as staff click take.
- **Suggested fix:** on `lost-lease`, the handler returns a short `deferMs` instead of `undefined`. The re-run either takes the free lease and raises the emergency or joins the handover, finds `busy`, or finds `idle` (after a hand-back). I see no loop, and it does not reopen B1, since the hand-back has marked everything handled.

### N2 — High by your definition, narrow, not caused by this fix: the mirror of B1 is still open

- **Sequence:** a message arrives during the hold; `beginTurn` takes the free lease; the hand-back commits before `joinHandover` runs. `handBack` does not touch the lease (`hold.ts:373-426`).
- **Result:** `joinHandover` holds the lease, finds no handover and returns `"none"` (`outbound.ts:605-607`). The turn calls the model with the "to the staff" batch, and `finishTurn` stores and queues the reply (`:419-434` finds nothing newer).
- **Why it matters:** this contradicts A5 ("answers the customer's next message, not what arrived before the hand-back").
- **Suggested fix:** the review's original `turns_counted_from >= turn_started_at` check in `joinHandover`/`finishTurn`. Clearing the lease in `handBack` would also work, but would add N1's emergency drop there too unless the handler re-queues.

### Checked and fine

- **(a) Another worker taking the lease at once:** possible (`lease.ts:30`). Its turn in the held session ends at `raiseEmergency` or `joinHandover` → `handed-over`; with only the `staff` reason nothing is owed or sent (`outbound.ts:637-642`). The old worker's later writes all fail on the token.
- **(b) Null lease mid-turn:** nothing treats a null lease as "turn finished" except `takeLease`. `turn_started_at` only feeds the batching window (`outbound.ts:162`); a killed turn leaves it set, which just closes the window. `DEGRADED_LOCK` is taken only after `holdsLease` (`:1036-1040`). Retry and deadline jobs go through `beginTurn` and then step 10.
- **(c) Early returns before the UPDATE** (`hold.ts:210-218`): fine. With `already` or `not-holder`, the earlier take already cleared the lease and any later turn ends at step 10. With `no-active-session`, the turn ends `session-over`.
- **(e) Killed turn's messages:** confirmed. They are in the next turn's batch, which `joinHandover` marks (`outbound.ts:643-647`), or `handBack` marks them (`hold.ts:398-402`). Nothing re-queues, so no loop and no stuck conversation; the lease is free.

## 3. Do the tests fail without the UPDATE?

- **`hand-back.test.ts:334-364`:** yes, both variants. `finishTurn` would return `stored` with one outbound row, as in the review's probe.
- **`takeover.test.ts:500-529`:** yes; the end would be `handed-over`, not `lost-lease`.
- **`takeover.test.ts:531-546`:** yes; `applyRateLimit` would return `handed-over`.
- **`takeover.test.ts:592-618` (tool):** no. `runTool`'s own handover check (`outbound.ts:1450-1457`) gives `lost-lease` either way.
- **`takeover.test.ts:569-590` (concurrency):** no; it accepts every outcome.
- **Gaps:** no test covers N1 (`raiseEmergency` or `takeConsent` after a take), N2, or the handler's behaviour on `lost-lease`.

## Not checked

- The model client's trace write, and whether a killed turn's trace counts toward the turn cap or daily budget.
- `applyHandoverTrigger` and `tellCustomer` in full, and `handover.ts` beyond a grep.
- `sessions.ts` (`storeInbound`, `openSession`, `lockConversation`).
- The send path (`claimNextSend`, `recordSend`, `outbound.ts:1528+`).
- `beginTurn`'s discard and reopen of pending replies inside a held session (`:205-229`).
- Migrations, the routes, and anything outside `/tmp/review-d`.

## Author's response to Part B

| Id | Answer |
| --- | --- |
| N1 (High) | **The first fix is withdrawn,** so a take no longer touches the lease and an emergency or a STOP of a turn in flight is applied as before. A test: an emergency in a turn in flight at a take is added to the staff's handover and the customer is told |
| N2 (High) | **Fixed by the fix B1 now has:** the turn's first look (`joinHandover`) asks whether the session was handed back since the turn began. A test: a turn that began during the hold and looks after the hand-back answers nothing, and the next message is the assistant's |

---

# Part C: the narrow review of the fix as it is

By a third independent subagent, read only, of `handedBackSince`.
Unedited. Its new High finding, E1, is answered after it, and Part D
is the check of that.

# Narrow re-review: `handedBackSince` (B1 / N1 / N2)

Read only, nothing run, 13 tool calls. All paths are under `/tmp/review-e`.

**Verdict: B1 fixed, N1 fixed, N2 fixed. One new High finding (E1): an emergency that only the model recognises is now dropped in B1's window.**

- **B1: fixed** — `packages/db/src/outbound.ts:389-398`, `:800-814`, `:1070-1082`, `:1272-1280`, `:1474-1481`.
- **N1: fixed** — `takeOver` (`packages/db/src/hold.ts:167-249`) and `applyHandoverTrigger` (`packages/db/src/handover.ts:162-281`) have no lease statement; `raiseEmergency` (`outbound.ts:1178-1228`) and `takeConsent` (`:676-711`) only ask `holdsLease`.
- **N2: fixed** — `outbound.ts:610-622`.

## New findings

| Id | Severity | Where | What |
| --- | --- | --- | --- |
| E1 | **High** (emergency lost; narrow window) | `outbound.ts:389-398` with `apps/worker/src/turn.ts:175`, `:186`, `:892-902` | The model can flag an emergency: `HANDOVER_FLAGS` holds `["emergency", "emergency"]`, and it reaches `finishTurn` as `made.handover.reasons`. The new `|| handedBackSince` is not guarded by `handover === undefined`, so in B1's sequence (begin, take, hand-back, model answers) that emergency is dropped: batch marked handled, no emergency text, no urgent handover, never read again. Before this fix the trigger was applied. The "emergency is raised by `raiseEmergency`, not here" premise holds only for the phrase list (`turn.ts:562-583`). Suggested fix: do not take the hand-back branch when `handover.reasons` includes `"emergency"`; add a test. |
| E2 | Medium (High if a model-read STOP counts as "STOP lost") | `outbound.ts:395-397`, `turn.ts:891` | The same branch never calls `applyFlag`, so an `asks-to-stop` the model read in such a turn is not applied. Before the fix, B1's turn stored its reply and applied it. This matches the existing rule for a session handed over mid-turn (`outbound.ts:319-321`). Keyword and button STOPs are unaffected (`takeConsent`, step 5). Your call whether the rule should extend to a session that is the assistant's again. |
| E3 | Low | `packages/db/test/hand-back.test.ts` | No test covers `handedBackSince` in `failTurn` or `answerUnreadable`, nor `finishTurn` with a handover or fallback after a hand-back; those mutants survive. |
| E4 | Low | `outbound.ts:1352-1360`, `:1529-1535` | `renewTurn` does not ask, so a hand-back after step 10 still costs one model call. `runTool`'s catch path can store a `failed` `tool_calls` row after a hand-back (a record only; the tool's writes are undone). |
| E5 | Low | `turn.ts:864-875` | A fallback turn ended by the rule returns `{ end: "handed-over", blocked }`: `blocked` is reported though nothing was stored. Whether the handler logs it is past the lines I read. |

## 1. Writers a turn calls, in `turn.ts` order

| Step | Function | Consults `handedBackSince`? |
| --- | --- | --- |
| 5 | `takeConsent` (`turn.ts:384`) | No, on purpose. If the batch was all consent, the turn ends; otherwise it goes on to step 10. |
| 4a | `raiseEmergency` (`turn.ts:563`) | No, on purpose. After a take and hand-back it makes a new handover. |
| 10 | `joinHandover` (`turn.ts:587`) | Yes, `outbound.ts:611`: marks the batch, releases the lease, returns `handed-over`. |
| 8 | `markNotAnswering` (`turn.ts:625`) | No. Harmless: its `UPDATE` touches only unhandled rows, and the hand-back handled them all (`hold.ts:391-395`). It stores nothing to send. |
| 9 | `applyRateLimit` (`turn.ts:649`) | Yes, `outbound.ts:802`, before the pause and the notice. |
| 13 | `answerUnreadable` (`turn.ts:682`) | Yes, `outbound.ts:1274`, before the count, the reply and the third-batch handover. |
| 14 / provider | `failTurn` (`turn.ts:520`) | Yes, `outbound.ts:1072`, before the fallback and timers. The `recovered` return comes first but stores nothing. |
| tool | `runTool` (`turn.ts:983`) | Yes, `outbound.ts:1478`, before the tool runs. Catch path: see E4. |
| end | `finishTurn` (`turn.ts:461`) | Yes, `outbound.ts:391`, before the handover, reply, fallback, checks and flag. Covers `end()`, `handOver(...)` and `fallBack(...)`. |
| — | `renewTurn`, `abandonTurn` | No; lease only. |

- **Model call without step 10:** only when `model.texts` is undefined (`turn.ts:344-346`, `:555`, `:585`), which the comments call a test configuration. `finishTurn` still guards it.
- **Hand-back after step 10:** every later storing site asks under the conversation's row lock, since `holdsLease` comes first in each transaction.

## 2. Is `turn_started_at` trustworthy?

- **Set only on the path that returns a turn** (`outbound.ts:202`): after `takeLease` (`:184`) and after the `window-closed` return (`:194-201`). `idle`, `wait`, `busy` and `skipped` leave it alone, and line 202 is its only writer in the copy.
- **Overwrite by a later `beginTurn`:** needs the lease (`lease.ts:30`). Then the first turn's token is gone and all its writes fail.
- **NULL:** not possible while a turn runs, since it is written in the transaction that hands out the token. A NULL `turns_counted_from` gives no row, so false.
- **Same clock:** both come from `stamp`, read after the conversation lock (`outbound.ts:146,149`; `hold.ts:299,302`), so stamp order follows lock order. The worker's `clock` is "for tests" (`apps/worker/src/handlers.ts:134-135`, `:264`).
- **Equality:** `>=` silences the turn. It cannot happen on the database clock short of a backward clock step, and it agrees with D6's "a call at the very moment of the hand-back is of before it".

## 3. False positives

None found.

- **Turn begun after a hand-back:** `turn_started_at` is later, so false; each `beginTurn` that returns a turn rewrites it. The second half of the test at `hand-back.test.ts:386-388` shows this.
- **Long-ago hand-back, or a new session:** false (earlier timestamp, or NULL).
- **Message arriving after the hand-back while the old turn runs:** its job gets `busy` and is deferred (`handlers.ts:267-268`). The old turn marks only its own batch and releases the lease in every branch, so no stuck conversation.

## 4. `finishTurn`

- **What the branch does:** marks the batch handled, releases the lease, returns `"handed-over"`. `done` callbacks do not fire (`outbound.ts:545-550`).
- **Callers:** fine. `handOver` returns `{ kind: "ended", end: "handed-over" }` with no `handedOver`; the limit path passes it through (`turn.ts:753`); the handler reports `turn-skipped handed-over` (`handlers.ts:313-316`).
- **What is lost:** a model-read emergency (E1) and a model-read stop (E2). A person tap or other model-read reason is also dropped, which fits A5.

## 6. Tests

| Test | Fails without the fix? |
| --- | --- |
| `hand-back.test.ts:337` "in flight … stores nothing" | Yes, both variants: `finishTurn` would return `stored` with one outbound row. |
| `:370` "began during the hold" | Yes: `joinHandover` would return `none`. |
| `:391` tool and rate limit | Yes: the tool would run, and `applyRateLimit` would return `free`. The zero-outbound assertion alone would not catch it. |
| `:435` "emergency in a turn in flight" | Yes with the lease cleared: `lost-lease`. |

## Not checked

- Whether the `emergency` flag is in the schema the model is actually offered; I saw only `HANDOVER_FLAGS` and `readFlags`.
- `applyConsent`, `silenceRanOut`, `openSession`, `tellCustomer` bodies.
- The route that calls `handBack` (that it passes no `now`), and the production wiring of `model.texts`.
- The model client's trace write.
- `outbound.ts` past line 1553 (send path), `takeover.test.ts`, migrations.
- `handlers.ts` beyond lines 256-320.

## Author's response to Part C

| Id | Answer |
| --- | --- |
| E1 (High) | **Fixed as proposed:** a turn whose own handover has the reason `emergency` does not take the hand-back branch, so the emergency is applied: a new handover, urgent, and the customer told. A test runs both: an emergency the model read is applied; another reason it read is dropped. Part D checks this |
| E2 | Not changed, and stated in the note's A1: a wish to stop that only the model read in such a turn is not applied, as it is not in a session handed over while the turn ran. A STOP by keyword or button is applied as before |
| E3 | Not done: no test of the rule in the fallback of a failed turn or the reply to an unreadable message |
| E4, E5 | Not changed |

---

# Part D: the check of E1's fix

By a fourth independent subagent, read only. Unedited. No High
finding; its two Low ones are not acted on.

## E1: fixed

**(1) Closed.** In begin → take → hand-back → finishTurn with `reasons` containing `emergency`:
- `packages/db/src/outbound.ts:391-395`: `emergency` is true, so `!emergency && handedBackSince(...)` short-circuits; the first clause is false because `handover !== undefined`. The "handed-over" branch is skipped.
- `outbound.ts:402-424` runs `applyHandoverTrigger`. With no open handover (`packages/db/src/handover.ts:194-206`) it inserts a new `waiting` handover with `urgent = true`, enqueues the staff notice (`:231-240`), and tells the customer the emergency text (`:267-268`, `:277-278`).
- The one exception is the existing rule at `handover.ts:139-152`: no second emergency text if one is pending or was sent within the hour.

**(2) The guard opens nothing.**
- **Second take after the hand-back:** the same branch runs. `applyHandoverTrigger` finds the staff's open handover (`handover.ts:207-229`), merges `emergency` into its reasons and sets `urgent`, with the notice and the emergency text as above. That is the right result.
- **`emergency` with a `reply`:** impossible; `outbound.ts:378-382` throws first. The path stores no assistant reply.
- **Batch and lease:** the emergency path still calls `markHandled()` and `releaseLease` (`outbound.ts:421-422`).

**(3) Test** (`packages/db/test/hand-back.test.ts:454-490`).
- Without the guard, the emergency half fails at `:478` (it would get "handed-over", not "stored"), and at `:479` and `:484`.
- The `requested` half (`:486-487`) still proves B1's rule for a turn carrying its own handover: "handed-over" and no waiting handover.

## New findings

- **Low:** the emergency path also runs `applyFlag()` and `insertChecks` (`outbound.ts:417-420`), so a model-read stop/resume in the same turn is applied in the hand-back window, whereas alone it is dropped (E2). Other reasons listed beside `emergency` also land on the new handover. Neither loses an emergency or answers a staff message.
- **Low (test):** neither half asserts `handled_at` or the lease release, and the second-take case has no test.

No High findings.

## Not checked

- The body of `handedBackSince` (`handover.ts:303` onward) and `waitingHandover`.
- The worker side (`apps/worker/src/turn.ts`, `HANDOVER_FLAGS`).
- What state the hand-back leaves the old handover in; I inferred it is closed from the test expecting reasons `["emergency"]` only.
- `tellCustomer` above `handover.ts:120`.
- Nothing was run.
