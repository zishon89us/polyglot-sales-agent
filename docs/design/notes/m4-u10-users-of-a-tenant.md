# M4 unit U10: users of a tenant

Issue #416. Stories: US-D7, criteria 1, 3 and 6 (2 was U5's; 4 and 5
are U11's and U14's). Carries #101, #193, #197, #224 and the address
rule left by U3's review.

The plan does not ask for a design note before this unit's code. One is
written and reviewed first all the same
(`docs/reviews/2026-12-22-design-m4-u10-users-of-a-tenant.md`): ADR
0008 promised "an invitation is answered alike whether or not the
address already has an account anywhere … what the owner is shown
afterwards is U10's design note's", and keeping that promise changes
which addresses are unique.

## 1. What an owner can do after this unit

Four routes, all an owner's, all in the API's design already:

| Route | Does |
| --- | --- |
| `GET /api/v1/users` (`listUsers`) | The tenant's users who are not removed: identifier, address, role, and `invited` or `active` |
| `POST /api/v1/users` (`inviteUser`) | Invites an address as owner or agent. A link is emailed, good once and for 7 days |
| `PATCH /api/v1/users/{userId}` (`changeUserRole`) | Makes a user an owner or an agent |
| `DELETE /api/v1/users/{userId}` (`removeUser`) | Removes a user, or takes back an invitation |

No screen (U18).

## 2. The problem with "one answer"

Today an address is unique among all users who are not removed, in
every tenant (`users_one_address`, migration 0021). So when an owner
invites an address that is another tenant's user, no row can be
written. Whatever the route then answers, the owner can list their
users a moment later and see that nobody was added: **the list is the
oracle**. An owner of any tenant could test any address for "has an
account with some other business here" (#224).

An answer that is alike is not enough. The row has to be writable.

### Decision P1: an address is unique among users who have a password

- `users_one_address` becomes unique on `email` **where the user is not
  removed and has a password**: one person signs in to one tenant.
- A second index makes `email` unique **within a tenant** among users
  who are not removed.
- So an address that is another tenant's active user can still be
  invited here: a row with no password is written, the link is emailed,
  and the owner sees "invited", exactly as for an address nobody has.
- **Accepting is where it is refused.** Setting the password meets the
  first index; the accept route answers what it answers for a link that
  can no longer be used (410 `link-invalid`). The person, who owns the
  address, learns that they cannot have two accounts; the owner sees an
  invitation that was never accepted, which is what an ignored one
  looks like.
- Two tenants may invite one new address. The first invitation accepted
  wins; the other can then never be accepted.

What this costs:

- The person gets an email from a business they may not know. An
  invitation already does that to any address; the limit of P9 bounds
  it.
- An invitation that can never be accepted stays in the owner's list
  until the owner takes it back. Nothing tells them why.
- **One person still cannot work for two businesses with one address.**
  That was so before and is not changed here.

### What must change with it

