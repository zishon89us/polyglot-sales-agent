# Gate 4 review: M4 U9, the credentials table and its functions

Reviewed in `/tmp/review-t` (commit `40e3943`). `git status --short` is empty at the end: every mutant was restored and the temporary probe test was deleted.

**Verdict:** no departure from the note's rules for this slice was found in `channel.ts` or migration 0024. The findings are one test whose title claims more than it checks (G1), four further test gaps (G2 to G5), and Low items in the migration and documents.

## What I ran

| Command | Printed result |
| --- | --- |
| `timeout 110 pnpm exec vitest run packages/db/test/channel.test.ts` (baseline, and again at the end) | `Test Files 1 passed (1)`, `Tests 25 passed (25)` both times |
| `timeout 115 pnpm exec vitest run packages/db/test/isolation.test.ts` (once) | `Test Files 1 passed (1)`, `Tests 53 passed (53)` |
| The same `channel.test.ts` command, once per mutant of `packages/db/src/channel.ts` (19 mutants) | See the mutants table |
| A temporary probe file `packages/db/test/zz-probe.test.ts`, run five times in four versions, then deleted | Passed each time; results are quoted in the findings as "probe" |

One vitest ran at a time. No whole suite, no `make check`, no type-check.

What the probes showed, beyond the findings:

