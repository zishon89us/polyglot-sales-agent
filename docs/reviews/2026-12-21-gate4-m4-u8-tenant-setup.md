# Gate 4 review: M4 unit U8, the tenant's setup at the API

The report of an independent reviewer (a subagent that did not write the
code, working in a copy with no network), saved as it was handed back.
The author's response follows it.

---

- **Date:** 2026-12-21
- **Commit reviewed:** `d16a852c24ba3553efe69131af0a2467f78c2307` (HEAD of `/tmp/review-u8`), against `HEAD~1`.
- **Result:** no High finding by the rubric as I read it. Three Medium, nine Low, eight Notes. One Medium (G1) would be High on a strict reading of "a test the documents rest on that cannot fail"; the reasoning is in G1.

## What I ran, and the counts I saw

| Command | Result |
| --- | --- |
| `pg_isready -h 127.0.0.1` | accepting connections |
| `pnpm -s run typecheck` | exit 0, no output |
| `vitest run packages/core/src/settings.test.ts packages/core/src/profile.test.ts` | 2 files, 91 tests passed |
| `vitest run packages/db/test/settings.test.ts` | 1 file, 13 passed |
| `vitest run apps/api/src/tenant.test.ts apps/api/src/inventory.test.ts` | 2 files, 38 passed |
| `vitest run apps/ops/src/ops.test.ts` | 1 file, 97 passed |
| `vitest run packages/db/test/isolation.test.ts packages/db/test/profile.test.ts packages/db/test/migrate.test.ts` | 3 files, 109 passed |
| 35 source mutants, one vitest process at a time, each file restored with `git checkout --` | 30 killed, 5 survived (table below) |
| Scratch script (node `--experimental-strip-types`, deleted): 46 hostile bodies against `readSettingsChange`, 24 zone names against `canonicalTimeZone` | no throw, no pollution, nothing sent repeated |
| Throwaway vitest file in `apps/api/src` (deleted): 20 hostile requests over HTTP, a lock probe, 20 rounds of a save against a profile load | results in the findings |
| Throwaway vitest file in `packages/db/test` (deleted): the runtime's zone names against `pg_timezone_names` | 421 canonical names, all known to this PostgreSQL |

`git status --short` is empty at the end. No vitest process is left running. Nothing was committed, installed or fetched. PostgreSQL was not started or stopped.

## What I did NOT check

- `make check`, `make build`, the full suite, lint, the e2e test, the dashboard and the evals.
- The migration against a database with production-sized data, or while other sessions hold locks on `tenants`.
- Whether STATUS's "started on the maintainer's word of 2026-12-21" is true.
- Whether T66's reference to "T21 to T23" names the right rows.
- The guard's own correctness (unit U5); I read it and relied on it.
- Whether Fastify's own logger prints anything of a request (not this unit's code).
- `ops tenant list` with the application role unreachable: reasoned, not run.
- Any Node or ICU version other than Node 22.23.5 here.
- The OpenAPI file was read, not validated with a tool.

## Findings

### G1 (Medium): no test can fail if the row lock of S10 is removed; A11 is cited for it

- **Evidence:** mutant M04 (`lock ? " FOR UPDATE OF t" : ""` replaced by `""` in `packages/db/src/settings.ts:54`) passed all 142 tests of the core, db-settings and API files.
- A11 (`apps/api/src/tenant.test.ts:370-381`) asserts two 200s, a currency that is one of two values, `name = "Second"` and two audit rows. All four hold without the lock, because the `UPDATE` itself serialises the two writers.
- The note's rule S10 and its case "two saves at once" rest on A11. A11 can fail for other reasons (M02 fails it), so it is not literally a test that cannot fail; it cannot fail for the property it is named for. That is why I rate it Medium; the caller's rubric, read strictly, would make it High.
- What the lock actually protects is S11 and S12 under concurrency: without it a second save judges "changed" against a stale read and its audit row can name a setting it did not change.
- **Fix:** assert what only the lock gives. Either hold the tenant's row in a test transaction, start a save, see it wait, release and see it land; or in A11 assert the two audit rows' `details`: with the lock exactly one of them names the four shared settings.

### G2 (Medium): the save locks the tenant's row with `FOR UPDATE`, which blocks every insert that references the tenant

