# M4 unit U18, second part: the users screen (design note)

Status: **proposed**, 2026-12-26. Its design review is
`docs/reviews/2026-12-26-design-m4-u18b-users-screen.md`; section 10
answers each finding. Section 8 lists what the maintainer has not yet
said yes to; the code that follows this note is built on its proposals
and says so.

Requirements: US-D7, 1, 3 and 6 (the screen of them); US-D1, 2 (an agent
has no users screen); NFR-U2, U3, P4. It builds on the pages of unit U7
(`m4-u7-sign-in-pages.md`, rules R1 to R13), on the setup page
(`m4-u18a-setup-page.md`, whose P1, P1a, P2, P4a, P5 and P8 hold here
as said below) and on the users of a tenant at the API
(`m4-u10-users-of-a-tenant.md`, rules P2 to P19, cases V1 to V19).

## 1. What is honest to say first

- **The page adds no rule about people.** Who may be invited, the last
  owner, the limits: each is the API's (U10). The page sends what was
  asked and shows the API's answer in its own fixed sentences.
- **For the first time a page builds an address from a value:** a
  user's identifier goes into `PATCH` and `DELETE /api/v1/users/{id}`.
  U7's R1 forbade that. Rule W2 says how it is held: the identifier is
  the API's own, checked to be a UUID in lower case before it is kept,
  and the address is made in one function.
