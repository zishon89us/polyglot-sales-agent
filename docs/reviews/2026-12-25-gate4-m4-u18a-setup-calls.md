# Gate 4 review: setup page, first slice (calls and sentences), plus one narrow re-check

Work was done only in `/tmp/review-g`. Every mutant was restored and `git status --short` is empty. Baseline: the three dashboard test files pass (137 tests).

## Part A

**Verdict: not ready — one High (G1), three Medium.** The calls, the shape checks and the token handling are sound; the High is the one sentence this slice added that the note did not have.

### Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High | `apps/dashboard/lib/setup-messages.ts:124`, used at `:143` and `:195` | "Some of this was not saved. See each field." says part of the change was stored. On a 422 nothing is. It is also wrong for the hours form, where the note shows the one sentence "once, at the form", not at fields. | `apps/api/src/tenant.ts:62`: "S2: with any problem nothing is saved". `apps/api/src/channel.ts:102`: a 422 on credentials returns before the limit, the check and the store. The tests pin the sentence (`setup-messages.test.ts:86`, `:162`). It was added in 10a, outside the reviewed design. | Say what is true, e.g. "Nothing was saved. See each field marked." for settings and "Nothing was changed. …" for credentials (as T5's other sentences do). Give the hours form wording that does not point at fields. Put the sentence in section 4/5 of the note. |
| G2 | Medium | `apps/dashboard/lib/api.test.ts:240-248`, `:290-399` | No test gives a shape check the nullable or empty values the API really sends. A change that refuses them passes every test, and the page would then show "The service could not answer". | Four mutants survived (60/60 passed): `channelOf` refusing `last_check_result: null`; refusing `token_hint: null`; refusing `last_checked_at: null`; `settingsOf` refusing `business_hours: []`. The fixture `CHANNEL` only ever has `"ok"`, a hint and a time. | Add accepted-200 rows: a channel with result null, each of the four results, hint null, checked-at null; settings with `business_hours: []` and with two template languages; a tenant with `missing: []`. |
| G3 | Medium | `apps/dashboard/lib/setup-messages.test.ts` | Most sentences are not held word for word, so a changed sentence passes. That includes the replacement question (T4), which is the security-relevant one. | Four mutants survived: `time_zone` sentence reworded; `REPLACE_QUESTION` changed to "may still reach someone here"; `ENTERED` changed to "Saved."; the `business_hours` missing sentence reworded. Not asserted at all: `REPLACE_QUESTION`, `ENTERED`, `CHECKED_OK`, `ANSWERING`, `NOT_ANSWERING`, `ONLY_AN_OWNER`, `SAVED`, `NOTHING_CHANGED`, `NO_BUSINESS_ACCOUNT`. Held only by "distinct": 5 of 8 setting sentences and 3 of 6 missing sentences. | Assert each string literally, or hold all of them to the note's text by a test that reads the note. |
| G4 | Medium | `setup-messages.ts:145`, `:197`, `:212`; pinned at `setup-messages.test.ts:119` | A 401 `unauthenticated` (session ended while the page was open) gets "The service could not answer. Try again." The service did answer, and trying again never works. The note names no sentence for it; U7 has `SIGNED_OUT` ("You were signed out. Sign in again."). | `shared()` handles only 403 and 503 `busy`; the test asserts `answer(401)` gives `GENERIC` for all three refusals. | Add 401 to `shared()` with `SIGNED_OUT` and a flag as for `notAnOwner`, or state in the note that the page handles 401 before these functions, and test it. |
| G5 | Low | `apps/dashboard/lib/api.ts:313-331`, `:185-198` | The checks are by type only. A 200 with a whole token in `token_hint` (or in `phone_number_id`) is passed on and would be shown. `last_checked_at` takes any string; an invalid date makes `Intl.DateTimeFormat.format` throw in the page. `weekday` takes any number. | `orNull` accepts any string; the test "were a body ever to hold a token" covers only an extra `access_token` key. The real API sends a four-character hint and `toISOString()`. | Bound the hint (≤ 4 characters), hold identifiers to `/^[0-9]{5,20}$/`, require `last_checked_at` to parse, weekday to be an integer in range. |
| G6 | Low | `api.ts:146`, `:204-206` | A setting present as `null` is refused (status 0). | The API never sends one today: `settingsBody` filters nulls (`tenant.ts:32`). I did not check whether `openapi.yaml` allows null. | Treat null as absent, or note that the check depends on `settingsBody`. |
| G7 | Low | `setup-messages.ts:1-4`, `:165` | The file header says nothing here "builds a sentence from a value an answer gave"; `tooMany` builds one from `Retry-After`. `wait()` is a second copy of the one in `messages.ts`. | `only(\`Too many requests. Try again ${wait(answer)}.\`)`. | Reword the header ("but for the minutes of a wait"); export and reuse `wait`. |
| G8 | Low | `docs/design/notes/m4-u18a-setup-page.md` P1, 10a; STATUS entry (line 1547) | Three statements are untrue of the code. | (1) P1 says every sentence is chosen in `lib/messages.ts`; they are in `lib/setup-messages.ts`. (2) 10a says "One sentence the note did not have"; there are three: also "Nothing was changed." as a constant (P6 only says "the button says so") and "Too many requests. Try again later." when no `Retry-After` comes. (3) 10a "holds every sentence of sections 4 and 5" and STATUS "every sentence the page can say": "Access token ending in", "Last checked", "Closed", the button labels and P6a's empty-week sentence are not in the file. | Correct the three statements. |
| G9 | Low | `setup-messages.test.ts:105` | The mixed case (a known field beside `settings`) asserts only `.fields`, not `.text`. | Reading. | Assert the whole refusal. |
| G10 | Low | `apps/dashboard/boundary.test.ts:96` | The guard matches only `call(` exactly; `call (` or a generic `call<T>(` would escape it. Likely older than this change; with no diff I could not compare with the previous pattern. | Reading the pattern. | `\bcall\s*(<[^>]*>)?\s*\(`. |

