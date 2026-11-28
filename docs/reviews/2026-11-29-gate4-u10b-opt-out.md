# Gate 4 review: opting out and in (M3 unit U10, second part)

Date: 2026-11-29. Reviewed: commit `f4cfbb6` of pull request #342. The
reviewer was an independent agent that did not write the code, working
in a copy of the repository, where it ran the tests, its own
experiments and 25 mutants. The report is below as it was returned,
unedited. The author's response follows it.

## The report

**Gate 4 review, M3 U10b (opt-out), /tmp/review-u10b**

Ran: the baseline (core 117 pass; "opting out and in" 26 pass), a keyword probe script under /tmp, six temporary experiment tests in disclosure.test.ts, and 25 mutants; every mutated file and the test file were restored (`git status` clean). Not checked: migration constraints by live SQL (reasoned from the DDL only), the down migration actually run, concurrency of the contact lock, the full disclosure/e2e suites per mutant (only the targeted describe plus core; e2e for M1, M12, M18), and R5/R6 are from reading the code, not run.

**Findings**

**R1 High. F8 is lost when the turn is retried.** `apps/worker/src/turn.ts:315-316, 357`. `flagsDropped` exists only in the try that ran step 5; on a retry the consent messages are already handled, `acts` is empty and the flag is live. Reproduced: opted-out contact, batch `"pls stop messaging me"` + `TAP:start`, first model call `provider-error`, job retried with flag `asks-to-stop` → contact opted out again, tellings `opted-out, opted-in, opted-out`. This is exactly the design review's High ("a free-text stop undid a tap on start"). Fix: derive `flagsDropped` from the database (a `consent` in `stop`/`start` message in the session newer than the oldest batch message, or a mark on the turn), not from memory.

**R2 Medium. Step-5 changes are not reported when the inner turn throws.** `turn.ts:343-359`. Same run: the log had `opted-out keyword`, `opted-out model` and no `opted-in button`, because `withChanges` is only reached on return. Fix: wrap `turnAfterConsent` in try/catch and report (or attach) `taken.changes` before rethrowing.

**R3 Medium. A K2 stop does not drop the flags.** `turn.ts:357` (`taken.changes.length > 0`). Reproduced: opted-out contact, batch `"can i get your messages again"` + `"stop"`, flag `asks-to-resume` → the second STOP gets silence (P3) and the customer is sent `opt-in-question`. Fix: drop the flags when any message was taken as `stop` or `start`. The docs say "a keyword or a tap of the same batch was applied".

**R4 Medium. P3 silence ignores whether the earlier telling was sent.** `packages/db/src/consent.ts:147-155`. Reproduced: confirmation set to `failed`, second STOP → nothing stored; the customer never gets a confirmation. Failed tellings also count toward the ceiling of 4. Fix: exclude `status = 'failed'` from `repeat` (and probably from the count).

**R5 Medium. The flag is applied where the leak check did not run (F9 fails open).** `turn.ts:692-693`: `checkReply` throws → `fallBack(check-error)` with `consentFlag` still set. `turn.ts:661`: the handover path discards the reply unchecked and applies the flag. Fix: clear `consentFlag` on check-error; on the handover path, run the O6 check alone or document the exception.

**R6 Medium (non-speaker; needs a reader). Keyword collisions.**
- `ar` stop `إلغاء الاشتراك` reads as "cancel the subscription": a gym member cancelling a membership is opted out and the message reaches neither model nor staff. The note says cancelling words are kept off by a test.
- `ar` start `اشتراك` reads as "subscription/membership" (a one-word enquiry).
- `tl` `ituloy` ("go ahead/continue") and `simulan`, `ur` `شروع کرو`, `en` `start`: plausible answers to the assistant. They are inert unless opted out (confirmed in code and by the K4 test), but from an opted-out contact they are swallowed and create a consent record.
- `band karo` / `बंद करो` / `بند کرو` appear to be the generic "close/turn it off".
- Not matched: `बन्द करो`, `ستاپ`, `optout`, `un-subscribe`, `stop 2`, `stop stop`.

**R7 Low. Length cut-off before trimming.** `packages/core/src/consent.ts:78`. `"stop"` + 60 spaces is a keyword; + 173 `!` or 200 newlines is not, and goes to the model (observed). Fix: `text.trim()` before the length test.

**R8 Low. Session ended meanwhile.** `outbound.ts` `takeConsent`: applied, messages marked, no telling, ever; the customer's STOP gets silence. The design note does not list this case. Untested (M12 alive).

