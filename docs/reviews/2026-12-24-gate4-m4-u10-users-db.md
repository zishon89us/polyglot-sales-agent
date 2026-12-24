# Gate 4 review: M4 U10, second slice (`people.ts`)

**Verdict: one High, on a test, not on the code. I found no rule P3 to P17 that `people.ts` breaks. The test claimed for V9's "two requests at once for the twentieth" cannot fail, so fix that before merge (one line in the test).**

Baseline: `packages/db/test/people.test.ts` passes, 14 of 14. `git status --short` is empty at the end.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High | `packages/db/test/people.test.ts:332-341` | The test "two owners at once for the twentieth" passes with the tenant row lock deleted. The two invitations are not concurrent: the pool holds one connection at that point, and the second call spends its time opening a new one while the first commits. | Mutant (a), `people.ts:146` removed: 14 of 14 pass, three runs of three. With the pool warmed first, real code passes 3 of 3 and mutant (a) fails 3 of 3 with `['invited','invited']`. So the lock works; the test does not show it. | Before the `Promise.all`, add `await Promise.all([1,2,3,4].map(() => listUsers(app, a.tenantId)));`. Better: hold the tenant's row from a second client, start both, wait until both show in `pg_stat_activity`, then release. |
| G2 | Low | `people.test.ts:316`; `people.ts:116` | The window's edge is not held. The test jumps to 60 minutes plus 1 second, which also drops the row at 1 minute, so 18 are counted, not 19. | Mutant (i), `>` to `>=`: survives. | Invite at exactly `60 * MIN` (allowed, 19 counted) and at `60 * MIN - 1` (limited, `retryAfterSeconds: 1`). |
| G3 | Low | `people.ts:187-193`; `people.ts:238` | Two branches have no test: "already-user" after the index's refusal (a user who gained a password meanwhile), and the constraint name in `unlessLastOwner`. | Mutants (v) and (e) survive. For (e) no other 23514 is reachable today. | A test where the other transaction inserts a user with a password; (e) can be left, with a note. |
| G4 | Low | note 5b, "Tested here at the functions (… V9, V10, V13, V15 …)" | More is claimed than is held. V9's concurrency is G1. V13's "next request has the new role, no session ended" has no session in the test. V15's "identifier that is nobody's" is tried on `removeUser` only. V10's "cannot sign in or reset" is not tried here. V12's "invited owner taken back where nobody can sign in" is not in this file (5a claims it for the first slice; I did not check that). | Read of `people.test.ts:345-497`. | Either add: a session before `changeUserRole` then `useSession` is `live`; a random id for `changeUserRole`. Or narrow the sentence in 5b. |
| G5 | Low | `people.ts:82-84`; `0001_core_tables.up.sql:174` | `people.ts` is the only non-test code that writes `audit_log.created_at`, and P9 now counts by it. `psa_app` has had table-level `INSERT` on `audit_log` since 0001, so the column was already writable: not new. What is new is that a limit rests on it. Any code running as `psa_app` could already insert a back-dated or forward-dated entry in its own tenant. | Grant line; grep of `INSERT INTO audit_log` in six source files, one with `created_at`. | Accept and say so in 5b, or narrow the grant to columns without `created_at` and drop `now` from the audit write (tests would then need another way to set time). |
| G6 | Low | `people.ts:143, 255, 307` | `now` is a public parameter of three exported functions. Only tests pass it today (no caller outside `people.ts` and its test; `index.ts` only re-exports). A route that passed a request-derived time would defeat P9. | grep of callers. | A comment "tests only", as elsewhere, or check at the route's review. |
| G7 | Low | `people.ts:310-314` | `removeUser` reads the clock before it waits for the user's row. If it waits behind an acceptance or sign-in, `removed_at` and the audit entry's time are earlier than events that committed before it. `inviteUser` stamps after its lock, so P9 is not affected. | Read. | Move `stamp` below the `FOR NO KEY UPDATE` select. |
| G8 | Low | `people.ts:137-145, 249-256, 302-308` | The functions do not check that `actorUserId` is a present owner. The foreign key holds it to the tenant, so another tenant's id fails with 23503 (an exception, not a result), but an agent's or a removed user's id is accepted. | `0021_users.up.sql`, `audit_log_actor`. | The route's guard; say so in the functions' comments. |
| G9 | Low | `people.ts:188-190` | If the index refuses and the row is then gone (removed in between; `removeUser` is not behind the tenant lock), the raw 23505 is rethrown. Same as `inviteOwner`, which says "the caller may try again". | Read. | The route maps it to a retry, or the function loops once. |

