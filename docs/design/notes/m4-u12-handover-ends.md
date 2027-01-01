# M4 unit U12: how a handover ends (design note)

Status: **proposed, not reviewed**, 2027-01-02. Nothing of it is built.

The plan's row: M3's detachment after 24 hours is taken out; a session
that ends leaves an answered handover `answered` and an unanswered one
listed; staff close one with a reason; one unanswered for 14 days
after its session ended expires; every ended handover has exactly one
outcome, by a constraint and a test (US-C6, 7 and 8; US-C14, 16, 18,
20 and 21; #193).

## 1. What is honest to say first

- **The database and the worker only, as unit U11 was.** No route
  closes a handover before the units that give staff a screen (U13,
  U14): staff closing is reached here by tests alone. The two timers
  of this unit do run.
- **Between this unit and U14, nobody can answer a handed-over
  customer who goes on writing.** M3 detached a handover 24 hours
  after it was attached "since nobody can reply", so that the
  assistant would answer again. This unit takes that out, as the plan
  and the data model say, and the staff's message comes two units
  later. Until then a customer who has asked for a person and writes
  at least once every 24 hours is answered by nobody; 24 hours of
  their silence end the session, and the assistant answers their next
  message. Nothing is deployed, and the waiting list of U13 needs the
  states to be the real ones. The other order is in section 8, a.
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
| M3's rule: a `waiting` handover nobody holds is detached 24 hours after it was attached | Taken out (L1) |
| A hand-back by the holder: `handed-back`, or `closed-unanswered` for `handed-back-unanswered` | Staff closing, with a reason from a list (L4, L5) |
| `closed_reason` may be any lower-case word; nothing ties it to the state | One outcome by a constraint: a reason exactly in `closed-unanswered`, and only a known one (L6) |

## 3. The rules

| # | Rule |
| --- | --- |
| L1 | **M3's 24 hours are taken out.** A handover attached to a session stays attached for as long as the session lives, held or not, answered or not. `HANDOVER_SILENCE_HOURS` and the check at a customer's message and at an emergency go. What that check also did stays, under its own name: a hold found not in force when the customer next writes is ended (`sessions-ran-out`, M4 U11, A13). M4 U11's rules about "the 24 hours counting from the end of the last hold" have nothing left to count, and `hold_ended_at` is kept only as a record |
| L2 | **A handed-over session ends on time.** Whenever a handover becomes attached to a session (made, attached again, or taken over from `detached`), a job `end-handed-over-session` is queued for that handover, to run when the session's last message is 24 hours old. When it runs it locks the contact and the conversation, as every act on a conversation does, and asks for the open session at that moment, which is the one place that ends a session (`openSession`). **If the session has ended, its effects have happened there,** the handover's among them. If the session is still open and the handover is still attached to it, the job queues itself again for the session's new 24 hours; a customer who keeps writing costs one run a day. If the handover is no longer attached, or is attached to another session, the job does nothing. One queued job per handover: queuing replaces |
| L3 | **A detached handover expires on time.** Whenever a handover becomes `detached` (only a session's end does that now), a job `expire-handover` is queued for it, to run 14 days after the moment it became detached, which is the moment its session ended and not the moment that was noticed. When it runs, under the same two locks: still `detached`, and 14 days or more since it last became so, then `closed-unanswered`, reason `expired`, ended at the time of the run; otherwise nothing (it was attached again; if it is detached again later, that detachment queued its own job). The closing when a trigger or a takeover finds one 14 days old stays: a job can be late |
| L4 | **Staff close a handover, with a reason.** By its state: **`waiting`:** only its holder may (an owner too must take it first), as for a hand-back (M4 U11, A5), and it is the hand-back of an unanswered handover in everything but the reason: `closed-unanswered`, the session no longer handed over, the hold ended, the customer's messages nobody dealt with marked as dealt with, an assistant reply that still waited discarded, the turn cap counting from now. **`in-progress`:** refused; staff hand back. **`detached`:** any user of the tenant who can sign in, agent or owner; there is nobody to hold it. `closed-unanswered`, ended now; its timer is cancelled. **`followed-up`:** as `detached`. **Already ended, or of another tenant:** refused as the hold's acts refuse (`handover-state`, `not-found`) |
| L5 | **The reasons staff may give are four:** `answered-elsewhere` (by telephone, in person, on another channel), `no-answer-needed` (the customer said so, or the matter is over), `spam`, `other`. No text is stored with them. The system's own reasons are never accepted from staff: `expired`, `no-response`, `contact-deleted`, `handed-back-unanswered` |
| L6 | **One outcome, by the database.** A handover has a closing reason exactly when it is `closed-unanswered`, and the reason is one of the eight of L5. With the checks that exist (an end time exactly in the three ended states; answered exactly in the three states staff answered in), every ended handover is exactly one of: `handed-back`; `answered`; `closed-unanswered` with one reason. A `detached` handover has the time it became so. The migration's way back is tested, and it is refused, as every migration here, if a row would break the new check |
| L7 | **The customer is told nothing at a close,** as at a hand-back. After a close of a `waiting` handover the assistant answers their next message and nothing that arrived before (M4 U11, D6) |
| L8 | **The record.** A close by staff is one audit entry: who, which handover, the reason, the state it was in. An expiry is the system's and has no actor; it is one log event with the handover's identifier, from the worker's fixed list of events. No text of a customer is in either |
| L9 | **Timers for what is already there.** When the worker starts, every attached handover with no queued job of L2 gets one, and every `detached` one with none of L3 gets one, as the daily check of credentials is given to accounts that lack it (M4 U9, K26). So a handover made before this unit, or whose job was lost, still ends |
| L10 | **A timer never decides from its own payload.** Each holds identifiers only, reads the state again under the locks when it runs, and does nothing if the state has moved on (architecture, "Timers"). Run twice, or late, or for a handover that was closed meanwhile, it changes nothing it should not |

## 4. What a staff member's close answers

`closeHandover(tenant, { handover, user, reason })` answers one of:
closed (with the state it was in); `not-found`; `no-such-user` (removed,
or of another tenant); `not-holder` (it is `waiting` and the asker does
not hold it); `handover-state` (it is `in-progress`, or already
ended); and, for a reason outside the four, it is refused before
anything is read. The routes of later units turn these into answers of
the API as they do the hold's.

## 5. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **A handover never ends** (H2): its customer never writes again and nobody acts | L2 then L3: 24 hours to `detached`, 14 days to `expired`. Test with a clock: a handover made and left alone is `closed-unanswered`, `expired`, after both jobs have run, and not before either time |
| b | **A timer ends a session that is alive,** or closes a handover a customer has just come back to | L10: the job asks the one place that decides whether a session is open, under the conversation's lock, and L3 reads the state and the 14 days again. Tests: a message stored a moment before the job runs keeps the session and the job queues itself again; a handover attached again before its expiry job runs is left alone |
| c | **A close and a customer's message at the same moment** | Both take the contact's lock and then the conversation's (M3 U2; #347). Test with two transactions: whichever is second sees what the first did |
| d | **An agent closes what another is answering** | L4: `in-progress` is refused; `waiting` needs the hold. Tests for an agent and for an owner who do not hold it |
| e | **A reason that is personal data, or that imitates the system's** | L5: a fixed list, checked by the code and by the database (L6). Tests: each system reason from staff is refused; a word outside the eight cannot be stored by any path |
| f | **The assistant answers, after a close, a message staff were meant to read** | L4: as at a hand-back, those messages are marked. The same test as D6's, for a close |
| g | **A flood of jobs:** a customer writing every minute for a month | L2: one queued job per handover, replaced, and it runs once per 24 hours of the session's life |
| h | **A lost job** | L9 at each start of the worker. A job that fails ends dead with an alert to the operator, as any does |
| i | **The 24 hours going, a takeover's hold now lasts as long as the customer writes** | True before this unit too: M4 U11 already kept a held handover attached. Said, not changed |

## 6. What changes in earlier documents

- **State machines, section 2:** the table is as designed; the "as
  built" lines that name M3's 24 hours go; "Session ends" and "14
  days" gain how they are timed. H2's argument gains its test.
- **State machines, section 3:** "a session is ended when its
  conversation is next touched, not by a timer" becomes: and by a
  timer when it is handed over.
- **Data model, `handovers`:** the M3 paragraph on the 24 hours; the
  new check; the list of closing reasons.
- **M4 U11's note:** A13 (the 24 hours and a hold) and section 7, i,
  are overtaken; a line says so.
- **M3 U11's note:** its 24 hours are gone; a line says so.
- **API and OpenAPI:** `HandoverClose.reason` is one of four words,
  not text. The route stays unbuilt and marked so.
- **The plan:** U12's row and what is left for U13 and U14.
- **Traceability:** US-C6 (7, 8), US-C14 (16, 18, 20, 21).
- **#193:** its part about the closing reason is answered; the rest
  of it (other free-text and personal fields) stays open.

## 7. What is built in which pull request

1. **Closing, and one outcome.** The migration (L6), staff closing
   (L4, L5, L7, L8), tests for section 5's c to f.
2. **The timers, and the 24 hours taken out.** L1, L2, L3, L9, L10,
   the worker's two handlers, tests for a, b, g and h, and the
   documents of section 6.

## 8. Choices taken, for the maintainer

Each is the proposal, taken under the standing instruction of
2026-12-30 (decisions row 83); none is built, and each can be changed
by its letter.

| # | Taken | The other way |
| --- | --- | --- |
| a | The 24 hours are taken out now, in this unit, as the plan says | Left until staff can send a message (U14): a customer who keeps writing is then still answered by the assistant after 24 hours in the meantime, and the waiting list of U13 is built on states that will change under it |
| b | Four fixed reasons and no text (L5) | Free text as the API's design had it, with the retention of messages applied to it: staff can say anything, and it has to be treated as personal data everywhere it goes |
| c | Only the holder closes a `waiting` handover; anybody of the tenant a `detached` one (L4) | Anybody closes anything unanswered: simpler, and an agent can close what a colleague has just taken |
| d | `in-progress` cannot be closed, only handed back | Closing it too: then an answered handover could end as `closed-unanswered`, which its name denies |
| e | Nothing is said to the customer at a close (L7) | A sentence telling them the request was closed: another fixed text in every language, and for `spam` the wrong thing to send |
| f | A handed-over session ends by a timer; other sessions do not | Every session by a timer: one job per session for a rule only handovers need |
