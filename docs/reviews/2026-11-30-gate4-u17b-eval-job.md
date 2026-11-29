# Gate 4 review: the eval job in CI (M3 unit U17, second part)

Date: 2026-11-30. Reviewed: pull request #364 as first committed (the
workflow, the note's section 10 and the exit code together; the
section was not reviewed before the workflow was written). The
reviewer was an independent agent that wrote none of it, reading a
copy of the repository with no network: **it could not run a
workflow, and says which of its statements rest on its memory of
GitHub's documented behaviour.** The report is below as it was
returned, unedited. The author's response follows it.

## The report

GATE 4 REVIEW: eval.yml, note section 10, exit codes (commit 5e5540a, /tmp/review-u17b)

No High finding. I found no path by which a fork's or Dependabot's pull request runs the `model` job or sees its secrets, and no way money is spent before the maintainer sets `PSA_EVAL_MODEL_ID` and puts the secrets in place.

FINDINGS

R1 (Medium): the 45-minute timeout is probably too short for the run on `main`, and a killed run leaves no report. `.github/workflows/eval.yml:102`; `evals/src/score.ts:300` and `:991-994`.
- Evidence: `main` runs 213 development cases x 3 = 639 case runs, in a sequential `for` loop. At about 4.2 s per run the job passes 45 minutes, before counting the 5 s and 20 s run retries (`score.ts:44`).
- Evidence: the report files are written only after the loop, so a timeout or cancellation spends the money and leaves the summary and artifact steps nothing to publish.
- I could not measure a real run; the per-run time is my estimate.
- Change: raise the timeout for `push` (for example 120), or have the command stop itself as incomplete on a time budget and write its report. Say in the note that a cancelled run leaves no report.

R2 (Medium): the note leaves "required check" to the maintainer without saying what it does here. Note section 10, line 40.
- A check from a workflow filtered by `paths` never reports on a pull request outside those paths, so it stays pending and blocks the merge.
- A job skipped by its `if` (variable unset, or a fork) reports as passed, so a required `model` check is green for every fork pull request without any model run.
- Both rest on my memory of GitHub's behaviour.
- Change: state both in the note. Do not present the check as "blocks the merge" until a job that always reports exists.

R3 (Medium): the pull-request subset is not "every fixed-gate case", and "Not built" does not say so. `score.ts:413` and `:938`; `evals/src/case.ts:648`; `evals/datasets/v1/version.json`.
- E2 is a fixed gate and has 17 held-out cases (3+2+3+4+2+3). `--set development --fast` never runs them.
- The note's "Not built" mentions held-out only for `main`.
- Change: add a line under "Not built" naming the 17 E2 cases.

R4 (Low): the note's exit-code row is wrong for settings. Note line 17 and line 24; `evals/src/cli.ts:100`; `score.ts:80`.
- The note says exit 1 covers "the cap, the provider, the settings". Every refusal in `readEvalArgs` (retention, region, price, missing or small cap) throws, and so does "there is no case to run"; the CLI exits 2 for a thrown error.
- The job fails either way, so only the text is wrong, in the note and in the comment at `eval.yml:139`.
- Exit 1 is also what Node gives for a failure at module load, so 1 is not distinguishable from a crash. Exit 3 is distinguishable from the CLI's 2.
- Change: correct the table to "Exit 2: refused or crashed".

R5 (Low): the paths miss inputs that change what the model run measures. `eval.yml:23-44`.
- Missing: `packages/db/**` (the harness imports `db/testing`; consent by keyword is applied in `packages/db/src/consent.ts` and `outbound.ts`), `packages/channel-mock/**` (imported by `evals/src/run.ts`), and `pnpm-lock.yaml` / `package.json` (the pinned `@aws-sdk/client-bedrock-runtime`).
- Covered: the phrase lists I found are in `packages/core/src/consent.ts` and `emergency.ts`; the fixed texts are in `texts/`; `packages/packs/booking/...` triggers the workflow.
- The two path lists are identical.
- The note's "the eval plan names the first six" is inexact: `evals/` is among the six and is then listed as added, and `packages/pack-interface/` is added without mention.
- Change: add the paths or list them as left out; fix the sentence.

