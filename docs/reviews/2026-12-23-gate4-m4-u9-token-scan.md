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

---

# Narrow review: G1 and G2 in `tools/token-scan.test.ts`

## Verdicts

- **G1: not fully fixed.** Strings and plain objects written through the five wrapped console methods or the two streams are now caught, but a token inside an `Error` passed to `console.error` is still missed.
- **G2: fixed.** A failed `send-messages` job with a non-null `last_error` is among the searched pieces, and the assertion for it can fail.

## Mutants

Baseline passes (about 3 s). Each mutant was run alone and reverted.

| # | Mutant | Result |
|---|---|---|
| A | `console.error(request.body);` before `readChannelCredentials` in `apps/api/src/channel.ts` | Caught: 7 pieces named `this process's console.error` |
| B | `process.stdout.write(opened.token);` after `const from = …` in `apps/worker/src/handlers.ts` | Caught: 3 pieces named `this process's standard output` |
| D | `console.error(new Error(JSON.stringify(request.body)));` at the same place as A | **Survives: test passes** |
| E | `console.dir(request.body);` at the same place | **Survives: test passes** |
| F | `process.stderr.write(new TextEncoder().encode(JSON.stringify(request.body)));` at the same place | **Survives: test passes** |
| I | `console.error(error);` in the `catch` of `workOnce` in `packages/db/src/jobs.ts` | Caught, but only through the error's enumerable `code` |
| K | `detail: String(error)` added to the outcome `workOnce` returns on failure | Caught: `the worker's job outcome` |
| C | `throwNext = true;` removed from the test | Fails: `expected [] to include 'send-messages'` |
| L | Instrumentation (a temporary throw after `everything` is built, removed) | Showed `a job as it waited` and `a row of jobs`, both `send-messages`, `last_error: "Error"`, `attempts: 1` |

## G1: what holds

- **Start and end:** `collectOutput()` is the first statement of the test, before the first sign-in, and it is undone only in `afterAll`, after the search. Output during `beforeAll` is not collected, but no token has been sent by then.
- **Searched:** the wrappers push into `written`, which is spread into `everything`.
- **Restore:** each wrapper saves and puts back its own original, and `afterAll` runs when the test fails too.
- **Recursion:** none under vitest. Mutant A produced only `console.error` pieces and no stream pieces, so vitest's console does not go through `process.stderr.write`. That means there are no duplicates, but also that the stream wrapper is no backstop for what the console wrapper loses.

## New findings

### 1. High: the console wrapper loses anything `JSON.stringify` does not render

- **Cause:** line 178 turns each non-string argument into text with `JSON.stringify(value)`. For an `Error` that gives `{}`, so the message, stack and a nested `cause` are dropped. A `Map` or `Set` is lost the same way.
- **Evidence:** mutant D passes. `console.error(err)` is the most common way a token would reach the console, and it is the same class of leak G1 was raised for.
- **Mutant I is misleading:** it is caught only because the step-5 error carries the token in an enumerable `code`. The copies in its message and `cause` are not what tripped the search.
- **Side effect:** `JSON.stringify` throws on a circular value or a BigInt, so the wrapper would turn a harmless log call into an exception inside the program under test.
- **Fix:** format with `util.format(...values)` or `util.inspect`, which is what the console itself prints.

### 2. Medium: only `log`, `info`, `warn`, `error` and `debug` are wrapped

- `console.dir` of the request body passes (mutant E).
- `console.trace`, `console.table` and `console.group` are unwrapped in the same way; I did not run those.

### 3. Low: a plain `Uint8Array` chunk is lost

- `String(chunk)` gives `"108,111,…"` for a `Uint8Array` that is not a `Buffer`, so mutant F passes. A `Buffer` chunk is decoded correctly.
- Decoding with `Buffer.from(chunk).toString()` when the chunk is not a string would close it.

Nothing wrong was introduced by the G2 fix.

## G2: is it sufficient?

