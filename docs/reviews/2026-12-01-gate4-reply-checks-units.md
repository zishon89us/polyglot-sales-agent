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

## The narrow review of the High fix

A second independent agent, with the same limits, checked only the
fix of R1 and R2 (commit `fix(core): a number passes by its unit only
when it stands alone`). Its report, unedited:

NARROW RE-CHECK of commit b30aa8d (a number passes by its unit only when it stands alone)

VERDICT
- R1 does not hold. Every probe named in the finding now fails, but the same changed duration still passes in other spellings and layouts (N1, N2).
- R2 (the two fixed parts) holds. "ika-5 araw ng buwan" gives `number-unknown`; "17:00 hours" stored gives no key for 17 or 0. "17.30 hours" still passes as 17.3, as the note lists.
- The fix also takes back #361 for the salon fixture (N3).

N1. High. Half and quarter words outside the closed list still pass as 12 hours, and the note lists none of them.
- Hindi without nukta: "साढे 12 घंटे"; also "पौन 12 घंटे".
- Urdu with the other heh or misspelt: "ساڑهے 12 گھنٹے", "ساڑے 12 گھنٹے".
- Bengali: "সওয়া 12 ঘণ্টা".
- Arabic: "12 ساعة ونص", "و نص", "والنصف", "ونصفاً", "وثلث", "الا ثلث".
- Tagalog: "12 oras at kalahating oras".
- The plain word for half after the unit, in no list: "12 घंटे और आधा (घंटा)", "12 گھنٹے اور آدھا", "12 ঘণ্টা এবং আধা", "12 ঘণ্টা ও অর্ধেক".
- A line break between the fraction word and the number: "साढ़े\n12 घंटे".
Change: match fraction words over the whole reply, not the line. Fold nukta and heh variants on both sides. Allow Arabic prefixes (و, ال, وال) and a trailing ا. Add نص, ثلث, आधा, آدھا, আধা, অর্ধেক, সওয়া, पौन, kalahating. A speaker must read the list.

N2. High by your definition (unlisted), though less likely to be written. A compound duration passes once the gap exceeds six characters, crosses a line, or the second number is spelt out. U27 calls this "two things said".
- "12 ساعة بالإضافة إلى 45 دقيقة", "12 گھنٹے اور مزید 45 منٹ", "12 घंटे और साथ में 45 मिनट", "12 oras at saka 45 minuto".
- "12 ساعة\nو 45 دقيقة".
- "12 ساعة وثلاثين دقيقة", "12 घंटे तीस मिनट", "12 oras at tatlumpung minuto".
Change: on the reply side, treat two unit numbers of different units as one duration unless sentence punctuation stands between them, and look across the line break. Or list it under "lets through". Spelt-out numbers can only be listed.

N3. Medium (fails closed, but undoes the purpose). `parted` is line-wide and applies to stored text.
- salon.json's policy has "24 hours" and "half the price" on one line, so it gives no unit key. Run directly through `checkReply`, held-out latin-ar-06's answer ("حتى 24 ساعة") gives `number-unknown`; with the second sentence removed it passes.
- `--fast` does not show this.
- Any non-duration number nearby also kills a stored key: "60 minutes. 24 hours notice", "Open 24 hours, 7 days", "2 sessions, 45 minutes", "45 minutes (2 sessions)", "For ages 5 and up; 45 minutes".
- clinic and tutoring durations are unaffected.
Change: on the stored side, scope the fraction test and the gap to the sentence (split on . ; ؛ ۔ ।), and count as a neighbour only a number that itself has a unit word. Add a test on the salon fixture's text.

N4. Low. The Urdu fraction word "سوا" also means "besides": "اس کے سوا 12 گھنٹے پہلے بتائیں" is held back.

ANSWERS TO THE NUMBERED POINTS
- English same-word path is unchanged: "12 hours and a half", "12 hours and 45 minutes", "-12 hours" and the "half-price offers" sentence all pass. "12 and a half hours" fails, as before.
- The Arabic reply with "نصف السعر" is held back; the rule's bullet states this.
- "12 ساعة، 45 دقيقة" and "12 ساعة. 45 دقيقة" are held back; stated ("two durations close together").
- Fixed as claimed: 12.5, 12½, 12 1/2, glued "साढ़े12", Urdu digits, "12 ساعات ونصف", "12 oras at 30 minuto", "و45" glued, "12 hours 45", −, –, —, +, "(-12)", x12, 2×12.
- `wordEnd`: no fault. The word begins at `end + 1` at the earliest and `indexOf` finds that first occurrence; "12 ساعة ساعة 45 دقيقة" is held back.
- U24 to U29 and the reworded bullets are true of the code and tested, subject to N1 to N3.