## Question by question

**1. Rules against the code**
- **P3:** met. The lock is the first statement of the work, after `withTenant`'s `BEGIN` and `set_config`. `psa_app` may take it: it has `UPDATE` on some `tenants` columns since 0023.
- **P4:** met. The unused invitation is deleted, the role is set, one audit row with `again: true`, a new job. The earlier role is not recorded.
- **P5:** met. It returns before any write, and before the limit.
- **P6, P7:** met. The look is `removed_at IS NULL` under row-level security; no cross-tenant handle is taken.
- **P9:** met.
  - Counted: `user.invited` rows with an actor, strictly newer than an hour, under the tenant lock, with `at` read after the lock.
  - `Retry-After` is oldest plus an hour minus `at`, rounded up, at least 1.
  - A 409 writes nothing. Exactly 20 is refused at the 21st (mutant (r) is caught).
  - `inviteOwner` rows have no actor and are not counted (mutant (j) is caught).
- **P10, P11:** met. `removed_at` is set and the password emptied; the trigger deletes sessions, unused links and `sign_in_state`; one audit row `{invitation}`. The address is emptied only when there is no password, read from the locked row.
- **P12:** met. The same role writes nothing; no session is touched; it works on an invited user.
- **P13, P14:** met. The trigger decides; the savepoint is rolled back on refusal and released otherwise; only `users_keep_an_owner` is turned into `last-owner`.
- **P15:** met. All three cases fall out of one select under row-level security.
- **P16:** met. Fields and order are right. `invitationExpiresAt` is null for a link not made, the expiry once made, and absent once active. For several unused links it takes `max`, but both inviting functions delete the earlier one, so several cannot exist.
- **P17:** met. Audit details are role, again, from, to, invitation; the job's payload is `tokenId` only.

**2. Isolation**
- Every query is inside `withTenant`. Those without `tenant_id` (`own`, `read`, the list, the token delete, the updates by id) rely on forced row-level security, which is enough.
- Another tenant's `userId` gives `not-found`; another tenant's `actorUserId` is refused by the foreign key.
- `now`: see G6.

**3. Concurrency** (by reading the lock order, except where a test is named)
- I found no deadlock. Every path takes tenant row, then user row, then link row. The audit row's foreign key takes `KEY SHARE`, which does not conflict with `NO KEY UPDATE`. The removal's update touches no key column.
- **Two owners, same new address:** serialised by the tenant lock; the second sees the first's row and is "again".
- **Invite against accept:** whichever holds the user row first wins. The other gets `already-user`, or `useLink` returns false because its link is deleted.
- **Remove against sign-in or accept:** the session's trigger takes `FOR SHARE` on the user row and re-reads it, so no session outlives a removal. A removal that waits behind an acceptance re-reads `has_password` and keeps the address.
- **Two owners removing each other:** the advisory lock leaves one (test passes). That test would pass run one after the other too, so it shows the result, not the absence of a deadlock.
- **Remove against role change:** the second is `not-found`.
- **`inviteUser` against `inviteOwner`:** met as 23505 and becomes "again" (tested; mutant (u) is caught). The operator's job then points at a deleted link. `issueLink` answers `nothing` for that; I did not read how the worker ends such a job.

**4. Limits**
- Edges are right by reading; the hour's edge is untested (G2).
- The stated bypass (take back, invite again) is the only one I found for the per-user limit. After an index refusal the per-user count is skipped, but such a user has no counted rows.
- `audit_log_invitations` serves the query: `action = 'user.invited' AND actor_user_id IS NOT NULL` are literals in the query text, matching the predicate, with `tenant_id` and a `created_at` range on the key. I did not run `EXPLAIN`.
- `created_at`: see G5.

