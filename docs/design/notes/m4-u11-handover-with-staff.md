# M4 unit U11: the handover with staff (design note)

Status: **proposed, revised after its design review**, 2026-12-28. The
review is `docs/reviews/2026-12-28-design-m4-u11-handover-with-staff.md`;
it found three rules that could not be built as first written, and
section 11 answers each finding. **The maintainer answered section 9 on 2026-12-30:** every choice as
proposed, but (g): users get a display name they set themselves, and
the holder's name is shown (rows 67, 68, 70 and 78 of the decisions). **Built so far** (section 10, 1, in part): the columns, their checks
and what a session's end does; the take (A1 to A4), what the customer
is told (A9), the 24 hours with a hold (A13, 2 and 3) and the tool of
a turn in flight (A15); the release, the hand-back and the turn count
(A5, A6, D6); the function a staff member's message will call (A7);
the holder's removal, deleted sessions and sign-in (A12, D4); a
`sending` reply that comes back for a retry (A2); a test of the lock
order (section 7). **Not built:** the routes, which come with U14.

Requirements: US-C6, 7 (the hand-back) and 9 (for the reason `staff`);
US-D3, 2, 4 and 5, and 3 in part (the record refuses a second holder;
"they see who holds it and cannot send" is U13's and U14's); US-D7, 4; invariants H1 and H3 of the state machines,
section 2; decisions rows 53, 55, 67, 68 and 70; issues #80, #90, #138,
#140, #143 and #180. It builds on the handover record of M3
(`m3-u11-handover.md`, migration 0013) and on the users of a tenant
(`m4-u10-users-of-a-tenant.md`).

## 1. What is honest to say first

- **This is the first time a person can stop the assistant on
  purpose,** and the first time a person's act decides what a customer
  is sent next. Until now a handover was something the assistant did;
  from here staff make them and end them.
- **Nothing in this unit sends a staff member's message.** That is
  unit U14. Until U14 a member of staff could take a conversation over
  and hand it back, and could not say anything in it. **This note
  therefore proposes that the three routes are not served before U14's
  route for sending is** (section 9, f): this unit builds and tests
  the record, and the routes come with U14. Served alone they would
  let any staff user, agent or owner, silence the assistant for every
  customer who is writing, with nothing emailed (U15), no list of what
  is held (U13), and no way for an owner to give a conversation back
  to the assistant but to release, take and hand back each one.
- **The hold was never in the handover machine** (#180). This note
  puts it there (section 4), and where the API's design and the
  machine disagreed, says which gives way.
- **Three rows of the decisions bore on this unit unanswered when it
  was written** (67, 68, 70). The note built on their proposals and
  marks where; all three were answered on 2026-12-30.
- **M3's 24-hour detachment stays** until U12 takes it out, **but not
  for a handover that is held** (A13; section 9, i). So does the rule
  that a detached handover over 14 days old is closed only when a
  trigger next finds it. Invariant H2 still does not hold.
- **A hold has no clock of its own.** While its holder is signed in
  and the customer keeps writing, a held session stays silent for as
  long as the holder says nothing. What ends it is the holder, an
  owner, or the session's own end (24 hours after the customer's last
  message). The clock that tells an owner is U16's, and row 70
  proposes none for the reason `staff` alone.
- **Users have no name.** Row 68 proposes that a hold show "the user's
  name, not an address"; the users table has an address and nothing
  else to call a person by. This unit answers only whether the hold is
  the asker's own (section 6). What an agent is shown of a colleague
  is U13's, with row 68.

## 2. What exists, and what this unit adds

