# M4 unit U11b: a staff user's display name (design note)

Status: **proposed, revised after its design review**, 2026-12-30. The
review is `docs/reviews/2026-12-30-design-m4-u11b-display-name.md`; it
found two things that would have stopped invitations being accepted,
and section 9 answers each finding. **The maintainer answered section 8 on
2026-12-30: every choice as proposed.** **Built so far** (section 10, 1 and 2): the record, the
rule of section 3, the API, the invitation page's field, the form on
the home page and the name in the owners' list. **Not built:**
everything that shows a colleague's name to an agent (3); the job
that empties a removed user's name with their address.

Why: decisions row 68, answered by the maintainer on 2026-12-30. Staff
are shown who holds a conversation and who sent a staff message; an
agent is never shown a colleague's email address; and users have only
an address. The answer: **users get a display name that they set
themselves, and that name is shown.** No unit of the M4 plan held this
work. Requirements: US-D3, 3 ("they see who holds it"); US-D7, 2 (an
agent's limits); #198.

## 1. What is honest to say first

- **A name a person types is not checked against anybody, and it can
  be used to pass for a colleague.** A user can call themselves
  anything section 3 allows: a colleague's name, the owner's,
  "Owner". An agent looking at a conversation sees only the name of
  who holds it or wrote in it, and cannot tell two users of one name
  apart. What limits this: every user of a business was invited by its
  owner; an owner is also answered who it is (N5); a name can be
  changed a few times a day and no more (N3); and nothing is decided
  by a name: who may do what is decided by the user's identifier and
  role, as before. It is a new entry in the threat model.
- **What a colleague was called at the time is not kept.** A past
  message shows its sender's present name, and the audit log records
  that a name changed, not what from or to.
- **It is personal data of staff,** the first the product stores of
  them beside an address. Section 5 says where it goes and where never.
- **Users who accepted their invitation before this unit have none.**
  They are asked for one, and until they give it they are shown to
  colleagues as "another user". Everybody who accepts one afterwards,
  a business's first owner too, gives a name there.
- **Nothing shows an agent a colleague's name yet.** The places that
  will (the holder of a handover, the sender of a staff message) are
  units U13 and U14. Since 2026-12-31 a person is shown their own
  name, and an owner sees names in the list of users.

## 2. The rules

| # | Rule |
| --- | --- |
| N1 | **A user has at most one display name,** null until they set it. It is theirs: only the signed-in user sets or changes their own. An owner cannot set or change another user's (section 8, d) |
| N2 | **It is asked for when an invitation is accepted:** the form that sets the password has a field "Your name", and the request is refused without one. A password reset asks for none and changes none; a reset sent with a name is refused as malformed |
| N3 | **It can be changed by its user,** signed in, by one request about themselves, **at most five times in 24 hours,** counted from the audit log. A change to the name they have writes nothing. The change is in the audit log as a fact, without the old or the new name |
| N4 | **A user with no name is asked for one** on the dashboard's home page after signing in, and can use the dashboard without giving it (section 8, g) |
| N5 | **Who is shown it:** every staff user of the same tenant, wherever a colleague is named: the holder of a handover, the sender of a staff message, the owners' list of users. **An agent is shown names and never an address.** An owner is shown both in the list of users, as today, **and is answered the user's identifier beside the name of a holder or a sender,** which their list resolves to an address: an owner can always tell who it was |
| N6 | **Who is never shown it:** the customer (a staff member's message is not signed with it, and the export of a contact's data holds no staff name; section 8, f), the model (as a contact's name is not; AGENTS.md section 7), another tenant, and the logs, which name a user by identifier |
| N7 | **A removed user's name is kept as long as their address is and no longer:** it is set to null by the rule that empties `users.email`, twelve months after the removal, in the same statement. **That rule is designed and its job is not built** (the data model's list of personal data); until it is, a removed user's name and address both stay. An invitation taken back never had a name. Until then it is shown on what they did, marked as removed; afterwards those say "a removed user" (section 8, e) |
| N8 | **Two users of one tenant may have the same name.** Nothing depends on it being unique, and a rule against it would tell a user that a colleague's name is taken. An owner can tell them apart (N5); **an agent cannot** (section 8, c) |

## 3. What a name may be

One function in `packages/core` decides it, for the API. (As
written first, the dashboard was to check with it too; as built, the
page checks nothing and shows the API's refusal.) It takes what was typed and gives the
name to store, or refuses. In this order:

| Step | Rule | Why |
| --- | --- | --- |
| 1 | Normalise to NFKC | One stored form; fullwidth and other look-alike forms of a letter become the letter, and a fullwidth "@" becomes "@" |
| 2 | **Refuse** any code point of the categories control (Cc), format (Cf), line and paragraph separator (Zl, Zp), surrogate, private use and unassigned (Cs, Co, Cn), and any with the property Default_Ignorable_Code_Point. **Two exceptions, tested before the refusal since both are format characters: U+200C and U+200D,** the joiners Urdu, Hindi and Bengali names need, and only after a character of the Arabic, Devanagari or Bengali script and before one that is neither white space nor the end. Also refused here: marks that enclose a character, and four symbols that draw as a blank (U+2800, U+FFFC, U+1D159, U+16FE4) | A name must not reorder, hide or blank the line it is shown in. Tab and newline are refused here, not turned into spaces. The blank "letters" (U+3164 and its kind) are default-ignorable and go here too. So do the variation selectors, and with them an emoji written with one: none of the six languages' names needs them. "Unassigned" is by the server's version of Unicode; the browser's first check may differ on a new character, and the server decides |
| 3 | Each run of white space (the Unicode property) becomes one U+0020; white space at the ends is removed | " Sara  Khan " is "Sara Khan" |
| 4 | 1 to 60 code points | A screen's row; `char_length` in the table counts the same |
| 5 | At least one letter that is one by itself (not a modifier letter alone). No combining mark first, and at most four in a row | "Your name"; a mark first would sit on whatever the page prints before the name, and a stack of marks runs into the lines around |
| 6 | No "@" | So an address is not typed or autofilled into the field by mistake. It does not stop a user writing their own address out in words |
| 7 | Not one of the dashboard's own words for a user with no name or for the reader ("another user", "you", "nobody", "a removed user", in each language the dashboard has), compared without case, marks, punctuation, symbols and joiners, so "You!" and a "you" with an accent are refused too | A name must not read as the interface speaking. **Not caught:** a letter of another script that looks like a Latin one |

"O'Neil", "Abd al-Rahman" and "Dr. Sara" pass. A name is shown as text
and never as markup: the dashboard has no way to put raw markup on a
page (its boundary test forbids it).

## 4. The API

Roles are the API's own: `agent` is any signed-in user.

| Operation | Route | Role | Change |
| --- | --- | --- | --- |
| `acceptInvitation` | `POST /api/v1/auth/invitations/accept` | public, with the link's token | The body is a schema of its own, `TokenPasswordName`: `token`, `password`, `display_name`, all required. `TokenPassword` stays for the reset. A body without the key is 400 `malformed`, as for any missing key; a value that is not a string, or a string section 3 refuses, is 422 at `display_name`, as a token that is not a string is at `token` |
| `confirmPasswordReset` | as it is | public | Unchanged: a body with `display_name` is 400 `malformed`, and no name changes |
| `changeOwnName` (new) | `PUT /api/v1/session/display-name` | `agent` | Body `{ "display_name": … }` and nothing else. **200 with the `Session`,** so the page has the new name without asking again. 422 at the field; 429 with `Retry-After` past N3's limit, counted under the user's row lock so that two requests at once cannot both pass. It takes the user from the session and can name no other. No recent sign-in is asked for |
| `getSession` | as it is | `agent` | `user.display_name`, a string or null |
| `listUsers` | as it is | `owner` | Each user gains `display_name`, a string or null |
| the `Handover` schema | with unit U14's routes, which also put `held` in the place of `held_by_user_id` | `agent` | `held_by_name`: a string only when `held` is `another` and that user has a name, otherwise null. So a hold that is not in force names nobody. For an owner also `held_by_user_id`, with the same rule |
| a staff message (U14) | U14's note defines it | `agent` | By this note's rules: `sent_by_name`, null when the sender has no name or it was emptied; for an owner the sender's identifier too |

**Where the name is checked in `acceptInvitation`:** beside the
password's own check, before the link is looked up and before any
password is hashed. A bad name therefore costs no hash, on a public
route, and uses up no link. The name that passed is given to the step
that uses the link together with the link's kind, so that a reset has
no way to carry one; that step sets it in the statement that sets the
password.

`changeOwnName` is a changing route: it has the origin and forgery
checks of every one, is in the route inventory with its role, and is
counted by the limit on a signed-in session's requests.

## 5. Where the name goes

| Place | Holds it? |
| --- | --- |
| `users.display_name` | Yes: the one place it is stored |
| The dashboard, in the session's answer and wherever a colleague is named | Yes, as text |
| The audit log | No: `user.name-changed`, the user's identifier, nothing else. No existing entry holds an address either |
| The application's logs | No |
| A prompt, a trace, anything sent to the model | No |
| A message to a customer | No |
| An email to staff (U15) | U15's note decides; it may hold a colleague's name and never a colleague's address, since agents receive it |
| The export of one contact's data (US-D5) | No: a staff member's message in it has no sender's name |
| Retention | As `users.email`: emptied by the same rule, whose job is not built yet (N7); deleted with the tenant. A row for it goes into the data model's list of personal data |

## 6. The table

Migration 0029: `users.display_name text`, null allowed. Its check is
written with explicit code-point ranges, as the table's other checks
are, and refuses **less** than the API: not empty; at most 60
characters; no "@"; no U+0020 at either end and no two together; none
of U+0000 to U+001F, U+007F to U+009F, U+2028, U+2029, U+202A to
U+202E and U+2066 to U+2069. Everything the API accepts the table
stores, the joiners included; a test holds that over the API's own
list of names. The API's function is the complete rule.

The tenant's role is granted `UPDATE (display_name)` on `users`, which
it has by column; `INSERT` stays as it is, since an invitation makes a
user with no name. **The cross-tenant role is granted nothing of it.**
The session's row and its answer gain the field.

## 7. Tests

- **Section 3,** as a table of names: for each step one that breaks it
  and one that just keeps it; names in Arabic, Urdu, Hindi, Bengali,
  Tagalog and English that pass, the joiners among them; a joiner at an
  end or beside a space, U+3164 alone, a tab, a newline, a fullwidth
  "@", and each of the dashboard's own words, that fail. The same list
  through the table: everything the function accepts is stored.
- **N1:** a user changes their own name and the answer is their
  session with it; a body with any other key, a user's identifier
  among them, is 400 and no row changes; another user's row is
  unchanged after it.
- **N2:** an invitation accepted with no `display_name` key is 400 and
  with a bad one 422 at the field; in both the link still works and
  **no password was hashed**; with a good one the user has the name; a
  reset with a `display_name` is 400 and with none changes no name; a
  first owner's invitation behaves the same.
- **N3:** the audit entry, with no name in it; the same name again
  writes no entry and no row; the sixth change in 24 hours is 429.
- **N5, N6:** over every route of the inventory that an agent may call,
  no answer holds another user's address (written over the inventory's
  list, so that it bites when U13 and U14 add routes); the cross-tenant
  role's read of the column is refused; a name refused by the API, and
  one refused by the table, is in no line the API logs.
- **N7:** a removed user's name is still on their row. That it is
  emptied with the address is a test for the job that does that, when
  it is built.
- **N8:** two users of a tenant are stored with one name.
- **Migration:** up, down and up again with named users.
- **Not tested here:** N4's prompt and the other screens (the second
  pull request, but for the invitation page, which is in the first);
  the holder's name on a handover and the sender's on a message, the
  owner's identifier beside them, the contact's export and the prompt
  the model is given after a hand-back (U13, U14, M5), which this note
  gives the rules for.

