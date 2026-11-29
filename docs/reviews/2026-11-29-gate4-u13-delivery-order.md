# Gate 4 review: the wait for delivery before the next message (M3 unit U13)

Date: 2026-11-29. Reviewed: the first commit of pull request #350,
which held the code and its design note; the note had not been reviewed
before. The reviewer was an independent agent that did not write
either, working in a copy of the repository, where it ran the tests,
experiments of its own and 11 mutants. The report is below as it was
returned, unedited. The author's response follows it.

## The report

**Gate 4 review: M3 U13 (delivery wait), /tmp/review-u13**

I ran both named test commands (6/6 and 67/67 pass), 11 single mutants, and two throwaway experiment tests appended to `disclosure.test.ts`. All mutants and experiments are restored and `git status` is clean. I did not run `tools/e2e.test.ts`, docker-compose or the full suite, did not exercise concurrency (lock order is by reading only), and did not check whether an NFR bounds the emergency text's time.

**Findings**

**R1 — High. The wait changes outcomes, not just timing: a waiting reply is discarded when the customer writes again.** `packages/db/src/outbound.ts:1525-1541` against `beginTurn`'s discard at `outbound.ts:196-216`.
- Reproduced: "one" sent with no receipt; "two" answered and left `pending` by the wait; customer writes "three"; the turn runs.
- With wait 0: `sent, sent, sent`, `reply_discards` 0.
- With 10 s: "two" is `discarded`, `reply_discards` 1, and the customer gets only what the next reply says.
- Before U13 this window was milliseconds; now it is up to 10 s per message, and a customer typing every few seconds hits it until `REPLY_DISCARDS_MAX` (2).
- The note's "what is honest to say" section omits this, and no test covers it, since every flow test of other units runs with 0.
- Change: decide and document it. Either exempt a reply held only by the delivery wait from the discard and `HELD_BACK`, or accept it in the note with a test at `DELIVERY_WAIT_MS`.

**R2 — Medium. The production default is untested.** `apps/worker/src/handlers.ts:283`. Mutant `?? 0` survives; every `createHandlers` in tests passes the option, and `main.ts:110` relies on the default. Change: one test that omits the option and sees `sent, pending`.

**R3 — Medium. NFR-R7's stated check is not what was built.**
- `nfr.md:41` says "integration test against the mock channel with delayed delivery events". The tests use the in-memory channel and call `storeInbound` directly.
- `apps/mock-whatsapp/src/main.ts` never passes `deliveredAfterMs`, so it is always 200 ms. Development and e2e can never show O2/O3, and a dropped report (errors are swallowed) silently adds 10 s per message against e2e's 10 s polls.
- Change: add an env var for the delay and one worker test against the mock with a delayed report.

**R4 — Low. A lost wake-up race in `storeInbound`.** `packages/db/src/inbound.ts:341-362`. The `EXISTS … pending` check takes no conversation lock. If the next reply is stored in a concurrent uncommitted transaction, the receipt queues nothing and the send job, having seen `sent`, defers the full remainder. Bounded at 10 s. Change: queue unconditionally, or accept it in the note.

**R5 — Low. Redundant jobs.** `inbound.ts:353`. One webhook with `delivered` and `read` for one message queued 2 jobs (measured: 1 becomes 3); N receipts queue N. Harmless but unbounded. Change: collect conversations in a Set and queue once after the loop.

**R6 — Low. The wait is not clamped.** `outbound.ts:1537`. A `sent_at` ahead of `NOW` (clock step) gives `left` above 10 s, and the message behind can then expire at 15 minutes. Change: `Math.min(left, deliveryWaitMs)`.

**R7 — Low. Test gaps.** `max`→`min` survives (no test has two `sent` rows); "queue on `sent` too" survives; `direction = 'outbound'` can be dropped; `read` as a waker is untested; O5 and O7 have no test, though the note's section 5 claims "each row of the table".

**R8 — Note. Dead predicate and stale doc lines.**
- `m.id <> $4` is dead code: the claimed row is `pending`, never `sent`, so O7 holds without it.
- `state-machines.md:379` and `:403` still describe `held` beside the as-built row.
- The traceability row cites tests that do not cover the mock-with-delay check (R3).

**Mutants**

| Mutant | Result |
|---|---|
| `status IN ('sent','delivered')` | Killed (O1) |
| `max`→`min` | **Alive** |
| drop `m.id <> $4` (parameter kept) | **Alive** (equivalent) |
| `left >= 0` | Killed (5 tests) |
| never queue on receipt | Killed (O1, O4-failed) |
| queue on `sent` too | **Alive** |
| handler default 0 | **Alive** |
| mock never reports | Killed (mock test 1) |
| drop `EXISTS pending` | Killed ("queues no job") |
| drop `direction` | **Alive** |
| queue on `delivered` only | Killed (O4-failed) |

**Could not fault**
- Deferral: capped by `JOB_MAX_DEFER_MS`, and `deferJob` gives the attempt back.
- `sent_at` null on a `sent` row: unreachable, since only `apply` sets `sent` and it sets `sent_at`; if it happened, it holds nothing.
- Early receipt: applied in `recordSend`, and the handler loop claims the next message in the same run.
- Order of checks: expiry and `send_not_before` come before the wait; a burst of 5 adds 40 s at most.
- Lock order: the webhook takes advisory locks then the message row and never the conversation; no ring found.
- Circular import: constants only, and tests load.
- Mock timer: `unref`'d and cleared on close.

## Author's response

**These fixes are checked by the author only.**

| Finding | Response |
| --- | --- |
| R1 | Accepted as it is, and said first in the note: a reply that waits is a reply not yet sent, and is discarded for a newer message as since U2, with both answered together. Where the channel reports delivery the window is the time of that report, not ten seconds. A test at the real wait holds what happens. Exempting such a reply was not taken: it would send an answer the customer has already written past (#351) |
| R2 | Fixed: a test with nothing set sees the second message wait |
| R3 | In part: the stand-in's delay is now a setting, `PSA_MOCK_DELIVERED_AFTER_MS`, with `off`. The worker against the stand-in with a delayed report is not tested: the note and traceability say so (#351) |
| R4 | Accepted and said in the note (#351) |
| R5 | Fixed: one job for a conversation in a webhook; a test |
| R6 | Fixed: the wait is never longer than itself |
| R7 | Tests added for two accepted messages and for a report of `read`. The note no longer claims every row (#351 for the rest) |
| R8 | The dead condition is removed; the state machines say `held` is not built; the traceability row is reworded |

Of the 11 mutants 5 were alive, one of them equivalent. Two now have a
test (`max`, the default), one is removed with the dead condition; the
other two are #351's.
