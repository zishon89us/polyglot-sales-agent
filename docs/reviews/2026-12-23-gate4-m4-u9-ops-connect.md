# Gate 4 review: M4 U9, the operator's command

Reviewed in `/tmp/review-t` (commit `7c0419f`). `git status --short` is empty at the end; every mutant was restored.

One Medium finding should be fixed before merge: in production, `ops channel connect` does not hold the channel's address to the rule the API and the worker hold it to (G1). No path was found that puts the token in the operator's record, the output, an error, the audit row or argv.

## What I ran

| What | Result |
| --- | --- |
| `timeout 110 pnpm exec vitest run apps/ops/src/ops.test.ts`, unchanged | 1 file, 104 passed, 0 failed |
| The same file once per mutant, one at a time: 24 mutants of `apps/ops/src/commands.ts`, 1 of `apps/ops/src/main.ts` | 23 killed, 2 survived (M15, M25) |
| `node /tmp/g4/probe.mjs` (a scratch script outside the repository that calls `connectingFrom` and `prepare` with chosen settings; no database, no network) | 12 probes; results are quoted in the findings |
| `sh -n` and `dash -n` on `tools/dev-setup.sh` | both pass |
| Lines 62 to 82 of `tools/dev-setup.sh` run against a stub `ops` function with `sleep` made a no-op | never answers: 60 calls, exit 1, 3 lines on stderr; answers on the third call: exit 0; number held: 1 call, exit 1 |