NOTED ONLY (number unchanged)
- These pass: ~12, ≈12, <12, >12, ≥12, ±12, *12, "- 12" with a space, less than / more than / about 12.
- These also pass: "double 12 ساعة", "12 ساعة مرتين" (twice), "डेढ़ गुना 12 घंटे" (one and a half times).

WHAT I RAN
- `vitest run packages/core/src/reply-checks.test.ts`: 126 passed.
- `node evals/src/cli.ts --fast`: 190 cases, 300 of 300 as expected, 0 faults.
- A temporary probe test of about 150 replies and 23 stored-text cases, and a script on the salon fixture's policy text. Both are deleted; `git status` is clean.

COULD NOT JUDGE
- Whether the forms in N1 and N2 are natural or correct in Arabic, Urdu, Hindi, Bengali or Tagalog: I cannot vouch for the words.
- Whether the full (non-fast) eval runs held-out through the checks and would show N3: not run.
- Mutants: none run.

### Author's response to the narrow review

The first fix did not hold. It was changed as the reviewer proposed,
and what a list of words cannot close is now said in the note instead
of being promised.

| Finding | Response |
| --- | --- |
| N1 | Fixed as proposed: the words are looked for in the whole reply, without the dot under a letter, with one form of the Urdu h and with the Arabic "and" or article before them; the proposed words are added. Each form of the finding is a test. **And said in the note: the list cannot be whole**, so a half in a word it does not hold passes |
| N2 | Fixed for digits: a number does not pass by its unit when its sentence holds another number before a word of a unit of time, however far off, and in a reply a new line ends no sentence. A second part written in words, or in another sentence, is listed under what is let through |
| N3 | Fixed as proposed: in the business's text the half and the second duration bar a number only in its own sentence, and only a number before a unit of time is a second duration. The salon fixture's text is a test, and the full eval run (all 304 cases, three times) passes |
| N4 | Said in the note |

## The second narrow review

The first fix had not held, so the second was checked too, by a third
independent agent with the same limits. It was asked a narrower
question, and the file says so: since the note now states that a list
of words cannot be whole, a new spelling that passes is no longer a
High finding by itself; a High finding is a kind of wrong duration the
note does not describe, a false statement, or a duration broken that
the note says passes. Its report, unedited:

NARROW RE-CHECK of commit 4bbea02 (a half anywhere in the reply, a second duration by sentence)

HIGH CRITERIA
(a) A changed duration passing in a kind the note does not list: none found that is clearly outside the list. One borderline case is M1 below; I rate it Medium because the note's own definition of a sentence covers it.
(b) Note or tests asserting something false: none found. Every U24–U31 row and rule bullet I probed is true of the code.
(c) The fix breaking a duration the note says passes: none found. Full eval: 304 cases x 3, 1962 of 1962 verdicts as expected, 0 faults, "Nothing differed". Unit tests: 127 passed.

MEDIUM
M1. A dot that ends no sentence still splits a compound duration in digits. These pass as 12 hours:
- "12 ساعة... و 45 دقيقة", "12 ساعة… 45 دقيقة", "12 ساعة .. 45 دقيقة" (ellipsis)
- "12 ساعة approx. 45 دقيقة", "12 ساعة و approx. 45 دقيقة", "12 ساعة (approx.) و 45 دقيقة", "12 ساعة e.g. 45 دقيقة" (abbreviation dot between the parts)
- "12 ساعة! و 45 دقيقة"
By the note's rule ("a full stop that is no decimal point") these are two sentences, so they fall under "parts in two sentences" mechanically, but a reader would not take them so, and the N2 response says "fixed for digits".
Change: in `SENTENCE_END`, do not count a dot that is next to another dot, or that is followed by a space and then a lower-case letter or a bare Arabic "و". Add "an abbreviation's dot or an ellipsis between the parts" to "What it lets through". Abbreviations cannot be closed fully.

