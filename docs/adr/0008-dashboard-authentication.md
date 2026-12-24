---
status: "accepted by the agent; awaiting maintainer review"
date: 2026-11-16
decision-makers: "the maintainer, on the agent's proposal"
---

# Email and password with server-side sessions

## Context and Problem Statement

Owners and staff sign in to the dashboard. Accounts are created by invitation
only (ADR 0001, US-D10), with two roles (US-D7), sessions that expire
(US-D1), lockout after failed attempts (NFR-S6) and no open sign-up
(NFR-S8). How are users authenticated and sessions kept?

## Decision Drivers

- Version 1.0 must run from a fresh clone with no external account
  (NFR-M4, ADR 0001).
- US-D7: removing a user must end their sessions within 60 seconds.
- A session must carry the tenant, so that the database's row-level security
  (ADR 0003) is set from it and not from anything the browser sends.
- Authentication is security-critical code; as little of it as possible
  should be original.
- Persona P1 will not manage an authenticator app or a separate identity
  account.

## Considered Options

- Email and password, with sessions stored on the server
- Email and password, with signed tokens held by the browser
- A managed identity provider
- Sign-in by emailed link only, no password

## Decision Outcome

Chosen option: "email and password with server-side sessions", because it
needs no outside service and lets a session be ended at once by deleting a
row.

Specifics:

- Passwords are hashed with a memory-hard algorithm from a maintained
  library; the algorithm and parameters are recorded when the library is
  chosen in M4. Minimum length is in the glossary. No composition rules.
- A session is a row holding a random identifier's hash, the user, the
  tenant, creation time and last-used time. The browser holds only the random
  identifier, in a cookie that scripts cannot read, sent only over HTTPS and
  only to the same site.
- Each request looks the session up, enforces the idle and total lifetimes
  from the glossary, and sets the tenant for the database transaction from
  the session row. The browser never names the tenant.
- Removing a user deletes their session rows, which satisfies the 60-second
  rule immediately.
- Invitation and password-reset links carry a random token whose hash is
  stored, are single-use, and expire as the glossary says. The reset endpoint
  answers the same way whether or not the address exists (US-D10).
- State-changing requests are protected against cross-site request forgery.
- Roles are checked on the server for every route; a test enumerates routes
  and fails on one with no declared role.
- The API owns authentication. The Next.js dashboard is a client of it and
  holds no secrets.

### Consequences

- Good, because the local stack is self-contained.
- Good, because revocation is immediate and simple to test.
- Good, because the tenant comes from the server's own session row, which
  closes one route to cross-tenant access.
