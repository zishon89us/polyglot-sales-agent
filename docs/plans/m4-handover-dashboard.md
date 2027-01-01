# Plan: M4, handover and the dashboard's foundation

Status: **a draft, written before M3 is closed** · 2026-12-07 · follows
ADR 0013 and the plan of M3 · the first draft was checked by a second
agent, whose report and what was done about it are in
`docs/reviews/2026-12-07-m4-plan.md`; **the rework below has not been
checked again**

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
into twenty-one units, U0 to U20, each meant for one pull request. It is
a plan: nothing in it is built.

## Exit criteria

From `AGENTS.md`, section 9: a session can be handed over, answered by
staff in the dashboard and handed back; tenant-isolation tests pass.

Things the agent cannot supply, and what waits for each:

| What | Who | Needed by | Where it is asked |
| --- | --- | --- | --- |
| M3 closed, or a second waiver | Maintainer | Every unit | #365; this plan's first paragraph |
| Answers to questions 1 to 8 below | Maintainer | The unit each names | `decisions-needed.md`, rows 62 to 69; row 70 came from U0 |
| Approval of the reference screenshots for right-to-left text (NFR-U1) | Maintainer | U17 | Asked in U17's pull request |
| A speaker's reading of the texts staff and customers are shown | Maintainer | U12, U14, U15, U16 (wording) | Row 4, still open from M3 |
| A real channel and a real mailbox | Maintainer, with their own accounts | Not M4: see "What M4 is not" | — |

## What M4 is not

- No bookings, slots, reminders, business-data screens, metrics or
  settings screens beyond setup (M5). Of US-D7, 2, "manage bookings and
  record attendance" is M5's.
- **No template is sent.** The follow-up to a customer whose reply window
  has closed (`handover_followup`) needs approved templates, which are
  M5's. Question 3 asks to move US-C14, 5, 11 to 15 and 19.
- No real WhatsApp and no real email. Credentials are verified against
  the stand-in channel only. Live sending is the maintainer's, with
  their own accounts (`AGENTS.md`, hard limits).
- No export or deletion of a contact's data, no retention job (M5, M6).
- No second pack, no operator screens. The operator keeps the command
  line (ADR 0011).
- The dashboard is in English (`AGENTS.md`, section 1); a conversation's
  text is shown in its own direction.

## What M3 left that M4 builds on, finishes or takes out

So that no unit rebuilds what exists, and none forgets what M3 did only
for want of staff (each is in `docs/STATUS.md` or the data model):

- **The handover record** (`handovers`, migration 0013; M3 unit U11).
  Built, by the traceability table: US-C6, 1 to 6 and 9, the first half
  of 8, and of 10 all but the email; US-C12, 4 (the maintainer's answer
  to row 29). US-C14, 9 (the assistant does not answer a handed-over
  session) is built too, and U13 shows such a message. Only
  `waiting`, `detached` and `closed-unanswered` with reason `expired`
  are entered. **Not built:** the columns for staff, the escalation
  clock and the follow-up (`held_by_user_id`, `answered_at`,
  `urgent_notified_at`, `overdue_at`, `holding_message_id`, the two
  clock columns, the two follow-up columns); the 7-day timer.
- **M3 detaches a handover 24 hours after it was attached,** since
  nobody could reply. The data model says M4 takes that out: U12.
- **Invariants H1 and H3** (one open handover per contact; attached
  exactly while waiting or in progress) are held by constraints, and the
  state machines say each "must be a test in M4": U11.
- **Notices to a tenant** are queued and written to the log (row 30).
  M4 sends them: U15.
- **The tenant's settings and "is this tenant answering"** are loaded by
  an operator's command (row 34). Messages that arrive while a tenant is
  not answering are marked and nobody sees them: no list exists. U8, U9
  and U13.
- **The emergency phrase list and what a match does** (row 53), **and the
  turn cap that ends in a handover nobody answered** (row 55): unanswered
  rows whose effect staff now meet. U11 reads both in its note.