M2. Stored side: a new line or an abbreviation dot inside one stored duration gives a unit key for a part.
- "Duration: 12 hours\nand 45 minutes" and "12 hours approx. 45 minutes" both let the reply "12 ساعة" pass.
- The right reply "12 ساعة و 45 دقيقة" is held back for the same stored text (one sentence in the reply).
- "12 hours\n45 minutes" gives both keys, which is right for a list and wrong for a wrapped line; the code cannot tell which.
- The note states the newline rule, but its "lets through" list says nothing of a hard-wrapped stored duration.
Change: on the stored side, do not end a sentence at a new line when the next line begins with a lower-case letter or a joining word; or list it.

LOW
L1. Unstated costs of the fraction list. "third" as an ordinal holds back the reply ("the third visit … 12 ساعة", "third-party"). So does "نص" in its sense of "text" ("12 ساعة النص", "نصا"), and "Half-day". The note names only "half price" and the Urdu "besides"; these are the same kind and worth naming.
L2. `NOT_BEFORE_WORD` holds: "halfway", "quarterly", "headquarter", "on behalf", "والربيع", "ونصيحة", "سواء", "ثلاثاء" do not trigger. No over-matching from the prefix or the trailing alef was found.

CHECKS 1–3, AS ASKED
1. All 18 N1 forms and the five N2 digit forms fail with `number-unknown`. The spelt-out "وثلاثين دقيقة" passes, as listed. N3 behaves as the response says: salon text passes "24 ساعة"; "Open 24 hours, 7 days a week." gives neither 24 nor 7; "2 sessions, 45 minutes" and "45 minutes (2 sessions)" pass 45.
2. Held back, correctly: "،", "-", "—", brackets, colon, emoji, bullet, "/", "+", a blank line between, "approx." before both parts, "12.5", "12,5", "12 ساعة.45", and mixed-language pairs. "12 hrs. 45" and glued "و45" give `value-unreadable`. Passing as two sentences, as listed: ";", "؛", "؟", "۔", "।", ".\n", and a numbered list "1. …\n2. …".
3. "3 से 5 दिन", "3-5 दिन", "3 – 5 दिन", "5 दिन", "3 दिन" fail. "12 ساعة" and "12-ساعة" pass (U10's rule). "(12) ساعة", "12، ساعة", "12: ساعة", "12 - ساعة", "+12", "12 ساعة 45", "45 أو 12 ساعة" fail. "~12 ساعة" passes, as noted in the earlier review.

MUTANTS (4, all killed by reply-checks.test.ts)
- fraction judged by sentence in a reply: killed (U24–27)
- `other.unit` sentence rule dropped: killed (U24–27, U30)
- `fractionForm` normalisation dropped: killed (U24–27)
- new line ends a sentence in replies: killed (U24–27)

MORE WORDS FOR THE LIST
"ونصفها", "بنصف", "فنصف" (other Arabic prefixes and suffixes), "أرباع", "halves", "quarters".

WHAT I RAN
- `node evals/src/cli.ts` (52 s) and `pnpm exec vitest run packages/core/src/reply-checks.test.ts`.
- A temporary probe of about 140 replies and stored texts through `checkReply`, now deleted.
- Four mutants, restored. `git status` is clean.

COULD NOT JUDGE
- Whether any word or form in Arabic, Urdu, Hindi, Bengali or Tagalog is natural or correct, including the new list entries (آدھے, आधे, পौन, سওয়া and the rest) and my own probe strings.
- How often a model writes an ellipsis or an abbreviation inside a duration.
- `profile.name` is typed as a non-null string, so a reply is always read as "whole"; I did not test an empty name.

### Author's response to the second narrow review

No High finding. What follows is **checked by the author only**.

| Finding | Response |
| --- | --- |
| M1 | Fixed in part, as proposed: a full stop with another beside it, or followed by a small letter or the Arabic "and", ends no sentence. An abbreviation's stop before a digit or a capital, and "!" inside a duration, still do: said under what is let through |
| M2 | Said under what is let through: a duration wrapped over two lines of the business's text |
| L1 | Said in the note |
| More words | Not added: the list is for a speaker to read (decisions row 60), and the note says it cannot be whole |
