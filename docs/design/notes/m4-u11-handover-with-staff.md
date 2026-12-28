# M4 unit U11: the handover with staff (design note)

Status: **proposed**, 2026-12-28. Its design review is
`docs/reviews/2026-12-28-design-m4-u11-handover-with-staff.md`; section
11 answers each finding. Section 9 lists what the maintainer has not
said yes to. **No code is built from this note yet.**

Requirements: US-C6, 7 (the hand-back) and 9 (for the reason `staff`);
US-D3, 2 to 5; US-D7, 4; invariants H1 and H3 of the state machines,
section 2; decisions rows 53, 55, 67, 68 and 70; issues #80, #90, #138,
#143 and #180. It builds on the handover record of M3
(`m3-u11-handover.md`, migration 0013) and on the users of a tenant
(`m4-u10-users-of-a-tenant.md`).

## 1. What is honest to say first

- **This is the first time a person can stop the assistant on
  purpose,** and the first time a person's act decides what a customer
  is sent next. Until now a handover was something the assistant did;
  from here staff make them and end them.
- **Nothing in this unit sends a staff member's message.** That is
  unit U14. This unit builds the record's side of one being accepted
  (section 5, A7), which U14 calls. Until U14 a member of staff can
  take a conversation over and hand it back, and cannot say anything
  in it: **a customer whose conversation is taken over gets silence**
  until it is handed back. The routes of this unit are therefore not
  reachable from any screen until U17, and section 9 asks whether they
  should be served at all before U14.
