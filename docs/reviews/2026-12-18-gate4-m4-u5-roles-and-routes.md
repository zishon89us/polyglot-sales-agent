# Gate 4 review: roles on every route and the route inventory (M4 unit U5)

Date: 2026-12-18. Reviewed: the unit's code commit (`fb25fc5`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database, with no
network. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Gate 4 review: M4 unit U5, roles on every route and the route inventory"

- **Date:** 2026-12-18
- **Commit reviewed:** `fb25fc5602248c6c2acb8095e6bd6294731293e5` (`git diff HEAD~1 HEAD`), in the copy at `/tmp/review-u5`.
- **Verdict:** no High finding. Two Medium, seven Low, five Notes. I found no request that reaches a handler under `/api/v1` without the note's checks in the note's order.

## What I ran, and the counts I saw

PostgreSQL answered on 127.0.0.1:5432. Each vitest file was run alone.

| Command | Result |
| --- | --- |
| `pnpm -s run typecheck` | exit 0 |
| `vitest run apps/api/src/guard.test.ts` | 38 passed (38) |
| `vitest run apps/api/src/session-limit.test.ts` | 9 passed (9) |
| `vitest run apps/api/src/inventory.test.ts` | 25 passed (25) |
| `vitest run apps/api/src/auth.test.ts` | 89 passed (89) |
| `vitest run tools/names-check.test.ts` | 20 passed (20) |
| `vitest run apps/api/src/webhook.test.ts` | 44 passed (44) |
| `vitest run apps/api/src/app.test.ts` | 57 passed (57) |

I also ran:
- Two temporary probe tests (since deleted): about 110 injected requests over path spellings and methods, 14 registration attempts, and one run over a real local socket for absolute-form URLs.
- 59 mutants, each restored with `git checkout`.
- A script of my own that counts the OpenAPI file's operations.

`git status --short` is empty at the end. Nothing was committed.

## What I did not check

- `make check`, the linters, the self-test, `pnpm run lint:openapi`, and the full test suite.
- api.md section 10's claim that the linter holds what the deleted structural check held (references resolve, names unique, no unused schema). I only read `redocly.yaml`, which extends `recommended-strict`.
- The behaviour of `HEAD~1` by running it. The comparison in F2 is by reading the old `auth.ts`.
- The limiter under real load or with several processes.
- The dashboard, the earlier design reviews, and `decisions-needed.md` row 71 beyond reading it.

## Findings

### F1. Medium. No test fails if the guard decides by the raw URL instead of the matched route

- **What is true today:** the code is right. The router decodes the path, and the guard keys on `request.routeOptions.url` (`guard.ts:266-268`). `GET /%61pi/v1/agent-things` and `GET http://x/api/v1/session` over a socket both answered 401, and no handler ran.
- **The gap:** mutant G28 makes `onRequest` skip the guard when the raw `request.url` does not start with `/api/v1/`. With it, an encoded spelling would reach an `agent` or `owner` handler with no check at all. It survived `guard.test.ts`, `auth.test.ts` and `inventory.test.ts`.
- **Same gap on `onSend`:** mutant G27 (decide `no-store` by raw URL only) survived `guard.test.ts` and `auth.test.ts`.
- **Why it matters:** I8 calls every route only by its literal path (`inventory.test.ts:266-267`). The note's claim that a route is held "called as it is served" is proved for one spelling.
- **Fix:** in `guard.test.ts`, call an `agent` and an `owner` route as `/%61pi/v1/...` and `/api/v1/%6Fwner-things`; expect 401 or 403, `no-store`, and `ran` empty. In I8, repeat each call with one percent-encoded letter in the path.

### F2. Medium. Requests the guard refuses are logged with `requestId: null`, and durations leave out the guard

