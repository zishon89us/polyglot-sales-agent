# Design note: signing in (M4 unit U4)

Status: written by the agent on 2026-12-15, **before any code**, as the
plan asks for a rule about who is let in. Reviewed the same day
(`reviews/2026-12-15-design-m4-u4-signing-in.md`: one High finding and
twelve Medium, all answered in this text; a narrow second review found
the High one fixed and three new Medium, answered too). Issue #394. Stories: US-D1
(1, 3, 4), US-D10 (2, 4); NFR-S6; threats T20 to T24. Decisions: ADR
0008 and its amendment of 2026-12-08 (the figures of decisions row 69,
accepted by the maintainer on 2026-12-15), ADR 0015. Findings it
answers in part: #156, #110 (the lockout's boundary), #101 (an expired
or used link), #231 (S39), #197.

This note does not repeat ADR 0008. It settles what the ADR left to
it: where things are counted, who may look across tenants before a
tenant is known, the exact boundaries, and the order of steps.

## 1. What is honest to say first

- **A known and an unknown address are not told apart by one attempt;
  over many they could be.** Every sign-in that reaches the account
  step runs exactly one password hash (section 5), and a test counts
  the hashes. But a known address also costs two short database
  transactions, and a wrong password a write: a few milliseconds
  beside a hash of about 220, which many samples could average out.
  A stored hash with older parameters also costs less than the dummy
  until its user next signs in. The threat model's T23 says "identical
  timing"; part three corrects it to this. No test uses a clock.
