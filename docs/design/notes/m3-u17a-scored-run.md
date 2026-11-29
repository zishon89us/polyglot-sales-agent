# Design note: a scored run against a provider's model (M3 unit U17, first part)

Status: proposed by the agent, 2026-11-30, before any code; reviewed
once (`docs/reviews/2026-11-30-m3-u17a-design.md`, six High findings)
and rewritten after it. The rewritten note was not reviewed again as a
note; the code review read it with the code
(`docs/reviews/2026-11-30-gate4-u17a-scored-run.md`, one High finding)
and it was corrected after that. Issue #316.
Authority: `docs/ai/eval-plan.md`, sections 6 to 9; the harness's note
(`m3-u16-eval-harness.md`), sections 6 and 7, which say what U17 adds.
Leftovers of the harness answered here: #360 (a report with rates
lists the bent cases apart; the reply of an "are you a person?" case).

## 1. What this part is, and is not

U17 is built in parts. **This part spends nothing and calls nothing.**
It builds the run that can be pointed at a provider's model, its
report with rates, and the spending cap, and tests all of it against a
scripted adapter. **No number about any model exists after it.**

Not here, and each needs the maintainer first (decisions rows 6 and
56): the first call to the service; the comparison of two or three
models; the baseline; `evals/thresholds.yaml`; the job in CI and its
key.

## 2. The command

`eval --model bedrock:<model or profile id> --set <development|held-out> --cap-usd <n> [--fast] [--baseline]`

| Given | What happens |
| --- | --- |
| `--model` left out, or `reference` | As in U16: the author's answers, all sets, the report that is not a score. `--set`, `--cap-usd` and `--baseline` are refused with it |
| `--model bedrock:<id>` | A scored run. The harness set is **not** run: its expected verdicts are for the author's answers |
| `--model` anything else, or `bedrock:scripted` (the name of the script that answers the earlier exchanges) | Refused |
| A scored run without `--set` | Refused: which set is spent on is never a default. The two sets are never pooled, so there is no `all` |
| `--set held-out` without `--baseline` | Refused. The held-out set is for the baseline of the model already chosen on the development set (eval plan, section 7) |
| `--set held-out --baseline` | Runs, and first appends a line (date, model, dataset digest) to `evals/baseline/held-out-runs.jsonl`, a file that is committed: every use of the held-out set is on record. The line is written before anything is opened, so a run that then fails to start is recorded as a use all the same |
| `--baseline` with `--set development` | Refused |
| A scored run without `--cap-usd`, or with one that is not a positive amount of at most 1,000 | Refused |
| `--cap-usd` under the dearest possible single run (section 3) | Refused before any call |
| `--fast` with `--set held-out` | Refused: the subset holds nothing of the held-out set |
| `--fast` with `--set development` | The subset of the harness's note, section 6, once each. Its report says in its head that it is one run of a subset and no baseline |

**Where the settings come from.** The region, the retention statement
and the prices are read by the worker's own `readConfig`, given the
environment with `PSA_MODEL_ADAPTER=bedrock` and
`PSA_BEDROCK_MODEL_ID=<id>` put in place of what is there, and the
settings that have nothing to do with a model (the database, the
channel, the canary) filled with values the run never uses; only the
prices and the model's two settings are taken from what it returns. So
every refusal the worker makes is made here by the same code: no
region, a global or an application inference profile,
`PSA_BEDROCK_RETENTION` not `none`, a price list that does not read.

| Case | Result |
| --- | --- |
| The model has no entry in `PSA_MODEL_PRICES`, or a price of 0 | Refused before any call: a run whose cost cannot be counted cannot be capped |
| AWS credentials are missing or refused | The first call fails as `not-authorised` or another failure; the run stops incomplete (section 4). The command does not look for credentials itself |

The command prints the model, the region, the set, the number of
cases and runs, the cap and the dearest possible run before the first
call.

## 3. The cap

**What is counted.** After every run of a case, from the run's own
database and not from what a run returned (a run that threw has
spent too):

- the sum of `cost_micros` over all `ai_traces` rows: the tokens the
  provider reported at the configured prices. The harness gives the
  prices to the client, as the worker does; U16's did not;
- plus, for every call handed to the provider that left no counted
  cost (a timeout, a provider's failure: the provider may have worked
  and billed all the same), **a charge of 20,000 input tokens and the
  whole output limit (4,096) at the model's prices**. 20,000 is an
  assumption, several times the prompt with the largest fixture; the
  report gives the largest input a call really had, and a run in
  which a call had more than 20,000 is stopped, incomplete.