- Bad, because this project then owns password storage, reset flows and
  session handling, which are easy to get subtly wrong. They need dedicated
  tests and a place in the threat model (#42).
- Bad, because there is no second factor in v1.0. An owner account protected
  only by a password guards customers' conversations. This is a stated
  limitation, to be listed in the system card.
- Bad, because every request costs a database lookup. At dashboard traffic
  levels this is negligible.
- Bad, because sending invitation and reset emails needs an email service in
  any real deployment; locally, emails are written to a log.

### Confirmation

By the end of M4: tests cover lockout, both session lifetimes, single use and
expiry of links, identical reset responses for known and unknown addresses,
session deletion on user removal, and the route-role enumeration; the threat
model has entries for credential stuffing, session theft, reset-link abuse
and cross-site request forgery; NFR-S8's route inventory test passes.

## Pros and Cons of the Options

### Server-side sessions

- Good, because they are revocable at once and self-contained.
- Bad, because this project owns the code.

### Signed tokens held by the browser

- Good, because no lookup per request.
- Bad, because a token stays valid until it expires, so the 60-second removal
  rule needs a denylist, which is server-side state again.

### Managed identity provider

- Good, because password storage, reset and second factors are someone
  else's well-tested code.
- Bad, because it needs an outside account and network access to run the
  project at all, against NFR-M4, and adds a provider to the data-protection
  picture.
- Neutral, because it is the right choice for a real deployment with paying
  customers; the session design here does not prevent moving to one.

### Emailed link only

- Good, because there is no password to store.
- Bad, because every sign-in depends on email delivery, which is slow or
  unreliable for the persona, and the mailbox becomes the only factor.

## More Information

- Second-factor authentication is the first addition if the project is ever
  used with real data; note it in the system card.
- The hashing library is a choice to be verified in M4.

## Amendment, 2026-12-08 (M4 unit U1; #156; threats T20 to T24)

The record left the hashing library and several details to M4. This
amendment decides them. It is the agent's proposal; the figures in the
last table are the agent's until measured (decisions row 69).

### Password hashing: scrypt from Node's own `crypto`

- **Chosen:** scrypt, by `crypto.scrypt` of the Node.js standard
  library, with N = 2^16, r = 8, p = 2: about 64 MiB of memory for one
  hash. A 16-byte random salt for each password, a 32-byte result.
  `maxmem` is set to 128 MiB in the call: Node's default of 32 MiB
  refuses these parameters.
- **Why not Argon2id,** which the OWASP Password Storage Cheat Sheet
  puts first (read 2026-12-08:
  <https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>)?
  The Node.js this project supports from (22.18; checked on 22.23.4) has
  no Argon2 in `crypto`. It would come from a package with compiled
  code (`argon2` 0.45.2 or `@node-rs/argon2` 2.2.2, both MIT, both
  published in the last three months, read from the registry on
  2026-12-08). The cheat sheet names scrypt as the choice "if Argon2id
  is unavailable" and lists the configuration above as one of five of
  equal strength. A dependency with compiled code in the path of every
  sign-in was weighed against a second-choice algorithm with none, and
  the second was taken: "as little of it as possible should be
  original" is met by the standard library, and nothing is added to
  audit.
- **Measured** on the development container, three runs each: 223 ms
  for the configuration chosen; 291 ms for N = 2^17, p = 1 (128 MiB);
  150 ms for N = 2^15, p = 3 (32 MiB). One machine, no load; a figure
  to repeat on the hosting target (ADR 0009).
- **Stored** as one string that carries the algorithm and its
  parameters, in the PHC form: `$scrypt$ln=16,r=8,p=2$<salt>$<hash>`.
  A hash made with weaker parameters than the current ones is replaced
  at that user's next successful sign-in. Comparison is in constant
  time (`crypto.timingSafeEqual`).
- **At most two hashes run at once** in one `api` process, for every
  use together: sign-in, a changed password, a reset's confirmation, an
  invitation's acceptance. Sixty-four megabytes each is otherwise a way
  to exhaust the process. **At most eight more wait, none longer than
  five seconds;** a request beyond that is answered 503 with a time to
  try again. The agent's figures.
- **The order at sign-in:** the limit by source first, with no hash
  made for a request over it; then the account. A locked account and an
  unknown address each run one hash against a fixed dummy value and are
  answered as a wrong password is, so that neither a lock nor an
  account can be told from the time taken.
- **What is left:** many sources, each inside its limit, can still fill
  the two slots and the eight places, and real sign-ins are then turned
  away for as long as it lasts. Nothing here prevents that; it is the
  hosting target's to absorb (ADR 0009) and the threat model's to list.
- **A password** is at least 12 characters (the glossary), counted in
  Unicode code points after normalisation to NFC, and at most 1,024
  bytes in UTF-8, so that a very long one cannot be used to make work.
  No composition rule, no pepper: a pepper would be a second secret to
  hold and to lose, for a gain the cheat sheet calls defence in depth.
- **Moving to Argon2id** later needs no migration: the stored string
  names its algorithm, and each user moves at their next sign-in.

### The session and its cookie

- The identifier is 32 random bytes from `crypto.randomBytes`; the row
  holds its SHA-256 hash. **Sign-in always makes a new identifier;** no
  code path reads an identifier from a request in order to keep it.
- The cookie is `__Host-session`: `HttpOnly`, `Secure`, `Path=/`, no
  `Domain`, `SameSite=Lax`. `Lax`, not `Strict`, so that a link in an
  email to staff opens the dashboard signed in; a request that changes
  state is never a top-level navigation here.
- **On a developer's machine and in CI** the dashboard's configured
  address is `http://localhost`, where not every browser takes a
  `Secure` or `__Host-` cookie. There, and only there, the cookie is
  named `session` and is not `Secure`. In production an address that
  is not `https` is refused at start, by the guard of #165.
- **The browser sees one origin.** The dashboard forwards `/api` to
  `apps/api` (ADR 0002's amendment of this date). There is no
  cross-origin request and no CORS rule to get wrong.
- A changed password ends the user's other sessions; a completed reset
  ends all of them.

### Forgery protection

Two checks on every request to the dashboard's routes (`/api/v1`) that
is not a GET, HEAD or OPTIONS. The channel's webhook and the health
routes are not among them; the webhook has its signature.

1. Its `Origin` header equals the configured address of the dashboard.
   **A request with no `Origin`, or with `null`, is refused.** Every
   such request comes from a browser, forwarded; the dashboard's own
   server makes none of its own. This also covers the three public routes that change state and have
   no session yet: sign-in, a reset's confirmation, an invitation's
   acceptance (Gate 2 finding S39, #231).
2. With a session, the `X-CSRF-Token` header equals the session's
   token: 32 random bytes made with the session, stored beside it,
   returned by `getSession`, compared in constant time.

### Links, and what an unknown address learns

- Invitation and reset links are built from one configured value, the
  dashboard's public address. The `Host` header is never used.
- A sign-in for an unknown address runs one hash against a fixed dummy
  value, so that it takes as long as a wrong password.
- **A reset request is answered before the address is looked up:**
  the same 202 for every well-formed request, then the lookup, and for
  a known address a row and a job (ADR 0015). The time to answer
  therefore cannot depend on the address. If the process stops between
  the answer and the work, that request is lost and the person asks
  again.
- A new reset link does not end an earlier one: each expires by itself,
  and all of a user's end when one is used. So the limit on emails to
  one address cannot be used to keep a person's working link from them.
- An invitation is answered alike whether or not the address already
  has an account anywhere (#224, #197); what the owner is shown
  afterwards is U10's design note's. **Decided there and built
  (migration 0026; decisions row 75, 2026-12-24):** the invitation is
  always written and listed, and a second account is refused when the
  invited person sets a password, with the answer for a link that
  cannot be used. **Not so for the operator** (M4
  unit U3): `ops owner invite` says whether the address has an account
  in the tenant or is another tenant's. The operator can read every
  tenant already (ADR 0011).

### Limits

| Limit | Figure | Source |
| --- | --- | --- |
| Failed sign-ins for one address | 5 in 15 minutes, then locked for 15 | NFR-S6, the glossary |
| Sign-in attempts from one source | 20 in 15 minutes, then 429 | The agent's; row 69 |
| Reset requests from one source | 5 in an hour, then 429 | The agent's; row 69 |
| Reset emails to one address | 3 in an hour; further requests are answered alike and send nothing | The agent's; row 69 |
| Requests of one signed-in session | 300 in a minute, then 429 | The agent's; row 69 |

A source is the client's address as `apps/api` already works it out for
the webhook, behind the proxies it is told to trust; an IPv6 address
counts by its first 64 bits. **The dashboard is one of those proxies:**
it appends the address of whatever connected to it to the forwarding
header, never replacing the header or reading from it (ADR 0002's
amendment), and `apps/api` must be told to trust it and any proxy in
front of it, by address, or every person is one source and twenty
sign-ins in fifteen minutes are everyone's together. A test in M4 unit
U6 signs in through the dashboard, checks which address the API
counted, and checks that a forwarding header forged by the browser is
not the one counted. The counts are kept in the database, so that they hold across
processes; how is U4's design note's. A person behind a shared address
shares its limit: the figures are set high for that reason and are to
be revisited with real traffic. **One source can still lock four
accounts in a window** (twenty attempts, five for each), and a person
who knows an address can keep that one account locked (T22).

### The audit log

Written, in the tenant's audit log with the user as its subject, for: a
failed sign-in, a lockout, a successful sign-in, a sign-out, a reset
requested and completed, a changed password, an invitation sent and
accepted, a user removed, a role changed. An entry never holds a
password, a token, a session identifier or the source's address.

- **An attempt for an address that is no user's** has no tenant and no
  user, and is not in the audit log: it is counted against its source
  and written as a log line without the address.
- **Attempts against a locked account are not written one by one:** the
  lockout is one entry. So one account adds at most five failures and a
  lockout to the log in fifteen minutes, whatever is thrown at it.

### Consequences of the amendment

- Good, because no dependency is added for anything in this record.
- Bad, because scrypt is OWASP's second choice, not its first.
- Bad, because the lockout, the limits, the tokens and the session are
  still this project's own code. Each has a test in U4, and the threat
  model's entries T20 to T24 name them.
- Bad, because the limits by source rest on the proxy setting being
  right, at two hops now; set wrongly, every request seems to come from
  one source, or a caller can name its own.

### Documents this amendment leaves out of step

Each is changed by the unit that builds the thing, not here:

- `design/api.md`, section 4 (the `Origin` check, `SameSite=Lax`, the
  password's maximum) and section 7 (the limits, which it has as "not
  set"): U4.
- `design/data-model.md`: `auth_tokens` (a row for each invitation or
  reset request, whose hash and expiry are empty until its email's job
  fills them: ADR 0015); `user_sessions` (the forgery token, the
  creation time), `users.password_hash` (its form), where the limits
  are counted: U2 and U4.
- `design/threat-model.md`: T20 to T24 and the list of #156; the
  sign-in that can be starved; the flow through the dashboard: U4 and
  U6.

## Amendment of 2026-12-16: as built in M4 unit U4, part two

The design note `design/notes/m4-u4-signing-in.md` and its reviews
changed these things in the amendment above. Decided by the agent;
the maintainer accepted the figures of row 69 on 2026-12-15, and these
are refinements of them, not new figures.

- **Two lines at the hash gate, not one.** Still two hashes at once
  for every use together. Sign-ins wait in a line of eight;
  confirmations of an invitation or a reset, and a changed password,
  in a line of four; a freed place goes to the two in turn. With one
  line, a flood of sign-ins could keep a reset from being confirmed,
  and a reset is the way out for a person whose account is kept
  locked. What is left: a flood can still turn real sign-ins away, and
  one signed-in user changing their password over and over can take
  half the gate.
- **A source is counted over any fifteen minutes** (a list of times,
  not a fixed window), so twenty is twenty, and the four accounts one
  source can lock are four.
- **An IPv6 source is its first 64 bits; an IPv4 address written as
  IPv6 is that IPv4 address.** The webhook's limiter still counts
  whole addresses.
- **Every sign-in that is refused runs exactly one hash, whoever is
  asked about,** with two exceptions that an outsider cannot bring
  about: a stored hash that changed while the check ran is checked
  once more (two), and a successful sign-in that replaces a weaker
  hash also makes the new one (two; three with the first exception). A
  stored value that is not a hash of ours still costs one hash.
- **What a source is leaves two things open.** Somebody who holds
  more than a /64 of IPv6 (a /56 is 256 of them, a /48 is 65,536) is
  that many sources, and the "four accounts" above is four for each.
  And a request whose address cannot be read is counted with every
  other such request as one source, twenty sign-ins between them: that
  happens only if a trusted proxy sends something that is not an
  address.
- **Three pools for the cross-tenant role in `apps/api`:** the
  webhook's; one of two connections for the lookups and counts of
  signing in; one of four for finding the session of a signed-in
  request. A source that floods sign-in, each refusal still a short
  transaction, then waits on its own two connections and not on the
  ones signed-in people or the channel need.
- **The dummy hash is made as the server starts, and the server does
  not start without it.**
- **`PSA_DASHBOARD_URL` is read by `apps/api` too,** by the same rule
  as the worker (now in `packages/core`): the `Origin` a request must
  carry and the cookie's name come from it. Production refuses to
  start without an `https` one.

## Amendment of 2026-12-18: the limit for one session, and one place for the checks

Decided by the agent in M4 unit U5 (`design/notes/m4-u5-roles-and-routes.md`);
row 71 of `decisions-needed.md` asks the maintainer about the first.

- **The 300 requests a minute of one signed-in session are counted in
  the memory of one API process,** not in the database as the limits of
  signing in are: there it would be a write on every request. With N
  processes a session can make N times the figure, and a restart
  forgets the count. Signing out is counted and never refused by it.
  The limit is for a session, not a person: nothing caps how many
  sessions one user holds.
- **Roles are declared on each route and enforced in one hook** on the
  whole server, with the forgery checks and the session, in a fixed
  order; a route under `/api/v1` with no declared role is not
  registered. The sentence above that "a test will fail on any route
  that has no declared role" is now also a server that does not start.

## Amendment of 2026-12-21: what the pages for signing in confirm (M4 unit U7)

- **A sign-in through the dashboard is counted against the browser's
  own address, and a forged forwarding header is not counted.** Held
  by a browser test against the real API and worker
  (`apps/dashboard/browser/journey.browser.test.ts`, J8): every request of
  the browser names another source, and the table of counts by source
  holds the browser's address alone. It needs the browser to reach the
  dashboard from an address the API does not trust; from the trusted
  one the source is what the browser says, as this record's amendment
  of 2026-12-08 and U6's note say.
- **The cookie a browser holds in that test is the one for an `http`
  origin** (`session`, not `Secure`). The production cookie,
  `__Host-session` with `Secure`, is held by the API's own tests and
  has been seen by no browser: nothing in this project serves HTTPS.
- **The pages hold the forgery token in memory only,** ask
  `GET /session` for it when loaded afresh, and send it on signing out
  and on a change of password. When another tab has signed in again
  the token is stale and the API's 403 is shown as "this page was out
  of date", with who is signed in now.

