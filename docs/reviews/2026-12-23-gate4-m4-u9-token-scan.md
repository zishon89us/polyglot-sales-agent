# Gate 4 review: M4 U9, the scan for a token

Verdict: the scan catches a token or a whole ciphertext in everything it collects, but it does not collect everything E22 names. Two claimed checks do not check (G1, G2), and the guards against an empty search are inflated (G3).

## What I ran

Only `cd /tmp/review-t && timeout 115 pnpm exec vitest run tools/token-scan.test.ts`, one at a time, 7 runs. `git status --short` is empty at the end; the test file was restored from a copy and product files with `git checkout`.

- **Baseline:** 1 test passed, about 1.6 s.
- **Counts (temporary instrumentation, removed):**

| What | Count |
|---|---|
| Pieces searched (`everything`) | 207 |
| Needles | 74, of which 59 distinct |
| `sealed.size` | 4 (parts of 2, 4, 16 and 94 or 95 characters) |
| `jobsKept` | 26, from 9 distinct jobs |
| Kept jobs with a `last_error` | 0 (every kept job was `queued`) |
| Rows of `jobs` at the end | 0 |

- **Pieces by source:**

| Source | Pieces |
|---|---|
| The worker's job outcome | 120, of which 110 are `{"ran":false}` |
| A job as it waited | 26 |
| The API's log | 13 |
| The API's answers | 11 (200 ×6, 409 ×2, 422, 404, and one more 200 check) |
| Rows of `audit_log` | 11 |
| Rows of `messages` | 8 |
| Rows of `ai_traces` | 4 |
| Rows of `operator_log` | 4 |
| Emails | 3 |
| Rows of `channel_accounts` | 2 |
| Rows of `channel_check_counts` | 2 |
| The worker's report | 1 (`send-failed token-rejected`) |
| What `ops` printed | 1 |
| The error `ops` ended with | 1 |

