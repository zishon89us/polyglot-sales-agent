# Gate 4 review: M4 U9, without verified credentials a tenant is not answering

No High finding. One Medium: nothing tests the emergency path or an opt-out for a tenant whose credentials are not verified, and mutant (b) survives. The change itself holds in every place I found that decides "answering" or "missing".

## What I ran

All in `/tmp/review-t`, one vitest at a time, each `timeout 115 pnpm exec vitest run <files>`. `git status --short` is empty at the end.

| Run | Result |
|---|---|
| `apps/worker/src/turn.test.ts` | 38 passed (38) |
| `apps/worker/src/worker.test.ts` | 76 passed (76) |
| `packages/db/test/profile.test.ts` + `packages/db/test/settings.test.ts` | 45 passed (45) |
| `apps/api/src/tenant.test.ts` + `apps/ops/src/ops.test.ts` | 123 passed (123) |
| 7 mutants, each against the four groups above | see the mutants table |
| One temporary probe test in `worker.test.ts` (removed afterwards) | 1 passed, 76 skipped; observations under G3 |

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| G1 | Medium | `apps/worker/src/turn.ts:383`, `:562`; `docs/design/state-machines.md:32`; `docs/STATUS.md` (last entry) | The documents state as built that, for an unverified tenant, the emergency handover is made, its text is stored and fails as `credentials-unverified`, and an opt-out is applied but not confirmed. No test covers either. | Mutant (b) survives all four groups. `worker.test.ts` and `turn.test.ts` pass a model without fixed texts (probe: `hasTexts: false`), so steps 4a and 5 never run there: in the probe a "STOP" was not applied and an emergency phrase made no handover and no job. `disclosure.test.ts` (not run) mentions credentials only in setup (lines 60, 138); its P5 (2373) and E3 (1997) are about settings. By reading only, not verified by running: `raiseEmergency` (`packages/db/src/outbound.ts:1126`) never looks at answering, so the handover and the `notify-staff-emergency` job are made; `emergencyToldLately` (`packages/db/src/handover.ts:139`) ignores failed texts, so a failed emergency text does not suppress the next one. | Add two tests where fixed texts are wired (`disclosure.test.ts`): an emergency for an unverified tenant (handover urgent, staff job queued, text `failed`/`credentials-unverified`, no model call), and an opt-out for an unverified tenant (applied, nothing queued). |
| G2 | Low | `docs/design/notes/m4-u9-channel-credentials.md:124` (K21) against `apps/worker/src/turn.ts:381-383` | K21 says an opt-out's confirmation is "sent today even when a tenant is not answering" and now "fails as `credentials-unverified`". As built it is not queued at all. | `confirms` is false, so no `tell` is passed to `takeConsent`. The code agrees with `state-machines.md:33` ("Send the confirmation only if the tenant is answering") and US-C7, 6; K21's premise is the part that is wrong. STATUS already says "the second is not queued". The emergency half of K21 matches the code as read. | Correct K21 in the note: only the emergency text is stored and fails; the confirmation is not queued. No code change. |
| G3 | Low | `apps/worker/src/turn.test.ts`, `apps/worker/src/worker.test.ts` | K22 ("messages that arrived meanwhile are not answered") has no test. | No test re-verifies and then works the queue. The behaviour is right in the probe: unverified, "Hello there" marked and handled; after `mockCredentials` and `work()` an hour ahead, no job ran and nothing was sent; a new message was then answered alone (`Echo: And now?`). | Keep that probe as a test, for example at the end of E18. |
| G4 | Low | `docs/design/state-machines.md:511` | Section 9 still says "Credentials are still not checked (U9)" and has no "as built in M4 U9" row, while row 8 and line 500 say they now count. | Read at line 511. | Add the U9 row (the state is read from settings and `verified_at`; a refused send or check unverifies) and drop the stale sentence. |
| G5 | Low | `packages/db/src/outbound.ts:686-716` | The re-read in `markNotAnswering` locks only the tenant row (`FOR SHARE`); the `EXISTS` over `channel_accounts` is unlocked. Its doc comment still says only "the settings are read again". | Not verified by running; reasoned from the locks. `writeCheckResultIn` locks the account only (`channel.ts:290`), so an unverify can commit just after the mark's read: the mark returns "answering", the model is called, the reply is stored and fails as `credentials-unverified`, and the inbound message is handled but not marked. Nothing is sent and nothing leaks; the cost is one model call and one message not flagged. The other direction (verified during the mark) marks the message, which K22 allows. I found no deadlock by reading: the mark takes no account lock, `storeCredentials` locks tenant then account (`channel.ts:89`, `:96`). I did not read what `holdsLease` locks. | Update the comment to name credentials and the accepted window. If the window is not accepted, lock the account row `FOR SHARE` in the re-read. |
| G6 | Low | `packages/db/test/settings.test.ts`, `packages/db/test/profile.test.ts` | No db-level test pins `missing` for a tenant with no account. | Mutant (f) passes both db files (45/45); only `apps/api/src/tenant.test.ts` A2 and `ops.test.ts` "tenant list" catch it. | Add one assertion in `settings.test.ts`: no account gives `channel` last and no `channel-credentials`. |

