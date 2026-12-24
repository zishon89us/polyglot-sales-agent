# Gate 4 review: M4 U9, a refused token unverifies

Verdict: no High finding. K18 and D10 are implemented as the note says on the paths I read and ran. Two mutants survive (G1, G2), and the five-sends race is not tested through `recordSend` (G3).

## What I ran

All in `/tmp/review-t`, one vitest at a time; `git status --short` was empty at the end.

| Run | Printed counts |
|---|---|
| `vitest run apps/worker/src/worker.test.ts -t "unverifies the credentials"` (baseline) | Tests 5 passed, 70 skipped (75); 1 file passed |
| Same command, once per mutant (8 runs) | see the mutants table |
| `vitest run packages/db/test/channel.test.ts -t "E1[38]"` | Tests 2 passed, 33 skipped (35); 1 file passed |

Everything else below is from reading the code and is marked "not verified" where I reasoned without running.

## Answers to the six checks

1. **K18 exactly.** Holds.
   - The classification is in `packages/channel-whatsapp/src/send.ts:191-203`: 429 becomes `rate-limited`, 5xx and 408 become `server-error`, and only after those does 401 or code 190 become `failure(TOKEN_REJECTED, false)`.
   - `token-rejected` is never retryable there, and it is not in `MAY_HAVE_ARRIVED` (send.ts:50-55), so the worker always sees it as `refused`, never `unknown`.
   - The contract test (`packages/channel/src/contract.ts:332-337`) pins `retryable: false, mayHaveArrived: false` for both adapters. I read it; I did not run it.
   - `handlers.ts:431-438` passes the credentials only for `refused` with `TOKEN_REJECTED` and a non-null `sender.credentialsId`.
   - `outbound.ts:1919` checks `result.kind === "refused"` again, so an accepted or unknown result writes nothing.
2. **"superseded".** All three early returns (outbound.ts:1886, 1892, 1906) come before `apply` and before `writeCheckResultIn`, so nothing is unverified. That matches K18's wording: no record of the failed send, no unverifying. The cost is that a definite 401 arriving more than 2 minutes late (`SENDING_STALE_MS`) is dropped and the credentials stay verified until the next send is refused. No test covers this (G1).
3. **Locks.** No cycle found (not verified by running).
   - `recordSend` takes contact, conversation, (advisory receipt lock only if accepted), message, then the account row. The refused path takes nothing after that; the session updates are under `decision.next === "sent"`.
   - Other transactions that lock a `channel_accounts` row, all in `packages/db/src/channel.ts`:
     - `storeCredentials` (lines 81-122): tenant row, then the account, then an UPDATE.
     - `writeCheckResult` (line 348): the account only.
   - `countCheck` (line 404) locks the tenant row only. No other file in `packages/db/src` locks or updates `channel_accounts`.
   - `channel.ts` touches no conversation, contact, message or session, so none of these takes those locks in the other order.
   - `recordSend` never takes the tenant row's `FOR NO KEY UPDATE` lock. The audit and job inserts take only a key-share lock on it through the foreign key, which does not conflict.
   - Inserting a conversation takes `FOR KEY SHARE` on the account row. That does not conflict with `FOR NO KEY UPDATE`, and the new UPDATE changes no key column (`last_check_at`, `last_check_result`, `indeterminate_run`, `verified_at`; the unique constraints I found are on `tenant_id` and the receiving number). So it does not wait behind the new lock.
   - The comment at outbound.ts:1920 ("the account's row is the last taken") is true for the refused path.
4. **Failure inside `writeCheckResultIn`.** Bounded, acceptable (not verified by running).
   - The transaction rolls back, `recordSend` throws, and the job is retried under the job policy.
   - The message stays `sending`. After 2 minutes `nextToSend` treats it as an unknown outcome (outbound.ts:1723-1752) and sends once more.
   - This stops at `SEND_MAX_ATTEMPTS = 3` or `SEND_EXPIRES_MS` (15 minutes), ending as `unconfirmed` rather than `token-rejected`, with the credentials still verified.
   - The only causes I can see are database errors; the job payload is two identifiers and passes `enqueueJob`'s check.
