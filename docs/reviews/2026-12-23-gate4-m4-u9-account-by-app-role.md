# Gate 4 review: M4 U9, only the application role makes an account

Verdict: no High finding. The revoke does what it says and two tests hold it. Three Low findings: the down migration is checked by nothing, comments overstate what the database enforces, and `db check` does not look at the cross-tenant role's column rights.

## What I ran

All in `/tmp/review-t`, one vitest at a time. `git status --short` was empty at the end.

| Run | Result |
| --- | --- |
| `vitest run packages/db/test/isolation.test.ts` (baseline) | 53 passed (53) |
| `vitest run packages/db/test/channel.test.ts` (baseline) | 33 passed (33) |
| `vitest run apps/worker/src/channel-notice.test.ts` (baseline) | 15 passed (15) |
| Temporary probe test (created, run, deleted): fresh migrated database, catalog queries as administrator | 1 passed; output below |
| Six mutant runs | see the mutants table |

Probe output at schema version 25:
- **`information_schema.column_privileges`, `psa_cross` on `channel_accounts`:** only `SELECT (channel, created_at, id, receiving_number_id, tenant_id)`. No INSERT row.
- **`information_schema.table_privileges`:** `psa_app` SELECT; `psa_migrate` everything; nothing for `psa_cross` or PUBLIC.
- **`has_table_privilege` / `has_any_column_privilege` for `psa_cross`:** INSERT false/false, UPDATE false/false, DELETE false.
- **Role membership:** `pg_auth_members` has no row involving a `psa_*` role; all three are `rolsuper=false`, `rolbypassrls=false`, `rolinherit=false`.
- **Definer functions:** no `SECURITY DEFINER` function in `public` mentions `channel_accounts`.
- **Policies:** `tenant_isolation` for `psa_app` and `cross_tenant` for `psa_cross`, both for all commands. The cross policy still permits an insert, so only the missing privilege stops it.

## Answers to the five checks

1. **Non-test inserts as the cross-tenant role: none found.**
   - The only `INSERT INTO channel_accounts` in `apps/*/src` and `packages/*/src` outside tests is `packages/db/src/channel.ts:109`, inside `storeCredentials`.
   - `evals/src/run.ts:258` inserts on the `administrator` connection, not `cross` (which exists at line 213). 0025 does not break it. Not verified by running the evals.
   - `apps/ops/src/commands.ts` imports `storeCredentials` and has no direct insert.
2. **The migration is the exact inverse.**
   - The up revokes `INSERT (tenant_id, channel, receiving_number_id)` from `psa_cross`, matching the grant at `0024_channel_credentials.up.sql:64`; the down re-grants the same text.
   - `0024`'s down (line 17) still revokes that grant itself, so going down through both is consistent.
   - No other path lets `psa_cross` insert (probe above).
   - `policy-check.ts` did not change. It needed no change to keep passing, but see G3.
   - I found no schema fingerprint or migration-count inventory; `channel.test.ts` finds 0024 by name at index 23, unaffected.
3. **Mutants:** table below.
4. **`bareAccount` is test-only, and the header comment is accurate only as a statement about product code.**
   - It is imported only by `*.test.ts` files. `evals/src/run.ts:36` imports `adopt`, `createTestDatabase` and `TestDatabase` from `./testing`, not `bareAccount`.
   - "`storeCredentials` … is the only thing of the product that makes an account" is true by grep.
   - The race is closed by convention, not by the database: `psa_app` keeps INSERT and can insert without the tenant lock (G2).
5. **Documents.**
   - `data-model.md` `channel_accounts`: the column list for the cross-tenant role and "makes no account" match the probe. "under the tenant's row lock" describes `storeCredentials`, not a database rule (G2).
   - `STATUS.md`, last two entries: the seventh-slice entry is true as checked. `mockCredentials` is called only by its own test (grep), and `seedTenant`'s account is bare. The sixth-slice entry (operator's command) I checked only for "stores as the application role by the same function" (import present) and the replaced-number message (`commands.ts:609-611`); the rest is not verified.
   - `decisions-needed.md` row 74:
     - (j) matches `commands.ts:164` and `:611`.
     - (h) is consistent with `apps/api/src/channel.ts:105` calling `countCheck`, but the ordering against the "nothing stored" branch is not verified.
     - (i) I found no bound in `channel.ts` at the two enqueue sites (lines 135, 321), but did not read `jobs.ts` in full.

## Findings

