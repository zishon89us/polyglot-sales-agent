# Gate 4 review: the tables and functions for signing in (M4 unit U4, part one)

Date: 2026-12-16. Reviewed: the part's first commit (`4240117`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database, with no
network. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Gate 4 review: M4 U4 part one, the tables and functions for signing in"

**There is no High finding.** There are two Medium findings (one performance, one test gap) and several Low ones. The code does what the note says for the database's part, and I found no cross-tenant leak, injection or deadlock.

## What I ran

All in `/tmp/review-u4a`, one vitest run at a time. `git status --short` is empty at the end and the scratch test is deleted.

| Command | Result |
| --- | --- |
| `pnpm exec vitest run packages/db/test/signin.test.ts` | 67 passed |
| `… isolation.test.ts` | 53 passed |
| `… migrate.test.ts` | 26 passed |
| `… staff.test.ts` | 16 passed |
| `… users.test.ts` | 22 passed |

- **Mutants:** 73, each applied by script, run, then restored with `git checkout`.
- **Scratch test** (`packages/db/test/zz-scratch.test.ts`, now deleted), six probes:
  - 26 SQL statements as `psa_cross`;
  - 4 as `psa_app` on `sign_in_state`;
  - reset requests after one reset is used;
  - a password change with a session id that is not the user's;
  - the cost of `countSourceAttempt` with 200,000 live rows, with `EXPLAIN ANALYZE` of the tidy-up;
  - a deadlock hunt: 40 rounds, 800 concurrent operations mixing `finishSignIn`, `finishPasswordChange`, `requestReset`, `useSession`, `endSession` and a role update, with ended sessions present. It produced 0 errors.

## Findings

