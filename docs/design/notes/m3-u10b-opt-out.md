# Design note: opting out and in (M3 unit U10, second part)

Status: proposed by the agent, 2026-11-29, before any code. Reviewed
once as a note (`docs/reviews/2026-11-29-m3-u10b-design.md`: two High
findings) and rewritten; the rewritten note was not reviewed again as a
note. Issue #309. Story: US-C7, criteria 1, 2 and 4 to 7. Order of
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
  54). A word for stopping that is not listed is not a keyword.
- **Only a whole message that is a keyword is read by code.** "Please
  stop sending me things, I have asked twice" is for the model, and in a
  session where the model is not called (handed over; later, paused or
  degraded) it is not read at all (#206).
- **"Stop" as an answer opts out.** A customer who answers a question
  of the assistant's with the one word is opted out, and told so.
- **Whether a model sets the two flags rightly is not measured** (U16).
  A flag set wrongly opts out a customer who did not ask; the
  confirmation says how to undo it.
- **A stop that no turn reads is not applied**: in a message that
  arrives outside the 24-hour window or is left in a session that a
  new one ends (both need the worker to have been down for a day);
  in a voice note or a picture; by the channel's own block or report
  button, which this system never sees (#343). Applying a keyword or
  a tap in the first two cases was proposed and stopped at its design
  review (section 3a).
- **The opt-out is on the contact**, not on the number: a deleted
  contact's opt-out is kept by a hash only from M5.
- **Little is kept of a stop**: the time on the contact, which a start
  erases, and a line of the log.
- **The confirmation is in English**, whatever the keyword's language
  (row 51).

## 2. The lists and the matching rule (#100, #129)

`CONSENT_KEYWORDS` in the core. Every list is read for every message.

| List | Stop | Start |
| --- | --- | --- |
| `en` | stop; stop messages; stop messaging me; stop please; please stop; unsubscribe; opt out; optout | start; start messages; subscribe; opt in; unstop |
| `ar` | توقف; إيقاف; أوقف الرسائل | ابدأ; بدء; أرسل الرسائل |
| `ur` | بند کریں; بند کرو; پیغامات بند کریں; سٹاپ | شروع کریں; شروع کرو; سٹارٹ |
| `hi` | बंद करो; बंद करें; बन्द करो; बन्द करें; संदेश बंद करो; स्टॉप | शुरू करो; शुरू करें; स्टार्ट |
| `bn` | বন্ধ করুন; বন্ধ করো; বার্তা বন্ধ করুন; স্টপ | শুরু করুন; শুরু করো; স্টার্ট |
| `tl` | itigil; ihinto; huminto; itigil ang mga mensahe | simulan; ituloy; magsimula |
| `latin` (Hindi and Urdu in Latin letters) | band karo; band karein; band kar do; messages band karo | shuru karo; shuru karein; shuru kar do |

A message **is a keyword** when its whole text, folded, equals an
entry, folded. The folding is the emergency list's (U10a, 2.2): case,
apostrophes, letter forms, and everything that is not a letter, a mark
or a digit made one space, then trimmed. So "STOP", "Stop." and
" stop!! " are the keyword; "stop by tomorrow?" and "can you stop" are
not. A caption is text and is read the same way.

Kept off the lists, by a test: the words for cancelling (what a
customer says about a booking), for no, for enough, for wait, and
"para" and "bas"; and no entry is on both lists once folded.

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

A contact with no consent who stops and then starts has a consent
record: the start that follows a stop is the customer's own act, asked
for in the words of the confirmation. That is meant.

K4 holds inside a batch too: "start" and then "stop" from a contact who
is not opted out opts them out, and the model is given the one word
"start". An opted-out contact who sends "start" and then "stop" ends
where they began, with a consent record and a second confirmation.

The consent messages of a batch are applied in the order they came, in
one transaction, so K1 to K5 are judged against what the message
before left. Then:

| # | Case | Result |
| --- | --- | --- |
| P1 | A stop (K1) | `contacts.opted_out_at` is set to now. The confirmation is stored to be sent, with the start button |
| P2 | A start (K3) | `opted_out_at` is cleared; a consent record is added, source `opt-in`, with its time. The confirmation is stored, with the stop button |
| P3 | A stop that changes nothing (K2) | Nothing changes. The confirmation is stored again, unless one that says the same was stored for the conversation in the last 60 minutes and has not failed: **a second STOP within the hour gets silence** |
| P4 | Several in one batch | Each is applied. **One** confirmation, for the last of them that was a stop or a start (K1 to K3) |
| P5 | The tenant is not answering | Applied. **No confirmation** (US-C7, 6) |
| P6 | The session is handed over | Applied and confirmed: step 5 comes before step 10. The rest of the batch joins the waiting session |
| P7 | Other messages in the batch | The consent messages are marked as dealt with, and as consent messages (`messages.consent`), in that transaction. **They are not given to the model, in this turn or as history in any later one.** The turn goes on with the rest as if they had not come: a text beside "STOP" is answered as usual (US-C7, 4) |
| P8 | Nothing else in the batch | The turn ends there and its lease is released; the model is not called. The count of unreadable batches is not moved |
| P9 | The turn fails later and is tried again | The consent messages are already marked: nothing is applied or confirmed twice |
| P10 | The lease was lost | Nothing is stored |
| P11 | The worker has no fixed texts (a test of an earlier unit) | Step 5 is not run |
| P12 | An emergency phrase in the same batch | Applied and **not confirmed**: nothing is queued before the emergency text |
| P14 | The session ended while the turn waited | Applied, the messages marked, and **nothing told**: there is no open session to store a message in (#343) |
| P13 | More than 4 confirmations or questions of this section and the next were stored for the conversation in the last 60 minutes | Applied; no confirmation. A customer who alternates STOP and START is told four times an hour |

The confirmation is a `system-reply` with its button, in the language
the other fixed texts are picked in. It carries the disclosure when it
is the first message of its session to be sent.

### 3a. A stop in a message that no turn reads (#343; proposed 2026-12-03, **not built**)

**State: a proposal, reviewed and stopped.** Its design review
(`docs/reviews/2026-12-03-m3-u10b-swept-stop-design.md`) found two
High faults in it as written below: a turn's own batch would be
applied silently by the sweep inside `takeConsent`, and the contact
would be locked with the conversation held in more places, against
the webhook's order, which can undo a webhook. It also raised two
questions that are the maintainer's (decisions row 61). **The code
does what section 1 says: a stop that no turn reads is not applied.**
The text below is kept as what was proposed, not as what is so.

Step 5 runs in a turn. Two places mark a customer's messages as dealt
with without a turn ever reading them, and a stop among them was
marked and **not applied** (section 1; the design review's D4):

- **the window is closed** when the turn begins (`beginTurn`): the
  customer's last message is over 24 hours old, so nothing may be
  sent, and every waiting message of the session is marked;
- **the session has ended** (`openSession`): its last message is over
  24 hours old, and the customer messages nobody dealt with are
  marked.

Both need the worker to have been down, or the queue stuck, for a
day. But an opt-out is the one message whose effect does not expire:
a customer who wrote STOP must not get the next message the business
starts because the system was down when they wrote it.

**The rule.** Before either place marks the messages, the stop and
start keywords and taps among them are applied to the contact, in the
order the messages came, each judged against what the one before
left, exactly as step 5 applies a batch's (K1 to K5; the same
function). What differs from step 5:

- **Nothing is told.** No confirmation is stored: where the window is
  closed nothing may be sent, and an ended session takes no message.
  The customer who opted out learns it from no longer being written
  to; the one who asked to start again is not told either.
- **The emergency text and every other step of the order are not
  applied** to these messages, as before: only consent is.
- Where the window is closed the turn's result says what changed, and
  the worker logs it as it logs a turn's (`opted-out`, `opted-in`,
  with how: a keyword or a tap). Where a session ends the change is
  made and **not logged**: that place is reached from the webhook and
  from every turn, and none of them is told. The time is on the
  contact.

| # | Messages marked without a turn | Contact before | Result |
| --- | --- | --- | --- |
| Z1 | "STOP" (window closed) | not opted out | opted out at that moment; no confirmation; the messages marked; the turn's result names the change; logged |
| Z2 | "STOP" (the session ended) | not opted out | opted out; no confirmation; marked; not logged |
| Z3 | a tap on the stop button, either place | not opted out | opted out, by the tap |
| Z4 | "STOP", then "START" | not opted out | opted out, then in again: not opted out at the end |
| Z5 | "START", then "STOP" | opted out | opted out at the end, at the later moment |
| Z6 | "START" | not opted out | nothing changes (K4: a start from a contact who is not opted out is not a consent message) |
| Z7 | "STOP" | opted out | stays opted out; the time of the first stop is kept |
| Z8 | "please stop sending me things" | not opted out | nothing changes: not a keyword (section 2), and no model reads it |
| Z9 | a text with no keyword; a picture; nothing at all | either | nothing changes, as before |
| Z10 | "STOP" in a message already dealt with | not opted out | nothing changes: only the messages being marked are read |
| Z11 | "STOP" in a session of another contact, or of another tenant | not opted out | nothing changes for this contact |

**What is still not applied** (section 1, unchanged): a stop in a
voice note or a picture; a stop in free text where no model is
called; the channel's own block button.

## 4. Free text: the model's two flags (US-C7, 2 and 7)

Read when the model's output is valid, whether or not its reply then
passes the reply checks, with the two exceptions F8 and F9.

| # | Flag | The contact is | Result |
| --- | --- | --- | --- |
| F1 | `asks-to-stop` | not opted out | As P1: opted out, the confirmation stored. **The assistant's reply is sent as usual beside it**: two messages, in no promised order |
| F2 | `asks-to-stop` | opted out | As P3 |
| F3 | `asks-to-resume` | opted out | **The opt-out is not lifted.** One fixed question with the start button is stored, unless one was stored in the last 60 minutes. Only the tap or a keyword lifts it (K3) |
| F4 | `asks-to-resume` | not opted out | Nothing |
| F5 | both flags | any | The stop is applied (F1 or F2); the other is dropped |
| F6 | a flag, and the turn hands over | any | Both happen: the opt-out and its confirmation, and the handover and its text. The reply is discarded unchecked there (U11), so F9 does not apply |
| F7 | a flag, and the turn stores nothing | any | Nothing is applied. After a lost lease or a newer message, a later turn's model reads the message again. **When the session ended or was handed over while the turn ran, the stop is lost** (#343) |
| F8 | a flag, when the session holds a stop or a start of the customer's (a keyword or a tap, K1 to K3) that is no older than the oldest message of the turn's batch | any | Both flags are dropped: what the customer did by keyword or button is not undone by what the model read in a text that is no newer. Asked of the database when the flag is applied, so it holds when the turn is tried again. A text sent after the keyword is read as usual |
| F9 | a flag, and the reply fails the leak check (O6), or the checks could not run | any | Both flags are dropped: an output that carries the prompt's mark is not acted on |
| F10 | P13's ceiling | any | Applied; no confirmation, no question |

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
- `messages.consent`: null, or `stop`, `start` or `ignored` on a
  customer's message that step 5 took.
- `messages.tells` may also be `opted-out`, `opted-in` or
  `opt-in-question`: how the 60 minutes are counted.

## 7. What is not built

- Anything that reads the opt-out to hold a message back (M5).
- The hash that keeps an opt-out after a contact is deleted (M5).
- A probable stop in free text shown to staff (#206; M4).
- Step 8's mark and the notice writer: the third part.
- What section 1 names as not applied (#343).

## 8. Documents

The guardrail policy, section 8; the state machines, steps 4a and 5 and
machine 6; the data model; decisions rows 54 and 46; traceability
(US-C7); STATUS; README.

## 9. Tests

Each row of the three tables through the worker and the in-memory
channel. Every keyword of every list; the folding; near misses that
must go to the model; the words kept off the lists; no entry on both.
That the model's request holds no keyword text, in the turn and in a
later one. A handed-over session; a tenant not answering; a stop
beside an emergency; a stop beside a picture. The flags, with a reply
that passes and one that is blocked. End to end: "STOP" gets the
confirmation and no echo, and "START" after it the other.
