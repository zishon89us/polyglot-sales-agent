# Gate 4 review: the worker sends email (M4 unit U3, second part)

Date: 2026-12-10. Reviewed: the part's first commit (`e868c03`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database. The report is
below as it was returned, unedited. The author's response follows it.

## The report

Gate 4 review of e868c03 (copy at /tmp/review-u3c; PostgreSQL was up; tree clean at the end).

## Findings

**R1. Medium. `packages/db/test/jobs.test.ts:301-327`. The new `final` test is flaky.**
It failed in the requested run and in 3 of 8 repeats alone. Three jobs are due at T0 and the claim orders by `run_at, id` with random ids. When `cannot-help` dies first, its alert ties with `may-help`, and the second run may take the alert (`no-handler`, attempts 1).
Change: queue `may-help` with an earlier `runAt`, or run until nothing is due and assert per type.

**R2. Medium. `apps/worker/src/main.ts:192`. An email job's log line does not name it.**
`jobName(handlers, job.type)` is given the handlers without `emails`, so every `operator-alert` run is logged under the unknown-job word. ADR 0015 says the failure after the third attempt is logged; that line carries neither the type nor the email's code. No test covers it.
Change: build the merged record once and pass it to both `runWorker` and `jobName`.

**R3. Medium. `apps/worker/src/email.ts:187-195`. Alert emails have no limit, and nothing says so.**
One email per dead job and per new `unparsed_events` row (deduplicated by body hash only). Fifty jobs dying in one fault means fifty emails. Before this commit they were rows. Neither the ADR, the plan, `.env.example` nor STATUS mentions it; U15 limits staff email, nothing limits the operator's.
Change: a cap or digest, or state it and open a finding.

**R4. Medium. `apps/worker/src/email.ts:118-136`. "At most three sends" and "once" do not hold on every path, unsaid.**
Only a `failed` result counts against `EMAIL_ATTEMPTS`. If the server accepts and the worker dies, or `completeJob` returns not-held, the alert is sent again. A database error in `alertSubject` on run 3 lets sends continue up to run 6. Tolerable for an alert, but the docs say "tried three times".
Change: say at-least-once in the ADR or architecture; decide before the invitation reuses `sendOnce`.

**R5. Medium. `apps/worker/src/config.ts`. Production starts with `PSA_OPERATOR_EMAIL` unset.**
NFR-R5 asks that dead jobs "raise an alert to the operator's configured alert address". With `smtp` set and no address, alerts silently stay rows, and there is no production reason or warning.
Change: a production refusal or a start-up warning, or record the gap.

**R6. Low. `packages/db/src/jobs.ts:219`. `final` is read outside any guard.**
`errorCode` survives a throwing getter or Proxy (earlier Gate 4, J6/J7). This read does not, so `failJob` would throw and the job would wait for its claim to lapse. `final` is also a duck-typed public property, inherited ones included. I found no error from outside that carries it (see "Could not fault").
Change: wrap in try, and prefer an exported symbol or class.

**R7. Low. `apps/worker/src/email.ts:191`. "With no address set, nothing changes" is not exact.**
Attempts (6), final state and `deadJobs` count are the same; `last_error` is now `no-operator-address`, not `no-handler`.

**R8. Low. `apps/worker/src/config.ts:176`. The comment says the example file's placeholder is refused.**
`.env.example` has an empty, commented `PSA_SMTP_PASSWORD` with no `local-only` mark. The check itself works (M14 killed).

**R9. Low. Docs.**
- ADR 0015 says "three attempts, the same for every kind"; a refused email dies at run 1, and only the code says so.
- `docs/plans/m4-u0-findings.md:67` still gives #95's alert address to U9, while the plan says U3 settled it.
- ADR Confirmation wants a log scan "when the in-memory sender is set"; `PSA_EMAIL_ADAPTER` cannot select it.

**R10. Low. `apps/worker/src/email.ts:65`. The host check passes `host:25`, `-x` and `..`.**
Such a host fails at every send, not at start.

## Mutants
17 of 21 killed, counting only real kills (R1's flake also fails at random). The kills include every mutant you named.

Survivors:
- `shown()` without the `NAME` filter.
- `alertSubject` returning another `unparsed_events` row (the jobs variant is killed).
- `.slice(0, 40)` dropped.
- Either reason filter alone. The digit strip is redundant: the letters filter removes digits anyway.

## Could not fault
- **`final` from outside:** every non-test `Object.assign(new Error…)` uses literal properties; Bedrock errors become codes via `converseFailure`; pg errors carry no such field.
- **`failJob` SQL:** still guarded by `state = 'running' AND attempts = $2`; no alert of an alert (`type <> $7`).
- **`last_error`:** always matches both `errorCode`'s pattern and the table check.
- **Alert content:** type, last_error, channel and error_code are each constrained by table checks narrower than `NAME`; no tenant or customer text reaches the email, and none can fail `emailProblem`.
- **Settings:** no TLS-weakening setting; problem messages are fixed text; the password is neither trimmed nor logged; `LOG` is refused and ` smtp ` is trimmed; production refuses the log writer for every spelling.
- **log-shape allowance:** exact text and exact count.

## Not checked
- That the API verifies the signature before `recordUnparsed`.
- nodemailer's behaviour on port 25 without auth (allowed by the settings; TLS still required).
- The full suite, lint and typecheck.
- `apps/ops`.

## Author's response

No High finding, so no second review. **Every fix below was checked by
the author only,** by tests.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed: the test queues one job at a time, so nothing ties |
| R2 | Medium | Fixed: one record of every handler, given to the queue and to the log's names. **No test covers the line itself** |
| R3 | Medium | Stated, not built: ADR 0015's amendment, `.env.example` and STATUS say that an operator's alerts are not limited. An open point of #390 |
| R4 | Medium | Stated: at least once, in the code and in ADR 0015's amendment, with what the invitation relies on |
| R5 | Medium | Fixed: production refuses to start without `PSA_OPERATOR_EMAIL` (`no-operator-address`), with a test |
| R6 | Low | Fixed: the read is guarded, with a test of an error that throws when read. It stays a property an error carries: nothing from outside sets it, as the review found |
| R7 | Low | Said in STATUS and the pull request: the recorded error differs |
| R8 | Low | Fixed: the comment says what the check does |
| R9 | Low | Fixed: ADR 0015's amendment (a refusal for good; the in-memory sender), and the findings page for #95 |
| R10 | Low | Fixed: a host is a name or an address of either kind; three tests |
| Survivors | — | A test for a second event's own row and for the forty letters; the redundant strip of digits is removed. `shown()`'s filter stays unreached: the tables' own checks are narrower |
