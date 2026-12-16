# Gate 4 review: signing in over HTTP (M4 unit U4, part two)

Date: 2026-12-16. Reviewed: the part's first commit (`aa14e91`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database, with no
network. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Gate 4 review: M4 U4 part two, signing in over HTTP"

**There is no High finding.** There are three Medium findings (one a latent forgery gap for later units, one a conditional enumeration path, one a shared-pool exposure judged by reading only) and a set of Low ones.

## What I ran

All in `/tmp/review-u4b`, one vitest run at a time. `git status --short` is empty at the end; scratch files and the mutant harness are deleted.

- Baseline: `auth.test.ts` 52 passed; `password.test.ts` 11 passed; `hash-gate.test.ts` 7 passed; `access.test.ts` 31 passed; `app.test.ts` 57 passed.
- Scratch probe 1 (pure functions, 4 tests):
  - `sourceOf` against a reference expansion over 300,000 generated strings, 23,195 of them valid addresses: 0 differences, 0 throws.
  - `HashGate` with 400+ interleaved runs, including synchronous throws and timeouts: peak concurrency 2, and both places were free afterwards.
  - scrypt parameter edge cases, `dashboardOrigin` with 26 inputs, `passwordFor`.
- Scratch probe 2 (8 tests, a server built as `auth.test.ts` builds it, using `inject`): methods and unknown paths without `Origin`, a route in a second scope, every refusal path's headers, 19 body and content-type variants, 9 cookie variants, 7 forgery-header variants, `X-Forwarded-For`.
- 47 mutant runs (table below).

## Findings

| ID | Sev | Where | What is wrong | Evidence | Suggested fix |
|---|---|---|---|---|---|
| R1 | Medium | `auth.ts:288-300`, `:437` | F1 is a hook inside the plugin scope, and `registerAuth` returns only `requireSession` (F2 and F3). A later unit's route in its own `register(..., {prefix: "/api/v1"})` gets no `Origin` check, no `no-store` and not the scope's error handler. Nothing is exploitable today, because only three routes exist. | Probe: `POST /api/v1/things` in a second scope, with cookie and token, answered 200 with no `Origin` and with `Origin: https://evil.example`; no `cache-control`. | Put the `Origin` check inside `requireSession`, or have `registerAuth` take a callback that registers later routes in its scope. Add a test that walks every `/api/v1` route. |
| R2 | Medium | `auth.ts:213-214`, `:368` | The dummy hash is made once, not awaited, and its failure is swallowed. If that one hash fails at start (64 MiB is the plausible cause), every unknown, locked or not-yet-accepted address answers 503 for the life of the process, while a known address with a wrong password answers 401. That is one-attempt enumeration, and it shows lock state. No log line says so. | Probe with a hasher whose first `hash` rejects: unknown address 503 `unavailable`; known address, wrong password, 401 `sign-in-failed`. | `await` the dummy in `registerAuth` so a failure stops startup, or remake it on failure. |
| R3 | Medium | `auth.ts:241`, `:346`; `main.ts:36` | `findSession`, which every signed-in request will need, uses the same two-connection pool as the unauthenticated source count. A 429 still costs a transaction, so one source flooding sign-in queues ahead of every dashboard request; the pool's connect wait is 2 s (`connect.ts:22`), after which they get 503. The note says the pool protects the webhook; it does not admit this. | By reading only; not load-tested. | Give session lookup its own connections, or say so in the note and ADR. |
| R4 | Low | `server.ts:115`; `auth.ts:292`, `:302` | Scope hooks do not run for unmatched routes. `POST`, `PUT`, `DELETE`, `PATCH` and `OPTIONS` on unknown or unbuilt paths without `Origin` answer 404, not 403, and carry no `Cache-Control`. `api.md` says "an answer under `/api/v1` carries `no-store`" and "every request … must carry an `Origin`". The 404 test always sends `Origin`, so it cannot see this. | Probe: 9 method and path pairs, all 404, `cache-control` absent. Matched routes are correct: `?x=1` and `%73ign-in` give 403. | A not-found handler in the scope, or correct the documents. |
| R5 | Low | `password.ts:65-72`, `:97` | A stored `$scrypt$ln=16,r=1,p=1$…` passes `parse`, but OpenSSL refuses it and `verify` rejects, so that row's sign-in answers 503 rather than 401. A stored value that fails `parse` runs no hash at all, so the answer comes back in a few ms instead of about 220. Both need a bad row, which no request can write. | Probe: `ERR_CRYPTO_INVALID_SCRYPT_PARAMS`; over HTTP 503 `unavailable`. Malformed stored value: 401, and the only hasher call was `verify` on a string that `password.test.ts` shows runs no scrypt. | Catch in `verify` and return false; fall back to the dummy when `parse` fails. |
| R6 | Low | `auth.ts:378-396` | "Exactly one hash" has more exceptions than the documents give. P6 computes the upgrade hash before `finishSignIn` judges; on `changed`, `finish()` computes it again, so A11 with P6 can run four hashes. The ADR amendment says "every other sign-in runs exactly one" and omits A11's two. | By reading; mutant x2 shows the tests do not count hashes here. | Compute the upgrade once; fix the amendment's sentence. |
| R7 | Low | `auth.ts:400-412` | After `finishSignIn` commits, a failure in step 6 or in `useSession` (a lock timeout, the database) answers 503 with no cookie. A live session row and a `sign-in.succeeded` audit entry remain, and the old session is not ended. For 55P03 the body is `busy`, which `api.md:103` says means "Nothing was changed". Not exploitable: the identifier never leaves the server. | By reading. | End the new session on failure, or qualify the document. |
| R8 | Low | `auth.ts:305-327` | The scope's error handler turns every unexpected error into 503 and logs nothing. The webhook reports its 503s. A database fault in sign-in leaves only the `request` line with a status. | By reading. | Log `errorCode(error)` there. |
| R9 | Low | `auth.ts:129-166`; `api.md:368` | One /64 is one source. A holder of a /48 or /56 (6to4 `2002::/16` included) is 65,536 or 256 sources, which the note's "four accounts per source" does not say. In the other direction, an address that cannot be read (for example `1.2.3.4:5678` in `X-Forwarded-For`) puts every client in the one `unknown` bucket of 20. | Probe: `2002:c000:201::1` and `2002:c000:201:1::1` give different sources. | State it in the ADR. Log once when `unknown` is used. |
| R10 | Low | tests | Untested behaviour: P7's 55P03 to `busy` (x11), the 16 KiB body limit (x24), "only for a match" in P6 (x2). | Mutants survived. | Add the three tests. |
| R11 | Note | `auth.ts:336` | `toLowerCase()` maps U+212A (Kelvin sign) to `k`, so an address typed with it passes `isStaffAddress` as the ASCII one. Harmless at sign-in, since the password is still needed. Check it again for the reset route in part three. | Probe: `true true`. | Refuse non-ASCII before lower-casing. |
| R12 | Note | `auth.ts:35`, `:226`, `:266` | Forty-three base64url characters carry 258 bits, so four cookie strings name one session, and likewise the forgery token. No security effect. | Probe: last character `E` changed to `F`, still 200. | None needed. |
| R13 | Note | `auth.ts:417` | Sign-out sent with `content-type: application/json` and no body answers 400. A fetch wrapper that always sets the type will hit it in U7. | Probe: 400 `malformed`. | Accept the empty body. |
| R14 | Note | `access.ts:108` | `dashboardOrigin` accepts `https://.`, `https://a..b`, `https://-a.com` and a trailing-dot host. Operator input only. | Probe. | Tighten the host rule if wanted. |
| R15 | Note | `app.ts:62`; `main.ts:38` | `/readyz` and the startup check do not touch `authCross`. It has the same URL and role as `cross`, so the risk is small. | By reading. | None needed. |
| R16 | Note | ADR 0008 amendment | It says the note "changed three things", then lists five. | Diff. | Fix the count. |

