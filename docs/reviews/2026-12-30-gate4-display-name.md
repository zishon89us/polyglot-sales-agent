# Gate 4 review: a staff user's display name (#461)

Reviewer: an independent subagent that did not write the change, on
2026-12-30, in a copy of the repository; it ran the test files of the
change, four mutants, and the rule on inputs of its own. Its report is
below, unedited but for two invisible joiners in its first row, which
are written as their escapes: the documents' check refuses a raw one. The author's response follows it, and then the narrow
review of the High finding's fix.

---

# Gate 4 review: a staff user's display name

**Verdict: not ready to merge. One High finding (K1): the joiner exception lets a name display as the dashboard's own words.** Everything else built here works as the note says: all listed test files pass, all four mutants were caught, and no cross-tenant query touches the new column.

Tests run in `/tmp/review-j`, one vitest at a time: core + db display-name 67/67, `auth.test.ts` 100/100, `users.test.ts` + `inventory.test.ts` 50/50, dashboard `lib` + `components` 216/216. Node is v22.23.5 with Unicode 17.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| K1 | **High** | `packages/core/src/display-name.ts:49-64, 73` | A joiner inside a reserved word passes step 7, and the stored name renders as the interface's own words. The joiner exception allows U+200C/U+200D between any two non-space characters, Latin included, and the reserved-word comparison is on the string with the joiner still in it. | `displayName("y\u200Dou")` → stored `79 200d 6f 75`. `"yo\u200Cu"` and `"anoth\u200Der user"` are also accepted. `"another\u200C user"` is refused, only because the joiner is beside a space. No row in `display-name.cases.ts` covers this. T67 in `threat-model.md` claims the dashboard's own words "cannot be a name". | Allow a joiner only after a character of a script that needs it (Arabic, Devanagari, Bengali and the like, by `\p{Script_Extensions=…}`), and/or strip joiners before the reserved-word comparison. Add refused cases `y\u200Dou` and `anoth\u200Der user`. |
| K2 | Medium | `display-name.ts:73` | Step 7 is an exact match after lowercasing, so cross-script look-alikes and near forms of the reserved words pass. By the letter of the High definition the Cyrillic case also "shows as the interface's own words"; I rate it Medium because the note claims only NFKC folding, but the maintainer may read it as High. | Accepted: `"y\u043Eu"` (Cyrillic o), `"you\u0301"` (→ `yoú`), `"You!"`, `"(you)"`, `"you."`. | At least compare with marks and punctuation stripped. For confusables, either refuse mixed-script names or state the residual in T67. |
| K3 | Medium | `display-name.ts:32, 68-72` | A name can be nearly blank or padded with visible blanks. U+2800 (braille blank) is neither White_Space nor default-ignorable, so it is not collapsed, trimmed or refused, and one tiny modifier letter satisfies `\p{L}`. Step 2's stated purpose is that a name must not blank its line. | Accepted: `"\u02BC" + "\u2800"×59` (one apostrophe-like letter and 59 blanks), `"\u2800\u2800Sara"` (leading blanks kept), `"a\u{1D159}"`, `"a\u{16FE4}"`. | Refuse U+2800, U+1D159, U+16FE4 and similar blank symbols explicitly. Consider requiring a letter of `\p{Lu}\p{Ll}\p{Lt}\p{Lo}`, since `\p{Lm}` alone is not a name. |
| K4 | Medium | `display-name.ts` (no step) | Combining marks are unlimited and may lead the name. A stack of marks overflows into neighbouring rows; a leading mark attaches to whatever the interface prints before the name. | Accepted: `"a" + "\u0301"×59` (stored as `á` + 58 marks), `"S" + (U+0489 U+0308 U+0336)×19`, `"a\u20DD"`. `"\u0301Sara"` is stored starting with U+0301. `"\u00A8b"` becomes space + U+0308 under NFKC, the space is trimmed, and `308 62` is stored. | Refuse a name whose first code point is `\p{M}`; cap consecutive `\p{M}` (about 4); refuse `\p{Me}`. Add cases. |
| K5 | Medium | `apps/api/src/auth.test.ts`, test "the sixth change in 24 hours is 429 … a day after the first it is taken again" | The title claims something the body never checks: it ends after the 429 and the count of five. The claim is true and is tested at the database (`packages/db/test/display-name.test.ts`, the `at(24 * HOUR)` step), so the code is right; the API test's name overstates. | Read the test body in the diff. | Add the step (move the clock 24 h, expect 200) or shorten the title. |
| K6 | Medium | note section 7 against the tests present | Three tests the note lists are absent and the status paragraph does not say so. (a) N5/N6: "over every route of the inventory that an agent may call, no answer holds another user's address" — `inventory.test.ts` gained only the route and two counts. (b) "a name refused by the API, and one refused by the table, is in no line the API logs" — no assertion on `lines` in either name `describe`. (c) "Migration: up, down and up again with named users" — `migrate.test.ts` round-trips an empty schema only; nothing does it with a name stored. | grep of `apps/api/src/inventory.test.ts`, `auth.test.ts`, `packages/db/test/*`. | Write (a) and (b) now; they are cheap. For (c), add a named row to a down/up case as `address-rule.test.ts` does, or mark each as deferred in the note and STATUS. |
| K7 | Low | `docs/design/threat-model.md:190` (T67, mitigation column) | "An owner is answered who a holder or a sender is, by identifier, beside the name" is in the present tense and is not built. Only the tests column says "with units U13 and U14". | Read the row. | Say "will be, with U13 and U14" in the mitigation column. |
| K8 | Low | `docs/design/openapi.yaml` `TokenPasswordName.display_name`, `DisplayNameChange.display_name` | `maxLength: 60` and `minLength: 1` describe the stored name, not the request. The API accepts a longer typed value that normalises to 60 or fewer (many spaces), and answers 422, not a schema refusal, for `""`. A client validating against the file would refuse input the API takes. | `displayName("  Sara   Khan ")` is accepted; padding it past 60 is too. | Drop `maxLength` from the request schemas or state it applies after normalisation; keep it on `User.display_name`. |
| K9 | Low | `apps/dashboard/lib/messages.ts` `NAME_REFUSED`; `apps/api/src/auth.ts` `DISPLAY_NAME` | The page's sentence gives three reasons (length, a letter, "@"). A name refused for an emoji with a variation selector (`"Sara ❤️"`), a pasted invisible character, or "You" gets a sentence that does not explain it. | `displayName("Sara \u2764\uFE0F")` is refused; `"Sara 😀"` is accepted, which is inconsistent to a user. | Add "or symbols" or similar; or strip variation selectors instead of refusing. |
| K10 | Low | `display-name.ts:49` | A joiner between Latin letters or digits makes a second, invisibly different name (`"Sa\u200Dra"`, `"1\u200C2a"`). N8 already allows identical names, so this is no new impersonation, but each toggle is a "change" that looks like none. | Both accepted. | Fixed by K1's script restriction. |
| K11 | Low | `apps/api/src/auth.ts` PUT handler, `no-such-user` | Answers 401 without clearing the cookie. Reachable only in the race between the guard's session read and the row lock (a removal ends sessions), so the next request clears it. | Read the handler. | None needed; a comment would do. |
| K12 | Low | `packages/db/src/signin.ts` `useLink` | Exported and takes an unvalidated `displayName`. A name the table refuses raises 23514, which the catch rethrows: the transaction rolls back, the link is not burned, the API would answer 5xx. Unreachable through the API, since the table refuses less than the rule. | Read the catch: only 23505 on the one-address constraint is handled. | None required. |
| K13 | Low | `display-name.ts` | U+FFFC (object replacement), U+FFFD and U+2FF0 are accepted beside a letter. Harmless but not name characters. | `"a\uFFFCb"` accepted. | Optional: refuse U+FFFC. |

