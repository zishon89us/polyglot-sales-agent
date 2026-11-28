# Design note: one sender's rate limit and pause (M3 unit U12, first part)

Status: proposed by the agent, 2026-11-29, before any code. Reviewed
once as a note (`docs/reviews/2026-11-29-m3-u12a-design.md`: three High
findings) and rewritten; the rewritten note was not reviewed again as a
note. Issue #311. Story: US-C17, criteria 1 to 4. Order of checks, step
9. Findings answered here: #87, #130, #131, #190, each in its part on
the pause.

U12 has further parts after this one: the turn cap and the token
budget (NFR-C2), and the tenant's own limits (#157). Issue #311 is
closed by the last.

## 1. What is honest to say first

- **A person who types fast is silenced.** Twenty-one short messages
  in five minutes, which some people send in one excited minute, get
  one notice and then fifteen minutes in which nothing they write is
  answered, not even a request for a person. The story asks for that.
  So is a phone that several people share, and a number that stands
  for many.
- **More than the twenty-first message is lost.** The turn that finds
  the limit crossed drops its whole batch, which can hold messages
  from before the twenty-first; and a reply that was waiting to be
  sent for earlier messages is discarded with them.
- **What is dropped is never read.** It is not answered and not given
  to the model later. After the pause the customer must write again.
- **A backlog trips it.** Messages are counted by when they were
  stored. If the channel holds back twenty-one of one customer's
  messages and delivers them together, the customer is paused.
- **It limits what we spend on the model, not what we store.** Every
  message is still received, stored and given a job.
- **It is one number's limit**, and the numbers cannot be changed for
  a tenant. Many numbers writing to one tenant are not held by it
  (#157, a later part). Twenty messages every five minutes, for ever,
  never trip it.
- **In a handed-over session it does nothing**, and a session is
  handed over by one tap on the person button or one emergency
  phrase. No model is called there, so what such a sender still costs
  is storage and a job for each batch. The order of checks has the
  pause before the handed-over check; the code has it after (#347).
- **The notice is in English only** (row 51).

## 2. The numbers

From the glossary: more than **20** inbound messages in **5** minutes
(the 21st starts it), then a pause of **15** minutes. Constants in the
core.

**What counts:** every message of the contact that is stored, of any
kind, whatever step it ended at (#130, #190): a keyword, a tap, a
picture, a reaction, a message to a tenant that is not answering, a
message in a handed-over session.

**The window** is the five minutes that end at the time the newest
message of the turn's batch was stored, a keyword that step 5 took
included. A message is in it by **the
time it was stored**, and by nothing the channel says of it. So a turn
that starts late judges the same messages as one that starts at once.

## 3. Step 9: what code does

When a turn starts, after the emergency phrases (4a), the stop and
start keywords (5), the handed-over check (10, which the code has
first) and the tenant's answering check (8). In one transaction with
the conversation's lease held. **The pause is kept on the
conversation** (`conversations.rate_paused_until`): a contact has one
conversation, the turn already holds it, and the contact's row, which
the webhook locks first, is not touched.

| # | Case | Result |
| --- | --- | --- |
| L1 | Not paused; 20 or fewer messages in the window | Nothing: the turn goes on |
| L2 | Not paused; more than 20 in the window; the batch holds text, a tap on the person button or a kind that cannot be read | **The pause starts**: 15 minutes from now. The rate notice is stored to be sent. The whole batch is marked as dealt with and as received in a pause. No model, no handover. A reply that still waits to be sent is discarded, and what it answered is marked the same; one whose earlier try may have reached the customer is left to its send |
| L2a | Not paused; more than 20 in the window; the batch holds ignored kinds only (reactions) | Nothing: such a batch counts, and does not start a pause |
| L3 | Paused; or the pause is over and the newest message of the batch was stored in it | The batch is marked as dealt with and as received in a pause (`messages.rate_paused`). Nothing is sent, no model is called, no handover is made. **Marked messages are left out of what the model is given**, then and later |
| L4 | Paused; a tap on the person button, or text that asks for a person | As L3: the request is dropped and not kept (US-C17, 3; #131). The log says `rate-paused` |
| L5 | Paused; a picture | As L3: no unsupported-type reply, and the count of unreadable batches is not moved |
| L6 | The pause's time has passed; a new message | L1 or L2, judged afresh. Messages stored in the last five minutes of the pause are in the window: a contact who kept flooding is paused again at once, with a new notice. **One notice for a pause**, so at most four an hour. A batch that holds a message stored in the pause and one stored after it is read whole |
| L7 | An emergency phrase, paused or not | Step 4a came first: the emergency text and the handover. The pause does not hold it back; the session is then handed over (section 1) |
| L8 | A stop or start keyword or tap, paused or not | Step 5 came first: applied, and confirmed under its own ceiling of four an hour (U10b, P13), which is what bounds a flood of keywords (#130). A batch of nothing else ends there, so no pause starts on it |
| L9 | The session is handed over | Step 10 came first: the batch joins the waiting session. No pause is started and no notice is sent. The messages still count |
| L10 | The tenant is not answering | Step 8 came first: marked as received while not answering. Step 9 is not run, whatever the batch holds: no pause is started and nothing is sent |
| L11 | The session is no longer open when the transaction looks | Nothing is paused and nothing marked; the turn ends as any turn whose session ended |
| L12 | The lease was lost | Nothing is stored |
| L13 | The worker has no fixed texts (a test of an earlier unit) | Step 9 is not run |

The pause holds across sessions.

The notice is a `system-reply`, not held back or discarded for a
newer message. It carries the disclosure when it is the first message
of its session to be sent. Its text names the fifteen minutes and says
that what is sent meanwhile is not read.

A reply that was waiting to be sent for an earlier batch is discarded
when the new turn starts, as for any newer message (U2), and its
messages are part of the batch that is dropped. That discard is
counted as any other (`reply_discards`).

## 4. The database

Migration 0017: `conversations.rate_paused_until`, a time, null when
never paused; `messages.rate_paused`, true only on a customer's
message that is dealt with; an index for the count.

## 5. What is not built

- A limit on what is received and stored (section 1).
- The turn cap, the token budget and the tenant's limits: later parts.
- Anything for staff: no notification exists to hold back (US-C17, 2,
  "no notification is sent", is true because none is built).

## 6. Documents

The state machines, step 9 and its place before step 10; the data
model (the pause is on the conversation, not the contact);
traceability (US-C17); the glossary's row; STATUS; README.

## 7. Tests

Each row of the table through the worker and the in-memory channel:
twenty messages answered, the twenty-first paused with one notice; a
batch that straddles the limit; a turn that looks late; messages, a
tap and a picture during the pause, and that none reaches the model
after it; after 15 minutes; a second pause and its notice; an
emergency and a stop during it; a handed-over session; a tenant not
answering.
