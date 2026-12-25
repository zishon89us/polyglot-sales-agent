# M4 unit U10: users of a tenant

Issue #416. Stories: US-D7, criteria 1, 3 and 6 (2 was U5's; 4 and 5
are U11's and U14's). Carries #101, #193, #197, #224, the audit log's
part of #156 and #115, and the address rule left by U3's review.

The plan does not ask for a design note before this unit's code. One is
written and reviewed first all the same
(`docs/reviews/2026-12-22-design-m4-u10-users-of-a-tenant.md`: no High
finding, eight Medium, all answered here). The reason is decision P1.

## 1. What an owner can do after this unit

Four routes, all an owner's, all in the API's design already:

| Route | Does |
| --- | --- |
| `GET /api/v1/users` (`listUsers`) | The tenant's users who are not removed |
| `POST /api/v1/users` (`inviteUser`) | Invites an address as owner or agent. A link is emailed, good once and for 7 days |
| `PATCH /api/v1/users/{userId}` (`changeUserRole`) | Makes a user an owner or an agent |
| `DELETE /api/v1/users/{userId}` (`removeUser`) | Removes a user, or takes back an invitation |

No screen (U18).

## 2. Decision P1: which addresses are unique

**This replaces a rule of the data model and is the maintainer's to
take** (decisions row 75). It is designed here; nothing is built until
the code's pull request.

### The problem

The data model says an address is "unique across all tenants among
users who are not removed", and that because the table cannot hide
that, "the code that invites must answer alike either way". ADR 0008
says the same of the answer and leaves "what the owner is shown
afterwards" to this note.

An answer that is alike is not enough. When an owner invites an address
that is another tenant's user, no row can be written; a moment later
the owner lists their users and sees that nobody was added. **The list
is the oracle:** an owner of any tenant could test any address for "has
an account with some other business here" (#224).

### The decision

- `users_one_address` becomes unique on `email` **among users who are
  not removed and have a password**: one person signs in to one tenant.
- A second index, `users_one_address_in_a_tenant`, makes `email` unique
  within a tenant among users who are not removed.
- So an address that is another tenant's active user can be invited
  here like any other: a row with no password, the link emailed, and
  the owner sees "invited".
- **Accepting is where it is refused.** Setting the password meets the
  first index, and the accept route answers what it answers for a link
  that can no longer be used: 410 `link-invalid`. The person, who owns
  the address, learns they cannot have two accounts; the owner sees an
  invitation that was not accepted, which is what an ignored one looks
  like.
- Two tenants may invite one new address. The first acceptance wins.

### What was weighed instead

Keeping the index and holding pending invitations in a table of their
own, apart from `users`, would also let the row be written. It was not
chosen: an invitation's link, its email job and its audit rows all hang
on a user's row today (`auth_tokens`, ADR 0015), the operator's first
invitation is built that way, and the acceptance would be refused at
the same moment for the same reason. It would be a second shape for the
same thing.

### What it costs

- The person gets an email from a business they may not know. An
  invitation already does that to any address; P9 bounds it.
- An invitation that can never be accepted stays in the owner's list,
  shown as any invitation that has run out is (P16), until the owner
  takes it back. Nothing tells them why.
