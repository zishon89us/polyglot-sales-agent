# Plan: M4, handover and the dashboard's foundation

Status: **a draft, written before M3 is closed** · 2026-12-07 · follows
ADR 0013 and the plan of M3 · checked by a second agent; its report, and
what was done about it, is in `docs/reviews/`

`AGENTS.md` says that a milestone is not started until the one before it
meets its exit criteria. M3 does not yet: its baseline against a real
model waits for the maintainer's AWS steps (#365). On 2026-12-07 the
maintainer chose that this plan be drafted meanwhile. **That choice covers
this document and nothing else.** No M4 code, migration or unit issue is
made until M3 is closed, or the maintainer says otherwise again.

M4 gives the business's own people a way in. Until now a session that is
handed over waits for nobody: there is no staff, no sign-in and no
screen. M4 adds accounts by invitation, sign-in, the tenant's setup, a
list of customers who wait for a person, and the means to read a
conversation, take it over, answer and hand it back. This plan cuts M4
into eighteen units, U0 to U17, each meant for one pull request. It is a
plan: nothing in it is built.

## Exit criteria

From `AGENTS.md`, section 9: a session can be handed over, answered by
staff in the dashboard and handed back; tenant-isolation tests pass.

Things the agent cannot supply, and what waits for each:

| What | Who | Needed by | Where it is asked |
| --- | --- | --- | --- |
| M3 closed, or a second waiver | Maintainer | Every unit | #365; this plan's first paragraph |
| Answers to questions 1 to 7 below | Maintainer | The unit each names | `decisions-needed.md`, when this plan is merged |
| A speaker's reading of the texts staff and customers are shown | Maintainer | U9, U12, U13 (wording); every screen | Row 4, still open from M3 |
| A real channel to verify credentials against | Maintainer, with their own account | Not M4: see "What M4 is not" | — |

## What M4 is not

- No bookings, slots, reminders, business-data screens, metrics or
  settings screens beyond setup (M5).
- **No template is sent.** The follow-up to a customer whose reply window
  has closed (`handover_followup`; US-C14, 5 and 11 to 13) needs approved
  templates, which are M5's. Question 3 asks to move those criteria.
- No real WhatsApp and no real email. Credentials are verified against
  the stand-in channel only; email is written to a log, as the
  architecture says of development. Live sending is the maintainer's,
  with their own accounts (`AGENTS.md`, hard limits).
- No export or deletion of a contact's data, no retention job (M5, M6).
- No second pack, no operator screens. The operator keeps the command
  line (ADR 0011).

## What M3 left that M4 builds on

So that no unit rebuilds what exists (each is in `docs/STATUS.md`):

- **The handover record** (`handovers`, migration 0013; M3 unit U11): made
  for every reason code can detect, attached to a session, with the urgent
  mark; the customer is told once. Its states `in-progress`, `handed-back`
  and `answered` exist in the table and **nothing reaches them**: no staff.
- **Notices to a tenant** are queued and written to the log
  (decisions row 30). M4 sends them.
- **The tenant's settings and "is this tenant answering"** are loaded by
  an operator's command (row 34). M4 gives the owner a screen and adds
  the channel's credentials to the test.
