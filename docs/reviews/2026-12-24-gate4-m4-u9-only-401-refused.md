# Gate 4 review: only a 401 unverifies at a check (decisions row 74 (g))

**Verdict: the code meets the decision and all three mutants are killed, but the design note still states the old rule in four rows, one of them in its threat table (G1, High by your definition). Fix the documents before merge; no code change is needed.**

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High (false statement about security behaviour; it is stale, not dangerous) | `docs/design/notes/m4-u9-channel-credentials.md:252` (H9) | The threat row states the old rule as the control and as the residual risk. It also omits the risk the decision creates. | Control: "at a check, only a definite 4xx (K8)". Residual: "A channel that answers 4xx for a passing fault would unverify at a check." `check.ts:72-77` now unverifies only on 401. | Control: "at a check, only 401 (K8)". Residual: a token refused at a check with another status stays verified until a send is refused as the token's (K18), as C6 and STATUS already say. |
| G2 | Medium | same note, `:52` (C2) and `:53` (C3) | Both "if wrong" cells say a non-401 refusal is `rejected` at a check. | C2: "The check would call it a refusal of another kind (still "rejected", K8)". C3: "It is then "rejected" at a check (K8)". Both are now `indeterminate` with code `refused`. | C2: the check calls it `indeterminate` (`refused`), so stored credentials stay verified until a send sees 401 or code 190. C3: it is `indeterminate` (`refused`) at a check; on entering it is still answered `credentials-rejected` (K10). |
| G3 | Medium | same note, `:108` (K10) | The entering rule contradicts K8 and the code. | K10: "`rejected`: 409 `credentials-rejected`. `indeterminate`: 409 `channel-unavailable`." `apps/api/src/channel.ts:116-119` answers `credentials-rejected` for `indeterminate` with code `refused`. K8 points to K10 for this, and K10 does not say it. | Add to K10: "`indeterminate` with the code `refused` (K8): 409 `credentials-rejected`; any other `indeterminate`: 409 `channel-unavailable`." |
| G4 | Low | same note, `:55` (C6), with `:226` (K24) | C6 names the daily check's six-in-a-row alert as a backstop without saying it is not built. That alert's kind is `unreachableTenantId`, which would misdescribe a channel that answers and refuses. | `docs/design/data-model.md:95`: "For the daily check, which is not built". No use of `checkCredentials` in `apps/worker`. `docs/STATUS.md` words the loss correctly (send only). | In C6 add "(part two, not built)". Note for the daily check's design that a run of `refused` needs its own wording, and whether it should be retried every 30 minutes. |
| G5 | Low | `docs/decisions-needed.md:80` (row 74) | The question cell still reads "(g) **Open, and to settle before the daily check is built**", while the answer cell says answered 2026-12-24. | Both strings are in the same row. | Reword (g) in the question cell to past tense or mark it "answered, see right". |
| G6 | Low (information) | `apps/api/src/channel.test.ts:481-492` | The second test of "a refusal that is not a 401" would pass before this change, because the mock injects `indeterminate` and the POST route is unchanged. It guards the route against a future special case of `refused`, not this change. | E12 already covers `indeterminate` on a stored check. The rule itself is held by the adapter table (mutant a). | None needed. Optionally say so in the test's name. |

## Check 1: the code against the decision

No path was found where a non-401 4xx at a check unverifies stored credentials, or where credentials are stored after one.

- **Adapter** (`packages/channel-whatsapp/src/check.ts:69-77`): `rejected` only for 401, or with no call made for `bad-sender` and `bad-credentials`. Any other 4xx but 408 and 429 is `indeterminate` with `CHECK_REFUSED`.
- **Entering** (PUT, `apps/api/src/channel.ts:113-120`): any non-ok answer returns before `storeCredentials`, so nothing is stored and nothing is written about what was stored before.
- **Asking for a check** (POST, `apps/api/src/channel.ts:154-166`): passes `checked.result` to `writeCheckResult`. In `packages/db/src/channel.ts:298-312` only `'rejected'` empties `verified_at`, writes the audit row and queues the notice; `indeterminate` only raises `indeterminate_run`.
- **Operator's command** (`apps/ops/src/commands.ts:588-596`): the same mapping, and it throws before `storeCredentials`.
- **Mock channel** (`packages/channel-mock/src/index.ts:204-214`): `rejected` only for a wrong token, which is the 401 case.
- **Sends** (`packages/db/src/outbound.ts:1929`, `packages/channel-whatsapp/src/send.ts:200-203`): a send still unverifies on 401 or on error code 190 under a 400 or 403. That is K9, a send and not a check, so it is outside the decision; the documents say so.
- **Worker**: no use of `checkCredentials`; the daily check is not built.

