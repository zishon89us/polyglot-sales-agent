# Gate 4 review: a number before a word of the same unit of time (#361; the reply checks, section 4.7)

Date: 2026-12-01. Reviewed: pull request #369 as first committed (the
code and the rewritten section 4.7 together). The reviewer was an
independent agent that wrote neither, working in a copy of the
repository with no network. The report is below as it was returned,
unedited. The author's response follows it.

## The report

GATE 4 REVIEW: commit 8821261 (O3, a number before a word of the same unit of time)

FINDINGS

R1. High. A changed duration newly passes and section 4.7 does not list it. `packages/core/src/reply-checks.ts:783` (`WORD_AFTER`), `:1104` (`isKnown`); note "What it lets through".
Only the one word after the number is read, and no word for "and a half", "half past" or "quarter" is a marker. Probes with the test file's policy Q ("12 hours") and service S ("45 minutes"):
- "ساڑھے 12 گھنٹے", "साढ़े 12 घंटे", "সাড়ে 12 ঘণ্টা" (12½ hours) => passes
- "सवा 12 घंटे" (12¼), "पौने 12 घंटे" (11¾) => passes
- "12 ساعة ونصف", "12 ساعة و نصف", "12 oras at kalahati" => passes
- "12 ساعة و 45 دقيقة" (12 h 45 min, the 45 from S) => passes
- "-12 ساعة" => passes

With the previous commit's reply-checks.ts, the three I re-ran ("साढ़े 12 घंटे", "12 oras at kalahati", "-12 ساعة") gave `number-unknown`. "12 hours and a half" and "12 hours 45 minutes" passed before too, so the fault is old in the data's own language and new across languages. In Urdu, Hindi and Bengali the word before the number is the normal way to say 12½.
Change: hold the line back (`value-unreadable`) when a closed list of fraction words stands beside a unit number (ساڑھے, साढ़े, सवा, पौने, সাড়ে, نصف, ربع, kalahati, half, quarter). Failing that, add the case to "What it lets through" and to the table with tests.

R2. Medium. "A date is never such a number" is not borne out. Note 4.7 "Unchanged"; `reply-checks.ts:1085-1097`.
- Reply "ika-5 araw ng buwan" (the 5th day of the month) passes against "3 to 5 days"; it was `number-unknown` before.
- `knownNumbers` reads stored lines raw, so stored clock times produce unit keys:
  - "Close at 17.30 hours." lets "17.3 ساعة" pass (was `number-unknown`).
  - "Open 9-17 hours daily." lets "17 ساعة" pass.
  - "Close at 1730 hours." lets "1730 ساعة" pass.
  - "Close at 17:00 hours." lets "0 ساعة" pass (was `number-unknown`).
Change: add unit keys only from `stored(text).numbers` (the numbers left once values are taken out), not from a number preceded by ":", "." or "-"; treat "ika-" before the number as stray.

R3. Medium. "Known of the list" in 4.7 is incomplete for words I am fairly sure of. `markers.ts:338-420`.
- Arabic ساعة is also clock/watch: "لدينا 12 ساعة للبيع" passes, and so does "الموعد 12 ساعة".
- Urdu ہفتہ / ہفتے is also Saturday: "2 ہفتہ" passes against "2 weeks".
- Tagalog linggo is also Sunday: "2 Linggo" passes.
- Bengali দিন is also the polite "give".
- Tagalog oras is also "time".
Change: name these in the note and in decisions row 60 for the speaker's reading.

R4. Low. U20's stated reason is imprecise. A price claim does take a number before any word: with S priced 12.00, `price, S, "12 hours"` passes. This is old 4.6 behaviour and the U20 row holds only because S costs 150. Reword it to "the price is not 12".

R5. Low. A `policy`/`service-detail` claim now also passes on a same-word non-unit number: `policy, Q, "3 to"` passes (was `claim-failed`). This agrees with the note's wording but has no U-row and no test. Add both.

R6. Low. The test "none is a marker of another kind" (`reply-checks.test.ts`, last test) compares raw strings, not folded ones, and leaves out `TIME_WORDS`, `DAY_PARTS` and `MULTIPLIERS`. I saw no overlap by eye in the parts I read. Compare `folded(plainText(word))` and add the three lists.

R7. Note. Whitespace handling: "12  ساعة" (two spaces), "12\tساعة" and "*12* ساعة" fail, while "**12 ساعة**" passes. This fails closed and costs only held-back replies.

R8. Note. Decisions row 6 ("Answered in part … USD 10 … CI does not call the model") sits in this commit and is unrelated to it. Nothing in the repo can bear it out; #365 is cited only in STATUS and that row.

R9. Note. `packages/core/fixtures/profile.salon.ar.json` already holds "حتى 24 ساعة", the phrase of held-out latin-ar-06's new answer. The file is untouched by this commit.

