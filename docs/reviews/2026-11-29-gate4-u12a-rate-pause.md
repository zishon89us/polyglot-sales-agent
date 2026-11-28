# Gate 4 review: one sender's rate limit and pause (M3 unit U12, first part)

Date: 2026-11-29. Reviewed: commit `728dafb` of pull request #346. The
reviewer was an independent agent that did not write the code, working
in a copy of the repository, where it ran the tests, experiments of its
own and 12 mutants. The report is below as it was returned, unedited.
The author's response follows it.

## The report

I read the design note, the diff, `beginTurn`, `openSession`, `stamp`, the consent step and `handlers.ts`'s reporting; ran the 10 "rate limit and pause" tests (pass), five temporary experiment tests and 12 mutants. I did not run the full suite, the migration down/up round trip, `EXPLAIN` on the index, or any concurrent (two-worker) sequence; the in-flight-turn findings are from reading only. Every changed file was restored (`git status --short` is empty; the temporary tests were removed with `git checkout`).

## Findings

**R1 — High. `apps/worker/src/turn.ts` ~507 and 541: L10 is broken for a batch of ignored kinds.** The not-answering block is entered only if `hasText || tapped || unreadable`. A reaction-only batch skips it and reaches `applyRateLimit`. Run: tenant with `business_hours = NULL`; 20 texts (marked not-answering); then one `reaction`. Result: pause started, and the customer is sent the disclosure plus the rate notice by a tenant that is not answering (`reported`: `not-answering`, then `rate-pause-started`). Change: evaluate `answering()` once before step 9 and skip step 9 whenever settings are missing, whatever the batch holds; add this test.

**R2 — Medium. Same place: a reaction-only batch can start a pause and is marked `rate_paused`.** 21 reactions on an answering tenant give a notice and a 15-minute silence (run: paused, 21 marked). The note's section 2 says reactions count, but nothing says a batch that previously ended as `no-text` should be the one that triggers a notice. Decide and state it in L2, or let ignored-kind batches count without triggering.

**R3 — Medium. `outbound.ts` ~726: the window ends at the newest message left in `handled`, not the batch's newest.** Step 5 removes consent messages first. 20 texts plus a later `stop` in one batch: count is 20, the model is called (run: 1 call, not paused). Section 2 says a keyword counts. Change: pass the whole batch's ids for `newest`, or note it.

**R4 — Medium. `outbound.ts` ~724: `paused` is judged at the turn's time, the window at stored time.** A message stored at 14:59 of the pause whose turn starts at 15:01 (batching wait, backlog, retry) is answered by the model if the flood is older than 5 minutes, though the notice says "Messages you send before then are not read". Reading only; my experiment for this was mis-built. Change: also drop messages with `created_at < rate_paused_until`, or soften the notice.

**R5 — Medium. A reply can still be sent during a pause; the note does not admit it.** `beginTurn` leaves a pending assistant reply alone when `reply_discards >= REPLY_DISCARDS_MAX` or `unknown_outcomes > 0`; nothing in `applyRateLimit` discards it, so it is sent after the notice. Contradicts US-C17 criterion 1 and section 3's last paragraph. Reading only. Change: discard pending assistant replies in `drop()` when a pause starts, or document it.

**R6 — Low. Tests do not pin the SQL.** Counting outbound rows too survives (M3); `>` to `>=` at the window's old edge survives (M10); a 6-minute window is caught only by the constants assertion (M13). My boundary experiment confirmed the code is right (exactly 5 minutes old: excluded; 1 ms younger: paused). Add those two tests.

**R7 — Low. `outbound.ts` ~727: `count(*)` is unbounded.** 100,000 messages in five minutes means a 100,000-row index scan per turn, per batch, for the whole pause (the `paused` branch still computes it). Change: check `paused` first; count with `LIMIT 21`.

**R8 — Low. Docs.** `state-machines.md` step 9 still says "If this message is the one that crosses the limit" and line 45 says steps "5 to 9" count; neither mentions R1-R3. `m3-u8-fixed-texts.md:56` still describes the notice as "will pause". STATUS says "what is received in a pause is never read" (false under R4).

**R9 — Note. L11.** `openSession` can end the session and mark the batch handled without `rate_paused`, then `session-over` is returned; consistent with other paths, untested here.

## Mutants

| Mutant | Result | By |
| --- | --- | --- |
| `<=` to `<` at limit | Killed | L1/L2, window test |
| Limit 21 | Killed | L1/L2 and four others |
| Window from turn time | Killed | window test |
| Count outbound too | **Alive** | — |
| Window lower bound `>=` | **Alive** | — |
| Window 6 minutes | Killed, by constants assertion only | numbers test |
| Never mark `rate_paused` | Killed | L1/L2, L2, L3-L5 |
| Drop history filter | Killed | US-C17, 4 |
| Pause 0 minutes | Killed | L1/L2, L3-L5, L6 |
| No notice | Killed | seven tests |
| Skip `paused` branch | Killed | L3-L5, L6 |
| Block above not-answering | Killed | L10 |

Two more (drop marking handled rows; no session check) did not apply and were not run.

## Could not fault

- `at` is used for both the `paused` comparison and the UPDATE; consistent under a test clock.
- 20 free, 21 paused; other conversations excluded by `conversation_id`; index matches the predicate.
- Empty `handled` gives count 0; a consent-only batch never reaches step 9.
- Reopened messages had their reply discarded, so marking them is as the note says.
- Check constraint agrees with `drop()`; an exception after the UPDATE rolls back.
- Notice is 168 characters (limit 300); `handlers.ts` reports both new codes as `turn-skipped`.
- Emergency, handed-over and `model.texts` undefined paths match L7, L9, L13.

## Author's response

**These fixes are checked by the author only.** No second agent read
them or ran the mutants again.

| Finding | Response |
| --- | --- |
| R1 | Fixed: whether the tenant is answering is asked once, and step 9 is not run for a tenant that is not, whatever the batch holds. The reviewer's sequence is a test |
| R2 | Decided: a batch of ignored kinds alone counts, is dropped in a pause, and does not start one. In the note (L2) and a test |
| R3 | Fixed: the window ends at the newest of the batch the turn began with; a test |
| R4 | Fixed: a batch whose newest message was stored in the pause is dropped though its turn starts after it; a test. A batch that holds a message from after the pause too is read whole, and that is said (L6) |
| R5 | Fixed: a reply that waits when the pause starts is discarded and what it answered is dropped; a test. One whose earlier try may have reached the customer is left to its send, and that is said |
| R6 | Two tests added: nineteen of theirs and one of ours, and a message exactly five minutes older than the newest |
| R7 | Fixed: the pause is looked at first, and the count reads no more than twenty-one rows |
| R8 | The three documents are corrected |
| R9 | Not tested: #347 |

Of the 12 mutants 2 were alive; both now have a test.