Checked and not a finding:

- **Every decider changed (item 1).** A grep of `apps/` and `packages/*/src` finds these deciders only: `turn.ts:383` and `:612` through `isAnswering`, `markNotAnswering`, `settings.ts` `read` (used by the API at `apps/api/src/tenant.ts:40`, `:69` and by `ops tenant list`), and `ops profile show`. All include credentials. The rate pause is gated on the same `silent` (`turn.ts:646`). The dashboard source does not read `missing` or `answering`; `packs/` and `evals/` have no hit.
- **Handed-over session.** Step 10 runs before step 8 in code, so the message joins and is not marked, as row 8 says (#345). This is unchanged; any text told there would fail at the send (not verified).
- **No account (item 5).** `missing` ends with `channel` only and `credentialsVerified` is false, as before; A2 passes.
- **Unverified and a setting missing (item 5).** `missing` lists the settings first, then `channel-credentials` (`settings.test.ts:147`, D4). K16 gives no order; the `TenantSetup` comment does, and the code matches it.
- **`docs/design/api.md:377-379` and `openapi.yaml:2479`, `:2604`** match the code.

## Mutants

| Id | Mutant | Killed? | Failing tests (file run) |
|---|---|---|---|
| a | `turn.ts:612` `silent` from settings only | Yes | `turn.test.ts`: K21 ×2. `worker.test.ts`: E18 |
| b | `turn.ts:383` `confirms` from settings only | **No** | None: 38/38, 76/76, 45/45, 123/123 (see G1) |
| c | `outbound.ts` `markNotAnswering` without `OR NOT ${VERIFIED}` | Yes | `turn.test.ts`: K21 ×2. `worker.test.ts`: E18 |
| d | `channel.ts` `VERIFIED` without `AND a.verified_at IS NOT NULL` | Yes | `turn.test.ts`: K21 ×2. `worker.test.ts`: E18. `profile.test.ts`: A1, K16. `settings.test.ts`: D4. `tenant.test.ts`: E15. `ops.test.ts`: tenant list |
| e | `settings.ts` never adds `channel-credentials` | Yes | `settings.test.ts`: D4. `tenant.test.ts`: E15. `ops.test.ts`: tenant list. The worker files pass, as expected |
| f | `settings.ts` adds `channel-credentials` also with no account | Yes, only outside db | `tenant.test.ts`: A2. `ops.test.ts`: tenant list. Both db files pass (G6) |
| g | core `isAnswering` ignores `credentialsVerified` | Yes | `turn.test.ts`: K21 ×2. `worker.test.ts`: E18. `profile.test.ts`: A1 |

## What I did not check

- `apps/worker/src/disclosure.test.ts`, `tools/e2e.test.ts` and the evals were not run. `tools/e2e.test.ts:130` names `"channel"` and was not read.
- The emergency and opt-out behaviour for an unverified tenant was read, not run (G1).
- The race and lock ordering in G5 was reasoned, not run; `holdsLease` and `takeConsent` locks were not read.
- `apps/worker/src/handlers.ts` (the job that uses `handoverTeller` near line 422) and the degraded-mode notices were not read beyond confirming they sit after step 8 in `turn.ts`.
- The STATUS entries were read only in their last lines; the A1 to A5 tests in `profile.test.ts` were run but not read one by one.
- Type-checking, K17/K18 and the API's channel routes: out of scope.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: mutant (b) was run again and now fails
one test; the worker's disclosure tests, which the reviewer did not
run, pass here (261 tests), as do `worker.test.ts` and
`settings.test.ts` (90 tests).

| # | Answer |
| --- | --- |
| G1 | Fixed: two tests where the fixed texts are wired. An emergency for a tenant whose credentials are not verified: the handover is made urgent and reported, the text is stored and fails as `credentials-unverified`, nothing reaches the channel, no model is called. An opt-out and an opt-in: applied, nothing queued. |
| G2 | Fixed in the note: an "As built" paragraph corrects K21's premise. The confirmation is not queued; only the emergency text is stored and fails. |
| G3 | Fixed: at the end of E18 the credentials are verified again; an hour on nothing was sent for the message that arrived meanwhile, and the next message is answered alone. |
| G4 | Fixed: section 9 of the state machines has its row for U9, part one, and the stale sentence is gone. |
| G5 | Accepted and said in the comment of `markNotAnswering`: the account's row is not held; credentials refused a moment after the read cost one call to the model and one message not marked, and nothing is sent. |
| G6 | Fixed: `settings.test.ts` holds that a tenant with no account lacks `channel`, last, and not `channel-credentials`. |
