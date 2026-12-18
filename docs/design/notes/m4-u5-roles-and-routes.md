# Design note: roles on every route, and the route inventory (M4 unit U5)

Status: written by the agent on 2026-12-18, **before any code**, as the
plan asks for a rule about who may see what. Reviewed the same day
(`reviews/2026-12-18-design-m4-u5-roles-and-routes.md`: one High
finding and seven Medium, all answered in this text; a narrow second
review found the High one fixed and five new Medium, answered too). Issue #399. Stories: US-D1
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
  N API processes a session can make up to N times the figure, and a
  restart forgets the count. v1.0 runs one process.
- **The limit is for a session, not for a person, and a refused
  request is not free.** One user can hold several sessions (each
  sign-in from another browser makes one; a source may sign in 20 times
  in 15 minutes), each with its own 300. And a request refused 429 has
  already cost the session's lookup, as has a request with a made-up
  cookie, which nothing limits. Nothing here caps a user's sessions. Decided by the
  agent; row 71 of `decisions-needed.md` asks the maintainer.
- **The OpenAPI file is not generated from the routes, and will not
  be.** ADR 0002 and the API's design said it would be from M2 on; it
  never was, because the routes check their bodies by hand to give the
  exact answers the design asks for, and hold no schemas to generate
  from. **The file becomes the one written source,** edited by hand;
  the script that wrote it in the design phase is retired, since two
  sources had already drifted apart in U4. **A test holds the file to
  the routes**: method, path, role and the answers each can give
  (section 4). The test does not check the shape of a body, and it
  holds two hand-written things together, so both can be wrong in the
  same way; the role table of the API's design, section 5, is a third
  that nothing checks. Decided by the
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
| `public` | Anybody. The four routes of signing in that section 4's list names, and no other under `/api/v1` |
| `agent` | Any signed-in user of the tenant, owner or agent |
| `owner` | A signed-in user whose role, read at this request, is owner |

- **A route is declared as** `config: { role: "owner" }` in its
  options. Its code reads the session from the request
  (`sessionOf(request)`, which fails if there is none: on an `agent` or
  `owner` route there always is).
- **A route under `/api/v1` with no declared role fails closed, twice
  over.** The server refuses to register it, so a forgotten
  declaration is a server that does not start; **and, whatever was
  registered and however, a request that matches a route under
  `/api/v1` with no role is refused** (503 `unavailable`, and a log
  line) before its code runs.
- **Both, and the checks of section 3, are put on the server as it is
  made** (`createApiServer`), before any route and whether or not
  signing in is set up, because a hook added later does not reach a
  scope made earlier. If signing in is not set up (the API was built
  without its database for it), every `agent` and `owner` route
  answers 503: closed, not open.
- **"Under `/api/v1`" is decided by the route's own pattern:** it is
  `/api/v1/` and more. Three kinds of route are refused at
  registration, so that no path under `/api/v1` is served by a pattern
  that is not: one outside it with a `*`; one outside it whose fixed
  part, before its first parameter, is the beginning of `/api/v1/` (as
  `/:a/:b` and `/api/:v/x` are); and one that is `/api/v1` itself or
  ends in a slash, which the server would also serve under a second
  spelling that the list would not hold.
- **A path under `/api/v1` that matches no route** is answered by the
  same hook, 404 `not-found`, after G1 (by the request's path, since
  there is no pattern): a scope's own not-found handler never runs
  there.
- A route outside `/api/v1` (the webhook, the two health routes)
  declares nothing; none of the checks applies to it, and the
  inventory counts it as `public` (I4).
- The role is the one on the user's row at this request (the note for
  signing in, N4): a user made an agent is refused the owner's routes
  from their next request.
- **Later units register their routes through one function,**
  `dashboardRoutes(server, register)`, which gives a scope under
  `/api/v1` with the error handler (a full hash gate and a lock waited
  for too long are 503 `busy`) and the body parser (JSON or nothing)
  that signing in has. A route registered under `/api/v1` any other
  way is still held by everything above; it only lacks those two.

## 3. One place, one order

The checks run before a request's body is read, in this order, for
every route under `/api/v1`. A route's own code starts after them and
is given the session.