- **Evidence:** `server.ts:82` installs the guard before the hook that sets the request's identifier and start time (`server.ts:109-111`). A hook that answers stops the later `onRequest` hooks. My probe's log line for an anonymous `GET /api/v1/agent-things` was `"requestId":null, "n":{"status":401,"durationMs":0}`; the next, allowed, request had a UUID.
- **Scope:** every 401, 403, 404, 429 and 503 the guard sends. For requests that pass, `durationMs` and the arrival timer (`server.ts:96-101`) start after the session lookup, so the lookup's database time is in neither.
- **Rule broken:** `docs/design/notes/m3-u6-traces.md:232` (L3) says the request's identifier is in the line "once for every request it answers".
- **Regression, by reading:** in `HEAD~1` the F1 hook was added in `registerAuth`, after the server's hooks, and the session was checked in the handler.
- **No test covers it:** the only assertion on `requestId` is `webhook.test.ts:835`, on webhook routes.
- **Fix:** register the identifier/start hook (and the timer) before `installGuard`'s `onRequest`, still before any route. Add a test that a guard-refused request's line carries a UUID.

### F3. Low. An unmatched path in another spelling skips G1, the guard's 404 and `no-store` (C12)

- **Evidence:** for a 404 the guard tests the raw `request.url` (`guard.ts:268`, `guard.ts:334`). On the test server with a scope's own not-found handler:
  - `DELETE /%61pi/v1/nothing` with no `Origin` answered 404 `{"from":"scope"}`, without `no-store`. The scope's handler ran.
  - `GET`, `DELETE /api/v1` and `/api/v1?x` did the same.
  - Over a socket, `DELETE http://x/api/v1/nothing` and `DELETE http://x/api/v1/session` answered the server's 404, not 403, without `no-store`.
- **Effect:** no route's code runs. But the note (section 2, C12) says a scope's own not-found handler "never runs there" and that G1 covers a path that matches no route; both are false for these spellings. A later unit's not-found handler with logic in it would be reachable unguarded.
- **Fix:** refuse `setNotFoundHandler` in any scope but the root, or decide by the decoded path with scheme and authority stripped. Otherwise state the limit in the note.

### F4. Low. G6 is not applied to a `public` route with a parameter

- **Evidence:** `guard.ts:287-289` returns before the G6 loop at `guard.ts:322`. In my probe, a `public` route `/api/v1/pub/:x` called with `not-a-uuid` ran its handler.
- **Against the note:** the G-table says G6 applies to "Every route with a parameter".
- **Effect today:** none; no such route exists, and I4 fixes the public list.
- **Fix:** move the G6 loop before the `public` return, or change the note's cell to "`agent` and `owner` routes".

### F5. Low. Nothing tests the limit, or sign-out's exemption, on the built API

- **Evidence:** mutants A01 (remove `neverLimited` from `auth.ts:393`) and A02 (add it to `GET /session`) both survived `auth.test.ts` and `inventory.test.ts`.
- **What is tested:** L9 only on a route the test makes (`guard.test.ts:98-105`). `sessionLimiter` and `sessionLimitNow` are used in no test that builds the real routes.
- **Also untested end to end:** L8, that the key is the session row's identifier, is held only by reading `guard.ts:313`.
- **Fix:** an `auth.test.ts` case with a `SessionLimiter` of limit 1: second `GET /session` is 429, then `POST /auth/sign-out` is 204. An inventory rule that `neverLimited` is on `POST /api/v1/auth/sign-out` alone.

### F6. Low. Sign-out's 429: the note, the test and the file disagree

- **The note's I5** says 401, 429 and 503 on every `agent` and `owner` route, "`signOut` without the 429".
- **The test** asks 429 of every non-public route with no exception (`inventory.test.ts:110`).
- **The file** lists 429 on `POST /api/v1/auth/sign-out` (my script: `204,400,401,403,429,503`).
- **The guard** never sends 429 there (`guard.ts:314`).
- So the file documents an answer that cannot happen, and the test does not implement I5 as written. O3 in the same note asks 429 of every signed-in operation, so the note contradicts itself.
- **Fix:** pick one. Either drop 429 from sign-out in the file and exempt it in I5 and O3, or strike the parenthesis in the note.