| Exists (M3, M4 so far) | Added here | Not here |
| --- | --- | --- |
| `handovers` with seven states, of which `waiting`, `detached` and `closed-unanswered` (reason `expired`) are entered | The states `in-progress`, `handed-back`, `closed-unanswered` with reason `handed-back-unanswered`, **and `answered` when the session of an `in-progress` handover ends** (A13) | `answered` by staff closing; `followed-up`; the other closing reasons (U12, U16) |
| A trigger makes, adds to or re-attaches a handover (H1), under the conversation's lock | The trigger `staff`: a takeover | Staff closing a handover (U12) |
| The customer is told once at a handover | Nothing is told for the reason `staff` (row 70) | The emails to staff (U15), the escalation clock (U16) |
| The assistant does not answer a handed-over session (H3) | The assistant answers again after a hand-back, at the customer's next message | The list and the reading of a conversation (U13), the screens (U17) |
| Users, roles, removal (U10) | The hold: taking, releasing, and its end with its holder's removal or sign-out | A staff member's message (U14) |

## 3. Decisions this note makes, and on what

| # | Question | This note | From |
| --- | --- | --- | --- |
| D1 | What "taking" means for a handover the assistant made (#90) | Taking is its own act, by a route. Opening or reading takes nothing | #90 |
| D2 | Who may send (#180: the API says only the holder; the machine lets staff message a `detached` handover, which cannot be held) | **Only the holder sends.** A message to a contact whose handover is not attached is sent by first taking the conversation over, which attaches it (A3). U14 builds on this | #180 |
| D3 | What a takeover inherits (#80) | For a handover whose only reason is `staff`: the customer is told nothing, at the takeover **and at their next message** (A9), and unsent assistant replies are discarded. Emails and the clock are U15's and U16's, which read this row. **Once any other reason is on the handover, that reason's telling is owed** (A9) | Row 70, proposed |
| D4 | How a hold ends without its holder (#90) | **A hold is a column that is cleared, and once cleared never comes back.** Cleared by: its holder releasing; an owner releasing; a hand-back; the handover detaching; the holder's removal (US-D7, 4); **whatever deletes the holder's last dashboard session** (a sign-out, a password reset); **and the holder's next sign-in, if they had no live session at that moment** (so a session that ran out cannot give a hold back hours later). Between a session running out and one of those, the column is still set and the hold is **not in force**: it counts as unheld for a take, which clears it. A holder with two sessions who signs out of one keeps their holds | Row 67, proposed; the mechanism is this note's |
| D5 | When `waiting` becomes `in-progress` (#143) | When the channel accepts a staff member's message (status `sent`), as the state machines already say. A message stored, queued, held or failed changes nothing | State machines, section 2 |
| D6 | The session's counts after a hand-back (#138, #89) | **The turn cap counts from the hand-back.** The cap is not a column: it is the number of turns with a model call among the session's traces. A new column, `sessions.turns_counted_from`, is set at a hand-back, and the count takes only traces whose call began (`started_at`) strictly after it, in both places it is read; while it is null every trace counts. The call's time is the worker's clock and the hand-back's the database's, so a turn begun within their difference of a hand-back may fall on the wrong side: one turn, against a cap of 30. So after (d) the cap bounds the turns between two hand-backs, not a session's. The counts of fallbacks and of unreadable batches in a row need nothing: every handover already sets both to 0, and nothing counts while the assistant is silent. **The day's token budget is the tenant's and is not touched: a session handed over for the budget and handed back is handed over again at the customer's next message, and told again** | #138; proposed here |
| D7 | Rows 53 and 55 (a wrong alarm, and a limit, used to mean silence for up to a day) | Nothing is built for them here. What changes is that a person can now end the silence: take over, or hand back so that the assistant answers. Both rows stay the maintainer's | Rows 53, 55 |

## 4. The hold, in the machine

**A hold belongs to a handover that is attached to a session**
(`waiting` or `in-progress`), and to no other. It names one user.

| Event | `waiting` or `in-progress`, unheld | Held by the asker | Held by another |
| --- | --- | --- | --- |
| Take over | Held by the asker | Stays (no change, answered as done) | Refused, `not-holder` |
| Release | Refused, `not-holder` | Unheld | An owner: unheld. An agent: refused, `not-holder` |
| Hand back | Refused, `not-holder`: take it first | Ends (A5) | Refused, `not-holder`, for an owner too: release, take, then hand back |
| The session ends | `waiting`: detached. `in-progress`: `answered` | The same, and the hold cleared in the same statement (A13) | The same |
| M3's 24 hours of silence run out (`waiting` only) | Detached | Does not happen while the hold is in force (A13) | The same |
| The holder is removed | — | — | Unheld, in the removal's own transaction |
| The holder's last dashboard session is deleted (sign-out, password reset) | — | Unheld, for every handover they hold | — |
| The holder's sessions have all run out, none deleted | — | — | **Not in force:** a take by another succeeds and replaces the holder; an owner's release clears it; the handover is answered as held by "nobody" |
| The holder signs in with no live session | — | Unheld, for every handover the column still names them on | — |

A takeover of a conversation with **no attached handover** is the
trigger `staff` (A2, A3).

"Removed staff user held it" has a dash under `detached` and
`followed-up` in the state machines; that stays true, since nothing
detached is held.

## 5. Rules

| # | Rule |
| --- | --- |
| A1 | **Every act of this unit is one transaction that first locks the asker's own user row for share, refusing if the user is removed; then takes the contact's lock, then the conversation's,** as wherever a turn ends in a handover (#347); then the handover's row. **It neither takes nor waits for the conversation's lease:** a turn of the assistant is several transactions under a lease held across the model call, and a takeover lands between them. What keeps H3 is that **every place a turn ends checks, under the conversation's lock, whether the session was handed over meanwhile,** and if so stores no reply (the reply is not sent, the batch is marked handled, the lease released). **So does the step of the rate limit,** which could otherwise send the notice of a pause into a session taken a moment before (found by the code's review). **And each of those places also asks whether the session was handed back since the turn began** (the hand-back's time against the time the conversation's turn began): looking for a handover is not enough once a hand-back can end it before the turn gets there, and such a turn, whether it began before the take or during the hold, would have answered a message that was the staff's (found by the code's reviews; a first fix, taking the lease away at a take, was withdrawn because it dropped an emergency or a STOP that a turn in flight was about to apply). An emergency is applied all the same, whether the phrase list or the model read it, and so is a STOP by keyword or button: they are never the assistant's answer. **A wish to stop that only the model read in such a turn is not applied,** as it is not in a session handed over while the turn ran; the customer's next message is read anew. M3 built that check for a handover made by another turn; this unit's tests run it against a takeover during the model call |
| A2 | **Taking over a conversation whose current session is active and not handed over** is the trigger `staff`: a handover is made in `waiting` with the one reason `staff`, attached to that session, held by the asker. **Every reply of the assistant in that session that is `pending` with no send of unknown outcome becomes `discarded`,** in the same transaction, as M3 discards at any handover (US-D3, 2). A reply that is `sending` is with the channel and may arrive; **if its send comes back to be tried again while the session is handed over by a take (the handover's first reason is `staff`), or after staff handed it back, it is discarded and not tried.** A session handed over for another reason keeps its reply's retries, as M3 built, also when staff then take it: such a take discards nothing (A4), so a reply kept at a limit is sent whether it waited or was being sent. Not covered, and accepted: a take that attaches a detached handover again, and a staff handover that ends by its session's end within the seconds a retry waits; the retry is then tried. The step that records the send still answers "try again", so its job comes back once and finds nothing. A reply with a send of unknown outcome is left as M3 leaves it. The customer is told nothing (D3) |
| A3 | **Taking over when the contact has an open handover that is not attached** (`detached`; later `followed-up`): if the conversation has an active session, the handover attaches to it and becomes `waiting`, the reason `staff` is added, the asker holds it, **and the session's unsent replies are discarded as in A2**; M3's rule that a `detached` handover over 14 days old is closed and a new one made holds here too. The handover has another reason, so the customer is told "a person will reply" as at any re-attachment M3 built: **between the take and the staff's first message the customer has been told a person will reply and the assistant is silent.** **If the conversation has no active session, the takeover is refused,** `no-active-session`: a message to a customer outside a session is U14's and U16's (the reply window, the follow-up) |
| A4 | **Taking over an attached handover:** unheld, the asker holds it and the reason `staff` is added if it is not there; held by the asker, nothing changes; held by another whose hold is in force, refused, `not-holder`. Nothing is told and nothing is discarded: the session was already the staff's |
| A5 | **Handing back,** by the holder only. From `waiting`: `closed-unanswered`, reason `handed-back-unanswered` (US-D3, 5). From `in-progress`: `handed-back` (US-D3, 4). In both the handover is no longer attached, `ended_at` is set, the hold ends, and the session is no longer handed over. **The assistant does not answer what arrived before the hand-back: it marks every customer message of the session not yet dealt with as dealt with, in its transaction,** so a turn job queued before the hand-back finds nothing to answer. **That includes a message that arrived just before the take and was not yet answered:** a take undone a second later leaves that customer unanswered until they write again (section 9, h). A reply of the assistant that still waited (one kept at a limit) is discarded and nothing it answered is opened again. It answers the customer's next message, with the session's history, the staff's messages among it once U14 stores them. `turns_counted_from` is set (D6). In any other state: refused, `handover-state` |
| A6 | **Releasing** leaves the handover as it is, attached and unheld, so that it is on the waiting list for anybody (API, "Taking over and holding"). **A handover made by a takeover and released with no other reason on it is still a handover:** the session stays the staff's until somebody hands it back or it ends, **and the 24 hours of silence count from the release** (A13). When its session ends a `waiting` one is `detached` like any other (an `in-progress` one is `answered`, A13), sits on the waiting list as unanswered and counts in the handover rate until a trigger finds it after 14 days; closing it is U12's |
| A7 | **A staff member's message accepted by the channel** moves an attached handover from `waiting` to `in-progress` and sets `answered_at` once (D5). This unit builds that one function, taking the handover and the time; U14 calls it from the step that records a send. Who may send, and a message accepted after its sender stopped holding, are U14's to state and test |
| A8 | **Another trigger while a handover made by a takeover is open** is absorbed (H1): the reason is added and the urgent mark set for an emergency. **The hold stays,** since a held handover is not detached by the 24 hours (A13); M3's emergency path, which detaches a silent handover before attaching again, therefore never detaches a held one |
| A9 | **What the customer is told** (#140; this changes M3's rule for a reason that is added). A telling "a person will reply" is owed for an attachment when the handover has a reason other than `staff` and no telling of this attachment is live. It is checked where M3 checks it, at a customer's message in a handed-over session, **and now also when a reason is added:** a customer's or the model's trigger absorbed by a staff-only handover is told once, then. A handover with `staff` alone owes none, so a customer writing during such a hold is sent nothing. **It is owed only in `waiting`:** once a person has replied, a reason added is not told "a person will reply". Adding `staff` at a take is not a reason added for this rule (A4: nothing is told). The join of a customer's message reads the reasons after a tap's trigger was applied, not before. An emergency is told as M3 tells it, whatever the reasons and the state |
| A10 | **Who may act:** any staff user of the tenant, owner or agent, may take over and hand back what they hold (US-D7, 2: an agent reads and replies to conversations). Only an owner may release another's hold. Nobody acts on another tenant's conversation: its identifier is answered 404 like any that does not exist |
| A11 | **Every take (naming the holder it replaced, if any), release, hand-back, and hold ended by A13's one function is in the audit log,** with the handover, the user who acted, the user whose hold it was when that is another, and no text of any message and no number or name of the customer |
| A12 | **A removed holder** (US-D7, 4): the removal's transaction sets every handover that user holds unheld. Their handovers stay as they are, attached, on the waiting list. It takes no conversation's lock (section 7). **A take that began before the removal cannot leave a hold by a removed user:** A1's share lock on the asker's row waits for the removal or makes the removal wait, and after a removal the take is refused |
| A13 | **Ending a session, the 24 hours, and the hold.** (1) **A session's end:** a `waiting` handover attached to it becomes `detached`, as M3 built; **an `in-progress` one becomes `answered`,** with `session_id` null, `ended_at` the session's own end and `answered_at` kept, as the state machines say (M3's statement touched only `waiting`, since `in-progress` could not exist). Both clear the hold in the same statement; since the handover does not stay attached, this is not (3)'s function: it sets no `hold_ended_at` and writes no audit entry, on purpose. (2) **M3's 24 hours of silence apply to `waiting` only;** the two places that test them (the join of a customer's message, the emergency path) share one rule and skip it for `in-progress`, which stays the staff's until handed back or the session ends. For a `waiting` handover: held and in force, not detached; held and not in force, the hold is ended then and the 24 hours start; unheld, they count from the later of its attachment and `hold_ended_at`. (3) **One function ends a hold,** setting `held_by_user_id` to null and `hold_ended_at`, and writes the audit entry; every path that ends a hold on a handover that stays attached calls it: a release by the holder or an owner, the removal, the deleting of a last session, a sign-in with none live, the check of (2), and a take that replaces a hold not in force. So a hold lasts until its holder, an owner, the holder's sessions or the session's end ends it, and no shorter |
| A14 | **H1 and H3 are held by the database as before** (the partial unique index; the check that a session is named exactly in the two attached states), and this unit adds: a hold only in the two attached states, by a check; `answered_at` set exactly in `in-progress`, `handed-back` and `answered`, by a check. **Every statement that changes a handover's state was read against both checks:** the two of A13 (1), the 14-day close (a `detached` row: no hold, no `answered_at`), A5, A7, and the re-attachment. **The re-attachment is refused for a handover attached to another session, by an error raised before its statement** (which is the same as restricting it to `detached` and `followed-up`, the table's check making those the rows with no session): as built it would have set any open row of another session to `waiting`, an `in-progress` one included, and carried a hold with it. That cannot happen today, since a contact has one conversation (migration 0001) and every trigger runs after the session was opened in its transaction, which ends an old session's handover first; the restriction makes it not depend on that |
| A15 | **A turn in flight runs no tool after a takeover.** As built, the step that runs a tool checks the turn's lease and nothing else, so a turn whose model call returned after a takeover could still make a booking, and its reply, which would have told the customer, is then not stored (A1). The step that runs a tool therefore also checks, in its own transaction and under the conversation's lock, whether the session has been handed over, and if so runs nothing and gives the conversation up, as when another worker has it: the turn stops. Its customer messages stay not dealt with until the customer's next message, whose turn marks them (A9), or a hand-back, which does (A5). (Found by reading the code after the reviews; it was the question they left open) |

## 6. The API

The four operations are in `openapi.yaml` as designed in M2; this unit
builds three and changes what two answer.

| Operation | Route | For | Answers |
| --- | --- | --- | --- |
| `takeOver` | `POST /api/v1/conversations/{conversationId}/takeover` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `no-active-session` |
| `releaseHandover` | `POST /api/v1/handovers/{handoverId}/release` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `handover-state` (not attached) |
| `handBack` | `POST /api/v1/handovers/{handoverId}/hand-back` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `handover-state` |

**The handover in an answer** is the `Handover` schema of
`openapi.yaml`, shared with `listHandovers` and `closeHandover`, with
one change: **`held_by_user_id` is taken out and `held` put in,**
`"you" | "another" | "nobody"`, computed as in force (D4). No user's
identifier or address is answered. Row 68 was answered on 2026-12-30:
users get a display name, and when they have one the holder's name is
answered beside `held` (`m4-u11b-display-name.md`). `conversation_id` is the contact's conversation, read
through the contact, since `handovers` has no such column. `overdue`
is `false` until U16 builds the clock, and the schema says so.

`no-active-session` is a new code for the API's table of 409s. The
API's sentence that `not-holder` is answered when "nobody" holds stays
true for a hand-back and a release; an owner's release of a hold not
in force is answered 200.

Each route is in the route inventory with its role, a cross-tenant
case, and the forgery check of every changing route.

## 7. Locks

- **One order everywhere:** the contact, the conversation, then the
  handover's row. A1's acts take all three. The assistant's turn takes
  the first two wherever it ends in a handover (#347) and then writes
  the handover.
- **A removal** (A12) holds the user's row and writes
  `held_by_user_id` on that user's handovers, taking each handover's
  row lock and neither of the two before it. This is out of the order
  on purpose. It cannot deadlock: **no transaction that holds a
  handover's row lock then waits for a user's row.** A1's acts lock
  the asker's row first, holding nothing, and the foreign key's own
  lock on the user's row does not conflict with a removal, which
  changes no key column. It cannot leave a hold by a removed user: A12.
- **A deleted session and a sign-in** (D4) hold no user's row today.
  Each clears the user's holds in its own transaction, by the
  handover's row lock alone. A take that commits just after is a hold
  by a user with no session: not in force, and cleared at that user's
  next sign-in or the next take.
- **The test of the kind #381 added:** the acts of this unit and a turn
  that ends in a handover run against each other in both orders, many
  times, on one conversation, and no run ends in a deadlock or with two
  open handovers; the same for a removal against a take, **which must also never end with a hold by a removed user.** As built the test starts the acts together and lets the database order them; it does not force each order, so it shows that no run failed, not that every interleaving was tried.

## 8. Tests that try to break it

- **H1:** two takeovers at once on one conversation by two users: one
  handover, one holder, the other refused. A takeover and a customer's
  trigger (the person button, and one the model reads) in **both
  orders**: one handover with both reasons; told once "a person will
  reply", at the trigger when the takeover came first (A9). A takeover
  of a contact with a detached handover: that handover, attached, not
  a second; one over 14 days old: closed, and a new one.
- **H3:** a takeover **while the model call of a turn is in flight**:
  the turn stores no reply. A reply `pending` at the takeover is
  `discarded`; one `sending` whose send fails and would be retried is
  discarded and not sent; one the channel accepted stays sent. During
  a staff-only hold a customer's message is stored, joins the session,
  is answered by nobody and **the customer is sent nothing**. After a
  hand-back the next message is answered; **with a turn job queued
  across the hand-back,** the messages of the hold are not.
- **A tool (A15):** a takeover between a turn's model call and its
  tool: the tool is not run and nothing is booked.
- **The hold:** each cell of section 4's table; an owner releasing an
  agent's; an agent refused another's; two sessions and a sign-out of
  one (kept); the last session deleted (cleared); a session run out
  (not in force, taken by another; and cleared at the holder's next
  sign-in, never back in force); a release while the holder hands
  back: one wins, the other is refused. The two new checks refuse a
  hold in a detached state and an `answered_at` out of its states.
- **Detaching (A13):** a held handover is not detached after 24 hours;
  an emergency after 24 hours of hold keeps the hold; a released one
  is detached 24 hours after the release; a session's end detaches a
  held one and storing the customer's next message does not fail;
  **an `in-progress`, held handover whose session ends is `answered`
  and unheld, the next message is stored and answered, and the next
  trigger makes a new handover;** an unheld `in-progress` one over 24
  hours old is not detached and costs no model call; each path of
  A13 (3) sets `hold_ended_at`.
- **The hand-back:** from `waiting`, and from `in-progress` reached by
  calling A7's function; the closing reason; the turn cap counted
  anew, and a session at the cap answered after a hand-back; a
  hand-back by a user who does not hold; a session handed over for
  the budget is handed over again.
- **After a release (A6):** the assistant stays silent.
- **Removal** (US-D7, 4): the removed holder's handovers unheld and
  still attached; another user takes one at once; a removal against
  the holder's own hand-back and own take, in both orders.
- **Refusals:** `no-active-session`; another tenant's conversation.
- **The audit log:** an entry for each act, for a removal, a deleted
  session and a sign-in that cleared a hold; the entry's columns hold
  no customer's number or name.
- **Migration:** up, down and up again, with rows in every state.
- **With the routes (U14's pull request):** each route for an owner
  and an agent; 404 across tenants with nothing changed; the forgery
  check; the inventory.
- **Not tested here:** anything a customer is sent by staff, and A7
  called from a real send (U14); the emails; the clock; a screen.

## 9. For the maintainer

**Answered 2026-12-30:** (a) to (f) and (h) to (k) as the note
proposes. (g): not "you, another or nobody" for good; users get a
display name, designed in `m4-u11b-display-name.md`.

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | Rows 67 and 70 as proposed there, with this reading of 67: a hold is not in force while its holder has no dashboard session (D4) | A hold lasts until released or its session ends; or a hold lapses a stated time after the holder last acted |
| b | Only the holder sends; to write to a customer whose handover is detached, staff take the conversation over first (D2) | Any staff user may message a detached handover, as the state machines' row reads, and the hold is only for attached ones |
| c | A takeover with no active session is refused (A3) | It opens a session of its own, which would be a conversation begun by the business: the reply window and templates decide that, in U14 and U16 |
| d | A hand-back starts the turn cap again and clears the count of fallbacks in a row (D6) | The cap stays reached: a session handed back at the cap is handed over again at the customer's next message |
| e | An owner cannot hand back what another holds without first releasing and taking it (section 4) | An owner may hand back anything |
| f | **The three routes are not served before U14's route for sending is.** This unit builds the record and its tests; the routes come in U14's pull request | They are served now: any staff user, agent or owner, could then silence the assistant for every customer who is writing, with no email, no list of what is held, and no single act by which an owner gives a conversation back to the assistant |
| g | The hold is answered as "you", "another" or "nobody"; who the other is waits for row 68 (section 6) | The holder's address is answered to any staff user of the tenant |
| h | A message that arrived before the hand-back is not answered by the assistant after it: what arrived during the hold, **and one that arrived just before the take and had no answer yet** (A5; US-D3, 4) | The assistant answers the newest of them at once; or only the messages of before the take are left for it |
| i | **M3's 24 hours of silence do not detach a held handover** (A13). A hold then has no time limit but the session's end; without this a takeover of a 23-hour-old handover would hold for one hour | The 24 hours run from the take; or stay as they are, and the note says a hold lasts at most a day until U12 |
| j | **A customer writing during a staff-only hold is told nothing,** and a reason added to such a handover is told then (A9) | The customer is told "a person will reply" at their first message after a takeover |
| k | A reply already `sending` at a takeover may arrive; one that comes back to be tried again is discarded (A2) | It is tried again |

## 10. What is built in which pull request

1. **The record:** migration 0028 (`handovers.held_by_user_id`,
   `held_at`, `hold_ended_at`, `answered_at`, four checks and a
   reference to the user;
   `sessions.turns_counted_from`); the functions of A2 to A8, A12 and
   A13 in `packages/db`, with the changes they make to what M3 built:
   `applyHandoverTrigger` (A9), the two detachments (A13), the join of
   a customer's message and the emergency path (A9, A13), the retry of a send (A2), the turn
   count (D6), sign-in and the deleting of sessions (D4); the audit
   entries; section 8's tests at the database.
2. **The routes,** with U14: the three operations, the inventory,
   `openapi.yaml` and `api.md` brought to what is built.

Documents this unit changes when it is built: `state-machines.md`
(the hold's table of section 4; "staff message" from a detached state
read with D2; the 24 hours and a hold), `data-model.md`, `api.md`,
`openapi.yaml`, `m3-u11-handover.md` (the telling of an added reason),
the plan's rows U11 and U14 (the routes move; "one from a detached
handover attaches the current session" becomes a take first) and
US-C14, 17 with them, the traceability rows of US-D3 and US-D7,
`docs/STATUS.md`.

## 11. The design review's findings, answered

The review found three High findings (E1, E2, E3): rules that could
not be built as written against the code as it is. Each is answered in
the rules above; **a narrow review of those three follows, and nothing
is built before it.**

| Id | Answer |
| --- | --- |
| E1 (High) | Fixed: A13. Both detachments clear the hold and are in section 10's list; a held handover is not detached by the 24 hours, which for an unheld one count from the last hold's end; A8 says why an emergency keeps the hold. The choice is the maintainer's (section 9, i) |
| E2 (High) | Fixed: A9. A staff-only handover owes no telling, at the join of a customer's message too; a test holds that the customer is sent nothing (section 9, j) |
| E3 (High) | Fixed: D6 and section 10. A column `sessions.turns_counted_from`, read in both places the turns are counted. The fallback counts need nothing, and D6 says why |
| E4 | Fixed: D4 is one model. The column is cleared and never revives; a sign-in with no live session clears it; two sessions, `held` in an answer and a release of a hold not in force are stated |
| E5 | Fixed: A2 names `pending` with no unknown outcome, as M3; a `sending` reply that returns for a retry is discarded (section 9, k); `held` is gone from the rule |
| E6 | Fixed: A5 marks the session's unanswered customer messages as dealt with; the test queues a turn job across the hand-back |
| E7 | Fixed: A1 locks the asker's row for share, before anything else; A12 and section 7 say what that excludes. Section 7 no longer says a sign-out holds the user's row |
| E8 | Fixed: A9 states the telling for an added reason, a change to M3's rule; #140 is in the header; the H1 test names both orders |
| E9 | Fixed: A1 no longer claims a turn and an act are never interleaved; it names the check at every turn end and the lease |
| E10 | Fixed: the proposal of (f) is reversed. The routes are not served before U14; section 1 gives the worst case as the review put it |
| E11 | Fixed: A3 states both effects; the plan and US-C14, 17 are among the documents changed |
| E12 | Fixed: section 6 gives the schema change, `conversation_id` and `overdue` |
| E13 | Fixed: D6 says both |
| E14 | Stated in A6; closing such a handover is left to U12 |
| E15 | Fixed: the header says criterion 3 is met in part |
| E16 | Fixed in section 8: the missing tests are named; A7 is cut to what can be tested before U14; the three cases that could not fail because of this unit are taken out |

**The narrow review** (Part B of the review file) found E2 and E3
fixed in the design, and E1 fixed with a new High finding, N1.

| Id | Answer |
| --- | --- |
| N1 (High) | Fixed: A13 (1). A session ending on an `in-progress` handover makes it `answered`, as the state machines say; section 2 says the state is entered here; A14 says every state change was read against the two checks; a test is named. **Part C of the review file checks this fix** |
| N2 | Fixed: A13 (2). The 24 hours are for `waiting` only |
| N3 | Fixed: A13 (3). One function ends a hold on every path |
| N4 | Fixed: the emergency path is in section 10 and shares A13 (2)'s rule |
| N5 | Fixed: A11 |
| N6, N7 | Fixed: A9 |
| N8 | Fixed: D6 names `started_at`, strictly after, null counts all |

**The check of N1's fix** (Part C of the review file): fixed in the
design, no new High finding, four Low.

| Id | Answer |
| --- | --- |
| L1 | Fixed: A13 (1) and A5 state `session_id` and `ended_at` |
| L2 | Fixed: A14 restricts the re-attachment and gives the two facts it rested on. A contact has one conversation: the table's own constraint, read in migration 0001 |
| L3 | Fixed: A6 |
| L4 | Stated in A13 (1): intended |

**All three reviews read the note and the code; none ran anything.**
The question they left open, whether a turn in flight can run a tool
(a booking) after a takeover, was read in the code when the record was
begun: **it can, as built.** Rule A15 is added for it, and no review
has read A15.
