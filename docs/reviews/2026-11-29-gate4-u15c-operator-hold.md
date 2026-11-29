# Gate 4 review: the operator's hold on degraded mode (M3 unit U15, third part)

Date: 2026-11-29. Reviewed: pull request #358 as first committed. There
was no design note for this part: the design is ADR 0011's and the state
machines'. The reviewer was an independent agent that did not write the
code, working in a copy of the repository with no network. The report is
below as it was returned, unedited. The author's response follows it.

## The report

**Scope.** I read the whole diff, `holdDegraded` and `recorded` in `packages/db/src/operator.ts`, the `service degraded` and `jobs retry` blocks, `only`/`ready` and USAGE in `apps/ops/src/commands.ts`, the new tests, `packages/db/src/service.ts`, the `provider-health` handler and the first-check path in `apps/worker/src/handlers.ts`, `beat` in `packages/db/src/worker.ts`, migration 0020, the u15b note, ADR 0011's `service degraded` rows, state machines section 8, and Gate 4. I ran `pnpm exec vitest run apps/ops` unmodified: 1 file, 83 tests, all passed. I then ran 12 mutants, restoring each; `git status` is clean. Not checked: the worker and db test suites were not run; the races were reasoned from the code, not exercised with two connections; issue and PR numbers (#358, #227) could not be verified offline; the cross-tenant role's privileges are taken from migration 0020 and the passing ops tests.

## Findings

**R1 — Medium. The command and USAGE do not say that nobody answers the handovers.**
Place: `apps/ops/src/commands.ts`, the USAGE `service degraded` paragraph and the `on` output; `docs/STATUS.md`, the new U15 third-part entry.
- USAGE says each waiting session "is handed over to a person after 15 minutes". The command prints "every session that waits is handed over after 15 minutes".
- The u15b note (section 1) says the handover is one "nobody can answer before M4", and US-C14 (tell staff) is unbuilt.
- STATUS says "to handovers nobody answers before M4; the command says so when it is run". It does not.
- Sequence: the operator runs `on` for maintenance, reads "handed over to a person", and leaves it held for an hour. Every customer of every tenant who writes gets one fallback, then a handover that no person sees, and the assistant no longer answers that session.
- Change: add to USAGE and to the `on` output a line such as "until M4 nobody is told of a handover: those customers get no answer". Either that, or correct the STATUS sentence; the first is better.

**R2 — Low. The second `off` gives a wrong reason.**
Place: `commands.ts`, the `off` / not held / `degraded` branch.
- Sequence: `on` from `normal` with a healthy provider, then `off`, then `off` again within 30 seconds.
- It prints "The service is degraded because a health check failed". No check failed: it is degraded because of the hold just released, and no check has run yet.
- The new test asserts only the prefix of this line, so it passes over the false clause.
- Change: print "The service is degraded and stays so until a health check succeeds (one is made every 30 seconds)".

**R3 — Low. `on` prints "nothing changed" without knowing the state.**
Place: `holdDegraded` and the `wasHeld` print branch.
- `on` when `wasHeld` always writes `state = 'degraded'` and may queue a health job, yet prints "nothing changed" without looking at `was`.
- No code path produces `normal` with the hold set, but nothing in the schema forbids it; the test's own `beforeEach` writes both columns by hand, as a person repairing by SQL might.
- Sequence: someone sets `state = 'normal'` by SQL during a hold; `on` then degrades the service and reports that nothing changed.
- Change: print "already held" only when `was === "degraded"`, or add `CHECK (NOT operator_hold OR state = 'degraded')` in a later migration.

**R4 — Low. The operator's log cannot tell a command that changed the service from one that did nothing.**
Place: `ready({ to }, ...)` and `recorded`.
- Both rows hold `{to:"on"}` and `ok`, whether `on` degraded every tenant or was a no-op.
- When the hold began and ended can be reconstructed only if every `on`/`off` is assumed effective; `since` is kept when the service was already degraded, so the row does not say either.
- Change: record what was found (`was`, `wasHeld`) in the finished row. `recorded` has no place for it today; the smallest change is a distinct outcome such as `ok-unchanged`.