- **Evidence, run:** with `SELECT … FROM tenants t … FOR UPDATE OF t` held in one transaction, an `INSERT INTO audit_log` for the same tenant from another was cancelled with `55P03` (lock timeout). With `FOR NO KEY UPDATE OF t` the same insert went through.
- **Reasoning:** every tenant-owned table has a foreign key to `tenants (id)`, and an insert takes `FOR KEY SHARE` on that row. So while a save is open, inbound messages, audit entries and new sessions of that tenant wait. In the other direction the save waits behind any open transaction that has inserted such a row, and answers 503 `busy` after 3 seconds (`packages/db/src/connect.ts:43`).
- `replaceProfile` (`packages/db/src/profile.ts:117`) locks by `UPDATE` of non-key columns, which is `FOR NO KEY UPDATE` and does not block those inserts. The note says the two lock alike; they do not.
- The project already has this rule for users: `docs/design/notes/m4-u4-signing-in.md:206` (P7), "always `FOR NO KEY UPDATE`, never `FOR UPDATE`".
- I found no deadlock in today's code: the save's first statement is the lock and it later needs only a key share of the user's row, which P7 keeps free. 20 rounds of a save against a load gave only 200 and success.
- **Fix:** `FOR NO KEY UPDATE OF t` at `packages/db/src/settings.ts:54`; say so in S10.

### G3 (Medium): nothing tests that `ops tenant create` gives a new tenant its template languages (S5, second half)

- **Evidence:** mutant M30 (`templateLanguagesFor(tenant.defaultLanguage)` replaced by `["en"]` in `packages/db/src/operator.ts`) passed `ops.test.ts` and `packages/db/test/settings.test.ts` (110 tests).
- `ops.test.ts` creates "Noor Dental" with `ar` and never reads its `template_languages`. Only the pure function is tested (C9) and the migration's backfill (D6).
- **Fix:** one assertion in the `tenant create` test that an `ar` tenant has `{ar}` and an `en-GB` one `{en}`.

### G4 (Low): `ops tenant list` fails whole when one tenant's state cannot be read, and its need of the application role is untested

- **Evidence:** `apps/ops/src/commands.ts:405-413` runs one `readTenantSetup` per tenant inside the action; any throw fails the command after the record's first row is written.
- **Reasoning, not run:** with the application role unreachable or its password wrong, the operator sees `ops: the command failed (code)` and no tenant. `tenant list` is how an operator finds the identifier that `channel connect`, `owner invite` and `tools/dev-setup.sh:27` need.
- Mutant M34 (the `true` that declares the need removed) passed all 97 ops tests: no test runs `tenant list` without `PSA_DB_APP_URL`.
- A tenant made between the list and the reads is simply absent. No code deletes a tenant, so "no such tenant" is not reachable today.
- The output is safe to print: `missing` is fixed words, and the name still goes through `shown()`.
- **Fix:** print `state-unknown` for a tenant whose read fails, or at least list identifiers before failing; add the test without the address.

### G5 (Low): three comments or documents are false after this commit

- `docs/design/api.md:299`: "No route for an owner alone exists yet; … nothing checks it against the file." `PATCH /tenant/settings` is one, and I8 now checks it.
- `apps/api/src/inventory.test.ts:327`: "Of the seven routes under /api/v1, six change something and three need a session; none is an owner's yet", above `expect(called).toBe(13)`.
- `.env.example:42-45`: gives `tenant list` as the example of a command that reads `PSA_DB_CROSS_URL` alone, and says only the two `profile` commands need `PSA_DB_APP_URL`.
- ADR 0011's table ("Lists tenants with their state", line 53) is now true. Its "As built" text (around line 245) still names only the profile commands as needing the application role's address.
- **Fix:** correct the four places.

### G6 (Low): T66's row has its last two columns swapped

- **Evidence:** the table's header at `docs/design/threat-model.md:179` is `ID | Cat. | Threat | Mitigation | Link | Residual`. T66 puts the residual ("A changed time zone … cannot be undone from it") under Link and the note's path under Residual.
- **Fix:** swap them.

### G7 (Low): the glossary's rule for "Default language" was changed by the agent, not proposed

