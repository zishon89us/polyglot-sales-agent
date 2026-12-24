# Gate 4 review: U10 first slice (address rule, migration 0026)

**Verdict: pass with fixes. No High finding; 1 Medium, 8 Low.** I found no unintended way to learn of an account elsewhere, no way to two accounts with a password for one address, no cross-tenant read or write, and no data-losing or exposing step in the migration. The one test claim that does not hold is V19 for `ops owner invite` (G1).

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | Medium | `apps/ops/src/commands.ts:486`; `apps/ops/src/ops.test.ts` (2023 to 2115) | No test at the command covers `ops owner invite` for an address with an account elsewhere. V19 names both commands and section 5a lists V19 as tested. | Mutant j: `owner invite` calling `inviteOwner(app(), …)` instead of `inviteOwnerAsOperator` passes all 110 tests of `ops.test.ts`. `owner-address-taken` appears only in the `tenant create` test (1947 to 1972). | Add an `owner invite` case to `ops.test.ts`: another tenant's active user gives code `owner-address-taken`, the message, no user and no job; an address only invited elsewhere is invited. |
| G2 | Low | `docs/design/notes/m4-u10-users-of-a-tenant.md:169` (V19) | "refused with the message it has today, nothing written" is untrue of `tenant create --owner-email`: the tenant is written and stays (`TenantWithoutOwner`). | `commands.ts:448-460`; the test at `ops.test.ts:1947` expects two tenants. | Reword V19: for `tenant create` the tenant stays and no user, invitation or job is written. |
| G3 | Low | `docs/design/notes/m4-u3-owner-invitation.md:75,77` (I5, I7) | Still the old rule: "Another tenant's user: `address-taken`" and I7's "Another tenant's: `address-taken`". `inviteOwner` never answers that now; only the operator's look does, and only for a user with a password. | `staff.ts` (`inviteOwner`, `inviteOwnerAsOperator`); `staff.test.ts:176,207` were changed, the note was not. | Correct both rows and point to migration 0026. |
| G4 | Low | `docs/design/openapi.yaml:374` | The invitation-accept 410 still reads "The link is used, expired or unknown." `api.md:105` has the fourth case. | grep of the file. | Add "or the address already has an account with another tenant". |
| G5 | Low | `packages/db/src/staff.ts:4-7`; `packages/core/src/access.ts:56-58`; `packages/email/src/index.ts:55` | Stale comments. The header of `staff.ts` says an address another tenant holds "is refused by the table's index, by name". The other two say the table's check is wider and "a later migration brings into line". | Read against 0026. | Reword the three comments. |
| G6 | Low | `0026_users_address_rule.up.sql:81-83,96` (trigger); `0021_users.up.sql` (grant `UPDATE (password_hash)` to `psa_app`) | The table does not itself keep P13. A password set to NULL without a removal is allowed to the application role and the trigger does not fire on it, so a tenant could be left with no owner who can sign in. No code does this today, and the note says so. | `users_removal_ends_sessions` already provides for "a password taken away"; `users_keep_an_owner` is `AFTER UPDATE OF role, removed_at` only. | Either fire on `password_hash` too, treating password-to-NULL on an owner as a removal, or have a trigger refuse emptying a password where `removed_at` stays NULL. Otherwise leave as documented. |
| G7 | Low | `packages/db/src/signin.ts` (`useLink` catch) | No test tells "catch this index by name" from "catch any 23505". | Mutant b2 (`code !== "23505"` only) passes `address-rule.test.ts` and `signin.test.ts` (90 tests). It is equivalent today: no other unique index can refuse that UPDATE. | Optional: a test where the UPDATE raises another 23505 and `useLink` rejects; or accept as equivalent. |
| G8 | Low | `packages/db/test/address-rule.test.ts:396` (title) | The title says the way back restores "column grants"; the test asserts only that `has_password` is gone. Grants and FORCE are held by other files. | Mutants g and i are killed only by `migrate.test.ts`; mutant f only by `isolation.test.ts`; `address-rule.test.ts` passes under all three. | Drop "column grants" from the title, or assert `has_column_privilege` for `psa_cross` there. |
| G9 | Low | Deploy order (no file) | Old code on the new schema: the old `findUserByAddress` has no `has_password` filter, and the new index lets a second, invited row exist, so a sign-in could meet the invited row and fail until the new code runs. Short-lived. | Reasoning only. | Say in the release note that API and ops are deployed with the migration, not after a gap. |

## Answers to the questions

1. **Readers and writers of `users`.** Outside tests and migrations only `signin.ts` and `staff.ts` touch the table.
   - **By address:** `findUserByAddress` (filtered on `has_password`, at most one row by the index), `inviteOwnerAsOperator`, and `inviteOwner`'s `own()`. `own()` has no tenant in its WHERE, but runs in `withTenant`, which insists on `psa_app`, so row-level security bounds it.
   - **By id inside a tenant:** `readPasswordState`, `judge`, `finishSignIn`, `useSession`, `readLink`, `useLink`, `requestReset`, `finishPasswordChange`, `issueLink`. None is affected by (a) or (b).
   - **Routes (`apps/api/src/auth.ts`):** sign-in for an address only invited now takes the `unknown-address` path, with one dummy hash as before and the same answer. Reset-request answers 202 before any lookup. Accept gives 410 only after hashing, visible only to the link's holder, as P8 intends.
   - **Worker:** I confirmed only that `email.ts` calls `issueLink`, which reads the user by id; I did not read the job handler. Nothing in `issueLink` looks elsewhere.
   - **Leak or second account:** I found no new answer, log line or email for an owner. Every write of `password_hash` meets `users_one_address`, so two rows with a password for one address cannot be stored; V4's race test holds this.