### Answers to the questions

1. **Shape checks.** No real answer is refused by the code as shipped.
   - Accepted: `business_hours: []`; `business_account_id`, `token_hint`, `last_checked_at` null; `last_check_result` null and each of the four values; `missing: []`; two template languages.
   - Refused: a setting as `null` (G6), which the API does not send.
   - Nothing unchecked is passed on: no spread of the body, lists are copied, periods are rebuilt, `{connected: false}` is a fresh object.
   - No body can make a check throw: bodies come from `JSON.parse`, arrays are excluded by `isRecord`, and `call` catches fetch, stringify and parse failures.
2. **The token.** It goes only into the PUT's JSON body.
   - It is in no address, header, return value or error, and nothing holds it after the call.
   - `call` is not exported. Every export passes the body through `sessionOf`, `shaped`, or drops it (`.answer`).
   - A 200 echoing the token under an unknown key is dropped (tested). Under `token_hint` or `phone_number_id` it would pass (G5).
   - `Answer.code` and `fields` are unchecked strings from any body, as in U7; they are used to choose a sentence and are never shown.
3. **Sentences.** A script compared all 38 string literals with the note: every one appears word for word. The differences are the three sentences the note lacks (G8) and G1's truth.
   - All handled: the six `missing` codes, eight setting fields, three credential fields, the 409 codes, 403 `csrf-failed` and `forbidden-role`, 503 `busy`, 429.
   - Falling to the generic sentence: `settings` or `credentials` alone, 400 `malformed`, 503 `unavailable`, 404, 413, a "cannot be changed yet" field. That is acceptable for each.
   - 401 also falls to it, and that is not true (G4).
   - A save's 429 says "in a minute"; the session's limit is 300 a minute, so it holds.
4. **`channelSentences`.** All eleven statuses match both tables. "Enter them below." is given exactly for not-verified and verified-with-`rejected`, and never with `unreadable` or "Connected.". `asksToReplace` matches T4, including a trailing newline and a token pasted as the identifier.
5. **Prototype names, duplicates, order, empty.** `Object.hasOwn` is used everywhere; `constructor` and `toString` are tested, `__proto__` is safe by the same reading. Duplicates collapse, order is kept with the unknown sentence last, and an empty list gives an empty list.
6. **The guard.** The pattern differs only in the list of methods. The three new rows fail for the address (PATCH, PUT) and for the method (HEAD); two guard mutants were each caught.
7. **Tests.** See the mutants below: all nine you named are caught; eight of mine survive (G2, G3).
8. **Documents.** See G8. The STATUS claim about the token is true.

### Mutants (one at a time, each restored)

