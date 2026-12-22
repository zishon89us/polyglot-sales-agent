# Gate 4 review: M4 U9, the channel's routes

Reviewed in `/tmp/review-t` (commit `be5f9c2`). The three routes follow K5, K10, K12, K13 and K14 in every case I ran, and no token or stored form reached an answer, a header or a log line. One High finding: the route inventory no longer sees the routes this change adds. The rest are gaps in tests and documents.

## What I ran

One vitest at a time, each for named files with `timeout 110`. `git status --short` is empty at the end (0 lines); the temporary probe file is deleted.

| Run | Result |
| --- | --- |
| `apps/api/src/channel.test.ts`, as committed | 24 passed (24) |
| `apps/api/src/app.test.ts`, as committed | 58 passed (58) |
| `packages/core/src/log.test.ts`, as committed | 24 passed (24) |
| `apps/api/src/inventory.test.ts`, as committed | 26 passed (26) |
| `inventory.test.ts` with `credentialKeys` given to `buildApi` (temporary, restored) | 2 failed, 24 passed (26) |
| 35 mutants of `channel.ts` and `channel-credentials.ts` against `channel.test.ts` | 33 killed, 2 survived |
| 9 mutants of `config.ts` and `log.ts` against `app.test.ts` and `log.test.ts` | 8 killed, 1 survived |
| A temporary probe test, `apps/api/src/zz-g4-probe.test.ts` (8 tests, deleted afterwards) | 8 passed (8); results below |
| `readConfig` called directly from a script outside the repository, with 23 key lists | results in G7 to G9 and the last list |

What the probe showed, each observed in its output:

