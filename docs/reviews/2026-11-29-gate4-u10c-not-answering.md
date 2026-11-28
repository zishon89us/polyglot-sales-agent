# Gate 4 review: a tenant that is not answering, and the notice to staff (M3 unit U10, third part)

Date: 2026-11-29. Reviewed: commit `402a1d4` of pull request #344. The
reviewer was an independent agent that did not write the code, working
in a copy of the repository, where it ran the tests, an experiment of
its own and 14 mutants. The report is below as it was returned,
unedited. The author's response follows it.

## The report

**Gate 4 review, M3 U10c (commit 402a1d4), in /tmp/review-u10c**

I ran the worker, db and environment suites (15 files, 821 tests, green), 14 mutants one at a time against that same set, and a temporary scratch test that called `markNotAnswering` directly, including against an uncommitted settings update on another connection. I did not run apps/api tests, the migration's down by hand, a real two-worker race, `finishTurn` in full, or check README and traceability beyond their diff; every mutant and the scratch test are restored and `git status` is clean.

**Findings**

**R1 — Medium — A10, A11 and the row lock have no test** (`packages/db/src/outbound.ts` 668-679; `apps/worker/src/disclosure.test.ts` "third part").
- Three mutants survive: never re-read the settings, drop the lease check, drop `FOR SHARE`.
- The code is right today: my scratch test showed the call waits for the open update, then returns `"answering"` with nothing marked and the lease kept; a wrong token gives `"lost-lease"`.
- The note's section 6 promises "each row of the two tables"; A9, A10, A11 and S2's re-attach clause are missing.
- Change: add db-level tests for A10 and A11 (settings completed before the call, and a concurrent uncommitted update as I did), or have STATUS say they are untested.

**R2 — Medium — the A7 test proves little** (`disclosure.test.ts` ~2694).
- It asserts only that the last message is `["text", true, false]`.
- It does not check that the batch joined the handover, that nothing was reported as `not-answering`, or that a tap added its reason.
- Change: assert the outcome `handed-over` and the handover's reasons, and add the "after 24 hours the next batch is A1" half.

**R3 — Low — STATUS overstates** (`docs/STATUS.md` line 5 and the new entry).
- "U1 to U11 done" sits beside U10b's own entry saying six mutants have no test (#343).
- "Never answered or given to the model" is untrue for A7 messages (unmarked, in history after detach) and for messages whose turn starts after setup.
- Change: qualify both sentences.

**R4 — Low — `said` is wider than the condition that triggers the mark** (`apps/worker/src/turn.ts` 514-521).
- Sequence: a batch of `""` plus "hello" marks the empty text as "said".
- With `tell` undefined, a person tap is marked but `person` is false, and a tap-only batch is not marked at all (test-only configuration).
- Change: build `said` from the same predicates as `hasText` and `tapped`.

**R5 — Low — the handler accepts any defined `handoverId`, and the logging writer is silent without `report`** (`apps/worker/src/handlers.ts` 71-75, 233-246).
- A bad job is retried until dead like any other; a dead notice raises only the generic operator alert.
- Change: check `typeof handoverId === "string"`, and note for M4 that a dead emergency notice needs its own escalation.

**R6 — Note — `PRODUCTION_REASONS` order differs from emission order** (`packages/core/src/environment.ts` 74-77 against 122-140). The constant ends shared-channel, stand-in-model, logging-notice-writer; emission is stand-in-model, logging-notice-writer, shared-channel. The test title says "in the order of the sentences".

**R7 — Note — decisions rows 30 and 34** (`docs/decisions-needed.md`). The table is still four cells per row. Row 34 runs "operator's command **Built on…" with no full stop, and both put status in the Decision column where row 29 puts it in "If no".

**R8 — Note — migration 0016.** The `CHECK` is validated by a full scan of `messages` under an exclusive lock; harmless now, worth a `NOT VALID` then `VALIDATE` pattern once there is data.

**Mutants**

| # | Mutant | Result | Killed by |
| --- | --- | --- | --- |
| M1 | Mark everything `said` | Killed | A3 and A4 |
| M2 | Never re-read the settings | **Alive** | — |
| M3 | Always return "answering" | Killed | A1, A2, A3, A5/A6, A8, N6 |
| M4 | Drop the history filter | Killed | A8 |
| M5 | `person: false` | Killed | A2 |
| M6 | Queue on every emergency | Killed | S1 to S3, E4 |
| M7 | Never queue | Killed | S1 tests, E1, E4, P12 |
| M8 | Drop the guard's refusal | Killed | environment tests, worker.test "settings" |
| M9 | Config fact set false | Killed | worker.test "settings" |
| M10 | Drop `unreadable` from the condition | Killed | A3 and A4, N6 |
| M11 | Drop the tap from `said` | Killed | A2 |
| M12 | Drop the lease check | **Alive** | — |
| M13 | Drop `FOR SHARE` | **Alive** | — |
| M14 | Do not release the lease | Killed | R7, A3, A5/A6, A8 |

**Could not fault**
- `FOR SHARE` is permitted for the application role and does wait for a concurrent settings update.
- "Missing" matches `answering().settingsMissing`; `channelConnected` is not used by the turn.
- The UPDATE skips already-handled messages and satisfies the constraint in one statement.
- `answering` is not asked again after the block; a throw abandons the lease; the unreadable branch is equivalent for an answering tenant.
- Code order gives A5, A6 and A7 as the note says.
- Marked messages have `answered_by` null, so `beginTurn` never reopens them.
- `open?.urgent !== true` is right on all five paths, including the expired handover replaced by a new one.
- The enqueue is inside each caller's tenant transaction; no unique index on jobs can reject it.
- The API not setting the new fact is right: it runs no writer.
- State-machines step 8, the data model and guardrail policy section 6 match the code.

## Author's response

No finding was High. **These fixes are checked by the author only.**

| Finding | Response |
| --- | --- |
| R1 | Tests added for A10 and A11, which call the function with a wrong lease, and with the settings completed by then (mutants M2 and M12). **Not tested:** that the read waits for a load of the profile that is still open (M13); the reviewer's own experiment showed it does. A9 and the re-attached handover of S2 have no test of their own: #345 |
| R2 | Fixed: the test now holds that the batch joined, that the handover is the one it was, that nothing is reported as not answering, and that after 24 hours the next batch is A1 |
| R3 | Fixed: both sentences of STATUS are qualified |
| R4 | Fixed: an empty text is not marked. A worker with no fixed texts is a test's |
| R5 | The identifier's type is checked. A notice that dies needs its own alarm with M4's sender: #345 |
| R6 | Fixed: the list is in the order the refusals are given |
| R7 | The full stop is added. The status stays in the question's cell: the other cells say what yes and no would mean |
| R8 | Noted for the first migration that meets real data: #345 |

Of the 14 mutants 3 were alive; two of them now have a test.