## Mutants tried

All four were caught; each file was restored with `git checkout --`, and `git status` is clean. No `.vitest` directory exists; `/tmp/review-scratch-j` is deleted.

| Mutant | Caught by |
| --- | --- |
| Name checked after the password hash (`auth.ts`, block moved to just before `useLink`) | `auth.test.ts` "a name that cannot be one is 422 … no password is hashed" (1 failed) |
| Unchanged shortcut removed (`people.ts`) | db "the name they have writes nothing" and "five changes in 24 hours"; API "the name they have, sent again, writes nothing" |
| `FORBIDDEN` without `Default_Ignorable_Code_Point` | core "a blank letter alone", "a blank letter beside a name", "a variation selector" |
| `GRANT SELECT (display_name) … TO psa_cross` appended to 0029 up | db "the role that reads across tenants cannot read a name" |

Not caught by anything: moving the name check after `findLink` but before the hash. The tests assert on hashes only, not on database reads. This is harmless: the answer would differ only for an invalid link.

## Checked and found sound

- **Rule order (Q1).** NFKC runs first. Fullwidth and small "@" are refused. U+FDFA expands to 18 code points and the length is counted after: three are accepted (54), four refused. NBSP, ideographic and Ogham spaces become U+0020 and are trimmed. Joiners at an end, beside any white space, or doubled are refused. A lone combining mark, emoji only, digits only, PUA, lone surrogate, tag, unassigned U+0378, all bidi controls, ALM, BOM, SHY, WJ, CGJ, the Hangul fillers (U+3164, U+FFA0, U+115F), MVS and NUL are refused. The reserved words are refused in capitals, fullwidth, and with NBSP or double spaces. `<b>Sara</b>` is accepted as text, as the note says.
- **Table check (Q2).** The `U&'…'` class works: the db test shows tab, newline, U+0085, U+2028, U+202E and U+2066 refused with `users_display_name_shape`. Every accepted case is stored through `changeOwnName` as `psa_app`. By construction the rule's output cannot contain anything the check refuses: Cc, Cf, Zl, Zp are refused and white space is collapsed to single U+0020. The `LIKE` patterns are constants, so `%`, `_` and `\` in a name are inert. The down step is valid; the revoke is redundant with the column drop, not wrong.
- **Cross-tenant role (Q5).** No `SELECT *`, `u.*` or `RETURNING *` anywhere in `packages/db/src`. The two queries on `users` through the cross handle (`signin.ts:68` `findUserByAddress`; `staff.ts:145`) name only `tenant_id, id, email, removed_at, has_password`, all granted. `isolation.test.ts:567` pins the app role's column list with `display_name` in it. No trigger fires on `UPDATE OF display_name`.
- **`confirm(kind)` (Q3).** The order is fields → token form → password form → name → `findLink` → hash → `useLink`. A bad name costs no database read. 422 for a bad name with an invalid link reveals nothing about the link. The `name as string` cast is guarded by the preceding return. A reset with `display_name` is 400 (tested). The 422 body is constant text and never repeats the name.
- **PUT `/session/display-name` (Q4).** `guard.ts:25` treats only GET/HEAD/OPTIONS as safe, so PUT gets the origin and forgery checks (tested 403/401, and the inventory's I8). `fields()` is an exact key match (`user_id`, `id`, `email` extras → 400). The user id comes only from the session. The 200 body reuses the session's csrf and expiry with the normalised name, matching `GET /session`. "Unchanged" answers 200 and is never 429. Locking: one user row `FOR NO KEY UPDATE`, then an audit insert; no second lock, no cycle with `useLink`/`endSession`.
- **`changeOwnName`.** The window `> at − 24h` and `Retry-After` from the oldest entry are right (19 h in the db test; one more at exactly 24 h). Two concurrent requests at the edge give one `changed`, one `limited`. Audit details are `{}`. Another tenant's user and a removed user give `no-such-user`.
- **`TenantUser`.** Every builder goes through `shown()`/`USER`, so invite, role-change and list answers all carry `display_name` (users tests pin the keys).
- **Dashboard (Q6).** The field renders only for an invitation. Its id `field-display_name` matches `fieldId()` in `notice.tsx:24`, so focus lands there. The `display_name` 422 branch precedes the generic one and cannot fire on the reset page, whose API never names that field. `acceptInvitation` has one caller, with three arguments. The session parse at `lib/api.ts:91` destructures and ignores the extra key, so sign-in is not broken.
- **OpenAPI and inventory (Q7).** The new path has `x-role: agent` and `sessionCookie` + `csrfToken` like `changePassword`. `User.display_name` is required and nullable. The counts 33 (one more origin refusal, one more no-session call) and 58 are right.
- **Docs (Q9).** STATUS's entry, `api.md`'s bullet and `data-model.md`'s two rows match the code, apart from K7.

## Not checked

- Browser tests and the build (forbidden); so the journey's new invitation steps and `real.ts` are unverified.
- `migrate.test.ts`, `people.test.ts`, `signin.test.ts`, `isolation.test.ts`, the ops and worker tests (outside the allowed list).
- The down migration, by running it.
- What PostgreSQL writes to its own log on a check violation (the note also leaves this open).
- The sign-in handler's path to `displayName` in source; only its test, which passes with the name.
- An invitation made by `inviteUser` (an agent's) accepted through the API: the tested link is `inviteOwner`'s. Same code path.
- How the stored name renders in mixed right-to-left and left-to-right text: nothing shows a name yet, and the screens that will need `<bdi>` or `dir="auto"`.

---

## Author's response

| Id | Answer |
| --- | --- |
| K1 (High) | **Fixed, both ways proposed.** A joiner is let through only after a character of the Arabic, Devanagari or Bengali script, and the comparison with the dashboard's own words is made without joiners. The review's names are refused cases now. A narrow review of this follows below |
| K2 | Fixed in part: the comparison is made without marks, punctuation and symbols, so "You!", "(you)" and a "you" with an accent are refused. **Not fixed:** a letter of another script that looks like a Latin one. The function's comment, the note and T67 say so |
| K3 | Fixed: U+2800, U+FFFC, U+1D159 and U+16FE4 are refused, and a name needs a letter that is one by itself |
| K4 | Fixed: no mark first, at most four in a row, no enclosing mark. Names with their ordinary marks pass (Arabic with a doubled consonant and its vowel is a case) |
| K5 | Fixed: the test makes the change a day after the first, by the function the route calls, since its session has run out by then |
| K6 | (b) done for the API's refusals. **(a) and (c) are not written,** and the note's section 9 and this response say so: no route an agent may call answers anything of another user yet; the migration is not run down and up with named users |
| K7 | Fixed: "will be", and that it is not built |
| K8 | Fixed: the request schemas give no length; their description says the length is of the stored name |
| K9 | Fixed: the page's sentence names unusual symbols, hidden characters and the page's own words. An emoji with a variation selector is still refused where one without is accepted |
| K10 | Fixed with K1 |
| K11 | A comment |
| K12 | No change |
| K13 | U+FFFC is refused with K3 |

Of the review's "not checked": the sign-in journey was run in a browser
by the author, 21 of 21, with the name refused and then accepted. How a
name renders in text of two directions is for the screens that show
one.

---

# Part B: the narrow review of K1's fix

By a second independent subagent, which ran the corrected rule on
inputs of its own. Unedited. No High finding; its four lesser findings
are not acted on.

# Narrow check of K1 fix (`/tmp/review-k/display-name.ts`)

**K1: fixed.** No High finding. `vitest run display-name.test.ts`: 78/78 pass.

## 1. K1 inputs
All refused: `y\u200Dou`, `yo\u200Cu`, `anoth\u200Der user`, `a removed\u200D user`, `a remov\u200Ced user`, `no\u200Dbody`. A joiner after Latin (`Sa\u200Dra`), a digit (`1\u200C2a`), Cyrillic and Greek is also refused, as are leading, trailing and doubled joiners.

## 2. Can a reserved word still render exactly?
None found.
- **(a) Shared-script character before a joiner.** I ran every code point matching `JOINS` as `"yo" + X + ZWJ + "u"`.
  - Punctuation, symbols and marks (danda U+0964/5, U+060C, U+061F, U+0951/2, U+064B, U+1CD0) are stripped by the comparison and refused.
  - What is accepted keeps a visible extra character: letters, digits (U+0660, U+0966, U+09E6), tatweel U+0640 (stored `79 6f 640 200d 75`), and the modifier letters U+02BC, U+06E5/6, U+08C9, U+0971, U+10EC5.
  - The only invisible `JOINS` character is U+061C, which is refused.
- **(b) Invisibles.** All 29 tried are refused, including U+034F, U+17B4/5, U+115F, U+1160, U+3164, U+2060, U+FE0F, U+E0001, U+180E, U+00AD, U+061C, U+200B, U+200E and U+2800. A scan of all code points as `"yo" + X + "u"` found none stored as `you` in any case.
- **(c) Spaces.** NBSP, U+2009, U+3000, U+202F, U+1680, tab and newline inside "another user" are all refused.
- **(d) Case and width.** `ＹＯＵ`, `ｙｏｕ`, circled and mathematical forms, `yoú`, `You!`, `(you)`, `y.o.u` and `another uſer` are refused. `Yoυ` (Greek) and `yоu` (Cyrillic) are accepted, the stated residual.

## 3. Names that must pass
Accepted:
- `می\u200Cنا`, `علی\u200Cرضا`, and ZWNJ after an Arabic letter that carries a vowel mark
- Bengali `র\u200D্য` (stored `9b0 200d 9cd 9af`)
- Devanagari `क्\u200Dष` and `क्\u200Cष` (joiner after virama U+094D)
- a joiner after Bengali virama U+09CD: `ক্\u200Dত`, `উত্\u200Dপল`

## 4. Marks rule
No ordinary name refused across about 30 tried. That covers Hindi with nukta, vowel sign and anusvara or candrabindu; Bengali য়/ড় (decomposed by NFKC) with o-kar and candrabindu; Arabic with shadda, vowel and dagger alef, including fully vowelled names; decomposed Vietnamese; Thai; and Hebrew. A leading mark is refused.

## New findings
| Id | Severity | What |
| --- | --- | --- |
| N1 | Low | U+02BC (drawn like an apostrophe) is a letter, so it is not stripped: `youʼ` and `nobodyʼ` are accepted while `you'` is refused. It is visible, so not an exact rendering. Same class as the K2 residual, as are `anotheʀ user` and `you1`. |
| N2 | Low | The old Bengali spelling of khanda-ta at the end of a name (`সত্\u200D`, ta + virama + ZWJ) is refused because a joiner may not come last. The modern U+09CE form (`শরৎ`, `উৎপল`) is accepted. This predates the fix. |
| N3 | Low | The cap of four marks is counted after NFKC, so `a` plus five marks passes (the first composes to `á`), while `x` plus five is refused. |
| N4 | Info | Joiners are refused for Sinhala, Malayalam, Kannada, Telugu, Tamil, Gujarati, Gurmukhi and emoji sequences. This is consistent with the three-script rule. |

## Not checked
- Actual font rendering: whether tatweel or a modifier letter between Latin letters is visible in the dashboard's font.
- Cross-script look-alikes beyond the two tried.
- A joiner after an Arabic, Devanagari or Bengali character inside an otherwise Latin non-reserved name (K10's leftover).
- The database check, the API and the dashboard.
- `display-name.cases.ts` by my own loop: my loop read the label instead of the typed value, so I rely on vitest for it.