- **Bodies that cannot be read.** Unparseable JSON holding a token, a body over 16 KiB, `text/plain`, a form body and an empty body are each 400 `malformed` with the fixed title. None was counted and none reached the channel.
- **Odd JSON.** A `__proto__` key is 422. A number, an array, a boolean or a string ending in a newline as `phone_number_id` is 422, as is a token ending in a newline.
- **A check that throws** an error whose message and `cause` hold the token: 503 `unavailable`, the log line carries `code` only, nothing is stored, and the call stays counted.
- **A store that throws** (a temporary CHECK constraint, so the database's error detail holds the row): 503, the log line is `dashboard-unavailable` with code `23514`, no token or `v1.k1.` in any line or answer, count 1, no account.
- **Forgery checks.** PUT without the forgery token, with a wrong one, without an Origin and with another Origin is 403 each. POST check with another Origin is 403.
- **Other spellings.** A trailing slash, POST/PATCH/DELETE on `/tenant/channel` and GET on `/check` are 404. A `tenant_id` and `access_token` in the query string changed nothing for either tenant.
- **Headers.** The PUT answer carries `cache-control: no-store` and no other header of interest.
- **The limit under load.** Twelve PUTs at once gave ten 409 and two 429, with ten calls to the channel. Two API processes alternating gave ten 409 then two 429, with ten calls.
- **Token lengths.** 4,096 and 40 characters store with the hint; 20 characters stores with no hint.
- **A request aborted mid-check** (real socket destroyed while the check was held): nothing is stored while held; once the check answers `ok` the credentials are stored and verified, with one audit row and count 1.

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High | `apps/api/src/inventory.test.ts:227-241`, `:277-290`, `:327-328` | The inventory (I1 to I8) never sees the three new routes. It builds the API "as `main.ts` builds it" but without `credentialKeys`, so they are not registered; `main.ts:65` always passes the keys. Its fixed lists still say five signed-in routes and one owner's. A claimed check of every served route does not check these. | With the keys given, `routes` holds `GET /api/v1/tenant/channel agent`, `PUT /api/v1/tenant/channel owner`, `POST /api/v1/tenant/channel/check owner`. Only the fixed list (15 against 12) and the count (20 against 13) fail; every per-route assertion passes. So the routes conform today, and nothing would catch a later change to their role or `x-role`. | Give the inventory test a key list; add the three routes to its list, a second and third owner route, and the new count. |
| G2 | Medium | `apps/api/src/channel.test.ts:98-108`, `:212-223` | K14's "no log line" has no test at the routes. The API under test is built without `log`, and `nothingOfAToken` searches answers and headers only. No test covers a check or a store that throws, or a body that fails to parse while holding a token. | Read in the test; the probe (built with a log) found nothing leaked on any of these paths. | Build the test's API with a log that collects lines and search them too; add one case each for a thrown check, a thrown store, unparseable JSON and an oversized body. |
| G3 | Medium | `apps/api/src/channel.test.ts:558-563` | E16's "no forgery token" is tested on POST check only. PUT, the route that takes the token and repoints the number, has no test without the forgery token or with a wrong Origin. G1 means the inventory does not cover it either. | Read; the probe shows PUT is refused with 403 in all four cases, so the code is right. | Add the PUT cases, or fix G1. |
| G4 | Low | `apps/api/src/channel.ts:131-137` | A check with nothing stored, or with an unreadable value, uses up the tenant's hour though no call is made. This is K13's order as written, so it is a consequence to decide on, not a departure. No test pins the order. | Probe: ten POST checks on a tenant with no account are 409 `not-connected`, the eleventh is 429, and entering good credentials is then 429. Mutant M25 (count after `not-connected`) survives. | Either count only when a call will be made and amend K13, or keep it and add the test and a sentence in `api.md`. |
| G5 | Low | `apps/api/src/channel.test.ts:525-548` | E14's "a second API process shares the count" has no test at the API, though `otherApi` exists in the file. | Read; the probe shows the count is shared. | Alternate `api` and `otherApi` in E14. |
| G6 | Low | `apps/api/src/channel.test.ts:395-400`; `packages/core/src/channel-credentials.ts:58-59` | No test sends a `phone_number_id` or `business_account_id` that is not a string. Without the `typeof` check a JSON number would pass the pattern, and a 20-digit one would be rounded to another number. `channel-credentials.ts` has no test file of its own. | Mutant M29 survives; the probe shows the code as written answers 422. | Add table rows: an identifier as a number and as a one-element array. |
| G7 | Low | `packages/core/src/log.ts:83`, `:133-136`; `apps/api/src/main.ts:77` | An id the process accepts can be written `invalid` on the `credential-keys` line. K3's "each says which key ids it holds" then fails for that key. | `PSA_CREDENTIAL_KEYS=15550100:<secret>` starts, with `ids=["15550100"]` and `names=["invalid"]`. | Refuse an id of seven or more digits where the list is read, or say so in `.env.example:41-47`. |
| G8 | Low | `packages/core/src/log.ts:133`; `apps/api/src/main.ts:77` | More than twenty keys are cut to twenty on the line, with nothing saying so. | 22 keys start; the line has 20 names. | Cap the list at 20 where it is read, or log a count. |
| G9 | Low | `packages/core/src/log.ts:83` | The KEY_ID exception lets any 1 to 16 lower-case letters and digits through as a name on this event. A short secret-like string written where an id belongs is logged. No whole secret fits: a secret is at least 32 characters. The pattern also duplicates the one in `packages/db/src/credentials.ts:19`, with nothing holding the two together. | `abcd1234efgh5678:<secret>` starts and the line holds `abcd1234efgh5678`. Mutant C9 (17 characters) survives: the test's only over-long id is 18. | Accept as the cost of naming ids; add the 17-character case; export one pattern. |
| G10 | Low | `apps/api/src/main.ts:77` | No test checks that the `credential-keys` line is written. | Search: the event appears only in `log.ts`, `log.test.ts` and `main.ts`. Not verified by a mutant. | Assert it where a test starts the process, or move the line into `buildApi`'s caller under test. |
| G11 | Low | `docs/design/api.md:100-101`, `:379-393`, section 7 (`:414-430`) | The error table lacks `number-held` and `not-connected`, which the note's section 13 says it gains. `channel-unavailable` still reads "the tenant's state is unchanged", not "nothing stored". The limits table has no row for 10 checks an hour or the 5-second check. "A body of the wrong form is 422" omits that a non-object or unparseable body is 400. | Read; the probe shows the 400. | Add the rows and the sentence. |
| G12 | Low | `docs/design/openapi.yaml:2618-2623`, `:2629-2665` | `access_token` has lengths but no pattern, so a schema-valid token with a space is 422. `ChannelStatus` requires `connected` only; that the six other properties are always present when it is true is prose, not schema. | Read against `channel.ts:56-69`. | Add `pattern: ^[!-~]{20,4096}$`; make it a `oneOf` of the two shapes, or list the six as required when connected. |
| G13 | Low | `apps/api/src/channel.ts:125`, `:158` | The answer's status is read in a transaction after the store or the write. Another owner's store or check landing between them is what the caller sees as their own result. | Not verified: reasoned from the code. K13 allows it for the check ("as it then is"); K10 does not say. | Accept and say so, or return the status from the storing transaction. |
| G14 | Low | `apps/api/src/guard.ts:250-262`; `packages/core/src/log.ts:74` | The log's `code` takes any word of letters, `-` and `_` up to 40 characters from a thrown error's `.code`. A token of that shape placed there would be logged. No path does this today: `checkCredentials` never throws by contract and the database's codes are SQLSTATEs. Outside this change. | Probe: a check made to throw with `.code = "local-only-token-aaaaaaaaaaaaaaaa"` wrote that string as `code`. | None needed now; do not let the adapter attach anything to an error's `code`. |
| G15 | Low | `apps/api/src/channel.test.ts:354-366`; `apps/api/src/app.test.ts:790-798` | E11 at the API asserts the status and the audit rows but not that `credentials_id` changed. The config test's wrong lists omit a secret with a space or an unseen character, and a secret where an id belongs (E4). | Read; called directly, `readConfig` refuses each by position with no secret in the message. | Add the assertion and the three rows. |

## Mutants

Against `apps/api/src/channel.test.ts` (24 tests):

| # | Mutant | Result |
| --- | --- | --- |
| M1 | PUT counts before validating the body | Killed (11 failed) |
| M2 | POST check skips the limit | Killed (E14) |
| M3 | PUT skips the limit | Killed (E14) |
| M4 | PUT stores on `indeterminate` | Killed (E8, E9) |
| M5 | PUT stores on `rejected` | Killed (E8/E9, E10) |
| M6 | PUT: `credentials-rejected` and `channel-unavailable` swapped | Killed |
| M7 | POST check answers 409 `credentials-rejected` for a rejected check | Killed (E12, E13) |
| M8 | PUT role `agent` | Killed (E16) |
| M9 | POST check role `agent` | Killed (E16) |
| M10 | GET role `owner` | Killed |
| M11 | PUT answers `token_hint` from the body | Killed (the 39-character case only) |
| M12 | Check result written for credentials re-read after the check (D10 lost) | Killed (E13) |
| M13 | Token minimum 19 | Killed |
| M14 | Token maximum 4,097 | Killed |
| M15 | Token may hold a space | Killed |
| M16 | Token may hold non-ASCII | Killed |
| M17 | Unknown keys accepted | Killed |
| M18 | Identifier 4 to 20 digits | Killed |
| M19 | Identifier 5 to 21 digits | Killed |
| M20 | `unreadable` not said | Killed |
| M21 | `unreadable` written as a rejected check | Killed |
| M22 | `number-held` answered as `credentials-rejected` | Killed (E10) |
| M23 | Store without the acting user | Killed (E7, E11) |
| M24 | Check result written without the acting user | Killed (E12) |
| M25 | POST check answers `not-connected` before the limit counts it | **Survived** (G4) |
| M26 | PUT checks a fixed number, not the body's | Killed (E7) |
| M27 | An array body answered 422, not 400 | Killed |
| M28 | 429 without `Retry-After` | Killed (E14) |
| M29 | A non-string value coerced (`typeof` check dropped) | **Survived** (G6) |
| M30 | Status body also carries the channel's name | Killed (E7) |
| M31 | POST check does not write an `indeterminate` result | Killed (E12) |
| M32 | A problem repeats the value it refuses | Killed (two K5 rows) |
| M33 | An array body read as an object | Killed |
| M34 | `number-held` falls through to 200 with the status | Killed (E10) |
| M35 | POST check made with an altered token | Killed (E12) |

Against `apps/api/src/app.test.ts` (C1 to C4) and `packages/core/src/log.test.ts` (C5 to C9):

| # | Mutant | Result |
| --- | --- | --- |
| C1 | The key list is not among the secrets production looks at | Killed |
| C2 | Only the first pair is looked at for a placeholder | Killed |
| C3 | What is wrong with the list is not said | Killed |
| C4 | A list that does not parse lets the API start | Killed |
| C5 | A key's id taken as a name on any event | Killed |
| C6 | An id of seven or more digits written | Killed |
| C7 | An id of up to 32 characters written | Killed |
| C8 | An id may hold capitals | Killed |
| C9 | An id of 17 characters written | **Survived** (G9) |

## Cases E7 to E14 and E16, the API's part

| Case | Tested | Missing |
| --- | --- | --- |
| E7 | Yes | "The tenant is answering" (deferred with K16) |
| E8 | Yes | The 404 is the mock's `rejected`; the adapter's own mapping is not under review |
| E9 | Yes | — |
| E10 | Yes | The other tenant's row is checked for `credentials_encrypted` only; the handler is elsewhere |
| E11 | Partly | `credentials_id` not asserted (G15); routes, conversations and the waiting message are not the API's |
| E12 | Yes | — |
| E13 | The check's way only | The send's way is the worker's |
| E14 | Partly | The second process (G5) |
| E16 | Partly | PUT without the forgery token or Origin (G3) |

## What I did not check

- Type-checking, lint, the whole suite and `make check`.
- The real WhatsApp adapter over HTTP. `packages/channel-whatsapp/src/check.ts` was read only: digits alone reach the address, `redirect: "manual"`, 5 seconds whatever the send's limit. Every route test and probe used the mock channel.
- Timing differences between 422, 429 and the 409s: not measured.
- A lock timeout (`55P03`) on the tenant's row during `countCheck` or the store: read only (answered 503 `busy`), not run.
- G13's interleaving: not run.
- `docker-compose.yml` and `.env.example`: read only. The key is in the shared settings block (`docker-compose.yml:29`) and `.env.example:47`; Compose was not started.
- `docs/STATUS.md:1417-1429`: read against the code. Its statements hold, except that "the API's part of cases E7 to E14 and E16" overstates the tests by G3, G5 and G15.
- Config, verified by direct call and not findings: a 32-character secret of one repeated letter and one secret under two ids both start in production (K3 checks length only). An id of `localonly` with a real secret is refused in production (a harmless false refusal). `LOCAL_ONLY` in capitals is refused.
- The check is always made with the deployment's channel, whatever `channel_accounts.channel` says for an existing row: read, not run.
- Nothing in the packages listed as already reviewed, beyond reading them.

## Author's response

One High finding (G1), fixed; a narrow review of that fix follows
below. **Every other fix was checked by the author only**:
`channel.test.ts` has 29 tests (24 before); with an identifier's
`typeof` check dropped (M29) two fail; the count's order (M25) is now
pinned by a test; with `x-role` of `setChannelCredentials` changed in
the OpenAPI file the inventory fails.

| # | Answer |
| --- | --- |
| G1 | Fixed: the inventory builds the API with a key list, as `main.ts` always does; its fixed list holds the three routes, the owner's routes are three, and I8 makes 20 calls (13 before). |
| G2 | Fixed: the test's API has a log that collects every line, and the search for a token reads the lines too. One test makes a check throw with the token in its message and cause, has the database refuse a store, and sends a body that is not JSON and one too large: 503, 503, 400, 400, two calls counted, nothing of a token anywhere. |
| G3 | Fixed: entering without the forgery token, with a wrong one, without an Origin and from another origin is 403 each, with nothing asked, counted or stored. |
| G4 | **Kept as K13 has it, and said**: a check with nothing stored is counted. A test pins it; `api.md`'s limits table says so. To count only calls that are made would be a change of K13: left for the maintainer with decisions row 74. |
| G5 | Fixed: E14's calls alternate between two API processes with the same keys. |
| G6 | Fixed: an identifier as a number and as a list of one are 422. |
| G7, G8 | Said in `.env.example`: at most twenty ids are named, and an id of seven or more digits alone is written `invalid`. The list itself is not refused for either. |
| G9 | Accepted as the cost of naming ids; the 17-character case is tested. The pattern stays written twice: the core cannot import the database package, and moving the key's form into the core is left. |
| G10 | Fixed: the end-to-end run reads the API's `credential-keys` line with its one id. |
| G11 | Fixed: `number-held` and `not-connected` in the error table, `channel-unavailable` reworded, two rows in the limits table, the 400 said. |
| G12 | Fixed in part: `access_token` has its pattern; the status's description says all six other properties are present when connected. It is not made a `oneOf`. |
| G13 | Accepted and said in a comment of `channel.ts`. |
| G14 | Read. Nothing changed: outside this change, and no path does it. |
| G15 | Fixed: E11 asserts a new `credentials_id`; the config test has a secret with a space, one with an unseen character and a secret where an id belongs. |

---

The narrow review of G1's fix, unedited:

# Narrow review: the fix of G1 (the channel's routes)

**Verdict: the fix holds.** The inventory test now builds the API with `credentialKeys`, sees the three channel routes, and fails on every mutant that changes their role or presence. One mutant (e, the `'409'`) survives, because the inventory never held that kind of answer.

## What I read

- `/tmp/review-n/apps/api/src/inventory.test.ts`: `beforeAll` passes `credentialKeys: readCredentialKeys({ [CREDENTIAL_KEYS_SETTING]: "k1:..." })` to `buildApi`. `routes` is the server's own list, `api.dashboard.routes`.
- `/tmp/review-n/apps/api/src/app.ts` lines 84-104: `registerChannel` is called only inside `if (options.authCross !== undefined)` and then `if (options.credentialKeys !== undefined)`. The test passes both.
- `/tmp/review-n/apps/api/src/channel.ts` lines 91, 97, 134: GET `agent`, PUT `owner`, POST check `owner`.
- The fixed lists in the first test name all three routes: 16 routes in all, and the owner list is `PATCH /tenant/settings`, `POST /tenant/channel/check`, `PUT /tenant/channel`.

## What I ran

Only `cd /tmp/review-n && timeout 110 pnpm exec vitest run apps/api/src/inventory.test.ts`, one at a time: once for the baseline and once per mutant.

- **Baseline:** 1 file passed, 26 tests passed (26).
- **Counts asserted inside the test at baseline:** I8 `called` is 20, and the file holds 57 operations.

## Mutants

Each was applied alone, run, and restored.

| # | Mutant | Result | Failing test(s) and message |
|---|---|---|---|
| a | openapi: `setChannelCredentials` `x-role` owner → agent | Killed (1 failed, 25 passed) | "I1 to I7": `I3 PUT /api/v1/tenant/channel: owner here, agent in the file` |
| b | openapi: `checkChannel` `x-role` owner → agent | Killed (1 failed) | "I1 to I7": `I3 POST /api/v1/tenant/channel/check: owner here, agent in the file` |
| c | channel.ts: `GET /tenant/channel` role → "owner" | Killed (2 failed) | "I1 to I7": `I3 GET /api/v1/tenant/channel: owner here, agent in the file`; "I8": `expected 21 to be 20` |
| d | channel.ts: `POST /tenant/channel/check` role → "agent" | Killed (2 failed) | "I1 to I7": `I3 POST /api/v1/tenant/channel/check: agent here, owner in the file`; "I8": `expected 19 to be 20` |
| e | openapi: remove `'409'` of `setChannelCredentials` | **Survived** (26 passed) | None. I5 and O3 hold only the guard's answers (401, 403, 429, 503, and 404 for a path with an identifier). |
| f | app.ts: delete the `registerChannel` call | Killed (2 failed) | "I1 to I7": the fixed list lacks the three channel routes (13 served against 16 expected); "I8": `expected 13 to be 20` |
| g | openapi: delete the `/api/v1/tenant/channel/check` path | Killed (2 failed) | "I1 to I7": `I2 POST /api/v1/tenant/channel/check: not in the OpenAPI file`; "O1 to O4": `length of 57 but got 56` |

## Findings

- **G1 (was High): closed, as far as I checked.** None of the three routes is outside I1 to I8.
  - Presence, role against the file, and the guard's answers are held for each (mutants a, b, c, d, f, g).
  - I8 calls each one as served. The count moves by one when a role moves (c, d) and by seven when they are gone (f).
  - None has an identifier in its path, so I6 has nothing to hold for them.
- **Low, pre-existing in the inventory's design, not a regression of this fix:** a handler's own answers are not held to the file.
  - Mutant e shows it for the `'409'` of `setChannelCredentials`. The same follows from the code for 200, 400 and 422, which `wanted` in I5 and the list in O3 never include.
  - The file's header says routes are held to the file "and to the checks of the guard", so the test does what it says. The background's "(role, answers, ...)" is broader than that.
  - I did not look for another test that holds the 409.
- **No other route is served by `main.ts` and missed by the test.**
  - `main.ts` passes `channel, registration, app, cross, authCross, sessionCross, credentialKeys, dashboardOrigin` (when set), `trustedProxies, report, log`.
  - The test passes the same except `report` and `log`, and adds `hasher`.
  - In `buildApi` only `authCross` and `credentialKeys` gate a registration, and the test passes both. `report` only adds a callback to the webhook, and `log` is handed to `registerAuth`.
  - A grep of `if (... options.` / `deps.` in `auth.ts`, `tenant.ts`, `channel.ts`, `webhook.ts` and `guard.ts` found no option-gated registration. I did not read those files in full.

## What I did not check

- Type-checking (it does not work in this copy), any other test file, and the full suite.
- `createApiServer` and `config.ts`: whether the server factory adds routes of its own outside the hook's list, and whether `config.credentialKeys` is truly always set. I relied on `main.ts` passing it and on the comment in `app.ts`.
- The handlers' behaviour: an owner's success paths, the 409 and 422 cases, and the encryption.
- Whether I8's refusals come from the guard and not from elsewhere, beyond the asserted `code` values `csrf-failed` and `forbidden-role`.
- The request and response schemas in the OpenAPI file.

`git status --short` in `/tmp/review-n` is empty at the end. The mutant script lives outside the repo, at `/tmp/rn-scripts/m.py`.

**Author:** the Low observation is the inventory's design since U6 (a handler's own answers are held by that handler's tests, here `channel.test.ts`); nothing changed for it.