R6 (Low): runs on `main` can be dropped. `eval.yml:49-52`.
- With `cancel-in-progress` false, a concurrency group keeps one pending run; a third merge replaces the second while the first runs or waits for approval. This is from memory, and `ci.yml` has the same property.
- Change: say so in the note, or use `evals-${{ github.sha }}` for pushes.

R7 (Low): long-lived AWS keys. `eval.yml:142-143`. Change: record as a follow-up a role assumed through OIDC, with trust bound to `environment:evals`; the job would then need `id-token: write`.

R8 (Note): the note should tell the maintainer three things.
- Secrets placed at repository level instead of in the `evals` environment resolve just the same and bypass approval.
- A person who pushes to a Dependabot branch becomes the actor, and the job then runs.
- A branch policy of "main only" on the environment would refuse every pull-request run, because the ref is `refs/pull/N/merge`.

R9 (Note): `exitCodeOf` returns 0 when a fixed gate has no case in the report (`score.ts:899`), so removing a gate's cases passes the job. A test asserting that every fixed gate has at least one development case would close it.

COULD NOT FAULT

- The `if`: precedence is right; an unset variable gives '' and the job is skipped; a deleted fork gives a null head repo and the job is skipped.
- `needs: reference` without `always()`: `model` is skipped whenever `reference` fails.
- Secrets are at step level, on one step only; job-level `env` holds only variables.
- No `${{ }}` of anything attacker-controlled is inside a `run:`. `FAST` is one of two constants and `$EVAL_MODEL_ID` is quoted.
- An empty cap is refused by the regex in `readEvalArgs` before any call.
- `permissions: contents: read`, `persist-credentials: false` on both checkouts, and all four actions pinned to 40-character SHAs.
- No `.env` is needed in CI: the database harness falls back to the `.env.example` defaults (`packages/db/test/harness.ts:33`), as in `ci.yml`, and the scored settings come from job `env`.
- The summary loop is safe with no report; `evals/.gitignore` (`reports/`) does not affect upload-artifact.
- The note is honest that same-repo pull-request code runs with the key, that the environment protects only if reviewers are set, and that the `model` job has never run. The STATUS entry matches the files.
- `exitCodeOf` matches the note's 0/1/3 for completed and incomplete runs, and the tests cover each branch.

RAN

`git show` and file reads, plus `pnpm exec vitest run evals/src/score.test.ts` once: 40 tests passed.

COULD NOT JUDGE (from memory of GitHub's documented behaviour, not read here)

- A re-run keeps `github.actor`, and Dependabot's restrictions survive a re-run.
- `vars` is allowed in a job-level `if`.
- A missing environment is auto-created unprotected.
- Fork runs under `pull_request` get no secrets.
- `always()` steps run after cancellation.
- That the pinned SHAs are the stated tags (no network).
- Real model latency for R1.
- Whether the AWS SDK's default credential chain picks up the step's variables: the comment at `packages/ai/src/adapters/bedrock.ts:330` says credentials are the library's own; I did not trace it.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**, and nothing about the workflow's paid job has been run
by anyone.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Partly. The limit on `main` is 180 minutes; the note says a run cut off or cancelled leaves no report. **Not done:** a report written as the run goes, or a time budget of the command's own |
| R2 | Medium | Said in the note: as built the check should not be required, and why |
| R3 | Medium | Said under "Not built" |
| R4 | Low | Fixed in the note and in the workflow's comment |
| R5 | Low | Fixed: `packages/db/`, `packages/channel-mock/` and the lockfile are added, and the sentence is corrected |
| R6 | Low | Said under "Not built" |
| R7 | Low | Said under "Not built"; for the maintainer to choose when the key is made |
| R8 | Note | Said in the note, as documented behaviour not tried here |
| R9 | Note | Fixed: a test holds every fixed gate to a case in the subset a pull request runs |
