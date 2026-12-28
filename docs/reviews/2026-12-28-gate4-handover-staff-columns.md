# Gate 4 review: the staff columns of a handover (#453)

Reviewer: an independent subagent that did not write the change, on
2026-12-28, in a copy of the repository; it ran the new test file and
the migration tests, and three mutants. Its report is below, unedited.
The author's response follows it.

---

# Gate 4 review: the staff columns of a handover

**Verdict: no High finding; mergeable once R1 is fixed (one Medium test gap), with seven Low items to fix or carry into the next pull request.** Baseline: `handover-staff.test.ts` 12/12 pass and `migrate.test.ts` 26/26 pass.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| R1 | Medium | `packages/db/test/handover-staff.test.ts` (last test, "attaching again (A14)"); `packages/db/src/handover.ts:212-219` | The only test of the throw uses an `in-progress` handover and a session id that does not exist. For that row the table refuses the move anyway. The case only the throw guards, a `waiting` held handover moved to another real session, has no test. | With the throw removed the test fails only on the message: it got `violates check constraint "handovers_answered_exactly"`. For a `waiting` held row and a real second session, no check or FK stops the UPDATE at `handover.ts:221`, and the hold would be carried. | Add a case: a `waiting` held handover, a second real session, expect the throw, and expect session and holder unchanged. |
| R2 | Low | `packages/db/src/handover.ts:212-228` against the note's A14 | A14 says "the re-attachment's statement is restricted to `detached` and `followed-up`". The statement is still `WHERE id = $1`; the code throws before it instead. | Read of the code. The guard is equivalent, since 0013's check makes `session_id IS NULL` the same as those two states. | Either add `AND ($4 IS NOT TRUE OR session_id IS NULL)` to the UPDATE, or change A14 to say "refused by a throw". |
| R3 | Low (latent) | `packages/db/src/outbound.ts:606-608` and `1163-1170`; `handover.ts:293-305` | `waitingHandover` returns `in-progress` rows too. After 24 hours `joinHandover` calls `detachHandover`, which now does nothing for `in-progress`, and still returns `"none"` as if it had detached. | Read of the code. Not reachable today, since nothing makes `in-progress`. A13 (2) and section 10 put the fix in this unit's first pull request; it is not in this diff. | In the next pull request skip the 24-hour test for `in-progress` in both places. Until then the new `detachHandover` comment promises more than its callers honour. |
| R4 | Low | `0028_handover_staff.up.sql`, `handovers_answered_exactly` | The migration aborts if any row is in `in-progress`, `handed-back` or `answered`. 0013 allows those states. | No statement in `packages/db/src` or `apps/*/src` writes those states, so M3 data is only `waiting`, `detached`, `closed-unanswered` and passes all three checks. Only a hand-edited row would fail. | Say so in the migration's comment, or backfill `answered_at = coalesce(ended_at, attached_at)` for such rows before adding the check. |
| R5 | Low | `0028_handover_staff.down.sql` | The down comment covers `answered` rows only. An `in-progress` row survives the down still attached, and M3's session-end statement (`state = 'waiting'` only) never ends it; M3's re-attachment would move it to a new session. | Read of the code. `answered` rows do satisfy 0013 after the down (`session_id` null, `ended_at` set). Drop order is valid. The down is lossy for holds and answers, which is expected. | Add to the comment that `in-progress` rows must be closed by hand before running M3 code, or have the down set them to `answered` with `session_id` null and `ended_at = now()`. |
| R6 | Low | `0028_handover_staff.up.sql` (`hold_ended_at`); `sessions.ts:97-107`; `handover.ts:221-229`, `301-305` | `hold_ended_at` has no constraint and nothing clears it: not the session's end, not the detachment, not the re-attachment. A stale value survives into the next attachment. | Read of the code. Harmless under A13 (2)'s "later of attachment and `hold_ended_at`" only while the old value is before the new `attached_at`. A check added later needs a backfill. | Decide now: either clear it at re-attachment, or clear it wherever `session_id` becomes null and add `CHECK (hold_ended_at IS NULL OR state IN ('waiting','in-progress'))`. |
| R7 | Low | `0028_handover_staff.up.sql`, `handovers_holder` | The FK has no `ON DELETE`, and no rule stops a hold by a user whose `removed_at` is set. | `removeUser` (`people.ts:~330`) is an UPDATE of `removed_at`, and `psa_app` has no DELETE on `users`, so it cannot fail on the FK now or later. The administrator `DELETE FROM users` in `apps/ops/src/ops.test.ts:2011`, `apps/api/src/auth.test.ts:149`, `users.test.ts:96` and `apps/worker/src/email.test.ts:547` will fail once those suites create holds. | Acceptable for this pull request. The removal pull request must clear holds in the same transaction and refuse a take by a removed user. |
| R8 | Low | `handover-staff.test.ts` | Behaviour with no test: (a) `psa_app` setting a hold to a user (every hold is set by the administrator; the app role only writes NULLs, through `storeInbound` and `detachHandover`); (b) the down migration with rows present; (c) `detached_at` after `detachHandover`; (d) an unheld `waiting` handover at a session's end in this file; (e) `turns_counted_from`. The "nothing changes" assertion in the last test holds by rollback whatever the code does. | Read of the tests. | Add (a) as one `withTenant` UPDATE as the app role, and (c) as one more field in the existing expectation. The rest can wait. |
| R9 | Low | `docs/design/notes/m4-u11-handover-with-staff.md:247-248`; `docs/design/data-model.md:~420-447` | The note's section 10 says "the two checks"; the migration has three checks and an FK, and data-model says three. Data-model's M3 paragraph still says "M4 takes that out" of the 24-hour detachment, which stays for `waiting` (A13 (2)). Its column table lacks `held_at` and `hold_ended_at`. | Read of the docs. These files are in the tree but not in `/tmp/review-a.diff`, which lists five files only. | Correct the three places. |