| ID | Severity | Where | What is wrong | Evidence | Suggested fix |
| --- | --- | --- | --- | --- | --- |
| R1 | Medium | `packages/db/src/signin.ts:152-160`; `0022_sign_in.up.sql:67-76` | The tidy-up scans the whole of `source_limits` on every call, refused (429) ones too. No index serves `recent[cardinality(recent)]`. Cost grows with the number of live sources, which an attacker rotating IPv6 /64s controls, and the note gives this work a pool of two connections. | 1.8–3.0 ms per call on an empty table; 41.8–44.2 ms with 200,000 live rows; a refused call 44.7 ms. Plan: `Seq Scan … Rows Removed by Filter: 200001`. | Store a `newest timestamptz` column with an index on `(kind, newest)`; or tidy only on allowed attempts or on a sample of calls; or move it to a job. |
| R2 | Medium (test gap) | `signin.ts:454` (`USABLE`); `signin.test.ts:721-744` | No test uses a **reset** link twice (T4). T3/T4 pass for invitations only because the user then has a password. | Removing `t.used_at IS NULL` from `USABLE`: 67 of 67 pass. With that mutant a second use would hit the trigger `auth_tokens_used_is_final` and throw (a 500, not 410), and `readLink` would return true. | Add a test: a reset used twice, in sequence and at the same moment, gives one true and one false, and `readLink` is false. |
| R3 | Low | `signin.ts:574-581`, `527-530`, `635-638` | The three-an-hour count is of rows that still exist, and `useLink` (reset) and `finishPasswordChange` delete unused reset rows. A user who completes a reset can then be sent more. Only the holder of a link or the password can do this. | Probe: requests answered `[true,true,true,false]`; one link used; then `[true,true,false,false]`. Five `reset-email` jobs inside one hour. | Accept and say so in the note (S5 says "rows"; ADR 0008 says emails), or count from `audit_log`/a counter. |
| R4 | Low | `signin.ts:631-634` | `finishPasswordChange` does not check that `sessionId` is the user's. With any other id, all the user's sessions end, the caller's included. | Probe with a random UUID: result `changed`, 0 sessions left. | Refuse (throw, rolled back) unless a session row with that id and `user_id` exists; or document that the caller must pass its own. |
| R5 | Low | `0022_sign_in.up.sql:39` | `psa_app` has table-wide INSERT/UPDATE on `sign_in_state`, unlike 0021's column grants ("a row's identifier and its time are the database's to give"). Tenant is still held by the policy and the foreign key. | As `psa_app` in tenant A: an insert with its own `id`, `created_at = '2000-01-01'`, `locked_until = 'infinity'` succeeded. Tenant B's user: 42501. Own tenant id with B's user: 23503. Update of `tenant_id`: 0 rows. | `GRANT INSERT (tenant_id, user_id, failures, locked_until)`, `UPDATE (failures, locked_until)`. |
| R6 | Low | `signin.ts:377-381`; note section 1 | `useSession` takes `FOR UPDATE` on the session row on every request. That writes the row's lock marker each time and serialises a page's parallel requests, which undercuts the note's "to spare a write on every request". No test pins the lock. | Dropping the `FOR UPDATE`: 67 of 67 pass. | Read without a lock; lock or use a conditional `UPDATE … WHERE last_used_at <= at - 60s` only when stale; `DELETE … WHERE <ended>` when ended. |
| R7 | Low (docs) | note sections 1 and 4; `data-model.md` (`sign_in_state`) | Three claims the code does not match. (a) "One statement counts an attempt" and "costs one small statement": it is BEGIN, `stamp`, INSERT … ON CONFLICT, UPDATE, COMMIT, then the DELETE. (b) "deleted … by the next counted request of any source": refused requests tidy too, and only rows of the same kind, so `reset-request` rows stay until the next reset request. (c) data-model: "read and written … always holding the user's row first", but `readPasswordState` reads with no lock (`signin.ts:188-199`). | Reading the code; test at `signin.test.ts:294-311` (other kind is not deleted). | Correct the three sentences. |
| R8 | Low (tests) | `signin.ts:570-571` | Two boundaries of `requestReset`'s clean-up are not pinned. | `expires_at <=` to `<`: survives. `created_at <=` (one day) to `<`: survives. | Add the two boundary cases. |
| R9 | Note | `signin.ts:12-14`, `334`, `583` | The header says every time is taken once from `stamp` or the test's `now`. A new session's `created_at`/`last_used_at` and a reset row's `created_at` are the column default `now()` (transaction start); `psa_app` cannot insert them. Harmless in production, because `at` is taken later in the same transaction. Tests work around it with the administrator. | `signin.test.ts:569-572`, `878`. | Say so in the header. |
| R10 | Note | `signin.ts:326`, `526`, `631`; 0021 trigger | Multi-row deletes of `user_sessions` by different plans (tenant-wide scan, the `user_id` index) could in principle lock rows in different orders. I could not provoke it. Also `user_sessions` has no index on `tenant_id`, so the sign-in delete scans all tenants' sessions. | Deadlock hunt: 0 errors. | Leave it; if a 40P01 is ever seen, add `ORDER BY id … FOR UPDATE` in a subselect. |
| R11 | Note | `signin.ts:586` | `requestReset` queues `reset-email`, which no worker handler takes yet (grep: only `signin.ts` and `core/access.ts`). Nothing calls it yet. | grep. | Part three must land the handler before the route. |

### Answers with no finding

1. **Isolation.**
   - As `psa_cross`, these gave 42501: `SELECT *`, whole-row, `row_to_json`, `COPY`, `xmin`/`ctid`, a filter or sort on an ungranted column (`password_hash`, `role`, `user_id`, `used_at`), `FOR UPDATE`, `FOR KEY SHARE`, every write on the three tables, `sign_in_state`, and `TRUNCATE source_limits`.
   - `count(*)` and the granted columns are readable, as the note says. The role is neither superuser nor BYPASSRLS.
   - A wrong tenant with a real id is refused in every function (tests at `signin.test.ts:490`, `608`, `756`, `857`).
   - The SQL fragments (`MS`, `ENDED`, `EXPIRES`, `USABLE`) are built from constants only; every input is a parameter.
   - Nothing stores a secret. The returns are the stored hash (to the API) and the forgery token.
