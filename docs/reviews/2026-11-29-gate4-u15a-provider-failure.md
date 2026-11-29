# Gate 4 review: when the model's provider fails (M3 unit U15, first part)

Date: 2026-11-29. Reviewed: pull request #354 as first committed (the
code and the design note together). The reviewer was an independent
agent that did not write either, working in a copy of the repository
with no network. The report is below as it was returned, unedited. The
author's response follows it.

## The report

**What I read, ran and did not check.** Read: the design note, the earlier design review and response, US-C15, the Gate 4 checklist, the whole diff `origin/main...HEAD`, and around it `beginTurn`, `finishTurn`, `joinHandover`, `applyHandoverTrigger`, `openSession`, `lease.ts`, `jobs.ts`, the status path of `inbound.ts`, the consent and rate-limit call sites in `turn.ts`, and the grants in the migrations. Ran: `apps/worker/src/disclosure.test.ts` unmodified (221 passed, 43.5 s); `isolation.test.ts`, `migrate.test.ts`, `log.test.ts` and `turn.test.ts` unmodified (138 passed); 24 single-change mutants against `-t "provider fails"`; four throwaway experiments added to the test file. Every changed file was restored and `git status` is clean. Not checked: `claimNextSend`/`recordSend` beyond a grep; whether the Bedrock adapter returns or throws on a network error; real timing (all waits are 0 in tests); the down migration beyond reading it; whether pg's millisecond `Date` puts the deadline job a fraction of a millisecond early (test clocks have no microseconds, so my check was inconclusive); lint and type-check.

I found no High: every interleaving I traced ends in an answer or a handover, apart from the ones the note already admits (rate pause, dead deadline job, fallback not sent).

## Findings

**R1 — Medium. One failed turn per webhook, back to back, not one per batch.** `packages/db/src/inbound.ts` (a `process-conversation` job per webhook) with `beginTurn` and `failTurn`.
- Sequence: the provider is down and the customer sends three messages in three webhooks within the batching window. The first job's turn fails (3 calls) and `failTurn` releases the lease. The other two jobs, deferred on `busy`, each find no message newer than `turn_started_at`, so the window counts as closed and each runs a full failing turn at once.
- Experiment: three `batch()` calls then one `run()` gave 3 turns, 9 calls and three `provider-failed` lines before the 60-second retry was touched.
- Effect: a customer who writes ten short messages costs ten turns and thirty calls in seconds, with no wait between them, against a failing or throttled provider. That counts toward the cap of 30 and can end in a `limit` handover.
- The note's "every batch the customer writes meanwhile is one turn more" and the response to D3 ("a session has one chain") do not hold as written.
- Change: do not start a turn from a `process-conversation` job when the session is marked, no inbound message is newer than the last failed turn, and a `retry-turn` job is queued. For example, have `failTurn` record the failure time and `beginTurn` return `idle` for that case unless the job type is `retry-turn` or `provider-deadline`. Add the three-webhook test.

**R2 — Medium. A timeout is never tested, and the code that handles it can be removed with all tests green.** `apps/worker/src/turn.ts`, the `while (result.kind === "timeout" || ...)` loop.
- Mutant M21 drops `timeout` from the loop condition and survives. With it a timed-out call falls through to `result.output`, throws a TypeError, and the job dies after six tries, which is the behaviour before this change.
- Criterion 1 names "exceeds 20 seconds" first, and Gate 4 asks for a test per criterion that fails without the change. Traceability admits the gap; it is still the commonest outage.
- Change: one test with a `hang` step, or a client stub returning `{ kind: "timeout" }`, giving three calls, the fallback and `provider-failed timeout`.

**R3 — Medium. "One chain" is asserted by a line that cannot fail.** `disclosure.test.ts`, test F2, last assertion.
- Mutant M16 (`replaceJob` → `enqueueJob` in `failTurn`) survives. Each `due()` plus `run()` consumes the queued timers before the next failure, so there is never an old timer to replace.
- This is the whole of the D3 fix.
- Change: fail a turn, then fail a second from a new customer message while the first `retry-turn` is still queued, and expect exactly one `retry-turn` and one `provider-deadline`.

