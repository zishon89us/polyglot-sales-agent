# Gate 4 review: the users' tables (M4 unit U2, migration 0021)

Date: 2026-12-09. Reviewed: the unit's first commit (`cecf3d3`), then,
narrowly, the fix of its two High findings (`889249e`). Each reviewer
was an independent agent that did not write the code, working in a copy
of the repository against a running database. Both reports are below as
they were returned, unedited. The author's response follows each.

## The first report

Gate 4 review of HEAD cecf3d3 (migration 0021), in /tmp/review-u2. PostgreSQL was up; the four test files pass (152 tests). Working tree is clean again (probe file removed, every mutant restored).

## Findings

**R1 — High — `0021_users.up.sql:50-53`. "A tenant keeps an owner" breaks under REPEATABLE READ.** The count after the advisory lock uses the transaction's snapshot. Ran it: two owners, both transactions `BEGIN ISOLATION LEVEL REPEATABLE READ`, each demotes the other; second waits on the lock, then succeeds and commits: 0 owners left. (SERIALIZABLE gives 40001, safe.) `withTenant` uses a plain `BEGIN`, so today this needs `default_transaction_isolation` set or a later caller; nothing refuses or documents it. Change: raise in the trigger unless `current_setting('transaction_isolation') = 'read committed'`, or lock the tenant's owner rows `FOR UPDATE` and count those; add the test.

**R2 — High — `:121-122`. Same cause for "removal ends sessions".** Ran it: session INSERT open (READ COMMITTED), removal in REPEATABLE READ waits on FOR SHARE, then commits: user removed, 1 session left. Same fix.

**R3 — Medium — `:114` comment says removal "ends their sessions and their links"; it ends sessions only.** After removal an unused reset row stays (`used_at` NULL, unexpired), and a new `auth_tokens` row can be inserted for the removed user (ran both). psa_app has no DELETE on `auth_tokens`, so the trigger could not do it as written. Fix the comment, or expire the rows in the trigger and refuse tokens for a removed user; say in data-model.md which unit owns it.

**R4 — Medium — `:37`, `:103`. Un-removal and a later NULL password leave rule 2 weaker than the docs' wording.** `UPDATE users SET removed_at = NULL, password_hash = '$scrypt$…'` succeeds as psa_app, and a session can then be made. `UPDATE users SET password_hash = NULL` on a present user leaves their sessions. Change: refuse `removed_at` going non-NULL to NULL; delete sessions when the password becomes NULL, or state the rule as insert-time only.

**R5 — Medium — `:155`. Single use is not held.** psa_app can run `UPDATE auth_tokens SET used_at = NULL`, and can replace hash and expiry on a used row (ran both). ADR 0015: "a job that finds its row used … does nothing". Add a trigger or check: `used_at` never back to NULL, no hash change once used.

**R6 — Medium — `:30`; `data-model.md:103`. Existence leak not admitted.** Tenant A gets 23505 on `users_one_address` for an address of tenant B, by INSERT or UPDATE of email; users.test.ts:120 asserts it. The data model does not say the application must turn this into the uniform answer (ADR 0008 amendment; Gate 2 A39/S28). The `session_id_hash` and `token_hash` leaks need the secret itself: negligible.

