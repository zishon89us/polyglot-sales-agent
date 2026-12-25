# Gate 4 review: M4 U10, third slice (the routes)

Reviewed in `/tmp/review-f`; `git status --short` is empty at the end.

## Part A

**Verdict: changes requested. One High (a claimed behaviour with no test that can fail), three Medium, five Low.** I found no way for an owner to learn of or act on another tenant, no route an agent or signed-out caller reaches, no address in a log line or problem, and no removed user who can still act.

### Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High (by the rubric's "claimed test cannot fail"; the effect is wording only) | `apps/worker/src/email.ts:317`, `:396`; `packages/db/src/staff.ts:229`; `packages/db/test/staff.test.ts:280`; `apps/worker/src/email.test.ts:759` | P19 as delivered is untested. The P19 test calls `invitationEmail` directly. No test runs the job for an agent, and L1 only asserts `role: "owner"`. The default `role = "owner"` lets a caller omit the role silently. | Mutant h2 (the handler calls `invitationEmail(…, link)` without the role): `email.test.ts` 83/83 pass. Mutant i (`issueLink` returns `role: "owner"` always): `staff.test.ts` 16/16 and `email.test.ts` 83/83 pass. Either one sends "to manage" to every agent. | Add a job-level test in `email.test.ts`: an invited agent's sent text says "to work with". Add an agent case to L1. Remove the default value of `role`. |
| G2 | Medium | `apps/api/src/users.ts:56`; `apps/api/src/users.test.ts:174` | `invitation_expires_at` is only ever seen as `null` in a request. V1's step "then with one once the link is made" is not tested at the route, and 5c does not list it as untested. | Mutant p (`invitation_expires_at: null` always): `users.test.ts` 24/24 pass. | In V1, set the token's `expires_at` (or run `issueLink`), then assert the list carries that ISO time. |
| G3 | Medium | `docs/design/notes/m4-u10-users-of-a-tenant.md` 5b and 5c; `users.test.ts:326` | 5b hands "cannot sign in or reset" to the routes' test. V10 checks the sign-in 401 only; no reset request is made for a removed user. | Read of V10 (lines 326 to 355). | Add the reset request to V10 (no job queued), or say in 5c that it is not tested. |
| G4 | Medium | `users.test.ts:198`; note 5c | 5c claims V2 as a request. The note's V2 has four addresses; the request test has three, with no address the other tenant removed. It compares status and body only, never headers. | Read of V2 (lines 198 to 226). | Add the fourth address. Compare `retry-after` and `content-type` too. Or narrow 5c's claim. |
| G5 | Low | `users.test.ts:439` | The log test drives no error path. It would not catch an address logged on a 503. | By hand the path is clean (see "Error path" below). | Add a case that makes the insert throw and asserts the lines hold no `@`. |
| G6 | Low | `users.test.ts:281` | "201, the same body" for a repeated invitation (P4) is not compared as a request. V9 checks only the status of the three. | Read of V9. | Compare the second 201's body with the first. |
| G7 | Low | `docs/design/api.md:408` | "422 naming `email` or `role`" leaves out `body`, which a key that is not taken names (5c says so; it is also what refuses a `now` field). | Probe: `{"role":"owner","now":"…"}` answers 422 with `field: "body"`. | Add "or `body` for a key that is not taken". |
| G8 | Low | `docs/requirements/traceability.md:37` | "an owner invites an agent, who is refused every owner's route": the refused agent is inserted directly by the test, not the invited one (5c admits this). | `users.test.ts:148`, `:415`. | Reword, or point to 5c. |
| G9 | Low | `apps/api/src/guard.ts:28` (background, U5's) | An identifier in capitals is 404, while the OpenAPI file's `format: uuid` allows it. | Probe: PATCH with the owner's own id upper-cased answers 404. | Say "lower case" in the parameter's description, or leave it. |

### Answers to the questions

1. **Routes against the note and the OpenAPI file.** They match.
   - Statuses, bodies, 201 for first and repeated, 204 with an empty body, the 409 codes, 422 with `errors[].field` and 429 with `Retry-After` all match.
   - The `User` schema matches `userBody`: four required fields, an optional nullable `invitation_expires_at`, and `additionalProperties: false`.
   - Every status the routes can answer is listed. 413 and 415 are folded to 400 by the error handler, and `Busy` documents both `busy` and `unavailable`.
2. **Another tenant.** Nothing differs.
   - Invitations of (a), (b) and (c) run the same statements. `users_one_address` covers only rows with a password, so the insert never meets another tenant's row.
   - PATCH and DELETE for another tenant's id, a removed user's and a random one each find no row under row-level security and answer the same 404.
   - Error path: a forced 23505 on the insert answered 503 `unavailable` with no `Retry-After`. The only lines logged were `dashboard-unavailable` with `code: "23505"` and the request line with status and duration; no address or error text. The G9 race of the earlier review arises only inside one's own tenant.
3. **`readUserInvite` and `readUserRole`.** The address rule is the same expression as `addressOf` in `auth.ts`, then `isStaffAddress`. No problem repeats the address. Probed through the route:

   | Body | Answer |
   | --- | --- |
   | `__proto__` or `constructor` key | 422, `field: "body"` |
   | `role` as an object or an array | 422, `field: "role"` |
   | `email` as an array, or with a trailing space | 422, `field: "email"` |
   | `null`, an array, no body | 400 `malformed` |
   | Not JSON | 400 `malformed` |
   | 17 KB, or `text/plain` | 400 `malformed` |
   | Exactly 16 KiB, valid | 201 |
4. **Session and role.**
   - A demoted owner is 403 on the next request (V12/V14).
   - Self-removal is 204 then 401. Nothing after the handler reads the session; `onSend` only sets `cache-control`.
   - An agent is 403 on each route.
   - A `now` field is 422, and the routes pass no time to the functions.
5. **P19.** `issueLink` reads `u.role` when the link is made, so a role changed between invitation and email gets the new role's wording. `invitationEmail` has one caller. The gap is G1.
6. **Tests.** See the mutants below.
7. **Documents.** G3, G4, G7 and G8. The `STATUS.md` entry and the OpenAPI operations are true of the code.

### Mutants

| Mutant | Result | Caught by |
| --- | --- | --- |
| a: `userBody` always sends `invitation_expires_at` | caught | V1, V13 |
| b: POST answers 200 | caught | V1, V2, V9 |
| c: `already-user` answers 201 | caught | V7 |
| d: PATCH maps `not-found` to 409 | caught | V15 |
| e: no lower-casing | caught | V1 |
| f: a key that is not taken is accepted | caught | V8 "a key that is not taken" |
| g: all four routes `role: "agent"` | caught | V16 "an agent is 403 on each", V12/V14, V13; inventory I1 to I7 and I8 |
| g1: only `GET /users` as `agent` | caught | V16, V13, V12/V14 |
| h: `invitationEmail` ignores the role | caught | P19 in `email.test.ts` |
| m: 429 without `Retry-After` | caught | V9 |
| o: the problem repeats the address | caught | eight V8 cases |
| **p: `invitation_expires_at` always null** | **survives** | G2 |
| **h2: the handler passes no role** | **survives** | G1 |
| **i: `issueLink` returns `owner` always** | **survives** | G1 |

### Not checked

- Typecheck (it does not work in this copy).
- Timing.
- The `Problem` schema's `errors[].allowed` against what is sent.
- The inventory test beyond its failing under mutant g.
- The `people.test.ts` V1 assertion and the L1 text beyond the role line.
- ADRs, the data model, and the U10 entries in `STATUS.md` other than the third slice's.
- The real G9 race; I simulated a thrown 23505 with a trigger instead.
- The session limiter's 429 on these routes.

## Part B

**Verdict: fixed.** The rewritten test holds the tenant's row `FOR UPDATE` from an administrator connection, starts both invitations, and polls `pg_stat_activity` until two `SELECT 1 FROM tenants…` queries wait on a lock. It asserts `waiting` is 2, commits, and expects one `invited` and one `limited`. With the code as it is, `packages/db/test/people.test.ts` passes 16/16. With the lock statement removed from `inviteUser`, that test fails (`expected +0 to be 2`, after about 3.5 s) and the other 15 pass. It fails at the "both are waiting" assertion, before the outcome assertion is reached; that is still a failure tied to the lock. The file is restored.

## Author's response

G1 was High; a narrow review checked its fix, and its report follows. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed: the worker's job is run for a person who is an agent and the sent text is read ("to work with"); W1 reads "to manage" for an owner; L1 has an agent's case; `invitationEmail`'s role has no default. Author's mutants: the reviewer's h2 (the handler passing "owner" always, since the role can no longer be left out) and i now fail those tests. |
| G2 | Fixed: V1 gives the invitation a link and reads its time in the list. Author's mutant p fails it. |
| G3 | Fixed: V10 asks for a reset for the removed user: 202, and no job. |
| G4 | Fixed: V2 has the fourth address, one the other tenant removed, and compares three headers with the bodies. |
| G5 | Fixed: the log test drives a write the database refuses: 503, and no address in the answer or in any line. |
| G6 | Fixed: V9 compares the bodies of the three 201s. |
| G7, G8 | Fixed in `api.md` and the traceability row. |
| G9 | Stated in the note's 5c; the guard is U5's and is not changed here. |

---

# Narrow review of G1's fix (part B of the review of the next pull request, by another reviewer)

**Verdict: fixed.** The test "P19, through the job…" (`apps/worker/src/email.test.ts:602`) sets the invited user's role to agent in the database, runs the worker's job and asserts the sent email's first line says "invited to work with". W1 now asserts "invited to manage" for an owner. "L1, for an agent…" (`packages/db/test/staff.test.ts:289`) asserts `issueLink` answers `role: "agent"`. `invitationEmail`'s `role` parameter has no default (`apps/worker/src/email.ts:313-318`). Baseline: 101 pass. Mutant 1 (the handler passes `"owner"`): 1 test fails, "P19, through the job…". Mutant 2 (`issueLink` returns `role: "owner" as const`): 2 tests fail, "P19, through the job…" and "L1, for an agent…". Both restored.
