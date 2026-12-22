# Gate 4 review: M4 U9, the worker sends with the tenant's token

Verdict: no High finding. One Medium (the `credentialsId` the claim returns is asserted nowhere when it is not null) and five Low. K17's read, the two codes, tenant isolation and the config removal hold as far as I ran or read them.

## What I ran

All in `/tmp/review-t`, one vitest at a time, each under `timeout 115`. `git status --short` was empty after the last run.

| Run | Printed result |
|---|---|
| `vitest run apps/worker/src/worker.test.ts` (baseline) | 1 file passed, 69 tests passed, 14.93 s |
| `vitest run packages/db/test/outbound.test.ts` (baseline) | 1 file passed, 24 tests passed, 3.24 s |
| 12 mutants, 14 further vitest runs (table below) | 8 killed, 4 survived in the file(s) run (1 of them equivalent) |
| `grep` for `PSA_WHATSAPP_ACCESS_TOKEN`, `sharedChannelCredential`, `shared-channel-credential` outside docs/reviews, docs/plans, docs/retros and the design notes | one hit: `docs/STATUS.md:1467`, the entry that says it is gone |

Read, not run: `outbound.ts:1515-1989`, all of `handlers.ts`, `config.ts:84-216`, `environment.ts` (rule list), migration 0024's constraints and 0001's foreign key, `jobs.ts` (how a deferral counts), the tests at `worker.test.ts:1408-1527` and `1765-1837`, the STATUS entries, T11 and T40.

## Answers to the seven questions

1. **K17 as written: holds.** `OLDEST_WAITING` (`outbound.ts:1602-1619`) reads the number, `credentials_id`, `credentials_encrypted` and `verified_at` in the one statement that picks the message, so they are one snapshot and cannot be mixed.
   - The account row is not locked (`FOR UPDATE OF m` only). Credentials replaced or unverified after the claim commits and before the HTTP call still go out with the previous number and token, as a consistent pair. This is the window D10 exists for; nothing in this change writes a result against credentials (K18 is out of scope).
   - Every claim reads afresh, including a retry and a stale `sending` taken over.
   - The conversation's account cannot differ from the tenant's account: `channel_accounts_one_for_a_tenant UNIQUE (tenant_id)` (0024:35) and the foreign key `(tenant_id, channel_account_id)` (0001:90). Read, not run.
2. **No leak path found by reading.** `sealed` exists only in `next.message`, which goes to `call()` and to `recordSend()`; `recordSend` uses `id` and `attempt` only. `report` gets an event name and a code. The opened token goes only into `from` for the channel call. No `JSON.stringify` of the message outside tests. See G3 and G4 for what does not guard this.
3. **Both codes are non-retryable, recorded and reported once.** `refused()` sets `retryable: false`; the tests see `status: failed`, the code, `send_attempts: 1`.
   - Reported once: M10 (report twice) is killed, though by two older tests, not by the K17 tests, which use `toContain`.
   - No fallback or handover: `recordSend` does all of that only under `decision.next === "sent"` (`outbound.ts:1909`). Read.
   - No loop: a refused call returns `{ deferMs: 0 }`, a deferral gives the attempt back (`jobs.ts:197`), and each run ends one message for good, so N waiting messages cost N runs. Reasoned, not verified by a run (G5).
4. **Tenant isolation holds.** `tenantId` is the job's own (`ids(job)`), and `accountId` is `a.id` read under `withTenant(tenantId)`, so row-level security bounds it. A job naming another tenant's conversation throws at `lockConversation`. M4 (fixed account id) and M8 (wrong tenant id) each fail 48 tests, so both identifiers are bound into the opening.
5. **Config removal is complete and production is still refused.** `loggingNoticeWriter: true` is hard-coded (`config.ts:201`), and `worker.test.ts:1761` and `:1809` assert the reasons with Bedrock and with a stand-in. A placeholder key in the list is refused (M9 killed). Architecture lines 92 and 624, T11, T40 and decisions row 10 state the new position; no document found still claiming the old rule (searched by phrase, not read end to end).
6. Mutants: table below.
7. E17: each of its three parts has a test. What is thin is in G1, G4, G5 and G6.

## Findings