2. **`useLink`.** Before the savepoint there are only reads and row locks. After `ROLLBACK TO SAVEPOINT` and `return false`, `withTenant` commits an empty transaction: no `used_at`, no audit row, no session deleted (mutant k confirms the link is not spent). A reset's user always has a password already, so the index cannot newly refuse. The catch matches code and index name exactly; anything else is rethrown.
3. **Migration.**
   - **Check versus `isStaffAddress`:** equal by reading, and a differential test found no difference. It took the table's own constraint definitions and about 86,000 strings (random, edge lengths 60 to 67 and near 254, trailing newline, `@` variants). The test was removed afterwards.
   - **FORCE:** lifted and restored inside the runner's single transaction; a raise in the DO block rolls the lift back. Mutant f shows a permanent lift is caught.
   - **Way back:** restores 0021's index and trigger body and leaves 0022's column grants untouched; held by `migrate.test.ts`'s snapshot (mutants g, h, i).
   - **Rights:** `psa_app` reads `has_password` through its table grant; `psa_cross` through the new column grant, and is still refused `password_hash` (tested).
4. **Trigger.** By reading, all four walks behave as P13 says; the tests cover each except removal in the invited-other case with a second active owner, which the two-owner race covers. Concurrent acceptance and removal fall on the safe side: the removal sees committed rows only, and an invited owner accepted a moment before removal is re-read with its password, so the check runs. The only gap is G6.
5. **Operator.** `inviteOwnerAsOperator` keeps `address-taken` and its `NOT_INVITED` sentence; there is one commit, so I could not compare the wording with an earlier version. `tenant create` keeps the tenant and reports `owner-address-taken` with the tenant's identifier (G2).
6. **Tests.** Mutants are below. Section 5a's claims that are not tested here:
   - V19 for `owner invite` at the command (G1).
   - V3's "no error line", and V5's sign-in and reset-request, which are tested only through `findUserByAddress`; the routes' log line was not looked for in the API tests.
   - V2's "in B's list" belongs to the next slice, as 5a says.
7. **Documents.** G2, G3, G4, G5. `data-model.md`, `api.md:105`, US-D10 criterion 2, the ADR 0008 passage, u4's A7 and u7's 410 row agree with the code.

## Mutants

Baseline: `address-rule.test.ts` 21 of 21 pass.

| Mutant | Result | Caught by |
| --- | --- | --- |
| a: `findUserByAddress` without `AND has_password` | killed | address-rule V3, V5; signin A13 |
| b1: `useLink` always rethrows | killed | address-rule V3, V4 |
| b2: `useLink` catches any 23505 | **survived** | none (G7) |
| c: first index without `AND has_password` | killed | address-rule V2 to V5 and three more |
| d1: trigger without `OLD.password_hash IS NOT NULL` | killed | "an invited owner can be taken back…" |
| d2: trigger's EXISTS without `password_hash IS NOT NULL` | killed | "the only owner can be neither removed…", V18 way back |
| e1: operator's look without `tenant_id <> $2` | killed | V19 (expects `has-account`) |
| e2: operator's look without `has_password` | killed | V19 (expects `invited`) |
| f: up without the final FORCE | killed | `isolation.test.ts` only ("the migration role owns the tables and still reads no rows") |
| g: down without FORCE | killed | `migrate.test.ts` only (down reverses up) |
| h: down keeps the new trigger rule | killed | address-rule V18; `migrate.test.ts` |
| i: down without the REVOKE | killed | `migrate.test.ts` only |
| k: `useLink` spends the link on refusal | killed | address-rule V3 |
| j: `ops owner invite` uses `inviteOwner` | **survived** | none in `ops.test.ts`, 110 pass (G1) |

`git status --short` is empty.

## Not checked

- The fuzz passed, but its count of accepted strings was not printed, so how many valid addresses it exercised is not known.
- Typecheck and lint; the full suite. I ran only `address-rule`, `signin`, `migrate`, `isolation` and `ops` tests.
- The contents of `users.test.ts`, `channel.test.ts`, `messages.test.ts`; the `STATUS.md` entry for this slice; u4's section 3 and Q3 beyond a grep; the dashboard page itself.
- A mutant of `tenant create` using `inviteOwner`; I expect the test at `ops.test.ts:1947` to kill it but did not run it.
- Timing of the accept route.
- The migration against production-sized data or a migrate role that is not the tables' owner.

## Author's response

No High finding, so no narrow review; every answer below is checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed: `ops.test.ts` gains V19 for `owner invite`: an address only invited elsewhere is invited; one with an account elsewhere is refused by code and message, with no user and no job. Author's mutant: the reviewer's j now fails that test. |
| G2 | Fixed: V19 says the tenant stays for `tenant create`. |
| G3 | Fixed: U3's note, I5 and I7. |
| G4 | Fixed: the 410 of `acceptInvitation` in `openapi.yaml`. |
| G5 | Fixed: the three comments. |
| G6 | Left as it is and stated in the note's section 5a: no code empties a password without a removal. A trigger for it belongs with the slice that removes users. |
| G7 | Accepted as equivalent today: no other unique index can refuse that update. |
| G8 | Fixed: the title no longer claims the column grants. |
| G9 | Stated in the note's section 5a and in the pull request: the API and the commands of ops go out with the migration. |
| Question 6: V3's log line, V5's routes | Stated in section 5a as not tested at the routes. |
