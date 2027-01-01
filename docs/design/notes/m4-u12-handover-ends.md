# M4 unit U12: how a handover ends (design note)

Status: **built** on 2027-01-02 as section 7 says. Proposed and revised after its design review, 2027-01-02
(`docs/reviews/2027-01-02-design-m4-u12-handover-ends.md`). The review
found one High finding: the note understated what taking out M3's 24
hours would cost before staff can answer, and did not offer the order
that avoids the cost. **That order is now taken: the 24 hours stay
until the unit that first lets staff answer (U14).** A narrow review
found that put right, with no High finding open. Section 9 answers
every finding of both. It is built, in the two pull requests section
7 names, and each has its own review in `docs/reviews`.

The plan's row, as it was before this note's review: M3's detachment
after 24 hours is taken out (now U14's); a session that ends leaves an answered handover `answered` and an unanswered one
listed; staff close one with a reason; one unanswered for 14 days
after its session ended expires; every ended handover has exactly one
outcome, by a constraint and a test (US-C6, 7 and 8; US-C14, 16, 18,
20 and 21; #193).

## 1. What is honest to say first

- **The database and the worker only, as unit U11 was.** No route
  closes a handover before the units that give staff a screen (U13,
  U14): staff closing is reached here by tests alone. So is the
  outcome `answered`: nothing sends a staff member's message before
  U14, so US-C6, 7 (inactivity) is met in the database and by tests,
  not in use. The two timers of this unit do run.
- **M3's 24 hours are not taken out in this unit,** though the plan's
  row said so until this note's review. M3 detaches a handover nobody holds 24 hours after it
  was attached, "since nobody can reply", so that the assistant
  answers again. No screen lets staff answer before unit U14. Taken
  out now, that would mean, for **every** handed-over session
  whatever its reason (a limit reached, a provider's failure, a wrong
  alarm as much as a request for a person): a customer who writes at
  least once a day is answered by nobody, for as long as they write,
  and is told "a person will reply" once and never again. Two
  earlier answers of the maintainer rest on the 24 hours as a bound
  (decisions rows 53 and 55 b), and M4 U11's D7 names them. So the
  rule stays, and the pull request that first lets staff send a
  message takes it out, with those rows. **Until then this unit's
  timers and M3's rule both run:** section 3, L1.
- **A session that is handed over now ends by a timer; every other
  session still ends when its conversation is next touched** (M3 U2,
  S3). Without the timer a handover whose customer never writes again
  would stay `waiting` in the database for ever, with no list entry
  as "unanswered" and no 14 days counted.
- **The reason staff give for closing becomes one of a fixed list.**
  The API's design has it as free text of up to 200 characters. A
  review finding (#193) says why that is wrong: it may name the
  customer, it is kept for ever, and it can be typed to look like one
  of the system's own reasons. This changes the API's design
  (`HandoverClose.reason`), and is decisions row 83.
- **The follow-up is not built, and is not this unit's.** The state
  `followed-up`, its 7 days and the reason `no-response` belong to
  the message the business sends first (`handover_followup`, M5).
  This unit's constraint allows that reason; nothing enters it.
  Closing for a deleted contact (`contact-deleted`, US-D5) is M5's
  too.
- **A speaker has read none of the staff-facing words** (the four
  reasons are shown to staff, in English, by a later unit).

## 2. What exists, and what this adds

| Exists (M3 U11, M4 U11) | This unit |
| --- | --- |
| A session's end, found when its conversation is next touched, detaches a `waiting` handover and ends an `in-progress` one as `answered` (`openSession`) | A timer that touches the conversation when a handed-over session's 24 hours are up (L2) |
| A `detached` handover 14 days old is closed as `expired` when a trigger or a takeover next finds it | A timer that closes it at 14 days, found or not (L3) |
| M3's rule: a `waiting` handover nobody holds is detached 24 hours after it was attached | Kept until U14; its detachment starts the 14 days like any other (L1) |
| A hand-back by the holder: `handed-back`, or `closed-unanswered` for `handed-back-unanswered` | Staff closing, with a reason from a list (L4, L5) |
| `closed_reason` may be any lower-case word; nothing ties it to the state | One outcome by a constraint: a reason exactly in `closed-unanswered`, and only a known one (L6) |

## 3. The rules

| # | Rule |
| --- | --- |
| L1 | **M3's 24 hours stay in this unit, and are U14's to take out.** While they live, a handover they detach has become `detached` like any other: it gets the job of L3, counted from the time M3's rule gives it. What U14 then has to do is listed in section 6 so that it is not found again |
| L2 | **A handed-over session ends on time.** Whenever a handover becomes attached to a session (made, attached again, or taken over from `detached`: all through the one function that applies a trigger), a job `end-handed-over-session` is queued **whose subject is the handover**, to run when the session's last message is 24 hours old. Queuing replaces any queued job of that type for that handover. The time to run is computed in the database from the stored time and rounded **up** to the millisecond a job's time has, so a job is never due before the moment it is for. When it runs it finds the conversation from the handover's contact, locks the contact and then the conversation, as every act on a named handover does, and asks for the open session at that moment, which is the one place that ends a session (`openSession`). **If the session has ended, its effects have happened there,** the handover's among them. If the session is still open and the handover is still attached to it, the job queues **a new job** for the session's new 24 hours (a deferral of the same job is capped at an hour); a customer who keeps writing costs one run a day. If the handover is no longer attached, or is attached to another session, the job does nothing |
| L3 | **A detached handover expires on time.** Whenever a handover becomes `detached` (a session's end; and M3's rule while it lives), a job `expire-handover` is queued for it, its subject the handover, to run 14 days after the moment it became detached, which is the moment its session ended and not the moment that was noticed (for a detachment by M3's rule, the moment that rule gives: L1). The tenant and that moment come from the statement that detached it. The time is rounded up as in L2. When it runs, under the same two locks: **still `detached` and 14 days or more since it last became so:** `closed-unanswered`, reason `expired`. **Still `detached` and not yet 14 days** (it ran early, or was attached and detached again): a new job for the right time. **Anything else:** nothing. The closing when a trigger or a takeover finds one 14 days old stays, since a job can be late. **Wherever it is closed as expired, the end time is the moment that was done, and one audit entry with no actor records it** |
| L4 | **Staff close a handover, with a reason.** By its state: **`waiting`:** only its holder may (an owner too must take it first), as for a hand-back (M4 U11, A5), and it is the hand-back of an unanswered handover in everything but the reason: `closed-unanswered`, the session no longer handed over, the hold ended, the customer's messages nobody dealt with marked as dealt with, an assistant reply that still waited discarded, the turn cap counting from now. **`in-progress`:** refused; staff hand back. **`detached`:** any user of the tenant who can sign in, agent or owner; there is nobody to hold it. `closed-unanswered`, ended now, **with the staff member's reason even if it was already 14 days detached and no timer had yet closed it:** what is recorded is what happened. **`followed-up`:** as `detached`. **Already ended, or of another tenant:** refused as the hold's acts refuse (`handover-state`, `not-found`) |
| L5 | **The reasons staff may give are four:** `answered-elsewhere` (by telephone, in person, on another channel), `no-answer-needed` (the customer said so, or the matter is over), `spam`, `other`. No text is stored with them. The system's own reasons are never accepted from staff: `expired`, `no-response`, `contact-deleted`, `handed-back-unanswered` |
| L6 | **One outcome, by the database.** A handover has a closing reason exactly when it is `closed-unanswered`, and the reason is one of the eight of L5. With the checks that exist (an end time exactly in the three ended states; answered exactly in the three states staff answered in), every ended handover is exactly one of: `handed-back`; `answered`; `closed-unanswered` with one reason. A `detached` handover has the time it became so. The migration's way back is tested, and it is refused, as every migration here, if a row would break the new check |
| L7 | **The customer is told nothing at a close,** as at a hand-back. After a close of a `waiting` handover the assistant answers their next message and nothing that arrived before, **and the session's turn cap counts from the close, as from a hand-back** (M4 U11, D6; decisions row 78 d). Without that, closing a handover made at the turn cap would hand the session over again at the customer's next message, for ever. **That same time is also the only mark by which a turn of the assistant already running learns that staff ended the handover,** and so answers nothing staff were meant to read (M4 U11, D6). It does mean a customer closed as `spam` is answered by the assistant again; stopping a contact is another rule's work (the rate pause, opt-out), not a close's |
| L8 | **The record.** A close by staff is one audit entry: who, which handover, the reason, the state it was in. An expiry is one audit entry with no actor (L3), by whichever path closed it. No text of a customer is in either |
| L9 | **Timers for what lacks one.** When a worker starts, **and once an hour while it runs,** every attached handover with no job of L2 waiting or running gets one, and every `detached` one with none of L3 gets one. Tenant by tenant, each handover's row held while its job is looked for and queued, so two workers doing this at once do not both queue (as the daily check of credentials does, M4 U9, K26). So a handover made before this unit, or by a process of an older build during a deployment, or whose job ended dead, still ends, within the hour. **As built, after the code review (T3, T6, T7):** a handover whose row somebody else holds is passed over until the next pass, since whoever holds it is acting on it; a tenant or a handover that fails does not stop the others, and the pass then reports once that it was incomplete; one pass runs at a time; the worker does not wait for the first pass before it runs jobs, and waits for a pass that is running before it closes the database |
| L10 | **A timer never decides from its own payload, and none is cancelled.** Each holds identifiers only, reads the state again under the locks when it runs, and does nothing if the state has moved on (architecture, "Timers"). Run twice, late, early, or for a handover that was closed meanwhile, it changes nothing it should not. A close, a hand-back and an attachment cancel no job: the job that finds nothing to do is the whole rule |

## 4. What a staff member's close answers

`closeHandover(tenant, { handover, user, reason })` answers one of:
closed (with the state it was in); `not-found`; `no-such-user` (removed,
or of another tenant); `not-holder` (it is `waiting` and the asker does
not hold it); `handover-state` (it is `in-progress`, or already
ended); and `reason`, for a reason outside the four, refused before
anything is read (the route will answer it as a field that failed its
check, 422). The routes of later units turn these into answers of
the API as they do the hold's.

## 5. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **A handover never ends** (H2): its customer never writes again and nobody acts | L2 then L3: 24 hours to `detached`, 14 days to `expired`. Test with a clock: a handover made and left alone is `closed-unanswered`, `expired`, after both jobs have run, and not before either time; **a job run a millisecond before its moment queues itself again and does not strand the handover** |
| b | **A timer ends a session that is alive,** or closes a handover a customer has just come back to | L10: the job asks the one place that decides whether a session is open, under the conversation's lock, and L3 reads the state and the 14 days again. Tests: a message stored a moment before the job runs keeps the session and the job queues itself again; a handover attached again before its expiry job runs is left alone |
| c | **A close and a customer's message at the same moment** | Both take the contact's lock and then the conversation's (M3 U2; #347). Test with two transactions: whichever is second sees what the first did |
| d | **An agent closes what another is answering** | L4: `in-progress` is refused; `waiting` needs the hold. Tests for an agent and for an owner who do not hold it |
| e | **A reason that is personal data, or that imitates the system's** | L5: a fixed list, checked by the code and by the database (L6). Tests: each system reason from staff is refused; a word outside the eight cannot be stored by any path |
| f | **The assistant answers, after a close, a message staff were meant to read** | L4 and L7: as at a hand-back, those messages are marked, and a turn already running finds the close's time. Tests: as D6's, for a close; and a turn running across a take and a close stores nothing |
| g | **A flood of jobs:** a customer writing every minute for a month | L2: one queued job per handover, replaced, and it runs once per 24 hours of the session's life |
| h | **A lost job** | L9, at each start of a worker and hourly. A job that fails ends dead with an alert to the operator, as any does, and the next hour's pass gives the handover a new one. Test: a dead job, then the pass |

## 6. What changes in earlier documents

In this unit:

- **State machines, section 2:** a row "Staff close" in "The hold, as
  built" (the design's table gives it no holder; L4 does); "Session
  ends" and "14 days" gain how they are timed. H2's argument gains
  its test.
- **State machines, section 3:** "a session is ended when its
  conversation is next touched, not by a timer" becomes: and by a
  timer when it is handed over.
- **Architecture, "Timers":** the rows "Session end" and "detached
  expiry" as built: queued at attachment and at detachment, the first
  queuing itself again, neither cancelled.
- **Data model, `handovers`:** the new checks; the closing reasons;
  and its sentence "M4 unit U12 takes that out", which becomes U14.
- **State machines, section 2,** "The hold, as built": "until unit
  U12 takes them out" becomes U14.
- **API and OpenAPI:** `HandoverClose.reason` is one of four words,
  not text. The route stays unbuilt and marked so.
- **The plan:** U12's row and U14's, changed with this note's
  revision: the 24 hours are U14's.
- **Traceability:** US-C6 (7, 8), US-C14 (16, 18, 20, 21).
- **#193:** its part about the closing reason is answered; the rest
  of it (other free-text and personal fields) stays open.

**Left for the unit that takes M3's 24 hours out (U14), listed here so
that it is not found again:** M4 U11's note: A6 ("the 24 hours count
from the release"), A8, A13, D7, the row of its section 4's table,
and choice i of its section 9; M3 U11's note; decisions rows 53, 55 b
and 78 i, which rest on the 24 hours as a bound; the data model's M3
paragraph and the state machines' "The hold, as built"; the rule's
own code (the two places in `outbound.ts` that ask whether the silence
ran out, and what `joinHandover` says of it; `detachHandover` and
`HANDOVER_SILENCE_HOURS` in `handover.ts` and their export; the
24-hour arithmetic in `silenceRanOut`); what this unit adds for the
rule's sake (the queuing of L3 in `detachHandover`; "while M3's rule
lives" in L1 and L3 and in section 2's table; the "detached expiry"
row of the architecture's timers; the plan's parenthesis in U12's
row); the comments at the head of `packages/db/src/hold.ts`; the
tests of the rule (in `takeover.test.ts`, `handover-staff.test.ts`,
`hand-back.test.ts` and the worker's `disclosure.test.ts`, one of
which uses the detachment as its way back to an answering assistant).
The piece of that check which ends a hold found not in force stays
then, for the audit trail, at a customer's message and at an
emergency.

**Not this unit's, and said:** what a close or an expiry does to the
overdue mark and the escalation clock (U16); the 7 days of a
`followed-up` handover that staff close (M5). A handover closed as
`spam` or `answered-elsewhere` counts as unanswered in the handover
rate, by that rate's definition; an owner will see that in M5.

## 7. What is built in which pull request

1. **Closing, and one outcome.** The migration (L6), staff closing
   (L4, L5, L7, L8), tests for section 5's c to f, and the documents
   that would otherwise contradict it: the API, OpenAPI, the data
   model's checks, traceability for US-C14, 18 and 21.
2. **The timers.** L2, L3, L9, L10, the worker's two handlers and its
   hourly pass, the audit entry of an expiry on every path, tests for
   a, b, g and h, and the rest of section 6's first list.

## 8. Choices taken, for the maintainer

Each is the proposal, taken under the standing instruction of
2026-12-30 (decisions row 83); each is built as written, and each can be changed
by its letter. **(a) was the other way round before the design
review.**

| # | Taken | The other way |
| --- | --- | --- |
| a | **M3's 24 hours stay until staff can send a message (U14),** against the plan's row for this unit as it was | Taken out now, as the plan says: every handed-over session whose customer keeps writing is then answered by nobody until U14 is built, and told so once; decisions rows 53 and 55 b lose the bound they were accepted with |
| b | Four fixed reasons and no text (L5) | Free text as the API's design had it, with the retention of messages applied to it: staff can say anything, and it has to be treated as personal data everywhere it goes |
| c | Only the holder closes a `waiting` handover; anybody of the tenant a `detached` one (L4) | Anybody closes anything unanswered: simpler, and an agent can close what a colleague has just taken |
| d | `in-progress` cannot be closed, only handed back | Closing it too: then an answered handover could end as `closed-unanswered`, which its name denies |
| e | Nothing is said to the customer at a close (L7) | A sentence telling them the request was closed: another fixed text in every language, and for `spam` the wrong thing to send |
| f | A handed-over session ends by a timer; other sessions do not | Every session by a timer: one job per session for a rule only handovers need |
| g | After a close of a waiting handover the turn cap counts from the close, as after a hand-back (L7) | The cap keeps counting: a handover made at the cap and closed is made again at the next message, and a turn already running needs another mark to learn of the close |

## 9. The design review's findings, answered

| Id | Severity | Answer |
| --- | --- | --- |
| P1 | High | **Accepted, by taking the other order.** M3's 24 hours stay until U14. Section 1 says for whom and why, with the reviewer's three facts; L1, choice a and decisions row 83 a are reversed; section 6 lists what U14 must then change. Nothing is now asked of the maintainer that costs a customer an answer |
| P2 | Medium | **Accepted.** L2 and L3: the run time is computed in the database and rounded up; "not yet due" queues again. Section 5's a tests the early run |
| P3 | Medium | **Accepted.** L9: at each start and hourly, holding each handover's row; "waiting or running", as K26 |
| P4 | Medium | **Accepted.** Section 7: the documents that describe the close go with the close. The cancellation is dropped (P9) |
| P5 | Medium | **Accepted.** The reference is corrected, and with the 24 hours staying the list is U14's; section 6 carries it in full |
| P6 | Medium | **Accepted: said and made a choice (g).** L7 gives the reason: a handover made at the turn cap and closed would be made again at the next message |
| P7 | Low | **Accepted.** Section 6: a "Staff close" row in "The hold, as built" |
| P8 | Low | **Accepted.** L4: the staff member's reason is stored; a test |
| P9 | Low | **Accepted: none is cancelled.** L10 |
| P10 | Low | **Accepted.** L3 and L8: the end time is when it was closed, on every path, with one audit entry and no actor |
| P11 | Low | **Accepted.** Section 4: `reason`, to be answered 422 |
| P12 | Low | **Accepted.** Section 1 |
| P13 | Low | **Accepted.** L2 and L3: the subject, how the conversation is found, a new job and not a deferral, where the tenant and the moment come from |
| P14 | Note | **Said** at the end of section 6 |
| P15 | Note | **Said** in section 6's list for U14 |
| P16 | Note | **Left as designed.** The audit entry carries the word |
| P17 | Note | **Said** in L1: while M3's rule lives, its detachments count from the time it gives |

### The narrow review of P1's answer

It found P1 put right and no High finding. Its four findings are
answered here, **checked by the author only.**

| Id | Severity | Answer |
| --- | --- | --- |
| R1 | Medium | **Accepted.** Section 6's first list names both sentences; they change with the first pull request |
| R2 | Low | **Accepted.** Section 6's list for U14 names the rule's code and what this unit adds for its sake |
| R3 | Low | **Accepted.** L7, choice g and section 5's f |
| R4 | Low | **Accepted.** "As it was"; decisions row 83 c says "a detached one"; L3 points to L1. H2's test claims no more than "once the customer stops writing" |