**R4 — Low. The trigger clears the mark while the failed batch still waits.** `0019_provider_failure.up.sql`; `takeConsent` in `turn.ts`.
- Sequence: "hello" fails and the session is marked. Past the deadline the customer sends "STOP". `takeConsent` marks the STOP message, the trigger clears the mark, and "hello" is still unhandled. F4 no longer applies, so the model is called three more times and the session is then handed over by F5.
- Experiment: 3 calls where F4 promises none. The outcome for the customer is still a handover.
- The same happens for any path that deals with part of what waits. It also moves `awaiting_retry_since`, which the second part will count.
- Change: clear only when nothing is left, by adding to the function's UPDATE `AND NOT EXISTS (SELECT 1 FROM messages WHERE session_id = NEW.session_id AND direction = 'inbound' AND handled_at IS NULL)`. Test it with STOP beside a waiting text.

**R5 — Low. A marked session is handed over although the provider has recovered.** `turn.ts`, the F4 check (`marked && overdue`).
- The mark is cleared only when a message is handled, not when a call succeeds.
- Sequence: a retry turn at about minute 13:30 gets a good answer, but the customer wrote meanwhile, so `finishTurn` returns `newer-message` and drops the reply. The next turn starts after 15:00 and F4 hands over without a call, to a handover nobody answers before M4.
- Related, by design but unsaid: a retry clamped to the deadline can never call the model, since `overdue` is `<=`. The last real attempt can be 60 to 90 seconds before the deadline.
- Change: let F4 apply only when the session's last call failed (for example, no successful trace since `awaiting_retry_since`), or state this in the note.

**R6 — Low. A tap beside text whose call fails writes no `provider-failed` line.** `turn.ts`, the `if (tapped)` branch in the loop; `handlers.ts`.
- Experiment: `reported` was only `handed-over requested`.
- Note section 2 says each failed turn writes one line with the code. An outage in which customers tap is invisible to the operator, and to the second part's count.
- Change: return `providerFailed: code` from that branch as the F5 branch does, and assert it in the tap test.

**R7 — Low. Documents that the code does not match.**
- `docs/design/architecture.md`, "Timers": the awaiting-retry timers are "cancelled when the mark is cleared" and "a timer cannot outlive the state it belongs to". Nothing cancels them; they run and find nothing. The diff does not touch this file. Fix the row, or call `cancelJobs` where the mark clears.
- Note section 2 and `packages/core/src/jobs.ts`: "210 seconds". The 165 counted five traces of 5 seconds; two more tries are two more traces, so 220, still under 240.
- `turn.ts`, doc comment of `runTurn`: still says it throws on a timeout or a provider's failure and that the job is tried again.
- Criterion 1 becomes "two further tries for the turn". That is recorded in the glossary and state machines, but there is no decisions row for it, whereas the oldest-message reading got row 57.

**R8 — Note. The fallback text invites what the note says does not work.**
- The text ends "tap the button below or ask for a person". Note section 1 says only the button reaches a person in an outage.
- A customer who types "a person please" gets a failed turn, no second fallback (F2), and silence until minute 15.
- A text of its own is listed as not built; until then the admission should name the wording.

**R9 — Note. Test gaps against the table.**
- F7 has no test (mutant M15 survives).
- F9 has none, for either the lost lease or the ended session in `failTurn`, nor for the lost lease after the in-turn wait.
- F8 is covered only by the older `turn.test.ts` S2.
- F6 "by anything" is tested for the emergency path and raw SQL only.
- The exact deadline boundary is untested (M18 survives).
- The trigger's `OLD.handled_at IS NULL` is untested (M7 survives); it matters for the `coalesce(handled_at, ...)` updates in `consent.ts` and `markNotAnswering`.
- The default random jitter is never exercised.
- `near(..., 5)` lets the 60 seconds be anything from 55 to 65.

## Mutants

