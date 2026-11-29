# Design note: when the model's provider fails (M3 unit U15, first part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #314. Story: US-C15, criteria 1 to 5. State machines,
section 8 (the per-session mark). Findings answered here: #99 (how the
tries nest), #189 (which clock).

U15 has a **second part**: degraded mode, its health checks, the
operator's switch and the notices to tenants (criteria 6 to 8). Issue
#314 is closed by that part.

## 1. What is honest to say first

- **Today a provider's failure leaves the customer with nothing.** The
  turn throws, the job is tried six times over about a minute, and then
  it is dead. This part gives them a message and a way to a person.
- **The message is the same fallback text** as for an answer that
  failed its checks: "Sorry, I could not answer that", with the person
  button. It does not say that the fault is ours, or that an answer
  will follow.
- **At fifteen minutes the session is handed over, and nobody answers
  a handover before M4.** For as long as a provider is down, every
  customer ends in a handover that no person can pick up.
- **Each retry is a turn**, and a turn counts toward the session's cap
  of thirty (U12). A fifteen-minute outage uses up to fifteen of them.
- **Nothing here has met a real provider.** The failures are the
  client's own codes, made by a scripted adapter.

## 2. The tries inside one turn (US-C15, 1; #99)

A call to the model that ends in `timeout`, or in `provider-error`
with the code `unavailable`, `rate-limited` or `other`, is tried
again: **3 tries in all, waiting 1 second and then 4 seconds**. The
lease is renewed before each try. Each try is a call and leaves its
own trace; they are one turn.

A `provider-error` with the code `bad-request`, `not-authorised` or
`refused` is **not tried again**: the same request would be refused
the same way. It is a failed turn at once.

**How this nests with the job's own tries:** a provider's failure no
longer fails the job. The job ends normally, and what comes next is
section 3's. A job is tried again by the queue only for a fault, which
is a thrown error (a bug, the database gone), as before.

## 3. A turn that failed (US-C15, 2 to 4)

In one transaction, with the lease held. The batch is **left as it
is**, not marked as dealt with: it is what a later try answers.

| # | Case | Result |
| --- | --- | --- |
| F1 | The turn failed (section 2) | The session is marked: `awaiting_retry_since` is set to now. The fallback text is stored to be sent, with the person button, as a `system-reply`. The time is kept (`provider_fallback_sent_at`). A job is queued to try again in **60 seconds**. The lease is released |
| F2 | The same, and a provider-failure fallback was stored for this session less than **15 minutes** ago | As F1 without the text |
| F3 | The retry job runs, or the customer writes again | An ordinary turn over everything not yet dealt with: the failed batch and what came since. If it stores a reply, or ends the batch any other way, the mark is cleared |
| F4 | A turn is about to call the model for a batch that already failed, and the oldest message of that batch was stored **15 minutes** ago or more | No call. The session is handed over with the reason `provider-failure`; the handover text; the batch is marked; the mark is cleared |
| F5 | The turn failed, and the batch held a tap on the person button | The session is handed over with the reason `requested`, as U11 built it. No mark, no fallback |
| F6 | The session is handed over for any other reason while marked | The mark is cleared. Step 10 then keeps the assistant from answering (US-C15, 5) |
| F7 | The session ends | Nothing answers it; the mark is of no further use |
| F8 | The turn failed for a tenant with no fixed texts loaded (a test of an earlier unit) | Thrown, as before |
| F9 | The lease was lost | Nothing is stored |

**The fifteen minutes are counted from the oldest unanswered message
of the batch that failed** (#189), not from the latest: a customer who
writes every few minutes through an outage is handed over fifteen
minutes after the first message that went unanswered, not never. This
is stricter than the story's wording ("last customer message") and
keeps the invariant P1 in both readings.

**A batch "already failed"** when the session's mark is set and at
least one message of the batch was stored before it. A message that
merely waited long, with no failed try behind it (the worker was
down), is answered, not handed over.

The fallback is not an answer of the assistant: it does not count
toward the two fallbacks in a row that hand over (state machines,
section 8), and it is not held back or discarded for a newer message.

**How long a customer waits at worst:** a failed turn takes up to
3 × 20 seconds and 5 seconds of waits; then the fallback. Tries follow
each 60 seconds. At 15 minutes, the handover's text.

## 4. Where it sits in the turn

The check F4 is made where the turn cap and the token budget are
looked at, before them: a session at its cap whose batch already
failed is handed over once, with both reasons' texts being the same
handover text.

The emergency phrases, the keywords, the handed-over check, the
tenant's answering, the rate pause and the batch that cannot be read
all come before any call, as they do now, and are not changed.

## 5. The database

Migration 0019: `sessions.awaiting_retry_since` and
`sessions.provider_fallback_sent_at`, two times, null by default.

## 6. What is not built

- Degraded mode, the health checks, the operator's switch, the notices
  to tenants, and trying every marked session at once when the
  provider is back: the second part.
- A fallback text of its own for a fault of ours.

## 7. Documents

The state machines, section 8; the glossary's row; the data model;
traceability (US-C15); STATUS; README; #99 and #189.

## 8. Tests

Each row of the table through the worker with a scripted adapter and
no real waits: one failure and two then success; three failures; a
code that is not tried again; the fallback once in fifteen minutes;
the retry job; success clearing the mark; the handover at fifteen
minutes from the oldest message; a message that only waited; a tap; a
handover for another reason.