| Mutant | Result | Caught by |
| --- | --- | --- |
| (a) `shaped` passes the raw body | caught, 15 fail | `api.test.ts`, "a 200 that is not the shape expected…" and the value tests |
| (b) `channelOf` takes any result | caught | "…a channel whose result is not one of the four" |
| (c) `settingsOf` spreads its input | caught | "the tenant: its name, pack, state and settings, and nothing else of the body" |
| (d) body also copied into a header | caught | "the five calls…" (and "the seven calls…") |
| (e) "Connected." for verified with `rejected` | caught | "verified true, last result rejected" |
| (f) `in` instead of `Object.hasOwn` in `missingSentences` | caught | "codes the page does not know are one sentence…" |
| (g) `asksToReplace` without the form | caught | "a token pasted as the identifier…" |
| (h) generic when a known field is beside an unknown one | caught | "a key the API does not take…" |
| (i1) "Nothing was stored." in `credentials-rejected` | caught | "each refusal of entering has its sentence…" |
| `in` in `warningSentences` | caught | "the one warning has its sentence…" |
| unknown missing codes swallowed | caught | "codes the page does not know…" |
| guard: no terminator after the address | caught | boundary rows `"/api/v1/session" + x` and `"/api/v1/tenant/" + part` |
| guard: DELETE and HEAD allowed | caught | boundary rows DELETE and HEAD |
| (i2) `time_zone` sentence reworded | **survived** | — |
| (i3) `REPLACE_QUESTION` meaning reversed | **survived** | — |
| (i4) `ENTERED` changed to "Saved." | **survived** | — |
| (i5) `business_hours` missing sentence reworded | **survived** | — |
| `last_check_result: null` refused | **survived** | — |
| `token_hint: null` refused | **survived** | — |
| `last_checked_at: null` refused | **survived** | — |
| `business_hours: []` refused | **survived** | — |

### Not checked

- `docs/design/openapi.yaml` beyond what the test's own pattern reads (nullability, the 200 schemas).
- The period's field names (`weekday`, `opens`, `closes`) against the core's or the database's type.
- Typecheck (does not work in this copy); any browser or page behaviour (none exists).
- The guard's pattern before this change (no diff).
- The U7 note itself, and whether U7's pages handle 401 before `messageFor`.
- `packages/core/src/settings.ts` was read only by its field names and exports.

## Part B

**Verdict: fixed.** The test "P19, through the job…" (`apps/worker/src/email.test.ts:602`) sets the invited user's role to agent in the database, runs the worker's job and asserts the sent email's first line says "invited to work with". W1 now asserts "invited to manage" for an owner. "L1, for an agent…" (`packages/db/test/staff.test.ts:289`) asserts `issueLink` answers `role: "agent"`. `invitationEmail`'s `role` parameter has no default (`apps/worker/src/email.ts:313-318`). Baseline: 101 pass. Mutant 1 (the handler passes `"owner"`): 1 test fails, "P19, through the job…". Mutant 2 (`issueLink` returns `role: "owner" as const`): 2 tests fail, "P19, through the job…" and "L1, for an agent…". Both restored.

## Author's response

G1 was High; a narrow review checked its fix, and its report follows. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed: the settings form's notice is "Nothing was saved. See each field marked."; the credentials form's is "Nothing was changed. See each field marked."; the hours' form, which has no field to mark, has "Nothing was saved." before its one sentence (`hoursRefusal`). The note's sections 4 and 5 have them. |
| G2 | Fixed: a test gives the checks a channel with no business account, no hint, no time and each result and none, and a tenant that lacks nothing with an empty week and two template languages. Author's mutant (a null result refused) fails it. |
| G3 | Fixed both ways: a test reads the file's sentences and holds each to the note's text, and the sentences nothing else read are asserted word for word. Author's mutants i2 and i3 fail. |
| G4 | Fixed: a 401 is "You were signed out. Sign in again." with a flag for the page, for all four refusals. |
| G5 | In part: a hint is four characters, a last check must be a time, a weekday is 1 to 7. An identifier is not held to digits: the API answers whatever the account holds, and the seed's accounts hold a name. Stated in 10a. |
| G6 | Stated in 10a: a null setting is refused, and the API sends none. |
| G7 | Fixed: the header says what is built, and `wait` is the one in `messages.ts`. |
| G8 | Fixed: P1, 10a and STATUS. |
| G9 | Fixed: the whole refusal is asserted. |
| G10 | Fixed: the guard's pattern takes a space or a type before the bracket, with two rows that must fail. |

---

# Narrow review of the G1 fix (422 notices in `setup-messages.ts`)

## Verdict: fixed

All three notices are true of what the API does on a 422, no sentence in `/tmp/review-h/apps/dashboard/lib/setup-messages.ts` still says or implies a partial save, and the tests pin the wording. One Low finding below.

## 1. Are the notices true of the routes?

