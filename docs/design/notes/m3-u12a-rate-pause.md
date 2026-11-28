# Design note: one sender's rate limit and pause (M3 unit U12, first part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #311. Story: US-C17, criteria 1 to 4. Order of checks,
step 9. Findings answered here: #87, #130, #131, #190, each in its part
on the pause.

U12 has further parts after this one: the turn cap and the token
budget (NFR-C2), and the tenant's own limits (#157). Issue #311 is
closed by the last.

## 1. What is honest to say first

- **A person who types fast is silenced.** Twenty-one short messages
  in five minutes, which some people send in one excited minute, get
  one notice and then fifteen minutes in which nothing they write is
  answered, not even a request for a person. The story asks for that.
- **What they wrote in the pause is never answered.** After it they
  must write again. What they wrote stays in the session's history, so
  the assistant can read it when they do.
- **It limits what we spend on the model, not what we store.** Every
  message is still received, stored and given a job. A flood still
  fills the table.
- **It is one number's limit.** Many numbers writing to one tenant are
  not held by it (#157, a later part).
- **In a handed-over session it does nothing.** No model is called
  there, and in M3 nobody is notified of messages there. Whether a
  customer in a live chat with staff can be paused is M4's to settle
  (#87, #190).

## 2. The numbers

From the glossary: more than **20** inbound messages in **5** minutes,
then a pause of **15** minutes. Constants in the core.

**What counts:** every message of the contact that is stored, of any
kind, whatever step it ended at (#130, #190): a keyword, a tap, a
picture, a reaction, a message to a tenant that is not answering, a
message in a handed-over session.

**The window** is the five minutes before the moment the turn looks,
and a message is in it by **the earlier of the channel's time for it
and the time it was stored**. So a backlog that the channel delivers
at once after an outage, with old times, does not trip the limit; a
flood now does.

## 3. Step 9: what code does

When a turn starts, after the emergency phrases (4a), the stop and
start keywords (5), the handed-over check (10, which the code has
first) and the tenant's answering check (8). In one transaction with
the conversation's lease and the contact's row held.

| # | Case | Result |
| --- | --- | --- |
| L1 | The contact is not paused; 20 or fewer of their messages are in the window | Nothing: the turn goes on |
| L2 | Not paused; more than 20 in the window | **The pause starts**: `contacts.rate_paused_until` is set to 15 minutes from now. The rate notice is stored to be sent, once. The batch is marked as dealt with. No model, no handover |
| L3 | Paused | The batch is marked as dealt with. Nothing is sent, no model is called, no handover is made, nothing is counted against the session (US-C17, 2) |
| L4 | Paused; a tap on the person button, or text that asks for a person | As L3: the request is dropped and not kept (US-C17, 3; #131). The log says `rate-paused` |
| L5 | Paused; a picture | As L3: no unsupported-type reply, and the count of unreadable batches is not moved |
| L6 | The pause's time has passed; a new message | L1 or L2, judged afresh. The messages sent during the pause are in the window if they are less than five minutes old: a contact who kept flooding is paused again at once, **with a new notice** |
| L7 | An emergency phrase, paused or not | Step 4a came first: the emergency text and the handover. The pause does not hold it back |
| L8 | A stop or start keyword or tap, paused or not | Step 5 came first: applied, and confirmed under its own ceiling of four an hour (U10b, P13), which is what bounds a flood of keywords (#130) |
| L9 | The session is handed over | Step 10 came first: the batch joins the waiting session. **No pause is started and no notice is sent**, however many messages (section 1). The messages still count, so the pause can start with the first batch after the handover is detached |
| L10 | The tenant is not answering | Step 8 came first: marked as received while not answering. No pause is started; nothing can be sent |
| L11 | The pause starts while the session's 24 hours have run out | The pause is set; no notice, since there is no open session to store it in |
| L12 | The lease was lost | Nothing is stored |
| L13 | The worker has no fixed texts (a test of an earlier unit) | Step 9 is not run |

The pause is the contact's: it holds across sessions.

The notice is a `system-reply`, not held back or discarded for a
newer message. It carries the disclosure when it is the first message
of its session to be sent. English only (row 51).

A reply the assistant had already stored for an earlier batch is sent
as it would have been: the pause stops new turns, not messages on
their way.

## 4. The database

Migration 0017: `contacts.rate_paused_until`, a time, null when the
contact was never paused.

## 5. What is not built

- A limit on what is received and stored (section 1).
- The turn cap, the token budget and the tenant's limits: later parts.
- Anything for staff: no notification exists to hold back (US-C17, 2,
  "no notification is sent", is true because none is built).

## 6. Documents

The state machines, step 9; the data model; traceability (US-C17);
the glossary's row; STATUS; README.

## 7. Tests

Each row of the table through the worker and the in-memory channel:
the 20th message answered, the 21st paused with one notice; messages
during the pause; a tap and a picture during it; after 15 minutes; a
backlog with old channel times; an emergency and a stop during it; a
handed-over session; a tenant not answering.