- **US-D10, criterion 2, is no longer always true as written:** "an
  invited person opens a valid link … then their account is active"
  fails for a person who has an account with another business. The
  wording, and the description of `link-invalid` in `api.md` ("used,
  expired or unknown"), gain that fourth case, if the maintainer agrees.
  The page's sentence for a link that cannot be used gains "or this
  address already has an account".
- A link refused for this reason works again if the other business
  removes the person within the link's 7 days. That is intended: the
  refusal is of the state, not of the link.
- **One person still cannot work for two businesses with one address.**
  That was so before and is not changed here.

### What must change with it

| Where | Change |
| --- | --- |
| Finding a user by address before the tenant is known (`findUserByAddress`: sign-in, a reset request) | Looks only among users who have a password: without that it could now meet several rows. The cross-tenant role cannot read `password_hash`, so the table gains a stored generated column `has_password`, which that role may read; the first index's condition is written with the same column, so the lookup uses the index. At most one such row exists |
| A reset request, or a sign-in, for an address that is only invited | Finds nobody, as for an unknown address. Today it finds the user and does nothing inside the tenant (ADR 0008's Q3; U4's case A7). The answer is the same; the log line becomes `unknown-address`. U4's note, section 3 and case A7, are corrected |
| `useLink` (accepting) | Catches the first index's refusal, by its name, and answers "not usable"; any other refusal is still an error. The transaction is rolled back, so the link is not spent. The password has been hashed by then, as for every attempt with a link: only the link's holder can cause that |
| `ops owner invite`, `ops tenant create --owner-email` | **Keep telling the operator** (ADR 0008: "not so for the operator"). Before inviting, the command looks up, as the cross-tenant role, whether the address has an account anywhere, and refuses with the message it has today. Without that an operator could give a new tenant a first owner who can never accept. The operator's function (`inviteOwner`) stays its own: it invites owners only, still refuses a user of the tenant who is not an owner, and marks its audit rows `by: ops` |

## 3. Rules

| # | Rule |
| --- | --- |
| P2 | **An address** is one the email package would write to (`isStaffAddress`), after its ASCII letters are made lower case, **as sign-in folds what is typed**. The table's own check is narrowed to the same rule by this unit's migration, as several conditions: the pattern, no two dots together, at most 64 characters before the `@`, no part of the host longer than 63, at most 254 bytes. The migration fails, naming the users' ids and no address, if a stored address does not fit; every address stored so far came through `isStaffAddress`, so none should |
| P3 | **Inviting an address that is not a user of this tenant:** a user with no password and the role asked for, an invitation with no token, the job that makes the token and sends the link (ADR 0015), one audit row, in one transaction whose first statement locks the tenant's row. 201 with the user as `invited` |
| P4 | **Inviting one who is invited already:** the earlier link stops working, a new one is sent, the role becomes the one now asked for, one audit row (`again`). 201, the same body |
| P5 | **Inviting one who is an active user of this tenant:** 409 `already-user`, nothing written. This tells an owner only about their own tenant |
| P6 | **Inviting a removed person's address:** a new user, as P3 (#193). The removed row keeps its identifier for the audit log |
| P7 | **Every other address is P3,** whatever is true of it elsewhere (P1). The function that invites for an owner is given no way to another tenant's rows: it takes the application role's handle and the tenant, and nothing else |
| P8 | **The accept route** answers 410 `link-invalid` when the address has become an active user anywhere (P1). The link is not spent by that |
| P9 | **Limits,** both counted from the tenant's own audit rows `user.invited` that have an actor, under the tenant's row lock: 20 in an hour for a tenant, and 3 in an hour for one user (so P4 cannot send one mailbox twenty emails). Over either: 429 with `Retry-After`, the seconds until the oldest counted row is an hour old, and nothing written. Only invitations that were written count; a 409 and a 422 do not. The operator's invitations have no actor and are neither counted nor limited. One owner can use up the tenant's hour for another: accepted. The audit log gains an index for the count. The figures are the agent's (row 75) |
| P10 | **Removing** sets `removed_at`, empties the password, and by the table's own trigger ends the user's sessions, unused links and counted attempts, in one transaction with one audit row. **The instant of a removal is that transaction's commit** (#101): a request that read its session before it completes as that user (US-D7, 5, whose test is U14's); the next one is 401. "Within 60 seconds" (criterion 3) is met at once |
| P11 | **Taking back an invitation** is removing a user who has no password: the same route, the link stops working, **and the address is emptied at once.** Such a person never acted, so no audit row names them as an actor, and nothing is gained by keeping a stranger's address |
| P12 | **A role change** takes effect at the user's next request: the guard reads the role each time (U5). Sessions are not ended. It works on an invited user too. One audit row with the old and the new role; the answer is 200 with the user. Setting the role a user already has writes nothing and answers the same |
| P13 | **The last owner who can sign in** cannot be removed or made an agent: 409 `last-owner`. The table's trigger is the rule (it holds under two requests at once); the route turns its refusal into the answer. **An owner with no password does not count:** a tenant must keep an owner who can sign in. This is a stricter reading of "a tenant with one owner" than the story's, on purpose |
| P14 | **An owner may remove or demote themselves** when another owner who can sign in exists. Removing oneself ends one's own session: the answer is 204 and the next request is 401 |
| P15 | **A user of another tenant, a removed user, and an identifier that is nobody's** are each 404 `not-found` on `PATCH` and `DELETE`, alike |
| P16 | **The list** is the tenant's users who are not removed, by `created_at` then `id`: `id`, `email`, `role`, `status` (`invited`: no password; `active`) and, for an invited user, `invitation_expires_at`: when the link stops working, or null while no link has been made (the email job has not run, or could not send). So an owner sees an invitation that has run out, and one whose email has not gone. Removed users are not listed; `removed` leaves the schema's list of statuses |
| P17 | **The audit log:** `user.invited` (the user, the role, `again`), `user.role-changed` (from, to), `user.removed` (whether it was an invitation taken back). Each has the acting owner as its actor and the user as its subject, and **none holds an address**. Who that user was can be read from the user's row for as long as it keeps its address |
| P18 | **What a removed user held** (handed-over sessions, US-D7, 4) is U11's: the columns do not exist yet |
| P19 | **The invitation's email** says "to manage" for an owner and "to work with" for an agent; today it says "to manage" to everybody |

