# Design review: a signed-in page asks the API as its document is read (M4 U18d)

Reviewer: an independent subagent that did not write the note, on
2027-01-01, reading a copy of the repository and the two files of the
rough build that was measured; it ran nothing. Its report is below,
unedited. The author's response follows it, and then the narrow
review of the answers.

---

# Review of m4-u18d-early-questions.md (independent, web security)

Summary: 1 High, 6 Medium, 5 Low, 2 Note. Nothing was built or run; React and Next behaviour below is from knowledge of the framework, not from this copy (no node_modules), and is marked where it matters.

## Findings

### K1 - High - Q1, section 6, and the claim "keeps every rule but one line of R6"
**What is wrong.** The design breaks R1 and its net, and says nowhere that it does.
- R1 (m4-u7-sign-in-pages.md:80): addresses are "each written out in one file (`lib/api.ts`)" and "`fetch` appears in that file only". Q1 puts the addresses in a second file and the word `fetch(` in the script's text.
- apps/dashboard/boundary.test.ts:107 fails any file but lib/api.ts whose text matches `fetch(`. It reads text, so a string constant counts.
- If the script's text is put in lib/api.ts instead, boundary.test.ts:158 ("more than one fetch") and :134-135 (no `fetch` outside the exact text `await fetch(path, {`) fail.
- The spike's change to `call` (SPIKE-api.diff.txt, `await (asked ?? fetch(path, {`) also fails :134.

So the build cannot go green without loosening a security net. Section 6 lists changes to R6, J20, P2, H1 only. m4-u18c-first-content.md section 11 ("it keeps every rule of the dashboard but one line of R6") and decisions row 81 give the maintainer that as a reason to accept.

**What would put it right.**
- Name R1 in section 6 and give its new wording.
- Design the net's change: exactly one named file may hold the script's text, its exact text is pinned, and `call` keeps the literal `await fetch(path, {` once.
- Correct section 11 and row 81.

### K2 - Medium - Q6, Q7, Q9, Q11; section 4 rows d and e
**What is wrong.** "Taken once, by the app's first question for that address" is not what the rules enforce. They enforce "by any GET for that address within 10 seconds while still held". Nothing ties the tenant and channel answers to the session answer they were asked beside. Paths where an early answer stays held and is taken later:
- **`/setup`, session answer not 200 and not 401 (R7 "unknown").** `memory.forget` is not called (use-session.ts:62-63), and the setup parts are asked only once somebody is signed in (use-setup.ts:4-6, 108-111). The early tenant and channel answers stay held. "Try again" within 10 seconds gets a fresh session, then the setup parts take answers asked before it. If the cookie changed in between (another tab), tenant A's settings are drawn under person B. Today the tenant is always asked after the session's 200 (P2, m4-u18a:49); the design inverts that order.
- **Q9's fallback.** If a script did run after the page's effects, its session answer is held for 10 seconds. A later re-ask takes an answer older than the event that caused it: W4's recheck (users.tsx:766-769), R8's ask after a 403 (home.tsx:48-50), the name form's `again`. R8 "shows who is signed in now" and W4 "until a new answer says who is" would then be false. "Harmless" in section 1 is not shown.
- **Development.** With the framework's double run of effects, the first `ask` takes the early answer and is dropped by the turn (use-session.ts:47-54); the second asks afresh. Rows d and f do not hold there.

**What would put it right.** Two rules in `call`:
- An address that `call` has been asked for once in this document is never answered early again; record it whether or not an early answer was there.
- The other early answers may be taken only if the session's early answer was taken and was 200. Any session question answered by a fresh request, and any `put` or `keep`, discards everything held.

Then Q9 and row e hold by construction.

### K3 - Medium - Q3, section 1 ("A refusal changes nothing in the API"), row "session expired" missing from section 4
**What is wrong.** A refusal for an ended session clears the cookie: apps/api/src/guard.ts:333-337 sets `set-cookie: clearedCookie` on the 401. On `/setup` with an expired session there are now three such answers where there was one.
- Today the one answer has arrived before the move to `/sign-in`.
- With the design, the tenant and channel requests can still be on their way after the session's 401 has moved the person (use-session.ts:59-61). The forwarder may hold a request up to 30 seconds (server/forward.ts:23).
- If the person signs in before a late 401 arrives, that answer clears the new cookie (same name and path, auth.ts:200-201) and they are signed out at once.

The window is narrow, but it is new, and the note does not treat the expired-cookie case at all.

**What would put it right.**
- The script makes its requests with one abort signal held beside the answers; Q7's emptying aborts them.
- Add the case to section 4 with a test (stand-in API holds the tenant answer, session 401, sign in, release).
- Correct the sentence in section 1.