### F7. Low. `docs/design/api.md:461` says "the three public routes that change something"

- There are four under `/api/v1`: `signIn`, `requestPasswordReset`, `confirmPasswordReset`, `acceptInvitation` (`auth.ts:292, 439, 440, 444`; `inventory.test.ts:55-59`). The webhook's POST makes five in all.
- **Fix:** "four".

### F8. Low. `packages/core/src/names.ts:4` still names the deleted script

- The comment says the check reads "the OpenAPI file and the script that generates it". The script is deleted and `tools/names-check.ts` no longer reads it.
- Nothing else outside `docs/reviews/` and the note's own account of the retirement names `gen_openapi` or `check_openapi`.
- `docs/STATUS.md:109, 144` and `docs/adr/0002-*.md:43, 70` are older text, answered by the amendment.
- **Fix:** drop the clause.

### F9. Low. Two more surviving mutants show untested behaviour

- **L12** (`session-limit.ts`: run `#make` before the delete). With a full table, every request of an already-counted session would then evict another session's count. Survived `session-limit.test.ts`. Fix: a test with a full table of live sessions where one is counted again and all keep their counts.
- **G30** (drop `bodyLimit: BODY_LIMIT` at `guard.ts:358`). Survived `guard.test.ts` and `auth.test.ts`: no test sends a body between 16 KiB and the server's 64 KiB. The line moved in this commit; the gap is probably older.

### F10. Note. What the registration refusal does not cover

- **A later `onRoute` hook can change a role after the guard's hook.** My probe swapped `owner` to `public`: the route ran for anybody, while `dashboard.routes` still said `owner`. The request-time check (`guard.ts:282`) catches only a role that is none of the three. On the real build I8 would catch it, since the list holds the declared role. C10's test uses the same hook, so this is known. The note's "however registered" holds only for a missing role.
- **Constraints:** two routes with one method and path and different roles register (probe: host `a.example` public, otherwise owner). The inventory flags them as "served twice", so it fails closed.
- **Refused as claimed** (probe and C11): no role, a role of `admin` or `toString`, `/*`, `/files/*`, `/:a/:b`, `/api/:v/x`, `/api/v1:x`, `/api/v1(.*)`, `/api/v1`, a trailing slash, a scope's root by `"/"`.
- **Over-refused:** a scope's root by `""` is refused too, though only one spelling would be served. Harmless.
- **Listed and caught by I7:** per-route `exposeHeadRoute: true` and `app.all` both put HEAD in the list.

### F11. Note. Limiter edges

- `new SessionLimiter({ limit: 0, ... })` allows everything (`session-limit.ts:52`: `oldest === undefined` gives `allowed: true`). Verified by probe. Not reachable with the shipped 300.
- The clock is `Date.now` (`guard.ts:202`), which can step backwards; times then stay counted longer. Not tested. This is a guess about effect, not measured.
- When the table is full of live sessions, each new session costs a pass over all 10,000 entries (`session-limit.ts:74-79`) and resets the least recently counted session. This needs 10,000 sessions counted within a minute, and sign-in is limited per source; L6 states the reset.
- Mutant L05 (`Math.max(1,` to `0`) survived and is equivalent: a kept time is always newer than the window's start, so the ceiling is at least 1.
- I found no off-by-one. The 300th is allowed, the 301st refused; a request exactly 60,000 ms old is not counted; a refused request is not counted; `Retry-After` is from the oldest, rounded up. Mutants L01 to L04 and L06 were killed.

### F12. Note. Smaller observations

