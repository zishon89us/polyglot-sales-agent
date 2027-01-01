# Gate 4 review: staff close a handover with a reason; one outcome each (#473)

Reviewer: an independent subagent that did not write the change, on
2027-01-02, in a copy of the repository. Its report is below,
unedited. The author's response follows it.

**What went wrong during this review, and was the author's doing.**
The reviewer could run only four test files and one of its nineteen
mutants. While it worked, the author committed by mistake a symbolic
link named `node_modules` in a second working copy (the commit is in
#472, with the commit that removes it), and merging that replaced the
first copy's installed packages, which the reviewer's copy linked to.
The packages were installed again afterwards. The reviewer judged the
other eighteen mutants by reading, and says so.

---

# Gate 4 review: M4 U12 first part, "staff close a handover with a reason; one outcome each"

Reviewed in /tmp/review-c1 on 2027-01-02.

## Summary

0 High, 2 Medium, 6 Low, 3 Note. Nothing High found: I found no wrong behaviour in `closeHandover`, `endAttached`, `namedFor` or migration 0030.

**Environment blocker, not a finding of the change.** At 01:39:04 (+0500) `/home/claude/polyglot-sales-agent/node_modules` became a symbolic link to itself.
- Every review copy links to that path, so `pnpm exec vitest` now fails with `spawn ELOOP`.
- No command of mine wrote outside /tmp/review-c1. The main repository's `docs/` and `.git` changed in the same seconds, so another process was at work there.
- I did not repair it: it is outside my directory, and installing is forbidden.
- Consequence: the four baseline files and one mutant ran. The other 18 mutants, `inventory.test.ts` and `disclosure.test.ts` did not run and are judged by reading; each is marked so below.

## Findings

### S1 (Medium) The "two acts at once" test asserts nothing about the customer's message
- **Where:** `packages/db/test/close.test.ts:426-455`.
- **What is wrong:** The title names "a close by the holder at once with a customer's message", and the design's section 5 c promises "whichever is second sees what the first did". `arrives(2 * MINUTE)` is the fourth promise in `Promise.all`; its result is dropped and nothing about the message is asserted afterwards. The test only shows that the close and the hand-back do not both end the handover. That is already serialized by `FOR UPDATE` on the handover's row (`hold.ts:355`), not by the contact and conversation locks that 5 c relies on.
- **How I know:** Read. A mutant that removes `lockContactOf` and `lockConversation` from `namedFor` (`hold.ts:345-348`) was prepared and should survive; it was not run (blocker).
- **Fix:** Add a two-transaction test as the note says. Hold the conversation's lock in one transaction, start the close, show that it waits, then commit. Cover both orders:
  - message stored first: the close marks it handled;
  - close first: the message is unhandled and the next turn is the assistant's.

### S2 (Medium) No test that a close discards a waiting assistant reply
- **Where:** `packages/db/test/close.test.ts:238-259`; rule L4.
- **What is wrong:** L4 lists "an assistant reply that still waited discarded" among what a close of a waiting handover does. No test in close.test.ts has a pending `assistant-reply`. The behaviour holds today only because `endAttached` is shared, and hand-back.test.ts (lines 543, 580) covers it for the hand-back path alone.
- **How I know:** Read. A mutant that skips the discard in `endAttached` (`hold.ts:420-425`) when the reason is a staff reason would pass both files; it was prepared and not run.
- **Fix:** Copy the hand-back test of a kept reply, ending with a close, and assert `status = 'discarded'`.

### S3 (Low) "A handover already ended, by a hand-back, a close or an expiry" tests no expiry
- **Where:** `packages/db/test/close.test.ts:380-398`.
- **What is wrong:** The body covers `closed-unanswered` by an unanswered hand-back and by a close. It never closes one that is `expired`, `handed-back` (answered) or `answered`.
- **How I know:** Read. A wrong else-branch would hit `handovers_answered_exactly` for the two answered states and throw, so the caller would get an error and not `handover-state`; nothing tests that.
- **Fix:** Add the three states, or shorten the title. In the in-progress test (line 278), attempt a close after the hand-back.

### S4 (Low) Migration 0030 is not tested with rows
- **Where:** `packages/db/migrations/0030_handover_outcome.up.sql`; rule L6.
- **What is wrong:** L6 says the way back is tested and the step up is refused if a row breaks a check. Only the generic schema round trip in migrate.test.ts covers 0030, on empty tables. Earlier migrations have tests with rows (`sessions.test.ts:1109`, `outbound.test.ts:768`).
- **How I know:** `grep` for 0030 and `handover_outcome` across the tests.
- **Fix:** One test that migrates to 0029, then checks four things:
  - a `closed-unanswered` row with reason `expired` passes the step up;
  - a hand-made row with a reason outside the eight is refused;
  - a `detached` row with no time is refused;
  - the step down keeps the rows.

### S5 (Low) The turn cap after a close is asserted by the column only
- **Where:** `packages/db/test/close.test.ts:248-254`.
- **What is wrong:** L7's reason (a handover made at the cap and closed would be made again at the next message) has no behavioural test for a close, as D6 has in `hand-back.test.ts:724`. The turn at 4 minutes is also not checked to hold only the 3-minute message.
- **How I know:** Read.
- **Fix:** Assert `idsOf(turn)` at line 254, and add one case at the cap.

### S6 (Low) Comments in hold.ts are now false for a close
- **Where:** `packages/db/src/hold.ts:1-6` and `292-301`.
- **What is wrong:** The file header does not mention closing. `HoldRefusal` documents `handover-state` as "attached to no session: there is no hold to end and nothing to hand back". For a close it also means in-progress (attached) or already ended; and a detached handover, which is attached to no session, is closable.
- **How I know:** Read.
- **Fix:** Reword the two comments.

### S7 (Low) The race test uses one pg client for overlapping queries
- **Where:** `packages/db/test/close.test.ts:433-438`, through `handover()` at line 161.
- **What is wrong:** Three overlapping queries go to the single `administrator` client. The baseline run printed pg's DeprecationWarning ("Calling client.query() when the client is already executing a query ... will be removed in pg@9.0").
- **How I know:** Output of the close.test.ts run.
- **Fix:** Read the handover's id once before `Promise.all`.

### S8 (Low) OpenAPI `Handover.closed_reason` is still any string
- **Where:** `docs/design/openapi.yaml:3190-3193`.
- **What is wrong:** `HandoverClose.reason` is now an enum of four, and the database allows exactly eight words, but the response field stays `type: string` or null. It is not false; it says less than the code.
- **How I know:** Parsed the file.
- **Fix:** Make it an enum of the eight, or null.

### S9 (Note) The `not-found` after the conversation was found is unreachable and untested
- **Where:** `packages/db/src/hold.ts:359-361`.
- **What I found:** `psa_app` has no DELETE on `handovers` (0013: SELECT, INSERT, UPDATE). The row can only vanish if a privileged role deletes it between the unlocked read and the locked one. Then `not-found` is the right answer, and better than the `handover-state` the earlier code would give.

### S10 (Note) A malformed identifier is an error, not an answer
- **Where:** `closeHandover`, `packages/db/src/hold.ts:514`.
- **What I found:** A `handoverId` or `userId` that is not a UUID raises PostgreSQL 22P02. `handBack` does the same; the route must check the path's format first.

### S11 (Note) `FOR UPDATE` now takes the handover's row in any state
- **Where:** `packages/db/src/hold.ts:355`.
- **What I found:** `handBack` and `releaseHold` on a detached or ended handover now lock its row. I found no new deadlock: every path that takes a handover's row after other locks takes contact then conversation first, and `endHoldsOf` takes only held rows and nothing after them.
- **For the next pull request:** the hourly pass of L9 holds a handover's row; it must not then take a contact's or conversation's lock.
- **Also deferred:** `docs/design/state-machines.md:173` and "The hold, as built" do not yet say that only the holder closes a waiting handover. Section 7 of the note puts that in the second pull request.

## What I checked and found sound

**1. `closeHandover` against L4 to L8 and section 4**
- States:
  - waiting held by the asker: closed;
  - waiting held by another, or by nobody: `not-holder`, owner included;
  - in-progress: `handover-state`;
  - detached and followed-up: any live user of the tenant, ended now, staff reason kept even after 14 days;
  - each ended state: `handover-state`.
- Askers: removed, or of another tenant, is `no-such-user`, by row-level security on `users` (tested).
- Tenant boundary: every statement runs inside `withTenant`. Tenant B with its own user and A's handover is `not-found` (tested). A's tenant with B's user is `no-such-user` (tested). A's user with B's handover is the same code path, not tested directly because the second tenant has no handover.
- Reason check: synchronous, before `withTenant`. It is strict equality over an array, so "constructor" and "toString" fail. The four staff words are literally in the migration's list of eight, so no accepted reason can be refused by the database.
- Lock order: user row (share), contact, conversation, handover; unchanged.
- Refactor: `attached()` is equivalent to the old state filter because of `handovers_attached_exactly_when_waiting_or_in_progress`. hand-back.test.ts (26) and takeover.test.ts (36) pass.

**2. `endAttached`**
- A close of a waiting handover is the unanswered hand-back but for the reason and the audit action: same statement, messages marked, replies discarded, `turns_counted_from` set, hold cleared.
- `handedBackSince` reads `turns_counted_from`, so a turn in flight at a close answers nothing.
- I found nothing a close should not share.

**3. The migration**
- The three checks are right and named as the tests expect.
- `handovers_closed_reason_check` is the name 0013 produced: the up step's DROP succeeds, and migrate.test.ts "each down step reverses its own up step" compares constraint names and definitions (`harness.ts:405`) and passes, so the down step restores exactly what 0013 made.
- Rows existing code could have written all pass:
  - `closed_reason` is written only as `expired` (`handover.ts:184`) and `handed-back-unanswered` (`hold.ts`), each together with `closed-unanswered`;
  - `detached` is always written with `detached_at` (`sessions.ts:98-101`, `handover.ts:355`).
- Every direct INSERT or UPDATE of `handovers` in harness.ts, handover-staff.test.ts, takeover.test.ts and disclosure.test.ts satisfies the new checks.
- No other file lists migrations or these constraints.

**4. Tests and mutants**
- Run and killed: dropping the holder check for waiting (1 test failed).
- Judged killed by reading, not run:
  - allow in-progress;
  - skip the audit entry;
  - store `expired` on the detached path, or `handed-back-unanswered` on the waiting path;
  - do not mark messages handled;
  - do not set `turns_counted_from`;
  - accept a system reason;
  - check the reason after reading;
  - close from any state;
  - let an owner close another's waiting handover, or anybody an unheld one;
  - skip `openSession`;
  - drop each of the three checks, or make the reason check one-way.
- Judged surviving by reading: no discard (S2); no contact and conversation locks (S1).
- The "two acts at once" test can fail if both acts end the handover, and it asserts that much; it does not assert what its title says about the message (S1).
- "Every handover that has ended has exactly one outcome" does reach the five outcomes as commented:
  - the `answered` one by the session's end at the 40-hour message;
  - the `expired` one by the session's end at the 20-day message, then the take's trigger finding it more than 14 days detached.

**5. Docs**
- openapi.yaml (`HandoverClose` enum of four, parses), api.md, data-model.md, traceability (US-C14, criteria 18 and 21) and the STATUS.md entry say what the code does and nothing more.
- No `maxLength: 200` remains near `HandoverClose`; the two left at lines 2842 and 2948 are other schemas.
- Decisions row 83 exists.
- inventory.test.ts checks roles, security and answers, not body schemas, so the change needs nothing there (by reading).

## What I did not check

- Not run, because of the blocker: inventory.test.ts, disclosure.test.ts, handover-staff.test.ts, and 18 of 19 mutants.
- `redocly lint`, type-checking, biome, `make check`, the whole suite, browser tests.
- The step up of 0030 against a database with rows.
- Whether row-level security on `users` is forced, beyond the passing test.
- L1 to L3, L9 and L10 (next pull request).

## Commands run

- `vitest run packages/db/test/close.test.ts`: 25 passed, with one pg DeprecationWarning.
- `vitest run packages/db/test/hand-back.test.ts`: 26 passed.
- `vitest run packages/db/test/takeover.test.ts`: 36 passed.
- `vitest run packages/db/test/migrate.test.ts`: 26 passed.
- Mutant "holder" on close.test.ts: 1 failed, 24 passed (killed).
- Mutants "inprogress" to "lateReason" (9): exit 216, `spawn ELOOP`; no result.
- `python3 -I` with `yaml.safe_load` on openapi.yaml: parses; `HandoverClose` as described.
- `grep`, `sed` and `ls` reads, including read-only `ls` of the main repository's `node_modules` link.
- Clean-up: `hold.ts` and the 0030 up file restored and compared with `cmp` (RESTORED); `.review-tmp` and `.vitest` removed; `git status --short` is empty.

---

## Author's response

No High finding. Every fix is **checked by the author only.** Because
the reviewer could not run its mutants, the author ran ten of them
against the finished tests afterwards; each is caught (listed below).
That is the author checking the author's own tests, and is said as
such.

| Id | Severity | Answer |
| --- | --- | --- |
| S1 | Medium | **Fixed.** The race test no longer names the customer's message. A new test holds the conversation in a second transaction, shows that the close waits and changes nothing, then lets it go; and runs both orders of a message and a close to their ends |
| S2 | Medium | **Fixed.** A reply that still waited is discarded by a close: the hand-back's test, ending in a close |
| S3 | Low | **Fixed.** A test for each: handed back after an answer; answered at its session's end; expired. Each is refused as `handover-state`, not an error |
| S4 | Low | **Fixed.** Migration 0030 against a database with rows: the rows earlier code wrote pass the step up and survive the step down; an unknown reason, a detached row with no time, and a reason on a row that is not closed each refuse it |
| S5 | Low | **Fixed.** The turn after a close holds only the message of after it; the turns of before the close no longer count towards the cap; and a turn running across a take and a close stores no reply |
| S6 | Low | **Fixed.** The file's header and the comment on `handover-state` |
| S7 | Low | **Fixed.** The identifier is read once before the three acts |
| S8 | Low | **Fixed.** `Handover.closed_reason` is one of the eight words, or null |
| S9 | Note | **Left.** As the reviewer says, `not-found` is the right answer there |
| S10 | Note | **For the route's unit:** it checks the path's format first, as for the hold's routes |
| S11 | Note | **Taken into the second pull request:** its hourly pass holds a handover's row and takes no other lock. The "Staff close" row of "The hold, as built" is added here, since this is where closing is built |

Also changed here, from the design's narrow review (R1): the data
model and the state machines said unit U12 takes M3's 24 hours out;
both now say U14.

### The author's mutants, run after the fixes

Each against `packages/db/test/close.test.ts` (31 tests), one at a
time, `hold.ts` restored and compared afterwards:

| Mutant | Tests that failed |
| --- | --- |
| A handover staff answered can be closed | 1 |
| No audit entry for a close | 4 |
| `expired` stored in place of the staff member's reason | 6 |
| Messages of before the close not marked as dealt with | 2 |
| The turn cap's time not set | 3 |
| A system reason accepted from staff | 1 |
| A waiting reply not discarded | 1 |
| The contact's and the conversation's locks not taken | 1 |
| An owner closes what another holds | 1 |
| A session found over is not ended first | 9 |
