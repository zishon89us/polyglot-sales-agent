# Design review: roles on every route (M4 unit U5), before the code

Date: 2026-12-18. Reviewed: the note's first commit
(`docs/design/notes/m4-u5-roles-and-routes.md` as first written, before
any code). The reviewer was an independent agent that did not write the
note, reading a copy of the repository, with no network; it ran no
tests. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Design review: M4 U5, roles and routes"

**There is one High finding (D1).** It is a hole the note's wording permits, not one that exists in today's code.

## What I read
- The note and row 71 of `docs/decisions-needed.md`.
- `apps/api/src/auth.ts`, `app.ts`, `server.ts`, `webhook.ts`, the end of `main.ts`; `useSession` and `useLink` in `packages/db/src/signin.ts`.
- U4 note sections 6 and 9; ADR 0008 "Limits" and the 2026-12-16 amendment; `api.md` "Method and sources", sections 2, 5, 7, 10; plan U5 row and "### U5"; US-D1, US-D7, NFR-S1/S8.
- `gen_openapi.py`, `check_openapi.py`, `openapi.yaml`. I ran the script to `/tmp/u5rev/gen.yaml` and diffed it against the committed file.
- Fastify 5.12.8 source in `node_modules` (`lib/route.js`, `plugin-override.js`, `four-oh-four.js`, `request.js`).

## Findings