Yes, for the claim "a failed job's recorded error is searched".

- **It is searched twice:** `work()` calls `keepJobs()` before every run, so the failed row is kept on the pass after the throw, and the final `tables()` pass reads it again as `a row of jobs`.
- **The assertion is real:** nothing else in the run gives a `send-messages` job a `last_error` (mutant C).
- **The fault reaches searched outputs:** mutants I and K show the thrown error's token is found if it gets to the console or the job outcome.
- **The search itself cannot fail on `last_error` for these tokens**, and that is acceptable. The scan tokens are 53 characters and contain `|`, `~` and `=`, so no whole form fits `^[A-Za-z0-9_-]{1,40}$`; the CHECK is the stronger control. The test would still fail on a mutant that records the message, from the database error rather than from the search.
- **Residual gap:** a mutant that strips or truncates the token to fit the CHECK would pass both, because the search looks for whole forms only. I consider that outside the claim.

## Not checked

- Output that bypasses both wrappers: `fs.writeSync(1, …)`, a logger holding its own file descriptor, or a child process.
- Behaviour outside vitest, where the console does route through the streams.
- The mutant recording the error's message or code in `last_error`; I relied on your statement that it fails at the CHECK.
- Whether the failed job is retried later, and everything else in the test (forms searched, the control, other sources).

`git status --short` in `/tmp/review-t2` is empty. My helper script and logs are in `/tmp/rv`, outside the repo.

## Author's response to the narrow review

| Finding | Answer |
|---|---|
| 1 (High) | Fixed: a value given to the console is kept as `util.inspect` renders it, an error with its message, stack and cause, and it cannot throw on a circular value. Author's mutants at the reviewer's place: `console.error(new Error(body))` and an error whose `cause` holds the body both fail the test now. A second narrow review checked this fix; its report follows. |
| 2 (Medium) | Fixed: every method of the console is wrapped, and the test asserts more than fifteen were. Author's mutants: `console.dir` and `console.table` of the body fail the test. |
| 3 (Low) | Fixed: a chunk that is not a string is read as bytes. Author's mutant F fails the test. |
| Not checked: output past both wrappers | Not covered, and now said in the test's header: a write straight to a file descriptor, or by a child process. |

---

# Narrow review: token-scan console wrapper and the `channel-credentials` sentence

## Verdicts

| Fix | Verdict |
| --- | --- |
| 1. `collectOutput()` in `tools/token-scan.test.ts` | **Fixed** for the reported finding (an `Error` given to the console is now caught). One new Medium gap remains, below. |
| 2. Sentence for `channel-credentials` in `docs/design/notes/m4-u18a-setup-page.md`, section 4 | **Fixed**. The sentence is true in every case the code can be answered. |

## Fix 1: mutants

Each was inserted just before `const read = readChannelCredentials(request.body);` in `apps/api/src/channel.ts`, run alone, then restored.

| Mutant | Test result | Names the console? |
| --- | --- | --- |
| (a) `console.error(new Error(JSON.stringify(request.body)));` | Fails | Yes: 7 entries, `"where": "this process's console.error"` |
| (b) `console.warn("failed", { cause: new Error("x", { cause: new Error(String(...access_token)) }) });` | Fails | Yes: 7 entries, `"where": "this process's console.warn"` |
| (c1) `console.log("%s", { toString: () => String(...access_token) });` | **Passes** | Not caught |
| (c2) `console.log("%s", new (class { #t = String(...access_token); toString() { return this.#t; } })());` | **Passes** | Not caught |

What `collectOutput` does, as read:
- It wraps `write` of `process.stdout` and `process.stderr`.
- It wraps every function-valued key of `console` except `Console`, and asserts more than 15 were wrapped.
- It keeps strings as they are and every other value as `inspect(value, WHOLE)` (depth 12, no string or array limit), joined by spaces, then calls the original.

## New finding (Fix 1 only)

