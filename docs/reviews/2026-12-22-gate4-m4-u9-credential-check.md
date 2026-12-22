# Gate 4 review: M4 unit U9, the check of credentials and the send's refused token

The report of an independent reviewer (a subagent that did not write the
code, working in a copy with no network), saved as it was handed back.
The author's response follows it.

---

Date 2026-12-22. Reviewed in `/tmp/review-check`; `git status --short` is empty at the end and the scratch directory outside the copy is removed.

**Verdict: no High finding.** Three Medium, six Low, six Notes. The code does what K6 to K9 say. The gaps are in what the tests and documents claim, and one is a guess about the real channel.

## What I ran

| Command | Result |
| --- | --- |
| `pnpm exec vitest run packages/channel-whatsapp packages/channel-mock packages/channel` | 3 files, 267 tests, all passed |
| `pnpm exec vitest run apps/mock-whatsapp/src/server.test.ts` | 1 file, 69 tests, all passed |
| 45 mutants, each against those four targets in one vitest process (336 tests), each restored | 40 killed, 5 survived (table below) |
| Scratch script outside the copy, Node v22.23.5, real `fetch`, local HTTP servers | Redirects, no answer, stalled bodies, resets (below) |
| `app.inject` against `createMockWhatsApp`, with `printRoutes()` | Route table and collisions (G9) |
| `pnpm exec biome check` on the four `src` directories | 15 files, clean |
| `pnpm -s run typecheck` | **Fails in this copy**: 289 lines, 112 of them TS2307 (modules not found in the linked layout), the rest implicit-`any` that follows from them. None names a file under review |

## What I did NOT check

- **Other implementers of `Channel`.** The typecheck is unusable here, so I could not confirm that every hand-built `Channel` still compiles now that `checkCredentials` is required. `apps/worker/src/worker.test.ts` and `apps/worker/src/disclosure.test.ts` mention `Channel` objects; I did not read them. The real typecheck must say.
- **The real channel.** No network; what Meta answers is the note's section 2, not tried.
- **Anything outside the four test targets.** No `make check`, no worker, API or e2e tests.
- **Slow-body behaviour past 5 s** on any Node but v22.23.5.
- **Lint for the whole repo** (`biome ci`); only the four directories.

## Findings

### G1. Medium. No test shows over HTTP that the check does not send the token on after a redirect
- E5 says "a redirect (not followed, the token not sent on)" and "against a stand-in server". STATUS claims E5 without exception.
- The check's redirect test (`whatsapp.test.ts:1176-1186`) uses a stub `fetch`. A stub cannot follow anything, so `expect(calls).toHaveLength(1)` cannot fail.
- Mutant C1 (`redirect: "follow"`) is killed by one assertion only, `init.redirect === "manual"` at `whatsapp.test.ts:1143`. That shows the option was passed, not that the token stays put.
- The send has the real test (`server.test.ts:446-471`); the check has none.
- The behaviour itself holds: my scratch run saw nothing arrive at the second server for 301, 302, 303, 307 and 308.
- **Fix:** copy `server.test.ts:446` for `channel.checkCredentials(FROM)` with a redirecting `GET /:version/:id`. Expect `indeterminate`/`redirected` and `seen` empty.

### G2. Medium. Nothing tests that the 5-second limit is the one applied, or that it covers a stalled body
- Mutant C5 (`AbortSignal.timeout(CHECK_TIMEOUT_MS * 10)`) survived. The tests check the constant is 5,000 (`:1206`) and that some `AbortSignal` is passed (`:1145`), never that the signal uses the constant.
- "No answer in time" is a stub throwing an error named `TimeoutError` (`:1193`). No test has a server that does not answer, as the send has at `server.test.ts:159`.
- A 200 whose body never ends is untested. It is the only path where a check could hang if the signal were dropped.
- The behaviour holds today (5,002 ms in each case, below).
- **Fix:** `vi.spyOn(AbortSignal, "timeout")` and expect it called with 5,000. Add one real-HTTP test in `server.test.ts` with headers 200 and a body that never ends, expecting `indeterminate` within about 5 s.