| id | Severity | file:line | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| G1 | Medium | `packages/db/src/outbound.ts:1834`; `packages/db/test/outbound.test.ts:261-266` | `sender.credentialsId` is never asserted with a non-null value. D10 and K17 make it the identifier every result write must name; K18 will depend on it. Nothing consumes it in this change, so a wrong value is invisible now and would later drop or misapply a result. | M7 (non-null `credentialsId` replaced by the account id) passes all 69 and all 24 tests. The only expectation of `sender` is for an account with no credentials. | In `outbound.test.ts`, store credentials, claim, and expect `credentialsId` to equal the row's `credentials_id`, `verified: true`, and `sealed` to equal the row's `credentials_encrypted`. |
| G2 | Low | `packages/db/test/outbound.test.ts:262` | The db package's own test cannot tell which id `accountId` is, nor that `sealed` is ever filled. | M12 (`accountId: waiting.id`, the message's id) and M11 (`sealed: null`) both pass `outbound.test.ts`; `accountId` is matched by a uuid pattern only. Not run against `worker.test.ts`, where I expect both to fail as M4 does (not verified). | Same test as G1; expect `accountId` to equal the account's id. |
| G3 | Low | `apps/worker/src/handlers.ts:414`; `packages/db/src/outbound.ts:1538-1544` | The encrypted token rides on the exported `MessageToSend` and the whole object is handed to `recordSend`, which needs `id` and `attempt`. "Goes nowhere else" (the type's own comment) is kept by nothing but each future caller's care. | Read: `recordSend(options.app, tenantId, next.message, ...)`. | Pass `{ id, attempt }` to `recordSend`; consider returning `sender` beside `message` in `NextSend` instead of inside it. |
| G4 | Low | `apps/worker/src/worker.test.ts:1464-1466` | The "nothing holds either token" check looks at the report lines and the `messages` rows only, only in the success test, and only for the plain tokens. It does not look at the `jobs` rows, any trace, or the sealed form, and the two failing paths have no such check. | Read. The regex `/local-only-other|mock-access/` does match both tokens. | Add the tenant's `credentials_encrypted` to the pattern and the `jobs` rows to the searched text, in all three tests. |
| G5 | Low | `apps/worker/src/worker.test.ts:1470-1526` | No test has more than one waiting message for an unverified or unreadable account, so "each fails once, the job ends" rests on reasoning. | Each test makes one message. | One test with two waiting messages: both `failed` with the code, two report lines, no job left. |
| G6 | Low | `apps/worker/src/worker.test.ts:1498` | `credentials-unreadable` is tested for a missing key only. T11's "one copied to another tenant's row does not open" has no test at the worker. | Read; M4 and M8 show the binding is live, but through unrelated tests failing. | A case that copies tenant B's `credentials_encrypted` and `credentials_id` into tenant A's row and expects `credentials-unreadable` with no call. |

## Mutants

| # | Mutant | File(s) run | Result |
|---|---|---|---|
| M1 | `handlers.ts`: constant `"mock-access-token"` in place of the opened token | worker | Killed: 1 failed (two tenants) |
| M2 | `handlers.ts`: drop `\|\| !sender.verified` | worker | Killed: 1 failed (rejected credentials) |
| M3 | `handlers.ts`: drop `sender.sealed === null \|\|` | worker | Survived, 69 passed. Equivalent: constraint 0024:41-42 makes a null value unverified, so `!sender.verified` covers it |
| M4 | `handlers.ts`: fixed `accountId` given to `openToken` | worker | Killed: 48 failed |
| M5 | `handlers.ts`: `CREDENTIALS_UNREADABLE` returned for the unverified case | worker | Killed: 3 failed (all in the K17 describe) |
| M6 | `outbound.ts`: `verified: true` always | worker, outbound | Killed in both: 1 failed each |
| M7 | `outbound.ts`: non-null `credentialsId` replaced by the account id | worker, outbound | **Survived both** (G1) |
| M8 | `handlers.ts`: `tenantId: sender.accountId` given to `openToken` | worker | Killed: 48 failed |
| M9 | `config.ts`: the key list not given to the production rule | worker | Killed: 1 failed (settings, production) |
| M10 | `handlers.ts`: `send-failed` reported twice | worker | Killed: 2 failed, both in "the send policy when the channel answers" |
| M11 | `outbound.ts`: `sealed: null` always | outbound only | **Survived** (G2) |
| M12 | `outbound.ts`: `accountId: waiting.id` | outbound only | **Survived** (G2) |

## What I did not check

- `apps/worker/src/disclosure.test.ts`, `tools/e2e.test.ts`, the evals and the browser journey were not run. So the `credential-keys` start line (asserted only at `tools/e2e.test.ts:459`) and the evals' use of `TEST_CREDENTIAL_KEYS` are not verified.
- Type-checking, as instructed.
- `openToken`, `channel.ts`, `mockCredentials` and `TEST_CREDENTIAL_KEYS` (already reviewed).
- No concurrent test of credentials replaced between the claim and the call; question 1 is from reading the statement and the constraints.
- The job runner's handling of a thrown error from a channel adapter was not read; that a thrown error carries nothing of the message is not verified.
- `evals/src/run.ts` and `score.ts` beyond the two lines that name the keys; `docker-compose.yml` beyond the shared settings block; the dashboard browser test beyond its key setting.
- Documents were searched by phrase, not read in full; `docs/STATUS.md`'s sentence that the evals' runner and the worker's fixtures store credentials by the product's function is not verified.
- No copy of the change's diff exists in this one-commit copy, so "removed" was checked by absence, not against a before.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: `worker.test.ts` has 70 tests and
`outbound.test.ts` 25; with M7 applied again the new test of
`outbound.test.ts` fails. The reviewer did not run the long disclosure
tests, the end-to-end run or the evals: all three were run by the
author for the first commit (259 tests; 17 tests; "Nothing differed").

| # | Answer |
| --- | --- |
| G1, G2 | Fixed: `outbound.test.ts` stores credentials, claims, and holds `sender` to the account's row: its id, the credentials' identifier (and that it is not the account's id), verified, and the stored value itself. The older expectation names the account's id. |
| G3 | Fixed in part: the worker gives `recordSend` the message's id and attempt, not the whole message. `sender` stays inside `MessageToSend`. |
| G4 | Fixed: one search, used by the success test and both failing paths, over the report lines, every row of `messages`, every job's payload and last error, for both plain tokens and every stored value. |
| G5 | Fixed: after the first message, two more wait in other conversations; each fails once with the code, two more report lines, no job left. |
| G6 | Fixed: another tenant's stored value and identifier copied into this tenant's row: `credentials-unreadable`, nothing sent. |