### What held, by question

1. **Uniformity.** Wrong password, unknown address, not yet accepted, locked, malformed stored hash and unknown address with a cookie gave identical status, body and headers (`cache-control: no-store`, no `Set-Cookie`, no `Retry-After`). The removed user's address is covered by the existing A6 test. The 422 depends only on the text sent. The logger keeps a fixed set of keys, so an address cannot reach a line.
2. **Hash and gate.**
   - The `$` anchor has no trailing-newline leniency in JavaScript; a hash plus `\n` is refused.
   - `maxmem` is enough for the accepted parameters, and `MOST` caps cost at the current parameters.
   - Gate accounting was right in every interleaving I drove. No starvation beyond what the note admits.
3. **Sessions and cookies.**
   - Attributes match ADR 0008.
   - The first cookie of the name wins; bad-then-good gives 401 and clears. `__Host-` stops a sibling domain setting it.
   - Quoted, upper-case-name and plain `session` cookies on https are refused.
   - The identifier is always `random()`, and only its SHA-256 is stored.
4. **Forgery.**
   - The hook runs before the body is parsed.
   - A doubled `Origin`, and a doubled, short, long or standard-base64 token, all give 403. `timingSafeEqual` cannot see unequal lengths, because the pattern fixes 32 bytes.
   - No GET changes state.
5. **Input.**
   - `text/plain`, form-encoded, a missing type, `__proto__`, `constructor`, extra keys and arrays give 400.
   - A non-string field, a NUL in the address, a lone surrogate and 1,025 bytes give 422. None of these is counted against the source.
   - Duplicate keys: the last one wins.
   - A stored address that fails `isStaffAddress` can never sign in (always 422); the note leaves that to U10.
6. **`request.ip`.** With `trustProxy: false`, `X-Forwarded-For` is ignored; the stored source was the socket address. With a list, a client can choose its source only if the list is too wide.
7. **Config.** The production guard for a missing or non-https address is in `app.test.ts`. Shutdown closes all three pools. Without `authCross`, no dashboard route is registered.

## Mutants

Killed by `auth.test.ts` unless another file is named.