- **One lock order** at the end of a turn (#347, 2026-12-05). A staff
  message and a takeover are new writers of a conversation and must
  keep it.
- **Open decisions that M4 inherits:** rows 30, 34, 53, 55, 59 and 61.
  Each unit below that touches one names it.

## Seven questions to settle before the units that depend on them

Each has the agent's proposal. A unit that needs an answer is not begun
on the proposal alone where the question is about people or money.

1. **The dashboard's shape** (U5 and every screen). ADR 0002 names
   Next.js. Proposed: one new app, `apps/dashboard`, that holds no
   business rule and no database access: every read and write goes
   through `apps/api`, which alone knows the session and the tenant
   (ADR 0008). The alternative, pages rendered by `apps/api` itself with
   no second framework, is smaller and has fewer dependencies; U1
   weighs both in an ADR and the maintainer chooses.
2. **How email leaves** (U2, U12). Proposed: an `EmailSender` interface
   with two adapters, a log writer (the default, and the only one in
   tests and CI) and SMTP configured by the environment. No provider's
   own API in version 1.0. An invitation link written to a log is a
   credential: U1 says who may read that log and for how long.
3. **The follow-up template** (US-C14, 5 and 11 to 13; #128, #140).
   Proposed: moved to M5 with the other templates. In M4 a handover
   whose reply window has closed is listed as unanswered and staff
   cannot write to that customer, which the screen says.
4. **The key that encrypts channel credentials** (U7; NFR-S5).
   Proposed: one key from the environment, never in the database;
   each stored value carries the key's identifier so that a key can be
   replaced. How a key is rotated is written down and not built.
5. **Tests in a browser** (U5, U14 to U16). Proposed: one browser test
   library, checked as `AGENTS.md` asks of any dependency, used for the
   end-to-end path of the exit criteria and for right-to-left text; all
   else is tested at the API.
6. **Who may take a session from another staff user** (US-D3, 3; #90,
   #180). The story says a second user "cannot send until it is
   released" and defines no release. Proposed: the holder releases; an
   owner may release anyone's; a hold ends by itself when its holder is
   removed (US-D7, 4) or after the dashboard session's idle time.
7. **What an agent may see** (US-D7, 2; #115, #198). The story lists
   what an agent can do and leaves several things unsaid. Proposed for
   M4: an agent reads conversations and the waiting list, answers, takes
   over and hands back; sees other users' names, not their addresses;
   sees no setup, credentials or users screen.

## Units and order

| Unit | What | Stories and criteria | Needs | Done when |
| --- | --- | --- | --- | --- |
| U0 | Read every M4 finding in full; settle those that are about documents; move what is not M4's | — | M3 closed | Every part of every open M4 issue has an end: fixed in a document, a named unit's, moved with a reason, or closed as overtaken |
| U1 | Three decisions written down | ADR 0008 (#156); a new ADR for email; a new ADR for the dashboard's shape | U0 | The password hashing library and its parameters, the cookie, the forgery protection and the lockout are recorded; questions 1, 2 and 4 are answered in ADRs the maintainer has read |
| U2 | Users, invitations, tokens and dashboard sessions in the database; the email sender; the operator's command that creates a tenant sends its owner an invitation | US-D10, 1; NFR-S8 | U1 | A tenant created by the operator has an invitation whose token is stored only as a hash, expires and is used once; the log writer shows the email and no test sends one; row-level security covers each new table, with the isolation test |
| U3 | Signing in: accept an invitation, sign in, sign out, the session on each request, lockout, lifetimes, password reset | US-D1, 1, 3 and 4; US-D10, 2 to 4; NFR-S6; #156, #224, #197 | U2 | Each criterion has a test at the API; the reset and the invitation answer alike for a known and an unknown address; the tenant of a request comes from the session row and from nothing the browser sends |
| U4 | Roles on every route, and the route inventory | US-D1, 2; US-D7, 2; NFR-S1, S8; question 7 | U3 | A test lists every route and fails on one with no declared role; a request for another tenant's resource is answered 404 on every route that takes an identifier; an agent is refused each owner-only route |
| U5 | The dashboard app: its skeleton, the sign-in, invitation and reset pages, the security headers, text shown as text only | US-D1; #155; question 1 and 5 | U1, U3 | `docker compose up` serves the dashboard; a person can accept an invitation and sign in in a browser test; a customer's text that holds markup is shown as written; the headers are tested |
| U6 | The tenant's setup | US-D6, 1, 2, 4, 5 (without credentials) and 7; row 34 | U4 | An owner fills in every required setting through the API; the tenant's state is evaluated again on each save; what is missing is listed; the operator's command and the API write the same rows |
| U7 | Channel credentials | US-D6, 3, 5 and 6; NFR-S5; #178, #220; question 4 | U6 | Credentials are verified against the stand-in channel, stored encrypted, shown never again in full, checked once a day; a check that cannot complete changes no state and is tried again within the hour; no log line holds a credential (scan) |
| U8 | Users of a tenant: invite, list, remove, change a role | US-D7, 1, 3, 4 (with U9) and 6; #101 | U4 | An owner invites an agent; a removed user's sessions end at once; the last owner cannot remove or demote themselves |
| U9 | **The handover, finished:** the hold, a takeover, a hand-back, the outcomes, and what happens when a session ends | US-C6, 7 to 9; US-D3, 2 to 5; US-D7, 4; #80, #90, #138, #143, #180; question 6 | U4; design note first | Each state and transition of the state machine's section 2 that M4 owns is reached by a test; a takeover discards an assistant reply not yet sent; a hand-back with and without a staff message ends as the story says; the lock order holds, by a test of the kind #381 added |
| U10 | Reading: the waiting list and a conversation | US-C14, 1, 9 and 10; US-D3, 1; #183, #198, #204 | U9 | The list gives reason, waiting time, urgent first, unanswered with its date; a conversation gives its whole history with who sent each staff message; both are tested for another tenant's rows |
| U11 | A staff member's message | US-D3, 6 to 8; US-D7, 5; decisions row 61 (in part); #88; the disclosure's D7 (#334) | U9, U10; design note first | A message inside the reply window is sent free-form and stored with its sender; outside it, refused with a reason; to a contact who only asked to stop, refused; one submitted before its sender's removal is still sent |
| U12 | The email that tells staff | US-C14, 2 and 3; rows 30 and 59; #148, #221 | U2, U9; design note first | At most one email per tenant in five minutes, listing all who wait, with no customer text; three failed attempts are logged and the list stays the record; M3's logged notices are sent by the same sender |
| U13 | Overdue: the escalation clock and the holding message | US-C14, 4 and 6 to 8; #81 | U9, U12; design note first | The clock counts only inside business hours, stops at closing and goes on at opening; an overdue handover is first on the list; one holding message goes only while the session and the reply window are open |
| U14 | Screens: the waiting list and the conversation | US-C14, 1; US-D3 | U5, U10, U11 | In a browser test: a handed-over session is on the list, opened, taken, answered and handed back; right-to-left text is shown right to left; a second user sees who holds it and cannot send |
| U15 | Screens: setup and users | US-D6; US-D7 | U5, U6, U7, U8 | In a browser test: an invited owner completes setup and the tenant is answering; an owner invites an agent, who sees no setup |
| U16 | End to end, and isolation | The exit criteria; NFR-S1 | U13, U14, U15 | `docker compose up`, then one scripted path: a customer asks for a person, staff are told, a staff user answers in the dashboard and hands back, the assistant answers the next message with the staff messages as context; the isolation tests cover every table and route M4 added |
| U17 | Close | — | U16 | README, traceability and STATUS say what is so; the retro is written; the tag is the maintainer's |

The order is the "Needs" column. Two lines of work can go side by side
after U4: the tenant's side (U6, U7, U8, U15) and the handover's side
(U9 to U14). They are worked one at a time all the same, as M3 was.

## How the units are worked

As in M3 (`AGENTS.md`, sections 2 and 11; ADR 0013):

- A pull request is opened as a draft and marked ready only when its
  review, and the check of any High finding's fix, are in.
- **A design note with its cases as a table comes before the code, and is
  reviewed before the build,** for U3 (who is let in), U4 (who may see
  what), U7 (a secret), U9, U11, U12 and U13 (what a customer and a
  staff member are told, and when).
- Each finding listed under a unit is read in full in that unit's note
  and answered there. **The lists below were made from the findings'
  titles.**
- A new dependency is checked for licence, upkeep and known faults and
  recorded in its pull request. Foreseen: a password hashing library
  (U1, U3), the dashboard's framework (U5), a browser test library
  (U5), perhaps an SMTP library (U2).
- Every screen's text is English only until a speaker reads the others
  (row 4).
- An issue is opened for each unit when this plan is merged **and M3 is
  closed**.

## Findings by unit

Assigned by title; U0 reads each in full and may move it.

- **U0 (documents):** #103, #110, #133, #182, #191, #192, #193, #201,
  #204 (names), #231.
- **U1:** #156.
- **U3:** #197, #224.
- **U4:** #115, #198.
- **U5:** #155.
- **U7:** #178, #220.
- **U8:** #101.
- **U9:** #80, #90, #138, #143, #180, #181.
- **U10:** #183.
- **U11:** #88.
- **U12:** #148, #221.
- **U13:** #81.
- **Proposed to move to M5 with the templates:** #84, #128, #140.
- **Not placed yet, for U0:** #74, #89, #95, #114, #142, #230, #282,
  #293, and the story issues' own open parts (#10, #15).

## What could make this plan wrong

- **It was written before M3 closed.** The baseline may change the
  prompt or the checks, and a change to how a turn ends would reach U9
  and U11.
- **Eighteen units is a guess,** as M3's nineteen were; M3 took more
  pull requests than units. U3, U9 and U14 are the likeliest to split.
- **The dashboard is the first user interface in this repository.**
  Nothing here has been tested in a browser, and no unit before U5 shows
  whether the proposed shape holds. If question 1 is answered with the
  smaller alternative, U5, U14 and U15 change and question 5 may fall
  away.
- **The handover's state machine was designed in M1 and built in part in
  M3.** U9's note may find that the part built does not fit the rest:
  the hold has no place in it yet (#180).
- **Moving the follow-up to M5 (question 3) leaves a customer whose
  window has closed with no answer in M4** but the list. A "no" adds
  templates to M4, which is a milestone's worth of M5.
- **Authentication is security-critical and new here.** ADR 0008 asks
  that as little of it as possible be original; the plan still has the
  session, the lockout and the tokens written in this repository,
  around a library's hashing. U1 may choose a library that does more.
- **The findings were assigned by title,** and nine are not placed.
- **Nothing here meets a real channel or a real mailbox.** The exit
  criteria can be met against stand-ins only.
