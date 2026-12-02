# Gate 4 review: a key given twice in a fixed-texts file (#334)

Date: 2026-12-02. Reviewed: pull request #373 as first committed. The
reviewer was an independent agent that wrote none of it, working in a
copy of the repository with no network. The report is below as it was
returned, unedited. The author's response follows it.

## The report

GATE 4 REVIEW, #334 (HEAD 474e604). No High findings.

FINDINGS

R1 (Medium, docs accuracy). The new glossary sentence overstates: "it is the first part of the session's first outbound message, whatever that message is (M3 unit U8)". docs/design/notes/m3-u8-fixed-texts.md says otherwise in three rows:
- D7: for a staff member's own message "M4 ... must decide".
- D8: a message with no session is "not this rule"; a template carries the disclosure in its own approved wording.
- D2a/D3: after a failed or unknown send, the next message carries it, so it is not always the first and a customer can be told twice.
Change: "it is put before the first message of a session that has not yet been told (M3 unit U8, section 4); a staff member's message is for M4 to decide".

R2 (Low, not covered). Other person-edited JSON readers still silently keep the last of two keys:
- `readModelPrices` (packages/core/src/trace.ts:92, `PSA_MODEL_PRICES`): two prices for one model.
- `readStandInScript` (packages/ai/src/standin.ts:109).
- Eval case and version files (evals/src/case.ts:180, 449, 572).
The json-keys.ts header says "two prices", which reads as if prices were covered; the profile's are, the model prices are not. STATUS's "the two now share the check" is accurate (profile.ts and texts.ts both import it). Change: either add the check to `readModelPrices` or list these as open in STATUS.

R3 (Low). docs/requirements/risks.md:17 still says "drop-off after the disclosure message", wording the glossary now disowns.

COULD NOT FAULT

1. `keyGivenTwice`: no false positive and no miss.
- 28 valid hand cases passed: `"a\\"`, `"a\"b"`, values holding `":` text, unicode-escaped keys, newline/tab/CR before the colon, empty key (also nested), arrays of objects, `__proto__` (an own property, counted), `constructor`, numeric-like keys, raw U+2028, top-level scalars.
- 15 duplicate cases all caught, including escape-equivalent keys (`a`, `\/`, surrogate escapes), a dropped duplicate holding a nested object, and a double `__proto__`.
- Fuzz: 200,000 random documents with tricky strings, 0 false positives, 0 misses.
- Faults cannot cancel: written count is at least the parsed count, and equal only when nothing was dropped. A string value followed by a colon cannot occur in valid JSON, and invalid JSON returns before the check.
- Timing is linear: 629 KB in 32 ms, 2 MB of whitespace in 4 ms.

2. The move: `keysIn`, `keysWritten` and the regex `/"(?:[^"\\]|\\.)*"/gu` are character-identical to HEAD~1. The call site, message and position in profile.ts are unchanged.

3. Placement in `readFixedTexts`: directly after the parse and before every shape check, so nothing masks it. The message is a constant and repeats no file content; the loader adds only the file name. texts/fixed/1/en.json (the only file) still loads.

4. Tests: the mutant (check removed) fails F1 with "expected 'accepted' to be 'gives a key twice in one object'". The test covers four depths plus an escaped key.

RAN
- `git show HEAD`.
- A node probe importing json-keys.ts (cases, fuzz, timing).
- `pnpm exec vitest run` on profile.test.ts and texts.test.ts: 59 passed.
- One mutant, then restored; texts.test.ts 26 passed after.
- A node load of en.json.
- greps for `JSON.parse` and "disclosure".
`git status` is clean; temp files removed.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Reworded as proposed |
| R2 | Low | The model's price list is read with the check too, with a test: two prices for one model are refused. The scripted stand-in's file and the eval cases' files are listed in STATUS as not covered |
| R3 | Low | Reworded |