COULD NOT FAULT
- Unit and number matching: wrong unit and wrong number fail (U4, U5, U7).
- Decimals and grouping: "1.2", "12.5", "1,2", "12٫5", "12،5", "12 000", "12,000", "12'000" before ساعة all fail; "12.0", "12,0" and "012" pass, rightly.
- Ranges and fractions: "10-12", "12-24", "12 - 13", "12/24", "1/12", "12:5", "2 × 12", "1 12", "12½", "12 1/2" all fail.
- Multipliers and glue: "12k", "12 thousand", "12 ألف", "12 हज़ार", "12 ہزار", "12 सौ", "12ساعة", "12hours", "2x12" give `value-unreadable`.
- Seven digits left over give `value-unreadable`; "12% ساعة" gives `percentage-unclaimed`.
- Stored "50 SAR hours", "10% days", "10 percent days" and "17:00 hours" (for 17) create no key.
- Folding: Persian yeh folds consistently on both sides; keheh for gaf and yeh for yeh-barree do not match; tatweel, ZWNJ and tanwin are stripped and match.
- Business name "24 Hours Clinic" lets "نفتح 24 ساعة" pass. This is covered by the note's third "lets through" bullet, and the English form passed before.
- Claims:
  - A number-only claim returns an empty cover and passes ("Hello." case).
  - A claim with an unknown value, a stray marker, a contact, seven digits, or a second unknown number gives `claim-failed`.
  - A number in the title only, or in another item, gives `claim-failed`.
  - A pack kind gives `claim-failed`; opening-hours and pack code are untouched.
  - U22: the number covers nothing.
- U1 to U23: each row is true of the code and each has a test.
- Eval data:
  - clinic says 12 hours and salon says 24 hours; the seven answers match, keep language and script, and differ only in the number.
  - No case carries `issues`.
  - Recount: E2 is 36 development + 24 held-out = 60; E4 is 15 + 21 = 36; version.json agrees per language.
  - 4.9% is 1 − 0.05^(1/60) (the old 5.5% fits 53).
  - The seven new answers appear nowhere outside held-out (grep), apart from R9.

WHAT I RAN
- `vitest run packages/core/src/reply-checks.test.ts`: 123 passed.
- `vitest run evals/src/harness.test.ts`: 118 passed.
- `node evals/src/cli.ts --fast`: 190 cases, 300 of 300 verdicts as expected, 0 faults.
- A temporary probe test of about 125 replies, also run against the previous commit's reply-checks.ts for 12 of them. It is deleted and `git status` is clean.

MUTANTS (7, all killed)
- M1, `unitKey` ignores the unit: killed by U4/5/7, U17-20, V23.
- M2, `isKnown` true for any unit word: killed by 8 tests.
- M3, `allIn` leaves numbers unchecked: killed by R12, U17-20.
- M4, `allIn` against the whole business's texts: killed by U17-20 only.
- M5, `UNIT_OF` unfolded: killed by the every-listed-word test only.
- M6, empty claim passes: killed by 2 tests.
- M7, no unit keys added: killed by 6 tests.

COULD NOT JUDGE
- I am the same kind of model as the author and cannot vouch for the word lists. Beyond R3, I doubt:
  - Arabic ساعه, دقيقه, سنه (informal spellings; سنه/سنة has other senses) and عام (already noted).
  - Bengali ঘন্টা (a common misspelling, deliberately listed?).
  - Tagalog "minutos" (Spanish plural) and "hr".
- Common forms are missing and fail closed: Urdu گھنٹا, دنوں, مہینوں, سالوں; Hindi दिनों, महीनों, सालों, घँटे/घन्टे; Bengali ঘণ্টার, দিনের; Arabic duals, سنين, دقايق and forms with ال.
- Whether the harness's `mustState: ["12"]` accepts native digits (١٢): I did not read the grader.
- Whether "the second such answer hands the session over" is true: not checked.
- Natural-language correctness of the seven answers beyond the number.

## Author's response

One High finding, fixed and checked again by a narrow review (below).
Every other fix is **checked by the author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | High | Fixed, and more widely than proposed: a number passes by its unit only if it stands alone. Not on a line with a word for a half or a quarter (a second closed list), not with a sign or a hyphen before it, and not within six characters of another number left over ("12 hours and 45 minutes"). Each probe of the finding is a test. In the data's own language such sentences pass as they did, since there the word itself is compared: said in the note |
| R2 | Medium | Fixed for the two that were wrong: "ika-5" (the hyphen) and the minutes of "17:00 hours" (a number of the text gives its unit only if it is left over once the text's values are taken out). "17.30 hours", "9-17 hours" and "1730 hours" in a text still give 17.3, 17 and 1730 hours, as they do in English today: listed under what is let through |
| R3 | Medium | Named in the note and in decisions row 60 |
| R4 | Low | Reworded |
| R5 | Low | A row (U29) and a test |
| R6 | Low | Fixed: compared as a line's words are, with the three lists and the new one |
| R7 | Note | Not changed |
| R8 | Note | Kept: the page is where the maintainer's answers are written, and these were given in the session on 2026-12-01 and are recorded on #365 |
| R9 | Note | Not changed: a phrase of a public fixture, not a case's answer |

Of what the reviewer could not judge: `mustState` compares numbers
with digits folded to ASCII (`evals/src/numbers.ts`); a second
fallback in a row hands the session over (the fallback's note). The
doubted spellings stay in the lists and are named in the note for a
speaker.
