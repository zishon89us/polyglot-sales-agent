# Design review: a number claimed against its item (#361; the reply checks, section 4.7)

Date: 2026-12-01. Reviewed: section 4.7 of
`docs/design/notes/m3-u9-output-checks.md` as first proposed, before
any code: a claim of kind `policy` or `service-detail` would carry a
plain number, whatever word stood after it. The reviewer was an
independent agent that did not write it, reading a copy of the
repository and probing the code as it is. The report is below as it
was returned, unedited. The author's response follows it.

## The report

REVIEW OF 4.7 (docs/design/notes/m3-u9-output-checks.md:297-392)

D1 — High. An amount, percentage, clock time or date written with a marker the data does not know is today a plain number left over (stray=false), so under 4.7 a `policy`/`service-detail` claim would carry it. 4.7 says the opposite ("with [the currency], the line is held back or the amount needs a price claim"; "a line that still holds a currency's sign or name, a %, a month or a word for o'clock ... is still held back"). Probe, current code, no claims, all give `number-unknown` (not `value-unreadable`, not `*-unclaimed`):
- currency: "12 रियाल", "12 রিয়াল", "12 ريالا", "12 ريالًا", "12 ريالين", "12 riyales", "12 س.ر", "45 ر"
- percent: "12 بالمية", "12 بالميه", "12 في المية", "12 پرسنٹ", "12 परसेंट", "12 পার্সেন্ট", "12 porsiento", "12 p.c."
- time: "الساعة 12", "12 الظهر", "12 المساء", "12 مساءا", "12 منتصف الليل", "alas 12", "12 ng tanghali", "12 noon", "12 midnight", "at 12", "12 baje", "12 बजकर", "12 টার"
- date: "on the 12", "12 تاریخ", "12 तारीख", "12 তারিখ", "ika-12", "12 رمضان", "12 محرم", "12 Ramadan" (no Hijri month is in MONTHS)
So with Q ("12 hours") claimed as "12", a reply "12 रियाल" / "الساعة 12" / "12 رمضان" passes; with S claimed "45", "45 ريالا" passes. Today V32 holds these back ("So does 45 with such a marker, though 45 is stored"); 4.7 silently reverses V32. N4 makes it easier: the claim value may carry the unknown word too.
Change: let a claimed plain number pass in the reply only when the word after it (reply side) is in a new closed list of duration/count units in the marker data (hour, minute, day, week, month, year, session, person ... per language), ideally the same unit class as the word after the number in the item. That fails safe, and also closes N18 and N20. If not taken: list this under "What it lets through", delete the two sentences above, amend V32, add cases.

D2 — High (false sentence). "a price or an opening hour is still never a plain number (it is no number in an item's text)" is untrue whenever the item's text writes one without a marker. Probe: "Deposit 50", "50 per visit", "open 9 to 5", "open 9-5", "من 9 الى 5", "9 से 5" all read as left-over numbers. So policy body "Open 9-5 Fridays" + claim (policy, "9, 5") passes "open 9-5", which V35 says always fails, and it is never compared with stored openingHours; "Deposit 50" claimed lets "the haircut is 50" through. Change: say so; add cases; or refuse a plain number whose value equals any stored price in major units or any stored opening/closing hour.

D3 — Medium. Undefined: does a number in the item's text count when the item's reading is stray? "Deposit: 50, in riyals" and "Fee 50, payable in SAR" read `value-unreadable` (line holds an unjoined currency word); "Call 9200 or 01234" likewise (seven digits in pieces). If item numbers on such lines count, a price or a phone piece becomes a claimable plain number. Change: "a number of the item counts only if its line holds no unjoined marker and the item's left-over digits are under seven", with cases.

D4 — Medium. Short codes are claimable: "code 4821", "PIN 482193", "920 001" (one number, 920001), "room 12", "since 2015", "2027" read as left-over numbers under seven digits. If an item holds one, any reply use passes, and a year claimed can be said as a price or count. Whole long numbers are safe (see below). List under "lets through".

D5 — Medium. Several plain numbers in one claim hit the long-number scan: "2015, 2024" and "12, 45, 2015" read as O5/number, so the claim fails though each number is readable. N14 shows only "12, 50 SAR". Add a case and state the limit (or: one plain number per claim).