### G3. Medium, and a guess about the real channel. K8's "any other 4xx is rejected" may unverify a healthy tenant
- `check.ts:66-68` follows K8 exactly; this is a question for the note, not a code defect.
- My recollection, not verified here, is that the Graph API answers some throttling with HTTP 400 or 403 and an error code such as 4 or 80007, not 429. A 400 can also come from the deployment's own fault (an API version the channel has retired).
- Under K8 each is `rejected`, and K15 then empties `verified_at` and emails the tenant.
- Section 2 has no assumption that covers it: C3 is about a number the token cannot see.
- **Fix:** before the daily check is built, add an assumption to section 2 ("a 4xx other than 408/429 on reading a number is always about the token or the number"). Or narrow `rejected` to 401, 403, 404 and code 190, and make other 4xx `indeterminate`.

### G4. Low. The local refusals are `rejected`, and the documents say `rejected` means the channel answered
- `check.ts:29-35` returns `rejected` with `bad-sender` or `bad-credentials` and makes no call.
- `packages/channel/src/index.ts` ("`rejected`: the channel answered, and the answer is no"), `check.ts:16-17` and K8 all say otherwise; K8 lists neither code.
- **My view:** `rejected` is the right class. These values can never work, and `indeterminate` would be retried for ever. The harm is small because K5 refuses such values before a check, so only a corrupt stored row reaches here.
- If one does, K15 would write `channel.unverified` and the operator's alert would say "the channel refused this tenant's credentials", which would be false.
- **Fix:** say in K8 and in both doc comments that a value that cannot be sent is `rejected` without a call, and name the two codes.

### G5. Low. STATUS claims E5 whole; most of its rows are run against a stub, not a stand-in server
- Over HTTP (`server.test.ts:116-140`): ok, a wrong token, 404, 503, 429.
- Stub only: the redirect, 403 without 190, 408, 500, a body that is not JSON, another id, no answer in time.
- **Fix:** either reword E5 ("against a stubbed fetch, and over HTTP for …") or add the HTTP cases of G1 and G2.

### G6. Low. A stale comment in the interface's header
- `packages/channel/src/index.ts:8-9` still says "Still to come with the units that need them: … checking credentials."
- **Fix:** move it to the "Built so far" list.

### G7. Low. The contract test's title says "sending nothing" and asserts nothing about it
- `contract.ts`, last test: it checks `ok` and `rejected`/`token-rejected` only.
- It can fail (mutants C8, M1, M5 fail it), and it does hold both adapters to the check and to K9.
- It does not hold `indeterminate`, "never throws", or "sends nothing".
- **Fix:** drop the words from the title, or add an optional `sentCount()` to the subject and assert it is unchanged.

### G8. Low. One queue of injected failures serves sends and checks, and section 8 does not say what follows
- `server.ts`: both routes call `failures.shift()`. Section 8 says "as for sends" and no more.
- No test is flaky today, because nothing calls the check outside its own test.
- Once the API checks and the worker sends against one stand-in (e2e, the daily check), a check can eat a failure meant for a send, and the reverse.
- `/mock/fail-next` takes 400 to 599 only, so no HTTP test can make the stand-in answer a check with a redirect or a 200 for another id.
- **Fix:** say it in section 8; consider a `for: "send" | "check"` field when callers arrive.

### G9. Low. The new route changes what the stand-in answers on paths it did not mean to touch
Nothing is broken. `GET /`, `GET /mock/sent` (with and without a token) and every POST answer as before; Fastify prefers the static routes. Routes now:

```
/ (GET, HEAD)
├── mock/sent (GET, HEAD), mock/reset (POST), mock/fail-next (POST), mock/inbound (POST)
└── :version/:phoneNumberId (GET, HEAD)
    └── /messages (POST)
```

- `GET /mock/reset` and `GET /mock/fail-next` are now answered by the new handler: 404 with a Graph error body (code 2500) where Fastify's own 404 was before. They consume no injected failure, since the path check comes first.
- Fastify adds `HEAD /:version/:phoneNumberId` by itself. A HEAD with the token **consumes an injected failure** (I saw HEAD answer 500, then the GET answer 200).
- **Fix:** `exposeHeadRoute: false` on the route, or leave it and say so.

### G10. Low. Three behaviours of the stand-in's GET are untested
- W4: its 401 body's code 190. Section 8 states it; the adapter does not read a 401's body, so no test sees it.
- W6: the path's form check (version, digits). Not in section 8.
- W7: the order token → injected failure. No test makes a wrong-token check with a failure waiting.
- **Fix:** one raw-`fetch` test: wrong token with a failure queued gives 401 with `error.code` 190 and the failure still waiting; `GET /latest/1` and `GET /v27.0/abc` give 404.