### P13's change to the table

Today the trigger counts every owner who is not removed, so an owner
could invite a second owner who never accepts and then remove
themselves, leaving a tenant nobody can sign in to.

The trigger still fires after an update of `role` or `removed_at` and
takes the same lock for the tenant. It changes in two ways:

- it asks for another owner only when the row being removed or demoted
  **has a password** (taking back an invited owner takes no sign-in
  away, and must work even where no owner can sign in yet, which is how
  every tenant starts);
- the other owner it looks for must be not removed **and have a
  password**.

No code empties a password except by a removal, which the trigger
already sees, so it is not made to fire on `password_hash`.

An invitation accepted at the moment the only active owner removes
themselves: the removal sees committed rows only, so it is refused
unless the acceptance has committed. The safe side.

## 4. Cases

| Case | What it shows |
| --- | --- |
| V1 | An owner invites an agent: the row, the invitation, the job, the audit row with no address; the list shows them `invited` with no expiry, then with one once the link is made; after the link is accepted, `active`; the agent signs in and is refused every owner's route. The email says "to work with" |
| V2 | **One answer.** Tenant B invites an address that is tenant A's active user, one that A has only invited, one that is nobody's, and one that A removed: each insert succeeds (the thing P1 changed), the four answers are equal but for the address and the identifier, each is in B's list as `invited`, and an email job is queued for each. The inviting function's type takes no cross-tenant handle |
| V3 | A's active user opens B's link: 410, no password set, no error line, still A's user and able to sign in; B's list still says `invited`. **The link was not spent:** after A removes the person, the same link sets a password |
| V4 | Two tenants invite one new address; the first acceptance works, the second is 410; the loser's list shows `invited` until its link runs out |
| V5 | Sign-in and a reset request for an address that is active in A and invited in B find A's user, whichever row is older; for an address that is only invited, both take the unknown-address path |
| V6 | Inviting again: the first link is dead, the second works, the role is the second one asked for, the audit row says `again` |
| V7 | Inviting an active user of the same tenant: 409 `already-user`, nothing written, no email |
| V8 | An address with a space, a comma, a parenthesis, two dots, 255 bytes, or no dot after the `@`: 422 naming `email`, nothing written, the address not repeated. One with capital letters is stored in lower case. A role that is neither: 422 naming `role`. **The table itself refuses each bad address** when a row is inserted directly as the application role |
| V9 | The limits: the twenty-first invitation in an hour, and the fourth to one user, are 429 with `Retry-After` and write nothing; a 409 and a 422 did not count; the operator's invitation is not counted; two requests at once for the twentieth: one is 429 |
| V10 | Removing an active user: their session is 401 on its next request; they cannot sign in or reset; the row stays with `removed_at` and its address; an audit row with no address |
| V11 | Taking back an invitation: the link is 410; the row's address is empty; the audit row says it was an invitation; the address can be invited again and is a new user |
| V12 | The last owner: removing or demoting themselves is 409 `last-owner`; so is it when the only other owner is invited and has not accepted; with a second active owner both are allowed; two owners each removing the other at once leave one; an invited owner can be taken back in a tenant where nobody can sign in |
| V13 | A role change: the next request of that user has the new role without signing in again; the answer is the user; the same role again writes no audit row; it works on an invited user |
| V14 | An owner removes themselves: 204, then 401. An owner demotes themselves: 200, then an owner's route is 403 |
| V15 | Another tenant's user's identifier, a removed user's and a random one: 404 on `PATCH` and `DELETE`, the same body |
| V16 | An agent, a signed-out browser and a request without the forgery token reach none of the four |
| V17 | The list: by `created_at` then `id`; no removed user; the fields of P16 and no other |
| V18 | The migration: forward with rows; the cross-tenant role reads `has_password` and still not `password_hash`; an address the new check would refuse stops it with a message that names the user's id and not the address. **Its way back** fails, naming ids, once two tenants hold one address among users not removed; without such rows it restores the old index |
| V19 | `ops owner invite` and `ops tenant create --owner-email` for an address that is another tenant's active user: refused with the message it has today; no user, invitation or job is written (for `tenant create` the tenant itself is made and stays, as it does today when its owner cannot be invited). For an address another tenant has only invited: invited |