- **Removing somebody cannot be taken back** by the page or the API: a
  removed person is invited again as a new user (U10's P6). So the page
  asks before it removes (W8).
- **The page cannot say an email was delivered.** The API answers when
  the invitation is written; the email is sent by a job afterwards. The
  page says the email is on its way, and the list shows whether a link
  has been made (U10's P16).
- **An owner can lock themselves out of this page,** by making
  themselves an agent or removing themselves, when another owner who
  can sign in exists (U10's P14). The page asks first and then shows
  what is now true.
- **The page is in English only,** like the others so far.

## 2. The page

One page, `/users`. `/` gains a link to it, shown to an owner only.

| Address | For | Calls |
| --- | --- | --- |
| `/users` | An owner. An agent is told the page is an owner's, and nothing is asked of the API for them | `GET /api/v1/session`, `GET /api/v1/users`, `POST /api/v1/users`, `PATCH /api/v1/users/{id}`, `DELETE /api/v1/users/{id}` |

## 3. Rules

| # | Rule |
| --- | --- |
| W1 | U7's R1 to R13 and the setup page's P1 hold, with the one change of W2. Every sentence is chosen by fixed code in the dashboard's `lib` (`lib/users-messages.ts`) by status, `code` and the `field` of an error; nothing of an answer's `title`, `detail`, `message` or `allowed` is shown. **A 200 or a 201 whose body is not the shape expected is no answer** (the setup page's P1a), checked in `lib/api.ts` for the list and for one user |
| W2 | **The one built address.** `call` gains `DELETE`. `lib/api.ts` has one function, `userAddress(id)`, that returns `/api/v1/users/` followed by the identifier **only if it is a UUID in lower case** (`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`), and otherwise nothing, in which case no request is made and the answer is "no answer". The check of the list's shape refuses a user whose `id` is not of that form, so no other identifier is ever kept. The guard (`boundary.test.ts`) allows exactly two more calls, `call("PATCH", address` and `call("DELETE", address`, in `lib/api.ts`, where `address` is the constant that function returned; its rows that must fail gain a built address in any other form, `DELETE` with a written-out address, and `userAddress` used anywhere but `lib/api.ts`. **An identifier is never shown, and never put in markup:** not in an `id`, a `data-` attribute or an address of a link |
| W3 | **Nothing of the tenant's users is shown before `GET /session` has answered 200,** and nothing of them is in the markup the server sends. **For an agent nothing is asked:** the page says "Only an owner can see and change the users." and links back. The role is the session's; this is for the person, not a guard (the API refuses an agent, V16) |
| W4 | **What was read lives only while somebody is signed in,** as on the setup page since its Gate 4 (G1): the part of the page that holds the list is mounted once the session is known and is started afresh for another session |
| W5 | **The list** is asked for once. An answer other than 200 shows the generic sentence and "Try again". It is shown as a list of people, not a table, in the API's order (U10's P16), each with: the address, through the component for text the page did not write; the role, "Owner" or "Agent"; and for somebody invited, one of three sentences (section 4). The owner's own row says "(you)". The row that is the owner's own is found by the session's address being equal to the row's |
| W6 | **Whether a link has run out is the browser's reading of the clock** against `invitation_expires_at`, made once when the list is drawn and not kept current. The API decides whether a link works; the page only says what it looks like. The time itself is shown in a `<time>` as on the setup page (its P9) |
| W7 | **Inviting:** a form of an address and a role ("Agent" first, and chosen at the start), with one button, "Invite". It sends what was typed; the address is not trimmed or changed by the page. 201: the user answered takes their place in the list (by identifier, at the end if new), the address field is emptied, and the form says "Invited. An email with a link is on its way. The link works once, for 7 days." Under the button the page says, always: "Inviting an address again sends a new link, stops the old one, and gives the role chosen here." (U10's P4). For an invited person the row has a button, "Send a new link", which is the same request with that row's address and role |
| W8 | **A change is asked about first when it takes something away:** removing anybody, taking back an invitation, and making an owner an agent. The first press sends nothing: the row then shows a question (section 4) with two buttons, the confirming one named for what it does and "Cancel". Only one row asks at a time; a question lapses when the list is read again or another answer takes that row's place. Making an agent an owner, and sending a new link, are not asked about. No dialog of the browser's is used |
| W9 | **A role change** answered 200: the user answered takes the row's place. **A removal** answered 204: the row goes. If the row was the owner's own, the page then asks `GET /session` once and shows what is true: an agent's view after a demotion (W3), the sign-in page after a removal (the session has ended; U7's R7) |
| W10 | **Refusals,** each a fixed sentence at the form or the row it came from (section 4): 409 `already-user`; 409 `last-owner`; 404 (the person is no longer a user here; the list is then read again); 422 by `field`, tied to the field; 429 with the wait from `Retry-After`, as the setup page says it; 403 `forbidden-role` (the page asks `GET /session` once, as the setup page's P5); 403 `csrf-failed` as U7's R8; 401 as R7. Anything else is the generic sentence |
| W11 | **One request that changes something at a time,** for the whole page: inviting, sending a new link, a role change, a removal. A press while one is on its way sends nothing and says so with the setup page's sentence. **An older answer never takes a newer one's place** (the setup page's P4a): the list has one counter, and a reading that began before a change was answered is dropped |
| W12 | **Text the page did not write** is an address, and only that. It is shown through the component for it and is never put in an attribute, a title or an accessible name except as that component's text inside the control's own content (W13) |
| W13 | **Every button says whom it is about** to a screen reader: its visible words, then the person's address in a part that only a screen reader reads. Each is the one submit of a `<form>` (U7's R10) |
| W14 | **Nothing typed is kept anywhere but the fields,** and nothing of the list is kept in storage. A page loaded afresh shows what the API holds |

## 4. What the page shows

Headings: the page's, "Users"; "People who can sign in"; "Invite somebody".

**An invited person's line** (W6):

| When | Sentence |
| --- | --- |
| `invitation_expires_at` is null | "Invited. The email with the link has not been sent yet." |
| It is later than the browser's clock | "Invited. The link works until" and the time |
| It is not | "Invited. The link has run out. Send a new one." |

**Questions** (W8), each followed by the confirming button and "Cancel":

| For | Question | Confirming button |
| --- | --- | --- |
| Removing somebody else | "Remove this person? They are signed out at once and can no longer sign in. This cannot be undone here: to bring them back you invite them again." | "Remove" |
| Removing oneself | "Remove yourself? You are signed out at once and can no longer sign in. Another owner would have to invite you again." | "Remove me" |
| Taking back an invitation | "Take back this invitation? The link stops working." | "Take back" |
| Making another owner an agent | "Make this owner an agent? They can then no longer change settings or users." | "Make agent" |
| Making oneself an agent | "Make yourself an agent? You can then no longer change settings or users, and this page closes for you." | "Make me an agent" |

The first buttons of a row: "Make owner" or "Make agent"; "Remove" or,
for an invited person, "Take back invitation" and "Send a new link".

**Answers:**

| Answer | Sentence |
| --- | --- |
| 201 to inviting | "Invited. An email with a link is on its way. The link works once, for 7 days." |
| 201 to "Send a new link" | "A new link is on its way. The old one no longer works." |
| 200 to a role change | "The role was changed." |
| 204 to a removal | "Removed." or, for an invitation, "The invitation was taken back." |
| 409 `already-user` | "That address already belongs to a user here." |
| 409 `last-owner` | "This is the only owner who can sign in. Invite another owner, and wait until they have accepted, before changing this one." |
| 404 | "That person is no longer a user here. The list was read again." |
| 422 naming `email` | "That does not look like an email address." |
| 422 naming `role` | "Choose owner or agent." |
| 422 naming anything else | The generic sentence |
| 429 | "Too many invitations." and the wait, as the setup page says a wait; for one person and for the tenant alike, since the API answers both the same |
| 403 `forbidden-role` | "Only an owner can change the users." |

For an agent (W3): "Only an owner can see and change the users."

## 5. Accessibility, a narrow screen, and speed

As U7's section 6 and the setup page's. Besides:

- The people are a list (`ul`), each item with the address as its
  first text, so that it reads in order on a screen 360 pixels wide
  with no sideways scrolling. No table.
- A question (W8) takes focus when it appears; "Cancel" puts focus back
  on the button that asked. After a removal the row is gone, and focus
  goes to the notice that says so, above the list.
- A notice for the list (a change's answer) is one region above the
  list; the invitation form has its own.
- A refused field is tied to its sentence (`aria-describedby`,
  `aria-invalid`).

## 6. Tests

- **`lib`:** each sentence by status, code and field; the shape checks
  (a user with an identifier that is no UUID in lower case, a role or a
  status the page does not know, a missing field: each makes the whole
  answer "no answer"); `userAddress` for a UUID, for capitals, for a
  path, for an empty text.
- **The guard:** W2's rows.
- **Markup:** an agent's page has no list and no form; an owner's has
  the rows, "(you)", the three invited lines, the buttons by row; no
  identifier anywhere in the markup; the address written as characters.
- **In a browser, with the API's answers given by the test:** nothing
  asked for an agent; inviting (what is sent, 201, 409, 422, 429);
  "Send a new link"; each question, confirmed and cancelled, with what
  is sent only after confirming; a 404 and the list read again; the
  last owner's refusal; demoting oneself and removing oneself; one
  change at a time; another session with nothing asked between; the
  accessibility pass and 360 pixels.
- **Not in these slices:** the plan's case for U18 against the real
  API, "an owner invites an agent, who sees no users screen and cannot
  change a setting", with the stand-in for email. It is a browser
  journey of its own and is built after the page.

## 7. Limits, said plainly

- The list is not kept current: somebody another owner invited
  meanwhile shows when the page is loaded again or a 404 makes it read
  again.
- "The link has run out" is the browser's clock (W6); a wrong clock
  says it wrongly, and the API is not affected.
- The page cannot show who invited whom or when: the audit log is not
  readable through the API.
- No paging: the API answers every user of the tenant.
- A person removed by mistake is invited again and is a new user; what
  they held as the old one is U11's question (U10's P18).
- An owner who makes the only other owner an agent, or removes them,
  is allowed to (U10's Q4); the page asks first and no more.

## 8. For the maintainer

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | One page, `/users`, for the list, inviting and every change | Inviting on a page of its own |
| b | An agent is told the page is an owner's; the link to it on `/` is shown to an owner only | The page answers an agent as a page that does not exist |
| c | A built address for the two routes that take an identifier, held as W2 says | The API takes the identifier in the body of a `POST` to a written-out address (an API change) |
| d | The page asks before a removal, taking back an invitation, and making an owner an agent; not before making an agent an owner or sending a new link (W8) | Ask before every change; or before none |
| e | "Send a new link" on an invited person's row, which is inviting again (W7) and counts toward the limits | No such button: the owner types the address again |
| f | Whether a link has run out is read from the browser's clock (W6) | The API answers whether the link still works (an API change) |
| g | An owner's own row is found by the address (W5) | The session's own identifier is kept in the page (a change to U7's R6, which names the token, the address and the role) |
| h | One sentence for both limits on invitations | The API answers each limit with a code of its own (an API change) |

## 9. Documents this part changes when it is built

`docs/STATUS.md`; this note's "as built" sections; the traceability
table's rows for US-D7 when the journey against the real API exists.
`docs/design/openapi.yaml` is not changed: the four routes are in it.

## 10. The design review's findings, answered

To follow, with the review.