| ID | Sev | Where | What is wrong | Evidence | Suggested change |
|---|---|---|---|---|---|
| D1 | High | §2, §3, §7 | "A forgotten declaration is a server that does not start" holds only for routes registered after the hook, on scopes created after it. Nothing fails closed at request time, and C-tests use test-made routes, so no test shows a real route is gated. | Fastify copies hooks into a child scope when the scope is created (`plugin-override.js` line 47), runs `onRoute` from the registering instance's own list (`route.js` line 300), and binds lifecycle hooks from that list at `preReady` (line 396). `registerAuth` is called only when `authCross` is set (`app.ts` line 76). A later unit's scope registered before it, or with it absent, gets neither refusal nor G1–G5. | Install the `onRoute` refusal and the G hook in `createApiServer`, unconditionally, before any route. Make the G hook refuse a matched `/api/v1` route with no role. Have the inventory test call every served route: no cookie gives 401 on `agent`/`owner`, an agent gives 403 on `owner`, a non-GET without `Origin` gives 403. |
| D2 | Medium | §2 vs §4 I4 | "The seven routes of section 4's list": I4 lists eight (2 health, 2 webhook, 4 auth). Routes outside `/api/v1` "declare nothing", so I3 and I4 are undefined for them. | Script output: `'public': 8`. | Say eight. State that any served route outside `/api/v1` counts as `public` for I3/I4 and must be on the list, so `/api/v2/x` or `/internal/x` fails the test. |
| D3 | Medium | §6 L1, L5 | The limit does not bound a user, and a refused request is not free. One user can hold many sessions at 300 each. G2 runs before G4, so every 429 still costs `findSession` plus `useSession`. | Sign-in ends only the session of the cookie presented (`auth.ts` 536–544); 20 sign-ins per 15 minutes per source, kept alive, is about 80 sessions, or 24,000 requests a minute. `findSession` uses the four-connection `sessionCross` pool. Random well-formed cookies cost one lookup each with no limit at all. | State both in §1. Consider a per-user count too, or a cap on a user's live sessions. Reword L2's "runs nothing". |
| D4 | Medium | §3 G4 | `signOut` is an `agent` route, so a session at its limit cannot sign out. Someone hammering a stolen cookie keeps the owner from ending that session; signing in again is the only way out. | G4 applies to all `agent` routes; `openapi.yaml` has `signOut` as `agent`. | Exempt `signOut` from G4, or say so with the way out. |
| D5 | Medium | §5, I6 | I6 covers identifiers "in its path" only. Body and query identifiers escape it, and their answer (404 or 422) is unset. A non-UUID path value is also unset; passed to a uuid column it would throw and be answered 503. An I6 "row" proves a row exists, not that a test calls with tenant B's identifier. | `BookingInput` has `service_id` and `contact_id`; `CUR` has `cursor`. Both error handlers answer unknown errors 503. | Make each row an executable case the inventory test runs itself (B's id and a random id, same status and body). Cover body and query identifiers. Non-UUID gives 404 with no query. |
| D6 | Medium | §4 "How the file is made" | "Put back into the script" is not enumerated, and `op()`'s rules contradict the current file. | Diff: the script lacks 403 and 503 on the four public auth routes, 503 on the three agent ones, the `Busy` response, `Retry-After` on `TooManyRequests`, the `Forbidden` wording, the `TokenPassword` pattern and two descriptions. It adds 429 to both confirmations (`public` gives `{400, 429}`). | List these in the note. Change `op()`: no blanket 429 on public; 403 on public non-GET under `/api/v1`. |
| D7 | Medium | §4 "Nothing in CI runs the script" | A hand check once lets the file and script drift again, as in U4. Unbuilt operations are held by nothing: the test skips them, and S44's "built or not" rests on the script alone. | Makefile runs only `lint:openapi`; `check_openapi.py` is in neither the Makefile nor `package.json`. | Add to `check_openapi.py`: every non-public operation has 401, 403, 429, 503. Run it in `make check`. Either run the script to a temp file and diff in CI, or say plainly the script is retired. |
| D8 | Medium | §3 | Unsettled: how the session reaches a route; what a role declaration looks like; whose error handler answers a G2 database fault. | A hook's error goes to the route's scope handler (`route.js` 382–384). A scope without `errorHandler` gets the root one: `unavailable`, never `busy`, and the gate's HashGateBusy unmapped. `requireSession` has three callers and two test references. | Specify `config: { role }`, a decorated request property typed by role, and the dashboard error handler and JSON parser as one shared scope factory for later units. Name the `auth.ts` and test changes. |
| D9 | Low | §4 I5 | I5 demands 403 on a GET `agent` route, which no check can give. It omits 400 and 503 for public routes, though the scope handler gives both. Removing 400 from health is sound only per route: a path the router cannot decode is still 400 (`frameworkErrors`). | §3 table; `auth.ts` 399–428; `server.ts`. | Define I5 as "at least", or make it exact per role and method. |
| D10 | Low | §4 | "Lists every route it serves" names no mechanism. Fastify has no route-list API; method arrays and `server.all` need expanding; a `/` route under a prefix fires twice. The HEAD sentence is moot. | `exposeHeadRoutes: false` in `server.ts`. | Collect in the same `onRoute` hook and expose the list; assert no HEAD or OPTIONS route is served. |
| D11 | Low | §6 | Memory bound unstated: 10,000 × 300 timestamps × 8 bytes is about 24 MB. Also unstated: the key (session row id, not cookie), the clock (process, injectable; U4 uses the database's), and how "dropped after a minute" happens. Eviction only resets the evicted session's count, and needs 10,000 live sessions. | L6. | State them. Row 71 should say "N processes, N times", not "twice". |
| D12 | Low | §8 | Omits: U4 note and `auth.ts` header (both promise `requireSession`); the script's docstring ("retired") and the file's `info.description` (the claim is there, not on the "first line"); `api.md` section 7's "Not set" row. U4's "a test holds every GET route to changing nothing" is not carried over, though cookies are `SameSite=Lax`. | `openapi.yaml` lines 7–8; `gen_openapi.py` lines 1–6. | Add them. |
| D13 | Note | §1 | Missing limits: I3 holds two hand-written copies together, so both can be wrong, and `api.md` section 5's table is a third, unchecked. "None creates an account" is by reading (true: `useLink` only updates), not tested. | `signin.ts` 540–548. | Say so. |

Checked and sound: the G1–G5 order leaks nothing beyond what §1 admits. Trailing-slash, case and encoded variants match no route and get 404, since `underApi` keys on the matched pattern. Unauthenticated clients cannot create counters. L2–L4 and L7 are consistent. Both `check_openapi.py` rules still hold.

## What I did not check
- Fastify behaviour by execution; hook ordering is from reading source only.
- GitHub issues #231 and #399, the threat model, the dashboard app.
- `packages/db` row-level security policies beyond `withTenant` being used.
- Whether v1.0 really deploys one API process.
- No tests were run. One file was written outside the repository: `/tmp/u5rev/gen.yaml`.

---

## Author's response

Written by the agent that wrote the note, on 2026-12-18. Every answer
is a change to the note's text; there is no code yet. The High finding
was given a narrow second review (below). **The others were checked by
the author only.**

| ID | Severity | Response |
| --- | --- | --- |
| D1 | High | Fixed: section 2. The refusal at registration, the checks of section 3 and a refusal at each request of a route with no role are put on the server as it is made, before any route and whether or not signing in is set up; with signing in not set up, `agent` and `owner` routes answer 503. I8: the inventory test calls every served route |
| D2 | Medium | Fixed: eight; a route outside `/api/v1` counts as `public` (I3, I4) |
| D3 | Medium | Said in section 1, and L2 reworded. No cap on a user's sessions, and no count by user: not done |
| D4 | Medium | Fixed: `signOut` is counted and never refused by the count (G4, L9) |
| D5 | Medium | Fixed: section 5. A case is run by the inventory test itself, with tenant B's identifier and nobody's; G6 answers a malformed identifier 404 with no lookup; an identifier in a body or query is 422 |
| D6, D7 | Medium | Fixed otherwise: the script and its check are retired and deleted, the file is the one source, and what the check held is rules O1 to O4 of the inventory test, for every operation, built or not |
| D8 | Medium | Fixed: section 2 (`config: { role }`, `sessionOf(request)`, `dashboardRoutes`), section 3 (who answers a fault; `requireSession`'s three callers) |
| D9 | Low | Fixed: I5 is "at least", by role and method |
| D10 | Low | Fixed: the list is written by the hook that refuses; I7 |
| D11 | Low | Fixed: L6, L8; row 71 says N times |
| D12 | Low | Fixed: section 8 |
| D13 | Note | Said in sections 1 and 4 |

---

## The narrow second review, of D1 only

By a second independent agent, on the note after the changes above;
read only. As handed back, not edited.

# Narrow review: D1

**D1: fixed in the note.** I found no new High; six smaller findings below. Everything is from reading source; nothing was executed.

Evidence (Fastify 5.12.8):
- **Reach:** a child scope copies the parent's `onRoute` and `onRequest` lists when it is created (`hooks.js` `buildHooks`, `plugin-override.js`). Hooks put on the root in `createApiServer` therefore reach every later scope, at any prefix.
- **Registration:** `get/post/all/route` and method arrays all pass through `route()`, which runs `this[kHooks].onRoute` (`route.js`). The hook gets a method array once, so it must expand it.
- **Request time:** lifecycle hooks are bound at `preReady` from the scope's list, for routes and for the not-found context (`four-oh-four.js`).
- **Path variants:** `server.ts` sets no `caseSensitive`, `ignoreTrailingSlash` or `rewriteUrl`. Keyed on the matched route's config, a variant either hits the same gated context or is 404. Constraint routes still fire `onRoute`.
- **503 with signing in not set up:** sound. `main.ts` always sets it up, so only a dedicated test would exercise it (N6).

| ID | Sev | Where | What | Suggested change |
|---|---|---|---|---|
| N1 | Medium | §2 "A route outside `/api/v1`" | A pattern outside the prefix that serves paths under it (`/*`, `/:a/:b/x`, `/api/:v/x`) is exempt from every request-time check. Only I4, a test, catches it. | Refuse at registration any route outside `/api/v1` whose static part before the first `:` or `*` is a prefix of `/api/v1/`. Define "under" as `/api/v1` or `/api/v1/…`. |
| N2 | Medium | §1, §2 | A prefixed scope may set its own not-found handler. It fires no `onRoute`, has no role, is not in the list, and runs with G1 only. | Have the root hook answer 404 itself when `request.is404` under `/api/v1`. Say the no-role 503 skips `is404`, and that G1 on a 404 keys on the URL. |
| N3 | Medium | I8, §4 opening | The list comes from the hook with the same reach as the gate, so I8 cannot find a route both miss. The trailing-slash twin of a `/` route in a prefixed scope skips `onRoute` (`prefixing: true`); it is gated but unlisted. | Drop "nothing registered escapes it". Cross-check the list against `printRoutes()`, or forbid `/` routes in prefixed scopes. |
| N4 | Medium | §3 table | "In this order" with G6 above G5 contradicts "G6 comes last" and C2. | Move the G6 row below G5. |
| N5 | Medium | §5, §8 | 422 for a body or query identifier contradicts `api.md` §2 ("another tenant: 404") and US-D1 (2). §8 does not list §2. `listSlots` (required query `service_id`) lists neither 422 nor 404. | Record it as a decision, add §2 to §8, add 422 to `listSlots`. |
| N6 | Low | §2, §7 | The 503-when-not-set-up rule has no table row, so no test. | Add a C9 row. |

Sound as written:
- **G6 after G5:** leaks nothing; 401 and 403 come first.
- **`signOut` exemption:** it ends the session, so the count cannot grow. O3 makes it list a 429 it never gives, which is harmless.
- **Deleting the scripts:** feasible. `names-check.ts` already reads the five enums from the YAML (lines 187–191); lines 146 and 194–218 and their tests go. The link check skips reviews, and neither `Makefile` nor `package.json` names the scripts.
- **O1–O4:** no unplanned violation in the 57 operations.

Not checked:
- Any behaviour by execution.
- Every non-GET `security` block for `csrfToken`; I confirmed `signOut` only.
- find-my-way internals.
- The other Medium/Low answers.
- `decisions-needed.md` row 71.

### Author's response to the narrow review

**Checked by the author only.**

| ID | Severity | Response |
| --- | --- | --- |
| N1 | Medium | Fixed: section 2 defines "under `/api/v1`" and refuses three kinds of route at registration; case C11 |
| N2 | Medium | Fixed: the hook answers a path under `/api/v1` that matches nothing itself; case C12 |
| N3 | Medium | Fixed: the claim is dropped and its limit said (section 4); a route that is `/api/v1` itself or ends in a slash is refused at registration, so there is no second spelling |
| N4 | Medium | Fixed: the row is moved |
| N5 | Medium | Withdrawn: the 422 rule is taken out of this note; the API's design keeps its 404, and the unit that adds the first such route settles a field that names nothing |
| N6 | Low | Fixed: cases C9 and C10 |