| Where | Change |
| --- | --- |
| Finding a user by address before the tenant is known (`findUserByAddress`: sign-in, a reset request) | Looks only among users who have a password. The cross-tenant role cannot read `password_hash`, so the table gains a generated column `has_password`, which that role may read. At most one such row exists (the first index) |
| A reset request for an address that is only invited | Finds nobody and does nothing, as it already does for a user with no password (ADR 0008's Q3), now before the tenant's scope instead of inside it. The answer is the same 202 |
| `ops owner invite` | Keeps telling the operator "has an account in this tenant". "Is another tenant's" no longer happens at the invitation: the operator's message for it goes |
| `inviteOwner` (the operator's path) | Becomes the same function as the owner's path, with no actor |

## 3. Rules

| # | Rule |
| --- | --- |
| P2 | **An address** is one the email package would write to: `isStaffAddress`, already the rule for the operator's invitations, in lower case as sent (an address with a capital letter is 422, not folded). The table's own check is narrowed to the same pattern by this unit's migration, which fails, saying so, if a stored address does not fit |
| P3 | **Inviting an address that is not a user of this tenant:** a user with no password and the role asked for, an invitation with no token, the job that makes the token and sends the link (ADR 0015), one audit row, all in one transaction. 201 with the user as `invited` |
| P4 | **Inviting one who is invited already:** the earlier link stops working, a new one is sent, the role becomes the one now asked for, one audit row (`again`). 201, the same body |
| P5 | **Inviting one who is an active user of this tenant:** 409 `already-a-user`, nothing written. This tells an owner only about their own tenant |
| P6 | **Inviting a removed person's address:** a new user, as P3 (#193). The removed row keeps its identifier for the audit log and has no address in common with the new one as far as any index goes |
| P7 | **Every other address is P3,** whatever is true of it elsewhere (P1). The work done and the answer do not depend on other tenants' rows: no query of this route reads one |
| P8 | **The accept route** (`acceptInvitation`, U4's) answers 410 `link-invalid` when the address has since become an active user anywhere. The link is not spent by that, and nothing is written but what the failed transaction rolls back |
| P9 | **Limit:** 20 invitations in an hour for a tenant, counted when the route is called, re-invitations included; over it, 429 with `Retry-After`. (An owner's session is already limited to 300 requests a minute) |
| P10 | **Removing** sets `removed_at`, empties the password, and by the table's own trigger ends the user's sessions, unused links and counted attempts, in one transaction with one audit row. **The instant of a removal is that transaction's commit** (#101): a request that read its session before it completes as that user (US-D7, 5); the next one is 401. "Within 60 seconds" (criterion 3) is met at once |
| P11 | **Taking back an invitation** is removing a user who has no password: the same route, the same effect, the link stops working |
| P12 | **A role change** takes effect at the user's next request: the guard reads the role each time (U5). Sessions are not ended. One audit row with the old and the new role. Setting the role a user already has writes nothing and answers 200 |
| P13 | **The last owner** who is not removed cannot be removed or made an agent, by themselves or by anybody: 409 `last-owner`. The table's trigger is the rule (it holds under two requests at once); the route turns its refusal into the answer. **An owner with no password does not count as an owner for this:** a tenant must keep an owner who can sign in |
| P14 | **An owner may remove or demote themselves** when another owner who can sign in exists. Removing oneself ends one's own session: the answer is 204 and the next request is 401 |
| P15 | **A user of another tenant, a removed user, and an identifier that is nobody's** are each 404 `not-found` on `PATCH` and `DELETE`, alike |
| P16 | **The list** is the tenant's users who are not removed, oldest first: `id`, `email`, `role`, `status` (`invited`: no password; `active`). Removed users are not listed; their rows stay for the audit log. The schema's `removed` status is not used |
| P17 | **The audit log:** `user.invited` (the user, the role, `again`), `user.role-changed` (from, to), `user.removed` (whether it was an invitation taken back). Each has the acting owner as its actor and the user as its subject, and **none holds an address** |
| P18 | **What a removed user held** (handed-over sessions, US-D7, 4) is U11's: the columns do not exist yet |

### P13's change to the table

Today the trigger counts every owner who is not removed. With P3 an
owner can invite a second owner who never accepts, then remove
themselves: the tenant would be left with an owner nobody can sign in
as. The migration changes the trigger's count to owners with a
password, and adds the same check when a password is emptied (which
only a removal does).

The operator's first invitation is not caught by this: a tenant with no
owner who can sign in is how every tenant starts, and the rule is only
that such an owner is not *taken away*.

## 4. Cases

| Case | What it shows |
| --- | --- |
| V1 | An owner invites an agent: the row, the invitation, the job, the audit row with no address; the list shows them `invited`; after the link is accepted, `active`; the agent signs in and is refused every owner's route |
| V2 | **One answer.** Tenant B invites an address that is tenant A's active user, one that A has only invited, one that is nobody's, and one that A removed: the four answers are equal but for the address and the identifier, each is in B's list as `invited`, an email job is queued for each, and the statements run are the same (counted) |
| V3 | A's active user opens B's link: 410, no password set, still A's user and able to sign in; B's list still says `invited` |
| V4 | Two tenants invite one new address; the first acceptance works, the second is 410 |
| V5 | Sign-in and a reset request for an address that is active in A and invited in B find A's user, whichever row is older |
| V6 | Inviting again: the first link is dead, the second works, the role is the second one asked for |
| V7 | Inviting an active user of the same tenant: 409 `already-a-user`, nothing written, no email |
| V8 | An address with a capital letter, a space, a comma, a parenthesis, two dots, 255 bytes, or no dot after the `@`: 422 naming `email`, nothing written, the address not repeated. A role that is neither: 422 naming `role` |
| V9 | The limit: the twenty-first invitation in an hour is 429 and writes nothing |
| V10 | Removing an active user: their session is 401 on its next request; they cannot sign in or reset; the row stays with `removed_at`; an audit row; a request of theirs already past the guard completes |
| V11 | Taking back an invitation: the link is 410; the address can be invited again and is a new user |
| V12 | The last owner: removing or demoting themselves is 409 `last-owner`; so is it when the only other owner is invited and has not accepted; with a second active owner both are allowed, and two owners each removing the other at once leave one |
| V13 | A role change: the next request of that user has the new role (an agent made owner reaches an owner's route; an owner made agent is refused one) without signing in again |
| V14 | Another tenant's user's identifier, a removed user's and a random one: 404 on `PATCH` and `DELETE`, the same body |
| V15 | An agent, a signed-out browser and a request without the forgery token reach none of the four |
| V16 | The migration: with rows; its way back; an address the new check would refuse stops it with a message that names the user's id and not the address; the cross-tenant role reads `has_password` and still not `password_hash` |
| V17 | `ops owner invite` for an address that is another tenant's active user now invites, and says only what it says for any address |

## 5. Threats

| # | Threat | Answer | Left |
| --- | --- | --- | --- |
| Q1 | An owner learns whether an address has an account with another business (#224) | P1, P7: the row is written and listed whatever is true elsewhere; V2 | An owner who controls the address's mailbox learns it at acceptance, as its holder would |
| Q2 | An owner uses invitations to send mail to people who did not ask | P9; the email says which business and that it can be ignored | 20 an hour for a tenant is still 20 |
| Q3 | Somebody invited by a business they never heard of accepts, and now "has an account" there | The link is good once, for 7 days, and only sets a password; the owner chose to invite that address | The owner trusted the wrong address: nothing here can know |
| Q4 | An owner removes every other owner and holds the tenant alone | P13 keeps at least one; an owner may remove another by design (US-D7) | The audit log records it and cannot yet be read through the API |
| Q5 | A removed user keeps working | P10: sessions ended in the removing transaction; the guard reads the user on every request | A request already past the guard completes (US-D7, 5 asks for this) |
| Q6 | Two requests at once leave no owner | The trigger takes a lock for the tenant; V12 | — |
| Q7 | An invited user is squatted: tenant B invites A's future owner first so that A's invitation can never be accepted | Either can be accepted; the first acceptance wins, and it is the mailbox's holder who chooses | The loser's owner is told nothing |

## 6. What this unit does not do

- No screen.
- Nothing with the sessions a removed user held (U11), or with a reply
  sent around a removal beyond P10's instant (U14).
- No way to change a user's address.
- No way for one address to belong to two tenants.
- No reading of the audit log through the API.
- The retention rule that empties a removed user's address after 12
  months is not built (M5, with the other retention).
