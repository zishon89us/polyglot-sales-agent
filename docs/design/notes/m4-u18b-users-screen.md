# M4 unit U18, second part: the users screen (design note)

Status: **proposed**, 2026-12-26; revised the same day after its design
review (`docs/reviews/2026-12-26-design-m4-u18b-users-screen.md`;
section 10 answers each finding). Section 8 lists what the maintainer has not yet
said yes to; the code that follows this note is built on its proposals
and says so.

Requirements: US-D7, 1, 3 and 6 (the screen of them); US-D7, 2 (an agent
manages no users); NFR-U2, U3, P4. It builds on the pages of unit U7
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
  checked to be a UUID in lower case in the same expression that puts
  it into the address, in one function.
- **The page shows a list that can be out of date,** and acts on
  people by it. Somebody shown as invited may have accepted since; the
  one route removes both. So the page reads the list again before it
  asks about any change and after every change (W8, W9), and what it
  says after a removal is true of both (section 4). A moment between
  the reading and the press remains (section 7).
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
| `/users` | An owner. An agent is told the page is an owner's, and the page asks no route of the users for them (since m4-u18d the document's script asks for the list once and is refused; W3) | `GET /api/v1/session`, `GET /api/v1/users`, `POST /api/v1/users`, `PATCH /api/v1/users/{id}`, `DELETE /api/v1/users/{id}` |

## 3. Rules