Not run: `tools/e2e.test.ts`, `tools/dev-setup.sh` itself, Compose, the type check, any other test file.

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | Medium | `apps/ops/src/commands.ts:315-327` | The production refusal is given only the key list. The channel's address is not given to `productionProblems`, so in production `ops` sends a tenant's token to whatever `PSA_WHATSAPP_BASE_URL` holds, including plain http. The API passes `whatsappBaseUrl` to the same function (`apps/api/src/config.ts:115`), as does the worker (`apps/worker/src/config.ts:169`). The comment at line 314 says "As the API and the worker". It needs a wrong setting of the deployment's own, not an attacker; I rate it Medium for that reason, but it is the one place a real token can leave in clear. | Probe with `PSA_ENV=production`: base URL `http://mock:4010` accepted; `http://user:pw@evil.example/x/` accepted. No test covers it. | Pass `whatsappBaseUrl: baseUrl` in the facts at line 315, and add both probes as rows of the K3 test. |
| G2 | Medium | `apps/ops/src/commands.ts:592`, `164-165` | Run for a tenant that already has a number, the command repoints it with no warning and prints the same line as a first connect. `storeCredentials` returns `numberChanged`; the command discards it. A mistyped tenant id therefore moves a live tenant: messages to its old number become unroutable. USAGE does say "it replaces the number and the credentials", and D3 allows the change; what is missing is that the operator sees it happened. The operator's record does not show the old number either. | Read from the code; the test at `ops.test.ts:364-369` shows the silent replacement and asserts only the new number. | Print "the tenant's number was changed" when `numberChanged` is true. Consider refusing a change of number without an explicit `--replace-number`. |
| G3 | Low | `apps/ops/src/commands.ts:328-333`, `558` | `--token-env` may name any variable. One that holds another secret of 20 or more printable characters is handed to the check and sent as a bearer token to the channel's address. Needs an operator's slip; with the real channel the secret goes to Meta over TLS and is rejected, so nothing is stored. With G1 open it can go anywhere. | Probe: `--token-env PSA_CREDENTIAL_KEYS` and `--token-env PSA_DB_APP_URL` (with its password) each reached the check as `accessToken`. | Refuse the names of the product's own secret settings in the name rule: `PSA_CREDENTIAL_KEYS`, `PSA_DB_*`, `PSA_WHATSAPP_APP_SECRET`, `PSA_WHATSAPP_VERIFY_TOKEN`, `PSA_SMTP_PASSWORD`, `PSA_PROMPT_CANARY`. |
| G4 | Low | `apps/ops/src/commands.ts:557-562`, `330-332` | The name rule does not do what its comment says ("a token written here by mistake is refused and never recorded") for a token of capitals, digits and underscores up to 64 characters. It passes as a name, and the settings' refusal then prints it to stderr. It is not recorded, since no such variable exists. Real tokens are mixed case, so this is unlikely. | Probe: `EAAG0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ` accepted by `prepare`; `connectingFrom` threw "ops: the variable EAAG0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ is not set, or …". | Do not repeat the name in that sentence ("the variable named by --token-env is not set …"), or shorten the rule to 40 characters. |
| G5 | Low | `apps/ops/src/commands.ts:593`; `ops.test.ts` | Nothing tests that `channel connect` asks for the application role before the record's first row. Without that, a missing `PSA_DB_APP_URL` would be found only after the token had been sent to the channel and a started row written. | Mutant M15 (`true` to `false`) survived: 104 passed. | A case like `ops.test.ts:1810-1826`, for `channel connect`, asserting no row and no check. |
| G6 | Low | `apps/ops/src/main.ts:108-112`, `118`; `ops.test.ts` | No test in `ops.test.ts` runs the real program for `channel connect`. How `connecting` is built from `process.env`, the real `checkCredentials`, and what reaches stdout and stderr are covered only by `tools/e2e.test.ts`, which I did not run. | Mutant M25 (do not pass `connecting`) survived: 104 passed. | One `program([...])` case against a local server of the test's own, asserting stdout, stderr and the record hold no token. |
| G7 | Low | `tools/dev-setup.sh:4-5`, `60-61`, `65-82`; note section 6 | Section 6 says the script "treats 'this tenant already has this number, verified' as done". It does not: every run checks and stores again (a new `credentials_id`, one audit row, two rows of the record). A second run with the stand-in down therefore fails after 60 tries, though the tenant is connected. The header at lines 4-5 still says it "connects the number only if it is not connected". If the first tenant has another number it is silently repointed. If another tenant holds the demo number the script exits 1, and each such run queues an operator's notice. | Read from the script and `storeCredentials`; exit codes and the count of 60 from the stub run. Not verified against a database. | Either amend section 6 and the header to say "stores again", or ask `profile show` first and skip when connected. |
| G8 | Low | `tools/dev-setup.sh:61`, `72-76`; `docs/STATUS.md` (last entry) | "Up to a minute" is not a bound. There are 60 attempts and 59 sleeps of one second, plus for each attempt a Node start, a database connection and a check that may wait 5 seconds. Each failed attempt also writes two rows to the insert-only record, up to 120 on a failed start. | Stub run: 60 calls. The per-attempt time is reasoned, not measured. | Say "60 tries" in both places. Better: poll the stand-in's address before the first `ops` call, so one command is recorded. |
| G9 | Low | `.env.example:10-11` | "The operator's commands and the database tool do not read this setting" (`PSA_ENV`) is now false: `channel connect` refuses without it. | Probe: `PSA_ENV` unset, `prod` or ` production` each gives "ops: PSA_ENV must be set to development or production". | Reword: `channel connect` reads it. |
| G10 | Low | `docs/adr/0011-operator-access.md`; `apps/ops/src/main.ts:4-6` | Section 13 of the note owes ADR 0011 an amendment ("`channel connect` uses the tenant's role"). The ADR does not mention `channel connect` in its amendments at all. The header of `main.ts` still names only the two `profile` commands as using the application role. | `grep "channel connect" docs/adr/0011-operator-access.md` finds nothing. | Add the amendment; fix the header. |
| G11 | Low | `apps/ops/src/commands.ts:334` | The key ids are printed raw. The API logs them through the log's rule, where an id of seven or more digits is written `invalid` and at most twenty are named (`.env.example:47-49`). | Probe: key id `1234567` printed as "ops: credential keys held: 1234567". | Use the same rule, or say in `.env.example` that `ops` prints them as written. |
| G12 | Low | `apps/ops/src/ops.test.ts:500-507` | The "no value is shown" check searches for four fixed strings, and `"local-only-too"` matches none of the values used. The row whose token is `local-only-short` would not catch a message that echoed it. The mutant that echoes the value is still killed, by the `${CONNECT_TOKEN} x` row. | Read from the test; M16 killed. | Search for each row's own changed value. |
| G13 | Low | `apps/ops/src/main.ts:123-126` | For an error that is not the program's own, `main.ts` prints its `code` unfiltered, where the record keeps `errorCode(error)` (a fixed shape). No path was found that puts a token in a `code`: the check never throws, and database codes are SQLSTATEs. Possibly older than this change. | Read from the code; not verified by running. | Print `errorCode(error)`. |