2. **Lockout.**
   - Boundaries are right. Every writer of `sign_in_state` first holds the user's row (`judge`, `useLink`, `finishPasswordChange`, the removal trigger), so the missing-row case and the upsert are safe.
   - A stale hash returns `changed` and is not counted (A11). A match on a locked account returns the same `refused`.
   - Lock order is user then link/state/sessions in `useLink`, `requestReset`, `issueLink`, `inviteOwner` and the removal. Audit entries take only a key share, which `FOR NO KEY UPDATE` allows.
3. **`countSourceAttempt`.**
   - The update's subquery sees the row the first statement made. An empty array gives n = 0, and a null retry is used only when allowed.
   - The tidy-up cannot see an uncommitted row, skips a held one, and re-checks one changed since its snapshot. It never waits, so it cannot deadlock.
   - No row is left with an empty `recent`. The caller's own row always holds a time inside the window.
4. **Sessions.** The touch happens only when `at >= last_used_at + 60 s`, so the CHECK `last_used_at >= created_at` cannot fail. The sign-in delete is limited to the tenant by row-level security (test at 528).
5. **Links.** 0021's trigger does nothing when a password goes from null to a value or from one value to another. The used row survives the "other resets" delete. `used_at` and `expires_at` always come after `created_at` on the database clock.
6. **Password change.** A match with no new hash throws and rolls back (test at 983).
7. **Migration.** Down is the inverse (migrate test, and mutant x24). `CREATE OR REPLACE` keeps the function's ACL. No source code deletes users, so the non-cascading foreign key matches `user_sessions`.

## Mutants

All killed by `signin.test.ts` unless stated.

| Mutant | Result | Killed by |
| --- | --- | --- |
| (a) judge `t >` to `>=` | killed | K2 |
| (b) `cardinality(kept) >=` to `>` | killed | K1–K3 and 7 others |
| (c) drop `checked === null` | killed | A16 |
| (d) drop `changed` branch | killed | A11; changed-password "another hash" |
| (e) drop user `FOR NO KEY UPDATE` in judge | killed | "six failures at the same moment" |
| (e2) drop `FOR UPDATE` on `sign_in_state` | **survived** | redundant with the user lock |
| (f) `k.n < $4` to `<=` (SET; RETURNING) | killed | S1, S3, any-window, S2, 25-at-once |
| (g) source `t >` to `>=` | killed | S3, any-window, S2 |
| (h) tidy-up without `kind`; `<=` to `<` | killed | tidy-up test |
| (i) ENDED idle `>=` to `>`; total `>=` to `>` | killed | N2; N3 |
| (j) always touch; stale `>=` to `>` | killed | N4, N5, N6; N5 |
| (k) drop `token_hash IS NOT NULL` | **survived** | equivalent (`expires_at` is null too) |
| (k) drop invitation/password clause | killed | T3/T4/T10 |
| (k) `expires_at >` to `>=` | killed | T5; reset lasts one hour |
| drop `used_at IS NULL` in USABLE | **survived** | R2 |
| drop `u.removed_at IS NULL` in USABLE | **survived** | removal already deletes the row |
| drop `kind` in USABLE | killed | T3 |
| (l) drop `token_hash = $4` | killed | T8/T9 |
| (m) drop each of the three reset DELETEs | killed ×3 | T7/K6 |
| useLink: drop user lock; drop `FOR UPDATE OF t` | **survived** ×2 | each alone is redundant; the order is not pinned |
| (n) count `>` to `>=` | killed | S5/Q4 |
| (n) drop usable check; drop its password half | killed | Q2/Q3 |
| (n) drop its `removed_at` half | **survived** | equivalent (a removed user has no password) |
| requestReset: drop user lock; limit `>=` to `>` | killed | S5 four at once; S5/Q4 |
| clean-up `expires_at <=` to `<`; day `<=` to `<` | **survived** ×2 | R8 |
| clean-up without `used_at IS NULL`; without `token_hash IS NULL` | killed | clean-up test |
| (o) drop `id <> $2`; drop resets delete; drop state delete | killed ×3 | "the right current password" |
| (p) drop DELETE `sign_in_state` at sign-in | killed | K5/A1 |
| (q) grant `users.password_hash` to `psa_cross` | killed | "cannot read users.password_hash"; isolation privileges test |
| (r) drop `removed_at IS NULL` in `findUserByAddress` | killed | A13 |
| trigger without `sign_in_state` delete | killed | K9 |
| `sign-in.failed` with an actor | killed | K1–K3, K4, K5 |
| judge without lock check; `locked >` to `>=` (judge; read) | killed | K4 and others |
| retry `ceil` to `floor` | killed | S1 |
| no delete of ended sessions at sign-in | killed | test at 528 |
| lock length swapped for window constant | killed | 16 tests fail; the cause is unclear, since both are 15 minutes |
| endSession always audits | killed | A12 |
| EXPIRES `least` to `greatest` | killed | N3, N4, N5 |
| useSession: drop `FOR UPDATE` | **survived** | R6 |
| useSession: drop removed-user guard | **survived** | unreachable (0021) |
| tidy-up LIMIT 200 | killed | tidy-up test |
| tidy-up without `SKIP LOCKED` | **survived** | no concurrency test |
| issueLink: one `kind` check dropped (either) | **survived** | redundant pair |
| issueLink: both dropped | killed | "a reset's link lasts one hour"; staff L4 |
| cross policy `FOR ALL` | killed in isolation test | survives `signin.test.ts` |
| `psa_cross` SELECT on `sign_in_state`; `psa_app` on `source_limits` | killed | isolation privileges test |
| down migration not an inverse | killed | migrate "each down step reverses its own up step" |

