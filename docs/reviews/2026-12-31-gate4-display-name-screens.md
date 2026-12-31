# Gate 4 review: a person's own name on the home page and in the list (#463)

Reviewer: an independent subagent that did not write the change, on
2026-12-31, in a copy of the repository; it ran the dashboard's unit
tests and nine mutants, and read the browser cases without running
them. Its report is below, unedited. The author's response follows it.

---

# Gate 4 review: display name on the home page and in the owners' list (m4-u11b, slice 2)

Summary: 0 High, 5 Medium, 9 Low, 3 Note. Nothing High found; D1 and D2 are the nearest (wrong words or a dead end a user can meet, each under an uncommon condition). The browser cases were not run, so every statement about J22 and J10 is from reading.

## Findings

| Id | Severity | Where | What is wrong | How I know | Suggested fix |
| --- | --- | --- | --- | --- | --- |
| D1 | Medium | apps/dashboard/components/name-form.tsx:63-66; apps/dashboard/lib/messages.ts (NAME_TOO_OFTEN) | A 429 from the session's general limit is told as "You have changed your name five times in 24 hours. Try again later." That is false for that person, and "later" hides a short wait. The page cannot tell the two 429s apart. | Read apps/api/src/guard.ts:100-105 and 351-353: the guard's limit (300 per window, session-limit.ts:16) answers with the same `rateLimited()` problem, code "rate-limited", as auth.ts:568 does for N3. `Retry-After` is ignored by the page. | Give the N3 refusal a code of its own at the API, or word one sentence that is true of both ("Too many requests, or five changes of name in 24 hours..."), and use `wait(answer)` for the time. |
| D2 | Medium | name-form.tsx:67-68 | A 403 `csrf-failed` shows "This page was out of date. Try again." but the page does not re-read the session, so the token stays the stale one and every retry is refused until a reload. The page also goes on showing the earlier person's address and name. Sign-out (home.tsx:46-51) and password-form.tsx:48-50 both call `ask()` first, as R8 says. R8's text names only sign-out and the password, so the rule was not widened either. | Read name-form.tsx, home.tsx, password-form.tsx, use-session.ts, R8 in m4-u7. No test covers it. | On 403: `await onSaved()` (the page's `ask`) before showing the message; add the name's change to R8. |
| D3 | Medium | name-form.tsx:38-69; apps/dashboard/components/forms.test.tsx | `save` has no unit test at all. Six mutants applied together passed all 336 unit tests: no double-submit guard, name trimmed before sending, no `form.reset()`, no 401 handling (`ended`), no 422 branch, NAME_SAVED replaced by NAME_TOO_OFTEN with kind "refused". J22 (not run here) would catch the 422, the saved notice and the reset; nothing anywhere covers 401 (R7), 403, 503, no answer, a 200 that is not a session, a double submit, a failed re-read, or a trimmed name (J22 types "Noor  A. Ali", which trimming does not change). | Ran the mutants (command 2 below). | Move the choice of sentence into `messageFor` (a page "name") and test it in messages.test.ts; add a DOM-level test of `save`, or browser cases for 401 and 403. Type a name with spaces at the ends in J22 and assert the request body. |
| D4 | Medium | name-form.tsx:105; forms.test.tsx:47-53, 167-181 | The submit button is never `disabled`, and the form does not use `useForm`. R10 (c) requires a button disabled in the markup and enabled by an effect of the form's own component. Today the form exists only after the script has asked the API (the server sends "Loading."), so the browser cannot submit it itself. But password-form.tsx is in the same position and still follows R10, and the fix planned for #451 is the server sending this page's content: then an enabled `method="post"` form is in server markup and Enter before hydration posts the name to `/`. The R10 test table does not include this form; the Home test checks only button types. A side effect: `button[type="submit"]:not([disabled])` no longer proves readiness on `/`, which is why two browser cases needed a new wait. | Read use-form.ts, sign-in-form.tsx, password-form.tsx, R10, forms.test.tsx. | Use `useForm()` (`disabled={!form.ready}`, the `busy` ref) and add the form to the R10/R11/R9 table, or record the exception in R10 with its reason and its condition. |
| D5 | Medium | apps/dashboard/components/users.test.tsx:160-165; users.tsx:194-200 | The owners'-list test cannot tell whether the name goes through `UntrustedText`. Replacing it with a bare `{user.displayName}` passes every unit test. The name is still escaped, but the `dir="auto"` isolation is lost, and names in Arabic or Urdu sit directly before a Latin address. No browser case shows a name in the users list. | Ran the mutant (command 2). `dangerouslySetInnerHTML` there is caught by 3 list tests and boundary X2 (command 3). | Assert the exact markup: `<span data-fact="name"><span class="untrusted-text" dir="auto">...</span></span>`, as the Home test does. |
| D6 | Low | name-form.tsx:48-53; use-session.ts:44-63 | The 200 already carries the session (note section 4: "so the page has the new name without asking again"), yet the form discards it and re-reads GET /session. If the re-read fails, the page turns into "The service could not answer" with no word that the name was saved; NAME_SAVED is then set while no notice is on the page, and appears without focus after "Try again". If the re-read is 401, the notice is shown and focused on a page already leaving. | Read. | Use the returned session (keep it, set it), or say the save before the re-read and handle a failed re-read. |
| D7 | Low | name-form.tsx:67-68 | No answer, or a 200 that is not a session, says "The service could not answer. Try again." though the name may be stored; the shown name stays the old one. Sign-out has SIGN_OUT_UNSURE for this case. A retry with the same name costs nothing (N3), so harm is small. | Read api.ts:116-125 and the API route. | Re-read the session on status 0, or word it as unsure. |
| D8 | Low | name-form.tsx:59-66; R2 in m4-u7 | The sentence for 422 and 429 is chosen in the component, not in `messageFor`, which R2 says is the one function that chooses. | Read. | As D3. |
| D9 | Low | apps/dashboard/lib/messages.test.ts; messages.ts | "five" and "24 hours" in NAME_TOO_OFTEN are not held to `DISPLAY_NAME_CHANGES_PER_DAY` (packages/core/src/display-name.ts:8), though the file's header says each figure is held to its constant. "another user" in NAME_ASKED is not held to `DISPLAY_NAME_RESERVED`. NAME_SAVED and NAME_TOO_OFTEN appear in no unit test. | grep of messages.test.ts: only NAME_REFUSED and NAME_RULE. | Add the two checks. |
| D10 | Low | messages.ts NAME_ASKED; name-form.tsx:77-79; docs/STATUS.md:1566-1567 | "your colleagues here see you as 'another user'" and "Your colleagues here see you as X" are not yet true: nothing shows a colleague's name to an agent, and the owners' list shows a nameless user by address only, never as "another user". STATUS repeats the sentence, and names the gap only under "Not built". The wording does match DISPLAY_NAME_RESERVED. | Read users.tsx:194-203, display-name.ts:18-23. | Future tense until U13/U14 ("will see"), as NAME_RULE already has. |
| D11 | Low | docs/design/notes/m4-u11b-display-name.md:7-11, 42-45, 62-63, 88 | The note contradicts itself. Its status still says "Not built: the form on the home page and the name in the owners' list (2)", while section 10 says built. Section 1 says "Nothing shows a name yet". Section 3 says the core function serves "the dashboard's own first check", while section 10 says the page "checks nothing itself". Section 4 says the page need not ask again; it does. | Read. | Update the four places. |
| D12 | Low | docs/design/notes/m4-u7-sign-in-pages.md:320-323, R6 (line 85); home.tsx:3-5 | Section 10 of m4-u7 still says the three seconds bound the largest paint "which on both pages is text the server sends"; for `/` that is now false and unbounded. R6 lists what is held in memory and does not list the display name, which `memory.keep(session)` now holds. home.tsx's header comment still says the page "says who is signed in and nothing else". | Read. | Update. |
| D13 | Low | apps/dashboard/browser/journey.browser.test.ts:1040-1049 | The J10 comment says the 6 s bound "only catches a page that never settles". It does not: `settledPaint` (real.ts:232-270) returns the last candidate's start time, even at its 10 s cap. The bound catches a largest paint later than 6 s. Nothing asserts that the recorded element is the content rather than the heading, so the figure can fall back to about 1.2 s unnoticed (the setup page already shows this: STATUS 1697-1699). | Read. | Correct the comment; assert the element is not H1, or log and state it. |
| D14 | Low | journey.browser.test.ts:407-454 (J22) | The title says a refused name "is said at its field", but neither focus nor `role="alert"` is asserted, nor focus on the saved notice. The 429 part is a stub with the general limit's exact body, so it also documents D1. | Read against notice.tsx:247-252. | Assert `document.activeElement` and the role. |
| D15 | Note | docs/STATUS.md:1299-1303 against 1569-1573 | The earlier entry says the largest paint was "about 1.3 seconds on both pages"; the new one says "about 1.2 seconds". The 3,056 ms figure cannot be checked here. The claim that the heading was the largest paint before is plausible: an LCP candidate is one element, and the old content was one short line; the hint and NAME_ASKED wrap to several lines. | Read. | Use one figure. |
| D16 | Note | name-form.tsx:36-43 | The double-submit guard is state, not a ref as in use-form.ts. It holds only because React flushes the update inside the submit event; fragile, and untested (D3). | Read. | The `busy` ref of `useForm` (D4). |
| D17 | Note | notice.tsx:269-276 (not changed here) | A second identical refusal with focus in the field changes nothing in the alert's DOM, so a screen reader may say nothing. Now reachable from this form too. | Read. | Key the notice by `turn`. |

## Answers to the six questions

1. **`save`.** 200: right, apart from D6. 400 and any other 503: the generic sentence, acceptable. 401: goes to sign-in, right, untested. 403: D2. 422: right; what was typed stays. 429: D1. 503 busy: right. No answer and a 200 that is no session: D7. `form.reset()` is right (the field has no default value); `event.currentTarget` is read synchronously, so it is usable. Double submit: D16. The notice outside the form: `aria-describedby="hint-display_name notice"` is valid across the form's edge, and a sign-out message drops the reference because `describedBy` tests the field. The saved notice takes focus to the top of the page, as the note's section 6 intends.
2. **Dashboard rules.** Text only, no storage, the call written out in api.ts, and J20's list updated: sound. R10 (c): D4. R2: D8. R6: D12.
3. **Note's rules.** N4 holds (the form may be left). N5: the list is owner-only (an agent's users page shows no list, the route is an owner's); nothing new reaches an agent. Wording: D10. The 429: D1.
4. **Tests.** D3, D5, D9, D14. Killed mutants: `defaultValue` with the old name (Home N1 and N4 tests), markup from a string in the list (4 tests). A trimmed name inside `changeOwnName` is caught by api.test.ts; inside the form it is not. Nothing in J22 that cannot be true.
5. **J10.** Honest in the main: the title, the comment, STATUS and the J10 row all say recorded and not held, with #451. Misleading in detail: D13, D12, D15.
6. **Docs.** D10, D11, D12. STATUS does not mention that `save` has no unit test, nor the R10 departure.

## What I checked and found sound

- `sessionOf` and `userOf`: a name that is not a string is null; the session stays a session.
- `changeOwnName`: PUT, forgery token, the name as typed, nothing else; `withSession` turns a 200 of the wrong shape into status 0.
- Home page: the name is shown through `UntrustedText`, the field holds no value, `noValidate`, `method="post"`, no `action`, `preventDefault` first, values read from the form.
- The 401 path clears memory before the move.
- "another user" matches `DISPLAY_NAME_RESERVED`; "60 characters" is held to `DISPLAY_NAME_MAX`.
- J22's assertions match the code, including the order of the name and the saved notice.

## What I did not check

- Any browser case (J22, J10, J20, J5), the 3,056 ms figure, or which element is the largest paint.
- `make check`, type check, lint, the API's own tests.
- A real screen reader; styles; the stylesheet's handling of `.untrusted-text`.
- docs/STATUS.md beyond the entries named; openapi.yaml and api.md.

## Commands run

1. `timeout 110 pnpm exec vitest run apps/dashboard/components/forms.test.tsx apps/dashboard/components/users.test.tsx apps/dashboard/lib/api.test.ts apps/dashboard/boundary.test.ts`: 4 files, 229 tests passed (baseline).
2. Seven mutants at once (users.tsx: name without `UntrustedText`; name-form.tsx: the six of D3), then `timeout 110 pnpm exec vitest run apps/dashboard/components apps/dashboard/lib apps/dashboard/boundary.test.ts`: 12 files, 336 tests passed, so all seven survive.
3. Two mutants (users.tsx: name by `dangerouslySetInnerHTML`; name-form.tsx: `defaultValue` of the old name), then the three test files of the components and boundary: 6 tests failed (boundary X2; Home N4 and N1; three list tests), so both are caught.
4. After each mutant run: both files restored from copies and compared with `cmp` (identical); `rm -rf .vitest`.
5. Otherwise only reading: `cat`, `sed -n`, `grep` on the files named above.

---

## Author's response

No High finding. Every fix below is **checked by the author only**: by
the unit tests named, and by the sign-in journey in a browser (22 of
22 after the fixes). No second review was asked for.

| Id | Answer |
| --- | --- |
| D1 | **Fixed.** One sentence that is true of both limits, with the wait the API gave: "Too many requests, or 5 changes of your name in 24 hours. Try again in N minutes." A code of its own at the API would be better and is a change to a reviewed route; not done here |
| D2 | **Fixed.** On a 403 the form asks who is signed in before it says the page was out of date, as the other two calls do. R8 names the change of a name. The browser case gives a 403 in the API's place and counts the question |
| D3 | **Fixed in part.** The sentence for each answer is chosen by `messageFor` (page "name") and tested in `messages.test.ts`: 422, 429 with and without a time, no answer, 403, busy, the rest. The browser case now types a name with spaces at its ends and reads the request's body, and covers 403 and no answer. **Still without a test for this form:** a session that ended (401), which is the other forms' own code, and a double submit, which is `useForm`'s. The repository has no test that runs a component's handlers outside a browser |
| D4 | **Fixed.** The form uses `useForm`: its button is disabled in the markup and enabled by its own effect, and it is a row of the table that holds R10, R11, R9 and R5 for every form |
| D5 | **Fixed.** The list's test holds the exact markup, through the component for untrusted text |
| D6 | **Fixed.** The form takes the session from the change's own answer and asks nobody. The browser case counts that no question was asked |
| D7 | **Fixed.** With no answer the form asks who is signed in, shows what the API holds, and says the name may not have been saved |
| D8 | **Fixed** with D3 |
| D9 | **Fixed.** The figures are held to the core's constants and the words to the reserved ones |
| D10 | **Fixed.** "Will see", in both sentences and in the status page |
| D11 | **Fixed.** The four places of the note |
| D12 | **Fixed.** Section 10 and R6 of the sign-in pages' note; the component's header |
| D13 | **Fixed.** The comment says what the bound holds and that nothing holds which element is measured. Not asserted: on a machine whose fonts make the heading the larger the case would fail for no fault of the page |
| D14 | **Fixed.** Focus and the alert's role on the refusal; focus on the saved notice |
| D15 | **Fixed** in the status page (about 1.3 seconds, as its earlier entry). The test's comment keeps the figure of the run that found it, 1,232 ms, as "about 1.2" |
| D16 | **Fixed** with D4 |
| D17 | **Opened as #465** (`review-finding`); the notice is not changed here |