- The old rule ("a supported language that is also an enabled template language") and US-D6 criterion 7 did contradict each other, and row 73 (a) says the glossary was changed.
- My view: the glossary is a requirements document, and which of two contradicting requirements stands is the maintainer's to say. The code following the story is defensible; editing the requirement to match before the answer is not the same thing.
- The same edit also changes the default of "Enabled template languages" and adds a "Name" row, which row 73 does not mention.
- A consequence nobody states: Urdu, Hindi, Bengali and Tagalog can never be template languages, so every tenant with one of them as default carries the warning for ever (A8 shows it for `ur`).
- **Fix:** have the maintainer confirm row 73 (a) explicitly, list the two other glossary edits in it, and say the permanent warning in the note's limits.

### G8 (Low): the traceability row claims criterion 2, which this unit does not touch

- **Evidence:** `docs/requirements/traceability.md`, US-D6 row: "criteria 1, 2, 4, 5 and 7". Criterion 2 is "when it is created, it uses exactly one pack". This unit reads the pack in `GET /tenant` and re-asserts that the application role cannot change it (D2, which `profile.test.ts` already held). It creates nothing.
- Criterion 5 is fairly claimed "as far as the settings": the state is read each time, so a save needs no event. Criterion 4 is claimed while `answering` can be true with no verified credentials; the row and the note say that.
- **Fix:** drop criterion 2 from the row, or say "2: read only".

### G9 (Low): `opening_hours` in the OpenAPI file still has the old time pattern

- **Evidence:** `docs/design/openapi.yaml:2760, 2763, 2791, 2794` still read `^[0-2][0-9]:[0-5][0-9]$`, which takes `29:59`. The plan's "### U8" asks for "the shape of a time of day (#231, S44)", and `readHours` is "the one rule for business hours and for opening hours".
- The `business_hours` patterns were fixed and match the code (`CLOCK` at `packages/core/src/profile.ts:172`, `24:00` only as a close).
- **Fix:** the same two patterns there, or say in the note that those schemas wait for their unit.

### G10 (Low): the stored time zone is whatever this Node's ICU calls canonical, and it can differ from what was sent

- **Evidence, run on Node 22.23.5:** `Asia/Kolkata` is stored and answered as `Asia/Calcutta`; `Europe/Kyiv` as `Europe/Kiev`; `EST` as `America/Panama`; `CET` as `Europe/Brussels`; `GMT` as `UTC`. `Etc/GMT-5` is taken; `Etc/GMT+5` is refused.
- Consequences, by reasoning:
  - A page (U18) that offers a list of zones may not find the stored value in its list.
  - After a runtime upgrade that renames a canonical zone, sending the same zone again is a "change" with an audit row (S11).
  - `packages/db/src/outbound.ts:124` gives the stored name to PostgreSQL's `AT TIME ZONE`. Every canonical name this Node produces is known to this PostgreSQL (421 of 421, run), but nothing checks that at save, and an owner can now set what only an operator could before.
- This is the operator's old rule, unchanged; the unit widens who can reach it.
- **Fix:** say it in the note's limits for U18; consider checking the name against `pg_timezone_names` in the save.

### G11 (Low): A10 shows "the same rows" only for one plain input

- **Evidence:** `apps/api/src/tenant.test.ts:346-368` gives `replaceProfile` a ready `ProfileFile` and the API the same four values, then compares four columns of two tenants.
- It would not notice the two paths normalising differently (periods out of order, spaces), because the profile side never passes through `readProfileFile`. S9's real guarantee is the shared functions, which C-cases and the profile tests cover separately.
- **Fix:** feed both paths the same raw JSON with unordered periods, through `readProfileFile` on one side.

### G12 (Low): A12 accepts either 400 or 413

- **Evidence:** `apps/api/src/tenant.test.ts:386`. The guard's error handler turns every Fastify 4xx into 400 `malformed` (`apps/api/src/guard.ts:250-260`), so 413 cannot be answered, and the OpenAPI file lists no 413.
- **Fix:** assert 400 and the code `malformed`.

### G13 (Note): tenancy of the write rests on row-level security alone, and that is sound