| # | Rule |
| --- | --- |
| W1 | U7's R1 to R13 and the setup page's P1 hold, with the changes of W2 and W5. Every sentence is chosen by fixed code in the dashboard's `lib` (`lib/users-messages.ts`) by status, `code` and the `field` of an error; nothing of an answer's `title`, `detail`, `message` or `allowed` is shown. **An answer with the status that means it worked and a body not in the shape expected is no answer** (the setup page's P1a): 200 for the list and for a role change, 201 for an invitation, 204 for a removal, whose body is not looked at. A user's shape: an identifier that is a UUID in lower case; an address that is a text; a role of the two; a status of the two; for an invited user `invitation_expires_at` that is null or a time the browser can read, and for an active user nothing under that name is used. A list in which an identifier comes twice is no answer. A role change's 200 must carry the identifier that was asked about |
| W2 | **The one built address.** `call` gains `DELETE`. `lib/api.ts` has one function, not exported, that makes the two requests that take an identifier, and in it one expression that both checks and builds: if `USER_ID.test(id)` holds it calls with `/api/v1/users/` followed by the identifier, and if not it answers `NOT_ASKED`; `USER_ID` is `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`, the API's own pattern. An identifier of any other form makes no request, and the answer is "no answer". **The control is that expression; the guard (`boundary.test.ts`) is a net over it:** it takes that exact text, once, out of the file before its rule for calls runs, so every other call must still have its address written out and `DELETE` with a written-out address still fails; it holds the whole function as text; it holds `USER_ID` to that exact pattern with no flags, declared once, and used only to test; it fails on any other template with a value put into it, and on a text that begins `"/api` joined to anything; the function is called only with `"PATCH"` or `"DELETE"` written out and is given no other name; and `call` and `fetch` are used under no other name, with no other way of making a request anywhere in the dashboard's files. What reads text can be got round by text it was not written for. **An identifier is never shown and never put in markup:** not in an `id`, a `data-` attribute, a name or an address of a link. It may be a React `key`, which is not markup. Ids of elements in a row come from the row's place in the list |
| W3 | **Nothing of the tenant's users is shown before `GET /session` has answered 200,** and nothing of them is in the markup the server sends. **For an agent no route of the users is asked:** the page says "Only an owner can see and change the users." and links back. The role is the session's; this is for the person, not a guard (the API refuses an agent, V16). **Since m4-u18d (decisions row 82):** the page asks no route of the users for an agent, as before; the document's script, which cannot know the role, asks for the list once, the API refuses it, and the page never takes that answer |
| W4 | **What was read lives only while an owner is signed in.** The part of the page that holds the list is mounted only while the session is known and its role is owner, and is started afresh for another session or another role. It is taken away **before** `GET /session` is asked again (W9, W10), so that no answer to that question can leave the list beside it. An answer that comes after it has gone is dropped. After a 401 nothing of the list is drawn while the page is being left |
| W5 | **Who "you" are is known by identifier.** The session's answer already carries the user's identifier; `lib/api.ts` now keeps it, when it is a UUID in lower case, with the address, the role and the token, held as U7's R6 holds those, and never shown. That is a change to R6, which named three things. The owner's own row is the one with that identifier. **If the session has no such identifier, or the list has no row with it, the list is no answer:** the page does not guess which row is the person's own |
| W6 | **The list** is asked for when the page is mounted, again before every question and after every change (W8, W9), and when the person presses "Read the list again". An answer other than 200 shows the generic sentence and "Try again", and no control that changes anything is shown until the list is here. It is shown as a list of people, not a table, in the API's order (U10's P16), each with: the address, through the component for text the page did not write; the role, "Owner" or "Agent"; for somebody invited, one of three sentences (section 4); and "(you)" on the owner's own row |
| W7 | **Whether a link has run out is the browser's reading of the clock** against `invitation_expires_at`, made when the list is drawn and not kept current. The API decides whether a link works; the page only says what it looks like. The time is shown in a `<time>` as on the setup page (its P9) |
| W8 | **Inviting:** a form of an address and a role ("Agent" first, and chosen at the start), with one button, "Invite". It sends what was typed; the address is not trimmed or changed by the page. The address's field asks the browser to leave it alone: `autocomplete="off"`, `spellCheck={false}`, `autoCapitalize="none"`, `autoCorrect="off"`, `inputMode="email"`, and no `type="email"` (U7's R11). 201: the address field is emptied and the form says the sentence of section 4. Under the button the page says, always: "Inviting an address again sends a new link, stops the old one, and gives the role chosen here." (U10's P4). For an invited person the row has a button, "Send a new link", which is the same request with that row's address and role as the list last read has them |
| W9 | **A change to somebody is asked about first when it takes something away:** removing anybody, taking back an invitation, and making an owner an agent. At the first press nothing is changed: **the list is read again,** and then the row, found by its identifier, shows the question that is true of it now (section 4), with the person's address, a confirming button named for what it does, and "Cancel". If the row is gone, or its status or role is no longer what the pressed button was drawn for, no question is asked and the list's notice says "The list has changed. Look again." If the reading fails, the list has failed (W6). **One question is open on the page at a time:** a press of any other button of the list closes it, and so does any reading of the list. **Confirming reads the list once more,** and the request is sent, for the identifier the question was drawn for, only if that row is still what the question was drawn for; if not, nothing is sent and the notice says the list has changed. A press whose reading was overtaken by a newer reading asks nothing and says nothing. Making an agent an owner, and sending a new link, are not asked about (section 8, d). No dialog of the browser's is used |
| W10 | **After every request that changes something, whatever came of it but a 401, the list is read again** (as the setup page reads the tenant again, quietly: what is shown stays until the new list is in), so that the page shows what the API holds and not what it worked out, also when the API may have acted and the page could not tell (no answer, a body it did not understand, a 503). The answer's sentence is shown in the list's notice, or at the invitation form for an invitation, and stays over that reading. **The owner's own row:** after a role change of it answered 200, the list is taken away and `GET /session` is asked once; the page then shows what is true, which for an agent is W3's sentence, with focus on it. After a removal of it answered 204, the session has ended: the page empties what it holds of who is signed in and goes to the sign-in page, which says nothing about why (the question said it); `GET /session` is not asked |
| W11 | **Refusals,** each a fixed sentence (section 4): 409 `already-user`; 409 `last-owner`; 404 on a role change or a removal (the person is no longer a user here); 422 on inviting, each named field its sentence and tied to it, focus as the setup page's P6, and a 422 that names anything else, or comes from a row, the generic sentence; 429; 403 `forbidden-role` (the list is taken away and `GET /session` asked once, as the setup page's P5); 403 `csrf-failed` as U7's R8; 401 as R7. Anything else, a 404 on inviting or on the list among it, is the generic sentence |
| W12 | **One request that changes something at a time,** for the whole page: inviting, sending a new link, a role change, a removal. A press while one is on its way sends nothing and says so with the setup page's sentence, in the list's notice or at the form pressed; a question whose confirmation was held back so stays open only until the next reading of the list, which closes it (W9). **An older answer never takes a newer one's place** (the setup page's P4a): the list has one counter, raised by every reading; a reading's answer is used only if no reading began after it |
| W13 | **Text the page did not write** is an address, and only that. It is shown through the component for it, and is never put in an attribute or a title |
| W14 | **Every button of a row says whom it is about** to a screen reader: its visible words, then the person's address through the component, in a part only a screen reader reads. A row is an item of the list named by its address (`aria-labelledby`, the id from the row's place); it has no role of a group, which a list's item cannot take. Each button that asks the API is the one submit of a `<form>` (U7's R10) |
| W15 | **Nothing typed is kept anywhere but the fields,** and nothing of the list is kept in storage. A page loaded afresh shows what the API holds |