## 5. Threats

| # | Threat | Answer | Left |
| --- | --- | --- | --- |
| Q1 | An owner learns whether an address has an account with another business (#224) | P1, P7: the row is written and listed whatever is true elsewhere; V2 | An owner who controls the address's mailbox learns it at acceptance, as its holder would |
| Q2 | An owner uses invitations to send mail to people who did not ask | P9; the email says which business and that it can be ignored | 20 an hour for a tenant is still 20 |
| Q3 | Somebody invited by a business they never heard of accepts, and now "has an account" there | The link is good once, for 7 days, and only sets a password; the owner chose to invite that address | The owner trusted the wrong address: nothing here can know |
| Q4 | An owner removes every other owner and holds the tenant alone | P13 keeps at least one who can sign in; an owner may remove another by design (US-D7) | The audit log records it and cannot yet be read through the API |
| Q5 | A removed user keeps working | P10: sessions ended in the removing transaction; the guard reads the user on every request | A request already past the guard completes (US-D7, 5 asks for this) |
| Q6 | Two requests at once leave no owner | The trigger takes a lock for the tenant; V12 | — |
| Q7 | A business invites another's future user first, perhaps under a name that looks like the other's, and the person accepts the wrong one | Either invitation can be accepted; the email names the business | **The person then cannot accept the right one, and has no way out by themselves:** an agent cannot leave a tenant, and the operator has no command that removes a user. Recovery is the wrong business's owner removing them, or the operator by hand in the database. This is no worse than today, when the wrong invitation would block the right one outright |

## 5a. As built, first slice: the address rule

Built before the routes, in its own pull request, after the maintainer's
yes to decisions row 75 (a) and (b) on 2026-12-24: migration 0026 (P1's
two indexes, `has_password`, P2's check, P13's trigger), finding a user
by address, accepting a link, and the operator's commands.

- **P2's check is four constraints,** named for what each refuses, plus
  the length the table already had.
- **The operator's look is `inviteOwnerAsOperator`,** which asks as the
  cross-tenant role whether the address has an account with another
  tenant, before and outside the invitation's transaction. An account
  made between the two is met when the person accepts, as for anybody.
- **The page's sentence** for an invitation's link that cannot be used
  gains "or this email address already has an account here with another
  business". It is told to whoever holds the link, who owns the address.
- **Tested here at the database's functions** (V2 to V5, V8's last
  sentence, V12, V18, V19). The routes, the limits and the list are the
  next slice's, and V1, V6, V7, V9 to V11 and V13 to V17 with them.
- **Not in this slice:** the audit log's index for P9's count; P19's
  wording of the email.
- **What the table does not keep by itself** (Gate 4, G6): P13's
  trigger fires on a change of role or a removal. The application's
  role may also empty a password without removing the user, and that
  is not seen: no code does it, and code that did could leave a tenant
  with no owner who can sign in.
- **Deploying:** the API and the commands of ops go out with the
  migration, not after it. Old code on the new table finds a user by
  address without asking for a password, and could meet an invited row
  of another tenant first.
- **V3's "no error line" and V5's sign-in and reset request** are held
  here through the function that finds a user; the routes' own log
  lines are not looked for by a test of this slice.

## 5b. As built, second slice: the four operations, in the database

`packages/db/src/people.ts`: `listUsers`, `inviteUser`, `changeUserRole`
and `removeUser`, each one transaction as the application's role inside
the tenant, with migration 0027 (the audit log's index for P9's count).
No route yet: the API's slice is next, and P19's wording with it.