- G6 accepts lower-case hex only (`guard.ts:28`). An upper-case UUID is 404; the test asserts this (`guard.test.ts:403`), so it is deliberate. Clients must lower-case.
- `GET /api/v1/%zz` is answered 400 by `frameworkErrors`, without `no-store`. No hook runs there and the body holds nothing.
- O2 does not ask a signed-in GET operation to name the session cookie; `security: []` on one would pass. The note's O2 says the same, so the test matches the note.
- The inventory's `asFile` and `filled` match `:[A-Za-z]+` only. A parameter named `:thing_id` or `:id2` would fail I2, which is closed.
- A wildcard route under `/api/v1` needs no cross-tenant case (I6 looks for `:`). For `agent` and `owner`, G6 answers it 404 always.
- Casts: `role as Role` (`guard.ts:260`) is sound after `refusal`. `(request.params ?? {}) as Record<string, unknown>` and `request.url.split("?")[0] as string` are harmless. I found no cast hiding an error, and no dead code in the three new files.

### F13. Note. Privacy and timing

- The guard logs two lines only, each `event` plus `code` (`guard.ts:228, 284`). No session id, cookie, token, address or path. The fault test asserts the error's words are absent (`guard.test.ts:503-507`).
- An agent on an owner's route gets the same 403 for a valid body, an unreadable body, a 200 kB body, `text/xml`, a well-formed identifier and a malformed one (C2 test and my probe). The body is not read first.
- Someone not signed in can tell an existing path (401) from a missing one (404). The note's section 1 says so.
- 401 carries `Set-Cookie` only when a cookie was sent. That reveals nothing the caller does not know.

## Answers to the questions not covered above

- **Q1, reaching a handler unchecked:** I found no way.
  - `HEAD` on a GET route is 404 from the guard (`exposeHeadRoutes: false`, `server.ts:73`); `OPTIONS` is 404.
  - Trailing slash, double slash inside the prefix, wrong case, `;x=1`, `%3F`, `..%2f` and `%2e%2e` are all 404 with no handler run.
  - `?x=1` and `#f` match the route and are guarded.
  - A plugin with a prefix (`/api` plus `/v1/x`) is refused without a role.
  - Root hooks reach encapsulated scopes; C10 and the `auth.test.ts` F1 test register in their own scopes.
- **Q4, the `auth.ts` refactor:** apart from F2, I found no change in behaviour.
  - Mutant G21 (cookie not cleared) is killed by N1 and N2 in `auth.test.ts`.
  - Mutant G29 (lock timeout not `busy`) is killed by P7.
  - Mutant G19 (no dashboard origin) is killed by "with no dashboard address set".
  - The content-type parser and the after-answer work are moved text, unchanged.
  - Over a socket, `POST /webhooks/whatsapp` and `GET /healthz` answered 200 with no `Origin`, with signing in absent and with it attached with `origin: undefined`. Neither got `no-store`.
- **Q6, the inventory:**
  - The test calls `buildApi` with the option kinds `main.ts:53-70` passes, less `log` and `report`, which add no route. `main.ts` registers no route itself.
  - A route added in `main.ts` after `buildApi` would escape the test, but not the registration refusal or the guard.
  - My count of the file: 44 paths, 57 operations; 8 public, 30 agent, 19 owner. This matches `inventory.test.ts:329` and `api.md:43-44`.
  - Served: 11 routes, 8 public, 7 under `/api/v1`. I8's 9 calls are 6 non-GET plus 3 non-public plus 0 owner. Correct.
- **Q7, honesty of the documents:**
  - STATUS, the ADR 0008 amendment and api.md section 7 say the limit is per process and per session.
  - STATUS and api.md section 5 say no owner route exists yet.
  - The ADR 0002 amendment says no test holds body shapes.
  - The sentence ADR 0008's amendment quotes exists.
  - The false or stale statements I found are F6, F7 and F8.

## Mutants

59 mutants. "Killed by" names the test file that failed.