## Check 2: mutants

All files were restored; `git status --short` is empty.

| Mutant | Result | Caught by |
| --- | --- | --- |
| (a) `check.ts`: `rejected(CHECK_REFUSED)` for the other 4xx | Killed | `packages/channel-whatsapp/src/whatsapp.test.ts`: 5 failures in the table (400 code 100, 400 code 190, 403, 404, 410). Also `apps/mock-whatsapp/src/server.test.ts`: 1 failure ("a check of credentials over HTTP…"). |
| (b) PUT route: drop `\|\| checked.code === CHECK_REFUSED` | Killed | `apps/api/src/channel.test.ts`: "a refusal that is not a 401 > on entering it is 409 `credentials-rejected` and nothing is stored". |
| (c) ops: the same | Killed | `apps/ops/src/ops.test.ts`: E21, which got `channel-unavailable` where it expected `credentials-rejected`. |

## Check 3: other documents

- **Stale**: only the note's rows in G1 to G3.
- **Still true**: `docs/design/api.md:100-101` and `:388-389`, the setup page note's `:119` and T5, the note's E5, E8, E10, E12, K13, K15, and `docs/design/data-model.md:94-95`.
- **Nothing found on the rule**: `docs/design/threat-model.md` (T10 only says "one of three fixed words", still true), `docs/design/state-machines.md`, and code comments (the only "4xx" comment is the new one in `check.ts`).

## Check 4: changed documents against the code

C6, K8, `api.md:100`, the STATUS entries and the setup page sentence match the code, apart from G4 and G5.

## Not checked

- `docs/design/openapi.yaml`: I only searched it for wording. It has no prose on these two 409 codes; I did not read the `setChannelCredentials` and `checkChannel` blocks (lines 465-520) or the route-inventory test.
- Rows 75 and 76 of `decisions-needed.md` beyond their "answered" text, and the `m4-u10` note.
- The note's section 11 and anything in `docs/reviews/`.
- Typecheck (it does not work in this copy) and the full test suite: only the four named test files were run, each under a mutant, never unmutated.
- The web dashboard's wording for `indeterminate`, if any is built.
- Whether the real channel answers as C2 and C3 assume.

## Author's response

G1 was High; a narrow review checked its fix, and its report follows. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed: H9's control is "at a check, only 401 (K8)", and its residual risk is the one the decision makes: a token refused at a check with another status stays verified until a send is refused as the token's. |
| G2 | Fixed: C2 and C3 say `indeterminate` (`refused`). |
| G3 | Fixed: K10 names the code `refused` and its answer. |
| G4 | Fixed here by wording ("part two"); the daily check, the next pull request of this stack, words its alert for a channel that does not answer or answers neither yes nor no, and keeps the half hour for a run of `refused`. |
| G5 | Fixed: the question cell says (g) is answered. |
| G6 | Fixed: the test's name says what it guards. |

---

# Narrow review of G1's fix (part B of the review of the next pull request, by another reviewer)

## Part B: H9 after the rewrite

H9 now says: at a send only 401 or code 190 counts; at a check only 401; a stale result is dropped. Its residual risk says a token refused at a check with another status stays verified until a send is refused as the token's, and that a 401 for a passing fault would still unverify. This is true of the code. `packages/channel-whatsapp/src/check.ts:69-77` returns `rejected` for a 401 alone, and every other 4xx is `indeterminate` (`rate-limited` or `refused`) with the body unread. `packages/channel-whatsapp/src/send.ts:191-202` classes 429, 408 and 5xx first and then returns `TOKEN_REJECTED` only for a 401 or code 190, as K9 and K18 say. The two `rejected` answers given with no call made (`bad-sender`, `bad-credentials`) are not channel errors, so they do not contradict the row. Two small things are incomplete, not untrue: since part two, a later daily check answering 401 also ends the "stays verified" state, and a daily `ok` also verifies again, where the row names only an owner's check or re-entry.

**Verdict: fixed.**
