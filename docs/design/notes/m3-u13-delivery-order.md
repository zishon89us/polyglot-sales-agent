# Design note: the wait for delivery before the next message (M3 unit U13)

Status: written by the agent, 2026-11-29, with the code. **Not reviewed
as a note:** the rule is about the order of our own messages, not about
a person or money, so the unit loop asks for the code review only.
Issue #312. Story: US-C18, 6. NFR-R7. Finding #139 is answered in
section 2. #290's part on a receipt that arrives before the send is
recorded was settled in U8 (`early_receipts`).

## 1. What is honest to say first

- **Order on the customer's phone is not ours to give.** The channel
  does not promise it (`compliance.md`, finding 7). This makes it more
  likely, and no more.
- **A second message can be up to ten seconds later than it was.**
  Where the channel reports delivery, it goes when the report comes.
  Where it does not, it waits the ten seconds.
- **A reply that waits can be discarded.** While it waits it is a
  reply not yet sent: if the customer writes again in those seconds it
  is discarded and both messages are answered together, as since U2,
  and that is counted (two such discards in a row at most). Before
  this unit that could happen in a few milliseconds; now in up to ten
  seconds, where the channel is slow to report.
- **A report can come a moment too early to wake the next message**:
  if the next reply is being stored at the instant the report is
  applied, no job is queued and the message waits out its ten seconds.
- **The emergency text waits too**, if another message of ours was
  accepted in the ten seconds before it and is not yet reported
  delivered.

## 2. The rule

Before a message of a conversation is sent, the newest message of
ours in that conversation that the channel **accepted and has not yet
reported on** (`sent`) is looked at. If it was accepted less than
**10 seconds** ago, the next message waits for the rest of them.

| # | The message before | The next message |
| --- | --- | --- |
| O1 | `delivered` or `read` | Goes |
| O2 | `sent`, less than 10 seconds ago | Waits until 10 seconds after it was accepted |
| O3 | `sent`, 10 seconds ago or more | Goes |
| O4 | `failed`, `discarded`, withheld, or never sent (#139) | Goes: only a message the channel has and has not reported on is waited for |
| O5 | `sending`: its call has not ended | Waits, as built in M2: one message of a conversation at a time |
| O6 | There is none | Goes |
| O7 | The same message, tried again after a refusal | Not held by itself |

When a report of `delivered`, `read` or `failed` is applied to a
message of ours and its conversation has a message that waits, a send
job is queued at once: the next message goes then, not at the ten
seconds.

A report that arrived before the send was recorded is applied when it
is recorded (U8), so the message is then already `delivered`, and
nothing waits.

The wait does not count toward the 15 minutes after which a message
expires any differently: it is at most ten seconds for each message
before it.

## 3. The stand-in for WhatsApp

Reports delivery by itself, 200 ms after it accepts a message
(`PSA_MOCK_DELIVERED_AFTER_MS`; `off` for none), when it has a webhook
address: so the path is used end to end, and the
development set-up does not wait ten seconds between messages.

## 4. Not built

- The state `held` of the outbound machine: a message that waits stays
  `pending`.
- Anything for quiet hours or a daily limit (M5).

## 5. Tests

Rows O1 to O7 against the in-memory channel; a report that
wakes the next message; a report of `sent`, which wakes nothing;
another conversation's message, which is not waited for; the worker
with nothing set; a reply that waits and is discarded; the stand-in's
own report. O5, O7 and the two before them were added on 2026-12-03
(#351). **Not tested:** the worker against the
stand-in with a delayed report, which is NFR-R7's own wording of the
check: the stand-in's report and the worker's handling of a report are
tested apart, and together only by the end-to-end test at 200 ms.