| | Check | Applies to | Fails with |
| --- | --- | --- | --- |
| G1 | The `Origin` is the dashboard's (F1) | Every request that is not a GET, HEAD or OPTIONS, a path that matches no route included | 403 `csrf-failed` |
| G2 | A live session (F2; N1 to N6) | `agent` and `owner` routes | 401 `unauthenticated` |
| G3 | The session's forgery token (F3) | `agent` and `owner` routes, on a request that is not a GET, HEAD or OPTIONS | 403 `csrf-failed` |
| G4 | The session's count (section 6) | `agent` and `owner` routes, **but not `signOut`** | 429 `rate-limited`, `Retry-After` |
| G5 | The user is an owner | `owner` routes | 403 `forbidden-role` |
| G6 | Each identifier in the path has the form of one | Every route with a parameter | 404 `not-found`, with no lookup |

Then the route: 400 or 422 for its body, 404 for what is not in the
tenant.

- **G5 before the body and before any lookup:** an agent learns
  nothing from an owner's route, not whether a body would have been
  valid nor whether a resource exists.
- **G4 before G5:** a refused request is counted like any other.
- **`signOut` is counted and never refused by the count:** a session
  somebody else is hammering can still be ended by its owner.
- A database fault in G2 is answered by the
  scope's error handler like any other fault of the route.
- A `public` route has G1 only, and no session is looked up for it,
  cookie or not. (Sign-in reads the cookie itself, to end the session
  it replaces.)
- A route's code no longer asks for the session: it could forget to.
  `requireSession`, which U4 returned for that, is removed; its three
  callers (`signOut`, `getSession`, `changePassword`) declare `agent`
  and read the session from the request.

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
| C9 | An `agent` or `owner` route on a server built without signing in | 503 `unavailable`; a `public` route runs |
| C10 | A request that matches a route under `/api/v1` with no role (put there past the refusal, as only a test can) | 503 `unavailable`, a log line; its code does not run |
| C11 | A route refused at registration: no role; `/*`; `/:a/:b`; `/api/:v/x`; `/api/v1`; `/api/v1/things/` | The server does not start |
| C12 | A path under `/api/v1` that matches nothing, in a scope with a not-found handler of its own | 404 `not-found` from the hook; without an `Origin`, on a request that changes something, 403 |

## 4. The route inventory, and the OpenAPI file

The server keeps a list of every route registered on it, written by
the hook that refuses an undeclared one. **The list and the checks
come from hooks with the same reach,** so I8 below cannot find a route
that both miss; what makes that set empty is where the hooks are put
(section 2), which the narrow review checked by reading the server's
source and no test proves. One test builds the API as `main.ts` builds it and reads
that list. It fails when:

| | Rule |
| --- | --- |
| I1 | A route under `/api/v1` has no declared role (also refused at start and at each request, section 2) |
| I2 | A route the API serves is not in the OpenAPI file, by method and path, a parameter `:name` being `{name}` there |
| I3 | Its role is not the file's `x-role`; a route outside `/api/v1` counts as `public` |
| I4 | **The `public` routes are not exactly these eight** (NFR-S8): the two health routes, the webhook's two, `signIn`, `requestPasswordReset`, `confirmPasswordReset`, `acceptInvitation`. A new public route, under `/api/v1` or anywhere else, fails the test until it is added here with its reason |
| I5 | The file does not list, for a route the API serves, at least the answers section 3 can give it: 401, 429 and 503 on every `agent` and `owner` route (`signOut` without the 429); 403 on one that is not a GET or is an `owner` route; 403 on a `public` route under `/api/v1` that is not a GET |
| I6 | A route with an identifier in its path has no case in the table of section 5 |
| I7 | A HEAD or OPTIONS route is served, or a route for every method at once |
| I8 | **Called as it is served, a route is not held:** each `agent` and `owner` route, called with no cookie, is not 401; each `owner` route, called by an agent, is not 403 `forbidden-role`; each route under `/api/v1` that is not a GET, called without an `Origin`, is not 403. The test calls every route in the list, so a route that some other way of registering left ungated fails here |