5. **Mutants.** See the table: (c) survives in both forms, the rest are killed.
6. **Untested parts.** The author's claim is accurate. `packages/db/test/channel.test.ts:577` ("E18: five refusals racing…") runs five parallel `writeCheckResult` calls, each in its own transaction, and passes. It does not go through `recordSend`, so the new lock order under concurrent sends is not exercised (G3). The other gaps are G1, G2, G4 and G5.

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| G1 | Medium | `packages/db/src/outbound.ts:1883-1907`, `apps/worker/src/worker.test.ts:1583-1705` | Nothing tests that a superseded `token-rejected` send unverifies nothing, though the doc comment promises it ("Nothing is unverified for a call this worker no longer holds"). | Mutant c1 (write moved before the first "superseded" return): 5 passed. | Add a test: hold a wrong-token send open, let the message be taken as lost (clock past `SENDING_STALE_MS` plus another pass), release, and expect the account, audit and notices unchanged. |
| G2 | Low | `packages/db/src/outbound.ts:1919` | The `result.kind === "refused"` guard is untested; only the handler's condition is. | Mutant c2 (guard removed): 5 passed. | Add a database-level test calling `recordSend` with `tokenRejected` and `{kind: "unknown"}` or accepted, expecting no write. Or drop the guard and say the caller decides. |
| G3 | Low | `packages/db/test/channel.test.ts:577`, `apps/worker/src/worker.test.ts:1621` | E18's "five such sends racing in five transactions: one notice" is tested only on `writeCheckResult`, not through `recordSend` with five conversations. The conversation, message, account lock order is never run concurrently. | Read the test: `Promise.all` of five `writeCheckResult(...)`. The worker test covers only two sends in sequence. | Add a database test with five `recordSend(..., tokenRejected)` calls on five conversations in parallel: one audit row, one notice, five messages failed. |
| G4 | Low | `apps/worker/src/worker.test.ts:1653-1668` | The "changes nothing" cases use the mock's `failNextSend(code, retryable)`, where `mayHaveArrived` defaults to false. So `server-error` is tested as `refused`, not as the `unknown` the real adapter produces. No case has a result of kind `unknown` or code `meta-190`-like. | `packages/channel-mock/src/index.ts:219`; mutant a fails the `server-error` case, which shows it went down the refused path. | Add a case `failNextSend("server-error", true, true)`. |
| G5 | Low | `apps/worker/src/worker.test.ts:1621` | No test of `token-rejected` on `sendButtons`. No test of the rollback in check 4 (a refused audit or job insert). | Read only. | Optional: one case with a buttons message. |
| G6 | Low | `docs/STATUS.md:1472-1485` | No error found. The entry matches the code and states the deferred part: an unverified tenant's turn still runs. | Read against the code. The notice's handler is registered at `apps/worker/src/email.ts:499`. | None. |

## Mutants

Each was run against the describe "a send the channel refuses for the token unverifies the credentials" in `apps/worker/src/worker.test.ts`.

| Id | Mutant | Result | Failing tests |
|---|---|---|---|
| a | handlers.ts: drop the `TOKEN_REJECTED` condition | Killed (3 failed, 2 passed) | E18 `not-authorised`, `server-error`, `rate-limited` |
| b | handlers.ts: never pass the credentials | Killed (1 failed) | E18 main |
| c1 | outbound.ts: `writeCheckResultIn` before the "superseded" returns | **Survives** (5 passed) | none |
| c2 | outbound.ts: drop `result.kind === "refused"` | **Survives** (5 passed) | none |
| d | outbound.ts: `"indeterminate"` instead of `"rejected"` | Killed (1 failed) | E18 main |
| e | handlers.ts: `accountId` passed as `credentialsId` | Killed (1 failed) | E18 main |
| f | channel.ts: `credentials_id = $3` replaced by `$3::uuid IS NOT NULL` | Killed (1 failed) | E13 |
| g (extra) | outbound.ts: source `"check"` instead of `"send"` | Killed (1 failed) | E18 main (audit details) |

For f, I kept the parameter in the query (`$3::uuid IS NOT NULL`) so the mutant fails for the right reason, not for an untyped parameter.

## What I did not check

- Type-checking, the whole suite, `disclosure.test.ts`, `tools/e2e.test.ts` and the evals.
- The contract test and the WhatsApp send tests (the 190 cases at `send.test.ts:806-848`) were read or located, not run.
- The lock analysis in check 3 and the retry bound in check 4 were not run against PostgreSQL with concurrent sessions.
- Triggers and policies on `audit_log` and `jobs` for locks of their own.
- The job runner's own transaction and retry back-off.
- `writeCheckResultIn`, `storeCredentials`, the notice handler and K17 beyond what the checks needed (already reviewed).
- D7, K16, K21 and E22 (deferred).
- The part of E18 that says "the next inbound message is marked and no model is called" (deferred with D7).
- Whether `sender.credentialsId` is read in the same statement as the token: I saw it in the one `nextToSend` query at outbound.ts:1611 and did not test it further.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: `outbound.test.ts` has 30 tests (25
before) and `worker.test.ts` 76; mutant c2 was run again and now fails
two tests; mutant c1 was not run again (its test passes a call that is
not the one under way and expects nothing written).

| # | Answer |
| --- | --- |
| G1 | Fixed at the database: a record that names a call no longer under way is `superseded`, and the credentials, the audit log and the notices are as they were. The cost the reviewer names (a definite refusal that arrives after the call was taken as lost is dropped, and the next refused send unverifies) is K18's own wording and is left. |
| G2 | Fixed: a result that is accepted, or of an outcome nobody knows, writes nothing of the credentials whatever the caller passed. |
| G3 | Fixed: five sends of five conversations recorded together, each in its own transaction, through `recordSend`: five messages failed, one audit row, one notice. |
| G4 | Fixed: a fourth case, a server's error after which the message may have arrived. |
| G5 | Not added: a text with buttons goes through the same record; the rollback of check 4 is not tested. |
| G6 | Nothing to do. |
