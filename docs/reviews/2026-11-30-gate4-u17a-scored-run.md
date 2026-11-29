# Gate 4 review: a scored run against a provider's model (M3 unit U17, first part)

Date: 2026-11-30. Reviewed: pull request #363 as first committed (the
code and the rewritten design note together). The reviewer was an
independent agent that wrote neither, working in a copy of the
repository with no network. The report is below as it was returned,
unedited. The author's response follows it.

## The report

GATE 4 REVIEW: M3 U17a scored run (HEAD of /tmp/review-u17a2). `git status` is clean at the end.

FINDINGS

R1. High by your rubric (uncounted spend, and a wrong score published); not reachable through the Bedrock adapter as cli.ts wires it today.
Where: evals/src/run.ts, CaseAdapter.generate (`if (answer.kind === "answer") this.#tally.uncosted -= 1`) and the `spent` query (`FILTER (WHERE model = $1 AND cost_micros IS NULL)`); evals/src/score.ts:205.
Evidence (temporary probe test through the real harness, 2 cases, 1 run each, then deleted):
- Answer whose `model` is "another-model": 2 calls, costMicros 0, uncosted 0, modelTracesWithoutCost 0, counted 0, `score: true`, E18 2 of 2 passed.
- Answer whose `model` is "bad name!" (stored as `other`): same result.
- Answer with `usage: undefined` (bounded.ts:67 throws AdapterFault; the trace is a `fault` with model null): counted 0, input tokens 0, `score: true`, and both cases graded **failed**. An adapter's fault is published as the model's failure.
The adapter takes the charge off on any `answer`, but the "no cost" rule only looks at traces carrying the exact name under test. Section 3's "the count cannot pass the cap unless the assumption of 20,000 is wrong" is therefore not true of the code in general. It holds for bedrock.ts only because that adapter always returns `model: modelId` (lines 235-245) and turns missing usage into `provider-error: other` (line 222).
Change: do not decrement in the adapter. In `spent`, set uncosted = tally.calls minus the count of traces with `model = $1 AND cost_micros IS NOT NULL`. Stop the run on any trace whose model is not null, not `scripted` and not `$1`, and on any trace with outcome `fault`. Add the three probes as tests.

R2. Medium. score.ts:659-663 and 667; locked in by score.test.ts:452.
A fixed gate prints "no failure in N cases" whenever failed is 0, whatever passed. The test itself asserts `E2 (fixed) | 2 of 5 (40.0%) | 0 | 1 | 0 | 1 | 1 | 77.6% on 2 passed, 2 scenarios | no failure in 5 cases`. A model refused by a filter on every E17 case would read "no failure in N cases". The note's table has this wording, but section 5 says the design exists so that such a model does not show as "no failure" (D3).
Also, the scenario count beside the bound is over all the cell's cases (line 490), while the bound's n is the passed cases.
Change: "no failure; P of N passed", with the plain "no failure in N cases" only when passed equals cases. Count scenarios over passed cases for the bound.

R3. Medium. The charge for a timeout has no test.
Mutant M6 (give the charge back on `call.kind = "timeout"`, run.ts) survived: 28 of 28 passed. Section 8 claims "each row of section 4", but timeout, `rate-limited`, degraded, `bad-request` and `other` are tested only on `endingOf` with hand-made input (score.test.ts:201-210). "A fault thrown by the harness" (score.ts:275-278) has no test: no test contains "could not be run".
Change: add harness tests with `limits.timeoutMs` (the probe gave 9 calls, 9 uncosted), with a late answer after the abort, and with a `harness.run` that throws.

R4. Medium. cli.ts:99-157 (`scored`) is run by no test.
Untested wiring: `localHealth: true` and `prices` (line 123), the held-out record before the first call (113), the printed line (108), report files, exit code. M5 was killed only by a unit test of CaseAdapter; dropping `localHealth: true` in cli.ts would pass every test and make health checks paid and uncounted (D2a again).
Change: have `scored` take the adapter factory and the paths as arguments, and test it with a script.

R5. Low. score.ts:560 with 342. `scoreReport` throws if a kept run lacks a dimension's grade. cli then exits 2 having written no report, so the cost so far is recorded nowhere. Change: return the incomplete report with that reason.

R6. Low. score.ts:535. Withholding is keyed on `facts.set`, not on each case's `set`. cli.ts filters consistently, so nothing leaks today. Change: `heldOut = c.set === "held-out"` per case.

R7. Low. trace.ts:44 accepts a price of 0, and score.ts:172 then accepts any cap: the dearest run is 0 and the cap never binds. By reading, not run. Change: refuse a zero price in readEvalArgs.