- **`PATCH /tenant/settings`** (`apps/api/src/tenant.ts`, lines 57-64): the whole body is read by `readSettingsChange` first; if it is not ok the route returns the 422 before `saveSettings` is called. A 422 therefore saves nothing, and a save cannot be partly applied on a 422. "Nothing was saved." is true for both `saveRefusal` and `hoursRefusal`.
- **`PUT /tenant/channel`** (`apps/api/src/channel.ts`, lines 96-103): the 422 is returned straight after `readChannelCredentials`, before `countCheck` (the limit), `checkCredentials` and `storeCredentials`. Nothing is counted, checked or stored. "Nothing was changed." is true.
- **Remaining sentences**: no sentence in the file says or implies part of a change was saved. The three 409 sentences on entering each say "Nothing was changed."; `GENERIC` is "The service could not answer. Try again." and makes no claim about saving.

## 2. What each function returns for a 422

| Case | `saveRefusal` | `hoursRefusal` | `enterRefusal` |
|---|---|---|---|
| (a) only known fields | `NOTHING_SAVED`, each field marked | falls to `saveRefusal` (see finding) | `NOTHING_ENTERED`, each field marked |
| (b) known and unknown | `NOTHING_SAVED`, known field marked, unknown dropped | as (a) | `NOTHING_ENTERED`, known field marked |
| (c) only unknown, or none | `GENERIC`, no fields | `GENERIC`, no fields | `GENERIC`, no fields |
| (d) `business_hours` | alone: `GENERIC`; with a known field: `NOTHING_SAVED`, only the known field marked | "Nothing was saved. " + the hours' sentence, `fields: {}`, whatever else is named | n/a |

- "See each field marked" is only ever returned with at least one entry in `fields` (the `Object.keys(fields).length === 0` guard in both functions).
- The hours' notice points at no field and marks none, as the first review asked.

## 3. Tests and the mutant

- Unmutated: `setup-messages.test.ts` 28 of 28 pass; `api.test.ts` 40 of 40 pass.
- Mutant (`NOTHING_SAVED` back to "Some of this was not saved. See each field."): 2 fail, 26 pass in `setup-messages.test.ts`. The mutant is killed.
  - "a save that is refused (P6, P7) > each setting of the form has its sentence at its field, and the form's own notice says nothing was saved…" (the literal assertion at line 89).
  - "every sentence is the note's (Gate 4, G3) > each sentence in the file is in the design note word for word…".
- I did not re-run `api.test.ts` under the mutant; it does not import this constant as far as I saw.
- Restored with `git checkout`; `git status --short` is empty.

## 4. The note, word for word

All three are in `docs/design/notes/m4-u18a-setup-page.md`:
- "Nothing was saved. See each field marked." is in section 4 (lines 91-92).
- "Nothing was saved." before the hours' sentence is in section 4 (lines 94-95), and the hours' sentence itself is in the table row for `business_hours`.
- "Nothing was changed. See each field marked." is in section 5, row T5 (line 151).
- Section 10a (lines 316-322) records the change and why the old sentence was false.
- The word-for-word test passes and fails under the mutant, which confirms the match mechanically.

## New finding

**Low: `hoursRefusal` can return "See each field marked." for a field the hours' form does not have.** For a 422 that does not name `business_hours` but names a known settings field (for example `["name"]`), `hoursRefusal` falls through to `saveRefusal` and returns `NOTHING_SAVED` with `fields: { name: … }`. The hours' form has no such field to mark, so the notice would point at nothing. The sentence stays true (nothing was saved), and it can only happen if the hours' form sent a key it should not have, which is the case the code elsewhere answers with `GENERIC`. No test covers it: line 115 tests only `["settings"]`. A fix would be for `hoursRefusal` to answer `GENERIC` for any 422 not naming `business_hours`.

## Not checked

- Whether `saveSettings` in the db package is itself atomic on the 200 path; my grep for it found nothing, and it does not bear on the 422 notices.
- The internals of `readSettingsChange` and `readChannelCredentials` (that they have no side effects); I relied on their position in the routes and their names.
- The guard and hooks that run before the handlers (session, CSRF, any session-level rate limit), which might count a request before the 422.
- How the page components use these functions, including whether the hours' form really sends only `business_hours` and whether marked fields are actually rendered.
- Anything else in the first review beyond G1.

## Author's response to the narrow review

| Finding | Answer |
|---|---|
| Low: the hours' form answered with a field it does not have | Fixed as proposed, checked by the author only: a 422 on the hours' form that does not name `business_hours` is the generic sentence, with a test for a field of the other form and for none. |