### Notes
- **N1.** A check answered 400 with code 190 is `rejected`/`refused`; a send answered the same is `token-rejected` (`whatsapp.test.ts:1152` against `:820`). K8 allows it and the result is the same; C2 says "alike". An audit row's "what found it" would differ.
- **N2.** A 200 on a slow or stalled body is reported `bad-response`, not `timeout`, since `answerOf` swallows the abort. Both are `indeterminate`.
- **N3.** `await response.body?.cancel()` has no test (mutant C16 survived). I saw no effect that could be tested without counting sockets; it returns in 3 ms on a stalled 401 or 404.
- **N4.** `answerOf` and `INVALID_TOKEN_CODE` are exported from `send.ts` only. The package's `exports` map is `"."` → `src/index.ts`, which re-exports neither, so they are not public.
- **N5.** The mock channel answers an injected check before it looks at the token; the stand-in looks at the token first. Each matches its own send. The mock validates neither the number's form nor the token's.
- **N6.** `MockChannel.checks` keeps `from` with its token. `sent` already does; the file says it must never run in a deployment. Fine.

## What Node really does (v22.23.5, undici's `fetch`)

| Case | What happened |
| --- | --- |
| 301, 302, 303, 307, 308 with `redirect: "manual"` | The response has the **real status and type `basic`**, with `location` readable. It is not an opaque redirect with status 0. `checkCredentials` answers `indeterminate`/`redirected` in 1 to 3 ms; the second server saw **no request** |
| Status 0 | Did not occur. Had it, it would reach the last branch: `indeterminate`/`bad-response` |
| A server that never answers | `indeterminate`/`timeout` after 5,002 ms. The request it got was `GET /v27.0/100000000000002?fields=id` with the bearer |
| Headers 200, then the body stalls | `indeterminate`/`bad-response` after 5,002 ms. **It does not hang:** the signal aborts the body's read |
| 200 with a body that trickles for ever | `indeterminate`/`bad-response` after 5,001 ms |
| 401 or 404 with a stalled body | `rejected` (`token-rejected`, `refused`) in 3 ms; the body is not waited for |
| 200, right id, body over 64 KiB | `indeterminate`/`bad-response` |
| Connection reset; nothing listening; a base address that is not a URL | `indeterminate`/`network` |
| A `fetch` that returns a locked body (404) or a used body (200) | `rejected`/`refused`; `indeterminate`/`bad-response`. No throw |
| A `fetch` that throws a string holding the token | `indeterminate`/`network`; the token is not in the result |
| 304 | `indeterminate`/`redirected` |

I found no path that throws, short of a `fetch` that returns something that is not a `Response`. No returned code holds the token or the channel's words: every code is a literal.

## Mutants

| # | Mutant | Result | Failing tests |
| --- | --- | --- | --- |
| C1 | check: `redirect: "follow"` | killed | 1 |
| C2 | check: no Authorization header | killed | 2 |
| C3 | check: `?fields=id` removed | killed | 2 |
| C4 | `CHECK_TIMEOUT_MS` 50,000 | killed | 1 |
| C5 | signal built with ten times the constant | **survived** | G2 |
| C6 | 200 with any id → ok | killed | 3 |
| C7 | id compared through `String()` | killed | 2 |
| C8 | 401 → `refused` | killed | 3 |
| C9 | 404 and 410 → indeterminate | killed | 2 |
| C10 | 429 → rejected | killed | 1 |
| C11 | 408 → rejected | killed | 1 |
| C12 | 3xx → rejected | killed | 4 |
| C13 | 5xx → rejected | killed | 3 |
| C14 | a bad token makes a call | killed | 4 |
| C15 | a bad number id makes a call | killed | 4 |
| C16 | `body.cancel()` removed | **survived** | N3 |
| C17 | method POST | killed | 2 |
| C18 | any 2xx with the id → ok | killed | 1 |
| C19 | a timeout reported as `network` | killed | 1 |
| C20 | the error's message returned as the code | killed | 1 |
| C21 | 401 not classed | killed | 3 |
| S1 | send: 403 → `token-rejected` | killed | 2 |
| S2 | send: code 190 ignored | killed | 2 |
| S3 | send: 401 ignored | killed | 2 |
| S4 | send: 190 compared with `==` | killed | 1 |
| S5 | send: 190 looked at before 429, 5xx, 408 | killed | 3 |
| S6 | send: `token-rejected` retryable | killed | 6 |
| S7 | send: `token-rejected` may have arrived | killed | 6 |
| S8 | `INVALID_TOKEN_CODE` 191 | killed | 2 |
| S9 | send: 403 without 190 → `rejected` | killed | 2 |
| M1 | mock channel check: wrong token → ok | killed | 2 |
| M2 | mock channel send: wrong token → `not-authorised` | killed | 2 |
| M3 | mock: injected answer not cleared | killed | 1 |
| M4 | mock: checks not recorded | killed | 1 |
| M5 | mock: rejects as `refused` | killed | 2 |
| M6 | mock: injected answer ignored | killed | 1 |
| W1 | stand-in GET: no token check | killed | 2 |
| W2 | stand-in GET: ignores injected failures | killed | 1 |
| W3 | stand-in GET: another id in the body | killed | 2 |
| W4 | stand-in GET: 401 with code 100 | **survived** | G10 |
| W5 | stand-in GET: 403 for a wrong token | killed | 2 |
| W6 | stand-in GET: no check of the path's form | **survived** | G10 |
| W7 | stand-in GET: injected failure before the token | **survived** | G10 |
| W8 | stand-in POST: wrong token → 403 code 10 | killed | 2 |
| W9 | stand-in GET: failure read but not consumed | killed | 1 |