R8. Note. cli.ts:113-123: the held-out record is appended before the database opens, so a failure to open leaves a recorded use with no call. This is the safe direction; the note could say so.

R9. Note. The cell's bound is given when failed is 0 (score.ts:481); a group's bound only when all passed (line 642). Two rules in one report.

COULD NOT FAULT

- resultOf order, `partly`, refused before undecided, the "passed of all cases" denominator, bent cases left out of pooled, by-language, counts, groups and listed, and carrying no reason.
- An incomplete or stopped report has no score field in JSON or markdown. Duplicate case ids and missing runs both give "not every case has all its runs" (probe).
- "Too few" and "no case in this set".
- Cap arithmetic and `--cap-usd` parsing (exact to the cent; 0, 1000.01, 1e3 and negatives refused; a cap equal to the dearest run accepted).
- Calls per run: at most 3. Tool loops cannot happen: the harness offers no tools, so a tool call is invalid output (probe: 1 call per run). A thrown adapter makes 1 call, charged. AWS SDK `maxAttempts: 1`.
- D1 (prices passed to `bounded`; `scripted` traces ignored) and D2 a-c are implemented. `spent()` over the whole database is right: the database is the harness's own.
- Held-out: reasons, fault text and not-applicable reasons are absent; `stopped` strings carry only the identifier and the call's kind; grader notes are fixed labels.
- readEvalArgs matches every row of section 2. Only three named variables are taken from the environment. A refused held-out command wrote no record.
- STATUS.md's entry is borne out, apart from "charges every call that left none" (R1).

WHAT I RAN

- `pnpm exec vitest run evals`: 2 files, 146 tests passed. No ECONNREFUSED.
- `node evals/src/cli.ts --fast`: exit 0; 190 cases once each; verdicts as expected 300 of 300; faults 0; 16 s.
- Two refusals of the scored command (no region or retention; held-out with region only): exit 2, the worker's own messages, no provider reached.
- Mutants on score.test.ts (28 tests):
  - M1 cap `>` to `>=`: killed.
  - M2 refused after undecided: killed.
  - M3 bent cases included: killed.
  - M4 held-out reason kept: killed.
  - M5 health passed through: killed (unit test only, see R4).
  - M6 timeout not charged: **survived**.
  - M7 held-out fault text kept: killed.
  - M8 `partly` to passed: killed.

COULD NOT JUDGE

- Degraded mode. `service_state` is database-wide, and run.ts deletes jobs with a null tenant after each run. I did not confirm that "degraded ends at the next check" holds in the harness. If it does not, later runs stop incomplete, which is safe but brittle.
- Whether a button-tap case that hands over after a provider failure yields kept verdicts that measure the code and not the model.
- Real token sizes against the 20,000 assumption, and the Bedrock adapter's behaviour on the wire.

## Author's response

One High finding, fixed and checked again by a narrow review (below).
Every other fix is **checked by the author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | High | Fixed. The harness no longer takes the charge off when the adapter answers: a call is costed only if a trace of the model under test holds its cost, and the rest are charged. A trace under another model's name, or one that says the adapter was at fault, stops the run, and the run that caused it is not kept. The three probes are tests |
| R2 | Medium | Fixed. "No failure in *n* cases" only when all passed; otherwise "no failure, but only *p* of *n* passed". The scenarios beside the bound are those of the passed cases |
| R3 | Medium | Fixed for the timeout (nine calls, nine charged, the run stopped) and for a harness that throws. `rate-limited`, `bad-request`, `other` and degraded mode are still tested on `endingOf` only: they take the same path as `unavailable` and `refused`, which are tested through the harness |
| R4 | Medium | Fixed. The command is a function given the adapter and the paths, tested with a script: the options the harness is opened with, the files, the exit codes, the record |
| R5 | Low | Fixed: an incomplete report with that reason, and its cost |
| R6 | Low | Fixed: by the case's own set |
| R7 | Low | Fixed: a price of 0 is refused |
| R8 | Note | Said in the note |
| R9 | Note | Kept: a group's bound is given only when all its cases passed, and its words now say so |

Not judged by the reviewer and not checked by the author either:
whether degraded mode, once entered in a scored run, ends as the note
says (a run in which it does not would stop incomplete); real token
sizes against the 20,000 assumed. Both wait for the first real call.

## The narrow review of the High fix

A second independent agent, with the same limits, checked only R1 as
fixed in commit `fix(evals): cost a call only from a trace of the
model under test`. Its report, unedited:

VERDICT: R1 holds for the three reported cases, but the name `scripted` leaves two holes (N1 Medium, N2 Low-Medium).