| id | Severity | File:line | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | Low | `packages/db/migrations/0025_account_by_application_role.down.sql`; `packages/db/test/channel.test.ts:765-840` | Nothing checks the down migration. The E23 test steps down through 0025 and 0024 without asserting the state at version 24. After coming back up it asserts only that `SELECT *` is refused for the cross-tenant role, though its title says "the way forward takes it away again". | Mutant (e): down emptied to a comment, `channel.test.ts` 33 passed (33). | In the E23 loop, after the first `migrateDown`, assert `has_column_privilege('psa_cross','channel_accounts','tenant_id','INSERT')` is true; after `migrateUp`, assert the cross insert returns 42501. |
| G2 | Low | `packages/db/src/channel.ts:6-8`; `0025_account_by_application_role.up.sql:8-11`; `docs/design/data-model.md:106-108` | The wording reads as if an account can now only be made under the tenant's lock. The database does not enforce that: `psa_app` holds INSERT and inserts without the lock. No test or lint holds "only `storeCredentials` inserts" in product code. | `bareAccount` (`harness.ts:175`, "It takes no lock") and `channel.test.ts:310-318` both insert as the application role with no lock and succeed. Product grep shows the single insert at `channel.ts:109`. | Say "by convention: the application role could, and only `storeCredentials` does". Optionally add a test that greps `apps/*/src` and `packages/*/src` for a second `INSERT INTO channel_accounts`. |
| G3 | Low | `packages/db/src/policy-check.ts:139,191` | `db check` would not notice the grant coming back on a deployed database. For `channel_accounts` it mentions the cross-tenant role only to skip its policies; column privileges are compared only for `APP_ROLE`, on special tables. Only the isolation test, on a fresh test database, holds the revoke. | Read lines 120-200; line 294 (a query taking both roles) was not read, so this is partly not verified. | Add to the policy check that `has_any_column_privilege(psa_cross, 'channel_accounts', 'INSERT')` is false, or record that it is out of the check's scope. |
| G4 | Low | `evals/src/run.ts:258`; `ops.test.ts:260`, `turn.test.ts:101`, `worker.test.ts:65`, `sessions.test.ts:66`, `outbound.test.ts:50`, `disclosure.test.ts:136` and others | About fifteen fixtures and the evals runner still make accounts as the server administrator, bypassing both the privilege and row-level security. The title "only the application role makes an account" is not true of them. `STATUS.md` lists the evals runner storing credentials as still to come, so this is known for evals; the test fixtures are not mentioned. | grep output; each reads `administrator.query("INSERT INTO channel_accounts …")`. | None needed for this change; move them to `bareAccount` or `mockCredentials` when the worker requires verified credentials. |

## Mutants

| # | Mutant | Killed? | By |
| --- | --- | --- | --- |
| a | Up migration emptied (comment only; also tried with `SELECT 1;`) | Yes | `isolation.test.ts`, 2 failed of 53: the grants list (6 rows against 5 expected) and "the routing table follows the channel accounts" (23505 where 42501 expected). Without the revoke the probe insert reaches the one-account rule, since tenant b already has an account; it still differs from 42501. |
| b | Up revokes only `(tenant_id)` | Yes | `isolation.test.ts`, 1 failed of 53: the grants list only. The refusal test still passes, since its insert names `tenant_id`. |
| c | `mockCredentials` stores `"another-token-entirely"` instead of `MOCK_CHANNEL_TOKEN` | Yes | `channel.test.ts`, 1 failed of 33 (the helpers test). `channel-notice.test.ts` stayed at 15 passed, as expected: it compares constants only. |
| c2 | The constant `MOCK_CHANNEL_TOKEN` changed by one character | Yes | `channel-notice.test.ts`, 1 failed of 15 ("the token the harness stores for the mock channel is the one that channel accepts"). `channel.test.ts` stayed at 33 passed. |
| d | `bareAccount` inserts via the pool without `withTenant` | Yes, loudly | Row-level security refuses: `new row violates row-level security policy for table "channel_accounts"`. `seedTenant` fails in setup: `channel.test.ts` 33 skipped, `isolation.test.ts` 53 skipped, both with that error. |
| e | Down migration emptied (comment only) | **No** | `channel.test.ts` 33 passed (33). See G1. Not run against `migrate.test.ts`. |

## What I did not check

- Type-checking, the whole suite, `make check`, `tools/e2e.test.ts`, and the evals: none run.
- `packages/db/test/inbound.test.ts` and `apps/api/src/app.test.ts`: the two moved inserts were read by grep only; neither file was run.
- Mutant (a) against `channel.test.ts`; mutants (a), (b) and (e) against `migrate.test.ts` or any other file.
- `policy-check.ts` beyond lines 120-200, and whether `db check` passes on a version-25 database.
- The note's section 5 was compared with the probe; case E20's other clauses (application role cannot change `channel`, `id`, `tenant_id`; table constraints) were not re-verified.
- `docs/decisions-needed.md` row 74 points (h) and (i) beyond the greps stated above; the sixth-slice `STATUS.md` entry beyond two statements.
- Behaviour on a database upgraded from version 24 with existing rows, as opposed to a fresh migrate.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: `channel.test.ts` has 35 tests (33
before); with the down migration emptied the new test fails.

| # | Answer |
| --- | --- |
| G1 | Fixed: a test of migration 0025 on a scratch database: the cross-tenant role's insert is refused; one step back and it holds the right by column again; forward and it is gone and the insert refused. |
| G2 | Fixed in words and held by a test: the comment of `channel.ts`, the migration and the data model say the lock is the code's rule and the application role could insert outside it; a test reads the product's source and finds one statement that inserts an account, in the store. |
| G3 | Recorded in the data model as outside `db check`: it compares column rights for the application role only. Not added to the check. |
| G4 | Said in `docs/STATUS.md`: the older fixtures and the evals' runner still insert as the administrator, and move when the worker needs verified credentials. |