**R5 — Low. Tests the mutants show are missing.**
Place: `apps/ops/src/ops.test.ts`.
- `since` is never asserted to be set when `on` comes from `normal` (M7 alive).
- The health job's `run_at` is not asserted (M8 alive: due tomorrow passes). The heartbeat does not repair that, because a queued job exists.
- The job is asserted only for `on` from `normal`, not when a failed check had already degraded the service and its job is missing or dead (M12 alive).
- Nothing drives the whole path: `on`, the worker runs the job (H6), a tenant with a marked session is told (T1), `off`, a check succeeds, `normal` and the recovery notice. The worker's test sets the hold by SQL, so the join between the two parts rests on reading.
- A failing `service degraded` (the finished row's outcome) is not tested. `recorded` is generic and tested for other commands, so this is minor.
- The row lock is untested (M9 alive); that needs two connections, so I would accept a comment rather than a test.
- Change: add `since` and `run_at <= now()` assertions to the first test, a job-count assertion to the second, and one worker test that calls `holdDegraded` instead of the SQL update.

**R6 — Note. Documents.**
- `docs/STATUS.md` cites `reviews/2026-11-29-gate4-u15c-operator-hold.md` and says "A second agent reviewed the code". The file is not in `docs/reviews/` at this commit; it must be added with the commit, or the sentence waits.
- `docs/design/notes/m3-u15b-degraded-mode.md` section 6 still says the command is not built and "nothing sets `operator_hold` but a test". It needs one line "built in the third part"; the note is the design the task points to.
- USAGE says `off` leaves the service degraded "until the next health check succeeds; one is made every 30 seconds". That holds only while a worker runs; with none, `off` leaves the service degraded indefinitely and the command cannot tell. Worth five words: "by the worker".
- `operator.ts` writes the literal `'provider-health'` instead of importing `PROVIDER_HEALTH_JOB` from `service.ts`. A rename would leave the hold queuing a job with no handler, and the test also uses the literal.

**R7 — Note. `on` can leave no health job for up to 10 seconds.**
- Sequence: a stale health job is running and has read `normal` (H7); `on` commits, its insert conflicts with the running job and does nothing; the handler ends the job.
- Held degraded mode then has no job until the next heartbeat queues one. The only effect is that T1 notices are later. No change needed.

## Mutants (`pnpm exec vitest run apps/ops`)

| # | Mutant | Result |
| --- | --- | --- |
| M1 | `on` does not set `state` | killed (2 tests) |
| M2 | `on` resets `since` always | killed |
| M3 | `on` queues no health job | killed |
| M4 | `off` also sets `state = 'normal'` | killed |
| M5 | `on` printed branches swapped (`was` test inverted) | killed (2) |
| M6 | 23505 catch dropped in `jobs retry` | killed |
| M7 | `on` never sets `since` | **alive** |
| M8 | health job queued for a day later | **alive** |
| M9 | no `FOR UPDATE` on the state row | **alive** |
| M10 | `ON CONFLICT DO NOTHING` dropped | killed |
| M11 | `off` branch test inverted (`wasHeld`) | killed |
| M12 | health job queued only when the state was `normal` | **alive** |

A first attempt at M12 was an invalid SQL edit that failed every test; it was discarded and redone as above.

## Could not fault

- **`on` against a check in flight.** `afterHealthCheck` locks the row and re-reads both `state` and `operator_hold`. A successful check that started before `on` either commits first, after which `on` degrades again with a new `since`, or commits second, finds the hold and answers `still`. A first check made for `normal` finds `degraded` and does nothing. `on` does not need the advisory lock: it never looks for marked sessions.
- **`off`.** It changes only the hold. A healthy provider gives `normal` at the next job run, with the retries and recovery notices of H5; an unhealthy one leaves it degraded. A dead or missing health job is requeued by the heartbeat, since the unique index covers only queued and running.
- **Tenants told after `on` from `normal`.** The job is queued due now, the handler makes no call when held and passes `ok: false`, and `afterHealthCheck` runs `tellDegraded` every 30 seconds, so a tenant is told once its first session is marked and is owed the recovery notice. This is by reading, not by test (R5).
- **ADR 0011's rules.** Recorded before and after through `recorded`, including on failure. Only the cross-tenant handle. The function is in the operator module, imported only by `apps/ops`. The arguments are `{to}` alone. Three usage errors are refused before any connection: a missing word, an extra word, and a word other than `on`/`off`; one is in the "nothing recorded" table.
- **`jobs retry`.** `jobs_one_provider_health` is the only unique index on `jobs`, so 23505 can mean nothing else and the message is true. The record shows `started` then `finished: already-queued`, asserted.
- **ADR 0011's amendment and the state machines' "as built" paragraph** match the code.

## Author's response

**The fixes below were checked by the author only**: no reviewer has
read them.

| Finding | Response |
| --- | --- |
| R1 | Fixed as proposed: the usage text and what `on` prints say that nobody is told of a handover before M4 and that those customers get no answer; "to a person" is gone |
| R2 | Fixed: the line gives no reason; the test asserts the whole line |
| R3 | Fixed: "already held: nothing changed" only when the service was degraded too; a test |
| R4 | Not changed (#357): the record has no place for what a command found |
| R5 | Added: when it began and that the check is due now; the job when a failed check had degraded the service. Not added, and said in STATUS: a test of the whole path through the worker (the worker's tests may not import the operator's module, by ADR 0011's rule 2); a failing command; the row lock |
| R6 | Fixed: this file is committed with the response; the second part's note; "the worker makes one"; the job's type is the constant |
| R7 | No change, as the report says |

No mutant was run again after the fixes.
