# API

Status: draft for maintainer review · Phase 2 (design) · Issue #41

This document describes the HTTP interface of the `api` process: the webhook
the channel calls, the API the dashboard calls, and two operational
endpoints. The machine-readable contract is
[`openapi.yaml`](openapi.yaml), in the same folder. Where the two differ,
the OpenAPI file is right about shapes and this document is right about
behaviour, and the difference is a defect.

The webhook and the routes of signing in are built; the rest is the
design. The OpenAPI file is linted in `make check`; see "How the file is
checked".

## Method and sources

- The contract is written as an OpenAPI 3.1.1 description. The list of
  published versions was read on 2026-11-16 from
  <https://spec.openapis.org/oas/v3.1.1>, as a search extract; it also lists
  3.1.2 and 3.2.0. Version 3.1 was chosen because tools that generate and
  lint 3.1 are common, and no feature of 3.2 is needed. The text of the
  specification was not read in full, and no conformance is claimed.
- Errors use the shape of RFC 9457 ("problem details"). That document was
  not read for this work; the shape is used as commonly described.
- **The OpenAPI file is written by hand, beside the code, and is not
  generated from the routes** (ADR 0002's amendment of 2026-12-18): the
  routes check their own bodies and hold no schemas to generate from. The
  script that wrote the file in the design phase was deleted in M4 unit
  U5, after the file had been changed by hand without it. A test,
  `apps/api/src/inventory.test.ts`, holds every route the API serves to
  the file: method, path, role and the answers its checks can give. No
  test holds the shape of a body to it.

## 1. Scope

| Surface | Called by | Paths |
| --- | --- | --- |
| Channel webhook | The channel (or `mock-whatsapp`) | `/webhooks/whatsapp` |
| Dashboard API | The dashboard, in a staff user's browser session | `/api/v1/...` |
| Operations | The platform's health checks | `/healthz`, `/readyz` |

The file has 44 paths and 57 operations: 8 public, 30 open to any signed-in
user, and 19 for owners only. Operations that belong to the booking pack
carry `x-pack: booking` (ADR 0012).

Not part of v1.0:

- **The `order.created` webhook** named in issue #41. It belongs to the
  `cod-confirm` pack, deferred to v1.1 (ADR 0001).
- **An operator interface.** The operator works through commands run on the
  server (ADR 0011). No route can create a tenant.
- **An API for third parties.** The only clients are the dashboard and the
  channel.
- **Sign-up.** There is no route that creates an account without an
  invitation (NFR-S8).

## 2. Conventions

| Topic | Rule |
| --- | --- |
| Format | JSON in and out. Unknown fields in a request are refused, not ignored |
| Identifiers | UUIDs. An identifier from another tenant is answered exactly as one that does not exist: 404 (US-D1 criterion 2) |
| Time | RFC 3339 in UTC. The dashboard converts to the tenant's time zone, which it reads from the tenant settings |
| Money | An integer in the currency's smallest unit (`price_minor`), with the tenant's currency |
| Lists | `cursor` and `limit` (at most 100) in; `items` and `next_cursor` out. Short lists that are bounded by nature, such as services, are returned whole |
| Versioning | The path carries `v1`. A change that breaks a client needs `v2`; adding a field does not |
| Text from customers and the model | Returned as plain strings. The dashboard must render them as characters, never as markup (threat T25, #155) |
| Phone numbers | Never in a path or query string, so that they do not reach access logs. A contact is found by a POST with the number in the body |
| Updates | Last write wins. There is no version check in v1.0; a tenant has few editors. A decision, listed in section 9 |
| Live updates | None pushed. The dashboard asks again at an interval while a list or a conversation is open. A decision, listed in section 9 |

### Errors

Every error is `application/problem+json` with `type`, `title`, `status` and
a stable `code`. A validation error also lists each field with its problem
and, where there is one, the allowed range (US-D2 criterion 2, US-D11
criterion 3).

| Status | Code | When |
| --- | --- | --- |
| 400 | `malformed` | The body is not valid JSON, or has an unknown field |
| 401 | `unauthenticated` | No session, or it has ended |
| 401 | `sign-in-failed` | Wrong email or password, **or the account is locked**. One answer for all three, so that the response does not show which addresses have accounts or are locked |
| 401 | `bad-signature` | Webhook only |
| 403 | `forbidden-role` | The user's role does not allow the route |
| 403 | `csrf-failed` | The request's `Origin` is not the dashboard's, or the forgery-protection token is missing or wrong |
| 404 | `not-found` | No such resource in this tenant |
| 409 | `not-holder` | Another staff user holds the handover, or nobody does |
| 409 | `reply-window-closed` | Free-form text is not allowed now; the follow-up template may be |
| 409 | `contact-opted-out` | The staff-message block of state machines section 7 applies |
| 409 | `handover-state` | The action is not available in the handover's current state |
| 409 | `followup-unavailable` | Already sent, the window is open, or the contact opted out |
| 409 | `no-capacity` | The slot is full, or the move would exceed capacity |
| 409 | `contains-bookings` | The period to block contains bookings; the response lists them |
| 409 | `not-started` | An outcome cannot be recorded before the start time |
| 409 | `booking-state` | The booking is cancelled or already has an outcome |
| 409 | `last-owner` | The last owner who can sign in cannot be removed or made an agent, by themselves or by anybody. An owner who was invited and has not accepted does not count |
| 409 | `already-user` | The address already belongs to a user of this tenant |
| 409 | `credentials-rejected` | The channel answered and did not accept the credentials (a 401, or another 4xx but 408 and 429); nothing was stored |
| 409 | `channel-unavailable` | The check on entering could not complete; nothing was stored, and what was stored before is unchanged |
| 409 | `number-held` | The channel accepted the credentials, and another tenant here has the number; nothing was stored |
| 409 | `not-connected` | `checkChannel` with no credentials stored |
| 409 | `key-reused` | The idempotency key was used before with a different request |
| 410 | `link-invalid` | An invitation or reset link is used, expired or unknown; or, for an invitation, the address already has an account with another tenant (M4 unit U10's P1). One answer for all four |
| 413 | `too-large` | Webhook only |
| 422 | `validation-failed` | A value is missing or outside its range |
| 503 | `busy` | Too many passwords are being checked at once, or a row was waited for too long. `Retry-After` says how long to wait. Nothing the request asked for was done; a sign-in cut short this way may have left its entry in the audit log |
| 429 | `rate-limited` | Too many requests; `Retry-After` says when to try again |

### Repeating a request safely

Operations that send a message or change a booking require an
`Idempotency-Key` header: `sendStaffMessage`, `sendFollowUp`,
`createBooking`, `moveBooking` and `cancelBooking`. A repeat with the same
key and the same body returns the first result and does nothing more. Keys
are kept for 24 hours; that figure is the agent's proposal.

## 3. The channel webhook

### Registration check — `GET /webhooks/whatsapp`

The channel calls this once when the webhook address is registered. The
verify token in the query is compared with a configured secret, and the
challenge is echoed as plain text. A wrong token gets 403.

### Events — `POST /webhooks/whatsapp`

The request does four things and nothing else (NFR-P1):

1. Refuse a body larger than the limit with 413, before reading it in full
   (#154).
2. Compute the signature over the **raw** body and compare it in constant
   time. If it is missing or wrong: 401, and nothing is stored (NFR-S2).
3. In one transaction for each receiving number: store each event, with
   the channel's message identifier under a unique constraint, and enqueue
   its job (ADR 0004).
4. Answer 200.

| Case | Answer | Why |
| --- | --- | --- |
| A valid event | 200 | |
| A duplicate of an event already stored | 200 | The channel must stop redelivering it; the unique constraint makes it harmless |
| A valid signature, but the receiving number belongs to no tenant | 200 | Metadata only is stored (data model, decision 1). An error would make the channel retry |
| A valid signature, but a payload this version cannot parse, including a body that is not valid JSON | 200 | Metadata only is stored (`unparsed_events`: a hash, the size and an error code; to be kept 30 days, though nothing deletes them yet, #288), and the operator is alerted. The raw event is not kept, because it would hold a stranger's number and text outside tenant scoping |
| A bad or missing signature | 401 | Unless the request was refused before its signature could be read: 413 for a body over the size limit, 429 from a blocked source, 400 for a request that is not well-formed HTTP. In every case nothing is stored |
| A valid signature, and one message or status in the payload that does not have the expected form | 200 | That item is left out and counted; the others in the same payload are read. A group of messages without its receiving number, or an entry that cannot be walked, counts as one however much it held. The count is handed on so that it can be recorded and looked at. What was left out is lost: the channel will not send it again after a 200 |
| The database is unavailable | 503 | The channel redelivers later |

The webhook does not answer 400 or 429 to a validly signed request whose
body it could read as bytes: the first would be pointless, since the channel
cannot repair its own payload, and the second would throttle the channel's
deliveries. (A request that is not well-formed HTTP, such as one with a
content type that cannot be parsed, is answered 400 whatever its signature.)
There is one exception, and it follows from the limit on refused requests
(#154):

- **What counts.** A request with a bad or missing signature, a body over
  the size limit, and a registration check with a wrong token. A validly
  signed request never counts, so the channel's own traffic never starts
  the limit.
- **The limit.** Ten of those from one source within any 60 seconds, and
  that source is refused for the next 60 seconds with 429, before its body
  is read. While that lasts, a validly signed request from the same source
  is refused too. The channel sends it again later.
- **What a source is.** The address the server sees. Behind a proxy, the
  server must be told the proxy's address (`createApiServer`,
  `trustedProxies`), and then the source is the address the proxy reports.
  If it is not told, every caller looks like the proxy, and ten refused
  requests from anyone get the channel's webhooks answered 429 for a minute
  at a time. If it is told to trust any proxy, a caller can name any
  address as its own: it can get the channel's address blocked, and avoid
  the limit itself by naming a new one each time. So the setting is a list
  of addresses, never "all".
- **What the limit does not do.** It does not bound requests that arrive
  together: the check comes before a body is read and the count after, so
  sixty connections that each send a 3 MiB body at the same moment are all
  read. Bounding that takes a limit on connections, which is the
  platform's. An IPv6 caller with a whole network can use a new address
  each time. The count is kept in each API process's memory, for at most
  10,000 sources: with more than that active at once, a source that has
  not yet reached ten is forgotten before it does.

A request must arrive in full, body included, within 10 seconds, or its
connection is closed with no answer; a body that trickles in is cut off at
the same time as one that stops. The sink must finish within 5 seconds, or
the answer is 503 and the sink is told to stop. **A 503 does not mean that
nothing was stored**: a sink that was slow may still have committed. The
channel sends the webhook again either way, so storing must be safe to
repeat. It is: a message is unique by its channel identifier, and the
records of unreadable and unroutable events are unique by what they
describe.

What each kind of event writes and queues is one table, in
`architecture.md`, "What the webhook does with each kind of event".

What is trusted from a signed event: that the channel sent it, the sender's
number and the receiving number (threat-model assumption A1). What is never
trusted: the message text, the profile name, and any media.

The shape of the payload is the channel's and is not restated in the OpenAPI
file. Statements about it come from `docs/compliance.md`; no live event has
been seen. Contract tests in M2 use dated, synthetic fixtures (R-T3).

### Health — `GET /healthz`, `GET /readyz`

`/healthz` answers 200 while the process runs, and checks nothing.
`/readyz` answers 200 if each of the two database roles the API uses
answers a query, within 2.5 seconds, as the role it is meant to be; 503
otherwise. A connection string that reaches the database as the wrong role
is therefore not ready. Neither endpoint says anything of the worker, which
is probed on its own (ADR 0004, amendment), and neither shows a cause.

At start the API makes the same check and exits, naming the setting, if
either role fails it. Each webhook answered 503 writes one line of JSON to
standard error: the time, `webhook-unavailable` and a short code such as
`ECONNREFUSED`, `57014` or `sink-too-slow`. Nothing of the request is in it.

## 4. Signing in

Decided in ADR 0008; gaps found by the threat model are in #156.

- `signIn` sets a cookie named `__Host-session`: not readable by scripts,
  HTTPS only, same-site. The server stores only a hash of its value. A
  session ends after 60 minutes idle or 12 hours in total (US-D1).
- `getSession` returns the user, the role and a `csrf_token`. Every request
  that is not a GET must send that token in the `X-CSRF-Token` header.
- The tenant is taken from the session row and nowhere else. No request
  carries a tenant identifier.
- `requestPasswordReset` always answers 202 with the same body, for a known
  or an unknown address (US-D10 criterion 4).
- Invitation and reset tokens travel in the request body, not in the path
  the API sees, so they do not reach the API's access log. The link in the
  email points at a dashboard page, which posts the token. As built (M4
  unit U3): `<dashboard>/invitation#<token>`, the token after a `#`, which
  a browser sends to no server, so the dashboard's log does not hold it
  either.
- `changePassword`, and a completed reset, end the user's other sessions.

**As built (M4 unit U4, part two;** `notes/m4-u4-signing-in.md`**):**
`signIn`, `signOut` and `getSession`. **Part three:** `acceptInvitation`,
`requestPasswordReset`, `confirmPasswordReset` and `changePassword`.

- The cookie is `__Host-session`, `Secure`, `HttpOnly`, `SameSite=Lax`,
  `Path=/`, `Max-Age` 12 hours, when `PSA_DASHBOARD_URL` is `https`;
  for an `http` address, which production refuses, it is `session`
  without `Secure`. With no address set, every request that changes
  something is refused.
- Every request under `/api/v1` that is not a GET, HEAD or OPTIONS must
  carry an `Origin` equal to the dashboard's, the public routes too,
  checked before the body is read; then a session; then the token.
- A password is put in the normal form NFC before it is hashed or
  checked, and may be at most 1,024 bytes after that; an address is put
  in lower case.
- `signIn` answers 401 `sign-in-failed` alike for a wrong password, an
  unknown address, a locked account and an account not yet accepted;
  429 `rate-limited` with `Retry-After` for a source over its limit;
  503 `busy` with `Retry-After` when too many passwords are being
  checked. Signing in with a live cookie ends that cookie's session.
- `acceptInvitation` also takes `display_name`, the name the person
  gives (`notes/m4-u11b-display-name.md`): absent is 400, one that
  cannot be a name is 422 at `display_name`, and either is decided
  before the link is looked up or a password hashed. A reset takes no
  name and is 400 with one. `changeOwnName` sets the signed-in user's
  own name and answers the session; five changes in 24 hours, then 429.
  `getSession` and `listUsers` answer `display_name`, null until set.
- `acceptInvitation` and `confirmPasswordReset` take the token as the
  link carries it (43 characters) and a password of 12 characters or
  more; 410 `link-invalid` is one answer for every link that cannot be
  used, and no password is hashed for one, but for an invitation whose
  address has an account with another tenant: that is met only when the
  password is stored, and the link is not spent by it. Neither signs anybody in. No
  limit by source applies to them: a token cannot be guessed, and a
  wrong one costs a lookup and no hash.
- `requestPasswordReset` answers 202 before anybody is looked up; what
  follows happens in the same process, and a failure there is one log
  line. 429 for a source's sixth request in an hour.
- `changePassword` answers 422 naming `current_password` for a wrong
  current password and for a locked account alike.
- An answer under `/api/v1` carries `Cache-Control: no-store`, and the
  `Origin` check holds there for a path that matches no route too: both
  are the whole server's, so a later unit's route has them unasked.

## 5. Roles

Each operation carries `x-role` in the OpenAPI file: `public`, `agent`
(any signed-in user) or `owner`. A test will fail on any route that has no
declared role (ADR 0008).

| Area | Agent | Owner only |
| --- | --- | --- |
| Tenant | Read the tenant, channel status and template status | Change settings; enter or check channel credentials |
| Users | — | List, invite, change role, remove |
| Business data | Read services, opening hours, policies | Create, change, delete |
| Conversations and handovers | Everything | — |
| Bookings, blocked periods, withheld messages | Everything | — |
| Metrics | — | Read |
| Contact data | — | Find, export, delete |

**As built (M4 unit U5;** `notes/m4-u5-roles-and-routes.md`**):** each
route under `/api/v1` declares its role where it is registered, and the
server refuses to start with one that does not. One hook on the whole
server holds every request there, in this order, before the route's own
code and before its body is read: the `Origin` (403 `csrf-failed`), a
live session (401), the forgery token (403 `csrf-failed`), the session's
count (429), the role (403 `forbidden-role`), and that each identifier in
the path has the form of one (404). So an agent learns nothing from an
owner's route, not whether its body was valid nor whether a resource
exists. A path under `/api/v1` that matches no route is 404 for anybody.
The first route for an owner alone is `updateSettings` (M4 unit U8).
For the routes no unit has built yet the table above is the design, and
nothing checks those rows against the file.

This follows US-D7 criterion 2. Two readings were needed and are listed as
decisions: agents may **read** business data and settings, because they
answer customers and need the prices; and metrics are owner-only, because
US-D4 gives them to the owner.

## 6. Behaviour worth stating

**Taking over and holding** (US-D3). `takeOver` hands the current session
over with reason `staff`, or takes hold of an open handover that nobody
holds. Only the holder may send. A second user sees `held_by_user_id` and
gets `not-holder` if they try. `releaseHandover` gives up the hold without
ending the handover, which returns it to the waiting list unheld.

**Sending a staff message.** `sendStaffMessage` answers 202 once the message
is stored and queued; the message is sent by the worker, and its `status`
changes as the channel reports. The handover is answered when the channel
accepts the message, not when the request returns (state machines section
2).

**Hand back, close, follow-up.** `handBack`, `closeHandover` and
`sendFollowUp` are the three staff events of the handover machine. Each is
refused with `handover-state` or `followup-unavailable` in a state where the
machine's table does not allow it. **Since M4 unit U12 the reason of `closeHandover` is one of four
words** (`answered-elsewhere`, `no-answer-needed`, `spam`, `other`),
not text: a typed reason could name the customer, would be kept for
ever, and could imitate the system's own reasons (#193; decisions row
83). A handover staff have answered is handed back, not closed; one
that waits in a session is closed by its holder only; one whose
session has ended by any user of the tenant. The route is not built;
the database's side is. `sendFollowUp` may answer 202 with
`followup_status` of `held` (quiet hours) or `withheld`, with the reason
shown on the handover.

**Adding a booking by hand** (US-D9, US-C13). `createBooking` takes a
service and a start time and, optionally, the customer: either an existing
`contact_id` or a `contact_phone`, in the body, which finds or creates the
contact. `consent: true` records that the customer agreed to messages about
this booking; without it no reminder is sent for it. A booking with no
customer attached gets no messages at all.

**Booking routes belong to the booking pack** (ADR 0012): every operation
tagged Bookings, including `listSlots`, the blocked-period routes and the
booking service settings. For a tenant whose pack is not `booking` they
answer 404, as if they did not exist, and `pack_settings` and `pack_metrics`
are empty objects.

**Urgent handovers.** `Handover.urgent` is true once the reason `emergency`
is present; `listHandovers` returns urgent handovers first.

**Blocking time** (US-D9). A period that contains bookings is refused with
`contains-bookings` and the list of them. The client sends it again with
`keep_bookings: true` to block the period and keep them. Nothing is ever
cancelled by blocking.

**Opening hours** (US-D2). Opening hours are core data, so their route knows
nothing about bookings. The change is always saved. The booking pack then
lists future bookings that fall outside the new hours through `listBookings`
with `outside_opening_hours=true`, and the dashboard shows that list after a
save.

**A service's duration and capacity** are the booking pack's
(`setBookingServiceSettings`), not fields of the core service. A service
without them can be described and priced but not booked.

**Pack settings and pack metrics.** `Settings.pack_settings` and
`Metrics.pack_metrics` are objects whose keys the tenant's pack declares;
the OpenAPI file lists the booking pack's. The server validates
`pack_settings` against the pack's schema and answers `validation-failed`
with the field and its range, as for a core setting.

**Settings** (US-D6, US-D11). A PATCH with any subset. One value out of
range saves nothing. Warnings are returned with a successful save. After a
save the tenant's state is evaluated again, and `getTenant` reports
`answering` and what is `missing`.

As built in M4 unit U8 (`notes/m4-u8-tenant-setup.md`): the eight
settings of setup are read and changed; the save's own answer also
carries `answering` and `missing`, read in its transaction; a setting
that is not set is left out of what is read; the four later settings are
refused by name until their units build them; `missing` holds `channel`
while no number is connected, and `channel-credentials` while one is and
its credentials are not verified (M4 unit U9).

**Channel credentials** (US-D6; built in M4 unit U9, design note
`notes/m4-u9-channel-credentials.md`). `setChannelCredentials` checks them
with the channel before storing. The access token is write-only: no response
ever contains it, only its last four characters, and those only of a
token of 40 characters or more. A body of the wrong form is 422, one
that is not a JSON object is 400, and neither is counted. Entering and `checkChannel` together are limited to 10 in
an hour for a tenant: 429 with `Retry-After`. The 409 codes:
`credentials-rejected` (the channel did not accept them),
`channel-unavailable` (the channel could not be asked; nothing stored),
`number-held` (the channel accepted them, and another tenant here has
the number), and for `checkChannel` `not-connected`. `checkChannel`
answers the status; its `last_check_result` is `unreadable` when this
deployment cannot read the stored value, and then nothing is changed.
A tenant whose credentials are not verified is not answering: its
customers' messages are kept and marked, no model is called, and
nothing is sent.

**The users of a tenant** (M4 unit U10; `notes/m4-u10-users-of-a-tenant.md`).
Four operations, all an owner's. `listUsers` answers the users who are
not removed, oldest first; an invited one has `invitation_expires_at`,
null while no link has been made. `inviteUser` takes an address and a
role and answers 201 with the user as `invited`, the same for a first
invitation and for one sent again (which ends the earlier link and
sets the role now asked for); it answers the same whatever is so of
the address with another tenant. 409 `already-user` for an active user
of this tenant; 422 naming `email` or `role`, or `body` for a key that
is not taken, the address never repeated; 429 with `Retry-After` over 20 invitations an hour for the
tenant or 3 an hour to one user. `changeUserRole` answers 200 with the
user and takes effect at that user's next request. `removeUser` answers
204: the user's sessions end in the same transaction, and an invitation
taken back empties the address at once. Both answer 409 `last-owner`
as the table above says, and 404 alike for another tenant's user, a
removed one and nobody.

**Deleting a service.** A service with bookings is deactivated, not deleted
(data model). Both answer 204.

**Finding a contact** (US-D5). `findContact` answers 404 with the message
that no data is held for that number, both for a number never seen and for
one already deleted.

**Export.** `exportContact` streams the JSON to the owner's session as a
download. Nothing is stored and there is no link to it (#164). It is
rate-limited and written to the audit log without the phone number.

**Deletion.** `deleteContact` needs `confirm: true`, answers 202, and the
work completes within 24 hours.

**Metrics** (US-D4). Each rate is returned with its numerator and
denominator. When the denominator is zero the value is null, and the
dashboard shows "no data".

## 7. Limits on use

| Limit | Value | Source |
| --- | --- | --- |
| Failed sign-ins per account | 5 in 15 minutes, then refused for 15 minutes | NFR-S6 |
| Sign-in requests per source | 20 in any 15 minutes, then 429 with `Retry-After`. A source is an IPv4 address, or the first 64 bits of an IPv6 one. Counted in the database, so it holds across processes | ADR 0008; decisions row 69 |
| Reset requests per source; reset emails per address | 5 in any hour, then 429; 3 in any hour, then nothing is sent and the answer is the same | ADR 0008; decisions row 69 |
| Password hashes at once, per API process | 2 running; 8 sign-ins and 4 others waiting at most 5 seconds; beyond that 503 `busy` | ADR 0008 and its amendment of 2026-12-16 |
| Refused webhook requests, per source | 10 within any 60 seconds, then refused for 60 seconds. Counted in each API process's memory | #154; the agent's proposal |
| Time for a request to arrive in full | 10 seconds | The agent's proposal |
| Time for the webhook's sink to finish | 5 seconds, then 503 | The agent's proposal |
| Time to open a database connection | 2 seconds | The agent's proposal |
| Time for one database statement | 4 seconds, under the sink's 5 | The agent's proposal |
| Time waiting for a row lock | 3 seconds | The agent's proposal |
| Time a database transaction may sit idle | 10 seconds | The agent's proposal |
| Webhook body size | The channel's own figure. For WhatsApp 3 MiB: Meta says a payload can be up to 3 MB (read 2026-11-18) | #154 |
| Contact exports per tenant | Not set | #164 |
| Entering channel credentials and asking for a check, together, for a tenant | 10 in an hour from the first counted, then 429 with `Retry-After`. Counted in the database, so shared by every API process. A body of the wrong form is not counted; **a check with nothing stored, or with a value this deployment cannot read, is** | Design note m4-u9, K12 and K13; the agent's figure, decisions row 74 |
| The API's check of credentials with the channel | 5 seconds, never following a redirect | Design note m4-u9, K6 |
| Any signed-in session | 300 requests in any minute, then 429 with `Retry-After`; signing out is never refused by it. Counted in the memory of one API process, so with N processes it is N times that | ADR 0008 and its amendment of 2026-12-18; decisions row 71 |

## 8. Stories to operations

| Story | Operations |
| --- | --- |
| US-C1, US-C18 Receive messages and statuses | `verifyWebhook`, `receiveWebhook` |
| US-C14 Waiting list and follow-up | `listHandovers`, `sendFollowUp`, `closeHandover` |
| US-D1 Sign in | `signIn`, `signOut`, `getSession`, `changePassword` |
| US-D2 Business information | `getBookingServiceSettings`, `setBookingServiceSettings`, `listServices`, `createService`, `updateService`, `deleteService`, `getOpeningHours`, `setOpeningHours`, `listPolicies`, `createPolicy`, `updatePolicy`, `deletePolicy` |
| US-D3 Conversations and takeover | `listConversations`, `getConversation`, `listMessages`, `takeOver`, `sendStaffMessage`, `releaseHandover`, `handBack` |
| US-D4 Metrics | `getMetrics` |
| US-D5 Export or delete | `findContact`, `exportContact`, `deleteContact` |
| US-D6 Setup and channel | `getTenant`, `updateSettings`, `getChannel`, `setChannelCredentials`, `checkChannel`, `listTemplates` |
| US-D7 Staff access | `listUsers`, `inviteUser`, `changeUserRole`, `removeUser` |
| US-D8 Attendance | `recordOutcome` |
| US-D9 Blocked time and manual bookings | `listBlockedPeriods`, `createBlockedPeriod`, `deleteBlockedPeriod`, `listSlots`, `createBooking` |
| US-D10 Invitation and reset | `acceptInvitation`, `requestPasswordReset`, `confirmPasswordReset` |
| US-D11 Settings | `getTenant`, `updateSettings` |
| US-D12 Bookings and withheld messages | `listBookings`, `moveBooking`, `cancelBooking`, `listWithheldMessages` |
| NFR-O1 Health | `getHealth`, `getReadiness` |

Every operation in the file appears in this table; a script checked it.

## 9. Decisions made here

| # | Decision | Why | Open to challenge because |
| --- | --- | --- | --- |
| 1 | One answer, `sign-in-failed`, for a wrong password, an unknown address and a locked account | The response must not show which addresses exist or are locked | A locked-out user is not told plainly; the message has to say "or too many attempts" |
| 2 | Agents may read business data and settings | They answer customers | US-D7 says only what they cannot edit |
| 3 | No pushed updates; the dashboard asks again at an interval | No second protocol to secure and test in v1.0 | A staff user sees a new message a few seconds late. The interval is set with the dashboard in M4 |
| 4 | Last write wins on edits | Few editors per tenant | Two owners editing the same service can overwrite each other silently |
| 5 | `releaseHandover` exists | US-D3 criterion 3 says "until it is released" | The state machines name no release event; it changes the holder, not the state. For the Gate 2 review |
| 6 | A manual booking may have no contact | A booking made by phone is not a WhatsApp contact; the data model has no free-text field for a name | Staff cannot see whose booking it is. May need a decision in M5 |
| 7 | An unparseable but validly signed event is answered 200 and recorded as metadata only | Otherwise the channel redelivers it forever; and the raw event must not sit outside tenant scoping | Nothing in the requirements covers it; the operator alert is new. With no raw copy, the operator cannot see what the payload was |
| 8 | A contact is found by POST | A phone number must not be in a URL | — |
| 9 | Booking fields are not in core schemas: duration and capacity, booking settings and booking metrics are supplied by the pack | ADR 0012; the boundary test would otherwise fail on the API | Two calls to set up a bookable service instead of one |
| 10 | Staff may attach a manual booking to a phone number and record consent | Without it a phone customer could never get a reminder (Gate 2 finding S5) | The number is typed by staff and is not verified |

Decisions 5, 6 and 7 add behaviour that no story states. Decision 10
implements US-C13 criterion 3.

## 10. How the file is checked, and what is not done

- **Linter.** `pnpm run lint:openapi` lints the file with the recommended
  Redocly rules and one rule turned off (`no-server-example.com`, because
  the file lists only the local development server). It is part of
  `make check` and of CI since M2 unit U2.
- **The route inventory** (`apps/api/src/inventory.test.ts`, M4 unit U5),
  in `make check`. Of every operation in the file, built or not: it has a
  role; a public one names no security scheme, and a signed-in one that
  changes something names the session cookie and the forgery token (the
  four public routes under `/api/v1` that change something are held by the `Origin`
  alone); a signed-in one lists 401, 403, 429 and 503, and 404 if it takes
  an identifier. Of every route the API serves: it is in the file with
  the same method, path and role. The script that checked the file's
  structure in the design phase went with the one that wrote it; what it
  held beyond this (references resolve, names are unique, no schema is
  unused) the linter holds.
- No test holds the shape of a request's or an answer's body to the file.
- The channel's payload is not described.
- Rate limits are mostly unset (section 7).
- Not independently reviewed; Gate 2 covers it.