- **A person who is locked out is not told so.** The answer is the one
  for a wrong password (the API's design, section 2). The page (U7)
  can only say "wrong address or password, or too many attempts".
- **One source can lock four accounts in fifteen minutes, and anyone
  who knows an address can keep that account locked** (ADR 0008; T22).
  A completed reset lifts a lock, which is the way out for the person.
  **While it lasts, the lock also refuses that person's own
  `changePassword`,** with the answer for a wrong current password.
- **A flood of sign-ins from many sources can still turn real
  sign-ins away** at the hash queue (ADR 0008, "What is left"): two
  hashes at once is about nine a second. Confirmations and a changed
  password wait in a line of their own, served in turn with the
  sign-ins' (P4), so the reset stays a way out. For the same reason a
  signed-in user who changes their password over and over can take
  half of the gate, and no more.
- **Every sign-in request, refused ones too, costs one short
  transaction in the database** (two statements; a counted one a third,
  to tidy). They use a pool of their own, so that a
  flood of them does not take the connections the webhook needs.
- **A source's address is stored as its SHA-256.** For IPv4 that can
  be undone by trying every address, so the rows are personal data all
  the same, and the data model's inventory gets them (part one). A row
  is deleted once its newest attempt is older than the window, by the
  next request of the same kind that is counted, from any source
  (section 4). A reset request's row therefore stays until somebody
  next asks for a reset.
- **"Three reset emails an hour" counts the reset rows that are still
  there** (S5). Completing a reset, or changing the password, deletes
  the user's unused ones, so a person who does either can be sent three
  more within the hour. Only the holder of a link or of the password
  can do that.
- **A used link's row is never deleted** (migration 0021): it holds a
  hash and three times. Retention is M6's.
- **A session can end up to one minute early.** Its last use is written
  at most once a minute, to spare a write on every request.
- **Another site can keep a session from going idle,** by sending the
  signed-in browser to a page of the dashboard: the cookie is
  `SameSite=Lax` (ADR 0008) and any request with it counts as use. It
  can change nothing else, and the 12 hours still end the session.
- **The limit of 300 requests a minute for one session is not here:**
  the plan gives a 429 on a signed-in route to U5.
- **An invited person whose invitation has run out gets nothing from
  the reset page** (Q3): the same 202, and no email. (Since unit U10
  such a person is not found by address, as an unknown one is not.) The operator, or
  from U10 an owner, invites them again.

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
invitation's or reset's confirmation (a token). A session's hash and a
link's hash each name at most one row. **An address names at most one
user who is not removed** (the index of migration 0021), and may also
be on rows of removed users, who keep it until retention empties it:
**the lookup is always of the user with that address who is not
removed.** A removed row is never the one found.

**The cross-tenant role, which `apps/api` already holds for the
webhook, is granted three narrow reads, and no more:**

| Table | Columns `psa_cross` may read | To find |
| --- | --- | --- |
| `users` | `id`, `tenant_id`, `email`, `removed_at` | The tenant and user of an address |
| `user_sessions` | `id`, `tenant_id`, `session_id_hash` | The tenant of a cookie |
| `auth_tokens` | `id`, `tenant_id`, `token_hash` | The tenant of a link |

The three tables force row-level security with a policy for the
application's role only, so column grants alone would return nothing:
migration 0022 adds to each a policy `FOR SELECT TO psa_cross` (not the
`FOR ALL` of the tables the worker writes), beside the column grants.

Everything else is read and written by the application's role inside
that tenant, under row-level security, as all tenant data is. The
cross-tenant role cannot read a password hash, a forgery token, whose a
session is, or whether a link was used. **The worker holds the same
role and so gains the same three reads, staff addresses among them;**
it could already read every contact's number. In `apps/api` the
lookups of signing in and the counting of section 4 use **a pool of
their own** (two connections), apart from the webhook's; and finding a
signed-in request's session uses a third (four connections), so that a
flood of sign-ins does not hold up the people who are signed in (added
by the review of part two).

The tenant of a request is the session row's and nothing else's
(US-D1, 2): no route in this unit takes a tenant from the request.

## 4. Where failures and limits are counted (migration 0022)

**`sign_in_state`**, one row for a user, inside the tenant (row-level
security as `users`; the application's role may read, insert, update
and delete, and may set only the two columns below and whose the row
is): `user_id` (unique; the row has an `id` and a `created_at`
of its own, as every tenant's table has), `tenant_id`, `failures` (at most five
times, oldest first), `locked_until`. Made at a user's first failure.
**Migration 0022 extends the removal trigger of 0021 to delete it,** in
the statement that removes the user.

**`source_limits`**, outside any tenant, for the cross-tenant role
only (read, insert, update, delete): `kind` (`sign-in` or
`reset-request`), `source` (32 bytes), `recent` (the times of the
attempts counted, oldest first, never more than the limit); one row for
a kind and a source, with `newest`, its last time, kept beside it for
an index. **One short transaction counts an attempt:** it makes or
holds the row, then drops the times older than the window, adds this
one if fewer than the limit are left, and says which happened; so two
requests at once cannot both be the twentieth, and the limit holds over **any** fifteen minutes, not
over fixed windows. After a counted attempt (a refused one tidies
nothing), **in a statement of its own, outside the count's
transaction,** the same request deletes up to twenty rows
of that kind whose newest time is older than the window, passing over
any row another request holds (`FOR UPDATE SKIP LOCKED`), so that two
requests cannot wait on each other. The table then holds the sources
of the last window and little more.

A source is the client's address as `apps/api` works it out behind the
proxies it is told to trust (ADR 0008): an IPv4 address whole, **an
IPv4 address written as IPv6 (`::ffff:a.b.c.d`) as that IPv4 address**,
any other IPv6 address by its first 64 bits. The webhook's limiter
counts whole addresses; the 64 bits are new here. A request with no
address that can be read as one (none is known to happen behind the
server in use) is counted against one shared source, so such requests
share twenty sign-ins between them.

All times in this note are taken once for a request from the database's
clock, as the database package's `stamp` does, or from the time a test
passes in its place; every comparison below uses that one time.

### The lockout (US-D1, 3; NFR-S6; #110)

| | Rule |
| --- | --- |
| K1 | A **failure** is a wrong password for a user who is not removed, has a password and is not locked. Nothing else is counted: not an unknown address, not an attempt while locked, not an attempt on an account that has no password yet |
| K2 | A failure at time *t* is kept with the earlier failures less than 15 minutes before *t*; older ones are dropped. One exactly 15 minutes earlier is dropped |
| K3 | When five are kept, the account is locked until *t* + 15 minutes, counted **from the fifth failure**, and the list is emptied |
| K4 | While locked (now before `locked_until`), every attempt is refused, **the right password too**; it is not counted and does not extend the lock. At exactly `locked_until` the account is open |
| K5 | A successful sign-in empties the list |
| K6 | A completed reset empties the list and lifts a lock |
| K7 | A wrong current password at `changePassword` is a failure like any other, and that route is refused while the account is locked (section 1). The session it came with is not ended |
| K8 | Two failures at the same moment are taken one after the other (the user's row is held), so five at once lock and none is lost |
| K9 | Removing a user deletes the row; a person invited again to the same address starts with none |

So the sixth attempt of US-D1, 3 is refused because the fifth failure
locked the account; attempts during a lock do not restart it.

### The limits by source

| | Rule |
| --- | --- |
| S1 | Every sign-in request whose body is well formed counts, **a successful one too**. One that finds 20 counted in the 15 minutes before it is answered 429 `rate-limited`, is not itself counted, and so does not push the limit's end back. Checked before any lookup or hash |
| S2 | Reset requests: the same with 5 in an hour |
| S3 | An attempt exactly 15 minutes (an hour) old is no longer counted |
| S4 | `Retry-After` is the whole seconds, rounded up, until the oldest counted attempt is no longer counted |
| S5 | Reset emails to one address: a request for a user who has three reset rows written less than an hour ago writes nothing and sends nothing, and is answered as every other (section 8). The count is made holding the user's row, so two requests at once cannot both be the third |

Twenty attempts at five for each account is the ADR's four accounts
locked by one source in a window.

## 5. Passwords and the hash

As ADR 0008 has it. What it left open:

| | Rule |
| --- | --- |
| P1 | **Wherever a password is hashed or checked** (set, sign-in, the current one at `changePassword`) it is first normalised to NFC, and the 1,024 bytes are measured after that: over is 422 naming the field, the same for every address. A password being **set** must also have 12 code points or more after normalisation (422). At sign-in a short one is hashed like any other |
| P2 | An address at sign-in or in a reset request is put in lower case, then held to the rule for a user's address (`isStaffAddress`, U3): one that fails is 422 naming the field, whoever asks. The OpenAPI file already says `format: email` there |
| P3 | Every sign-in that passes S1, P1 and P2 runs **exactly one hash**: against the user's, or against a dummy made at start with the current parameters when there is no user, no password, or a lock (read before the hash). The one exception is A11 |
| P4 | Hashes go through one gate for the process: **two at once** for every use together. Sign-ins wait in a line of eight; confirmations and `changePassword` in a line of four. **A freed place goes to the two lines in turn** (to the other line when one is empty), so neither can keep the other waiting. Nothing waits longer than five seconds. A request that finds its line full, or waits too long, is 503 `busy` with `Retry-After: 5`; nothing is counted against the account or written for it. The second line is new: part two amends ADR 0008, which has one line of eight |
| P5 | No database transaction is open while a hash runs. What was read before it is checked again after it (section 6, step 5) |
| P6 | A stored hash with weaker parameters than the current ones is replaced at a successful sign-in, in the same transaction as the session |
| P7 | A user's row is always held with `FOR NO KEY UPDATE`, never `FOR UPDATE`: an audit entry that names the user takes a share of the row's key, and must not wait for, or deadlock with, a holder. A statement that waits three seconds for a lock (the API's design, section 7) is 503 `busy` with `Retry-After: 1` |

## 6. Signing in, the session, signing out

### Steps of `signIn`

1. The forgery check for a public route (section 9). The body: 400 or 422.
2. The limit by source (S1): 429.
3. Across tenants: the user of the address who is not removed
   (section 3). None: go to 4 with the dummy.
4. Inside the tenant: read the password hash and `locked_until`. Then
   one hash (P3, P4), with no transaction open.
5. Inside the tenant, holding the user's row (P7) and then
   `sign_in_state`: read both again.
   - The user is removed now, or has no password: refused.
   - Locked now: refused (K4).
   - **The dummy was what step 4 checked** (no password, or a lock,
     then): refused and not counted, whatever is stored now. A lock
     that ended between the two steps opens the account from the next
     request.
   - A stored hash was checked and another is stored now: **steps 4
     and 5 are done once more** with it (A11). A second difference is
     refused, not counted.
   - The hash did not match: a failure (K1 to K3), written to the
     audit log; the fifth also writes the lockout.
   - It matched: the list is emptied; **the tenant's sessions that
     have ended** (N2, N3) are deleted; **a new session is made** (32
     random bytes for the identifier and 32 for the forgery token; the
     row holds the identifier's SHA-256); the audit log gets the
     sign-in.
6. After a success, **the session of the cookie the request came
   with, whoever's it is, is ended** (in its own tenant, found as
   section 3 finds it): one browser does not keep two.
7. Every refusal from 3 to 5 is the same answer: 401 `sign-in-failed`,
   the same body, no cookie set or cleared.

| | Case | Answer | Hashes | Counted | Audit |
| --- | --- | --- | --- | --- | --- |
| A1 | Right password | 200, cookie, the session's body | 1 | Source | `sign-in.succeeded` |
| A2 | Wrong password, first to fourth in the window | 401 | 1 | Source; a failure | `sign-in.failed` |
| A3 | Wrong password, the fifth | 401 | 1 | Source; locks | `sign-in.failed`, `sign-in.locked` |
| A4 | Any password while locked | 401 | 1 (dummy) | Source | Nothing (ADR 0008) |
| A5 | Unknown address, or not an address | 401 | 1 (dummy) | Source | Nothing; a log line without the address |
| A6 | A removed user's old address, which nobody present holds | 401 | 1 (dummy) | Source | Nothing |
| A7 | Invited, no password yet | 401 | 1 (dummy) | Source | Nothing. **Since unit U10 (migration 0026) such a person is not found by address at all,** so this is A5's path and its log line, `unknown-address`: an address may be invited by several tenants, and only a user with a password is looked for |
| A8 | A source with 20 counted | 429 | 0 | Not counted | Nothing |
| A9 | The queue is full | 503 | 0 | Source | Nothing |
| A10 | The user is removed between steps 4 and 5 | 401 | 1 | Source | Nothing: step 5 reads the row again |
| A11 | The stored hash changes between steps 4 and 5: a password set meanwhile, or P6 by a sign-in at the same moment | As the password sent fares against the new hash | 2 | Source | As that outcome |
| A12 | Right password, sent with a live cookie, of this user or another, of this tenant or another | 200, a new cookie; the old session is gone | 1 | Source | `sign-in.succeeded` |
| A13 | An address whose earlier user was removed and who was invited again and accepted | 200 as the new user | 1 | Source | `sign-in.succeeded` |
| A14 | An address in upper case | As the same in lower case | 1 | Source | |
| A16 | The lock ends between steps 4 and 5 | 401 | 1 (dummy) | Source | Nothing |
| A15 | A password typed in another normal form (NFD) of the one set | 200 | 1 | Source | `sign-in.succeeded` |

### The session on every request

The cookie's value is the identifier as 43 characters. Anything else in
the cookie is no session.

| | Case | Result |
| --- | --- | --- |
| N1 | No cookie, a malformed one, or one whose hash is no row's | 401 `unauthenticated`; a cookie that was sent is cleared |
| N2 | The row's last use is 60 minutes ago or more | The row is deleted; 401; the cookie is cleared |
| N3 | The row was made 12 hours ago or more | The same |
| N4 | A live row | The request runs as that user, in the row's tenant, with the role read from `users` **at this request** (a changed role holds from the next request) |
| N5 | A live row whose last use was written 60 seconds ago or more | As N4, and the last use is written |
| N6 | The user was removed | No row is left: removal ends sessions (migration 0021). 401 |

`getSession` answers what the OpenAPI file's `Session` has: the user
(identifier, address, role), `tenant_id`, `csrf_token`, and
`expires_at`, **the earlier of the last use written plus 60 minutes and
the making plus 12 hours**, as they stand after this request. The
tenant's name is not in it. `signOut` deletes the row, clears the
cookie, writes `sign-out`, and answers 204; a second `signOut` with the
same cookie is 401.

**The cookie** is as ADR 0008 has it, with `Max-Age` of 12 hours. It
is cleared by the same name, path and attributes with `Max-Age=0`.

**`PSA_DASHBOARD_URL` in `apps/api`.** The rule that reads it
(`originOf`, in the worker since U3) moves to `packages/core`, and both
apps use it: what is compared and what names the cookie is the origin
it returns, so a trailing slash or upper case in the setting changes
nothing. An `https` origin gives `__Host-session` with `Secure`; an
`http` one gives `session` without it. **Not set: the API starts, says
so in one log line, and refuses every request of section 9 by F1,** so
nobody can sign in. Production refuses to start without an `https`
one, by the fact the worker already has (`no-dashboard-address`).

## 7. Accepting an invitation; confirming a reset

Both take a token and a new password in the body. One path for both:

1. The forgery check for a public route. The body: the token is 43
   characters of the link's alphabet, the password as P1; else 422.
2. Across tenants: the row whose hash is the token's SHA-256. None:
   410.
3. Inside the tenant: the row is of this route's kind, not used, not
   past its time, its user is not removed, and **for an invitation the
   user has no password**; else 410. **No hash is
   made for a link that fails here,** so a made-up token costs no
   memory.
4. One hash of the new password (P4), no transaction open.
5. Inside the tenant, holding **the user's row first (P7) and the
   link's second** (as a removal and the worker's job take them): check
   3 again, **and that the row's hash is still the token's** (a job
   that ran again meanwhile has replaced it, and the old token is dead:
   ADR 0015); then store the password's hash and mark the link used.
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
| T9 | The link's job ran again between steps 3 and 5 and stored a new hash | 410 |
| T10 | An invitation whose user has a password already | 410 |
| T11 | A password given in another normal form | Stored as its NFC form (P1) |

## 8. Asking for a reset; changing a password

**`requestPasswordReset`** (US-D10, 4; ADR 0008):

1. The forgery check; the body (P2); the limit by source (S2).
2. **The answer, 202, is sent.** Everything after it happens in the
   same process with the request already answered: it is begun when
   the answer has left. A failure there is written as one log line with
   its code and no address, and is not retried. At most a hundred such
   pieces of work go on at once; what a flood asks for over that is
   dropped, with the same answer. At shutdown the process waits up to five seconds for such
   work before it closes its pools.
3. Across tenants: the user of the address who is not removed. None,
   or one with no password (invited, not yet accepted: section 1):
   nothing more.
4. Inside the tenant, holding the user's row (P7), and having read
   again that the user is not removed and has a password (else nothing
   more): the user's reset rows that were never used and are past their time, or were written
   more than a day ago and never got a token (their job died), are
   deleted. Then S5; else a reset row with no token, the job
   `reset-email` and `password.reset-requested`, in one transaction.
5. The worker's job. **U3's `issueInvitationLink` becomes one function
   for both kinds,** told the kind, with the lifetime of that kind (7
   days, or 1 hour) and the same rule that a row used or past its time
   gets no link; the handler builds
   `<PSA_DASHBOARD_URL>/reset#<token>`. The hour runs from the moment
   the hash is stored, and starts again if the email is tried again. A
   new reset does not end an earlier one (ADR 0008).

| | Case | Answer | Written |
| --- | --- | --- | --- |
| Q1 | A user with a password | 202 | A row, a job, the audit entry |
| Q2 | Unknown, removed, or not an address | 202, the same body | Nothing |
| Q3 | Invited, no password | 202 | Nothing |
| Q4 | A request for a user with three reset rows less than an hour old; one exactly an hour old does not count | 202 | Nothing |
| Q5 | A source with five counted in the hour | 429 | Nothing |
| Q6 | The process stops after the answer | 202 | Perhaps nothing: the person asks again (ADR 0008) |
| Q7 | A locked account | 202 | As Q1: the reset is the way out |

**`changePassword`**: a session and both forgery checks; the current
and the new password. The new one as P1 (422). One hash to check the
current one; wrong, or the account locked: 422 naming
`current_password`, and K7. Right: one more hash; then, holding the
user's row (P7) and having checked that the stored hash is still the
one verified (else 422 as a wrong one, not counted), the new hash is
stored, **the user's other sessions are
ended and this one kept**, their unused resets are deleted, and
`password.changed` is written. A new password that is the current one
is taken like any other. If the session ended while the password was
being checked, nothing is changed and the answer is 401.

## 9. Forgery protection

On every request to `/api/v1` that is not a GET, HEAD or OPTIONS, in
this order:

| | Check | Fails with |
| --- | --- | --- |
| F1 | The `Origin` header is, character for character, the origin worked out from `PSA_DASHBOARD_URL` (section 6). Missing, `null`, another scheme, host or port, a trailing slash, or no setting: refused | 403 `csrf-failed` |
| F2 | On a route that needs a session: the session (section 6) | 401 `unauthenticated` |
| F3 | On a route that needs a session: `X-CSRF-Token` equals the session's token, compared in constant time. Missing or wrong: refused | 403 `csrf-failed` |

The three public routes that change state (sign-in, the two
confirmations) and the reset request have F1 only (S39). **A GET
changes nothing but the session's own bookkeeping** (N2, N3 and N5:
an ended row deleted, a last use written), and a test holds every GET
route to that.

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
counts its calls and the time passed in by the test. Also: no route takes a
tenant from a request; the cross-tenant role cannot read a column
outside section 3's table; a session identifier sent before sign-in is
never the one in use after it.

## 12. What the parts change in other documents

- **Part one:** the data model (the two tables, the three reads, the
  inventory of personal data).
- **Part two:** ADR 0008 (the second line at the hash gate, P4; the
  64 bits against the webhook's whole address); the API's design,
  sections 2 (`busy`; `csrf-failed` is also the `Origin`), 4 and 7.
- **Part three:** the OpenAPI file (403 on the four public routes; 503
  on the routes that hash; the 429 that the two confirmations list and
  no rule here gives is taken out); the threat model's T20 to T24, with
  T23's "identical timing" corrected (section 1).

## 13. Not done here

- The pages: U7. Roles on routes, the route inventory, and the limit
  for one session: U5. The dashboard as a proxy and the address the
  API counts: U6.
- Deleting used links, and the ended sessions of a tenant where nobody
  signs in again: retention, M6.
- A second factor (#166). Revoking a pending invitation (#101): U10.
- Telling a locked person that they are locked.