D6 — Medium, ambiguity. (a) knownNumbers drops numbers with no word after them (reply-checks.ts:1069); 4.7 says "whatever word stands after either" — say whether an item number at the end of a sentence ("Maximum 12.") counts; add a case. (b) "-12" reads as 12, "10-12 hours" as 10 and 12, "1.5 hours" as 1.5: say sign is ignored and a range gives two numbers. (c) No case for a number in a service's or policy's name/title ("Package 3"), for an item holding the same number as amount and as plain number ("50 SAR ... 50 minutes" makes N12 pass), or for a list-numbered policy body ("Step 3: pay" is claimable; "1." "2." are not).

D7 — Low. 4.7 amends 4.3 (rows "One or more detected values"), 4.6 bullet 7 and V32/V35 without saying so; 4.4's last sentence of "What it costs" should point here.

D8 — Low. "Things said about anything" lists only "it costs 45"; add time and date ("come at 12", "on the 12") since those are the customer-harm cases.

COULD NOT FAULT
- N2, N5, N26, N27: "12 ساعة", "١٢ ساعة", "12 घंटे", "12 ঘণ্টা", "12 oras", "12 گھنٹے", "12.0 ساعة" read `number-unknown`, stray=false; "1 2 ساعة" gives two numbers.
- N12/N13: "50 SAR" and "17:00" are taken as values in Q. N14: "12, 50 SAR" reads as amount plus one clean number. N19: "45 SAR" is an amount. N21: "12k" is stray.
- N25 and N11 match today: reply "hello" with (policy, Q, "50 SAR") passes; "50 SAR and 50 SAR" with one claim passes.
- N6: today (policy, Q, "12 hours") gives `claim-failed` in English, so the rule has an immediate effect without a prompt change; the prompt paragraph is accurate (rule 2, prompts/reply/1/prompt.md: amount, percentage, clock time, date only; "value exactly as you wrote it", which N4 serves).
- Whole phone numbers and IBAN-like runs in an item are taken as contacts ("Call 920001234", "Call 9200 01234", "0555 123" give O5/number), so not claimable; the business name is not an item.
- Known markers still hold: "12 ريالات", "12 ریال", "12 रुपये", "12 टाका"-class, "12 فيصد", "12 बजे", "12 بجے", "12 hrs", "12h", "on 12th", "12 Mayo".

WHAT I RAN
Read the note 101-392, reply-checks.ts 715-1114, markers.ts lists, prompt rule 2. One probe script outside the repo (/tmp/probe361/p.mjs) calling checkReply on about 150 texts with the 4.7 profile; no repo file changed.

COULD NOT JUDGE
Whether the Arabic, Urdu, Hindi, Bengali and Tagalog forms in D1 are what a speaker or the model would actually write; they are my own guesses at spellings and need a speaker. The new rule itself was not run (no code); D1-D5 are inferred from how today's reader classifies the text.

## Author's response

Two High findings, and both are right: the proposed rule would have
let an amount, a time or a date written with a marker the data does
not know through on a claim, and a price or an hour written without a
marker in a policy's text.

**The proposal was withdrawn and replaced** by the reviewer's own
suggestion in D1, taken further: no claim carries a number. A number
left over passes when it stands before a word of the same **unit of
time** (hour, minute, day, week, month, year; a closed list by
language in the marker data) as the same number does in the
business's texts. Section 4.7 is rewritten to that. **The rewritten
section was not reviewed again before its code**; the code's review
reads the two together.

| Finding | Severity | Response |
| --- | --- | --- |
| D1 | High | Accepted; the rule is replaced. A number passes only before a listed word of a unit of time, and only when the business's text holds the same number before a word of the same unit |
| D2 | High | Gone with the claim: no number of an item's text is carried by a claim |
| D3 | Medium | Gone with the claim. The numbers of the business's texts are read as section 4.4 already reads them |
| D4 | Medium | Gone with the claim |
| D5 | Medium | Gone with the claim |
| D6 | Medium | (a) As in 4.4: a number counts only with a word after it. (b), (c): cases added where they still apply |
| D7 | Low | The section says what of 4.3, 4.4 and 4.6 it changes |
| D8 | Low | Gone with the claim |
