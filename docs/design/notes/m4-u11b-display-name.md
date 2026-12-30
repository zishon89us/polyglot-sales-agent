# M4 unit U11b: a staff user's display name (design note)

Status: **proposed**, 2026-12-30. Its design review is
`docs/reviews/2026-12-30-design-m4-u11b-display-name.md`; section 9
answers each finding. Section 8 lists what the maintainer has not said
yes to. **No code is built from this note.**

Why: decisions row 68, answered by the maintainer on 2026-12-30. Staff
are shown who holds a conversation and who sent a staff message; an
agent is never shown a colleague's email address; and users have only
an address. The answer: **users get a display name that they set
themselves, and that name is shown.** No unit of the M4 plan held this
work. Requirements: US-D3, 3 ("they see who holds it"); US-D7, 2 (an
agent's limits); #198.

## 1. What is honest to say first

- **A name a person types is not checked against anybody.** A user can
  call themselves anything the rules of section 3 allow, also a
  colleague's name. The name tells staff who a colleague says they
  are, inside one business whose owner invited every one of them. It
  is not an identity and nothing is decided by it: who may do what is
  decided by the user's identifier and role, as before.
- **It is personal data of staff,** the first the product stores of
  them beside an address. Section 5 says where it goes and where never.
- **Users who exist already have none.** The owner an operator set up,
  and every user of before this unit, are asked for one, and until
  they give it they are shown to colleagues as "another user".
- **Nothing shows a name yet.** The places that will (the holder of a
  handover, the sender of a staff message, the list of users) are
  units U13, U14 and the users screen. This unit stores the name, lets
  its owner set it, and answers it to the dashboard.

## 2. The rules

| # | Rule |
| --- | --- |
| N1 | **A user has at most one display name,** null until they set it. It is theirs: only the signed-in user sets or changes their own. An owner cannot set or change another user's (section 8, d) |
| N2 | **It is asked for when an invitation is accepted:** the form that sets the password has a field "Your name", and the request is refused without one. A password reset asks for none and changes none |
| N3 | **It can be changed at any time by its user,** signed in, by one request about themselves. The change is in the audit log as a fact, without the old or the new name |
| N4 | **A user with no name is asked for one** on the dashboard's home page after signing in, and can use the dashboard without giving it (section 8, g) |
| N5 | **Who is shown it:** every staff user of the same tenant, wherever a colleague is named: the holder of a handover, the sender of a staff message, the owners' list of users. **An agent is shown names and never an address;** an owner is shown both in the list of users, as today |
| N6 | **Who is never shown it:** the customer (a staff member's message is not signed with it; section 8, f), the model (as a contact's name is not; AGENTS.md section 7), another tenant, and the logs, which name a user by identifier |
| N7 | **A removed user's name stays on their row** and is shown on what they did before (a message they sent), marked as removed. It is erased only with the tenant (section 8, e) |
| N8 | **Two users of one tenant may have the same name.** Nothing depends on it being unique, and a rule against it would tell a user that a colleague's name is taken. Where two are shown together the owner's list has the address beside each (section 8, c) |

## 3. What a name may be

Checked by the API, and held again by the table where a check can:

| Rule | Why |
| --- | --- |
| Trimmed of white space at both ends; inner runs of white space become one space | So " Sara " and "Sara" are one name on a screen |
| 1 to 60 characters after that, counted as code points | A screen's row; long enough for the names of the six languages of v1.0 |
| Unicode, normalised to NFC | The six languages; one stored form |
| No control characters, and no characters that reorder or hide text (the bidirectional embeddings, overrides and isolates; zero-width characters other than the joiners Arabic and Indic scripts need) | A name must not rewrite the line it is shown in |
| No "@" | So an address is not shown to an agent through the name (N5) |
| Not empty and not only punctuation or digits: at least one letter | "Your name" |

A name is shown as text and never as markup: the dashboard has no way
to put raw markup on a page (its boundary test forbids it).

## 4. The API

| Operation | Route | For | Change |
| --- | --- | --- | --- |
| `acceptInvitation` | `POST /api/v1/auth/invitation` | public, with the link's token | The body gains `display_name`, required. A name that breaks section 3 is 422 at that field, and the link is not used up by a refusal |
| `changeOwnName` (new) | `PUT /api/v1/session/display-name` | owner, agent | Body `{ "display_name": … }`. 204. 422 at the field. It changes the asker's own row and can name no other user |
| `getSession` | as it is | owner, agent | `user.display_name`, a string or null |
| `listUsers` | as it is | owner | Each user gains `display_name`, a string or null |
| the `Handover` schema | with unit U14's routes | owner, agent | `held_by_name`, a string or null, beside `held`: null when nobody holds it, when the asker does, or when the holder has no name |

`changeOwnName` is a changing route: it has the forgery check of every
one, is in the route inventory with its role, and is counted by the
limit on a signed-in session's requests. No limit of its own: it
writes one row of the asker's.

## 5. Where the name goes

| Place | Holds it? |
| --- | --- |
| `users.display_name` | Yes: the one place it is stored |
| The dashboard, in the session's answer and wherever a colleague is named | Yes, as text |
| The audit log | No: `user.name-changed`, the user's identifier, nothing else |
| The application's logs | No |
| A prompt, a trace, anything sent to the model | No |
| A message to a customer | No |
| An email to staff (U15) | Not decided here; U15's note says |
| The tenant's export and deletion | With the user's row, as the address is |

## 6. The table

Migration 0029: `users.display_name text`, null allowed, with a check
of what a table can hold without knowing Unicode classes: not empty,
at most 60 characters, no "@", no leading or trailing space, no
control character. The API's check is the complete one. The tenant's
role is granted `UPDATE (display_name)` on `users`, which it has by
column, and `INSERT` stays as it is: an invitation makes a user with
no name. Accepting an invitation sets the name in the transaction that
sets the password.

## 7. Tests

- **The rules of section 3,** each with a name that breaks it and one
  that just keeps it, at the API and at the table where the table has
  the rule; names in Arabic, Urdu, Hindi and Bengali script that must
  pass, with their joiners.
- **N1:** a user changes their own name; no request changes another's
  (there is no route that could name one, and the inventory holds
  that); an owner's list shows the change.
- **N2:** an invitation accepted without a name is refused and the
  link still works; with one, the user has it; a reset changes none.
- **N3:** the audit entry, with no name in it.
- **N5, N6:** an agent's session answers their own name and no route
  an agent may call answers an address of another; another tenant's
  owner sees nothing of it; no log line of the requests above holds
  the name.
- **Migration:** up, down and up again with named users.
- **Not tested here:** the screens; the holder's name on a handover
  and the sender's on a message (U13, U14).

## 8. For the maintainer

The maintainer chose that users set their own name. These are the
note's own choices within that:

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | A name is required when an invitation is accepted (N2) | Optional there too, and asked for later |
| b | 1 to 60 characters, at least one letter, no "@", nothing that reorders or hides text (section 3) | Other limits |
| c | Two users of a tenant may have the same name (N8) | Unique within a tenant, and the second user is told to choose another |
| d | An owner cannot set or change another user's name (N1) | An owner may correct one |
| e | A removed user's name stays and is shown on what they did, marked as removed (N7) | It is erased at removal, and their past messages say "a removed user" |
| f | The name is never sent to a customer (N6) | A staff member's message is signed with it |
| g | A user with no name is asked on the home page and may go on without one; colleagues see "another user" (N4) | They cannot use the dashboard until they give one |

## 9. The design review's findings, answered

To follow, with the review.

## 10. What is built in which pull request

1. **The record and the API:** migration 0029; the check of section 3
   in `packages/core`; `acceptInvitation`, `changeOwnName`,
   `getSession`, `listUsers`; `openapi.yaml`, `api.md`,
   `data-model.md`, the route inventory.
2. **The screens:** the field on the page that accepts an invitation;
   the form on the home page; the name in the owners' list.
3. **With U13 and U14:** the holder's name on a handover, the sender's
   on a staff message.
