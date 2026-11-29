# Gate 4 review: the turn cap and the daily token budget (M3 unit U12, second part)

Date: 2026-11-29. Reviewed: commit `e07bb30` of pull request #348. The
reviewer was an independent agent that did not write the code, working
in a copy of the repository, where it ran the tests, experiments of its
own, the day's boundary against the database and 16 mutants. The report
is below as it was returned, unedited. The author's response follows
it.

## The report

**Ran:** the focused suite (10 pass), 16 mutants one at a time via a script outside the repo, two temporary experiment tests in disclosure.test.ts, and the day-boundary SQL against the running PostgreSQL. Every mutated file and the test file were restored (`git status` clean, test file byte-compared). **Not checked:** the full suite, tools/e2e, migration up/down execution, query plans, job retry counts, and the lost-lease / session-over / handed-over-meanwhile returns (read only).

## Findings

**R1 — Medium — packages/db/src/outbound.ts:191 (`beginTurn`), apps/worker/src/turn.ts:643.** At the budget a waiting reply is discarded, though the code comments say it is kept. Sequence (run): turn 1 stores "First." pending; tokens reach the budget; customer writes again. Result: statuses `["discarded","sent"]`, and the customer receives only "A person will reply". `beginTurn` discards because the session is under 30 turns; `keepReplies` then has nothing to keep. A paid-for answer is thrown away and nobody replies before M4. The `finishTurn` comment "(the turn cap, the budget)" and turn.ts "one that still waits is sent first" are false for the budget; B3 is silent. Change: give `beginTurn` the budget so it skips the discard when either limit is reached, or state in the note and comments that the budget discards.

**R2 — Low — turn.ts:628 (`handOver(["requested"])`).** A tap alone at the cap discards the kept reply, contradicting C7 ("not discarded… by the handover"). Sequence (run): 30th reply pending, customer taps the person button only. Result: `["sent","discarded","sent"]`, reasons `["requested"]`. Read, not run: an emergency at the cap goes through `raiseEmergency` without `keepReplies`, so likely the same. Change: pass `keepReplies` when the session is at the cap, or narrow C7's wording.

**R3 — Medium (test gap) — disclosure.test.ts:3290-3420.** Design note §7 promises tests that do not exist: "a new session", "a turn tried again", "another tenant's spending" (B5), plus C4, C5, C8. Mutant M11 (count turns across all the tenant's sessions) survives; with it every session of a tenant is capped after 30 turns tenant-wide. Change: add a two-session test and a two-tenant budget test.

**R4 — Low (test gap) — turn.ts:647.** Reporting `limit` on every end, not only `stored`, survives (M10). No test covers lost-lease, newer-message or handed-over-meanwhile at a limit; a false `limit-reached` warning would pass.

**R5 — Low — outbound.ts:863.** `modelUse` sums the tenant's whole day of traces on every turn even with no budget set (B1). The new index does not cover the token columns, so each turn does heap reads for every call of the day. Change: skip the sum when no budget is set, or `INCLUDE (input_tokens, output_tokens)`.

**R6 — Note — turn.ts:680-687.** Retries after a provider fault each write a trace under a new `turn_id` (`randomUUID` per `turnItself`), so an outage burns the cap with calls that cost nothing. A 30th turn that faults is never answered: its retry sees 30 and hands over. Documented in the note, but it is not in row 55.

**R7 — Low — config.ts:66, docker-compose.yml:26.** `PSA_DAILY_TOKEN_BUDGET=` or `"  "` starts quietly with no budget, despite the comment "must not start quietly". docker-compose.yml and tools/e2e.test.ts list settings without this one (grep; compose structure not opened), so a budget set in `.env` may not reach the compose worker.

**R8 — Note — two clocks.** `started_at` comes from the bounded client's clock (the worker's `Date`; main.ts passes no `now`), the day boundary from `clock_timestamp()` in the database. Skew matters only around local midnight.

**R9 — Note — bounded.ts:646.** A call whose trace insert fails is paid for and leaves no row; the turn throws and retries uncounted. With the database down `modelUse` fails first, so it is closed; only a refused insert leaks.

## Mutants

| Mutant | Result |
|---|---|
| cap `>=` to `>` | Killed (C1/C2, C3, C6, C7, B6) |
| budget `>=` to `>` | Killed (B3) |
| `modelUse` counts rows | Killed (C6) |
| budget from `turn_started_at` | Killed (B4) |
| no day boundary | Killed (B4) |
| UTC day | Killed (B4) |
| `beginTurn` condition dropped | Killed (C7) |
| `beginTurn` subquery counts rows | **Alive** |
| trigger ignores `keepReplies` | Killed (C7) |
| turn does not pass `keepReplies` | Killed (C7) |
| never report `limit` | Killed (C1/C2, B3, B4, B6) |
| budget before cap | Killed (B6) |
| accept "0" | Killed (worker.test.ts) |
| `limit` regardless of `end` | **Alive** (R4) |
| turns not scoped to the session | **Alive** (R3) |

## Could not fault

- Day boundary SQL: correct for Asia/Riyadh, America/New_York on both 2026 clock-change days, Asia/Kolkata, and Africa/Cairo's missing midnight.
- `ai_traces.session_id` and `turn_id` are NOT NULL; forced RLS covers `ai_traces` and `tenants` for `psa_app`.
- A trace is written for timeout and thrown calls; there is one `generate` call site, behind the block.
- C7 order: reply, then handover text (`ORDER BY created_at`); the hold-back lifts when the handover marks the batch.
- 15-digit budgets stay below 2^53; "0100", "1e6", "-5" are refused.
- Docs (state-machines, glossary, data-model, STATUS, row 55) match the code for the cap.

## Author's response

No finding was High. **These fixes are checked by the author only.**

| Finding | Response |
| --- | --- |
| R1 | Fixed: the start of a turn is given the budget, and at it, as at the cap, a reply that waits is not discarded; a test |
| R2 | The note's C7 is narrowed: a tap alone and an emergency hand over as they always do, and a reply that waits is then discarded. Not changed (#349) |
| R3 | Two tests added: thirty turns of an earlier session of the same customer do not count; another tenant's spending is not this tenant's. Not added: C5 and C8 by name, and a turn tried again through the queue (the count of a turn with no reply is tested with seeded traces): #349 |
| R4 | No test: #349 |
| R5 | Fixed: the day's tokens are summed only when a budget is set |
| R6 | Added to decisions row 55 |
| R7 | The comment is corrected: a value that is empty is no budget. The compose file holds fixed development values and reads no `.env`, so no budget reaches it; left so |
| R8, R9 | Noted in #349 |

Of the 16 mutants 3 were alive. One now has a test (turns not scoped
to the session); the shared count is now one piece of SQL used in both
places, which removes the second; the third (R4) is #349's.