| Mutant | Result | Killed by |
|---|---|---|
| a: missing `Origin` allowed | Killed | F1–F3 on signOut; F1 sign-in |
| b: allow when `origin` undefined | Killed | "with no dashboard address set" |
| c: no token check | Killed | F1–F3 on signOut |
| d: string compare for the token | Survived, as expected: functionally the same, and no test can see timing | — |
| e: verify the stored hash when locked | Killed | A3, A4 |
| f: no dummy for an unknown address | Killed | A2/A5/A6/A7; A5 |
| g: source count removed (two forms) | Killed | A8 (and A9) |
| h: count after the hash | Killed | A8, A9 |
| i: step 6 removed | Killed | A12 |
| j: reuse the presented identifier | Killed | A12; "identifier sent before sign-in" |
| k: no `HttpOnly`; no `SameSite`; no `Secure`; `session` on https | All four killed | A1, N1, N2/N5, signOut (and the http test for the first two) |
| l: no `Cache-Control` | Killed | A1, N4 |
| m: `MOST.ln` 20; no `$` | Killed | `password.test.ts`: "a cost above…"; "something after it" |
| m: `equals` for `timingSafeEqual` | Survived, as expected (timing only) | — |
| n: always prefer sign-in; no decrement; no splice | All three killed | `hash-gate.test.ts`: "in turn"; "failure frees" and "waits too long"; "waits too long" |
| o: no NFC; bytes measured before | Killed | `access.test.ts` (3 tests, then 1); also A14/A15 |
| p: no mapped branch; three groups | Killed | `sourceOf` table (3, then 9 with A8) |
| q: malformed cookie as "none" | Killed | N1 |
| r: no lower-casing | Killed | A14/A15 |
| Extra: clear cookie on sign-in 401; never upgrade; `Max-Age` idle; `Retry-After` 1; no A11 retry; `startsWith` origin; case and slash tolerant origin; sign-out leaves row; token not pattern-checked; no clearing on ended; step 6 same-tenant only; `needsRehash` ignores `p`; gate never alternates; mapped test on `g5` only | All killed | — |
| Extra x2: upgrade hash even when not matched | **Survived** | Test gap (R10) |
| Extra x11: 55P03 mapping removed | **Survived** | Test gap (R10) |
| Extra x24: body limit 1 MiB | **Survived** | Test gap (R10) |
| Extra: address added to the unknown-address log call | Survived, equivalent: the logger drops unknown keys | — |
| Extra: zone id not split | Survived, equivalent: `isIP` and `parseInt` tolerate it | — |

## What I did not check

- Real timing: no clock measurements of known against unknown addresses.
- R3 under load, and real proxy headers with a `trustedProxies` list.
- The 64 MiB hasher under memory pressure; only a simulated rejection.
- Browser behaviour for `__Host-` cookies and `Origin` on old browsers.
- `packages/db/src/signin.ts` beyond reading it as context.
- `tools/e2e.test.ts`, the worker's `email.ts` change, `traceability.md`, the OpenAPI file.
- Shutdown with requests waiting at the gate.
- `make check`, lint and type-check.
- Mutant (m) "raise `MOST.ln`" was run against `password.test.ts` only.

---

## Author's response

Written by the agent that wrote the code, on 2026-12-16. No High
finding, so no narrow review was asked for. **Every fix below was
checked by the author only**, by the tests named.

| ID | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed: the `Origin` check and `no-store` are hooks of the whole server, applied by the route a request matched (or by its path if it matched none), so a route of a later unit under `/api/v1` has them in whatever scope. `registerAuth` also returns its error handler for such a scope to set. Test: a route in a second scope |
| R2 | Medium | Fixed: the dummy is awaited in `registerAuth`; if it cannot be made, the server does not start. Test |
| R3 | Medium | Fixed: finding a request's session has a pool of its own (four connections), apart from the two for signing in. Said in the note and the ADR. Not load-tested |
| R4 | Low | Fixed with R1: a path under `/api/v1` that matches no route is held to the `Origin` check and carries `no-store`. Test, by four methods |
| R5 | Low | Fixed: `verify` never rejects, and a stored value that is not a hash of ours costs one hash at the current parameters. Tests |
| R6 | Low | Fixed: the new hash is made once; the ADR's sentence lists the exceptions |
| R7 | Low | Fixed: if anything fails after the session is made, it is ended again as far as that can be done; `api.md` says what `busy` leaves behind. **No test** drives a failure at that point |
| R8 | Low | Fixed: one line, `dashboard-unavailable`, with the error's code and none of its words. Test |
| R9 | Low | Said in the ADR's amendment. No log line for the shared source |
| R10 | Low | Fixed: the three tests |
| R11 | Note | Fixed: an address that is not ASCII is refused before it is put in lower case. Test |
| R12 | Note | Nothing done |
| R13 | Note | Fixed: a JSON type with no body is no body. Test |
| R14 | Note | Fixed: host labels may not be empty or start or end with a hyphen. Tests |
| R15 | Note | Nothing done |
| R16 | Note | Fixed |
