# Design note: signing in (M4 unit U4)

Status: written by the agent on 2026-12-15, **before any code**, as the
plan asks for a rule about who is let in. Issue #394. Stories: US-D1
(1, 3, 4), US-D10 (2, 4); NFR-S6; threats T20 to T24. Decisions: ADR
0008 and its amendment of 2026-12-08 (the figures of decisions row 69,
accepted by the maintainer on 2026-12-15), ADR 0015. Findings it
answers in part: #156, #110 (the lockout's boundary), #101 (an expired
or used link), #231 (S39), #197.

This note does not repeat ADR 0008. It settles what the ADR left to
it: where things are counted, who may look across tenants before a
tenant is known, the exact boundaries, and the order of steps.

## 1. What is honest to say first

- **"The same time for a known and an unknown address" is tested as
  the same work, not by a clock.** Every sign-in that reaches the
  account step runs exactly one password hash (section 5), and a test
  counts the hashes. A known address also costs two short database
  transactions that an unknown one does not: a few milliseconds beside
  a hash of about 220. A clock in CI could not tell that apart from
  noise, so no test claims to.
- **A person who is locked out is not told so.** The answer is the one
  for a wrong password (the API's design, section 2). The page (U7)
  can only say "wrong address or password, or too many attempts".
- **One source can still lock four accounts in fifteen minutes, and
  anyone who knows an address can keep that account locked** (ADR
  0008; T22). A completed reset lifts a lock, which is the way out for
  the person.
- **The limits by source use a fixed window.** A source that times it
  can make up to 39 sign-in attempts in a little over fifteen minutes
  (20 at the end of one window, 19 at the start of the next) before it
  is held to the figure.
- **A source's address is stored as its SHA-256.** For IPv4 that can
  be undone by trying every address, so the rows are personal data all
  the same. They are deleted when their window is over and they are
  next met; rows of a source that never returns stay until a sweep,
  which is not built here.
- **Sessions that ended and are never presented again stay as rows**
  (holding a hash and two times, no more) until the same sweep. A
  user's own ended sessions are deleted at their next sign-in.
- **A session can end up to one minute early.** Its last use is written
  at most once a minute, to spare a write on every request.
- **The limit of 300 requests a minute for one session is not here:**
  the plan gives a 429 on a signed-in route to U5.

## 2. Parts

| Part | What | Review |
| --- | --- | --- |
| This note | The rules and their cases | Reviewed before code |
| One | Migration 0022; the database package's functions for sections 3, 4, 6, 7 and 8 | Gate 4 |
| Two | The API: hashing and its queue, sign-in, sign-out, the session on every request, the forgery checks (sections 5, 6, 9) | Gate 4 |
| Three | Accepting an invitation, the reset, a changed password (sections 7, 8); the documents ADR 0008 left out of step | Gate 4 |

## 3. Looking across tenants before a tenant is known

Three requests arrive with no tenant: a sign-in or reset request (an
address), any request with a cookie (a session identifier), and an
invitation's or reset's confirmation (a token). One address signs in to
one tenant (migration 0021), so each of the three names at most one
row.

**The cross-tenant role, which `apps/api` already holds for the
webhook, is granted three narrow reads, and no more:**

| Table | Columns `psa_cross` may read | To find |
| --- | --- | --- |
| `users` | `id`, `tenant_id`, `email`, `removed_at` | The tenant and user of an address |
| `user_sessions` | `id`, `tenant_id`, `session_id_hash` | The tenant of a cookie |
| `auth_tokens` | `id`, `tenant_id`, `token_hash` | The tenant of a link |

Everything else is read and written by the application's role inside
that tenant, under row-level security, as all tenant data is. The
cross-tenant role cannot read a password hash, a forgery token, whose a
session is, or whether a link was used. **The worker holds the same
role and so gains the same three reads;** it could already read every
contact.

The tenant of a request is the session row's and nothing else's
(US-D1, 2): no route in this unit takes a tenant from the request.

## 4. Where failures and limits are counted (migration 0022)

**`sign_in_state`**, one row for a user, inside the tenant (row-level
security as `users`): `user_id` (key), `tenant_id`, `failures` (at most
five times, oldest first), `locked_until`. Made at a user's first
failure. Removed with the user's password at removal.

**`source_limits`**, outside any tenant, for the cross-tenant role
only: `kind` (`sign-in` or `reset-request`), `source` (32 bytes),
`window_start`, `count`; one row for a kind and a source. One
statement counts an attempt: it inserts the row, or starts a new
window if the old one is over, or adds one, and returns the count, so
two requests at once cannot both be the twentieth.

A source is the client's address as `apps/api` works it out for the
webhook (ADR 0008): an IPv4 address whole, an IPv6 address by its
first 64 bits; a request whose address cannot be worked out counts
against one shared source.

### The lockout (US-D1, 3; NFR-S6; #110)

| | Rule |
| --- | --- |
| K1 | A **failure** is a wrong password for a user who is not removed, has a password and is not locked. Nothing else is counted: not an unknown address, not an attempt while locked, not an attempt on an account that has no password yet |
| K2 | A failure at time *t* is kept with the earlier failures less than 15 minutes before *t*; older ones are dropped. One exactly 15 minutes earlier is dropped |
| K3 | When five are kept, the account is locked until *t* + 15 minutes, counted **from the fifth failure**, and the list is emptied |
| K4 | While locked (now before `locked_until`), every attempt is refused, **the right password too**; it is not counted and does not extend the lock. At exactly `locked_until` the account is open |
| K5 | A successful sign-in empties the list |
| K6 | A completed reset empties the list and lifts a lock |
| K7 | A wrong current password at `changePassword` is a failure like any other, and that route is refused while the account is locked. The session it came with is not ended |
| K8 | Two failures at the same moment are taken one after the other (the row is held), so five at once lock and none is lost |

So the sixth attempt of US-D1, 3 is refused because the fifth failure
locked the account; attempts during a lock do not restart it.

### The limits by source

| | Rule |
| --- | --- |
| S1 | Every sign-in request whose body is well formed counts, **a successful one too**. The 21st in a window is answered 429 `rate-limited` with `Retry-After`, the seconds to the window's end. Checked before any lookup or hash |
| S2 | Reset requests: the same with 5 in an hour; the sixth is 429 |
| S3 | A window starts at a source's first counted request and lasts 15 minutes (an hour); the first request at or after its end starts a new one |
| S4 | A request over the limit does not lengthen the window |
| S5 | Reset emails to one address: a request for a user who has three reset rows written in the last hour writes nothing and sends nothing, and is answered as every other (section 8) |

## 5. Passwords and the hash

As ADR 0008 has it. What it left open:

| | Rule |
| --- | --- |
| P1 | A password being **set** is normalised to NFC; under 12 code points, or over 1,024 bytes, is 422 naming the field. At **sign-in** only the 1,024 bytes are checked (422, the same for every address); a short one is hashed like any other |
| P2 | An address at sign-in or in a reset request is put in lower case. One that is not a string or is over 254 bytes is 422. One that is no user's, or not an address at all, takes the unknown-address path |
| P3 | Every sign-in that passes S1 and P1 runs **exactly one hash**: against the user's, or against a dummy made at start with the current parameters when there is no user, no password, or a lock (read before the hash) |
| P4 | Hashes go through one queue for the process: two at once, eight waiting, none longer than five seconds; beyond that 503 `busy` with `Retry-After: 5`. Nothing is counted against the account or written for a request turned away here |
| P5 | No database transaction is open while a hash runs. What was read before it is checked again after it (section 6, step 5) |
| P6 | A stored hash with weaker parameters than the current ones is replaced at a successful sign-in, in the same transaction as the session |

## 6. Signing in, the session, signing out

### Steps of `signIn`

1. The forgery check for a public route (section 9). The body: 400 or 422.
2. The limit by source (S1): 429.
3. Across tenants: the user of the address. None, or removed: go to 4
   with the dummy.
4. Inside the tenant: read the password hash and `locked_until`. Then
   one hash (P3, P4), with no transaction open.
5. Inside the tenant, holding the user's row and then `sign_in_state`:
   read both again.
   - Locked now: refused (K4).
   - The stored hash is not the one that was checked (a password was
     set meanwhile): refused, not counted.
   - The hash did not match: a failure (K1 to K3), written to the
     audit log; the fifth also writes the lockout.
   - It matched: the list is emptied; the user's ended sessions are
     deleted; **a new session is made** (32 random bytes for the
     identifier and 32 for the forgery token; the row holds the
     identifier's SHA-256); the audit log gets the sign-in. If the
     request came with a session cookie of the same user, that session
     is deleted: one browser does not keep two.
6. Every refusal from 3 to 5 is the same answer: 401 `sign-in-failed`,
   the same body, no cookie set or cleared.

| | Case | Answer | Hashes | Counted | Audit |
| --- | --- | --- | --- | --- | --- |
| A1 | Right password | 200, cookie, the session's body | 1 | Source | `sign-in.succeeded` |
| A2 | Wrong password, first to fourth in the window | 401 | 1 | Source; a failure | `sign-in.failed` |
| A3 | Wrong password, the fifth | 401 | 1 | Source; locks | `sign-in.failed`, `sign-in.locked` |
| A4 | Any password while locked | 401 | 1 (dummy) | Source | Nothing (ADR 0008) |
| A5 | Unknown address, or not an address | 401 | 1 (dummy) | Source | Nothing; a log line without the address |
| A6 | A removed user's old address | 401 | 1 (dummy) | Source | Nothing |
| A7 | Invited, no password yet | 401 | 1 (dummy) | Source | Nothing |
| A8 | The 21st request of a source | 429 | 0 | — | Nothing |
| A9 | The queue is full | 503 | 0 | Source | Nothing |
| A10 | The user is removed between steps 4 and 5 | 401 | 1 | Source | Nothing: the session's trigger refuses (migration 0021) |
| A11 | The password is changed between steps 4 and 5 | 401 | 1 | Source | Nothing |
| A12 | Right password, sent with a live cookie of the same user | 200, a new cookie; the old session is gone | 1 | Source | `sign-in.succeeded` |

### The session on every request

The cookie's value is the identifier as 43 characters. Anything else in
the cookie is no session.

| | Case | Result |
| --- | --- | --- |
| N1 | No cookie, a malformed one, or one whose hash is no row's | 401 `unauthenticated` |
| N2 | The row's last use is 60 minutes ago or more | The row is deleted; 401; the cookie is cleared |
| N3 | The row was made 12 hours ago or more | The same |
| N4 | A live row | The request runs as that user, in the row's tenant, with the role read from `users` **at this request** (a changed role holds from the next request) |
| N5 | A live row whose last use was written 60 seconds ago or more | As N4, and the last use is written |
| N6 | The user was removed | No row is left: removal ends sessions (migration 0021). 401 |

`getSession` answers the user's identifier, address and role, the
tenant's identifier and name, and the forgery token. `signOut` deletes
the row, clears the cookie, writes `sign-out`, and answers 204; a
second `signOut` with the same cookie is 401.

**The cookie** is as ADR 0008 has it, with `Max-Age` of 12 hours.
`apps/api` reads `PSA_DASHBOARD_URL` (as the worker does since U3): an
`https` address gives `__Host-session` with `Secure`; an `http` one,
which production refuses at start, gives `session` without it.

## 7. Accepting an invitation; confirming a reset

Both take a token and a new password in the body. One path for both:

1. The forgery check for a public route. The body: the token is 43
   characters of the link's alphabet, the password as P1; else 422.
2. Across tenants: the row whose hash is the token's SHA-256. None:
   410.
3. Inside the tenant: the row is of this route's kind, not used, not
   past its time, and its user is not removed; else 410. **No hash is
   made for a link that fails here,** so a made-up token costs no
   memory.
4. One hash of the new password (P4), no transaction open.
5. Inside the tenant, holding **the user's row first and the link's
   second** (as a removal takes them): check 3 again, then store the
   hash and mark the link used.
   - An invitation: `user.invitation-accepted`. **The person is not
     signed in by this;** they sign in next, so that one path makes
     sessions.
   - A reset: every session of the user is ended, their other unused
     resets are deleted, the lockout is lifted (K6);
     `password.reset-completed`.

| | Case | Answer |
| --- | --- | --- |
| T1 | A valid invitation, a password of 12 characters | 204; the account has a password |
| T2 | A password of 11 characters, or over 1,024 bytes | 422; the link is not used |
| T3 | Unknown token; a used link; one past its time; a reset's token at the invitation's route or the other way | 410 `link-invalid`, one body for all (#101) |
| T4 | A link used a second time, also at the same moment as the first | One 204, one 410 |
| T5 | A link whose time ends exactly now | 410 |
| T6 | The user was removed | 410 |
| T7 | A valid reset | 204; all sessions ended; other resets gone; lock lifted |
| T8 | An invitation that was replaced by a newer one (U3) | 410: its row is gone |

## 8. Asking for a reset; changing a password

**`requestPasswordReset`** (US-D10, 4; ADR 0008):

1. The forgery check; the body (P2); the limit by source (S2).
2. **The answer, 202, is sent.** Everything after it happens in the
   same process with the request already answered.
3. Across tenants: the user of the address. None, removed, or with no
   password (invited, not yet accepted: the invitation is their link):
   nothing more.
4. Inside the tenant, holding the user's row: S5; else a reset row with
   no token, the job `reset-email` and `password.reset-requested`, in
   one transaction.
5. The worker's job is the invitation's (U3) with another lifetime and
   another page: it makes the token, stores its hash for **one hour
   from the moment it is stored**, and emails
   `<PSA_DASHBOARD_URL>/reset#<token>`. A new reset does not end an
   earlier one (ADR 0008).

| | Case | Answer | Written |
| --- | --- | --- | --- |
| Q1 | A user with a password | 202 | A row, a job, the audit entry |
| Q2 | Unknown, removed, or not an address | 202, the same body | Nothing |
| Q3 | Invited, no password | 202 | Nothing |
| Q4 | The fourth request for one user within an hour | 202 | Nothing |
| Q5 | The sixth request of a source within an hour | 429 | Nothing |
| Q6 | The process stops after the answer | 202 | Perhaps nothing: the person asks again (ADR 0008) |
| Q7 | A locked account | 202 | As Q1: the reset is the way out |

**`changePassword`**: a session and both forgery checks; the current
and the new password. The new one as P1 (422). One hash to check the
current one; wrong, or the account locked: 422 naming
`current_password`, and K7. Right: one more hash; then, holding the
user's row, the new hash is stored, **the user's other sessions are
ended and this one kept**, their unused resets are deleted, and
`password.changed` is written.

## 9. Forgery protection

On every request to `/api/v1` that is not a GET, HEAD or OPTIONS, in
this order:

| | Check | Fails with |
| --- | --- | --- |
| F1 | The `Origin` header is exactly the configured dashboard address. Missing, `null`, another scheme, host or port, or a trailing slash: refused | 403 `csrf-failed` |
| F2 | On a route that needs a session: the session (section 6) | 401 `unauthenticated` |
| F3 | On a route that needs a session: `X-CSRF-Token` equals the session's token, compared in constant time. Missing or wrong: refused | 403 `csrf-failed` |

The three public routes that change state (sign-in, the two
confirmations) and the reset request have F1 only (S39). A GET changes
nothing in this unit, and a test holds every route to that.

## 10. The audit log

In the tenant's log, the user as subject, and as actor when they are
signed in: `sign-in.succeeded`, `sign-in.failed`, `sign-in.locked`,
`sign-out`, `password.reset-requested`, `password.reset-completed`,
`password.changed`, `user.invitation-accepted`. No entry holds a
password, a token, a session identifier, an address or a source (ADR
0008). Each is written in the transaction of what it records.

## 11. Tests

Every row of the tables above has a test with its number in the name:
K, S, T and Q rows against PostgreSQL in the database package (part
one) and again through the API where the answer is the point; A, N, F
and P rows at the API (parts two and three) with a hash function that
counts its calls and a clock the test moves. Also: no route takes a
tenant from a request; the cross-tenant role cannot read a column
outside section 3's table; a session identifier sent before sign-in is
never the one in use after it.

## 12. Not done here

- The pages: U7. Roles on routes, the route inventory, and the limit
  for one session: U5. The dashboard as a proxy and the address the
  API counts: U6.
- A sweep of ended sessions and of old `source_limits` rows.
- A second factor (#166). Revoking a pending invitation (#101): U10.
- Telling a locked person that they are locked.
