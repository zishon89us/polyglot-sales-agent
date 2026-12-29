# Gate 4 review: a hold ends with its holder (#456)

Reviewer: an independent subagent that did not write the change, on
2026-12-30, in a copy of the repository; it ran the new test file, the
sign-in and people tests, seven mutants and probes of its own. Its
report is below, unedited. The author's response follows it.

---

# Gate 4 review: a hold ends with its holder

**Verdict: not ready to merge as it stands — one High (a test that passes while what it names is untested), three Medium, three Low.** The production code is sound on the ordinary paths: I found no deadlock cycle, no way to leave a hold with a removed user, and no change to what sign-in, sign-out, reset or removal return or audit besides holds. The problems are in the tests, one concurrency gap in sign-out, and audit attribution.

Test runs: `hold-ends.test.ts` 11/11, `signin.test.ts` 69/69, `people.test.ts` 16/16.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| H1 | High | `packages/db/test/hold-ends.test.ts:246-252` | The test "the other session having run out does not keep them" never has a run-out session at sign-out. `ranOut()` runs before `signsIn()`, and `finishSignIn` deletes every ended session of the tenant (`signin.ts:342`). So nothing tests the `NOT (ENDED)` clause at `signin.ts:464`. | Mutant M5 (the clause replaced by an always-true condition, so a run-out session counts as live) passes 11/11. | Call `ranOut()` after `signsIn()` and `held()`, just before `endSession`. Assert the `signed-out` audit entry. |
| H2 | Medium | `packages/db/src/signin.ts:461-470, 483-496` | Two sign-outs at once of a user's two sessions leave the hold set with no session. `endSession` locks no user row, so each transaction sees the other's session as still live and keeps the holds. This breaks D4's "whatever deletes the holder's last dashboard session" and the STATUS sentence. Section 7 of the note only admits the take-just-after case, not this one. The damage is bounded: the hold is not in force and is cleared at the next sign-in or take. | Probe (temporary, removed): 15 runs of `Promise.all` over two `endSession` calls; 4 of 15 ended with no session and the handover still held. | Either read the session's `user_id`, lock the user row `FOR NO KEY UPDATE`, then delete (user row before session row, as `finishSignIn` does). Or state this case in section 7 and STATUS as accepted. |
| H3 | Medium | `packages/db/test/hold-ends.test.ts:254-261`; `signin.ts:495` | No test covers a session deleted with `signOut: false` being the user's last. `auth.ts:371` does this when another user signs in on that browser; `auth.ts:379` does it on the error path. The only `signOut: false` case is the "kept" one. | Mutant M7 (`if (options.signOut) await endHoldsUnlessSignedIn(...)`) passes 11/11. | Add a case: one session, a hold, `endSession(..., { signOut: false })`, expect `UNHELD` and the `signed-out` entry. |
| H4 | Medium | `packages/db/test/hold-ends.test.ts:179-198, 200-223` | The two "at once" tests do not control order, and section 8 of the note asks for both orders. In the take race, "never a hold by a removed user" is only tested when the take wins the user row. In the hand-back race, the `handed-back` and `not-holder` outcomes were never reached. | Instrumented run: take race gave `no-such-user` 4 times and `taken` 2 times of 6; hand-back race gave `no-such-user` 6 of 6. Under M1 (no `endHoldsOf` in `removeUser`) the take-race test still passed; the first test and the hand-back race caught M1. | Force each order: hold the user row from a second connection (removal first), or start one call and wait for it to block via `pg_locks` before the other. Assert that each outcome was seen at least once. |
| H5 | Low | `packages/db/src/signin.ts:594` | The reset's hold-ended entry names the user as actor, but `password.reset-completed` six lines later is deliberately written with no actor (`audit(..., false)`, line 600). One transaction's two entries disagree about who acted. The test at line 294 pins the inconsistent value. | Read of `audit()` at `signin.ts:39-50` and the reset branch. | Pass `actorUserId: null` for the reset, or decide that the reset has an actor and make both entries agree. |
| H6 | Low | `packages/db/src/signin.ts:468`; `apps/api/src/auth.ts:365-371` | When user Y signs in on a browser carrying user X's cookie, X's session is deleted and X's holds end with `why: "signed-out"` and actor X. X did not act and no `sign-out` entry exists. A11 asks for "the user who acted". | Probe with `signOut: false`: audit log held `sign-in.succeeded`, `handover.taken`, `handover.hold-ended` (actor = holder) and no `sign-out`. | Pass the actor into `endSession` (null or the new user for a replaced session), or use a distinct why such as `session-replaced`. |
| H7 | Low | `packages/db/src/signin.ts:462` | `endHoldsUnlessSignedIn` always uses the database clock. `endSession` has no `now`, unlike `finishSignIn`, `useSession`, `useLink` and `removeUser`. With an injected clock (as `auth.ts` passes `now()`), sign-out judges liveness on a different clock from sign-in. This is why H1's case could not be written with a clock. Production is unaffected if `now()` is undefined there. | Read of the code. | Give `endSession` an optional `now` and pass it from `auth.ts`. |

## Mutants tried

Each was applied, run and restored with `git checkout --`.

