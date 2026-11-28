# Design note: a tenant that is not answering, and the notice to staff (M3 unit U10, third part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #309, which this part closes. Stories: US-C1, 6 and the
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
- **"Not answering" in M3 means a required setting is missing** (U3):
  the currency, the support contact, the notification address or the
  business hours. Verified channel credentials, which machine 9 also
  asks for, are M4's.
- **No email is sent by anything in M3.** The notice to staff about an
  emergency is queued and taken by a writer that writes one line of
  the log. Nobody is told. The worker refuses to start in production
  with that writer.

## 2. Step 8: the mark

When a turn reaches step 8 and the tenant is not answering, the batch
is **marked as dealt with and as received while not answering**
(`messages.unanswered`), the lease is released, and nothing is sent.
Today the batch is left unmarked, so a later turn answers it when the
settings are complete: that is what changes.

| # | Case | Result |
| --- | --- | --- |
| A1 | A batch with text; the tenant is not answering | Each message is marked dealt with and `unanswered`. No model, no reply |
| A2 | A tap on the person button, alone or beside text | The same: step 8 comes before step 11. **No handover is made**, and the tap is marked `unanswered` |
| A3 | A batch that cannot be read (a picture) | The same, and no unsupported-type reply (U10a, N6). The count of unreadable batches is not moved |
| A4 | A batch of ignored kinds only (a reaction) | Marked dealt with, **not** `unanswered`: nothing was said |
| A5 | An emergency phrase | Step 4a came first: the emergency text and the handover (U10a, E3). Not `unanswered` |
| A6 | A stop or start keyword or tap | Step 5 came first: applied, not confirmed (U10b, P5). Not `unanswered`; the rest of the batch is A1 |
| A7 | The session is handed over | Step 10 is checked first in the code: the batch joins the waiting session and is **not** marked `unanswered`. The order of checks has step 8 first; the effect differs only in the mark |
| A8 | The tenant answers again; the customer writes again in the same session | The new message is answered. The `unanswered` messages are **not given to the model as history**: the assistant does not answer them (US-C1, 7) |
| A9 | The tenant answers again; the customer does not write | Nothing: no turn is started for them |
| A10 | The lease was lost | Nothing is stored |

What a message is marked with: `text`, a kind that cannot be read
(U10a's list) and the person tap are `unanswered`; any other kind is
only dealt with.

## 3. The notice to staff

A **notice** is a job, `notify-staff`, for one tenant. Its payload
names what happened and its subject, and **holds nothing a customer
wrote, no number and no name**: `{ "notice": "emergency",
"handoverId": … }`.

| # | Case | Result |
| --- | --- | --- |
| S1 | A handover becomes urgent: the reason `emergency` is added and it was not urgent before | One notice is queued, in the transaction that made it urgent |
| S2 | The reason is added again, or another reason is added to an urgent handover | Nothing: once for a handover |
| S3 | The job is taken | The writer is called. The only writer writes one line of the log: the event `staff-notice`, the code `emergency`. The job is done |
| S4 | The writer fails | The job is tried again, as any job |
| S5 | The worker's settings name the logging writer, in production | The worker does not start |

**Not built:** an email; the ceiling of 5 such emails an hour for a
tenant (it guards a mailbox, and there is none); the notices of
degraded mode (U15 queues them); who is written to.

## 4. The database

Migration 0016: `messages.unanswered`, a boolean, false by default,
true only on a customer's message that is dealt with.

## 5. Documents

The state machines, step 8 and machine 9; the data model; the
guardrail policy, section 6 (the email); traceability (US-C1);
STATUS; README; decisions rows 30 and 34.

## 6. Tests

Each row of the two tables through the worker and the in-memory
channel. That a later turn's request holds no `unanswered` text. That
the notice's payload holds only the two names. The production guard.