Checked and not found wrong:

- **Token in the record or output.** The token is never in argv, the record's arguments, outcome or subject, the output line, or the audit row (M3, M18, M22 killed). `recorded` stores `errorCode(error)`, a fixed shape or the constructor's name.
- **Order.** Syntax is refused in `prepare`, and settings in `before`, ahead of the first row (M6 killed). The settings are read after the cross-tenant connection is opened, as `app()` already is.
- **Rejected, unavailable, held, no tenant.** Each writes a started and a finished row with its code, tested at `ops.test.ts:398-407`. A started row without a finished one is possible only if the process dies or the second insert fails, as ADR 0011 already says.
- **Key-id line.** It is written only when every setting is good (M14 killed).
- **Compose.** No cycle: `mock` has no `depends_on`, and its webhook address is only used when it sends. `service_started` with the retry loop is enough. Reasoned; Compose was not run.
- **`connectChannel`.** No reference remains in any `.ts`, `.md` or `.sql` file outside `docs/reviews`.

## Mutants

All in `apps/ops/src/commands.ts` unless said. "Killed" means at least one test of `apps/ops/src/ops.test.ts` failed.

| # | Mutant | Result | Failing test |
| --- | --- | --- | --- |
| M1 | Store before the check | Killed | E21: rejected, unavailable, held… |
| M2 | Indeterminate treated as ok | Killed | E21: rejected, unavailable, held… |
| M3 | The token recorded in place of the variable's name | Killed | E21: channel connect checks… |
| M4 | Name rule for `--token-env` skipped | Killed | usage row: a token where the name belongs |
| M5 | Production refusal skipped | Killed | E21, K3 |
| M6 | `before` run inside the record, not before it | Killed | E21: a variable that holds no token… |
| M7 | An actor passed in place of none | Killed (2 tests) | both E21 database cases; may be the foreign key rather than the `by: "ops"` assertion |
| M8 | Channel fixed to `mock` at the store | Killed | E21: channel connect checks… |
| M9 | Number-held reported as rejected | Killed | E21: rejected, unavailable, held… |
| M10 | No-tenant swallowed | Killed | E21: rejected, unavailable, held… |
| M11 | Business account id stored as the number's id | Killed | E21: channel connect checks… |
| M12 | Check asked about another number | Killed | E21: channel connect checks… |
| M13 | `connectingFrom`: token's form not checked | Killed | E21, K3 |
| M14 | `connectingFrom`: key ids said before anything is checked | Killed | E21, K3 |
| M15 | `channel connect` does not ask for the app role before the record | **Survived** | none (G5) |
| M16 | `connectingFrom`: the error shows the variable's value | Killed | E21, K3 |
| M17 | `connectingFrom`: `PSA_ENV` unset read as development | Killed | E21, K3 |
| M18 | Part of the token printed on success | Killed | E21: channel connect checks… |
| M19 | Business account id rule skipped | Killed | usage row `12ab5` |
| M20 | `connectingFrom`: base URL and version not required | Killed | E21, K3 |
| M21 | `connectingFrom`: a fixed version given to the check | Killed | E21, K3 |
| M22 | Rejected error's message carries part of the token | Killed | E21: rejected, unavailable, held… |
| M23 | Subject of the finished row omitted | Killed | E21: channel connect checks… |
| M24 | Only the first key id said | Killed | E21, K3 |
| M25 | `main.ts`: `connecting` not passed to the command | **Survived** | none (G6) |