| # | Change | Result |
| --- | --- | --- |
| M1 | Retry budget reset for each call | killed (1) |
| M2 | F4 on `marked` alone | killed (5) |
| M3 | F4 on `overdue` alone | killed (2) |
| M4 | Failure path: `overdue` → `failed` | killed (1) |
| M5 | `least(..., deadline)` removed | killed (1) |
| M6 | Fallback always stored | killed (1) |
| M7 | Trigger: drop `OLD.handled_at IS NULL` | **alive** |
| M8 | Trigger: drop `direction = 'inbound'` | **alive** (near equivalent: outbound rows never get `handled_at`) |
| M9 | `PROVIDER_CODES_FINAL` empty | killed (3) |
| M10 | No deadline job | killed (4) |
| M11 | Fallback stored with `fallback` true | killed (11) |
| M12 | F4 check removed | killed (3) |
| M13 | No `coalesce` on the mark | killed (1) |
| M14 | Every code retried inside the turn | killed (3) |
| M15 | `failTurn`: F7 branch removed | **alive** |
| M16 | Timers queued with `enqueueJob`, not `replaceJob` | **alive** |
| M17 | Deadline from the newest message | killed (2) |
| M18 | `overdue`: `<=` → `<` | **alive** |
| M19 | Tap ignored in the failure loop | killed (2) |
| M20 | No `provider-failed` report | killed (6) |
| M21 | `timeout` dropped from the loop condition | **alive** |
| M22 | Fallback never stored a second time | killed (1) |
| M23 | `failTurn` does not release the lease | killed (8) |
| M24 | Fallback time not kept | killed (8) |

18 killed, 6 alive.

## Could not fault

- **Stale mark:** it is set only in `failTurn`, under the lease, with the batch unhandled, and any handling clears it. Reopening a discarded reply's messages does not fire the trigger.
- **Trigger and roles:** it runs as the invoker under the tenant's row-level rule. `psa_cross` has no rights on `messages` or `sessions` and never fires it. EXECUTE revoked from PUBLIC does not stop it firing (tests run as `psa_app`). The search path is pinned.
- **Lock order:** every writer of `handled_at` already holds the conversation's lock; the status path of `inbound.ts` goes outbound message → session and cannot form a ring with it.
- **A running job when its timer is replaced:** it is not cancelled, completes by its own id, and the new one stands. A deadline job deferred on `busy` or on the batching window loses no attempt and is replaced correctly.
- **The retry chain ends:** each `failTurn` clamps the retry to the deadline, and a newer message cannot move the deadline later.
- **F5 at failure, the final codes, `not-authorised`, the tap, both reasons in F4, and F4 before the cap, the budget and the pack:** as the note says.
- **The fallback:** a `system-reply` with `fallback` false, once per 15 minutes per session, stored in the same transaction as the mark and timers.
- **`failTurn`'s SQL:** parameter types, `greatest`/`least`, the `coalesce` for no waiting message, `FOR UPDATE OF s`.
- **Stale timers after an answer or handover:** they find `idle` or run an ordinary turn; at most one of each type stays queued.
- **Logs:** `provider-failed` carries a code only.
- **Isolation test:** lists the new function with the right settings.
- **Down migration:** drops the trigger, function and columns in a valid order.

## Author's response

**The fixes below were checked by the author only**: no reviewer has
read them.

| Finding | Response |
| --- | --- |
| R1 | Fixed: a failed turn records when it failed (`sessions.provider_failed_at`), and a job that is not the retry or the deadline's starts no turn when the session is marked, the deadline has not passed, no message is newer than that time and none is a tap (the note, F3a). A test with three webhooks: one turn, three calls, one log line |
| R2 | Fixed: a test with a client that times out |
| R3 | Fixed: a test in which a second turn fails while the first's timers are still queued |
| R4 | Fixed as proposed: the trigger clears the mark only when no message of the session waits; a test with STOP beside a waiting text |
| R5 | Not changed; said in the note, section 1, and left in #355 |
| R6 | Fixed: the tap's handover carries the code, and the test asserts the line |
| R7 | Fixed: the architecture's row; 220 seconds in the note and in `jobs.ts`; `runTurn`'s comment; decisions row 58 |
| R8 | Said in the note, section 1; a text of its own stays unbuilt (#355) |
| R9 | Not done, and listed in #355: F7, F9, the exact boundary, the random part of the wait. With R4's change the trigger's `OLD.handled_at IS NULL` no longer decides anything alone |

Mutants M16 and M21 are answered by R3's and R2's tests. M7, M15 and
M18 were left alive; M8 is near equivalent. None was run again after
the fixes.