- Mutant M35 (the `UPDATE`'s `WHERE id = $1` made always true) passed all 142 tests: the policy confines the statement to the scope's tenant. The `WHERE` is defence in depth and has no test of its own. Not a hole.

### G14 (Note): the new column privileges are the role's, not the owner's

- **Evidence:** `0023_tenant_setup.up.sql:26` grants `psa_app` `UPDATE (name, time_zone, default_language, template_languages)`. This matches S13 exactly, and the isolation test holds the list (M14 and M23 killed).
- **Reasoning:** everything that runs as `psa_app` in a tenant's scope (the worker, a pack's tool SQL) can now change those four of its own tenant. The only other writer of `tenants` as that role today is `replaceProfile`, which names its six columns. T66 could say that the owner check is the API's alone.
- `psa_cross` also gets `INSERT (template_languages)`. The migration's comment says so; S13 does not.

### G15 (Note): the API takes invisible characters in a name

- **Evidence, run:** `"\u200B\u200BClinic\u2060"` is saved and answered as given; it looks identical to "Clinic". The note's limits say the API's rule is looser than the operator's ("no format character at all"). Control characters, lone surrogates and direction overrides are refused. `ops tenant list` prints through `shown()`, so the terminal is safe.

### G16 (Note): a body with several unknown keys answers the same problem once per key

- `readSettingsChange` pushes one identical `settings` problem per unknown key (`packages/core/src/settings.ts:118-128`). Nothing is repeated, but the count of unknown keys is, and a page will show duplicates.

### G17 (Note): mutant M08 ("accept 24:00 as an open") is equivalent

- With `24:00` taken as an open, a close would have to be later than 24:00, which nothing is: the period is still refused, with another message. No test pins the message for an open of `24:00`; a case for it would pin the rule's wording.

### G18 (Note): the OpenAPI wording and answers differ slightly from what is built

- The `PATCH` description says "a default language whose templates are not approved"; what is built warns when the default language is not in the enabled list (the note says so).
- `getTenant` lists 400 and 403, which that route cannot answer by my reading of the guard (no body, no parameter, no forgery check on a GET). I take it the inventory's rule wants the common set.
- That four of `Settings`' twelve properties are refused by name with 422 is stated in the schema's description.

### G19 (Note): migration 0023 fails, cleanly, on a tenant whose name is longer than 100 characters

- The new check validates existing rows. `ops tenant create` has capped names at 100 code points since it was built, so only a hand-made row could trip it. The migration then rolls back whole and the deploy stops.

### G20 (Note): `evals/src/run.ts:246` makes a tenant without the list

- It is the only non-test code besides `createTenant` that inserts a tenant; it takes the column's default `{en}`, whatever the fixture's default language. Harmless today, since nothing reads template languages before M5.

## The rules S1 to S13

| Rule | Held by code | Test | Could the test fail? |
| --- | --- | --- | --- |
| S1 | Yes: one `SELECT` (`packages/db/src/settings.ts:50-56`); nulls left out (`apps/api/src/tenant.ts:31`) | A1, A2 | Yes: M15, M18, M11, M33 killed |
| S2 | Yes | A6, A7, C3, C4, C6 | Yes: M06, M07, M32 killed. Nothing sent was repeated in 46 + 20 hostile bodies |
| S3 | Yes; canonical name is the runtime's (G10) | C6, C7, zone test | Yes: M16, M26 killed |
| S4 | Yes, by the profile's functions | C6 | Yes: M25 killed |
| S5 | Yes | C9, D1, D6; **not** for `ops tenant create` | M12, M13, M20, M24, M27 killed; **M30 survived (G3)** |
| S6 | Yes; the OpenAPI patterns for `business_hours` match the code | C6, C8, profile tests | Yes; M08 is equivalent (G17) |
| S7 | Yes | C4, C5, A7 | Yes: M07, M09 killed |
| S8 | Yes: after the `UPDATE` the second read is in the same transaction and sees its own write; with no change the locked first read is answered | A3, A8, D4 | Yes: M10, M17, M31 killed |
| S9 | Yes, by shared functions | A10 | Weakly (G11) |
| S10 | Yes, but the lock is stronger than it should be (G2) | A11 | **Not for the lock: M04 survived (G1)** |
| S11 | Yes: `null` to `[]` is a change; languages are compared in one order; hours with keys in one order | A5, D4 | Yes: M05, M29 killed |
| S12 | Yes: same transaction, names only | A4, A5, D5 | Yes: M02, M03, M22 killed |
| S13 | Yes: grants as stated (G14) | D2, isolation test, `profile.test.ts` | Yes: M14, M23 killed |