- **P9's hour is counted by the audit entries' own time,** which these
  functions write as the transaction's reading of the clock.
- **P9's limit for one user is by the user's row.** An owner who takes
  an invitation back and invites the address again makes a new user
  each time (P6, P11), so that limit does not hold them; the tenant's
  twenty an hour does. One mailbox can so be sent twenty emails in an
  hour by one tenant, not three.
- **An invitation written by a command of ops at the same moment** is
  not behind the tenant's row lock. It is met as the index's refusal
  and becomes "invited again" (P4), with the role the owner asked for.
- **A role change of an invited owner to agent by P4 or P12** is not
  refused by P13's rule: such an owner has no password.
- **Tested here at the functions:** V1's rows, V6, V7, V9, V11, V13
  (the role, the audit row, and that no session is ended), V15, V17;
  of V10 the removal, the session's end and the row that stays (that
  the person cannot sign in or reset is the routes' test); of V12 the
  refusals, the second active owner and the two at once (an invited
  owner taken back where nobody can sign in is the first slice's
  test). The routes' own cases (V8's answers, V14's requests, V16) and
  the email's wording are the next slice's.
- **P9 rests on the audit entries' time, which the application's role
  writes** (Gate 4, G5). That role has been able to write the column
  since the table was made; what is new is that a limit counts by it.
  Code running as that role in a tenant could back-date an entry and
  so step round the limit, as it could write any entry of its tenant.
- **The actor is not checked here** (G8): the functions take the acting
  user's identifier as an owner's, and the route's guard is what says
  so. The table holds it to the tenant.
- **An invitation that meets a row removed in the same instant** throws
  the index's refusal through (G9); the route answers 503 and the
  owner tries again.

## 5c. As built, third slice: the routes

`apps/api/src/users.ts`: the four routes of section 1, each an owner's
by the guard, over the functions of 5b; `packages/core/src/user-invite.ts`
reads the two bodies (P2); the invitation's email says "to work with"
to an agent (P19), from the role the link's row is read with.

- **A key the body does not take** is a 422 naming `body`, said once.
- **Tested as requests** (`apps/api/src/users.test.ts`): V1, V2, V7,
  V8, V9 (the limit for one user), V10, V12 to V17. V3 to V6, V11 and
  V18 to V19 are the database's and the command's tests.
- **Not tested as a request:** the tenant's twenty an hour (the
  function's test holds it), and V1's last step, an agent who accepts
  a link and signs in: an agent is made directly by the test.
- **P19 is tested through the worker's job** as well as at the email's
  own function: the role is the one the user has when the link is
  made, so a role changed between the invitation and its email gets
  the new role's wording.
- **An identifier in capitals** is 404: the guard takes an identifier
  in lower case only (U5).
- **Not built:** the screen (U18).

## 6. What this unit does not do

- No screen.
- Nothing with the sessions a removed user held (U11), or with a reply
  sent around a removal beyond P10's instant (U14).
- No way to change a user's address, for a user to leave a tenant, or
  for the operator to remove a user.
- No way for one address to belong to two tenants.
- No reading of the audit log through the API.
- **Retention.** A removed user who had been active keeps their address
  until the rule that empties it after 12 months, which is M6's work
  and not built. An invitation never accepted and never taken back
  keeps its row and its address for as long: under P1 that can be the
  address of somebody who never had anything to do with the tenant.
  Rows of links that ran out are deleted only by a new invitation or a
  removal.

## 7. Other documents this unit changes

`decisions-needed.md` (row 75: P1, the operator keeping its message,
P9's figures, P13's reading, US-D10 criterion 2's wording); ADR 0008
("Links, and what an unknown address learns"; "Limits"); ADR 0015 (how
an owner sees an invitation that was not delivered: P16); `data-model.md`
(`users.email` and the paragraph on the unique address; "a tenant keeps
an owner"; the generated column and its grant; "access before the
tenant is known"; retention); `api.md` (the error table's `last-owner`
and `link-invalid`; the limits); `openapi.yaml` (`User` gains
`invitation_expires_at` and loses the status `removed`; the 410 of
`acceptInvitation`); U4's note (section 3, case A7, Q3, step 5 of a
confirmation); the threat model (rows for Q1 and Q7); the user stories
(US-D10, 2, if the maintainer agrees); the plan ("### U10": a design
note came first).