- **Job types kept:** `channel-number-held` 5, `channel-unverified` 6, `send-messages` 7, `process-conversation` 4, `operator-alert` 4. Payloads hold identifiers only.
- **The steps happen as the title says:** the status assertions hold, the stranger gets `number-held`, the two sends end `sent` and `failed/token-rejected`, three emails go out, and `ops` connects once and is refused once. `sealed.size` of 4 is right: three stores for tenant a, one by `ops` for tenant b, none for the held number.
- **Prefixes do not cross-match:** in mutant (a) each audit row matched exactly one needle (indexes 1, 23, 34, 45).

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| G1 | High | `tools/token-scan.test.ts:153-158`, `265-267`, `441` | "The output of the API, the worker and `ops`" and "no log line" are checked only for what goes through the injected `log`, `report` and `output.out`. Nothing written to `console.*` or `process.stdout/stderr` is collected. | Mutant (g): `console.error` of the PUT body in `apps/api/src/channel.ts` printed the tokens 6 times in a run; the test passed in the next run with the same mutant. | Wrap `process.stdout.write`, `process.stderr.write` and `console.*` for the run and add what they receive to `written`. |
| G2 | High | `tools/token-scan.test.ts:229-235`, `323`, `340` | E22's "`jobs` (payload and last error)": no job fails in the run, so no `last_error` is ever searched. The `jobs` table is empty at the end, so the `tables()` entry searches nothing. | 0 kept jobs with a `last_error`; 0 rows of `jobs` at the end. Reasoned, not run: `failJob` stores `errorCode(error)` (`packages/core/src/jobs.ts:111`), which admits only 40 letters or a class name, so the product is narrow here; the test does not show it. | Add a step where a handler fails (for example a sender that throws an error whose message and code hold a token), keep the job while it waits, and assert at least one kept job has a `last_error`. |
| G3 | Medium | `tools/token-scan.test.ts:288`, `472-473` | `workOnce` never returns `undefined`; it returns `{"ran":false}`. Each `work()` therefore runs all 60 rounds, and the two guards are inflated. | 110 of 207 pieces are `{"ran":false}`. `jobsKept` is 26 for 9 distinct jobs; the one `channel-number-held` job is counted 5 times, so `> 3` holds on a single job. | Stop on `outcome.ran === false`. Count distinct job ids. Assert that `channel-unverified`, `channel-number-held`, `send-messages` and `operator-alert` were each kept. |
| G4 | Medium | `tools/token-scan.test.ts:464-473` | No guard per source. Only the tables have one, and `jobs` and `ai_traces` are exempt. If the API's `log`, the worker's `report` or the `ops` output collected nothing, the test would still pass. | Read; not run as a mutant. The worker's report is a single line in the whole run. | Assert at least one piece for each `where` family. |
| G5 | Medium | `tools/token-scan.test.ts:171-184`, `417-421` | Nothing in the run builds a bearer header. The channel is the mock, and the wrapper replaces the token with `MOCK_ACCESS_TOKEN` or `"refused"` before `sendText`. `connectingFrom` (`apps/ops/src/commands.ts:299-343`), which reads the token from the environment, is replaced by the test's own. | `packages/channel-whatsapp/src/check.ts` and `send.ts` are the files that mention the bearer header, and neither is imported. The `Bearer <token>` needle is redundant: it contains needle 0. | State it in the documents, or drive `channel-whatsapp` against a local stand-in and run `connectingFrom` with a test environment. Not verified: what the adapter's own tests hold. |
| G6 | Medium | `tools/token-scan.test.ts:77-92`, `469` | The search is for whole forms only. It misses a truncated ciphertext, the nonce, base64 of a longer string holding the token, upper-case hex, and a middle piece of the token. | One run with four mutants passed: base64 of `Bearer <token>` in the 409 title; the first 60 characters of the ciphertext, the nonce and `token.slice(21,54)` in the audit row; upper-case hex in the worker's report. | Search case-insensitively for hex. Add slices of the ciphertext (first, middle and last 24 characters). Add the three base64 alignments of the token's inner bytes. E22 does not ask for these in words, so this is strength, not a false claim. |
| G7 | Medium | `tools/token-scan.test.ts:480-493` | The control plants only what `formsOf` returns and asserts "some needle found", not the form's own needle. It cannot show a missing or wrongly built form. | Read: forms 3 (`Bearer`), 4 (padded base64) and 10 (JSON, identical to the token) are found through needles 0 and 5. It does catch `found` always empty or `needles` empty (control fails) and `found` always non-empty (main assertion fails). Reasoned, not run. | Plant forms written out independently of `formsOf` (a literal base64 and hex of one token), and assert the found index is the form's own. |
| G8 | Medium | `tools/token-scan.test.ts:319-345` | Seventeen tables that hold rows at the end are not searched. `channel_accounts.token_hint` and `created_at` are left out of the select, which the comment does not say. | Row counts at the end: `auth_tokens` 2, `channel_routes` 2, `consent_records` 2, `contacts` 4, `conversations` 4, `early_receipts` 2, `handovers` 2, `policies` 6, `reply_checks` 4, `service_state` 1, `services` 13, `sessions` 4, `source_limits` 1, `tenants` 2, `tool_calls` 2, `user_sessions` 4, `users` 2. Not verified that any path of the run could write a token there; E22 names three tables, so its words are met. | List tables from `pg_tables` and search every one, leaving out only `channel_accounts.credentials_encrypted`. |
| G9 | Low | `apps/api/src/server.ts:130-144` | An error thrown in an API route is answered 503 and reaches no log, so "no error holds" is observed only for the `ops` error. | Mutant (c) ended as a bare 503; nothing of the `enqueueJob` error was collected. | Note it in the test's header. |
| G10 | Low | `tools/token-scan.test.ts:60-62`, `88-89` | The comment says `~` is written otherwise in a URL. `encodeURIComponent` leaves `~` alone, and the form-encoded spelling (`%7E`) is not searched. | `node`: `local-only%7Centered~%3D…` against `URLSearchParams` `…%7E%3D…`. | Correct the comment; add the `URLSearchParams` form. |
| G11 | Medium | `docs/STATUS.md:1492-1506` | Three statements are loose. "Every row of … `jobs`" is jobs as they waited (9 distinct) and never a failed one (G2). "Every log and report line" is true of the collectors only (G1). "What `main.ts` of each writes around that code" understates what is outside: `connectingFrom` and the real adapter are too (G5). | As above. Not verified: that the end-to-end run holds the `main.ts` output. | Reword after the fixes. The entry understates harmlessly on `ai_traces` and `channel_check_counts`, which are searched and not named. |
| G12 | Low | `docs/requirements/traceability.md:53` | "The log scan, over what the API, the worker and the operator's command write…" carries the same limit as G1 and G5. Row 36 (US-D6) only lists the file for E22 and is accurate. | As above. | Add "through their injected log, report and output". |

## Mutants

