# Gate 4 review: a signed-in page asks the API as its document is read (#471)

Reviewer: an independent subagent that did not write the change, on
2027-01-01, in a copy of the repository as first pushed; it ran the
dashboard's unit tests and 45 mutants, and read the browser tests and
`app.test.ts` without running them. Its report is below, unedited.
The author's response follows it.

---

# Gate 4 review: M4 U18d, a signed-in page asks the API as soon as its document is read

Summary: 2 High, 3 Medium, 6 Low, 5 Note. Both High findings are tests that cannot pass as written; I found them by reading and counting, not by running (the browser tests and app.test.ts may not be run here). I found no High in the runtime code: no path takes an answer that Q6 forbids.

## Findings

### N1 (High) apps/dashboard/browser/users.browser.test.ts:238-246: the mocked W3 case still expects no request for the list, which the change now makes
- What is wrong: the case "W3: for an agent no route of the users is asked ..." loads `/users` from the real dashboard process (`open`, line 157, `page.goto(.../users, { waitUntil: "networkidle" })`). It records every `**/api/v1/**` request in `calls`, then expects `calls` to equal `["GET /api/v1/session"]`. The document now carries the script, which asks `GET /api/v1/users` whatever the role. The assertion cannot hold.
- How I know: read `open` (lines 101-159) and the case. The file is not in the change's list and has no mention of m4-u18d. Not run.
- Wider risk: the three mocked suites (users.browser, setup.browser, pages.browser) were not touched. Their stand-in counters (`lists += 1`, `answers.shift()`) are now also consumed by the script's requests when the session is not a 200 or the person is an agent. I did not walk every case.
- Fix: change line 246 to expect the session and the list, as users-journey line 128 does, and rename the case to W3's new wording. Run all three mocked suites and correct any case whose sequence shifts.

