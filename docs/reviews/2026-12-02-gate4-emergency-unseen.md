# Gate 4 review: an emergency phrase parted by an unseen character (#341)

Date: 2026-12-02. Reviewed: pull request #374 as first committed. The
reviewer was an independent agent that wrote none of it, working in a
copy of the repository with no network. In the report, `<X>` and
`<200D>` stand for the character of that code point. The pattern it
proposes under R1 holds two characters that show as blanks, written
as themselves: the blank Braille pattern and the object replacement
character. It is below as it was returned, unedited.
The author's response follows it.

## The report

GATE 4 REVIEW — findEmergency (#341), commit 40c5aac. No High findings. Two Medium, three Low.

R1 (Medium) — the fix covers only category Cf, but plainText removes more, and those characters between two words are still missed.
- Evidence: `he is not<X>breathing` is not found (folds to "notbreathing") for X = U+FE0F, U+FE00, U+E0100, U+034F, U+115F, U+1160, U+3164, U+FFA0, U+17B4/17B5, U+180B/180F, U+0000, U+0007, U+001B, U+007F, U+2800, U+FFFC, U+E000, and tatweel U+0640. The Urdu equivalent (`دل<X>کا<X>دورہ`) is missed too.
- Most realistic: U+FFFC (pasted inline object), U+3164 (Hangul filler used as an invisible blank), stray control characters.
- Not a regression: all were missed before.
- Change: widen UNSEEN to everything plainText strips: `/(?:[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Co}⠀￼]|(?![\n\t])\p{Cc})+/gu`. I tried it: all of the above are found both between words and inside a word, and all 394 tests pass. Tatweel would need adding separately.

R2 (Medium) — the "Not found" sentence in the note and STATUS is incomplete.
- It says only "the same unseen character both between two words and inside one". Two different characters are also not found unless the one between is U+200B/U+FEFF and the one inside is neither.
- Evidence, all not found: `not<200D>brea<200C>thing` (your example), `not<200C>brea<200D>thing`, `not<2060>brea<00AD>thing`, `not<200E>brea<200D>thing`, `not<FEFF>brea<200B>thing`, `severe<200D>allergic reac<200D>tion`.
- Change: reword to "any unseen character between two words together with one inside a word, unless the one between is a zero-width space/BOM and the one inside is not", and add a test for the two-joiner case.

R3 (Low) — new false alarms exist but look unrealistic.
- The "each made a space" reading cuts at a joiner, so a word's tail or head can stand as a phrase word.
- Evidence, found now and not before: `mohi<ZWNJ>not breathing` gives en; `گل<ZWNJ>دل کا دورہ` gives ur (I cannot say whether that is a real word).
- No natural example found. Phrases are two or more words, or eight or more letters, so one needs a compound whose joiner-separated half begins or ends a listed phrase.
- Side effect in the good direction: `بے<ZWNJ>ہوش ہے` is now found.

R4 (Low) — "read three times" is loose: readings are de-duplicated, so text with only joiners is read twice.

R5 (Low, pre-existing) — a format character that is not default-ignorable, inside a word, is missed in every reading: U+FFF9–FFFB (invisible), and the visible U+0600, U+06DD, U+070F, U+08E2, U+110BD. Between words they are found.

Could not fault:
- Nothing found before is lost: the first reading is the unchanged text, and dropping it fails two tests.
- All claimed cases are found, plus U+180E, U+2061–2064, U+206A/206F, tag characters, U+061C, U+1D173, between words and inside. Zs spaces, U+2028/2029, U+0085, tab and U+FFFD act as spaces.
- The slice happens before the readings, so the bound holds. Timings: 20,000 characters 2.5–12 ms; 1M ZWJ 5 ms.
- The `g` regexes are used only with `replace`; the finders have no `g`. The UNSEEN in texts.ts is a separate constant.
- Both requested mutants (drop second reading, drop third) fail the #341 test.

Ran: `git show HEAD`; node probes of ~65 code points across five positions, mixed cases, false-alarm candidates and timing; vitest on emergency.test.ts (394 pass); three mutants and the R1 candidate, each restored. `git status` is clean and the probe files are removed.

Could not judge: whether any Arabic, Urdu, Hindi, Bengali or Tagalog word naturally gives an R3 false alarm, or the correctness of those lists. A phrase straddling the 10,000 cut in a long batch is missed, as before; out of scope.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed as proposed: "unseen" is now everything the folding takes out that shows as nothing, and ten more characters are in the test. The Arabic lengthening stroke between two words is still not found: said in the note |
| R2 | Medium | Reworded in the note and in STATUS; tests for two different joiners and for the two spaces |
| R3 | Low | Said in the note as a false alarm the change adds |
| R4 | Low | "Up to three times" |
| R5 | Low | Said in the note |