And, of the file alone, for every operation in it, built or not (what
the retired script's rules and its check held):

| | Rule |
| --- | --- |
| O1 | Every operation has `x-role`, one of the three |
| O2 | A `public` operation has an empty `security`; an `agent` or `owner` operation that is not a GET names the session cookie and the forgery token |
| O3 | An `agent` or `owner` operation lists 401, 403, 429 and 503 (`signOut` lists no 429: G4 never gives it one); one with a parameter in its path lists 404 |
| O4 | Neither health route lists 429 (S44). Each keeps its 400: the file's linter asks every operation for an answer in the 400s, and a request the server cannot read is answered 400 before any route |

**"None of the eight creates an account" is true by reading** (an
account is made only by `ops` and, from U10, by an owner's invitation;
accepting an invitation sets a password on a row that exists), and is
not what I4 tests: I4 tests that the list did not grow.

The file may describe routes that are not built yet; I1 to I8 say
nothing of those, O1 to O4 hold them.

**How the file is made, from now on.** By hand. In U4 four things were
changed in the file and not in the script (403 and 503 on the public
routes of signing in, 503 on its three signed-in routes, no 429 on the
two confirmations; the `Busy` answer; `Retry-After`; the token's
pattern), and the script's own rules would undo them. So
`docs/design/tools/gen_openapi.py` and its check are **retired and
deleted**; what its check held that the linter does not is O1 to O4.
The shared-names check, which read five lists of names out of the
script, reads them from the file.

**What changes in the file (S44):** 429 and 503 on every `agent` and
`owner` operation, built or not; no 429 on the two health routes and
on the webhook's check, which count nothing.

## 5. Another tenant's resource

The rule for every route that takes an identifier, from the unit that
adds the first: the row is read inside the session's tenant, under
row-level security, and **what is not there and what is another
tenant's are one answer, 404 `not-found`**, with the same body. No
route takes a tenant from the request.

- **A path identifier that has not the form of one (a UUID) is 404
  before anything is looked up** (G6), so that a malformed value never
  reaches the database as a fault.
- **An identifier in a body or a query** is not this unit's: the
  API's design, section 2, has 404 for another tenant's resource, and
  the unit that adds the first such route settles whether a field
  naming nothing is that 404 or a 422 naming the field. Either way,
  nothing and another tenant's are one answer.

The inventory test holds a table: for each route with a parameter, a
case **that the test itself runs**: called as tenant A with an
identifier of tenant B's, and with one that is nobody's, the status
and the body must be the same 404. The table is empty in this unit; I6
fails when a route with a parameter is served and has no case. G6 is
tested here on a route made for the test.

## 6. The limit for one session

| | Rule |
| --- | --- |
| L1 | Every request that passes G2 and G3 is counted for its session, a GET too, and one that G5 or the route then refuses |
| L2 | A request that finds 300 counted in the 60 seconds before it is 429 `rate-limited` and is not itself counted; its route does not run. It has already cost the session's lookup (section 1) |
| L3 | A request exactly 60 seconds old is no longer counted |
| L4 | `Retry-After` is the whole seconds, rounded up, until the oldest counted request is no longer counted |
| L5 | Sessions are counted apart: one user's two sessions have 300 each |
| L6 | The count is kept for at most 10,000 sessions, about 24 MB at the most (10,000 times 300 times of 8 bytes). A session whose newest counted request is a minute old is dropped when the table is next full; if none is, the one counted longest ago is forgotten, which only starts that session's count again |
| L8 | The key is the session row's identifier, not the cookie. The clock is the process's own, which a test can set; the session's lifetimes stay the database's |
| L9 | `signOut` is counted and not refused (G4) |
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
- The API's design: "Method and sources", sections 5, 7 (its "Not set"
  row for a session) and 10 (S39).
- The OpenAPI file's own description, which says it is generated.
- The note for signing in and the head of `auth.ts`, which promise
  `requireSession` to later units.
- `decisions-needed.md`: row 71.

The note for signing in says "a GET changes nothing but the session's
own bookkeeping, and a test holds every GET route to that". No test
can hold that for routes in general: it stays a rule for each unit
that adds a GET, and the cookie being `SameSite=Lax` is why it
matters.

## 9. Not done here

- Any route for an owner alone, or with an identifier: U8 on.
- The shape of a body against the OpenAPI file.
- The dashboard as a proxy, and the address the API counts: U6.
