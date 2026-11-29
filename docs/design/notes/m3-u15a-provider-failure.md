# Design note: when the model's provider fails (M3 unit U15, first part)

Status: proposed by the agent, 2026-11-29, before any code; reviewed
once (`docs/reviews/2026-11-29-m3-u15a-design.md`) and rewritten after
it. The rewritten note was not reviewed again as a note; it was changed
once more after the code review
(`docs/reviews/2026-11-29-gate4-u15a-provider-failure.md`). Issue #314.
Story: US-C15, criteria 1 to 5. State machines, section 8 (the
per-session mark). Findings answered here: #99 (how the tries nest),
#189 (which clock). Leftovers: #355.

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
- **Only the button reaches a person during an outage.** "I want a
  person", written as text, is read by the model, and the model is what
  failed. A channel that drops buttons leaves the text alone. The
  fallback's own words say "tap the button below or ask for a person":
  the second does not work then, and a customer who writes it gets no
  second fallback and waits for the fifteenth minute.
- **A session can be handed over though the provider is back:** the
  mark stays until an answer is stored, so a retry whose good answer was
  dropped for a newer message leaves it, and the next turn after the
  deadline hands over without a call. And a retry that falls on the
  deadline never calls: the last real try can be 60 to 90 seconds before
  it (#355).
- **At fifteen minutes the session is handed over, and nobody answers
  a handover before M4.** For as long as a provider is down, every
  customer ends in a handover that no person can pick up.
- **The fifteen minutes are counted from the oldest unanswered
  message**, not the last, which is what the story says. That is the
  maintainer's to decide (decisions, row 57); this is built on it
  until then.
- **Each retry is a turn**, and a turn counts toward the session's cap
  of thirty (U12). One chain of retries through fifteen minutes is at
  most 14 turns and 42 calls when the provider fails at once, and 8
  turns and 24 calls when every call times out. Every message the
  customer writes after a failed turn starts one turn more; messages
  that were already tried start none, though each webhook queued a job. A round of tools that ran
  before the failure runs again in each retry.
- **How long a customer waits for the fallback:** 65 seconds when the
  first call times out three times; up to 220 seconds when the turn's
  last call does.
- **A customer who is paused by the rate limit during an outage** loses
  the failed batch with the rest, and is not handed over (#355).
- **The fallback's fifteen minutes run from when it was stored**, not
  sent: if sending it failed, there is no other (#355).
- **Nothing here has met a real provider.** The failures are the
  client's own codes, made by a scripted adapter.

## 2. The tries inside one turn (US-C15, 1; #99)

A call to the model that ends in `timeout`, or in `provider-error`
with the code `unavailable`, `rate-limited` or `other`, is tried
again, after 1 second and then after 4 seconds. **A turn has two such
further tries in all**, whichever of its calls use them: the first
call of a turn is tried 3 times, as the glossary says; a turn of five
rounds does not get fifteen. The lease is renewed before each try.
Each try leaves its own trace; they are one turn.

A turn's longest run was 165 seconds (`packages/core/src/jobs.ts`).
Two more calls of 20 seconds, their two traces of 5 and waits of 5
make it **220 seconds**, under the 240 a handler is given.

Not tried again inside the turn:

| Code | What happens |
| --- | --- |
| `bad-request`, `refused` | The same request would fail the same way. The session is handed over at once with `provider-failure` |
| `not-authorised` | A failed turn at once (section 3): tried again each minute, as an outage is, since a corrected credential ends it |
| any, when the batch holds a tap on the person button | Handed over at once with `requested`, as U11 built it |

**How this nests with the job's own tries:** a provider's failure no
longer fails the job. The job ends normally, and what comes next is
section 3's. A job is tried again by the queue only for a fault, which
is a thrown error (a bug, the database gone), as before.

**What the operator sees:** each failed turn writes one log line,
`provider-failed`, with the code, also when a tap handed it over. Until now the dead job raised an
alert; an alert on this line is M6's (#355).

## 3. A turn that failed (US-C15, 2 to 4)

The **deadline** is the stored time of the session's oldest message
not yet dealt with, plus 15 minutes.

In one transaction, with the lease held. The batch is **left as it
is**, not marked as dealt with: it is what a later try answers.

| # | Case | Result |
| --- | --- | --- |
| F1 | The turn failed, before the deadline | The session is marked: `awaiting_retry_since` is set to now, unless it is set, and `provider_failed_at` to now. The fallback text is stored to be sent, with the person button, as a `system-reply` that is not a `fallback` (it does not count toward two in a row). The time is kept (`provider_fallback_sent_at`). Two timers are set, each replacing the one before: a **retry job** in 60 seconds plus up to 30 at random, and never later than the deadline; a **deadline job** at the deadline. The lease is released |
| F2 | The same, and a provider-failure fallback was stored for this session less than 15 minutes ago | As F1 without the text |
| F3 | Either job runs, or the customer writes a message after the failed turn | An ordinary turn over everything not yet dealt with |
| F3a | Another job runs (one is queued for each webhook) while the session is marked, the deadline has not passed, no message is newer than the failed turn and none is a tap | No turn: the lease is given back and the batch waits for the retry |
| F4 | A turn is about to call the model, the session is marked, and the deadline has passed | No call. The session is handed over with the reason `provider-failure` (and `requested`, when the batch holds a tap); the handover text; the batch is marked |
| F5 | The turn failed, at or after the deadline | Handed over as F4, with no fallback |
| F6 | A customer's message of the session is marked as dealt with, by anything (a reply, a handover, the rate pause, the session's end), and none other waits | The mark is cleared, by the database (section 5). A keyword dealt with beside a batch that still waits leaves it |
| F7 | The session was handed over while the turn ran | Nothing is stored but the batch's mark |
| F8 | The turn failed for a tenant with no fixed texts loaded (a test of an earlier unit) | Thrown, as before |
| F9 | The lease was lost, or the session ended | Nothing is stored |

F4 sits before the turn cap and the token budget, and before the pack
is looked up: the deadline job's turn needs neither the model nor the
pack to hand over. That is the backstop when the retry job has died.

A message that merely waited long, with no failed try behind it (the
worker was down), is answered, not handed over: the session is not
marked. If its one try then fails after the deadline, it is handed
over at once (F5); if it fails 30 seconds before, 30 seconds after its
fallback.

A reply that was discarded for a newer message opens its messages
again. If the session is marked then, the deadline is counted from
them.

## 4. Where it sits in the turn

The emergency phrases, the keywords, the handed-over check, the
tenant's answering, the rate pause, the batch that cannot be read and
the tap alone all come before any call, as they do now, and are not
changed. F4 comes next, then the cap and the budget.

## 5. The database

Migration 0019: `sessions.awaiting_retry_since`,
`sessions.provider_failed_at` and `sessions.provider_fallback_sent_at`,
three times, null by default; and a trigger on `messages` that clears
the first when an inbound message's `handled_at` is set and no other
of the session waits. One place, so no way of dealing with a batch can
leave a stale mark.

The two timers are not cancelled when the mark is cleared: each runs,
finds nothing to do or an ordinary turn, and ends.

## 6. What is not built

- Degraded mode, the health checks, the operator's switch, the notices
  to tenants, and trying every marked session at once when the
  provider is back: the second part.
- A fallback text of its own for a fault of ours.
- An alert; a sweep over marked sessions (#355).

## 7. Documents

The state machines, section 8; the glossary's row; the data model;
traceability (US-C15); decisions, row 57; STATUS; README; #99 and
#189.

## 8. Tests

Through the worker with a scripted adapter and no real waits: two
failures then an answer; three failures; two tries for the turn, not
for each call; each code that is not tried again; the fallback once in
fifteen minutes; the two timers and their times; a retry that answers
and clears the mark; the handover at the deadline with no call; a
failure after the deadline; a message that only waited; a tap, alone
and with the deadline passed; the mark cleared by another path.