## Mutants

| # | Mutant | Result | Killed by, or what would catch it |
| --- | --- | --- | --- |
| M01 | `PATCH` role `agent` | Killed | A9, I1 to I7, I8 |
| M02 | Audit insert dropped | Killed | A4, A5, A11, D5 |
| M03 | Values put in the audit details | Killed | A4, A5 |
| M04 | `FOR UPDATE` removed | **Survived** | G1 |
| M05 | Unchanged filter skipped | Killed | A5, D4 |
| M06 | Saved despite problems | Killed | A6, A7, C4 to C6 (47 tests) |
| M07 | `settings`-key check dropped | Killed | A7, C4, C6 |
| M08 | `24:00` accepted as an open | **Survived** | Equivalent (G17) |
| M09 | Later-settings refusal dropped | Killed | A7, C5 |
| M10 | Warnings from the change, not the stored settings | Killed | A8 |
| M11 | `missing` without `channel` | Killed | A2, ops `tenant list` |
| M12 | `templateLanguagesFor` always `["en"]` | Killed | C9 only |
| M13 | Backfill `UPDATE` skipped | Killed | D6 |
| M14 | `UPDATE (pack)` granted too | Killed | D2, isolation, `profile.test.ts` |
| M15 | `settingsBody` keeps nulls | Killed | A1, A3 |
| M16 | `canonicalTimeZone` returns the input | Killed | C7, ops `tenant list` |
| M17 | Save answers the row as it was before | Killed | A2, A3, A8, D4 |
| M18 | `GET` role `owner` | Killed | A1, I1 to I7, I8 |
| M19 | Migration leaves row-level security unforced | Killed | D6, isolation |
| M20 | Template languages stored in the given order | Killed | C7 |
| M21 | ops list: `missing` always empty | Killed | ops `tenant list` |
| M22 | Audit actor null | Killed | A4, D5 |
| M23 | Cross-tenant role may update `template_languages` | Killed | D2, isolation |
| M24 | Empty template list accepted | Killed | C6 |
| M25 | Any string as default language | Killed | C6 |
| M26 | Name up to 200 in the API | Killed | C6 only |
| M27 | Duplicate template languages accepted | Killed | C6 |
| M28 | Migration without the name-length check | Killed | D1, D6, `profile.test.ts` |
| M29 | Hours saved without the one key order | Killed | D4 |
| M30 | `createTenant` always gives `["en"]` | **Survived** | G3 |
| M31 | Warning never given | Killed | A8, C9 |
| M32 | Unknown key repeated in the answer | Killed | C4 |
| M33 | `missing` ignores the settings | Killed | A1 to A3, D4, ops |
| M34 | `tenant list` not declared as needing the application role | **Survived** | G4 |
| M35 | The save's `UPDATE` without `WHERE id` | **Survived** | Equivalent under row-level security (G13) |

## What holds, with the evidence