### N2 (High) apps/dashboard/app.test.ts:90: an assertion that cannot be true beside line 86
- What is wrong: line 86 requires the document to hold the whole script once. Line 90 then requires `sent.text.split(EARLY_PROPERTY)` to have length 3, which means two occurrences. One copy of the script holds `__psaEarly` three times (the assignment, the timer's check, the delete). So the length is at least 4, and 7 with the framework's data copy that the comment describes.
- How I know: counted with node on the script's text: "occurrences in one copy: 3". Not run (needs a build).
- Fix: drop line 90 (line 91-93 already counts the copies by `(function(w,p)`), or expect 7 and say why.

### N3 (Medium) apps/dashboard/lib/api.test.ts, "never for a request that changes something, even at an address that is held ...": passes with the method check removed
- What is wrong: the case makes its POST and PUT calls before any session was taken. Q6 (2) refuses them anyway, so the case never reaches Q6 (4).
- How I know: mutants A1 (`options.body === undefined ? await takeEarly`) and A1b (`true ? await takeEarly`) in lib/api.ts both survive: 130 of 130 pass.
- Why not High: nothing wrong ships today; the rule is held by the code and by no test.
- Fix: take the session first (`readSession()`, a 200), then make the calls. Add a bodyless POST at a held address, and `inviteUser` (POST `/api/v1/users`) with the list held. Assert the changing calls did not mark their addresses as asked.

### N4 (Medium) apps/dashboard/boundary.test.ts:127: the fetch net misses a `fetch` that follows `//` on its line
- What is wrong: `rest.replace(/\/\/.*$/gm, "")` cuts from the first `//`, including one inside a string. Anything after a URL or `"//"` on the same line is unseen. The old `fetch(` rule over the whole text caught this.
- How I know: mutant B5, `export const g = (x: string) => ["https://x", fetch(x)];` appended to components/heading.tsx, survives (115 of 115). Mutant B2c, `export const u = ["http://x", fetch];` in lib/early.ts, also survives.
- Fix: test both, the old `/\bfetch\s*\(/` on the raw text and the new word rule; or strip only comments that start a line or follow whitespace. Add both mutants as cases.

### N5 (Medium) apps/dashboard/components/use-session.ts:74 and :87: the `dropEarly()` in `pageshow` and in `put` has no test
- What is wrong: the note's section 4 d and section 5 say each of Q7's ways of throwing away is held by a unit test. Two of the five are not.
- How I know: mutants X2 (pageshow) and X3 (put) survive the lib and components unit tests (284 of 284). The browser tests have no case for them: the mocked `pageshow` cases run with nothing held.
- Effect today: none. After `pageshow` the next `ask()` reaches `takeEarly(SESSION)` with the address already asked, which drops everything (Q6, 3). `put` is used only on `/`, whose script asks only the session.
- Fix: add a test for each, or remove the claim from section 4 d and say in STATUS.md that these two are untested and redundant today.

### N6 (Low) apps/dashboard/lib/early.test.ts:193 and :328: two cases cannot fail for what they name
- "(1) the entry is gone in the same step ...": mutant M10 (no `delete answers[path]`) survives; the `asked` set already refuses the second question.
- "closes what a 200 had opened ...": mutant M12 (`dropEarly` does not reset `open`) survives; the identity check `open === early` refuses the new object.
- Mutants M13 (`dropEarly` does not reset `taking`) and M5 (no `page()[EARLY_PROPERTY] === taking` in `settledEarly`) also survive. I think all four are equivalent in effect, each covered by a second guard.
- Fix: assert the state directly (the entry is absent from the property after the first take; re-put the same object after `dropEarly` and expect "none"), or rename the cases.

### N7 (Low) apps/dashboard/boundary.test.ts:73-80: the script-element net reads JSX text only
- How I know: three mutants survive. B6: `createElement("script", null, v)` in a component. B6b: `const Tag = "script"; <Tag>{v}</Tag>`. B8: a local `earlyScript` with another body in components/early.tsx.
- Bound: such a script has no nonce unless it reads the header, so the policy blocks it; app.test.ts holds the document's script byte for byte.
- Fix: add `createElement` and `"script"` or `'script'` outside the named file to the net, and pin the import line of early.tsx.

### N8 (Low) apps/dashboard/lib/early.ts:152: a rejected entry is "failed", where Q10 says only the script's own failure mark is
- Q10: anything other than the script's own mark means the app asks by a request. The code and early.test.ts:269 make a rejected promise Q8's case, with no request.
- The script's own promises never reject (it catches), so this is reachable only with a foreign property.
- Fix: return NONE (and `dropEarly()` for the session) on rejection, or change Q10's words.

### N9 (Low) docs: statements left behind, and one claim not met
- docs/design/notes/m4-u18b-users-screen.md lines 51, 155, 290, 341 still say "no route of the users is asked" for an agent, unqualified. Only the W3 row (line 59) was changed.
- The note's section 4 f says "per page: the property is there, nothing is held, each address asked exactly once". The setup journey does this for `/setup` and `/`. No case does it for `/users` as an owner, so a dead script on `/users` would show only in the paint time.
- T68 and STATUS.md say nothing false that I found. Neither says that `put` and `pageshow` are untested (N5).
- Fix: qualify the four lines; add the `/users` check to users-journey or say it is not done.

### N10 (Low) apps/dashboard/browser/setup-journey.browser.test.ts:345 and :353: `held()` depends on being read within 10 seconds of the script running
- After 10 seconds the script's timer deletes the property, and the case then fails with "no script ran", which is not what happened.
- Fix: read `held()` in the same `waitForFunction` that sees the regions, or accept an absent property only when the count of requests already shows once each.

### N11 (Low) apps/dashboard/lib/api.ts:57-63 with lib/early.ts:100-131: an exception inside `takeEarly` makes `call` answer "no answer" with no request, for every GET
- `takeEarly` runs inside `call`'s `try`. A throw gives NO_ANSWER and no request, which is not Q8's case.
- What can throw: `Object.hasOwn` missing (Safari before 15.4, Chrome before 93); `delete` on a frozen `asked` or `stops` (strict mode); a getter on the property. The second and third need a script of the page's own origin.
- `Object.hasOwn` is already used elsewhere in the app, but there a throw breaks one message, not every GET.
- Fix: wrap the taking in its own `try` whose catch is "none", so the page asks by a request as it does today.

### N12 (Note) boundary.test.ts:127: a false positive waiting to happen
- Outside lib/api.ts only line comments are stripped, so the word `fetch` in a block or doc comment, or in a sentence shown to a person, now fails the net. None exists today (the suite passes).

### N13 (Note) lib/early.ts:166: a 200 that is not a session, or whose body cannot be read, still opens the rest
- This is Q6 (2) as written ("the answer's status"), and api.test.ts states it. It is safe only because no page asks for a part without a session; the next session question drops everything.
- Q7's words "when a session taken from the script is not a 200" do not cover it. Telling `settledEarly` whether a session was read would be stricter.

### N14 (Note) the script: two edges
- If `fetch` throws synchronously on a later address, the property is never set and the earlier request is doubled (ran it: "property set: false"). No worse than today.
- `for (var a in e.stops)` also walks enumerable inherited names. With a polluted `Object.prototype` the timer throws and leaves the property (ran it). Only a same-origin script can do that; `Object.keys` would close it, but changes the pinned text.

### N15 (Note) the people on the slowest lines
- If the app's code runs more than 10 seconds after the document was read, every early request is ended or discarded and asked again. That is Q7 as designed; the note's section 1 does not list it.

### N16 (Note) setup-journey.browser.test.ts:383: the case's name says more than it shows
- "so that a late refusal brings nothing to the browser" is not shown, as section 4 g of the note admits. The case shows the request is ended and the property is gone.

## The six questions, briefly

1. **State walk.** Sound for every case asked. Details:
   - Normal `/setup` load: session taken, `taking` set, 200 sets `open`, tenant and channel taken.
   - 401 and 429: `settledEarly` drops and ends the rest.
   - Failed early session then "Try again": `settledEarly(SESSION, 0)` drops; the retry is a request and the parts are requests. `settledEarly(path, 0)` is right; it does nothing for other addresses.
   - Tenant before session: refused, ended, marked.
   - Two concurrent session calls: the second drops everything, and the first's 200 then opens nothing.
   - A second script's property: never opened (identity).
   - `dropEarly` between take and settle, `put`, `pageshow`: nothing opens afterwards.
   - A taken answer that is not JSON gives `body` undefined and keeps its status; see N13.
   - Stuck state: none found. Module state is per document.
   - No request and no early answer, other than Q8: only N8 and N11.
2. **Script.** Valid as a classic script (parsed and run with node). Details:
   - Without `AbortController` it throws before any request and leaves the page as today.
   - Its `.catch` swallows the abort from its own ending (ran it: the entry resolves to null, no unhandled rejection).
   - Nothing in it comes from a value.
   - A change to an address or the property name fails the exact-text case and the `[<>&']`, `//`, `/*` case.
3. **early.tsx.** Sound. Details:
   - The pattern matches base64 of 16 bytes as server/headers.ts writes it.
   - server/serve.ts:70 overwrites the request's policy header, so a browser cannot choose the nonce.
   - No header means no script.
   - React 19.3.1 writes a script's string child unescaped but for `<script` and `</script` (react-dom-server.node.production.js:334 and :1243).
   - It is first inside `<main>` on the three pages; there is no loading file or boundary above it.
4. **Nets.** See N4, N7, N12. Mutants killed: a second `fetch` in early.ts, changed options, a `<script>` in another component, another or a second child, an added attribute, a second `fetch` in api.ts. `lib/api.ts` still holds `await fetch(path, {` once.
5. **Tests.** Mutation results:
   - 23 mutants of early.ts: 19 killed, 4 survive (N6).
   - 6 of api.ts: 4 killed, 2 survive (N3).
   - memory.forget: killed. use-session: 2 survive (N5).
   - Browser cases read: N1, N2, N10, N16.
6. **Docs.** See N9. Checked and consistent: STATUS.md's newest entry, R1, R6, J10, P2, W3's row, the m4-u6 words and T68.

## What I checked and found sound
- Q6 (1) to (4), Q7's ending of requests, and Q8 in `takeEarly`, `settledEarly`, `dropEarly` and `call`.
- A taken answer is never ended by `dropEarly` or by the script's timer.
- The age check and the clock-ahead check.
- `memory.forget` drops, and is called only from handlers and effects.
- The nonce cannot leave its attribute.
- Every early address is one `lib/api.ts` asks by GET, held by a test.

## What I did not check
- Any browser test or app.test.ts by running; N1, N2, N10 are by reading.
- Every case of the mocked browser suites against the script's extra requests (only W3 and the opener).
- A build, type check, lint or `make check`.
- Behaviour in a real browser: nonce hiding on hydration, that the router does not run the script, that an ended request sets no cookie.
- The paint figures.
- The two design reviews in full; I read the note's answers to them.
- docs/decisions-needed.md rows 81 and 82 beyond a search hit.

## Commands run
- One deviation from the rules: my first baseline run started while another vitest (from /home/claude/polyglot-sales-agent, not mine) was running; I had chained the check and the run in one command. Every later run waited until no vitest was running.
- `timeout 110 pnpm exec vitest run apps/dashboard/lib apps/dashboard/boundary.test.ts`: 8 files, 320 tests passed.
- 29 mutants of lib/early.ts and lib/api.ts, each against lib/early.test.ts and lib/api.test.ts: 23 killed; survivors M5, M10, M12, M13, A1, A1b.
- 3 mutants of lib/memory.ts and components/use-session.ts against the components and lib tests (284 tests): X1 killed; X2, X3 survive.
- 13 mutants against boundary.test.ts (115 tests): 7 killed; survivors B2b (killed instead by the exact-text case in early.test.ts), B2c, B5, B6, B6b, B8.
- Each mutant was restored from a copy and compared with `cmp`; line counts of the five touched files match the start; `.vitest` and my scratch directory are removed.
- `node -e` on the script's text: parses; 3 occurrences of the property; the edge cases in N14 and question 2.
- grep and sed reads of the files named above.

---

## Author's response

Two High findings, both tests. Every fix is **checked by the author
only:** by the dashboard's unit tests, by all 114 browser cases run
locally (the three mocked suites among them, which had not been run
before the first push), and by CI. No second review was asked for:
neither High finding is in what runs, and both are tests that either
pass or do not.

| Id | Severity | Answer |
| --- | --- | --- |
| N1 | High | **Fixed.** The mocked W3 case expects the session and the list, and says why. **The cause was mine:** I had run the three journeys and not the three mocked suites before pushing. CI failed on exactly this case and no other; all three mocked suites now pass locally, 114 cases in all |
| N2 | High | **Fixed before the report came:** the full local check had failed on it, and the assertion was replaced. The reviewer read the copy made before that |
| N3 | Medium | **Fixed.** The case takes the session's 200 first, makes a change with a body and one without at held addresses, and shows that a change does not mark its address |
| N4 | Medium | **Fixed.** A call of `fetch` anywhere in a file's text is caught as before; the script's file may not hold the word at all outside its one request. Both mutants are cases |
| N5 | Medium | **Not tested, and now said** in the design note (section 4, d) and the status page. Both are second guards today, as the reviewer shows |
| N6 | Low | **Fixed.** The two cases assert the state they name: the entry is gone from the window before anything is waited for; the very object a 200 opened, put back after being thrown away, is closed. One more case for throwing away between the taking and the status |
| N7 | Low | **Fixed.** The net also refuses the element made by a call or under another name, and pins the line that brings the constant into the one file |
| N8 | Low | **Fixed.** A rejected entry is nothing to take, and the app asks by a request |
| N9 | Low | **Fixed.** The four lines of the users page's note; the owner's load of `/users` has the same case as `/setup` and `/` |
| N10 | Low | **Kept, and said in the case:** it reads what is held as soon as the page is there, and its message names the ten seconds. The loads take under two seconds |
| N11 | Low | **Fixed, and one more found by its test:** an error in reading or changing what is on the window is "nothing to take", and throwing away, which signing out runs, is not stopped by it either. `dropEarly` had no such guard |
| N12 | Note | **Gone with N4's fix:** outside the script's file the rule is again a call, not the word |
| N13 | Note | **Left as designed, and said** in Q6 (2) |
| N14 | Note | **The second fixed:** the timer walks the object's own names only. The first is left: no worse than today |
| N15 | Note | **Said** in the design note's section 1 |
| N16 | Note | **Fixed.** The case's name says what it shows and what it does not |