Otherwise checked for refusals: no counter, lock-out or log by source for a 401 on these routes. The limiter counts only after a session is found (guard.ts:350-354), and the three early requests of a signed-in load are the same three as today against 300 a minute (session-limit.ts).

### K4 - Medium - sections 4 and 5: tests that could not fail, rules without a test
- **Row f ("each address is asked exactly once") passes if the script never runs.** Q2 draws no script when no nonce is found, and Q8 and Q10 fall back silently, so the whole feature can be dead with every functional test green. Only the paint cases would notice, and the users case only "records". Add a positive test per page: the request was made before the app's first chunk ran, or `call` reports that it took an early answer.
- **Row e's test passes without Q7's emptying.** After a normal load every early answer is already taken, so nothing is held at sign-out. The test must first arrange a held, untaken answer (K2's first path).
- **Row d's `pageshow` and 10-second tests have the same problem in a browser.** Only the unit test of `call` with a set clock can fail; say so.
- **"Carries a nonce" should be "carries this answer's nonce, equal to the one in its policy header".**
- **No test is named for:** Q2's "no nonce, no script"; Q7's emptying through each of the three callers of `memory.forget` (home.tsx:40, use-session.ts:35, users.tsx:772); Q9 (after a move by the router the session is asked once, by the app); absence of the script from the not-found and error pages.

### K5 - Medium - section 1, first bullet
**What is wrong.** Section 1 gives the paint figures (2,200 and 2,628 ms) and says only of the slower machine that the content came after 3 seconds. m4-u18c-first-content.md section 11's table says more for the cheaper fix in CI: `/setup` "then 3,020" and `/users` "then 3,013", where "then" is "when the page's own content was there". So in CI too, the setup page's own content arrived after 3,000 ms; the paint figure is of something that is not that content. The note's own "Why" is about what a page shows of a person.

**What would put it right.** State both figures for each page in section 1, and say which one the NFR-P4 case holds.

### K6 - Medium - Q3 and section 1, second bullet
**What is wrong.** The reason given is true as far as it goes: W3 (m4-u18b:59) says no users route is asked for an agent. But W3 also says "this is for the person, not a guard (the API refuses an agent, V16)", and the note does not put the alternatives to the maintainer:
- **(a) Ask the list early on `/users` and accept one 403 for an agent.** The API refuses before any lookup (guard.ts:355-358), so nothing leaks. The cost is one sentence of W3, one journey case, and one counted request. An agent has no link to `/users` (home.tsx:76-80), so it happens only by a typed address. This keeps the measured 2,576 ms.
- **(b) The script reads a clone of the session answer and asks the list only for an owner.** This keeps W3. The cost: the script is no longer input-free, Q5's "unread" goes, and the list waits one round trip.

As written, the page with the least room gets an unmeasured figure and the maintainer is not offered (a).

**What would put it right.** Put both as a decision, with costs.

### K7 - Medium - Q1 "X2 stays as it is"
**What is wrong.** The claim is true of the test's text and misleading about the rule.
- X2 is "ways to put a string into a page as markup, or to run one" (boundary.test.ts:34). Its list (:35-48) has no entry for a script element, so the net is silent only because it does not look.
- The file's header (:3-4) names React's escaping of a text child as the control. A script element's text is the one place that control does not apply.
- After this change, any later `<script>{value}</script>` anywhere passes X2.

**What would put it right.** X2 gains: the text `<script` appears in exactly one named file, whose child is one named constant. The note should say X2 is extended, not unchanged.

### K8 - Low - Q9 and section 1, last bullet ("expected, not shown")
Not verified here; from knowledge of React 19.
- React does not execute a script element it creates on the client (it builds it so the browser treats it as already started), so Q9's expectation is the framework's defined behaviour and can be stated as such, with a test (K4).
- In development it logs an error on every move by the router to `/`, `/setup` or `/users` ("Encountered a script tag while rendering...").
- The browser hides the nonce attribute after parsing, so development hydration is likely to report a mismatch on `nonce`. The usual remedy is `suppressHydrationWarning` on that element.

The tests run the production build only (test/process.ts:71), so neither would be seen there. The note should say what a developer will see.

### K9 - Low - Q8, Q11, row i
**What is wrong.** A failed early request makes `call` ask again at once. Today a failed first request shows the generic sentence and "Try again" (R7, m4-u7:86; use-session.ts:62-63). That is a silent retry the app does not have today, so "Nothing else changes" is not exact. Row i's "the page shows as today" is ambiguous: today a cut first request shows "Try again"; under Q8 it shows the content. Also, a taken 429's `Retry-After` (api.ts:64) is counted from an answer up to 10 seconds old.

**What would put it right.** State the retry as a change to R7 and fix row i's expected result.

### K10 - Low - Q6, Q10 (one body, two readers)
**What is wrong.** Two things are left unsaid.
- `call` reads the body once (api.ts:60). Two readers are excluded only if the entry is removed in the same synchronous step as it is looked up, before any `await`. The spike does this; the note does not say it. A builder who awaits first lets two concurrent calls take one Response: the second `json()` fails and is swallowed (api.ts:60), a 200 becomes status 0 (api.ts:122-124), and the page shows "unknown".
- Q10 checks "a promise" only. The resolved value should be checked as a Response with `bodyUsed` false, else fall back to a request. Otherwise anything that read the body first (an extension, a debugging script) turns a good session into "unknown".

**What would put it right.** Write both into Q6 and Q10.

### K11 - Low - Q5, Q7, row c
**What is wrong.** Row c is sound: a same-origin script can ask `GET /session` itself, and the policy (headers.ts:11-24) admits no other. But Q7 only stops an old answer being taken; it does not remove it. If the app never asks (bundle failed, or K2's paths), the unread session answer with the token stays on the window for the document's life. R6's new line says "until taken".

**What would put it right.** The script, or `call` on its first use, drops everything held once 10 seconds have passed.

### K12 - Low - things a builder would have to guess
- **Which clock.** `Date.now` moves with the system clock; `performance.now` is the monotonic one.
- **Where the `pageshow` emptying is registered.** It must run before use-session.ts:70-76 asks again on the same event.
- **Whether `memory.forget` itself touches the window.** memory.ts:6-7 forbids assignment while rendering.
- **How the nonce is parsed out of the policy.** The value is base64 with `+`, `/`, `=` (headers.ts:8).
- **Where in each page the component sits.** Also that no Suspense boundary or `loading` file may sit above it, or it leaves the first flush.
- **That the script's child must be one string.** An array of children is joined, and warned about.
- **Whether an entry past 10 seconds counts as "asked"** for K2's rule.

### K13 - Note - section 1 fourth bullet, section 6 "H1 unchanged"
"A page's document holds an inline script for the first time" is not exact: the framework's own inline scripts already carry the nonce, which is why H1 has one (serve.ts:68-70). It is the first inline script the app writes. m4-u6-dashboard-skeleton.md:224 ("The policy allows no inline script") and the comment at headers.ts:10 ("No inline script") will read as false beside it; section 6 should reword them. The nonce will also appear as a prop in the framework's serialized page data; this is not an exposure by itself, but worth a line.

### K14 - Note - section 1
Section 1 does not say the gain exists only for a document's load. The first page after signing in is shown by the router (sign-in-form.tsx:33-34), as is every move by a link; these stay as slow as today. Q9 implies it; section 1 should say it.

## Checked and found sound

- **Nonce and policy.** The server puts the policy on the request (serve.ts:68-70); a nonce'd inline script runs under `'strict-dynamic'`; its requests fall under `connect-src 'self'` (headers.ts:19). Section 11 records that the spike ran under the policy.
- **`call` as the single place.** Every reader (`withSession`, `shaped`) goes through it (api.ts:116-131, 387-405). Status, body and `retry-after` are read from the Response alone, so an early Response reads the same.
- **Sign-out then sign-in in one tab.** All three exits call `memory.forget` (home.tsx:40, use-session.ts:35, users.tsx:772), and the client-side move runs no script (K8). Sound once K2 and K4 are fixed.
- **Owner demoted between the early ask and use.** `/users` asks only the session early; the list is asked afresh and refused by the API as today (guard.ts:355-358).
- **The settings form's base (P6, P4a; m4-u18a:51-54).** No rule compares a version. An early tenant answer is at most a few seconds older than today's, and the turns are per mounted part (use-setup.ts:55-69).
- **Cross-site navigation and speculative loads.** The cookie is `SameSite=Lax` (auth.ts:201). The requests are the same three GETs the app makes today, and change nothing. A prerendered document runs the app as well as the script.
- **Row a (no input in the script), row h, and the forwarder's limits** (64 at once, forward.ts:23).
- **DOM clobbering.** An element named like the property is not an object holding promises; Q10 covers it, with K10's addition.

## Not checked

- The built markup: the real order of the inline script against the framework's head scripts and preloads, and that it is in the first flush. No build was run.
- React 19 and Next 16 sources (K8 is from memory).
- Whether the requirements name the users page among the main screens.
- What exactly the NFR-P4 case measures, in apps/dashboard/browser/pages.browser.test.ts.
- The journeys' request-counting cases.
- Browsers other than Chromium.
- The threat model file.
- m4-u18a beyond P2 to P6 and T7; m4-u18b beyond W3 and W4.

---

## Author's response

Each finding is answered in the note's own section 8. One was High
(K1); it was accepted, and the note, the measurement's section 11 and
decisions row 81 are corrected. K2, K3 and K6 change the design
itself. A narrow review of the answers to K1, K2 and K3 follows.