- **No request reaches another tenant's row.** The tenant comes only from the session (`apps/api/src/tenant.ts:55, 65`); the write runs in `withTenant` under the policy. D2 shows an update of another tenant's row touches 0 rows; A2 and A4 show the other tenants unchanged; M35 shows the policy alone is enough.
- **No request controls SQL.** The interpolated column names are `SETUP_SETTINGS` filtered by membership, the casts are the constant `COLUMNS`, and every value is a parameter (`packages/db/src/settings.ts:129-145`). A key that is not one of the eight never reaches the change, and `saveSettings` iterates the constant list, not the change's keys.
- **No column but the eight can be written.** The grants are the six of 0007 plus four here; `pack`, `id` and `created_at` are refused with 42501 (D2, the isolation test).
- **An agent cannot reach `PATCH`.** The guard compares the role read at this request before the body is read (`apps/api/src/guard.ts:355-358`); A9 and I8 hold it; M01 killed.
- **`FOR UPDATE OF t` works as `psa_app` under forced row-level security.** The role holds column `UPDATE` and the `FOR ALL` policy admits its own row; the tests read one row and the lock probe showed the lock is really held (G2).
- **Prototype keys do nothing.** `__proto__`, `constructor`, `toString` and `hasOwnProperty` as own keys answer 422 with field `settings`; `Object.prototype` was unchanged after the runs; a currency of `toString` or `__proto__` is refused because `currencyDecimals` uses `Object.hasOwn`.
- **Odd values are refused without a 500.** Nested arrays, an object with a `length`, `1e308`, `1e999`, a lone surrogate, a 16 KB name, 2,000 periods and 5,000 nested brackets all gave 400 or 422.
- **Nothing sent is repeated; the audit row holds no value.** Answers carry fixed words; the route writes no log line; the error handler logs a code only (`guard.ts:262`). The audit `details` is `{settings: [names]}` (A4; M03 killed).
- **`Cache-Control: no-store`** was on every answer of both routes, 200, 400 and 422 alike (run).
- **Un-forcing row-level security in the migration is safe.** The runner applies each migration in one transaction (`packages/db/src/migrate.ts:176-200, 213`); the `ALTER TABLE` holds an exclusive lock until commit, so no other session sees the table unforced, and a failure midway rolls everything back. D6 and the isolation test show it forced afterwards (M19 killed).
- **The backfill agrees with `templateLanguagesFor`** for `ar`, `en`, `ur`, `en-GB` (D6) and, run by hand, `ar-SA` gives `["en"]` on both sides.
- **The profile-loader refactor changed no behaviour.** By reading the diff: the same messages, the same order (the hours' problems are appended at the same point they were pushed before), the same returned text (`""` for a value that is not text or is refused, the normalised text otherwise), and the same two conditions for the support contact and the email. `profile.test.ts` in core and in db pass unchanged apart from the privilege case.
- **Test data:** emails are at `example.com`; `+15550123`, `+15550100`, `+15550101` are inside `+15550100` to `+15550199`. No lint suppression, `@ts-ignore` or `as any` in the new files.
- **The plan's "### U8" list:** the name as a setting and settings in the audit log (#115), one name and unit for the escalation time (#204, documents only, since the column is not built), business hours with no period (#81), and `tenant list` showing the state (#293) are done or said. The shape of a time of day (#231, S44) is done for `business_hours` and not for `opening_hours` in the OpenAPI file (G9).

---

## Author's response

The reviewer rated no finding High. G1 would be High on a strict
reading, so it is answered as one would be: the test now fails without
the lock, **and the author ran that mutant** (lock removed: D4 failed;
restored: passed). No narrow review by a second reviewer was run on
these fixes: **every fix below was checked by the author only**, with
the tests of the files touched and then `make check`.

| # | Answer |
| --- | --- |
| G1 | Fixed. A new case (D4, second) holds the tenant's row in another transaction, starts a save that changes nothing, sees it wait and then land. Without the lock it does not wait: the author removed the lock and the case failed. A11 stays as it was and is no longer what S10 rests on. |
| G2 | Fixed. The lock is `FOR NO KEY UPDATE OF t`; S10 says so; the same new case inserts an audit entry for the tenant while such a lock is held. |
| G3 | Fixed. The `tenant create` test reads `{ar}` for an Arabic tenant, and the list test `{en}` for one made with `en-GB`. |
| G4 | Fixed. A tenant whose state cannot be read is printed as `state-unknown` and the others are listed; a test runs `tenant list` without the application role's address (exit 1, the reason said). `state-unknown` itself has no test: nothing in a test can make one tenant's read fail. |
| G5 | Fixed, the four places. |
| G6 | Fixed. |
| G7 | Row 73 (a) now lists the three glossary edits, says they need the maintainer's word and not only silence, and states the permanent warning; the note states it too. The glossary edit itself stands in this pull request so that the documents agree with the code; the maintainer may say otherwise. |
| G8 | Fixed: criterion 2 is "only read". |
| G9 | Fixed: the two `opening_hours` schemas have the same patterns. |
| G10 | Said in the note's limits. Not checked against the database's list at a save. |
| G11 | Not fixed. S9 rests on the shared functions (C-cases and the profile tests); A10 is one plain example. |
| G12 | Fixed: 400 `malformed`. |
| G14, G15 | Said: T66 and the note's limits. |
| G16 | Fixed: the problem is said once however many unknown keys there are. |
| G13, G17 to G20 | Read. Nothing changed. |