**6. Documents**
- 5b and the STATUS entry match the code, except 5b's list of tested cases (G1, G4).
- STATUS says "ends the user's sessions in its own transaction": true.
- The U10 entry is not the last before "## Next"; three later entries follow it. They are not about this change.

## Mutants

| Mutant | Result |
| --- | --- |
| (a) no tenant row lock | **Survives** (G1) |
| (b) per-user limit uses 20 | Caught: "the fourth invitation of one user" |
| (c1) address never emptied | Caught: V11 |
| (c2) address always emptied | Caught: V7, V10 |
| (d) audit row on same role | Caught: V13 |
| (e) any 23514 is `last-owner` | Survives (G3) |
| (f) list without `removed_at IS NULL` | Caught: V10, V17 |
| (g) earlier link not deleted | Caught: V6 |
| (h) already-user after the limit | Caught: "the twenty-first" |
| (i) `>=` at the hour | Survives (G2) |
| (j) count rows without an actor | Caught: "the twenty-first" |
| (l) order by id only | Caught: V17 |
| (m) `max` for Retry-After | Caught: both limit tests |
| (n) role not set on "again" | Caught: V6, the ops test |
| (p) role change of a removed user | Caught: V13 |
| (r) `<=` limit | Caught: three limit tests |
| (s) `read` without the removed check | Survives; equivalent, the row is held live |
| (t) expiry counts used links | Survives; equivalent, a used link means active |
| (u) index refusal rethrown | Caught: the ops test |
| (v) no already-user after refusal | Survives (G3) |

## Not checked

- Typecheck (does not work in this copy).
- `address-rule.test.ts`: not run, and its step down to 0026 not read.
- Migration 0027's down, beyond reading it.
- The worker's handling of `issueLink`'s `nothing`.
- Lock order against `settings.ts`, `profile.ts` and `service.ts`, which also hold the tenant's row.
- `EXPLAIN` for the index.
- Any concurrency case by execution other than the two in the test file and the warmed rerun of G1.
- Other documents listed in the note's section 7.
- The STATUS entries after U10's.

## Author's response

G1 was High; a narrow review checked its fix, and its report follows. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed the better way: the test holds the tenant's row from another connection, starts both invitations, waits until both are seen waiting for that row, then lets go. Author's mutant: with the lock removed from `inviteUser` the test fails (neither waits). |
| G2 | Fixed: a test at one second before the hour (limited, one second to wait) and at the hour exactly (invited). Author's mutant `>=` fails it. |
| G3 | In part: a test for `already-user` after the index's refusal. The constraint's name in `unlessLastOwner` is left: no other check can refuse those updates today. |
| G4 | Fixed both ways: V13 has a session that stays live and a random identifier; 5b's sentence says what of V10 and V12 is held here and what elsewhere. |
| G5 | Accepted and stated in 5b. The grant is not narrowed in this slice. |
| G6, G8 | Stated at the head of `people.ts`: `now` is for tests, and the actor is the route's guard's to vouch for. |
| G7 | Fixed: `removeUser` reads the clock once the user's row is held. |
| G9 | Stated in 5b and in a comment: the refusal is thrown through and the owner tries again. |

---

# Narrow review of G1's fix (part B of the review of the next pull request, by another reviewer)

**Verdict: fixed.** The rewritten test holds the tenant's row `FOR UPDATE` from an administrator connection, starts both invitations, and polls `pg_stat_activity` until two `SELECT 1 FROM tenants…` queries wait on a lock. It asserts `waiting` is 2, commits, and expects one `invited` and one `limited`. With the code as it is, `packages/db/test/people.test.ts` passes 16/16. With the lock statement removed from `inviteUser`, that test fails (`expected +0 to be 2`, after about 3.5 s) and the other 15 pass. It fails at the "both are waiting" assertion, before the outcome assertion is reached; that is still a failure tied to the lock. The file is restored.