| # | Change | Result | Killed by |
| --- | --- | --- | --- |
| G01 | G6 never refuses | killed | guard.test.ts |
| G02 | G5 before G4 | killed | guard.test.ts |
| G03 | G4 before G3 | killed | guard.test.ts |
| G04 | G5 before G3 | killed | guard.test.ts |
| G05 | 404 before G1 on an unmatched path | killed | guard.test.ts, auth.test.ts |
| G06 | `underApi` without the slash | killed | guard.test.ts |
| G07 | `neverLimited` ignored | killed | guard.test.ts |
| G08 | `neverLimited` route not counted | killed | guard.test.ts |
| G09 | `no-store` header dropped | killed | guard.test.ts |
| G10 | refusal of a trailing slash dropped | killed | guard.test.ts |
| G11 | refusal of `/api/v1` itself dropped | killed | guard.test.ts |
| G12 | refusal of a wildcard outside dropped | killed | guard.test.ts |
| G13 | refusal of a parameter prefix outside dropped | killed | guard.test.ts |
| G14 | refusal of a scope's own root dropped | killed | guard.test.ts |
| G15 | role value not checked at registration | killed | guard.test.ts |
| G16 | G5 dropped | killed | guard.test.ts |
| G17 | request-time no-role check dropped | killed | guard.test.ts |
| G18 | no signing in: open instead of 503 | killed | guard.test.ts |
| G19 | G1 passes when no origin is configured | killed | guard.test.ts, auth.test.ts |
| G20 | G3 accepts any well-formed token | killed | guard.test.ts |
| G21 | ended session's cookie not cleared | killed | guard.test.ts, auth.test.ts |
| G22 | G6 checks the first parameter only | killed | guard.test.ts |
| G23 | count keyed by user | killed | guard.test.ts (survived auth.test.ts) |
| G24 | guard does not answer an unmatched path | killed | guard.test.ts |
| G25 | session looked up on a public route | killed | guard.test.ts |
| G26 | G6 accepts upper-case hex | killed | guard.test.ts |
| G27 | `onSend` decides by raw URL only | **survived** | guard.test.ts, auth.test.ts run |
| G28 | `onRequest` skips the guard unless the raw URL is under `/api/v1/` | **survived** | guard.test.ts, auth.test.ts, inventory.test.ts run |
| G29 | lock timeout not `busy` | killed | auth.test.ts (survived guard.test.ts) |
| G30 | 16 KiB body limit dropped | **survived** | guard.test.ts, auth.test.ts run |
| G31 | `Origin` compared by prefix | killed | auth.test.ts (survived guard.test.ts) |
| G32 | token's form not checked before comparing | killed | guard.test.ts, auth.test.ts |
| G33 | G2 skipped on GET | killed | guard.test.ts |
| L01 | window edge `>=` | killed | session-limit.test.ts |
| L02 | limit `<=` | killed | session-limit.test.ts |
| L03 | refused request counted | killed | session-limit.test.ts |
| L04 | `Retry-After` rounded down | killed | session-limit.test.ts |
| L05 | `Retry-After` may be 0 | **survived** (equivalent) | session-limit.test.ts run |
| L06 | `Retry-After` from the newest | killed | session-limit.test.ts (survived guard.test.ts) |
| L07 | eviction edge `<` | killed | session-limit.test.ts |
| L08 | no fallback eviction | killed | session-limit.test.ts |
| L09 | no sweep of finished sessions | killed | session-limit.test.ts |
| L10 | no move-to-last | killed | session-limit.test.ts |
| L11 | a refused request does not refresh its place | killed | session-limit.test.ts |
| L12 | eviction runs before the session's own entry is removed | **survived** | session-limit.test.ts run |
| I01 | "served twice" dropped | killed | inventory.test.ts |
| I02 | I5: public change needs no 403 | killed | inventory.test.ts |
| I03 | I6 dropped | killed | inventory.test.ts |
| I04 | O4 dropped | killed | inventory.test.ts |
| I05 | I4 "on the list and not served" dropped | killed | inventory.test.ts |
| I06 | I5: owner GET needs no 403 | killed | inventory.test.ts |
| I07 | O3: 404 for a path parameter dropped | killed | inventory.test.ts |
| I08 | O2: signed-in security unchecked | killed | inventory.test.ts |
| I09 | I3 dropped | killed | inventory.test.ts |
| I10 | I1 dropped | killed | inventory.test.ts |
| A01 | `auth.ts`: sign-out loses `neverLimited` | **survived** | auth.test.ts, inventory.test.ts run |
| A02 | `auth.ts`: `GET /session` gains `neverLimited` | **survived** | auth.test.ts, inventory.test.ts run |
| A03 | `auth.ts`: change-password declared `owner` | killed | inventory.test.ts |