## What I did not check

- `make check`, lint, type-checking, and the worker's and API's tests (`apps/worker/src/email.ts` was read in the diff only).
- A non-UTC database `TimeZone` or non-ISO `DateStyle` for `stamp`'s text and `new Date(at)`.
- Isolation levels other than READ COMMITTED.
- Real lock-wait timeouts (P7's three seconds).
- The tidy-up under true concurrency. I reasoned about row locks; no test races it.
- ADR 0008 and `docs/STATUS.md` beyond the lines this commit changed.
- Timing side channels, which belong to part two.
- Whether the earlier design-review findings were all answered.

---

## Author's response

Written by the agent that wrote the code, on 2026-12-16. No High
finding, so no narrow review was asked for. **Every fix below was
checked by the author only**, by the tests named.

| ID | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed: `source_limits` has `newest`, held equal to the last of `recent` by a constraint, and an index on `(kind, newest)`; the tidy-up reads by it, oldest first, and runs only after a counted attempt. A test holds that a refused attempt deletes nothing. The reviewer's timing was not measured again |
| R2 | Medium | Fixed: a test uses a reset twice, one after the other and at the same moment |
| R3 | Low | Accepted, and said in the note's section 1 |
| R4 | Low | Fixed: the call is refused, and nothing changed, unless the session is the user's own; test |
| R5 | Low | Fixed: the application's role inserts and updates `sign_in_state` by column; the isolation test lists them |
| R6 | Low | Fixed: `useSession` holds no row to read; the delete and the write each carry their own condition. No test pins the absence of the lock |
| R7 | Low | Fixed: the three sentences, in the note and the data model |
| R8 | Low | Fixed: the two boundaries are in the clean-up's test |
| R9 | Note | Said in the file's header |
| R10 | Note | An index on `user_sessions (tenant_id)` is added, so the sign-in's delete reads its own tenant's rows. The order of multi-row deletes is left as it is |
| R11 | Note | Part three's: the `reset-email` handler before the route |

Left unpinned, as the report lists them: the lock on `sign_in_state`
alone, either half of `useLink`'s two locks alone, `SKIP LOCKED`, and
the mutants the reviewer calls equivalent or unreachable.