| Mutant | Site | Result | `where` named |
|---|---|---|---|
| (a) first 24 characters of the token in the audit details | `packages/db/src/channel.ts` | Caught | "a row of audit_log", 4 rows, one needle each |
| (b) `accessToken` in the 409 title | `apps/api/src/channel.ts` | Caught | "the API's answer to PUT channel (409)", needles 11, 12, 13, 21 |
| (c) sealed value in the `channel-unverified` payload | `packages/db/src/channel.ts` | Killed, not by the scan | `enqueueJob`'s payload rule threw; the check answered 503 and the assertion at line 378 failed |
| (d) `send-failed` code with the token's hex | `apps/worker/src/handlers.ts` | Caught | "the worker's report", needle 40 |
| (e) hint and ciphertext part in the tenant's email | `apps/worker/src/email.ts`, value passed through `readUnverifiedNotice` | Caught for the ciphertext; the hint is not flagged, by design | "an email the worker sent", needle 71 |
| (f) token printed on success through `output.out` | `apps/ops/src/commands.ts` | Caught | "what the operator's command printed", needles 44, 45, 46, 54 |
| (g) `console.error` of the request body | `apps/api/src/channel.ts` | Not caught | Test passed (G1) |
| (h) truncated ciphertext, nonce and a middle piece of the token in the audit row | `packages/db/src/channel.ts` | Not caught | Test passed (G6) |
| (j) base64 of `Bearer <token>` in the 409 title | `apps/api/src/channel.ts` | Not caught | Test passed (G6) |
| (l) upper-case hex in the worker's report | `apps/worker/src/handlers.ts` | Not caught | Test passed (G6) |

Mutants (a), (b), (d) and (f) ran together in one run; (e) and (g) together; (g), (h), (j) and (l) together; (c) alone.

## What I did not check

- Type-checking, the whole suite and `make check`.
- `apps/api/src/guard.ts` beyond a search for `console`, `process.std` and `log(` calls, which found none; `packages/db/src/outbound.ts`; `apps/ops/src/main.ts` beyond its print sites.
- Whether the end-to-end run holds what each `main.ts` writes.
- The tests of `packages/channel-whatsapp`.
- A mutant that writes a token to an unsearched table (G8), a mutant that empties one collector (G4), and broken-`found` variants of the test (G7): all reasoned, not run.
- Whether a `last_error` would be seen by `keepJobs` if a job failed.

## Author's response

The two High findings were fixed and a narrow review checked those two fixes; its report is below, unedited. The other fixes are checked by the author only.

| Id | Answer |
|---|---|
| G1 | Fixed. For the length of the run the test wraps `process.stdout.write`, `process.stderr.write` and five `console` methods and searches what they receive. Author's mutant: the reviewer's (g), `console.error(request.body)` in the route, now fails the test, naming "this process's console.error". |
| G2 | Fixed. A fifth step makes the channel's code throw at a send, with a token in the error's message, code and cause. The job is kept after it failed and the test asserts a kept `send-messages` job has a recorded error. Author's mutant: `failJob` recording the message instead of `errorCode(error)` fails the run, but at the table's own check on `last_error` (letters, digits, `_`, `-`, 40 at most), not at the search: the product has two guards here and the search is the third. |
| G3 | Fixed. `work()` stops at `ran: false`; each state of a job is kept once; the test asserts each of the five job types was kept. |
| G4 | Fixed. The test asserts at least one piece from each of eight sources. |
| G5 | Accepted and stated, not fixed: the test's header, STATUS and the traceability row now say that nothing here builds the bearer header or runs `connectingFrom`. Driving the real adapter against a stand-in is left to the adapter's tests. |
| G6 | Fixed in part. Added: upper-case hex, the three base64 alignments of the token inside a longer text, two more pieces of the token, the stored value's nonce and three pieces of its ciphertext. Not covered, and said in STATUS: a shorter piece than those, or another transformation. |
| G7 | Fixed. The control uses a token of its own with six forms written out by hand, asserts `formsOf` holds each and that each is found by its own entry; two longer base64 texts worked out apart; a nonce and a piece of ciphertext; and a text in which nothing is found. |
| G8 | Fixed. Every table of the schema is searched, each row whole but for `credentials_encrypted`. |
| G9 | Stated in the test's header and in STATUS. |
| G10 | Fixed. The comment is corrected and the form's encoding (`%7E`) is searched. |
| G11 | Reworded after the fixes. The claim about the end-to-end run and `main.ts` is removed: it was not verified. |
| G12 | Reworded. |