## What holds

- **K6:** the URL, GET, one header, no body, `redirect: "manual"`, 5 seconds whatever the send's limit; base and version come from options that `createWhatsAppChannel` validates.
- **K7 and K8:** every status class is as the note says and each is held by a test that can fail. The id is compared strictly as a string (a number or an array of it is not `ok`).
- **K9 and K18:** the order is 3xx → 2xx → 429 → 5xx/408 → 401 or code 190 → 403 → `meta-<code>`/`rejected`. Code 190 under 429, 500 or 408 changes nothing. A string `"190"` is not taken, which fits K9's "`code` is 190" and has a test row. `error_subcode` is ignored. A 200 that carries code 190 is `bad-response`, as before.
- `token-rejected` is not retryable and not `mayHaveArrived` (S6, S7).
- **Nothing else depends on a send's old `not-authorised`.** Every other use in `apps/`, `packages/`, `evals/` and `tools/` is the AI provider's code (`packages/ai`, `packages/core/src/conversation.ts:87`, the worker's disclosure and trace tests, `evals/src/score.test.ts`, migration 0009). Nothing outside the channel packages and the stand-in names `checkCredentials` or `token-rejected`, as the slice says.
- The stand-in's existing routes are all reachable; section 8 matches what was built, with the gaps of G8 and G10.
- The STATUS entry says what the code does, apart from G5.
- Test tokens are plainly synthetic (`synthetic-token`, `synthetic-local-only-token`, `synthetic-access-token`, `wrong`, `another`, `not-the-token`). No lint suppression in the four directories. The casts are one narrowing of `unknown` in `check.ts:54` and the tests' `as unknown as typeof fetch`, as the file already did.

---

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: the four test targets (339 tests), the
type check of the whole repository (which passes: every hand-built
`Channel` compiles), and `make check`.

| # | Answer |
| --- | --- |
| G1 | Fixed: a test over HTTP answers the check with each of 301, 302, 303, 307 and 308 towards a second server, which sees nothing. |
| G2 | Fixed: the call is seen to be given `AbortSignal.timeout(5000)`, and a test over HTTP sends headers and a body that never ends, with a send's limit of 60 seconds: the check is indeterminate after about five. |
| G3 | **Not settled, and said.** The note gains assumption C6 ("a 4xx other than 408 and 429 on reading a number is always about the token or the number"), marked as not known to hold, with the reviewer's alternative. Decisions row 74 gains it as an open point to settle before the daily check is built. Nothing acts on `rejected` yet. |
| G4 | Fixed in words: K8 and both comments say a value that cannot be sent is `rejected` with no call, and name the two codes. |
| G5 | Fixed: E5 says which rows are against a stubbed call and which over HTTP. |
| G6 | Fixed. |
| G7 | Fixed: the words are gone from the title. |
| G8 | Said in section 8 and in the stand-in's comment: one queue for sends and checks. No field to tell them apart yet. |
| G9 | Fixed: no HEAD route for the path; a test sees HEAD answered 404 and what was injected still waiting. `GET /mock/reset` and `GET /mock/fail-next` being answered by the new handler's 404 is left. |
| G10 | Fixed: one test over HTTP for the 401's code, the order of token and injected failure, and the path's form. |
| N1 to N6 | Read. Nothing changed. |