## Mutants tried

| Mutant | Caught by | Restored |
| --- | --- | --- |
| `sessions.ts`: hold-clearing removed from the session-ending UPDATE | 4 tests, all four of "a session's end (A13, 1)", each on `handovers_held_only_while_attached` | Yes, `git checkout -- packages/db/src/sessions.ts`; status clean |
| `sessions.ts`: `detached_at` set to the session's end on the answered branch too | "a handover staff answered is over, as answered..." (`detached: null` expected) | Yes |
| `handover.ts`: the throw disabled (`if (false)`) | "a handover attached to one session is not moved...", but only on the message; the table refused the move itself (R1) | Yes, `git checkout -- packages/db/src/handover.ts`; status clean |

The second and third ran together in one vitest run; they hit different tests. No `.vitest` directory was created.

## Checked and found sound

- **Checks against A14:** a hold only in `waiting`/`in-progress`; `answered_at` exactly in `in-progress`, `handed-back`, `answered`; a hold has its time. All three are right and complete.
- **FK:** `users` has `UNIQUE (tenant_id, id)` (0021:28). The FK is MATCH SIMPLE, so a null holder is not checked. A hold by another tenant's user is refused, and tested.
- **Privileges and RLS:** `psa_app` has table-level `SELECT, INSERT, UPDATE` on `handovers` (0013) and on `sessions` (0006:136), with no column-level grants on either, so the new columns are writable. The policy is on `tenant_id` only and is unaffected.
- **Index:** partial on `(tenant_id, held_by_user_id)`; it serves the removal and the FK's referenced side.
- **Session-ending UPDATE:** every `CASE h.state` reads the old row, so nothing depends on SET order. `s.ended_at` is set by the statement before it in the same transaction, so it is never null.
  - `waiting` becomes `detached`: session null, `detached_at` the session's end, `ended_at` null, hold null. Satisfies all checks of 0013 and 0028.
  - `in-progress` becomes `answered`: session null, `ended_at` the session's end, `answered_at` kept, `detached_at` untouched, hold null. Satisfies all checks.
  - `held_by_user_id = NULL` is always paired with `held_at = NULL`, here and in `detachHandover`.
- **Other statements on `handovers`** (all in `handover.ts`): the 14-day close at 184 acts on a `detached` row; the INSERT at 198 makes `waiting` with nulls; the re-attachment at 221 leaves state alone when "added" and starts from `detached`/`followed-up` when "attached". None can violate a new check. `inbound.ts` and `people.ts` do not write `handovers`.
- **The throw is not on an ordinary path.** `sessions.ended_at` is set only in `openSession` (`sessions.ts:88`), which detaches or ends the handover in the same transaction. A session is inserted only in `sessionFor` (`sessions.ts:147`), after `openSession`. `conversations` has `UNIQUE (tenant_id, contact_id)` (0001:87). The callers:
  - `finishTurn` (`outbound.ts:336`), `raiseEmergency` (1153), the unreadable-batch path (1221) and the two-fallbacks path (1986) each call `openSession` and require its id to equal the trigger's session.
  - `joinHandover` (613) does not call `openSession`, but only triggers after `waitingHandover(turn.sessionId)` found the row, so the result is "added".
  - Session over by time, then a turn or a tap arrives: either `storeInbound` already ended it (handover detached, so `joinHandover` returns "none" and the others "session-over"), or nothing has ended it yet and the handover is still on `turn.sessionId` ("added").
- **STATUS.md:** its statements on 0028 are true of the code as far as read.

## Not checked

- Any suite other than the two run (`apps/*`, `sessions.test.ts`); R7's effect on them is from reading.
- The up migration against a copy of production data.
- The `psa_cross` policy on `handovers`.
- The FK check as executed under `psa_app` with forced RLS on `users`: PostgreSQL runs it as the table owner, but no test exercises it (R8a).
- A15: I did not look for its code; only `apps/api/src/auth.test.ts` matched a grep for `A15|turns_counted_from`. The STATUS.md sentence on it was read only in part.
- `state-machines.md`, `api.md`, `openapi.yaml`.

---

## Author's response

No High finding. The fixes are checked by the author only.

| Id | Answer |
| --- | --- |
| R1 | Fixed: a case with a `waiting`, held handover left on an ended session and a real next session. With the throw disabled it fails on the row itself (the session and hold moved), run once as a mutant and restored |
| R2 | Fixed in the note: A14 says the re-attachment is refused by an error before its statement |
| R3 | Fixed in the next pull request of the stack (#454), where the 24 hours are read by one function that is for `waiting` only |
| R4 | Fixed: the migration's comment says a row put into one of those states by hand stops it. No backfill: no such row can come from the application |
| R5 | Fixed: the down's comment |
| R6 | Fixed: `hold_ended_at` is cleared wherever the attachment ends, and a fourth check holds it to the attached states |
| R7 | Accepted as said; the removal's pull request clears holds. The take in #454 refuses a removed user |
| R8 | (a) and (c) done: the hold is set as the tenant's role, and `detached_at` is in the expectation. (b), (d), (e) not done |
| R9 | Fixed: the three places |