**R7 — Medium — docs.** `traceability.md` has no row for U2 (Gate 4's last item; earlier units added one). The plan's U2 scope names "what is kept of an invitation never accepted" (#193) and the ADR 0003 correction (#191); neither is in this commit, yet the plan says "As planned".

**R8 — Low — `:16`. Email check.** The database is `C` ctype: `lower('É@X.com')` returns `É@x.com`, so non-ASCII capitals pass as lower case. NFC and NFD forms of `é@example.com` both insert as two users. Control characters, `<`, `,` are accepted.

**R9 — Low — `:20`.** `'$x$'` passes as a password hash (no body required).

**R10 — Low — `:78`, `:86`.** psa_app can INSERT a session with `created_at` ten years ahead (total lifetime is the application's to trust). `last_used_at >= created_at` fails with 23514 if the application supplies a clock 1 ms behind the database; say "database `now()` only".

**R11 — Low — `:62`.** Trigger is `OF role, removed_at`: a superuser's `UPDATE users SET tenant_id` moved a tenant's owner away unchecked (ran). Also no check `expires_at > created_at` or `used_at >= created_at` on `auth_tokens`.

## Mutants (20)
Killed (11): OF role only; no advisory lock; no FOR SHARE; FOR KEY SHARE; no DELETE grant on sessions; `created_at` added to the users grant; hash/expiry pair check; no FORCE RLS; single-column audit FK; password length; removed-has-no-password.

Survived, real gaps (3): `user_sessions_used_after_made` dropped; `csrf_token` length check dropped; email `octet_length <= 254` dropped.

Survived, equivalent (6): `id <> OLD.id` (AFTER trigger, the row is already demoted); `tenant_id` filter in the owner count and in the removal's DELETE (RLS does it for psa_app); `OLD.removed_at IS NULL` in both triggers; one `REVOKE … FROM PUBLIC` (ACL is already owner-only).

## Could not fault
- Multi-row demote or removal of all owners in one statement: refused. Role and removed_at together: refused.
- Insert into B's tenant: 42501. Cross role: no access to the tables or functions. Migration role: sees 0 rows.
- Functions: owner psa_migrate, invoker, search_path pinned; triggers run for psa_app.
- Down migration: order and completeness; migrate.test's per-migration way back passes (NFR-O4).
- The 150 ms tests: never flaky-failing; under a stall longer than 150 ms the two-owners test passes vacuously. Both no-lock mutants were killed.
- `beforeEach` hides nothing I could find.

## Not checked
Deadlock between a request that updates `last_used_at` then the user, and a removal (plausible, opposite lock order; depends on U4). Production database locale. ADR 0003's #191 text. STATUS.md beyond the added paragraph.

## Author's response to the first report

Two High findings, both reproduced by the reviewer and both fixed; the
fix was then checked by the second reviewer. **The other fixes were
checked by the author only,** by tests and by nine mutants, each caught.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | High | **Fixed.** The rule refuses to decide at any level but READ COMMITTED (`users_rules_need_read_committed`), with a test at REPEATABLE READ and SERIALIZABLE |
| R2 | High | **Fixed,** the same way, in the removal's trigger |
| R3 | Medium | Fixed: a removal deletes the user's unused invitations and resets, and none is written for a removed user |
| R4 | Medium | Fixed: a removed user stays removed; a password taken away ends the sessions |
| R5 | Medium | Fixed: a used row is never changed |
| R6 | Medium | Fixed in the data model: the unique address tells one tenant of another's, and the inviting code must answer alike (U10) |
| R7 | Medium | Fixed: traceability rows for US-D7 and US-D10; the plan says what of #191 and #193 was and was not done |
| R8 | Low | Fixed otherwise: addresses are printable ASCII only in this version, a stated limit |
| R9 | Low | Fixed: a hash needs a body of twenty characters |
| R10 | Low | Fixed: the application gives no row its identifier or its times |
| R11 | Low | The two checks on a link's times were added. A superuser moving a user between tenants is not guarded: a superuser can drop the trigger too |
| Three mutants that survived | — | Each now has a test: the forgery token's length, the address's length, a session used before it was made |

## The narrow report, on the fixes of R1 and R2

## Verification of the 0021 fix (HEAD 889249e), run in /tmp/review-u2b

Method: a temporary vitest file built scratch databases through `harness.ts` and ran each race on separate `psa_app` connections. It is deleted, `git status` is clean, and the scratch databases were dropped by the harness.

### R1: fixed
- **READ COMMITTED:** the second demotion waited on the advisory lock, then got 23514; one owner left.
- **REPEATABLE READ and SERIALIZABLE:** both demotions got 0A000 at once; two owners left.
- **Both owners in one statement:** 23514.

### R2: fixed
- **READ COMMITTED:** the removal waited for the uncommitted session insert, then succeeded; zero sessions left.
- **REPEATABLE READ and SERIALIZABLE:** the removal waited, then got 0A000; the user was not removed and the session stays.

### Unguarded paths (item 2): no hole found
- **Stale-snapshot insert:** at both levels, a session or token insert after a committed removal gets 40001 from FOR SHARE, as does one that waited on an in-flight removal. Nothing is inserted.
- **User newer than the snapshot** (trigger finds no row): 23503 from the foreign key, for a removed user and for one with no password.
- **Token DELETE in the removal:** only reachable after the guard. At READ COMMITTED, a token insert that came first was deleted by the waiting removal; one that came second got 23514.
- **Changing level:** every attempt after the first query gets 25001 (`SET TRANSACTION`, `SET LOCAL`, `set_config`, inside a savepoint).
- **`default_transaction_isolation = 'repeatable read'`:** the transaction reports `repeatable read` and is refused with 0A000; changing the default mid-transaction changes nothing.

### Breakage (item 3): none
- **Guard scope:** at both levels these all pass: email change, password change, owner to owner, agent to owner, user insert, session insert/touch/delete, token insert. Filling a token at these levels was not exercised (my statement had a typo). Demoting an owner and removing an agent get 0A000, as intended.
- **EXECUTE:** `psa_app`, `psa_cross` and `psa_migrate` have it; PUBLIC does not.
- **Down migration:** drops the guard function last; the fingerprint round trip in `migrate.test.ts` passes.
- **Tests:** `users`, `isolation`, `migrate` and `policy-check` pass (159 tests including my scratch test).

### Medium fixes (item 4)
- **Un-remove:** holds; 23514 with or without a password.
- **Used token unchanged:** holds for UPDATE (23514 for un-use, new hash, new expiry, same values), but not for DELETE (N1).
- **Insert privileges:** hold; 42501 for a token with `token_hash`, `expires_at`, `used_at` or `created_at`, a session with `created_at`, `last_used_at` or `id`, and a user with `created_at`, `id` or `removed_at`.

### New findings
- **N1 (Medium), `0021_users.up.sql:174`:** `psa_app` can delete a used token directly (`DELETE FROM auth_tokens WHERE used_at IS NOT NULL` removed the row). This contradicts "a used one is never changed" and the comment "deletes a row only through a removal". Suggested change: a BEFORE DELETE trigger refusing rows with `used_at IS NOT NULL`, or drop the DELETE grant and make the removal function SECURITY DEFINER.
- **N2 (Low), `:231`:** the new token DELETE can deadlock with a token being used. One transaction marks the token used and then sets the user's password; a concurrent removal holds the user row and waits on the token row. The removal got 40P01 and the user stayed present; no rule was broken. Suggested change: have the accept/reset flow lock the user row first, or retry on 40P01.
- **N3 (Low), `:55`:** READ UNCOMMITTED reports `read uncommitted` and is refused with 0A000, although PostgreSQL runs it as read committed. Safe; accept both values or document it.
- **N4 (Low), `:66-92`:** a removed user's `role`, `email` and `removed_at` can still be updated (all succeeded); only the password and un-removal are refused.

### Not checked
- Roles other than `psa_app` writing these tables.
- Prepared (two-phase) transactions.
- The docs changed in the commit.
- Test files other than the four named.

## Author's response to the narrow report

R1 and R2: fixed. No High finding. **These last fixes were checked by
the author only.**

| Finding | Severity | Response |
| --- | --- | --- |
| N1 | Medium | Fixed: the trigger also refuses the deletion of a used row; a test tries it |
| N2 | Low | Recorded in the data model for U4, which builds the use of a link: take the user's row first |
| N3 | Low | Fixed: READ UNCOMMITTED is let through, being READ COMMITTED to this database; a test |
| N4 | Low | Left: a removed user's role and address can be changed. Nothing reads them, and the retention rule must empty the address. The data model says so |
| "Filling a token at these levels was not exercised" | — | Still not exercised. No rule decides there |
