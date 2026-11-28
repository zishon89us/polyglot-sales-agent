# Design note: opting out and in (M3 unit U10, second part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #309. Story: US-C7, criteria 1, 2 and 4 to 7. Order of
checks, step 5; machine 6; guardrail policy, section 8. Findings
answered here: #100 (the lists and the matching rule), #129 (step 5 and
the batch), #79 in its part on opting out, #206 and #78 in part.

U10 has a **third part** after this one: step 8's mark on a message
that arrives for a tenant that is not answering, and the writer of
notices to staff (plan, question 2). Issue #309 is closed by that part.

## 1. What is honest to say first

- **In this milestone, opting out changes nothing a customer can see
  but the confirmation.** Nothing the business starts is sent before M5
  (reminders), so there is nothing yet for an opt-out to stop. What is
  built is the fact (`contacts.opted_out_at`) that M5's send-time checks
  will read, and the way a customer sets and clears it.
- **The keyword lists were written by the agent** and read by no
  speaker of Arabic, Urdu, Hindi, Bengali or Tagalog (decisions, row
  54).
- **Only a whole message that is a keyword is read by code.** "Please
  stop sending me things, I have asked twice" is for the model, and in a
  session where the model is not called (handed over; later, paused or
  degraded) it is not read at all (#206). The lists hold a few short
  phrases beside the single words, and that is all.
- **Whether a model sets the two flags rightly is not measured** (U16).
  A flag set wrongly opts out a customer who did not ask; the
  confirmation says how to undo it.

## 2. The lists and the matching rule (#100, #129)

`CONSENT_KEYWORDS` in the core: for each of the six supported
languages, the words and short phrases that stop, and those that
start. Every language's list is read for every message.

A message **is a keyword** when its whole text, folded, equals an
entry, folded. The folding is the emergency list's (U10a, 2.2): case,
apostrophes, letter forms, and everything that is not a letter, a mark
or a digit made one space, then trimmed. So "STOP", "Stop." and
" stop!! " are the keyword; "stop by tomorrow?" and "can you stop" are
not. A caption is text and is read the same way. The word for
cancelling is on no list: it is what a customer says about a booking.

No entry is on both lists, in any language, once folded: a test.

## 3. Step 5: what code does, per message

At the start of a turn, with the conversation's lease held, before the
check for a handed-over session and before the tenant's "answering"
check. The emergency phrases (step 4a) are looked for first, over all
the batch's texts; then step 5 is applied; then the emergency, if one
was found, ends the turn as U10a says. So a stop sent beside an
emergency is still applied.

A **consent message** is a text that is a keyword, or a tap on the stop
or the start button. Whether a start counts depends on the contact:

| # | The contact is | The message | What it is |
| --- | --- | --- | --- |
| K1 | not opted out | a stop keyword or the stop button | A stop |
| K2 | opted out | a stop keyword or the stop button | A stop that changes nothing |
| K3 | opted out | a start keyword or the start button | A start |
| K4 | not opted out | a start keyword | **Not a consent message**: ordinary text, for the model. One word from a customer who never opted out makes no consent (#78) |
| K5 | not opted out | the start button | Ignored: marked as dealt with, nothing else |

The consent messages of a batch are applied in the order they came, in
one transaction, so K1 to K5 are judged against what the message
before left. Then:

| # | Case | Result |
| --- | --- | --- |
| P1 | A stop (K1) | `contacts.opted_out_at` is set to now. The confirmation is stored to be sent, with the start button |
| P2 | A start (K3) | `opted_out_at` is cleared; a consent record is added, source `opt-in`, with its time. The confirmation is stored, with the stop button |
| P3 | A stop that changes nothing (K2) | Nothing changes. The confirmation is stored again, unless one of the same kind was stored for this contact's conversation in the last 60 minutes |
| P4 | Several in one batch | Each is applied; **one** confirmation, for how the contact stands at the end, and none if the batch left the contact as it found them and P3's 60 minutes hold |
| P5 | The tenant is not answering | Applied. **No confirmation** (US-C7, 6) |
| P6 | The session is handed over | Applied and confirmed: step 5 comes before step 10. The rest of the batch joins the waiting session |
| P7 | Other messages in the batch | The consent messages are marked as dealt with in that transaction and are **not given to the model**. The turn goes on with the rest as if they had not come: a text beside "STOP" is answered as usual (US-C7, 4) |
| P8 | Nothing else in the batch | The turn ends there; the model is not called |
| P9 | The turn fails later and is tried again | The consent messages are already marked: nothing is applied or confirmed twice |
| P10 | The lease was lost | Nothing is stored |
| P11 | The worker has no fixed texts (a test of an earlier unit) | Step 5 is not run |

The confirmation is a `system-reply` with its button, in the language
the other fixed texts are picked in (English only today, row 51). It
carries the disclosure when it is the first message of its session.

## 4. Free text: the model's two flags (US-C7, 2 and 7)

Read when the model's output is valid, whatever the reply checks then
say about its reply.

| # | Flag | The contact is | Result |
| --- | --- | --- | --- |
| F1 | `asks-to-stop` | not opted out | As P1: opted out, the confirmation stored. **The assistant's reply is sent as usual beside it**: two messages, in no promised order |
| F2 | `asks-to-stop` | opted out | As P3 |
| F3 | `asks-to-resume` | opted out | **The opt-out is not lifted.** One fixed question with the start button is stored, unless one was stored in the last 60 minutes. Only the tap or a keyword lifts it (K3) |
| F4 | `asks-to-resume` | not opted out | Nothing |
| F5 | both flags | any | The stop is applied (F1 or F2); the other is dropped |
| F6 | a flag, and the turn hands over | any | Both happen: the opt-out and its confirmation, and the handover and its text |
| F7 | a flag, and the turn stores nothing (lost lease, the session over, a newer message) | any | Nothing is applied; the next turn's model reads the message again |

In a session where the model is not called, free text is not read
(section 1).

## 5. An opted-out contact who writes

Is answered as any other (US-C7, 4): nothing in a turn reads
`opted_out_at` but the rules above. Sending nothing the business
starts to them is M5's (US-C7, 3).

## 6. The database

Migration 0015:

- `contacts.opted_out_at`, a time, null when not opted out.
- `consent_records`: `contact_id`, `source` (`chat`, `staff`,
  `opt-in`), `recorded_at`, `subject_type` and `subject_id` (null
  here). Rows are never updated. The staff user of the data model is
  M4's column.
- `messages.tells` may also be `opted-out`, `opted-in` or
  `opt-in-question`: how the 60 minutes are counted.

No record is kept of each stop beyond the time on the contact and a
line of the log (`opted-out`, `opted-in`, with `keyword`, `button` or
`model`): the data model has none.

## 7. What is not built

- Anything that reads the opt-out to hold a message back (M5).
- The hash that keeps an opt-out after a contact is deleted (M5).
- A probable stop in free text shown to staff (#206; M4).
- Step 8's mark and the notice writer: the third part.
- The confirmation in any language but English (row 51).

## 8. Documents

The guardrail policy, section 8; the state machines, step 5 and
machine 6; the data model; decisions row 54 and row 46; traceability
(US-C7); STATUS; README.

## 9. Tests

Each row of the three tables through the worker and the in-memory
channel. Every keyword of every list; the folding; near misses that
must go to the model; no entry on both lists. A handed-over session;
a tenant not answering; a stop beside an emergency; a stop beside a
picture. The flags, with a reply that passes and one that is blocked.
End to end: "STOP" gets the confirmation and no echo, and "START"
after it the other.
