# Design note: the owner's invitation (M4 unit U3, third part)

Status: written by the agent on 2026-12-13 with the code, not before
it; the plan asks for a note first from U4 on, not for this unit. Issue
#390. Story: US-D10, criterion 1. Decisions: ADR 0015 (who makes the
token), ADR 0008 (one configured address for links), ADR 0011 (the
operator's commands). Findings: #201, #293, #197, #230.

## 1. What is honest to say first

- **Nobody can use the link yet.** The page that opens it and the
  route that takes the token are U4's and U7's. This part ends where
  the email leaves: a row with a hash, and a message.
- **With the log writer, the link is in the worker's output.** That is
  what the log writer is for (development; ADR 0015), and production
  refuses to start with it. Whoever reads a development worker's output
  can accept its invitations.
- **The operator sees whether an address is taken by another tenant.**
  One address signs in to one tenant (the table's index), and the
  operator is told so in words. The operator can read every tenant
  already (ADR 0011); an owner inviting an agent must not be told this
  (#224), and that is U10's to answer differently.
- **`tenant create` with an address is two transactions.** The tenant
  is made by the cross-tenant role and the invitation by the
  application's role inside the new tenant. If the invitation is
  refused, the tenant stays; the command fails, names the tenant's
  identifier, and its record says why. `ops owner invite` then invites
  another address.
- **The address is checked twice by rules kept in two places:**
  `isStaffAddress` in `packages/core` (lower case; what the email
  package sends to) and `emailProblem` in `packages/email`. Neither
  package may import the other; a test in the worker holds them
  together over a list of addresses. The users' table still takes more
  than both (U10 narrows it).
- **Nothing limits how often an operator invites.** Each `owner invite`
  is one email.

## 2. What is built

| Where | What |
| --- | --- |
| `packages/core/src/access.ts` | `isStaffAddress`, the job's name `invitation-email`, the lifetime (7 days) |
| `packages/db/src/staff.ts` | `inviteOwner` and `issueInvitationLink`, both as the application's role inside one tenant. No migration: migration 0021 granted what they need |
| `apps/ops` | `tenant create` takes `--owner-email`; new command `owner invite`. Both then need `PSA_DB_APP_URL`. The address is never recorded: the record of `tenant create` holds `owner: invited`, that of `owner invite` the tenant |
| `apps/worker/src/email.ts` | The job's handler; `PSA_DASHBOARD_URL`; the email's words |
| `packages/core/src/environment.ts` | Production refuses to start without an https `PSA_DASHBOARD_URL` (`no-dashboard-address`) |

The link is `<PSA_DASHBOARD_URL>/invitation#<token>`: 32 random bytes
as 43 characters, after a `#`. A browser sends nothing after a `#` to
any server, so the token is in no access log on its way to the page,
which posts it in a request's body (the API's design, section 4).

## 3. Cases: inviting (`inviteOwner`)

| | The address is | Result | Written |
| --- | --- | --- | --- |
| I1 | New | invited | A user, role owner, no password; an invitation with no token; one job |
| I2 | This tenant's owner with no password (invited before) | invited, `again` | The unused invitation is deleted and a new one written; one more job. The earlier job finds no row |
| I3 | This tenant's user with a password | `has-account` | Nothing |
| I4 | This tenant's user who is not an owner, with no password | `not-an-owner` | Nothing |
| I5 | Another tenant's user | `address-taken` | Nothing |
| I6 | (the tenant does not exist) | `no-tenant` | Nothing |
| I7 | New, invited twice at the same moment | both invited | One user, one invitation that is left |

A removed user's address is free again (the index covers users who are
not removed), so it is case I1.

## 4. Cases: the link (`issueInvitationLink`) and the job

| | State when the job runs | Result |
| --- | --- | --- |
| L1, W1 | An invitation with no token | The hash and an expiry 7 days on are stored, then the email is sent |
| L2, W3 | A token was stored by an earlier run whose email failed | The hash is replaced: the earlier link is dead |
| L3, W5 | The invitation was used | Nothing is changed and nothing sent |
| L4, W6 | No such row (replaced by a newer invitation), or a row of another kind | Nothing |
| L5 | The invitation's time has passed | Nothing. The last millisecond before still gets a link |
| L6 | The user was removed | Nothing |
| L7 | The job names another tenant's row | Nothing: the tenant's scope does not see it |
| W4 | Three sends failed | The job is dead and raises the operator's alert (US-C14, 3's rule, as for every email) |
| W7 | `PSA_DASHBOARD_URL` is not set | Nothing is stored or sent; the job fails and is tried again, up to the queue's limit |
| W8 | The job names no invitation, or no tenant | Dead at once |
| W9 | The tenant's name holds a line break, a hidden mark or an encoded word | The subject holds none of them; at most 60 characters of the name |

The user's row is taken before the link's (data model, `auth_tokens`),
as a removal takes them.

## 5. Not done

- Accepting an invitation, and everything after it: U4, U7.
- An invitation by an owner to an agent: U10.
- A limit on invitations, and on the operator's alerts.
- The end-to-end run does not invite an owner: U19 adds the scan of its
  logs.