**N-A, Medium: the wrapper keeps each argument as `util.inspect` renders it, not what the console prints after applying a format string.**

Where the first argument holds `%s`, `%j`, `%o` or similar, Node's console converts the later arguments differently from `inspect`. I compared the two outside the test on this Node (v22.23.5), using `util.format` against the wrapper's own expression:

| Call | Console's text holds the token | Wrapper's text holds the token |
| --- | --- | --- |
| `"%s"` with an object that has its own `toString` | yes | no |
| `"%s"` with a class instance (private field, `toString()`) | yes | no |
| `"%j"` with a class instance that has `toJSON()` | yes | no |
| `"%o"` with a non-enumerable property (`%o` shows hidden ones) | yes | no |
| A template string `${secret}` (control) | yes | yes |

- **Why it matters:** a value that holds a token in a private field and prints itself through `toString` or `toJSON` is a common shape for a secret wrapper. `console.log("%s", thing)` on one gets past the scan.
- **Why Medium, not High:** a plain string token with `%s` is still kept, and so is an `Error`, which was the original finding. The gap needs both a format specifier and a self-converting or hidden-property value.
- **Smallest repair:** also keep `util.format(...values)` for the same call, beside the inspected text.
- **Limit of my evidence:** in the two passing runs vitest printed no stdout lines at all, so I did not see the token on the terminal. The claim that the console prints it rests on the `util.format` comparison, not on the test run.

**Could the wrapper throw or lose output in a way that matters?**
- **Throwing:** not in practice. `inspect` does not call getters or proxy traps and handles cycles. A throwing `[inspect.custom]` would throw in the real console too.
- **Loss beyond N-A:** `console.dir(x, { depth: null })` on a value nested deeper than 12 would print more than the wrapper keeps (Low, contrived).
- **Stream wrapper under vitest:** mutants c1 and c2 passed, so console text under vitest does not go through the wrapped `process.stdout.write`. The console wrapper is the only net for console calls, which is why N-A is not covered by the stream wrapper.
- **Separate consoles:** a `new console.Console(stream)` is not wrapped. It is caught only if its stream is this process's stdout or stderr.

## Fix 2: the sentence

The note now reads: "The WhatsApp number's credentials are not verified. Enter them." with the gloss "(the code says a number is connected and not verified, and no more: not that any were stored or refused)".

What the code says:
- `packages/db/src/settings.ts` line 82 adds `channel-credentials` exactly when a `channel_accounts` row exists for the tenant (`connected`) and `VERIFIED` is false.
- `VERIFIED` in `packages/db/src/channel.ts` is "an account of the tenant has `verified_at IS NOT NULL`".
- `docs/design/openapi.yaml` describes it as "`channel-credentials` when one is and its credentials are not verified".

The cases that give the code are a number connected with no credentials ever entered, and one whose `verified_at` was emptied by a rejected check or send. "Not verified" is true in both, and the sentence no longer claims anything was stored or refused. The note's own findings table (line 327) records N1 as fixed in the same words.

No new finding on this sentence.

## Not checked

- Anything in the test beyond `collectOutput`, the token forms and the final assertion; in particular where `restore` is run.
- Why vitest showed no stdout lines in the passing runs.
- Any console method other than `error`, `warn` and `log`, and the `depth: null` case, which I reasoned about but did not run.
- Whether "WhatsApp" is right where the account's channel is another one, and whether a non-owner (who cannot enter credentials) is shown "Enter them."
- The rest of the design note, and the two review reports themselves (I did not open them; I worked from your description of the findings).

`git status --short` in `/tmp/review-t3` is empty. My helper files are in `/tmp/rv`, outside the repo.

## Author's response to the second narrow review

| Finding | Answer |
|---|---|
| N-A (Medium) | Fixed, checked by the author only: the wrapper also keeps what `util.format` makes of the same call. The reviewer's mutant (c1) now fails the test. |
| `console.dir` deeper than 12 levels; a separate `Console` on another stream | Not covered. |