- **One lock order** at the end of a turn (#347, 2026-12-05). A staff
  message and a takeover are new writers of a conversation and must
  keep it: U11, U14.
- **Open decisions that M4 inherits:** rows 30 (U15), 34 (U8), 53 and 55
  (U11), 59 (U15) and 61 (U14).

## Eight questions to settle before the units that depend on them

Each has the agent's proposal. A unit that needs an answer is not begun
on the proposal alone where the question is about people or money.

1. **The dashboard's shape** (U6 and every screen). ADR 0002 names
   Next.js, as a client of the API. Proposed: as decided, one new app,
   `apps/dashboard`, that holds no business rule and no database access.
   The alternative, pages rendered by `apps/api` itself with no second
   framework, is smaller and has fewer dependencies but changes ADR
   0002; U1 weighs both and the maintainer chooses.
2. **How email leaves** (U3, U15). Proposed: an `EmailSender` interface
   with two adapters, a log writer for development and tests, and SMTP
   configured by the environment. **In production the log writer is
   refused,** as the stand-in model is (row 30, #165). An SMTP account
   is the maintainer's to open, and none is needed before a live run.
   An invitation link in a development log is a credential: U1 says so
   where the log is described.
3. **The follow-up template** (US-C14, 5, 11 to 15 and 19; #84, #128,
   #140). Proposed: moved to M5 with the other templates, and the 7-day
   timer with it. In M4 a handover whose reply window has closed is
   listed as unanswered; staff can answer it once the customer writes
   again (criterion 17), close it (18), or leave it to expire (20).
4. **The key that encrypts channel credentials** (U9; NFR-S5).
   Proposed: one key from the environment, never in the database; each
   stored value carries the key's identifier so that a key can be
   replaced. How a key is rotated is written down and not built.
5. **Tests of the dashboard** (U6, U7, U17, U18). `AGENTS.md`, section 8,
   asks for component tests and one browser flow for each main screen,
   and the NFRs for an accessibility check (NFR-U2, axe-core), a 360 px
   viewport (NFR-U3), a page-load audit (NFR-P4) and reference
   screenshots of right-to-left text (NFR-U1). Proposed: one browser
   test library and the axe-core rule set, each checked as any
   dependency is; the screenshots are made by the agent and **approved
   by the maintainer**, who is the only one who can say they are right.
6. **Taking a session from another staff user** (US-D3, 3; #90, #180).
   `releaseHandover` exists in the API's design (decision 5) and
   `held_by_user_id` in the data model; the state machines name no
   release. Open: may an owner release another user's hold, and does a
   hold end by itself? Proposed: yes for an owner; a hold ends when its
   holder is removed (US-D7, 4) and when the holder's dashboard session
   ends.
7. **What an agent is shown of other people** (#115, #198). The API's
   design, section 5, already lets an agent read the tenant, its
   settings and the channel's status, and nothing of users. Proposed:
   kept as designed, with one addition: a staff message and a hold show
   the user's name, not an identifier and not an address.
8. **The limits that #156 left unset** (U1, U4, U5): sign-in and reset
   requests from one source, and a ceiling for any signed-in session.
   Proposed in U1's ADR, with the reasoning; they are the agent's
   figures until measured.

## Units and order

| Unit | What | Stories and criteria | Needs | Done when |
| --- | --- | --- | --- | --- |
| U0 | Read every M4 finding in full; settle those about documents; move what is not M4's; write each unit's scope | — | M3 closed, or as it was done, the maintainer's choice of 2026-12-08 | Every part of every open M4 issue has an end: fixed in a document, a named unit's, moved with a reason, or closed as overtaken; this plan has a scope section for each unit |
| U1 | Decisions written down | ADR 0008 amended (#156; T20 to T24); a new ADR for email; ADR 0002 confirmed or changed; questions 1, 2, 4, 8 | U0 | Recorded and read by the maintainer: the hashing library and its parameters; the cookie; forgery protection; a new identifier at sign-in; other sessions ended on a changed password; links built from a configured address; equal answers and timing for known and unknown addresses; the two limits; the email adapters and the production guard; the key |
| U2 | Users, dashboard sessions and tokens in the database | US-D10, 3; NFR-S1, S8, O4 | U1 | The tables of the data model exist with row-level security; a token is stored only as a hash; the isolation test covers each; each migration's way back is tested |
| U3 | The email sender, the owner's invitation from the operator's command, and the operator's alerts | US-D10, 1; row 30; #282 | U2 | A tenant created by the operator has an invitation that expires and is used once; an operator's alert is sent; the log writer shows each email; the worker refuses the log writer in production; no test sends an email |
| U4 | Signing in | US-D1, 1, 3 and 4; US-D10, 2 and 4; NFR-S6; T20 to T24; #156, #197, #224 | U3; design note first | A test at the API for each: accept an invitation, sign in, sign out, the session on every request, both lifetimes, the lockout, the limit by source, a changed password and a reset each end the other sessions, the forgery token is required on every request that is not a GET; the tenant comes from the session row only; sign-in events are in the audit log |
| U5 | Roles on every route, and the route inventory | US-D1, 2; US-D7, 2; NFR-S1, S8; question 7 | U4; design note first | A test lists every route and fails on one with no declared role, and on one that the OpenAPI file does not have or has differently; another tenant's resource is answered 404 on every route that takes an identifier; an agent is refused each owner-only route; the ceiling for a signed-in session is applied |
| U6 | The dashboard app's skeleton | #155; NFR-M4, O1; questions 1 and 5 | U1 | `docker compose up` serves the dashboard, still in five commands from a clone; CI builds it and its image and scans the image; the security headers are tested; a customer's text that holds markup is shown as written; a component test, a browser test and the accessibility check each run once in CI |
| U7 | Pages: invitation, sign-in, reset, change of password | US-D1; US-D10; NFR-U2, U3, P4 | U4, U6 | In a browser test a person accepts an invitation, signs in, is locked out, resets; each page passes the accessibility check and the 360 px test |
| U8 | The tenant's setup, at the API | US-D6, 1, 2, 4, 5 (settings) and 7; row 34 | U5 | An owner fills in every required setting; the state is evaluated again on each save and what is missing is listed; the operator's command and the API write the same rows; each change is in the audit log |
| U9 | Channel credentials, and the tenant that stops answering | US-D6, 3, 5 and 6; NFR-S5; state machines, section 9; #178, #220; question 4 | U8, U3; design note first | Credentials are verified against the stand-in, stored encrypted, never shown again in full, checked daily; an authentication error on any call makes them unverified; on entering not-answering for that reason the tenant and the operator are emailed once; a check that cannot complete changes nothing and is tried again within the hour; no log line holds a credential (scan); each change is in the audit log |
| U10 | Users of a tenant | US-D7, 1, 3 and 6; #101 | U5 | An owner invites an agent; a removed user's sessions end at once and the user is kept as an actor; the last owner cannot remove or demote themselves; each change is in the audit log |
| U11 | **The handover with staff:** the columns, the hold, a takeover, a hand-back | US-C6, 7 (hand-back) and 9 (for the reason `staff`); US-D3, 2 to 5; US-D7, 4; H1, H3; rows 53, 55; #80, #90, #138, #143, #180; question 6 | U10; design note first | The staff columns exist; a takeover discards an assistant reply not yet sent; a second user is refused while another holds; a hand-back with and without a staff message ends as the story says; a removed holder's sessions return unheld; H1 and H3 each have a test that tries to break it; the lock order holds, by a test of the kind #381 added |
| U12 | How a handover ends | US-C6, 7 (inactivity) and 8; US-C14, 16, 18, 20 and 21 | U11; design note first | (M3's detachment after 24 hours was this unit's to take out; since the unit's design review it is U14's, which first lets staff answer.) A session that ends leaves an answered handover `answered` and an unanswered one listed; staff close one with a reason; one unanswered for 14 days after its session ended expires; every ended handover has exactly one outcome, by a constraint and a test |
| U13 | Reading: the waiting list, a conversation, and what arrived while not answering | US-C14, 1, 9 (shown) and 10; US-D3, 1; state machines, section 9 (the list); API decision 3; #181, #183 | U12 | The list gives reason, waiting time, urgent first, unanswered with its date; a conversation gives its whole history and who sent each staff message; messages received while not answering are listed until dismissed or the customer writes again; how often the dashboard asks again is set; all tested for another tenant's rows |
| U14 | A staff member's message | US-D3, 6 to 8; US-D7, 5; US-C14, 17; row 61 (in part); #88; the disclosure's D7 (#334); T30 | U10, U13; design note first | A message inside the reply window is sent free-form, stored with its sender and in the audit log; `answered_at` is set when the channel accepts the first; outside the window, refused with a reason; to a contact who only asked to stop, refused; one from a detached handover attaches the current session; one submitted before its sender's removal is still sent; **M3's detachment after 24 hours is taken out** (moved here from U12; the list of what changes with it is in `design/notes/m4-u12-handover-ends.md`, section 6) |
| U15 | The emails that tell staff | US-C14, 2 and 3; US-C6, 10 (the email); rows 30 and 59; #148, #221 | U3, U12; design note first | At most one email per tenant in five minutes, listing all who wait, with no customer text; **an emergency is emailed at once, outside that limit, once for its handover, at most five an hour for a tenant,** and the next ordinary email's subject says urgent; three failed attempts are logged and the list stays the record; M3's logged notices go by the same sender |
| U16 | Overdue: the escalation clock and the holding message | US-C14, 4 and 6 to 8; #81 | U12, U15; design note first | The clock counts only inside business hours, stops at closing and goes on at opening; an overdue handover is first on the list after urgent ones; one holding message goes only while the session and the reply window are open |
| U17 | Screens: the waiting list and the conversation | US-C14, 1; US-D3; NFR-U1, U2, U3, P4 | U7, U13, U14 | In a browser test: a handed-over session is on the list, opened, taken, answered and handed back; a second user sees who holds it and cannot send; Arabic and Urdu fixtures match screenshots the maintainer approved; both screens pass the accessibility, 360 px and page-load checks |
| U18 | Screens: setup and users | US-D6; US-D7; NFR-U2, U3, P4 | U7, U8, U9, U10 | In a browser test: an invited owner completes setup and the tenant is answering; an owner invites an agent, who sees no users screen and cannot change a setting; the same three checks |
| U19 | End to end, and isolation | The exit criteria; NFR-S1, V2 | U16, U17, U18 | `docker compose up`, then one scripted path: a customer asks for a person, staff are emailed (the log), a staff user answers in the dashboard and hands back, the assistant answers the next message with the staff messages as context; the logs of that run hold no number, name or message text (scan); the isolation tests cover every table and route M4 added |
| U20 | Close | — | U19 | README, traceability and STATUS say what is so; the retro is written; the tag is the maintainer's |

The order is the "Needs" column. After U5 two lines could go side by
side, the tenant's (U8, U9, U18) and the handover's (U11 to U17); they
are worked one at a time all the same, as M3 was.

## How the units are worked

As in M3 (`AGENTS.md`, sections 2 and 11; ADR 0013):

- A pull request is opened as a draft and marked ready only when its
  review, and the check of any High finding's fix, are in.
- **A design note with its cases as a table comes before the code, and is
  reviewed before the build,** for U4 (who is let in), U5 (who may see
  what), U9 (a secret), U11, U12, U14, U15 and U16 (what a customer and a
  staff member are told, and when).
- Each finding listed under a unit is read in full in that unit's note
  and answered there.
- The OpenAPI file is changed in the pull request that builds or changes
  a route; U5's test holds the two together from then on.
- A new dependency is checked for licence, upkeep and known faults and
  recorded in its pull request. Foreseen: a password hashing library
  (U1, U4); the dashboard's framework (U6); a browser test library and
  axe-core (U6); perhaps an SMTP library (U3).
- An issue is opened for each unit when this plan is merged **and M3 is
  closed**.

## Scope of each unit, and the findings it must settle

Written by U0 (`m4-u0-findings.md`, which gives every finding's parts and
their ends). A unit's design note reads each finding named here in full.

### U0: The findings sorted

Done as far as a page can: `m4-u0-findings.md`. Its issue (#384) stays
open until rows 62 to 70 are answered. **U0 was done before M3 closed,
on the maintainer's choice of 2026-12-08; no other unit is covered by
that choice.**

### U1: Decisions written down

**Done 2026-12-08, before M3 closed, on the maintainer's word of that
day** ("62, 63, 65 yes, go on to U1"): ADR 0008's amendment, ADR 0002's
amendment, ADR 0015 (email) and ADR 0016 (the key). Row 69's figures
are proposed there and not yet confirmed. As planned:

ADR 0008's amendment for #156; the ADR for email, which names the
component (#178) and what a failed email does (#230); ADR 0002
confirmed or changed (row 62); the key (row 65); the two limits
(row 69).

### U2: Users, dashboard sessions and tokens

**Built 2026-12-09 (#388), before M3 closed, on the maintainer's word of
that day** ("go onto U2"), which covers this unit only: migration 0021.
Of #191, the first part was answered already by ADR 0003's amendment of
2026-11-17, so that record is not changed. Of #193: a removed user has
no password, and an invitation never accepted is kept as its user's row
until removed (the data model says so); nothing clears either by time.
The cross-tenant role's access for the lookups is left to U3 and U4.
As first planned:

The tables only. ADR 0003 is corrected for where the cross-tenant role
is used (#191). What is kept of an invitation never accepted and of a
removed user (#193).

### U3: The email sender, and the owner's invitation

**In two parts, before M3 closed, on the maintainer's word of
2026-12-10** ("go on to U3"), which covers this unit only (#390).
**First part, built:** the package `packages/email` with its three
senders and the SMTP library, `nodemailer` 10.6.4. **Second part,
built:** the worker's email settings and sender, the production guard
against the log writer, and the operator's alerts, sent to
`PSA_OPERATOR_EMAIL` (#282; of #95, that address now has a home in the
settings, not in the database). **Third part, built:** the owner's
invitation from `ops tenant create --owner-email` and from the new
`ops owner invite`, with the job that makes its token and sends the
link (`design/notes/m4-u3-owner-invitation.md`; of #201, the invitation
that ADR 0011 promised for M2; of #197, an address that exists is
answered by name to the operator). **U3 is built in full; nobody can
use the link before U4 and U7.** As first planned:

The sender and its two adapters; the production guard. `ops tenant
create` invites an owner (#293, #201), also when the address exists
already (#197). The operator's alerts, which until now are rows nobody
is sent, go by the same sender (#282). An email that fails (#230).

### U4: Signing in

#156 but for removals; the lockout's boundary (#110); the forgery token
on the three public routes that change state (#231, S39); an expired or
used link (#101).

### U5: Roles, and the route inventory

The API's section 5 as designed (#115). The OpenAPI file tied to the
routes, and its own description corrected (#231, S39); a 429 on a
signed-in route (#231, S44).

### U6: The dashboard app's skeleton

#155 but for links and the export. The architecture's diagrams (#231,
S43). From U1's review: the dashboard adds the browser's address and
is a trusted proxy, by a test; the threat of the hop through the
dashboard; the threat model's T40, which still calls two built guards
"not built".

### U7: Pages for signing in

No finding of its own. The first screens to meet NFR-U2, U3 and P4.

### U8: The tenant's setup

The tenant's name as a setting (#115); one name and unit for the
escalation time (#204); the shape of a time of day (#231, S44);
business hours with no period (#81); `ops tenant list` shows the state
(#293); settings in the audit log (#115).

### U9: Channel credentials

Where the check is made from (#178); the signing secret's model (#220);
a number another tenant holds (#95, #197); `channel_routes` kept in
step (#191); the operator's alert address (#95); whether a command also
connects a number (#293).

### U10: Users of a tenant

From U3's review: what the email package takes for an address is
narrower than what `users.email` takes (migration 0021 admits a
parenthesis, a comma, a colon). An address is asked of `emailProblem`
before it is stored, and the table's check is narrowed to match by a
migration here.

The instant of a removal and a change of role (#101); one answer for
every invitation (#197, #224); re-inviting (#193); removals and role
changes in the audit log (#156, #115).

### U11: The handover with staff

**As built (2026-12-30):** the record is in the database
(`packages/db/src/hold.ts`, migration 0028), tested in
`packages/db/test/`. Of the row's exit criteria: the columns
(`handover-staff.test.ts`); a takeover discards a reply not yet sent,
and a second user is refused (`takeover.test.ts`); a hand-back with
and without a staff message, the message stood in for by the function
a send will call, and without the story's "has the staff messages as
context", which is U14's (`hand-back.test.ts`); a removed holder's
handovers unheld (`hold-ends.test.ts`); H1, by two takes at once and
by the acts run together. **H3 has no new test that tries to break
the table's own check,** which is M3's; U11's tests try what could
leave a session wrongly handed over or wrongly answered: its end, the
hand-back, a turn in flight. The lock order has a test that runs the
acts at once and lets the database order them; it was not compared
with the one #381 added. **No route is served:** the design
note proposes that the three routes come with U14, since before a
staff member can send a message a takeover only silences the assistant
(decisions row 78, f, answered yes on 2026-12-30). So U11 is not
closed, and U14 gains the three routes. U14's criterion "one from a
detached handover attaches the current session" becomes a takeover
first (row 78, b, answered yes). A display name for users is new
work that no unit of this plan held (row 68; `m4-u11b-display-name.md`).

The hold in the machine (#180, #90; row 67); what a takeover inherits
(#80; row 70); the marks and the cap after a hand-back (#138, #89);
what is told when a trigger is absorbed or re-attaches (#140); rows 53
and 55.

### U12: How a handover ends

The reason staff give for closing (#193). M3's 24-hour detachment
is taken out by U14, not here.

### U13: Reading

Dismissing an entry (#181); the opt-out keyword that was not marked
(#142); a null number and one name for each field (#183); the holder
and the sender by name (#198; row 68).

### U14: A staff member's message

Outside the reply window (#88); from a detached handover against the
hold (#180); blocked or failed (#143); while the tenant is not
answering (#142); the disclosure (#80, #334); row 61 in part.

### U15: The emails that tell staff

What an email may hold (#221; #231, S42); rows 30 and 59.

### U16: Overdue

Business hours with no period, and the wording "next opening time"
(#81); the clock of a session returned by a removal (#101); the holding
message while not answering (#142).

### U17 and U18: Screens

Links in a message (#155). No other finding.

### U19 and U20: End to end, and close

The table of criteria delivered later, brought up to date (#103).

## What could make this plan wrong

- **It was written before M3 closed.** The baseline may change the
  prompt or the checks, and a change to how a turn ends would reach U11
  and U14.
- **The first draft missed a third of US-C14, the urgent email, the
  audit log and what M3 did only for want of staff;** a reviewer found
  them. The rework has not been checked again, and a plan that was wrong
  in that many places once may still be.
- **Twenty-one units is a guess,** as M3's nineteen were; M3 took more
  pull requests than units. U4, U11 and U17 are the likeliest to split.
- **The dashboard is the first user interface in this repository.**
  Nothing here has been tested in a browser, and no unit before U6 shows
  whether the shape holds or how long the four checks of question 5 take
  in CI.
- **The handover's state machine was designed in M1 and built in part in
  M3.** U11's note may find that the part built does not fit the rest:
  the state machines name no release (API decision 5).
- **Moving the follow-up to M5 (question 3) leaves a customer whose
  window has closed with no answer in M4** but the list. A "no" adds
  templates to M4, which is a milestone's worth of M5.
- **Authentication is security-critical and new here.** ADR 0008 asks
  that as little of it as possible be original; the plan still has the
  session, the lockout and the tokens written in this repository,
  around a library's hashing. U1 may choose a library that does more.
- **The findings were first assigned by title.** U0 has since read each
  in full; where it gave a part to a unit it did not check whether a
  later document already answers it, and no second agent has read its
  page.
- **Nothing here meets a real channel or a real mailbox.** The exit
  criteria can be met against stand-ins only.