**R9 Low. K4 inside a batch.** `"start"`, `"stop"` from a contact not opted out: opted out, and the model is sent the bare text `start` (observed). Matches K4; the reply will be nonsense. Opted-out contact with `"start"`, `"stop"`: net nothing, yet an `opt-in` consent record and a second `opted-out` confirmation within the hour.

**R10 Low. Documents.**
- guardrail-policy section 8: "A start from a contact who is not opted out does nothing" (the keyword goes to the model).
- Same section still says the lists were "reviewed by a speaker (#168)", two paragraphs after saying no speaker read them.
- "both flags are dropped when a keyword or a tap of the same batch was applied" is false per R1 and R3.

**R11 Note. Migration.** No check that `consent IS NOT NULL` implies `handled_at IS NOT NULL`. `consent_records` FK has no delete rule (contact deletion in M5 will be blocked). The rewritten telling constraint is equivalent to 0013 for handover/emergency; AND/OR precedence is right.

**Mutants** (disclosure "opting out and in" + core)

| # | Mutation | Result |
|---|---|---|
| M1 | K4 taken anyway | killed (K4) |
| M2 | no consent record | killed (P2, P4) |
| M3 | `changed` always true | killed (P3, F2) |
| M4 | ceiling `<=` | killed (P13) |
| M5 | drop `consent IS NULL` | killed (P7) |
| M6 | `flagsDropped` off | killed (F8) |
| M7 | O6 rule dropped | killed (F9) |
| M8 | tell when not answering | killed (P5) |
| M9 | tell beside emergency | killed (P12) |
| M10 | no release on `ended` | killed (many) |
| M11 | `resume` lifts opt-out | killed (F3) |
| M13 | question always repeats | killed (F3) |
| M14 | no flag on handover path | killed (F6) |
| M15, M16 | changes not reported | killed (P1, F1) |
| M19 | stop not marked handled | killed |
| M20 | length cut-off x1 | killed (core) |
| M23 | K2 stop not marked | killed (P3) |
| **M12** | tell in an ended session | **alive** |
| **M18** | no lease check in `takeConsent` (P10) | **alive** |
| **M21** | flag applied before the newer-message return (F7) | **alive** |
| **M22** | flag applied when handed over meanwhile (F7) | **alive** |
| **M24** | no `FOR UPDATE` on the contact | **alive** |
| **M25** | emergency recomputed on the filtered batch | **alive** |

F7, P9 and P10 have no test.

**Could not fault**
- `applyConsent` order logic for K1-K5, P4 and P13 ("told four times").
- `finishTurn`: `applyFlag` runs after the newer-message and handed-over returns, and `done` only after a `stored` commit.
- `consentFlag` is only set in the round that returns; the no-`made` `end()` calls never carry it.
- The filtered batch feeds `handled`, `tapped`, `hasText`, the unreadable branch and `givenTexts`; an empty filtered batch implies `ended`.
- Step-5 errors abandon the lease and roll back.
- Captions are `kind = 'text'` and are read.
- No keyword is an emergency phrase; RTL marks, zero-width characters, emoji and fullwidth letters fold correctly.

## Author's response

**These fixes are checked by the author only.** No second agent read
them or ran the mutants again.

| Finding | Response |
| --- | --- |
| R1 | Fixed. Whether the flag is dropped is now asked of the database where the flag is applied: it is dropped when the session holds a stop or a start of the customer's that is no older than the oldest message of the batch. A test tries the turn again after a provider failure |
| R2 | Fixed: each change is reported when it is committed, whatever the turn then does; the same test holds it |
| R3 | Fixed by R1's rule, which reads the mark on the message and not whether anything changed; a test |
| R4 | Fixed: a telling that failed neither silences the next nor counts toward the four; a test |
| R5 | Fixed for a check that could not run: the flag is dropped. On the handover path the reply is discarded unchecked, as U11 built it, and the flag is applied: said in the note (F6) |
| R6 | The Arabic phrase for cancelling a subscription and the word for one are taken off, and a test holds them off. "optout" and the other Hindi spelling are added. Kept, and row 54 says so: the words that can be an answer to the assistant (inert unless the contact is opted out), and the Hindi and Urdu phrases that also mean "turn it off". A speaker must read the lists |
| R7 | Fixed: trimmed before the length is looked at; a test |
| R8 | Said in the note (P14); no test (M12): #343 |
| R9 | Said in the note (after K5). Not changed |
| R10 | The three sentences are corrected |
| R11 | A consent mark now needs the message to be dealt with. The delete rule is M5's: #343 |

Of the 25 mutants 6 were alive. None of them has a new test: M12, M18,
M21, M22, M24 and M25 are #343's, with tests for F7, P9 and P10.