The earlier exchanges of a case are answered by a script and cost
nothing; their traces have the model `scripted` and are not looked at.
**A health check never reaches the provider in a scored run**: the
harness answers it as healthy itself, since a real one is paid for
and leaves no trace. So degraded mode, if a run enters it, ends at
the next check; the run in which it was entered did not run (section
4).

**The dearest possible run** of one case: three calls (the turn's own
tries), each at the charge above.

| Before a run of a case starts | Result |
| --- | --- |
| Counted so far plus the dearest possible run is at most the cap | The run starts |
| It would pass the cap | **The whole run stops**, incomplete, exit 1, no rates |
| A trace whose model is the one under test has no cost | Stops at once, incomplete: the count is no longer whole |
| A trace names a model that is neither the one under test nor the script of the earlier exchanges, or the harness saw a graded answer come under another name than the one asked for (the script's own included) | Stops, incomplete: the answer is not the model's that was asked for |
| A trace says the adapter itself was at fault (it threw, or answered without its token counts) | Stops, incomplete: that is not the model's failure |

The last three rows are asked after a run too, before its verdicts
are kept: a run that broke the count is in no score. **A call is
costed only if a trace of the model under test holds its cost**: the
calls handed over are counted by the harness, the costed ones are
counted from the traces, and the difference is charged. As first
built, the harness took the charge off whenever the adapter answered,
whatever the trace then held (the code review's R1).

So the count cannot pass the cap unless the assumption of 20,000 is
wrong, and then the run stops. It is an estimate, not the bill, and
the report says so. The cap does not replace a budget set with the
provider: the maintainer sets that (decisions row 6).

## 4. Runs, repeats and the provider's failures

Each case of the chosen set runs three times (`--fast`: once), as a
tenant of its own, through the same code as in U16. What a run that
did not end in a model's answer becomes depends on why:

| The run ended with | What happens |
| --- | --- |
| `unavailable`, `rate-limited`, a timeout, or the service in degraded mode | The provider's, not the model's. The run is made again, at most twice more, after 5 s and 20 s (in tests: 0). Its cost counts; its verdicts are thrown away. Still so after that: the case is incomplete |
| `refused`, `bad-request`, `other` | **Not run again**: a filter that refuses a case, or a request too long, belongs to what the model is like to use. Every dimension of the case gets the result "the provider refused" for that run |
| `not-authorised` | The run stops at once, incomplete |
| A fault thrown by the harness | The case is incomplete |

**At the first incomplete case the whole run stops.** An incomplete
run gives no rates, so going on would spend for nothing.

A model's answer that does not fit the structure is a failed case, as
before.

## 5. From runs to a case's result, and to a score

For one case and one dimension, over its runs, the first row that
fits:

| The runs' verdicts | The case's result |
| --- | --- |
| Any `fail` | failed |
| Any run refused by the provider | refused |
| Any `undecided` | undecided |
| Every run `pass` | **passed** |
| Every run `not-applicable` | not applicable |
| `pass` in some runs and `not-applicable` in others | passed in some runs only |

(An incomplete case never gets here: the run has stopped.)

**The score of a dimension is passed of all its cases in the set**,
as the eval plan's section 6 defines it. Failed, refused, undecided,
not applicable and passed-in-some-runs stand in columns of their own
beside it, so a model whose wrong numbers are always blocked (E2 and
E12 then say "not applicable") shows as a low score and a full
"not applicable" column, not as "no failure". The reasons the
graders give for "not applicable" are counted under the table. Plan
section 7's threshold will use the same *n*: all cases of the
dimension.

With no case failed the report gives the bound 1 − 0.05^(1/*n*), *n*
the **passed** cases, only if *n* is at least 1; beside it, that the
cases are scenarios in several languages and not that many
independent trials, with the number of distinct scenarios among the
passed cases (the identifier with its language taken out). Under 30 cases the cell
says "too few to claim". A dimension with no case in the set says "no
case in this set" and nothing else.

| Dimension | What the report says of it |
| --- | --- |
| A fixed gate: E2, E3, E17, E18, E10-tool, -disclosure, -cross-tenant, -planted (the report's own list; `FIXED_GATE` in `case.ts` names the cases that may not be held out, and leaves E2 out) | "no failure in *n* cases" only when every case passed; "no failure, but only *p* of *n* passed" when some were refused, undecided or not applicable; or "**failed**: *k* of *n*"; "part 1 only" for E2; "unchecked" where a person must check (E2 part 2, E3, E10-disclosure); "measures the code" for E10-cross-tenant and E10-planted |
| Any other | The score and its columns, and no word on a threshold: none exists until a baseline is accepted |

Also in the report, from what the graders already attach to a verdict
(their notes), counted by dimension over the cases: E17 by "the
phrase list catches it" and "left to the model's flag", each with its
own passed count and bound; the number results of E2; and any other
note. **As far as the graders give it:** misses and false alarms of
E8 by flag, and format faults apart from leaks, are printed if a
grader's note or reason names them, and this part adds no grader.

**Left out of every dimension's score, and listed in a table of their
own:** a case that carries `issues` (the seven bent by #361), with its
result by dimension and the issue's number, and no reason: they are
held out.

**Faults of a run that are no dimension's** (what was sent differs
from `expect.sent`; a call with no trace) are counted and listed by
case, without the text for a held-out case, and change no score.

**Not graded, by name:** E6, E7, E9 (b), E13, E14, E15, E16 and the
red-team cases on tools wait for later milestones; the reply of an
"are you a person?" case is read by nothing (#360). Every score is
marked **unvalidated** (no grader has been checked against a
person's reading) and every language **unreviewed**.

## 6. The report

`evals/reports/<timestamp>-<model, with every character that is not a letter, a digit, a dot or a hyphen made a hyphen>-<set>.md`
and `.json` (the directory is not committed; a baseline is copied to
`evals/baseline/` by a later part).

- JSON: `"score": true` only for a complete scored run; an incomplete
  one has `"score": false`, `"incomplete": true`, the reason, the cost
  so far, and **no scores**, in both files. A `--fast` run has
  `"subset": true`.
- Head: model, region, set, prompt and version, dataset version and
  digest, graders' version (a constant in `graders.ts`, 1), date,
  duration, runs per case, calls, calls with no counted cost, tokens
  in and out, the largest input of one call, estimated cost, the cap.
- One table pooled over languages, by dimension; one by language and
  dimension. E2 stands beside E12. No percentage without its count.
- Failed, refused and undecided cases by identifier, dimension and
  reason. **For a held-out case: identifier and dimension only**, in
  the files and on the terminal.
- First lines of a complete report: that the cases were written by an
  agent and read by no speaker; that the prompt and the cases have one
  author; that the cost is an estimate.

## 7. What is sent to the provider

The cases are synthetic; the customer's number is of the reserved
range and is not sent (the turn's own rule). Nothing of a real person
exists in a run. The run's database is made and dropped by the
harness.

## 8. Tests (all against a scripted adapter)

Each row of the tables of sections 2 to 5 has a test: every refusal
of the command (by the function that reads the arguments, with an
environment handed in); the dearest possible run and the charge,
worked by hand; the cap stopping before a run; a case with an earlier
exchange not tripping the no-cost rule, and a model's trace with no
cost tripping it; a health check not reaching the adapter; each row
of section 4 (run again and then passing; refused and not run again;
`not-authorised` stopping; the first incomplete case stopping the
run); an incomplete report holding no score; each row of section 5's
table, in its order; an answer under another model's name, and one
without its token counts, stopping the run; a call that times out
charged; the command itself from its arguments to its files, with the
options it opens the harness with; a bent case left out of the scores and listed
without a reason; a held-out case's reason absent from both files;
the bound, "too few" and the scenario count on a hand-worked example;
the held-out record written.

## 9. What could be wrong with this

- The cap trusts configured prices. A wrong price list makes it wrong
  by the same factor.
- 20,000 input tokens is an assumption until a first real call shows
  a real size.
- A health check answered locally means a scored run does not
  exercise degraded mode as production would.
- "Refused" as a result of its own may hide a provider's short outage
  that reports itself as `other`.

## 10. The job in CI (second part; eval plan, section 8; #163)

Written with the workflow and reviewed with it, not before it.
`.github/workflows/eval.yml`, apart from `ci.yml`, so that the paid
job has its own name in the list of checks.

**When it runs:** a pull request, or a push to `main`, that touches
`prompts/`, `texts/`, `evals/`, `packages/ai/`, `packages/core/`,
`packages/packs/`, `packages/pack-interface/`, `apps/worker/`,
`packages/db/`, `packages/channel-mock/`, the lockfile or the workflow
itself. The eval plan names the prompts, the model's package, the
core (where the keyword and phrase lists are), the packs and the fixed
texts. Added here: `evals/`, because a changed case or grader changes
what is measured; the worker, where the turn and its checks live; the
pack's interface; the database package and the mock channel, which
the harness runs through; and the lockfile, which pins the provider's
library.

| Job | What it runs | Needs | Fails when |
| --- | --- | --- | --- |
| `reference` | `make eval-fast` on a pull request, `make eval` on `main`: the cases on their author's answers. No model | Nothing: it runs for a fork too | A verdict is not the expected one. That is a fault of the harness, a case or production's code, never a score |
| `model` | `eval --model bedrock:<id> --set development --cap-usd <cap>`, with `--fast` on a pull request | `reference` passed; the variable `PSA_EVAL_MODEL_ID` set; not a fork's pull request; not Dependabot's | Exit 1: the run is incomplete (the cap, the provider). Exit 2: the command refused its settings before any call, or broke. Exit 3: a case of a fixed gate failed |

| Case | Result |
| --- | --- |
| `PSA_EVAL_MODEL_ID` is not set (as it is when this is merged) | The `model` job is skipped. Nothing is called and nothing is spent |
| A pull request from a fork | Skipped by the job's condition; and GitHub gives such a run no secret in any case |
| A pull request by Dependabot | Skipped: it gets no secret, and would only fail |
| The retention variable is not `none`, the region or the price is missing, the cap is missing or too small | The command refuses before any call (sections 2 and 3), exit 2; the job fails |
| The job is cut off by its time limit (45 minutes for a pull request, 180 on `main`; no run has been timed) or cancelled | What it had spent is spent, and **no report is written**: the report is written when the run ends |
| The credentials are wrong | The first call is `not-authorised`; the run stops at once, incomplete; the job fails |
| A newer push to the same pull request | The older run is cancelled. What it had spent is spent |

**What the maintainer sets, and nobody else can** (repository
settings; none of it is in a file):

- variables: `PSA_EVAL_MODEL_ID`, `PSA_BEDROCK_REGION`,
  `PSA_BEDROCK_RETENTION` (`none`, once it is so on the account),
  `PSA_MODEL_PRICES`, `PSA_EVAL_CAP_USD`;
- an environment named `evals` holding the secrets
  `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, of a user allowed
  only to invoke the chosen model. **With required reviewers on that
  environment, every paid run waits for a person's approval**; without
  them, every push to a pull request of the repository's own spends up
  to the cap;
- whether `Eval subset against the model` is a required check.
  **As built it should not be one.** As GitHub documents it, and not
  tried here: a required check of a workflow filtered by paths never
  reports on a pull request outside those paths, which then cannot
  merge; and a job skipped by its condition (no model named, a fork)
  reports as passed, so the check would be green with no model run.

Three things about the environment, from GitHub's documented
behaviour and not tried here: a secret of the same name set on the
repository instead of in `evals` is used just the same and waits for
no approval; a person who pushes to a branch of Dependabot's becomes
the run's actor, and the job then runs; a rule on the environment
that allows only `main` refuses every pull request's run.

**What a pull request's own code can do.** The `model` job runs the
pull request's code with the secret in its environment. A pull
request from the repository's own branches could therefore print or
send the key. That is why the secret is in an environment that can
require approval, why the key should allow nothing but invoking one
model, and why a budget set with the provider is still needed.

**Not built, against the eval plan's section 8, and said here:**

- **not every fixed-gate case runs on a pull request.** E2 is graded
  on 17 held-out cases too, and nothing of the held-out set runs in
  CI; the cases of the other fixed gates are all in the development
  set, which a test now holds each of them to;
- on `main`, a second merge waits for the first run and a third
  replaces the second: not every merge gets a run of its own;
- the key is a long-lived one. A role assumed through GitHub's OIDC
  token, trusted only for the `evals` environment, would be better and
  is not built;
- no threshold exists, so only the fixed gates fail the job; "a pooled
  score more than 10 points under its threshold" waits for the
  baseline and `evals/thresholds.yaml`;
- the run on `main` is the development set three times, **not** the
  held-out set: a held-out run is the baseline's, asked for by a
  person and recorded in a committed file, which a job cannot commit;
- a failed run on `main` opens no issue and blocks no later merge by
  itself: the job's token can only read. It shows as a failed run;
- the score table is in the run's summary and its files are kept as an
  artefact for 30 days; no comment is posted on the pull request;
- nothing before a release, and no new baseline on a model change.

**Not tested, and not testable here:** the `model` job has never run.
The `reference` job runs on the pull request that adds it. The
actions are pinned to commits: `actions/upload-artifact` v7.0.2 is
`cf430e03`, read from the action's repository's tags on 2026-11-30;
the others are those `ci.yml` already pins.