- **The hold was never in the handover machine** (#180). This note
  puts it there (section 4), and where the API's design and the
  machine disagreed, says which gives way.
- **Three rows of the decisions the maintainer has not answered bear
  on this unit** (67, 68, 70). The note builds on their proposals and
  marks where.
- **M3's 24-hour detachment stays** until U12 takes it out. So does
  the rule that a detached handover over 14 days old is closed only
  when a trigger next finds it. Invariant H2 still does not hold.
- **Users have no name.** Row 68 proposes that a hold show "the user's
  name, not an address"; the users table has an address and nothing
  else to call a person by. This unit answers only whether the hold is
  the asker's own (section 6). What an agent is shown of a colleague
  is U13's, with row 68.

## 2. What exists, and what this unit adds

| Exists (M3, M4 so far) | Added here | Not here |
| --- | --- | --- |
| `handovers` with seven states, of which `waiting`, `detached` and `closed-unanswered` (reason `expired`) are entered | The states `in-progress`, `handed-back`, and `closed-unanswered` with reason `handed-back-unanswered` are entered | `answered`, `followed-up`, the other closing reasons (U12, U16) |
| A trigger makes, adds to or re-attaches a handover (H1), under the conversation's lock | The trigger `staff`: a takeover | Staff closing a handover (U12) |
| The customer is told once at a handover | Nothing is told for the reason `staff` (row 70) | The emails to staff (U15), the escalation clock (U16) |
| The assistant does not answer a handed-over session (H3) | The assistant answers again after a hand-back, at the customer's next message | The list and the reading of a conversation (U13), the screens (U17) |
| Users, roles, removal (U10) | The hold: taking, releasing, and its end with its holder's removal or sign-out | A staff member's message (U14) |

## 3. Decisions this note makes, and on what

| # | Question | This note | From |
| --- | --- | --- | --- |
| D1 | What "taking" means for a handover the assistant made (#90) | Taking is its own act, by a route. Opening or reading takes nothing | #90 |
| D2 | Who may send (#180: the API says only the holder; the machine lets staff message a `detached` handover, which cannot be held) | **Only the holder sends.** A message to a contact whose handover is not attached is sent by first taking the conversation over, which attaches it (A3). U14 builds on this | #180 |
| D3 | What a takeover inherits (#80) | For the reason `staff` alone: the customer is told nothing, and unsent assistant replies are discarded. Emails and the clock are U15's and U16's, which read this row. **If any other reason is on the handover, its rules hold as before** | Row 70, proposed |
| D4 | How a hold ends without its holder (#90) | Released by its holder; released by an owner; ended when the holder is removed (US-D7, 4); ended when the holder signs out; **not in force while the holder has no dashboard session** (so one that expired frees the hold without anybody acting) | Row 67, proposed; the last clause is this note's reading of "when the holder's dashboard session ends" |
| D5 | When `waiting` becomes `in-progress` (#143) | When the channel accepts a staff member's message (status `sent`), as the state machines already say. A message stored, queued, held or failed changes nothing | State machines, section 2 |
| D6 | The session's counts after a hand-back (#138, #89) | A hand-back sets the session's count of fallbacks in a row to 0 and **starts the turn cap again from 0**: staff have looked, and US-C6, 7 says the assistant answers the next message. The day's token budget is the tenant's and is not touched | #138; proposed here |
| D7 | Rows 53 and 55 (a wrong alarm, and a limit, used to mean silence for up to a day) | Nothing is built for them here. What changes is that a person can now end the silence: take over, or hand back so that the assistant answers. Both rows stay the maintainer's | Rows 53, 55 |

## 4. The hold, in the machine

**A hold belongs to a handover that is attached to a session**
(`waiting` or `in-progress`), and to no other. It names one user.

| Event | `waiting` or `in-progress`, unheld | Held by the asker | Held by another |
| --- | --- | --- | --- |
| Take over | Held by the asker | Stays (no change, answered as done) | Refused, `not-holder` |
| Release | Refused, `not-holder` | Unheld | An owner: unheld. An agent: refused, `not-holder` |
| Hand back | Refused, `not-holder`: take it first | Ends (A5) | Refused, `not-holder`, for an owner too: release, take, then hand back |
| The session ends (M3's rule: `waiting` detaches; U12 adds `in-progress` → `answered`) | — | The hold ends with the attachment | The same |
| The holder is removed | — | — | Unheld, in the removal's own transaction |
| The holder signs out | — | Unheld, for every handover they hold | — |
| The holder has no dashboard session left | — | — | **Counts as unheld** for every rule above: another user may take it |

A takeover of a conversation with **no attached handover** is the
trigger `staff` (A2, A3).

"Removed staff user held it" has a dash under `detached` and
`followed-up` in the state machines; that stays true, since nothing
detached is held.

## 5. Rules

| # | Rule |
| --- | --- |
| A1 | **Every act of this unit is one transaction that takes the contact's lock, then the conversation's,** as wherever a turn ends in a handover (#347), and then the handover's row. A turn of the assistant and an act of staff on one conversation are therefore one after the other, never interleaved |
| A2 | **Taking over a conversation whose current session is active and not handed over** is the trigger `staff`: a handover is made in `waiting` with the one reason `staff`, attached to that session, held by the asker. Every reply of the assistant in that session that waits unsent (`pending` or `held`) becomes `discarded`, in the same transaction (US-D3, 2). A reply the channel was already given is not recalled. The customer is told nothing (D3) |
| A3 | **Taking over when the contact has an open handover that is not attached** (`detached`; later `followed-up`): if the conversation has an active session, the handover attaches to it and becomes `waiting`, the reason `staff` is added, and the asker holds it; M3's rule that a `detached` handover over 14 days old is closed and a new one made holds here too. Since another reason is on it, nothing more is told for the reason `staff`, and what the other reason's re-attachment tells is as M3 built it. **If the conversation has no active session, the takeover is refused,** `no-active-session`: there is nobody to hold a conversation with, and a message to a customer outside a session is U14's and U16's (the reply window, the follow-up) |
| A4 | **Taking over an attached handover:** unheld, the asker holds it and the reason `staff` is added if it is not there; held by the asker, nothing changes; held by another whose hold is in force, refused, `not-holder`. Nothing is told and nothing is discarded: the session was already the staff's |
| A5 | **Handing back,** by the holder only. From `waiting`: `closed-unanswered`, reason `handed-back-unanswered` (US-D3, 5). From `in-progress`: `handed-back` (US-D3, 4). In both the handover is no longer attached, the hold ends, and the session is no longer handed over. **The assistant does not answer what arrived while staff held it:** it answers the customer's next message, with the session's history, the staff's messages among it once U14 stores them. The session's counts are set as D6 says. In any other state: refused, `handover-state` |
| A6 | **Releasing** leaves the handover as it is, attached and unheld, so that it is on the waiting list for anybody (API, "Taking over and holding"). **A handover made by a takeover and released with no other reason on it is still a handover:** the session stays the staff's until somebody hands it back or it ends |
| A7 | **A staff member's message accepted by the channel** moves an attached handover from `waiting` to `in-progress` and sets `answered_at` once (D5). This unit builds that one function; U14 calls it from the step that records a send, inside that step's transaction and its locks. A message of a user who no longer holds, accepted late, still answers: the customer was written to |
| A8 | **Another trigger while a handover made by a takeover is open** is absorbed as before (H1): the reason is added, the urgent mark set for an emergency, and the customer told what that reason tells. **The hold stays** |
| A9 | **Who may act:** any staff user of the tenant, owner or agent, may take over and hand back what they hold (US-D7, 2: an agent reads and replies to conversations). Only an owner may release another's hold. Nobody acts on another tenant's conversation: its identifier is answered 404 like any that does not exist |
| A10 | **Every take, release, hand-back and hold ended by a removal or a sign-out is in the audit log,** with the handover, the user who acted, the user whose hold it was when that is another, and no text of any message and no number or name of the customer |
| A11 | **A removed holder** (US-D7, 4): the removal's transaction sets every handover that user holds unheld. Their handovers stay as they are, attached, on the waiting list. It takes no conversation's lock: it writes one column that no turn of the assistant reads or writes, and section 7 says why that cannot wait on a turn |
| A12 | **H1 and H3 are held by the database as before** (the partial unique index; the check that a session is named exactly in the two attached states), and this unit adds: a hold only in the two attached states, by a check; `answered_at` set exactly in `in-progress`, `handed-back` and `answered`, by a check |

## 6. The API

The four operations are in `openapi.yaml` as designed in M2; this unit
builds three and changes what two answer.

| Operation | Route | For | Answers |
| --- | --- | --- | --- |
| `takeOver` | `POST /api/v1/conversations/{conversationId}/takeover` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `no-active-session` |
| `releaseHandover` | `POST /api/v1/handovers/{handoverId}/release` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `handover-state` (not attached) |
| `handBack` | `POST /api/v1/handovers/{handoverId}/hand-back` | Owner, agent | 200 with the handover; 404; 409 `not-holder`; 409 `handover-state` |

**The handover in an answer:** its identifier, state, reasons, urgent
mark, the times it was made, attached and ended, the closing reason,
and of the hold only `held: "you" | "another" | "nobody"`. No user's
identifier or address is answered here (row 68 is not answered, and
users have no name).

`no-active-session` is a new code for the API's table of 409s. The
API's sentence that `not-holder` is answered when "nobody" holds stays
true for a hand-back and a release.

Each route is in the route inventory with its role, a cross-tenant
case, and the forgery check of every changing route.

## 7. Locks

- **One order everywhere:** the contact, the conversation, then the
  handover's row. A1's acts take all three. The assistant's turn takes
  the first two wherever it ends in a handover (#347) and then writes
  the handover.
- **A removal** (A11) and **a sign-out** (D4) hold the user's row and
  write `held_by_user_id` on that user's handovers, taking each
  handover's row lock and neither of the two before it. This is out of
  the order on purpose, and is safe for a reason that a test must
  hold: **no transaction that holds a handover's row lock waits for a
  user's row.** A1's acts read the asker's user row before they take
  any lock of the order and do not touch it after; the assistant's
  turn touches no user. A staff member's message (U14) will name its
  sender; that reference takes a lock on the user's row that does not
  conflict with a removal's update of other columns, and U14's note
  must say so again with its own test.
- **The test of the kind #381 added:** the acts of this unit and a turn
  that ends in a handover run against each other in both orders, many
  times, on one conversation, and no run ends in a deadlock or with two
  open handovers; the same for a removal against a take.

## 8. Tests that try to break it

- **H1:** two takeovers at once on one conversation by two users: one
  handover, one holder, the other refused. A takeover at once with a
  customer's trigger (the person button): one handover with both
  reasons, whichever came first, and the customer told once, for the
  customer's reason. A takeover of a contact with a detached handover:
  that handover, attached, not a second. An insert of a second open
  handover by hand: refused by the index.
- **H3:** after a takeover the assistant answers nothing in that
  session, a message that arrives is stored and joins the session, and
  a reply that waited is `discarded` and never sent, also when the
  sending step runs at once with the takeover. After a hand-back the
  next message is answered; a message that arrived during the hold is
  not answered by itself. A row naming a session in `handed-back`, and
  one naming none in `waiting`: refused by the check.
- **The hold:** each cell of section 4's table; a second user refused;
  an owner releasing an agent's; an agent refused another's; a holder
  with no session left counted as unheld; a hold in a detached state
  refused by the check; a hold ended by the session's end.
- **The hand-back:** with and without an accepted staff message (A7's
  function called by the test, since U14 is not built); the counts of
  D6; the closing reason; a hand-back by a user who does not hold.
- **Removal and sign-out** (US-D7, 4): the removed holder's handovers
  unheld and still attached; another user takes one at once.
- **Roles and tenants:** each route for an owner and an agent; another
  tenant's conversation and handover answered 404 with nothing
  changed; the forgery check.
- **The audit log:** one entry for each act, with no text of a message.
- **Migration:** up, down and up again, with rows in every state.
- **Not tested here:** anything a customer is sent by staff; the emails;
  the clock; a screen.

## 9. For the maintainer

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | Rows 67 and 70 as proposed there, with this reading of 67: a hold is not in force while its holder has no dashboard session (D4) | A hold lasts until released or its session ends; or a hold lapses a stated time after the holder last acted |
| b | Only the holder sends; to write to a customer whose handover is detached, staff take the conversation over first (D2) | Any staff user may message a detached handover, as the state machines' row reads, and the hold is only for attached ones |
| c | A takeover with no active session is refused (A3) | It opens a session of its own, which would be a conversation begun by the business: the reply window and templates decide that, in U14 and U16 |
| d | A hand-back starts the turn cap again and clears the count of fallbacks in a row (D6) | The cap stays reached: a session handed back at the cap is handed over again at the customer's next message |
| e | An owner cannot hand back what another holds without first releasing and taking it (section 4) | An owner may hand back anything |
| f | **The three routes are built and served in this unit,** though no screen reaches them before U17 and a taken-over customer hears nothing until U14 | They are built with U14, or kept out of the served routes until then |
| g | The hold is answered as "you", "another" or "nobody"; who the other is waits for row 68 (section 6) | The holder's address is answered to any staff user of the tenant |
| h | A message that arrived while staff held the session is not answered by the assistant after a hand-back (A5; US-D3, 4) | The assistant answers the newest of them at once |

## 10. What is built in which pull request

1. **The record:** migration 0028 (`held_by_user_id`, `held_at`,
   `answered_at`, the two checks), the functions of A2 to A8 and A11 in
   `packages/db`, D6's counts, the audit entries, and section 8's tests
   at the database.
2. **The routes:** the three operations, the inventory, `openapi.yaml`
   and `api.md` brought to what is built, and section 8's tests at the
   API.

Documents this unit changes when it is built: `state-machines.md`
(the hold's table of section 4; "staff message" from a detached state
read with D2), `data-model.md`, `api.md`, `openapi.yaml`, the
traceability rows of US-D3 and US-D7, `docs/STATUS.md`.

## 11. The design review's findings, answered

To follow, with the review.