**Survivors:** G27, G28, G30, L05 (equivalent), L12, A01, A02.

## What is sound, by evidence

- The order G1 to G6 is held by a test that fails on each of three swaps tried (G02, G03, G04) and on dropping G5 or G6 (G16, G01).
- All five registration refusals have a killing test (G10 to G15).
- The role is refused before the body is read: a 200 kB body and an `text/xml` body from an agent on an owner's route answered 403 `forbidden-role`; the same large body from an owner answered 400.
- The limiter's boundaries each have a killing test (L01 to L04, L06 to L11).
- Each of I1, I3, I4, I5, I6, I7, O2, O3 and O4 has a self-test that fails when the rule function is weakened (I01 to I10).
- The hard-coded 57, 9 and 8 are right by my own count.

---

## Author's response

No High finding, so no second review was asked for. **Every fix below
was checked by the author only:** by the tests named, and for six of
them by putting the reviewer's mutant back and seeing a test fail
(G27, G28, G30, L12, A01, and F4's missing check). A02 was not tried
again as a mutant; the new inventory rule's own test covers it.

| Finding | Response |
| --- | --- |
| F1 Medium | Fixed in the tests. `guard.test.ts` calls an owner's route in four other spellings (an encoded letter in the prefix, in the path, in the version with a query, and the absolute form) and an agent's with no cookie; I8 in `inventory.test.ts` repeats each call that needs a session with an encoded letter and looks for `no-store`. |
| F2 Medium | Fixed. `createApiServer` now installs the guard after the hooks that start the arrival timer and make the identifier, still before any route. A test reads the log lines of a 401 and a 403 from the guard: each has an identifier, and they differ. |
| F3 Low | Fixed in the code. For a request that matched no route the guard now reads the path as the router does (`unmatchedPath`: no scheme and host, no query, decoded), and takes `/api/v1` itself as its own. A test calls five such spellings with DELETE (403, G1) and GET (the guard's 404, `no-store`) and sees that the scope's own handler never ran. |
| F4 Low | Fixed in the code: G6 holds a public route too, after G1. Tested on a public route with an identifier made for the test. |
| F5 Low | Fixed. `auth.test.ts` builds the real routes with a limit of one: the second call of a session is 429 with `Retry-After`, the same user's other session is not touched (L8), and the refused session still signs out (L9). The served route now carries `neverLimited`, and the inventory fails unless it is on signing out alone. |
| F6 Low | Fixed, by the note's I5: 429 is removed from `signOut` in the file; the inventory asks no 429 of it and fails if the file lists one; the note's O3 now says the same. |
| F7 Low | Fixed: "four public routes under `/api/v1`". |
| F8 Low | Fixed: the clause is removed. |
| F9 Low | Fixed in the tests: a full table where a session already in it is counted again and every count is kept (L12); a body of exactly 16 KiB is taken and one byte more is 400 (G30). |
| F10 Note | Not changed. A later `onRoute` hook that rewrites a role is code in this repository, and on the real build I8 calls the route by its declared role and would fail. Recorded here as a limit of the registration refusal. |
| F11 Note | Not changed. A limit of zero is not reachable; the cost of a full table of live sessions is stated in L6. A clock that steps back is not handled and not tested. |
| F12, F13 Notes | Not changed. |

Still true after the fixes, and not hidden by them: no route for an
owner alone and none with an identifier exists in the API yet, so G5,
G6 and the cross-tenant rule are tested only on routes made for the
tests; the session limit is per process; no test holds the shape of a
body to the OpenAPI file.