## 4. What the page shows

Headings: the page's, "Users"; "People who can sign in"; "Invite somebody".
A button under the list: "Read the list again". The invitation's form:
its fields are labelled "Email address" and "Role", and its button says
"Inviting…" while the request is on its way.

**An invited person's line** (W7):

| When | Sentence |
| --- | --- |
| `invitation_expires_at` is null | "Invited. No link has been emailed so far. If this stays, send a new link." |
| It is later than the browser's clock | "Invited. The link lasts until" and the time |
| It is not | "Invited. The link has run out. Send a new one." |

**Questions** (W9), each shown with the person's address, then the
confirming button and "Cancel":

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
| 201 to inviting | "Invited. An email with a link is on its way. The link works once and lasts 7 days." |
| 201 to "Send a new link" | "A new link is on its way. The old one no longer works." |
| 200 to a role change | "The role was changed." |
| 204 to a removal, of a person or of an invitation | "Removed. They can no longer sign in here, and any link sent to them has stopped working." One sentence for both, since the page cannot know which the API met (section 1) |
| The row changed before a question (W9) | "The list has changed. Look again." |
| 409 `already-user` | "That address already belongs to a user here." |
| 409 `last-owner` | "This is the only owner who can sign in. First make another person an owner who can sign in, or invite one and wait until they have accepted." |
| 404 on a role change or a removal | "That person is no longer a user here." |
| 422 naming `email` | "That does not look like an email address." |
| 422 naming `role` | "Choose owner or agent." |
| 429 on inviting or "Send a new link" | "Too many invitations or requests. Try again" and the wait, as the setup page says a wait. The API answers three limits alike: invitations for the tenant, invitations to one person, and requests of the session |
| 429 on anything else | U7's "Too many requests. Try again in a minute." |
| 403 `forbidden-role` | "Only an owner can change the users." |

For an agent (W3): "Only an owner can see and change the users."

## 5. Accessibility, a narrow screen, and speed

As U7's section 6 and the setup page's. Besides:

- The people are a list (`ul`), each item a group named by its address
  (W14), so that it reads in order on a screen 360 pixels wide with no
  sideways scrolling. No table.
- **Focus.** A question takes focus when it appears. "Cancel" puts
  focus on the button that asked, if the row still has it, else on the
  list's heading. A notice takes focus when it is shown, as on the
  setup page: the list's notice is one region above the list, and the
  invitation form has its own. After a change the row may be drawn anew
  or gone; focus is on the notice either way. An agent's sentence takes
  focus when it replaces the page after a change of one's own role.
- A refused field is tied to its sentence (`aria-describedby`,
  `aria-invalid`).

## 6. Tests

- **`lib`:** each sentence by status, code and field, and by which
  request it answers; the shape checks of W1, each as a body that makes
  the whole answer "no answer"; that an identifier of another form
  makes no request (W2); the session's identifier kept or not (W5).
- **The guard:** W2's rows: the expression without its check, a second
  text with a value put in, the pattern with a flag, the function
  called with a method not written out. **A net and no more:** it reads
  text.
- **Markup:** an agent's page has no list and no form; an owner's has
  the rows, "(you)", the three invited lines with a clock given by the
  test, the buttons by row; no identifier anywhere in the markup; no
  address in any attribute; the server's markup holds nothing of the
  users.
