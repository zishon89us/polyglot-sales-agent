# Design note: roles on every route, and the route inventory (M4 unit U5)

Status: written by the agent on 2026-12-18, **before any code**, as the
plan asks for a rule about who may see what. Issue #399. Stories: US-D1
(2), US-D7 (2); NFR-S1, NFR-S8. Decisions: ADR 0008 (and its
amendments), ADR 0002; the API's design, section 5 (#115). Findings it
answers in part: #231 (S39, S44).

It builds on the note for signing in (`m4-u4-signing-in.md`), whose
checks F1 to F3 it puts in one place with two more.

## 1. What is honest to say first

- **This unit adds no route that an owner may call and an agent may
  not, and none that takes an identifier.** Those come with the units
  after it (U8 on). What is built here is the one place that will
  refuse them, with tests on routes made for the tests. So "an agent is
  refused each owner-only route" and "another tenant's resource is
  answered 404" are held, from this unit on, by a test that fails when
  such a route is added without its case (section 5), not yet by a real
  route.
- **The limit for one session is counted in the memory of one API
  process.** ADR 0008 puts the sign-in limits in the database so that
  they hold across processes; for this one that would be a write on
  every request, which the session's last use was made to avoid. With
  two API processes a session can make up to twice the figure, and a
  restart forgets the count. v1.0 runs one process. Decided by the
  agent; row 71 of `decisions-needed.md` asks the maintainer.
- **The OpenAPI file is not generated from the routes, and will not
  be.** ADR 0002 and the API's design said it would be from M2 on; it
  never was, because the routes check their bodies by hand to give the
  exact answers the design asks for, and hold no schemas to generate
  from. The file stays a description written beside the code (by the
  script that has made it since M1), and **a test holds it to the
  routes**: method, path, role and the answers each can give (section
  4). The test does not check the shape of a body. Decided by the
  agent; the same row asks the maintainer.
- **A path that matches no route is 404 for anybody,** signed in or
  not, so the answer tells a stranger which paths exist. They are in
  the OpenAPI file, which is public with the repository.
- **What an agent is shown of other people (row 68) is not settled
  here:** no route of this unit shows anybody but the signed-in user.

## 2. A role on every route

Every route under `/api/v1` declares one of three, in the route's own
options, as the OpenAPI file's `x-role` has it:

| Role | Who may call |
| --- | --- |
| `public` | Anybody. The seven routes of section 4's list, and no other |
| `agent` | Any signed-in user of the tenant, owner or agent |
| `owner` | A signed-in user whose role, read at this request, is owner |

- **A route under `/api/v1` with no declared role cannot be
  registered:** the server refuses it as it starts, so a forgotten
  declaration is a server that does not start, not an open route.
- A route outside `/api/v1` (the webhook, the two health routes)
  declares nothing and none of this applies to it.
- The role is the one on the user's row at this request (the note for
  signing in, N4): a user made an agent is refused the owner's routes
  from their next request.

## 3. One place, one order

The checks run before a request's body is read, in this order, for
every route under `/api/v1`. A route's own code starts after them and
is given the session.

| | Check | Applies to | Fails with |
| --- | --- | --- | --- |
| G1 | The `Origin` is the dashboard's (F1) | Every request that is not a GET, HEAD or OPTIONS, a path that matches no route included | 403 `csrf-failed` |
| G2 | A live session (F2; N1 to N6) | `agent` and `owner` routes | 401 `unauthenticated` |
| G3 | The session's forgery token (F3) | `agent` and `owner` routes, on a request that is not a GET, HEAD or OPTIONS | 403 `csrf-failed` |
| G4 | The session's count (section 6) | `agent` and `owner` routes | 429 `rate-limited`, `Retry-After` |
| G5 | The user is an owner | `owner` routes | 403 `forbidden-role` |

Then the route: 400 or 422 for its body, 404 for what is not in the
tenant.

- **G5 before the body and before any lookup:** an agent learns
  nothing from an owner's route, not whether a body would have been
  valid nor whether a resource exists.
- **G4 before G5:** a refused request is counted like any other.
- A `public` route has G1 only, and no session is looked up for it,
  cookie or not. (Sign-in reads the cookie itself, to end the session
  it replaces.)
- A route's code no longer asks for the session: it could forget to.
  `requireSession`, which U4 returned for that, is removed.