- **Cross-tenant role and the credentials columns:** `SELECT id … WHERE credentials_encrypted IS NOT NULL`, `ORDER BY verified_at` and `INSERT … RETURNING credentials_id` are each refused with 42501.
- **Errors raised as the application role:** a 23514 or 23505 carries no `detail`, so no failing row, encrypted value or hint is in the error. Tried with a bad business account id, a hint that is not ASCII, a held number and a duplicate primary key.
- **Another tenant's count:** the application role sees 0 rows and updates 0 rows of another tenant's `channel_check_counts`; an insert for another tenant is refused with 42501.
- **Races:** 40 rounds of `storeCredentials` (8 of them onto a held number) against two `rejected` results, one `indeterminate` result and a `countCheck` gave no error and no deadlock. After every store the new credentials were verified, and no `channel-unverified` job named a new `credentials_id`. There was at most one `channel-unverified` job per `credentials_id`.
- **The way back:** run with an account row and a count row present, it left exactly the columns, constraints and grants of 0001 (application role: table `SELECT` only; cross-tenant role: table `SELECT, INSERT`).
- **Grants against section 5:** the column grants in `information_schema.column_privileges` after the way forward match section 5, plus the interim `INSERT (tenant_id, channel, receiving_number_id)` for the cross-tenant role.

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High (a claimed check does not check; the code is right today) | `packages/db/test/channel.test.ts:346` (title), `:390-400` (the loop) | The E12 test says "indeterminate writes the time and the result and counts, and nothing else". It runs `indeterminate` only on a verified account and never reads `last_check_at`. K15's "only `ok` and `rejected` touch `verified_at`" is not held for an unverified account, and "every completed check writes `last_check_at`" is not held for `indeterminate`. | Mutant M8 (`ELSE coalesce(verified_at, $2::timestamptz)` at `channel.ts:290`, so an indeterminate check verifies an unverified account): 25 passed. Mutant M14 (`last_check_at` not written on `indeterminate`, `channel.ts:286`): 25 passed. Probe on the real code: after `rejected` then `indeterminate`, `verified_at` is null and `indeterminate_run` is 1. | In E12, after the `rejected`, write `indeterminate` and expect `verified_at` null, no new audit row and no new notice. Pass `now` and expect `last_check_at` to equal it for each result. |
| G2 | Medium | `packages/db/src/channel.ts:76` and `packages/db/test/channel.test.ts:265-285` | K11's tenant lock has no test that fails without it. The "two stores at once" test uses tenant `a`, which has an account, and there the account's own lock at `channel.ts:84` is enough. For a tenant with no account the tenant lock is the only thing in the way. | Mutant M2 (no `FOR NO KEY UPDATE` at line 76): 25 passed. Probe under M2, two stores at once for a tenant with no account, 10 rounds: every round gave one `stored` and one `number-held`, with an operator's notice queued for a number nobody else holds. The real code gave `stored, stored` in all 10. | Add the same race for a tenant with no account, expecting two `stored`, one account and no `channel-number-held` job. |
| G3 | Low (interim; not verified by a run) | `packages/db/src/channel.ts:124-136` | `number-held` is concluded from the number's unique index alone. The file's claim (lines 4-5) that this is "the only way another tenant's number is met" holds only among callers that take the tenant lock. The cross-tenant role's interim insert (`packages/db/src/operator.ts:125`) does not take it. If it inserts this tenant's own number while `storeCredentials` runs for the same tenant with no account, the store would be refused by its own tenant's row and answer `number-held` with a false notice. | Reasoned from the M2 probe, where the number's index was the one reported and not `channel_accounts_one_for_a_tenant`. The race with the cross-tenant insert itself was not run. | Goes away when the interim insert does. Until then, say so beside the claim in lines 4-5. |
| G4 | Low | `packages/db/src/channel.ts:126` | The test of the constraint's name has no test. Any 23505 could be read as `number-held`. | Mutant M12 (`refused.code !== "23505"` only): 25 passed. | A test in which the store hits another unique constraint and rejects with it. One way: an account inserted for the tenant by another connection between the read and the insert. |
| G5 | Low | `packages/db/src/channel.ts:118`, `:287` | Two resets of `indeterminate_run` that K24 asks for are untested: on `rejected`, and on a store over an existing account. | Mutant M10 (`rejected` keeps the run): 25 passed. Mutant M11 (the store's `indeterminate_run = 0` removed): 25 passed. | In E12, write `rejected` after an `indeterminate` and expect 0. Store again after an `indeterminate` and expect 0. |
| G6 | Low | `packages/db/migrations/0024_channel_credentials.up.sql:27-40` | The table admits rows the functions never write: verified with a last result of `rejected`; `indeterminate_run` above 0 with no credentials; a `receiving_number_id` that is not digits (K5's form is checked for `business_account_id` only). | Probe: as the application role, `SET verified_at = now(), last_check_at = now(), last_check_result = 'rejected', indeterminate_run = 5` changed 1 row, and `SET receiving_number_id = 'not a number'` changed 1 row. As the administrator, `indeterminate_run = 7` on a bare account changed 1 row. | Add `CHECK (verified_at IS NULL OR last_check_result <> 'rejected')`, and add `indeterminate_run = 0` to `channel_accounts_nothing_without_credentials`. The number's form cannot be constrained while fixtures use `n-1` and `+1555…`; say so in the data model. |
| G7 | Low | `packages/db/migrations/0024_channel_credentials.up.sql:77`, `:85` | Two things about the count. Anything running as the application role in the tenant's scope can set its own count back, so K12's limit is the code's and not the database's; the note's section 5 and H8 do not list it. The `10` in the CHECK repeats `CHANNEL_CHECKS_PER_HOUR`, so raising the constant makes `countCheck` throw 23514 instead of counting. | Probe: `UPDATE channel_check_counts SET calls = 1` as the application role changed 1 row that held 10. Mutant M6 (limit 11) failed both E14 tests by a thrown error. | Add the count to H8's "Left" column. Put a comment at the constant naming the CHECK. |
| G8 | Low | `packages/db/src/channel.ts:361` | `countCheck` does not look at whether the lock found the tenant. For a tenant that does not exist it throws a foreign key error, where `storeCredentials` answers `no-tenant`. | Probe: `countCheck(app, '00000000-0000-4000-8000-000000000000')` rejected with 23503, `channel_check_counts_tenant_id_fkey`. | Check `rowCount` as line 79 does and answer a result, or document the throw. |
| G9 | Low | `packages/db/migrations/0024_channel_credentials.up.sql:30` | On a database where a tenant has two accounts the way forward fails with a message that names no tenant. Nothing in the migration, the data model or STATUS says what an operator then does. It does fail whole. | Probe: with two accounts for one tenant, `migrateUp` rejected with 23505, "could not create unique index "channel_accounts_one_for_a_tenant"", detail "Duplicate keys exist."; the table then had only its five old columns. | A sentence in the migration's header and the data model: the step refuses such a database, changes nothing, and the second account must be removed first. |
| G10 | Low | `packages/db/migrations/0024_channel_credentials.down.sql:3-5`; `packages/db/test/channel.test.ts:603-661` | The header says the way back "fails if a tenant's account was made by the application role with an identifier of its own and something else has come to depend on that". No such failure is in the statements. Separately, the E23 test does not assert that the application role's `INSERT` and `UPDATE` rights are gone after the way back; it checks only the cross-tenant role's `SELECT *`. | Probe: the way back ran with an account row and a count row and left the grants of 0001 exactly. I did not try it with an account made by `storeCredentials` that a conversation refers to; I see no statement that would fail on one. | Remove or correct the sentence. In E23, compare `column_privileges` and `table_privileges` for both roles after the way back. |
| G11 | Low | `packages/db/test/channel.test.ts:3`; `docs/STATUS.md` (the third-slice entry, last before `## Next`) | Both name "the database's part of E8". No test in the file is about E8: `grep -n "E8" packages/db/test/channel.test.ts` gives the header line only. E8's database part is that nothing is called, so nothing here can show it. | The grep above. | Drop E8 from both lists. |
| G12 | Low (not verified by a run) | `packages/db/src/channel.ts:82-84` | `storeCredentials` reads its time before it waits for the account's lock. A result written while it waits can carry a later `last_check_at` than the store that replaces it. | Read from the order of the statements only. Nothing compares the two times today. | Read the time after line 84. |

Looked at and found in order (no finding):

- **Lock order.** `storeCredentials` takes the tenant then the account; `countCheck` takes the tenant then the count; `writeCheckResultIn` takes the account only. Its audit and job inserts take key-share locks on the tenant, which do not wait for `FOR NO KEY UPDATE`. I found no cycle, and the 40-round probe raised none.
- **The savepoint path.** The job is queued after the rollback to the savepoint, in the same transaction, and is there after the commit (E10, and mutants M7 and M18).
- **Audit rows.** They hold the number's id, `numberChanged`, `by` and `found`, and no token, hint or encrypted form (E7, and the probe's audit rows).
- **D10.** `readCredentials` reads the token, the `credentials_id` and the number in one statement (`channel.ts:237-239`).

## Mutants

All in `packages/db/src/channel.ts`, each run against `packages/db/test/channel.test.ts` and restored with `git checkout`.

| # | Change | Caught? | By |
| --- | --- | --- | --- |
| M1 | `writeCheckResultIn`: the `credentials_id = $3` guard removed | Caught | E13 |
| M2 | `storeCredentials`: tenant lock removed | **Not caught** | (G2) |
| M3 | `countCheck`: tenant lock removed | Caught | E14 "twelve at once" |
| M4 | Notice and audit row on every `rejected` (`&& before.verified` removed) | Caught | E12, E18 |
| M5 | Hint threshold 39 | Caught | E7 "no account" |
| M6 | Limit 11 | Caught | Both E14 tests (by the table's CHECK throwing) |
| M7 | `ROLLBACK TO SAVEPOINT` removed | Caught | E10 |
| M8 | `verified_at` set on `indeterminate` when it was null | **Not caught** | (G1) |
| M9 | `indeterminate_run` never reset by a result | Caught | E12 |
| M10 | `indeterminate_run` not reset by `rejected` only | **Not caught** | (G5) |
| M11 | The store's `indeterminate_run = 0` removed | **Not caught** | (G5) |
| M12 | Any 23505 treated as `number-held` | **Not caught** | (G4) |
| M13 | `writeCheckResultIn`: row lock removed | Caught | E18 (2 of 5 changed in that run; a race, so it could pass by chance) |
| M14 | `last_check_at` not written on `indeterminate` | **Not caught** | (G1) |
| M15 | `ok` always overwrites `verified_at` | Caught | E12 |
| M16 | A store over an account keeps the old `credentials_id` | Caught | E11, E13 |
| M17 | No audit row for `channel.verified` | Caught | E12 |
| M18 | `channel-number-held` job not queued | Caught | E10 |
| M19 | Hint taken from the token's first four characters | Caught | E7, K14 |

13 caught, 6 not caught.

## Cases of the note (E7 to E23, database part) with no test

- **E12:** `indeterminate` on an unverified account, and the time written by each result (G1).
- **E13:** the stale result is tested one call after the other only. No test holds a check open while a store runs; my probe did, 40 rounds, and it held.
- **K11:** two stores at once for a tenant with no account (G2).
- **E7:** a token of exactly 40 characters. The tests use 39 and 51, so a threshold of 41 would pass. Not run as a mutant.
- **E20:** "the cross-tenant role's insert is refused" is not so in this slice, as agreed. The application role's lack of `INSERT` on `created_at` and `indeterminate_run` is asserted only through the grant list in `isolation.test.ts:605-645`, not by a refused statement.
- **E23:** the application role's rights after the way back (G10), and the way forward on a database with two accounts for a tenant (G9).
- **E8:** nothing to test here (G11).
- **E9, E15, E16, E19, E21, E22:** not the database's in this slice. E17 and E18 have their database parts (an unreadable value; five refusals racing).

## What I did not check

- Type-checking, lint, the whole suite, `make check`.
- Every test file other than `channel.test.ts` and `isolation.test.ts`. In particular I did not run the ops, worker or API tests that still insert bare accounts as the cross-tenant role, so whether the narrowed grants break one of them is not verified. I read `operator.ts:125` (`RETURNING id`, which the column grant allows) and `inbound.ts:235` (`SELECT id`) only.
- `packages/db/src/credentials.ts` beyond what `storeCredentials` and `readCredentials` call. The earlier slice is not under review.
- Deadlocks with transactions outside this file: the webhook's insert of a conversation, a tenant's settings save, and the worker's send that will call `writeCheckResultIn`. A store that changes the number takes a stronger lock on the account's row than one that does not, because the number is a referenced unique key. I reasoned that it only waits, and did not run it.
- The cross-tenant insert racing a store (G3), and the read-time order (G12): reasoned, not run.
- What the worker does with a `channel-unverified` or `channel-number-held` job that has no handler. Nothing queues one yet.
- `docs/design/data-model.md` and `docs/STATUS.md` were read against the code for the two sections named. No other document was read.
- `packages/core/src/access.ts` and `packages/db/src/index.ts`: read for the constants and the export line only.

## Author's response

One High finding (G1), fixed; a narrow review of that fix follows
below. **Every other fix was checked by the author only**: the six
mutants the reviewer found alive (M2, M8, M10, M11, M12, M14) were run
again by the author against the changed tests and each now fails one
or two tests; `channel.test.ts` has 32 tests (25 before); `make check`.

| # | Answer |
| --- | --- |
| G1 | Fixed. E12 passes a time to every result and reads `last_check_at` back; a second E12 test writes `indeterminate`, then `rejected`, then `ok` on an account that is not verified and holds `verified_at`, the time, the result, the count, no audit row and no notice at each step. |
| G2 | Fixed: two stores at once for a tenant with no account, five rounds, expect two `stored` on one account and no notice. Without the tenant's lock it fails. |
| G3 | Said beside the claim in `channel.ts`: it holds among callers that take the tenant's lock, and the interim insert does not; it goes with that right (the fourth pull request of this stack). The race itself was not run. |
| G4 | Fixed: the cross-tenant role's insert is held open so that the store waits on the one-account rule; the store rejects with that constraint, queues no notice and writes no audit row. |
| G5 | Fixed: `rejected` after `indeterminate` leaves the count 0; a store over an account with a count leaves 0. |
| G6 | Fixed for two of three: a new check (`verified_at` only with a last result of `ok` or `indeterminate`), and `indeterminate_run = 0` without credentials; each has a row in the table of refusals. The number's form is left to the API and the command (K5), and the data model says so. |
| G7 | Said: the note's H8 and the data model say the limit is the code's; the constant and the table's check name each other. |
| G8 | Fixed: `countCheck` throws "no such tenant" for one; tested. |
| G9 | Said in the migration's header and in the data model. |
| G10 | Fixed: the sentence is gone; E23 compares the rights by column and by table for both roles after the way back, and that the count's table is gone. |
| G11 | Fixed: E8 is out of both lists; E17 and E18, whose database parts are tested, are in. |
| G12 | Fixed: the time is read once the account's row is held. |
| A token of exactly 40 characters | Tested: it has a hint. |
| E13 held open | Not added: the reviewer's probe did it for 40 rounds; the test stays one call after the other. The API's test of a check held open comes with the route. |

---

The narrow review of G1's fix, unedited:

# Narrow review: the fix of G1 (credentials table)

**Verdict: G1 is fixed.** Both gaps the earlier review named now have a test that fails: (a) `indeterminate` verifying an unverified account, and (b) `last_check_at` not written on `indeterminate`. No K15 behaviour named in the brief is left without a test that can fail.

## What I ran

- Read `describe("writing what a check found (K15)"` in `/tmp/review-n/packages/db/test/channel.test.ts` (5 tests) and `writeCheckResultIn` in `/tmp/review-n/packages/db/src/channel.ts` (lines 270-330).
- Baseline, `cd /tmp/review-n && timeout 110 pnpm exec vitest run packages/db/test/channel.test.ts`: `Test Files 1 passed (1)`, `Tests 32 passed (32)`.
- Nine mutants of the single `UPDATE` in `writeCheckResultIn`, one at a time with the same command: the six requested and three of my own (g-i).
- Each mutant was restored with `git checkout -- packages/db/src/channel.ts`; `git status --short` was empty at the end.

## Mutants

Test names, all in the K15 block:

- **T1** = "E12: rejected empties verified, ... indeterminate writes the time and the result and counts, and nothing else"
- **T2** = "E12: on an account that is not verified, indeterminate writes its time, its result and its count, and leaves it unverified ...; ok verifies as of its own time"
- **E18** = "E18: five refusals racing in five transactions empty verified once ..."

| # | Change | Caught | By | Printed count |
|---|---|---|---|---|
| a | `indeterminate`: `verified_at = coalesce(verified_at, $2::timestamptz)` | yes | T2 | 1 failed, 31 passed |
| b | `last_check_at` not written on `indeterminate` | yes | T1, T2 | 2 failed, 30 passed |
| c | `last_check_at` not written on `rejected` | yes | T2 | 1 failed, 31 passed |
| d | `last_check_at` not written on `ok` | yes | T1, T2 | 2 failed, 30 passed |
| e | `indeterminate`: `verified_at = NULL` | yes | T1 | 1 failed, 31 passed |
| f | `ok` on unverified: `coalesce(verified_at, now())` instead of the time passed in | yes | T2 | 1 failed, 31 passed |
| g (extra) | `ok` always overwrites `verified_at` with the time passed in | yes | T1 | 1 failed, 31 passed |
| h (extra) | `rejected` leaves `verified_at` as it was | yes | T1, T2, E18 | 3 failed, 29 passed |
| i (extra) | `last_check_result` not written on `indeterminate` | yes | T1, T2 | 2 failed, 30 passed |

Notes on how they were caught:

- **Mutant a** is caught only by T2, the test on an unverified account. That is the test that closes G1(a).
- **Mutant c** is caught by T2 only. T1 asserts `last_check_result` after `rejected` but not `last_check_at`.
- **Mutant h** printed a database check-constraint violation (`channel_accounts_verified_not_rejected`). I did not check whether the tests' own assertions would also have caught it without the constraint.

## Findings

None at High or Medium.

**Low (observation, no action needed for G1):** three mutants (a, c, f) are each caught by T2 alone. The K15 time and unverified-account guarantees therefore rest on that one test; weakening it would reopen G1(a).

## Not checked

- Type-checking (does not work in this copy) and lint.
- Any test file other than `packages/db/test/channel.test.ts`, and any caller of `writeCheckResult` / `writeCheckResultIn`.
- The design note itself: I took the K15 rule as stated in the brief and did not read `docs/design/notes/m4-u9-channel-credentials.md`.
- The `indeterminate_run` counter, audit rows, the K19 job, and the `applied: false` path. I read their tests but ran no mutants against them.
- The `stamp` helper in `sessions.ts`, and what happens when no `now` is passed.
- Flakiness: each mutant was run once.

**Author:** the Low observation is read; nothing changed for it.