## 8. For the maintainer

The maintainer chose that users set their own name. These are the
note's own choices within that:

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | A name is required when an invitation is accepted (N2). **This changes a form and a request that exist and are tested;** the page and the API change in one pull request. The two are separate services and do not switch at one instant: a page left open across the deployment is refused once, with the general message; no link is used up, and opening the link from the email again works | Optional there too, and asked for later |
| b | Section 3: 1 to 60 characters, at least one letter, no "@", look-alike forms folded to the plain letter, nothing that reorders, hides or blanks text, not the dashboard's own words | Other limits |
| c | Two users of a tenant may have the same name; **an agent then cannot tell them apart, an owner can** (N8, N5) | Unique within a tenant, and the second user is told to choose another, which tells them a colleague's name |
| d | An owner cannot set or change another user's name (N1) | An owner may correct one |
| e | A removed user's name is kept as long as their address: emptied twelve months after the removal, and shown until then on what they did, marked as removed (N7) | Emptied at removal, and their past messages say "a removed user" at once; or kept until the tenant is deleted |
| f | The name is never sent to a customer, in a message or in the export of their data (N6) | A staff member's message is signed with it |
| g | A user with no name is asked on the home page and may go on without one; colleagues see "another user" (N4) | They cannot use the dashboard until they give one |
| h | **Nobody is told when a colleague changes their name, and what they were called before is not kept;** a user may change it five times in 24 hours (N3) | The audit log keeps the old and new name, which is personal data in a log; or owners are shown a history |
| i | An owner is answered who a holder or a sender is, by identifier, beside the name (N5) | An owner sees no more than an agent there |