| Mutant | Result | Caught by |
|---|---|---|
| M1: no `endHoldsOf` in `removeUser` | Caught, 2 fail | Lines 165 and 200. The take race at 179 did not catch it (H4). |
| M2: `finishSignIn` always ends holds | Caught, 2 fail | Lines 254 and 272 |
| M3: `endHoldsUnlessSignedIn` ignores a live session | Caught, 2 fail | Lines 235 and 254 |
| M4: reset call dropped | Caught, 1 fail | Line 280 |
| M5: ended sessions count as live at sign-out | **Survived, 11/11** | Nothing (H1) |
| M6: `finishSignIn` never ends holds | Caught, 1 fail | Line 263 |
| M7: holds ended only when `signOut: true` | **Survived, 11/11** | Nothing (H3) |

## Checked and found sound

- **Removal trigger (migration 0021):** it fires on the `UPDATE` and deletes the user's sessions and unused links. It does not touch `handovers`. `endHoldsOf` runs after it in the same transaction. Setting `held_by_user_id` to NULL takes no foreign-key lock. The audit actor is the remover, and the removed user's row stays.
- **Migration 0028 checks:** a hold exists only in `waiting` or `in-progress`, so writing `hold_ended_at` cannot violate a check. `endHold` clears `held_at` with the holder.
- **Deadlock, removal against a take by another user B:** no cycle. B never waits for A's user row. The foreign key's `KEY SHARE` on B's row does not conflict with `NO KEY UPDATE`. If the removal waits for the handover row, the re-check drops a row B has since taken.
- **Deadlock, removal against A's own take, release or hand-back:** ordered by A's user row (`FOR SHARE` against `FOR NO KEY UPDATE`), each side holding nothing at that point.
- **Deadlock, `silenceRanOut` in a worker's turn:** it holds the conversation and handover rows and never a user row or a `user_sessions` row.
- **Deadlock, two removals or sign-outs:** they work on disjoint handovers (`held_by_user_id = $1`), locked in `ORDER BY id`.
- **Deadlock, `endSession` against `finishSignIn`'s tenant-wide delete of ended sessions:** `finishSignIn` holds no handover row when it can wait on a session row. I traced three- and four-party chains with a removal and a reset and found no cycle. This is by reading; only the two races in the test file and my two probes were run.
- **`finishSignIn`:** the holds call is after `judge` returns `matched`, so refused, changed and failed paths never reach it. "No row left" is exactly "no live session", because the ended ones were just deleted at the same `at`. Row-level security limits both the `SELECT` and the `handovers` query to the tenant. Two sign-ins of one user are serial on the user row. The return value and the `sign-in.succeeded` entry are unchanged.
- **`endSession`:** `NOT (ENDED)` is the correct negation and matches `signedIn` in `hold.ts`. In `auth.ts` the new session is committed (line 351) before the old one is ended (line 371), so an ordinary re-sign-in keeps holds; the tests at 254 and 272 confirm it. The lazy sweep in `useSession` leaves the hold set and not in force, as D4's row says.
- **Sign-out against a take:** a take that commits after the sign-out leaves a hold with no session (15 of 15 in my probe). This is the case section 7 states and accepts.
- **Password reset:** it holds the user row and deletes all sessions, so ending holds unconditionally is right. `finishPasswordChange` keeps the current session, so holds are kept, per D4. An accepted invitation has no sessions or holds to end.
- **Audit details:** only `why` and `held_by`; no customer data.
- **Flakiness:** none seen. Fresh sessions are far inside the one-hour idle limit, and the run-out row is two hours idle.
- **Docs:** the note's "Built so far / Not built" paragraph matches the code. STATUS is accurate except "deleting their last dashboard session" under concurrent sign-outs (H2).
- **Other session deletions:** the only five in `packages/*/src` and `apps/*/src` are `signin.ts` lines 342, 415, 485, 593 and 712, plus the trigger. All are accounted for.

## Not checked

- `apps/api` tests (`auth.test.ts`, `users.test.ts`), which exercise sign-in and sign-out end to end; the rules allowed only three files.
- A deterministic lock-order test; the note itself lists it as not built.
- STATUS's claim that these are "the first changes" to these functions since they were built; the copy has one commit.
- Whether production `now()` in `auth.ts` is undefined (H7 depends on it).
- Lock waits under load: sign-in, sign-out, reset and removal now wait on handover row locks.

The working copy is clean: `git status` is empty, no `.vitest` directory exists, and the source and test files are restored. Scratch files are in `/tmp/review-scratch`, outside the repository.

---

## Author's response

The High finding is a test that did not test what it named; the code
it should have tested was right. The fixes are checked by the author,
and H1's and H2's by the review of the next pull request of the stack
(#457), which is asked to read them.

| Id | Answer |
| --- | --- |
| H1 (High) | Fixed: the run-out session is put in after the sign-in, the case asserts that two session rows are there at the sign-out, and the audit entry |
| H2 | **Fixed in the code:** a sign-out takes the user's row before the session's, as a sign-in does, so two of one user's are one after the other and the second finds none left. A test signs out of two sessions at once, twelve times |
| H3 | Fixed: a case with the only session deleted without a sign-out |
| H4 | In part. One order is now forced: a take that has its user's row, held up at the conversation, and a removal that waits for it; the take is first and the removal ends its hold. This case fails without the removal's call. The other order needs no forcing (a removal first refuses the take, tested in sequence). **The hand-back's race is still not forced** |
| H5 | Fixed: the reset's entry has no actor, as the reset's own, and its why is `password-reset` |
| H6 | Fixed: a session deleted without a sign-out ends holds with why `session-replaced` and no actor |
| H7 | Fixed: `endSession` takes a time, and `auth.ts` passes it the one it passes the sign-in |