| | Case | Answer |
| --- | --- | --- |
| C1 | An owner on an `owner` route | The route runs |
| C2 | An agent on an `owner` route, with any body and any identifier | 403 `forbidden-role`; the route's code does not run |
| C3 | An agent on an `agent` route | The route runs |
| C4 | Nobody signed in, on an `agent` or `owner` route | 401 |
| C5 | An owner made an agent since signing in, on an `owner` route | 403 at the next request |
| C6 | A request that changes something, signed in, without the token, on an `owner` route as an agent | 403 `csrf-failed`: G3 comes before G5 |
| C7 | A `public` route with a live cookie | Runs as for anybody; the session is not used and not counted |
| C8 | A GET on an `owner` route as an agent | 403 `forbidden-role` |

## 4. The route inventory, and the OpenAPI file

One test builds the API as `main.ts` builds it and lists every route
it serves. It fails when:

| | Rule |
| --- | --- |
| I1 | A route under `/api/v1` has no declared role (also refused at start, section 2) |
| I2 | A route the API serves is not in the OpenAPI file, by method and path, a parameter `:name` being `{name}` there |
| I3 | Its role is not the file's `x-role` |
| I4 | **The `public` routes are not exactly this list** (NFR-S8): the two health routes, the webhook's two, `signIn`, `requestPasswordReset`, `confirmPasswordReset`, `acceptInvitation`. A new public route fails the test until it is added here with its reason. None of them creates an account: an account is made only by `ops` and, from U10, by an owner's invitation |
| I5 | The file does not list, for a route the API serves, the answers the checks of section 3 can give it: 401, 403, 429 and 503 on an `agent` or `owner` route; 403 on a `public` route under `/api/v1` that changes something |
| I6 | A route that takes an identifier in its path has no case in the table of section 5 |

The file may describe routes that are not built yet; the test says
nothing of those. HEAD routes that the server adds to each GET by
itself are not listed.

**How the file is made.** `docs/design/tools/gen_openapi.py` writes it,
as it has since M1; the changes of U4, made in the file by hand, are
put back into the script, and the file is the script's output again.
Its first line and the API's design stop saying that it is generated
from route schemas, or will be. Nothing in CI runs the script: a
change is made in the script and the file together, and this unit
checks by hand that they agree.

**What changes in the file (S44):** 429 and 503 on every `agent` and
`owner` operation, built or not, since G4 and a fault apply to each; no
400 and no 429 on the two health routes, which read nothing and count
nothing.

## 5. Another tenant's resource

The rule for every route that takes an identifier, from the unit that
adds the first: the row is read inside the session's tenant, under
row-level security, and **what is not there and what is another
tenant's are one answer, 404 `not-found`**, with the same body. No
route takes a tenant from the request.

The inventory test holds a table: each route with a parameter, and the
test that calls it as tenant A with an identifier of tenant B's. It is
empty in this unit; I6 fails when a route with a parameter is served
and has no row.

## 6. The limit for one session

| | Rule |
| --- | --- |
| L1 | Every request that passes G2 and G3 is counted for its session, a GET too, and one that G5 or the route then refuses |
| L2 | A request that finds 300 counted in the 60 seconds before it is 429 `rate-limited`, is not itself counted, and runs nothing |
| L3 | A request exactly 60 seconds old is no longer counted |
| L4 | `Retry-After` is the whole seconds, rounded up, until the oldest counted request is no longer counted |
| L5 | Sessions are counted apart: one user's two sessions have 300 each |
| L6 | The count is kept for at most 10,000 sessions; beyond that the one counted longest ago is forgotten first. A session's count is dropped a minute after its last request |
| L7 | The session's last use is still written by a request that is then refused 429: a session hammered past its limit does not go idle |

The figure is ADR 0008's, accepted with row 69. A page of the
dashboard that polls every few seconds is far under it.

## 7. Tests

Every row of the tables above has a test with its number in the name.
C and L rows use routes registered by the test, one of each role and
one that records whether its code ran. I rows are the inventory test
itself, with one case for each that changes a copy of what it reads
and expects it to fail.

## 8. What changes in other documents

- ADR 0002: an amendment, that the OpenAPI file is not generated from
  the routes, and what holds it to them.
- ADR 0008: an amendment, where the session's limit is counted.
- The API's design: "Method and sources", sections 5, 7 and 10 (S39).
- `decisions-needed.md`: row 71.

## 9. Not done here

- Any route for an owner alone, or with an identifier: U8 on.
- The shape of a body against the OpenAPI file.
- The dashboard as a proxy, and the address the API counts: U6.
