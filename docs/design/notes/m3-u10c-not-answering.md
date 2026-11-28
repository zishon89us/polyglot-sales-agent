# Design note: a tenant that is not answering, and the notice to staff (M3 unit U10, third part)

Status: proposed by the agent, 2026-11-29, before any code. Reviewed
once as a note (`docs/reviews/2026-11-29-m3-u10c-design.md`: one High
finding) and rewritten; the rewritten note was not reviewed again as a
note. Issue #309, which this part closes. Stories: US-C1, 6 and the
first half of 7; US-C6, 10 in the part that tells staff. Order of
checks, step 8. Plan, questions 2 and 7 (decisions rows 30 and 34,
**neither answered**: this builds on the proposals, as the plan says).

## 1. What is honest to say first

- **A customer who writes to a business that is not answering gets
  nothing, and after this part they never get an answer to that
  message.** That is the story's rule (US-C1, 7): the assistant does
  not come back to old messages when the business is set up again.
  Until M4 no person sees them either: the list of unanswered
  conversations is the dashboard's.
- **The assistant then does not know what was said.** "Haircut on
  Saturday?" to a business that is not answering, and "at 3?" a minute
  after it is set up: the second is answered without the first.
- **A request for a person is dropped** for such a tenant: the tap is
  marked, no handover is made, and one line of the log says so.
- **"Not answering" in M3 means a required setting is missing** (U3):
  the currency, the support contact, the notification address or the
  business hours. One statement stores all four, so in M3 a tenant is
  not answering only before its profile is first loaded. With M4's
  credential checks a tenant could stop answering for a moment, and
  this rule would then mark real customers' messages for good: it
  must be looked at again there (#345).
- **The mark is made when the message's turn starts**, not when the
  message is received.
- **No email is sent by anything in M3.** The notice to staff about an
  emergency is queued and taken by a writer that writes one line of
  the log. Nobody is told. The worker refuses to start in production
  with that writer.

## 2. Step 8: the mark

When a turn reaches step 8 and the tenant is not answering, the batch
is **marked as dealt with and as received while not answering**
(`messages.received_while_not_answering`), the lease is released, and
nothing is sent.

Today such a batch with text is left unmarked and its job ends: it
waits until the customer writes again in the same session, and is then
read with the new message, and answered if the settings are complete
by then. That is what changes. Messages left so before this change are
not marked by the migration: they are answered when their customer
next writes.

One function does it, in one transaction: it checks the lease, **reads
the settings again with the tenant's row held**, and marks only if the
tenant is still not answering. If the settings are complete by then,
nothing is marked and the turn goes on.

| # | Case | Result |
| --- | --- | --- |
| A1 | A batch with text; the tenant is not answering | Each message is marked dealt with and received while not answering. No model, no reply. The log: `turn-skipped`, `not-answering` |
| A2 | A tap on the person button, alone or beside text | The same: step 8 comes before step 11. **No handover is made.** The log says `not-answering-person` in place of `not-answering` |
| A3 | A batch that cannot be read (a picture) | No unsupported-type reply and no count, as U10a built it (N6); new here is only the mark |
| A4 | A batch of ignored kinds only (a reaction) | Dealt with, as before, and **not** marked: nothing was said |
| A5 | An emergency phrase | Step 4a came first: the emergency text and the handover (U10a, E3). Not marked |
| A6 | A stop or start keyword or tap | Step 5 came first: applied, not confirmed (U10b, P5). Not marked; the rest of the batch is A1 |
| A7 | The session is handed over (it can be: A5) | Step 10 is checked first in the code, as U11 built it: the batch joins the waiting session, a tap adds its reason, and the customer is told again if no telling of this attachment is live. **The messages are not marked**, which US-C1, 6 asks for beside the joining (#345). After 24 hours the handover is detached and the next batch is A1 |
| A8 | The tenant answers again; the customer writes again in the same session | The new message is answered. The marked messages are **left out of the history given to the model** (`sessionHistory`): the assistant does not answer them (US-C1, 7) |
| A9 | The tenant answers again; the customer does not write | Nothing: no turn is started for them |
| A10 | The lease was lost | Nothing is stored |
| A11 | The settings were completed between the turn's look and the mark | Nothing is marked; the turn goes on and the batch is answered |

What is marked: `text`, a kind that cannot be read (U10a's list) and
the person tap. Any other kind is only dealt with.

## 3. The notice to staff

A **notice** is a job for one tenant. The job's type says what
happened, `notify-staff-emergency`; its subject and its whole payload
are the handover's identifier. **Nothing a customer wrote, no number
and no name.**

| # | Case | Result |
| --- | --- | --- |
| S1 | A handover becomes urgent: it is created with the reason `emergency`, or the reason is added to one that was not urgent | One notice is queued, in the transaction that made it urgent |
| S2 | The reason is given again, another reason is added to an urgent handover, or an urgent handover that was detached is attached again | Nothing: once for a handover, however long it lives |
| S3 | The job is taken | The writer is called. The only writer writes one line of the log: the event `staff-notice-not-sent`, the code `emergency`. The job is done |
| S4 | The writer fails | The job is tried again, as any job. A writer may so be called twice for one notice: nothing for a line of the log, and M4's sender must not send twice |
| S5 | The logging writer, in production | The worker does not start: a fact of its own in the production guard, `logging-notice-writer` |

**Not built:** an email; the ceiling of 5 such emails an hour for a
tenant (it guards a mailbox, and there is none); the notices of
degraded mode (U15 queues them); who is written to.

## 4. The database

Migration 0016: `messages.received_while_not_answering`, a boolean,
false by default, true only on a customer's message that is dealt
with.

## 5. Documents

The state machines, step 8 and machine 9; the data model; the
guardrail policy, section 6 (the email); traceability (US-C1);
STATUS; README; decisions rows 30 and 34.

## 6. Tests

Each row of the two tables through the worker and the in-memory
channel. That a later turn's request holds no marked text. That the
notice's payload holds only the identifier. The production guard's
new fact, alone.