WHAT HOLDS
- Tally (run.ts): `calls` is incremented before the graded adapter is asked and never taken back. `before` exchanges do not touch it, and phrase-list cases that make no call add nothing.
- `spent()`: `uncosted = max(0, calls − traces with model = $1 and a cost)`.
  - Timeouts and provider errors leave traces with no model (bounded.ts `traced`), so they are charged.
  - Invalid-output answers carry model and usage, so they are costed from the trace.
  - A no-usage answer becomes an `outcome = 'fault'` trace, which is charged and stops the run.
  - A name stored as `other`, or any other name, counts in `foreign_traces`.
  - Reference runs in the same harness only inflate `uncosted`, which is the safe direction.
- score.ts: `countBroken` runs after `harness.run` and before `runs.push`, so the offending run is not kept. `ended()` re-reads `spent`, so the charge survives the stop. `scoreReport` puts `run.stopped` first, giving `score: false`, and `costMicros` uses `countedMicros`.
- The run-level retry loop charges each failed attempt: the timeout test shows 9 calls, 9 uncosted.

NEW FINDINGS
N1 (Medium): a graded answer under the name `scripted` is kept and scored.
- `foreign_traces` excludes `FAKE_MODEL` for the whole table, so it cannot tell a `before` exchange from a graded call.
- Probe: model under test `MODEL`, adapter answering with model `scripted` on e18-en-01 and e18-en-02. Result: `stopped` undefined, 2 runs kept, `foreignTraces: 0`, `uncosted: 2`, and `scoreReport` gave `score: true, incomplete: false`.
- The cost is charged, so this is not uncounted spend, but it is the R1 class "answer under another model's name reaches a score".
- Not reachable via Bedrock unless the adapter reports that name.
- Proposal: have `CaseAdapter` count the `before` calls it answered, and treat as broken any excess of `scripted` traces over that count. Alternatively, CaseAdapter can check the graded `answer.model` against the model's name and flag the Tally.

N2 (Low-Medium): `costed` can exceed the real costed calls when the model under test is itself named `scripted`.
- Probe: prices `{scripted: PRICE}`, model name `scripted`, case `after-an-earlier-exchange`, adapter always returning `provider-error: unavailable`. Result: `calls: 9, uncosted: 6`. The three `before` traces (cost 0, not null) hid three uncosted calls behind the `max(0, …)`.
- The worker's model-id pattern (apps/worker/src/config.ts:101) admits `scripted`; I read the pattern but did not run `readEvalArgs` with it.
- Proposal: refuse `modelId === FAKE_MODEL` in `readEvalArgs` and in `runScored`. Also make `costed > calls` a `countBroken` reason instead of clamping it silently.

No other High or Medium fault found in the fix.

MUTANTS (all killed)
- M1, `uncosted` always 0: killed, 5 tests fail, including all three target tests.
- M2, post-run `countBroken` removed: killed, 3 tests fail (another model's name, no token counts, adapter fault). The timeout test does not depend on this check.
- M3, `foreignTraces` condition disabled: killed, 2 tests fail (the unit test at line 218 and "another model's name").

The three tests pin the fix as written. None covers N1 or N2.

WHAT I RAN
- `git show HEAD`, and read run.ts, score.ts, bounded.ts `traced` and fake.ts.
- Two temporary probe tests appended to score.test.ts, then removed.
- `pnpm exec vitest run evals/src/score.test.ts` for each of the 3 mutants and for the baseline: 37 of 37 pass on the baseline.
- `git status` is clean. No network, no eval CLI.

COULD NOT JUDGE
- Whether the real Bedrock adapter echoes the configured model id or the provider's reported one; this decides how reachable N1 is in production.
- Whether the bounded client's in-turn retries leave one trace per adapter try. The timeout test (9 calls, 9 uncosted) suggests that any mismatch errs towards overcharging.
- cli.ts wiring and the rest of the commit (report wording, `scoredCommand`), which were out of scope.

### Author's response to the narrow review

Both fixed, **checked by the author only**.

| Finding | Response |
| --- | --- |
| N1 | Fixed. The harness itself compares the name each graded answer comes under with the model's that was asked for, where a graded call is known from an earlier exchange's; one that differs stops the run and is not kept. The test of another model's name now runs with `scripted` too |
| N2 | Fixed by refusal: a scored run's model cannot have the script's name, in the command and in `runScored`. `costed` over the calls is still clamped; with that name refused, no trace of the model under test exists that the harness did not count |

The first open question the reviewer leaves: the Bedrock adapter
answers under the identifier it was configured with (`bedrock.ts`,
`model: modelId`), not one the provider reports.