## 9. The design review's findings, answered

Two High findings, G1 and G2: as first written the note named a route
that does not exist, and split the work so that the invitation page
would have been refused by the API between two pull requests. **A
narrow review of those two follows; nothing is built before it.**

| Id | Answer |
| --- | --- |
| G1 (High) | Fixed: section 4 names the route that is served, `POST /api/v1/auth/invitations/accept` |
| G2 (High) | Fixed: section 10 puts the invitation page's field in the pull request that makes the API require it, and section 8 (a) says the choice changes a flow that exists |
| G3 | Fixed: section 4 says which refusal is 400 and which 422; section 7 tests each |
| G4 | Fixed: section 4 says where the name is checked, before the link and before any hash, and that the link's step sets it with the password |
| G5 | Fixed: a schema of its own for acceptance; the reset's is unchanged and refuses a name |
| G6 | Fixed: section 1 says who has no name; a first owner gives one at acceptance |
| G7 | Fixed: N7 and section 5. The name is emptied by the address's own rule, and no export of a tenant is claimed. Reading for it showed that the rule's job is not built for the address either; N7 says so. Put to the maintainer as (e) |
| G8 | Fixed: section 5 and N6: a contact's export holds no staff name |
| G9, G10, G11 | Fixed: section 3 is an ordered list of steps with the categories and the two excepted code points named |
| G12 | Fixed: NFKC, and the reason for refusing "@" is no longer overstated |
| G13 | Fixed in part: section 1 states the risk; the dashboard's own words are refused; an owner is answered who it is (N5; section 8, i); that an agent cannot tell two of one name apart is put to the maintainer (c); `threat-model.md` is among the documents of section 10. **Not mitigated:** an agent can still take the owner's own name |
| G14 | Fixed in part: a limit of five changes in 24 hours and no entry for an unchanged name. **Accepted and stated** (section 1; section 8, h): what a colleague was called before is not kept |
| G15 | Fixed: section 6. Explicit ranges that refuse less than the API, and a test over the API's list |
| G16, G17 | Fixed: section 4's rows for the handover and the message |
| G18, G19 | Fixed: the role is `agent`; the answer is the session |
| G20 | Fixed: section 6; no grant to the cross-tenant role, with a test |
| G21 | The rule is in N6 and the test is named for U14; the two requirements' wording is among the documents of section 10 |
| G22 | Fixed: section 5 |
| Tests | The four that could not fail are rewritten as the review proposed; the missing ones are named |