- **In a browser, with the API's answers given by the test:**
  - no route of the users asked by the page for an agent (since
    m4-u18d: one, by the document's script, refused; W3);
  - inviting: what is sent, 201, 409, each 422, 429; the list read
    again after each;
  - "Send a new link";
  - each question: the list read first; confirmed and cancelled; what
    is sent only after confirming, and for which identifier; one
    question at a time; **a row that changed between the list and the
    press gets no question** (D1's case: shown invited, now active),
    and one that changed between the question and its confirmation is
    not sent;
  - a 404, the last owner's refusal, a 403 for the role, a 401;
  - a request that got no answer: the list is read again;
  - demoting oneself (the list gone before the session is asked, the
    agent's sentence, focus) and removing oneself (the sign-in page, no
    session asked);
  - one change at a time; an older reading dropped;
  - another session, and the same session with another role, with
    nothing asked between: nothing of the first is drawn;
  - nothing of the list in storage; focus after each step;
  - the accessibility pass and 360 pixels. The pass cannot judge
    whether a button's name is a good one: W14 is checked by the names
    themselves.
- **Not in these slices:** the plan's case for U18 against the real
  API, "an owner invites an agent, who sees no users screen and cannot
  change a setting", with the stand-in for email. It is a browser
  journey of its own and is built after the page.

## 7. Limits, said plainly

- **Between the reading at the confirming press and the request, the
  person may still change:** one round trip. An invitation accepted in
  that moment is removed as an active user by "Take back". The
  sentence after a removal is true of both; the question was not.
- **A reading that fails before a question takes the list away,** with
  "Try again", though a reading that fails after a change does the
  same: one rule for a failed reading. Each press of an asking button
  is a request more toward the session's limit.
- "Send a new link" sends the role the list last read has; another
  owner's role change in the seconds since is undone by it (U10's P4).
- The first invitation counts toward the three an hour for one person,
  so "Send a new link" works twice in that hour. A 429 writes nothing:
  the old link still works.
- **Giving somebody the owner's role is not asked about,** by "Make
  owner" or by inviting as owner, though a new owner may remove every
  other (U10's Q4); nor is an invitation that changes the role of
  somebody already invited. The sentence under "Invite" says the
  second; nothing asks (section 8, d).
- "The link has run out" is the browser's clock (W7).
- An invited owner made an agent is asked "Make this owner an agent?
  They can then no longer change settings or users.", though they
  never could yet.
- "The link lasts until" says how long, not that it will work: for a
  person who has an account with another business by then it does not
  (U10's P8). It is said alike for everybody, so it tells nothing.
- The link to this page on `/` follows the role as that page last knew
  it; a demoted owner may see the link and then W3's sentence.
- The browser may keep what was typed in the address's field for its
  own "back" and restore; the attributes of W8 ask it not to offer it
  again, and cannot make it.
- The page cannot show who invited whom or when: the audit log is not
  readable through the API. No paging: the API answers every user.
- A person removed by mistake is invited again and is a new user; what
  they held as the old one is U11's question (U10's P18).
- The plan says an agent "sees no users screen". An agent who opens
  the address sees a page that says it is an owner's, and nothing of
  the users.

## 8. For the maintainer

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | One page, `/users`, for the list, inviting and every change | Inviting on a page of its own |
| b | An agent is told the page is an owner's; the link to it on `/` is shown to an owner only | The page answers an agent as a page that does not exist |
| c | A built address for the two routes that take an identifier, held as W2 says | The API takes the identifier in the body of a `POST` to a written-out address (an API change) |
| d | The page asks before a removal, taking back an invitation, and making an owner an agent; **not before giving the owner's role,** by "Make owner" or by an invitation, nor before an invitation that changes an invited person's role (W9) | Ask before giving the owner's role too; or before every change; or before none |
| e | "Send a new link" on an invited person's row, which is inviting again (W8) and counts toward the limits | No such button: the owner types the address again |
| f | Whether a link has run out is read from the browser's clock (W7) | The API answers whether the link still works (an API change) |
| g | The page keeps the session's own identifier, which the API already answers, to find the owner's own row (W5); a change to U7's R6 | The row is found by the address |
| h | One sentence for the three limits that answer an invitation alike | The API answers each limit with a code of its own (an API change) |
| i | The list is read again before every question and after every change, and the one sentence after a removal is true of a person and of an invitation alike | The API refuses a `DELETE` whose caller says "invited" when the person is active (an API change); the page then says which it was |
| j | An owner can remove or demote themselves from this page, after a question | No such buttons on one's own row |
| k | The address is sent as typed; one with a space at its end is refused by the API | The page takes spaces off the ends |
| l | "Agent" is the role chosen at the start | No role chosen until the person chooses |

## 9. Documents this part changes when it is built

`docs/STATUS.md`; this note's "as built" sections; U7's note at R6 (the
identifier, W5); the traceability table's rows for US-D7 when the
journey against the real API exists. `docs/design/openapi.yaml` is not
changed: the four routes are in it.

## 9a. As built, first slice: the calls and the sentences

No page yet: nothing calls these, and no browser case exists.

- **`lib/api.ts`:** `readUsers`, `inviteUser`, `changeUserRole`,
  `removeUser`, each answering the answer and a value only when the
  status is the one that means it worked and the body is in its shape
  (W1). `call` takes `DELETE`. The one built address is in `callUser`,
  not exported, whose one expression checks the identifier and builds
  the address (W2); an identifier of another form makes no request.
  A session keeps its user's identifier when it is a UUID in lower
  case (W5), and is still a session without one.
- **The guard** (`boundary.test.ts`) holds that function whole, its
  pattern, how it is called, and that `call` and `fetch` go by no
  other name, as W2 says. Its first version held less than W2 claimed
  (Gate 4, A1 to A4). It reads text: a net.
- **An invited user's time** must be in the form the API writes
  (`toISOString`), not only readable.
- **`lib/users-messages.ts`:** every sentence, question and word of
  section 4; which line an invited person gets by a clock that is
  given (W7); which question a change gets, or none (W9); whether a row
  read again is still what a button was drawn for (W9); the refusals of
  an invitation, of a change to a person, and of the list (W11). A test
  holds every sentence and question in that file to this note word for
  word.
- **A 422 that names two fields** shows the first one's sentence in
  the notice and marks both.
- **Not here:** everything a page does. W3, W4, W6, W8 to W10 and W12
  to W15 are the page's.

## 9b. As built, second slice: the page

`/users` exists, and `/` links to it for an owner. Rules W3 to W15 are
built as written, with what follows.

- **Where a held-back press says so** (W12): in the list's notice for
  any button of the list, and at the invitation's form for "Invite".
- **"Cancel"** puts focus on the row's button that asked, which is
  drawn again in the question's place. If the row is gone there is no
  question to cancel.
- **The clock** (W7) is read each time a list is taken, so "has run
  out" is as old as the last reading.
- **An owner whose session carries no identifier** (W5) is shown the
  generic sentence and "Try again", as when the session could not be
  told, and no route of the users is asked by the page (since
  m4-u18d the document's script asks once and is refused; W3).
- **The page's lock** (W12) is also held while the list is read before
  a question and at its confirmation, so that no change can go between
  the reading and the request it decides.
- **After a 403 for the forgery token** the list is read again like
  after any change; the session is not asked (U7's R8 asks it on the
  pages that have no list to read; here the next reading fails or
  succeeds under the session there is).
- **A question keeps what its row was** when it was drawn, and
  confirming compares the list read then with that. While a
  confirmation is on its way the question's two buttons are disabled,
  and a press elsewhere closes a question only once it has the lock
  (Gate 4, U1, U4).
- **Once the session is asked again** the owner's part stays off the
  page until a new answer says who is signed in (Gate 4, U3).
- **"Only an owner can change the users." is never shown:** the page
  is replaced before it could be. If the session then says owner
  again, the list comes back with no word that a change was refused.
- **Known and not solved:** a second "Invite" while the first is on
  its way says nothing; a press held back by a reading, not a change,
  still says another change is being sent; the list's notice stays
  until the next one; a request that never ends holds the page's lock
  until the page is loaded again, as on every page.
- **Tested** as markup (`components/users.test.tsx`) and in a browser
  with the API's answers given by the test
  (`browser/users.browser.test.ts`): most of section 6's cases (of the
  422s only the address's; another session, but not the same session
  with another role but through one's own demotion), among them the
  design review's D1 (shown invited, since accepted: no question, no
  request) and the narrow review's B2 (accepted while the question is
  open: no request), a question closed by a reading, and two readings
  answered out of order. Five mutants, each failing its case: the
  row's change ignored before a question and at its confirmation, the
  list left on the page while the session is asked, a reading that
  does not close a question, and an older reading not dropped.
- **Not tested:** an answer arriving after the page has gone (W4), but
  for a late reading under another session; focus after every step
  (it is checked after an invitation, a question, "Cancel", a change,
  and an owner's own demotion); the paint time; anything against the
  real API.

## 9c. As built: the journey against the real API

`browser/users-journey.browser.test.ts` runs in a real browser against
the real API, the real worker and a database, two people in one
browser, each in a context of their own with cookies of its own. It is the plan's case for unit U18.

- **Run:** an owner reaches the page by its link and invites an agent;
  the worker writes the email, and the list read again says how long
  the link lasts; the agent accepts by the link and signs in. The
  agent has no link to the users, is told at `/users` that the page is
  an owner's with no route of the users asked by the page, reads the setup page
  with no form on it, and is refused by the API (403, `forbidden-role`)
  on a change of a setting, an invitation and the list, sent with
  their own session and forgery token without the page. The owner
  makes the agent an owner (who then has the page) and an agent again
  after the question (whose page then becomes an agent's at its next
  press); cannot make themselves, the last owner, an agent; and
  removes the agent after the question, whose session is ended at
  once and who can no longer sign in.
- **Learned by it:** a removed person who loads a page afresh lands on
  the sign-in page with no word of having been signed out, since a
  page loaded afresh never knew them; the sentence is said only to a
  page that was open.
- **Seen in the run, and not changed:** a removed person who tries to
  sign in is told to wait or to reset their password, neither of which
  helps, which is the price of saying nothing about who exists; a
  demoted owner's open page keeps showing the list until their next
  press.
- **Not run:** taking back an invitation and then opening its link;
  "Send a new link"; an owner removing themselves; the limits on
  invitations.
- **Three checks of a main screen** are run at the end, on the owner's
  page with an invitation waiting on it: the accessibility pass, 360
  pixels, and the paint time (NFR-P4). The requirements name the main
  screens and the users screen is not among them; they are held here
  as an extension. The paint is measured as the setup page's is
  (`m4-u18a-setup-page.md`, 10e): read once no new candidate has come
  for a second and a half after the list is there, on a screen 360 by 640. The largest paint is the
  list's heading, drawn only once the API has said who is signed in:
  **2,744 and 2,776 ms in CI, and 2,916 to 2,956 ms on the machine
  this was written on, of the 3,000 allowed.** Nothing the list brings is
  larger. The margin is thin, part of the time is the slowed
  processor's, and a slower runner fails it; #451 lists what would
  move it. The list was there after 3,466 ms in CI.
  **Since 2026-12-31 it is not held.** The list shows names
  (m4-u11b); a row with a name and an address is larger than the
  heading and comes after the list is read: 3,360 ms in CI. The case
  records the figure and holds 6 seconds (#451). **Since m4-u18d
  (2027-01-01) it holds 3 seconds again:** the document's script
  asks for the list beside the session.

## 10. The design review's findings, answered

The review (`docs/reviews/2026-12-26-design-m4-u18b-users-screen.md`)
found one High, 16 Medium and 13 Low. Every answer below changed this
note, not code: none existed.

| Id | Answer |
| --- | --- |
| D1 (High) | Fixed: the list is read again before every question, at its confirmation, and after every change (W9, W10); a row that changed gets no question and no request; one sentence after a removal, true of both. What remains is in section 7, and the API's otherwise in section 8, i. **A narrow review found it fixed in the design,** and found four smaller things, answered in the review file and here in W9, W12 and section 7 |
| D2 | Fixed: section 4 has two sentences for a 429, and names the three limits |
| D3 | Fixed as proposed: the check and the build are one expression in one function, and the guard is called a net (W2) |
| D4 | Fixed: W4 |
| D5 | Fixed the first way: the identifier is kept (W5); g is reworded |
| D6 | Fixed: after removing oneself the page leaves without the "signed out" reason and asks no session (W10) |
| D7, D8, D13 | Fixed by W10: the list is read again after every change, whatever came of it; the 404's sentence is in the list's notice and no longer claims a reading |
| D9, D10 | Fixed: no changing control until the list is here; "Read the list again" (W6) |
| D11, D21, D22 | Fixed: the sentences of section 4 |
| D12 | Not changed, and said: section 7 and section 8, d |
| D14 | Fixed: W1 |
| D15, D16 | Fixed: W9, W10, W12 |
| D17 | Fixed: W8; what the browser may still keep is in section 7 |
| D18, D29, D30 | Fixed: the header, section 2 and W3, section 7 |
| D19, D28 | Section 8 gains i to l; b's looseness against the plan's words is in section 7 |
| D20 | Fixed: W11 |
| D23 | Said in section 7 |
| D24, D25 | Fixed: W9 (the address in the question), W2 (ids by place, `key` allowed), W14, section 5 |
| D26, D27 | Fixed: section 6 names each, and says which checks are nets. "The address written as characters" is dropped as a test: it could not fail |