## Parts of E21 and section 6 with no test

- The real program for `channel connect`: settings read from the environment, the real check, stdout and stderr (G6). Only the end-to-end run covers it.
- A production refusal for the channel's address (G1): nothing to test yet.
- Run again for the same tenant: only the new number is asserted. Not asserted: the token and `credentials_id` are replaced, the audit row says `numberChanged: true`, the old route is gone.
- The message for `no-tenant`: only its code is asserted.
- The arguments of the failed commands' rows: only outcomes are read at `ops.test.ts:398`.
- `tools/dev-setup.sh`'s last block: the loop, the 60 tries, the grep on the message, "already connected" (G7). No test but the end-to-end run's production refusal of the script.
- Section 6, "the record holds … never the variable's value": shown only with the test's stand-in for `connecting`, where the token does not come from the environment.

## What I did not check

- `tools/e2e.test.ts`, `tools/dev-setup.sh` against a database, and Compose were not run. Everything said about them is from reading, plus the stub run of the loop.
- The type check does not work in this copy. The mutants and the probe ran under Node 22.23.5's type stripping only.
- `pnpm-lock.yaml`: I read the two workspace links for `apps/ops` and did not verify the lockfile against an install.
- `packages/channel/src/boundary.test.ts` was read, not run.
- The Docker image: that `apps/ops` resolves `channel-whatsapp` inside it was read from the Dockerfile, not built.
- The real channel: nothing was called.
- Whether G13 predates this change: the repository has one commit, so there is no diff to read.
- E22, the scan across all output, is another case and was not looked at.
- Out of scope as instructed: the worker's shared token, an unverified tenant still answering, the cross-tenant role's INSERT right.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: `ops.test.ts` has 110 tests (104 before);
`tools/e2e.test.ts`, which the reviewer did not run, passes here (17
tests) and in CI, where Compose also ran the set-up script against the
stand-in.

| # | Answer |
| --- | --- |
| G1 | Fixed: the channel's address is given to the same production rule as in the API and the worker, after it is known to be set. Two rows of the K3 test: a stand-in's address and a look-alike of the real one are refused in production. |
| G2 | Fixed in part: the command says "the tenant had another number: it was replaced by this one" when it was, and nothing more when it was not; USAGE says what that means. **Not added:** a refusal without an explicit `--replace-number`. Left for the maintainer: it changes how the demo's set-up and a real change of number are run. |
| G3 | Fixed: the names of this product's own secret settings are refused as the token's variable, as a usage error, before anything. Four rows. |
| G4 | Fixed: the sentence no longer repeats the name ("the variable named by --token-env …"); the test holds that the name is not in it. |
| G5 | Fixed: with no application role's address the command throws before any row, any check, or any reading of the token's variable. |
| G6 | Fixed: the real program runs `channel connect` against a server of the test's own: a wrong token is rejected and recorded by its code, the right one is stored and verified, a variable that is not set leaves no row; neither stream nor the record holds a token. |
| G7 | Said: the script's header and the note's "As built" paragraph say it checks and stores again at every run, and moves a first tenant that had another number. It does not ask first whether the tenant is connected. |
| G8 | Said as "60 tries, a second apart", with the rows each failed try leaves. The stand-in is not polled first. |
| G9 | Fixed in `.env.example`. |
| G10 | Fixed: ADR 0011 has its amendment; the header of `main.ts` names the commands that use the application role. |
| G11 | Said in a comment and in `.env.example`: the command prints the ids as written, to the operator's terminal. |
| G12 | Fixed: each row's own changed secret is searched for. |
| G13 | Fixed: the program prints `errorCode(error)`, the shape the record keeps. |