**The narrow review** (Part B of the review file): G1 and G2 fixed, no
new High finding. Its two Medium and seven Low findings are answered
in the text: what happens to a page left open across a deployment
(section 8, a); the page's message for a refused name (section 10);
how the link's step takes the name; the order of the joiners'
exception; the limit's lock and `Retry-After`; a value that is not a
string. The tests that call the acceptance route or the link's step,
which the first pull request changes, are in the API's sign-in tests,
the dashboard's and its browser journey, and four files of the
database's.

**The code's review** (`docs/reviews/2026-12-30-gate4-display-name.md`)
found one High fault in the rule as first built: a joiner was let
through between any two characters, so "you" with one inside it was a
name. Section 3 above is the rule as corrected. Three tests this
note's section 7 names are **not written**: over every route an agent
may call, that no answer holds another user's address (no such route
answers anything of another user yet; it is due with unit U13's
first); the migration down and up again with named users; and a name
refused by the table in no log line (the API refuses first, so the
table is not reached).

Not checked by the review or the author: what PostgreSQL writes to its
own log when a check refuses a row. The table's check refuses less
than the API so that this does not happen for a name; the test of
section 7 holds that.

## 10. What is built in which pull request

1. **The record, the API and the invitation page together:** migration
   0029; the function of section 3 in `packages/core`;
   `acceptInvitation` with the page's field "Your name" and the
   page's own message for a name refused (today any refusal there
   that is not the link's is shown as the password's);
   `changeOwnName`, `getSession`, `listUsers`; `openapi.yaml`, `api.md`, `data-model.md` and
   its list of personal data, `threat-model.md`, the route inventory.
2. **The other screens:** the form on the home page; the name in the
   owners' list. **Built** (2026-12-31): the home page says the
   stored name, or that none is given and what colleagues see
   meanwhile, and takes a new one; the owners' list shows a name
   before the address of whoever has given one. The page sends what
   was typed and shows what the API stored, from the change's own
   answer; it checks nothing itself. A 429 is said in one sentence
   for N3's limit and the session's general one: the API answers both
   with one code, and the page cannot tell them apart.
3. **With U13 and U14:** the holder's name on a handover, the sender's
   on a staff message, the owner's identifier beside them, the prompt
   and the export without a name, and NFR-V2's and V7's wording.
