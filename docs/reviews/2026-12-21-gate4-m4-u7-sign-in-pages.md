# Gate 4 review: M4 unit U7, the pages for signing in

The report of an independent reviewer (a subagent that did not write the
code, working in a copy with no network), saved as it was handed back.
The author's response follows it.

---

- **Date:** 2026-12-21
- **Commit reviewed:** `7c5ca0d22936dca203ea1f16a3acc00844c6c85d` (HEAD of the copy in `/tmp/review-u7`), diff `b7e5d68..HEAD` without the #405 files.
- **Verdict:** no High finding. Seven Medium (G1 to G7), fourteen Low, seven Notes. No secret leaks through the pages as built, no page shows text from outside the fixed list, and no form can be submitted by the browser itself. The Medium findings are tests or rules that promise more than they hold, and one accessibility defect by design.

## What I ran, with the counts I saw

| Command | Result |
| --- | --- |
| `pnpm -s run typecheck` | exit 0, no output |
| `pnpm exec vitest run apps/dashboard/lib apps/dashboard/components apps/dashboard/boundary.test.ts` | 5 files, 128 tests passed |
| `pnpm exec vitest run apps/dashboard/app.test.ts` | 1 file, 13 passed |
| `PSA_BROWSER=/usr/bin/google-chrome pnpm exec vitest run --config apps/dashboard/browser/vitest.config.ts --reporter=verbose`, once | 2 files, 31 passed (journey 20, pages 11), 70.7 s |
| `pnpm exec vitest list --filesOnly` at the root | 81 files, none `*.browser.test.ts` |
| `pnpm -s run lint` | 563 files, no error, 2 infos; the one shown is in a file outside this diff |
| 49 source mutants against the three no-build test files, last | tables below |

Lines the browser run printed:

- `NFR-P4, worst of five: /sign-in paint 1244 ms (P: Forgot your password?), usable 2726 ms; / paint 1244 ms (H1: Polyglot Sales Agent), usable 3303 ms`
- `axe-core, incomplete: none`
- `sign-ins counted against the browser's source: 17`

PostgreSQL answered on `127.0.0.1:5432`. `git status --short` is empty at the end and nothing I started is still running. **The copy's build is stale now:** the mutants touched `lib/` and `components/` and were restored with `git checkout`, so `app.test.ts` and the browser cases will refuse to run there until a rebuild.

## What I did NOT check

- CI itself, `docker compose`, `make check`, `make build`, the full root test run. Everything about the GitHub runner and Compose is from knowledge.
- Any screen reader, any browser but this Chrome, a phone, a password manager.
- Next.js or React internals. Statements about hydration order and synchronous flushing of clicks are reasoning, marked so.
- The pull request's text (the axe "incomplete" list and the figures the note says are written there).
- The #405 files, and the documents beyond the paragraphs the task named.

---

## Findings

### Medium

**G1 — Medium — A refusal that names the field the person is already in moves focus nowhere, so nothing makes a screen reader say it (reasoning, not tried with one)**
- Evidence: `components/notice.tsx:36-40` focuses the named field. On `/reset`, `/invitation` and `/forgot` the form has one text field, and on `/password` `new_password` is the last one. A person who types and presses Enter is in that field when the 422 comes, so `.focus()` on it is a no-op.
- Section 6 says "No live role in either case: focus is what makes a screen reader say it, once." In this case, the commonest for a field refusal, there is no focus change and no live role. Only `aria-invalid` and `aria-describedby` change on the focused element, which screen readers do not reliably announce.
- J1 asserts `activeElement.id === "field-password"` (journey:288), which passes for the same reason.
- The same holds for a repeat: the `turn` counter (notice.tsx:43-44) makes the effect run again, but focusing what already has focus says nothing.
- Fix: give the notice `role="alert"` when its field already has focus, or always focus the notice and leave the field described by it. State the limit in the note either way.

**G2 — Medium — J19 does not do what the note's row says: `/password` 429 and `/password` `new_password` are never given**
- Evidence: journey:595-679 gives sign-in 422 (email, password), 429, 503 `busy`, 503 `unavailable`, no answer; `/forgot` 422 and 429. Nothing on `/password`.
- J9 does put a 422 naming `new_password` on `/password` (journey:808-849) but asserts no text, only axe and width.
- Rows of section 4 never asserted in a browser:
  - `/password` 429.
  - `/password` 422 `new_password` (shown in J9, text not read).
  - `/password` 403 out of date (J17 does sign-out only).
  - `/password` in the "unknown" state with "Try again".
  - Sign-out that fails ("You are still signed in").
  - 410 on `/reset`, with its link to `/forgot` (J2 is the invitation).
  - 422 naming `password` on `/reset` (J1 is the invitation).
  - 422 naming `token` on either link page.
  - 429 without `Retry-After` ("later").
  - 503 `busy`, 503 `unavailable` and no answer on any page but `/sign-in`.
  - `GET /session` with no answer at all.
- These are held by `messages.test.ts` as functions; the wiring from answer to sentence to focus on those pages is held by nothing (mutant M7 survives for this reason).
- Fix: add the two the note promises, and correct the note's J19 row or add the rest.

**G3 — Medium — J20 lacks the clause "in no page's text", and "its one page's calls" is looser than written**
- Evidence: journey:951-962 looks for each token in request addresses and bodies. No line reads any page's text or DOM for a token; the note's J20 and K5 ("never shown") say it does.
- The body check accepts either token on either of the two paths (one regex for both).
- Fix: after each link page step, assert `document.documentElement.outerHTML` holds no token; tie each token to its own path.

**G4 — Medium — The test titled "the dashboard reaches the API from the one address it trusts, and the browser reaches the dashboard from another" asserts neither**
- Evidence: journey:261-267 asserts that `machine` is not `127.*`, that `GET /api/v1/session` through the dashboard is 401, and that the port is above 0. The request is made by Playwright's own request context, not the browser.
- The note (section 7, and J8 "First the test asserts the two addresses above from what the API and the dashboard see") promises more.
- **J8 itself is sound** (reasoning): `new Set(counted)` equal to `{sha256("4:"+machine)}` fails if the API counted the socket's address (`127.0.0.1`), the leftmost header (`203.0.113.9`), or if the dashboard passed the browser's header on without adding its own. So the claim is held, but after the fact, by J8 and not by this test.
- Fix: retitle it ("the hop works"), or make it assert the addresses, for instance from the dashboard's and the API's own log lines.

**G5 — Medium — "Not in storage, not logged" (R5, R6, K4) rests on one read of storage at the end; nothing watches the console, and the file checks know neither**
- Evidence:
  - Mutant M45 (`console.log(options.body)` in `lib/api.ts`) survives the tests and the type check.
  - M49 (`console.log(token, password)` in `link-form.tsx`) survives the tests.
  - M48 (`localStorage.setItem("t", token)` in `link-form.tsx`) survives the tests and the type check.
  - `boundary.test.ts` has no rule for `console.`, `localStorage`, `sessionStorage`, `indexedDB` or `document.cookie`.
- In the browser, J20 reads `localStorage` and `sessionStorage` once, at the end, in the main context (journey:971-974). That would catch M48. No `page.on("console")` exists, so a logged password or token is caught by nothing.
- As built there is no such line: a grep of `app/`, `components/` and `lib/` finds no `console.`, no storage, no `document.title`.
- Fix: add those words to `featureProblems` for `app|components|lib`, with failing examples, and have `watch()` record console messages and assert none at the end.

**G6 — Medium — R13's "take a quoted string only" is checked only for the first character**
- Evidence: I fed strings to the rules of `boundary.test.ts:91-110`, copied into a scratch script.

| String | Caught |
| --- | --- |
| `router.replace(  next)` | yes |
| `router.replace("/" + next)`, `router.replace("/sign-in" + location.search)` | **no** |
| `router["replace"](x)`, `router?.replace(x)`, `const { replace } = router; replace(x)`, `useRouter().replace(x)` | **no** |
| `router.replace (x)`, `router .replace(x)` | no (the formatter would rewrite these) |
| `globalThis.fetch(x)`, `window.fetch(x)` | yes |
| `const f = fetch; f(x)`, `navigator.sendBeacon(x, b)`, `new WebSocket(x)` | **no** |
| `new XMLHttpRequest().open('GET', x)` | yes, by the `.open(` rule |
| `replaceState(s, "", "/" + x)`, `replaceState(s, "", x \|\| "/reset")` | yes |
| `history.pushState(s, "", x)` | **no** |
| `location = x`, `window.location = x`, `location.hash = x`, `location['href'] = x` | **no** |
| `document.location.href= x` | yes |
| `<Link href={x}>`, also across a line break | yes |
| `<a href = {x}>`, `<form action={x}>`, `<button formAction={x}>`, `createElement('a', { href: x })` | **no** |
| `call("GET", "/api/v1/" + x)`, `` call("GET", `/api/v1/${x}`) ``, `call("GET", "/api/v1/../../x")` | yes |
| `call("GET", "/api/v1/session" + x)` | **no** |
| `call(method, x)`, `call("GET" , x)`, `call("DELETE", x)`, a second `fetch(x)` inside `lib/api.ts` | **no** |

- The file says it is a net and not the control, and the policy's `connect-src` and `form-action` are the control. But R13 and section 7 ("with a failing example for each new one") read as if a concatenation were refused.
- Fix: require the closing quote and `)` or `,` after the literal in the `router` and `call` rules; add `pushState`, `location\s*=`, `action={`, `formAction={`; count `fetch(` in `lib/api.ts` (exactly one).

**G7 — Medium — J18's "no address shown" cannot fail, and J17's "shows who is signed in now" cannot tell a fresh answer from a stale one**
- J18 (journey:574-593): nobody is signed in when it runs (J17 signed out), the page is loaded afresh so memory is empty, and `GET /session` is answered by the test. The owner's address has nowhere to come from. What J18 does hold: the generic sentence, no move, and "Try again".
- J17 (journey:553-572): both tabs sign in as the same owner, so `Signed in as owner@example.com` is equal before and after. That the page asked again is shown only indirectly, by the second sign-out working.
- Fix: for J18, sign in first and answer 429 or 503 to a client-side return to `/`. For J17, a second user in the other tab, or assert the second `GET /session` in `requests`.

### Low

**G8 — Low — J9's "the longest sentence the page has" is false, and several states are never under axe**
- The 422 it gives shows "That is not an email address…" on `/sign-in` and the password rule elsewhere (journey:840-849). The longest are the 401 sentence, the 410 sentence and the `current_password` sentence. Section 6 says "with the longest message showing".
- Never under axe or the 360-pixel check:
  - any "done" notice (green);
  - a notice with a link, except "not complete" on `/reset`;
  - `/` with a notice;
  - `/password` in the "unknown" state;
  - `/sign-in` with "You were signed out".
- `/` in the "unknown" state is under axe, but in `pages.browser.test.ts` (its stand-in API gives no session), not in J9.

**G9 — Low — "After a move to another page, focus goes to that page's `<h1>`" holds only for moves the code makes**
- `memory.moving()` is called before `router.replace` only (sign-in-form.tsx:32, home.tsx:48, use-session.ts:32). A move by a `<Link>` leaves focus where the framework leaves it: "Forgot your password?", "Sign in" after a reset, "Change your password", "Back".
- J3 and J4 test the programmatic moves only.

**G10 — Low — Section 4's "Enter your email address and your password." is not what an empty form gets**
- An empty address is 422 naming `email` (`auth.ts:298-301`), shown as "That is not an email address the service knows how to read."
- An empty password with an address is not refused as a body (`passwordFor(..., "checking")`, `core/src/access.ts:134-149`). It goes on to be a counted sign-in and a 401, and against a real account very likely a failure towards the lock (reasoning; I did not read `finishSignIn`).
- The "Enter…" sentence is reached only for a password over 1,024 bytes or one with a lone surrogate, where it is the wrong advice.
- This is R11's choice (the page checks nothing); the cost is not said.

**G11 — Low — "You are still signed in: signing out did not work." is said for answers where the page cannot know**
- `home.tsx:62` says it for everything but 204, 401 and 403: no answer, and 503 `unavailable` from the forwarder after the API acted. Section 4 says of those "the page cannot know whether the API acted".
- A 503 `busy` gets this sentence and not the "busy" row that section 4 says holds on every page.
- It corrects itself: the next click gets 401 and "You were signed out".

**G12 — Low — "Try again" gives no sign of working and no result when it fails again**
- `ask()` (use-session.ts:38-49) never sets "asking". In the "unknown" state the button can be pressed repeatedly, each press a `GET /session` against the session's limit.
- A second failure changes nothing on the page; nothing is focused or announced.
- Two `ask()` calls race (mount and `pageshow`, or two presses): the last to answer wins, not the last asked.

**G13 — Low — `tools/dev-setup.sh` swallows a real failure of the invitation**
- Lines 41-45 send both outputs to `/dev/null`, and one message covers "has a password already" and "the invitation failed". The script goes on either way.
- A second `docker compose up` with no password set invites again and kills the earlier link (the operator's own message says so, `commands.ts:400`). The README's `tail -1` copes with that.
- With a password set, it prints the "was not invited again" line.
- Fix: keep the output, match the has-account refusal, fail on anything else.

**G14 — Low — The CI step proves a line with the link's start, not a link**
- It greps `http://127.0.0.1:3001/invitation#` with no token after it; `[A-Za-z0-9_-]\{43\}` would cost nothing.
- `docker compose logs worker --no-color` works as written (from knowledge: Compose v2 takes flags after the service name).
- 30 tries of 1 s after the end-to-end step is ample.
- It cannot tell this run's invitation from an older one, which does not matter on a fresh runner.

**G15 — Low — The sign-in budget is tighter than the note says**
- The run counts 17 of 20, with the assertion at 18 or fewer (journey:980). Note, section 7: "about fourteen".
- Real reset requests are 2, not "three of five" (J9's is answered by the test).
- One more signing-in case and the run meets the limit.

**G16 — Low — J10: what the 3 seconds mean**
- Both largest paints are server-rendered text (a `<p>` on `/sign-in`, the `<h1>` on `/`) at 1244 ms. The assertion bounds the HTML and the stylesheet on the slowed line, and would not move if the script grew tenfold.
- On `/` the signed-in content came at 3303 ms, over 3 s, and is not bounded by any assertion. STATUS says this honestly.
- The paint is read immediately after `[data-state="in"]` appears (journey:887-902), before the next frame, so a later, larger candidate would be missed (reasoning).
- The other browser file runs in parallel on the same machine, since nothing in the config stops it, which adds noise.
- Sound: the cache is off, the context is fresh, and both throttles are set before navigation.

**G17 — Low — Documents the note promised and the diff lacks; stale words**
- Section 8 promises changes to T21 to T25 "where a page now exists". The threat-model diff adds T64 and T65 only.
- `docker-compose.yml:3` still says "it has one placeholder page so far".
- The traceability rows keep "No page yet (U7)" beside "M4 unit U7: the pages", and the US-D1 row lacks a full stop before "M4 unit U7".
- `link-form.tsx:5` says "taken out of the address bar at once", the wording the design review's D4 had removed from K3.

**G18 — Low — `forms.test.tsx` says "as the server sends it" for two components the server never sends in that state**
- `PasswordForm` and `Home` render "Loading." on the server. The test mocks `useSession` to "in" (forms.test.tsx:13-22).
- A `/password` form with `ready` false does not occur in a browser (reasoning: the ready effect runs at mount, the answer comes later).
- The check of its markup is still worth having; the title is wrong for it.
- The "unknown" branches of both are rendered by no test (M7 survives).

**G19 — Low — The token stays in React state after it is spent**
- `link-form.tsx:63-72` never clears `token` after a 204 or a 410; it lives until the component unmounts. It is dead on the server by then, so nothing can be done with it.
- Fix: `setToken(undefined)` is wrong (it shows "not complete"); hold it in a ref and null it, or add a "spent" state.

**G20 — Low — R12's "goes back to hidden before the request is sent" is one tick late**
- `setShown(false)` is followed in the same tick by the `fetch` (sign-in-form.tsx:28-29). The field's `type` changes at the next render, after the request has started (reasoning).
- M25 (removing it) survives every no-build test, and no browser case ticks "Show password" at all. The checkbox is exercised by nothing.

**G21 — Low — Test data**
- `"eleven char"` (journey:283) and `"short"` (journey:844) are typed as passwords without `local-only`. `"local-only1"` is 11 characters.
- Addresses are all at `example.com`; the other passwords and settings carry the mark.

### Notes

**G22 — Note — `tools/journey-setup.sh` and the rule in `apps/ops/src/ops.test.ts:1121-1131`**
- Plainly: the script exists so that the string `apps/ops/src/main.ts` is not in a file under `apps/`, and its own comment says so.
- The rule's stated purpose is that the operator's commands "cannot be run from a route". A browser test that runs the CLI as a separate process, as `dev-setup.sh` does, does not go against that purpose.
- It does go round the letter of a string-match guard by indirection, and shows that the guard does not stop a `spawn` through `sh`.
- Fairer: let the guard exempt `apps/dashboard/browser/` by name with a reason, or say in ADR 0011 that tests may run the CLI through `tools/`.

**G23 — Note — R10 in the code, clause by clause**
- (a) All four forms have `method="post"` and no `action`.
- (b) One submit button each. The three other buttons ("Try again" twice, "Sign out") are `type="button"` and outside any form. "Show password" is a checkbox with no `name`.
- (c) Yes: `ready` is set in an effect of `useForm` (use-form.ts:28-30), called by the component that puts `onSubmit` on the form. In `LinkForm` the button also waits for the token; both states are set in the same effect pass. I found no path where the button is enabled and `onSubmit` is not attached (reasoning about React's commit order).
- (d) `preventDefault()` is the first statement on every path, while sending included (use-form.ts:36).
- (e) Values are read from the form's fields at submit (`typed`, use-form.ts:51-54); no password is in React state.
- An async `send` that rejected would be an unhandled rejection; nothing in it throws today.

**G24 — Note — Memory and the session (R6 to R8)**
- No call of `memory.keep`, `forget`, `moving`, `takeSignedOut` or `takeMoved` is in a render: each is in an effect, an event handler, or an async function those call. On the server nothing assigns.
- Before `GET /session` answers, "Loading." is shown.
- A 401 says "signed out" only when memory held a session (use-session.ts:45).
- The 403 path asks once and does not loop (home.tsx:56-61, password-form.tsx:54-58). If that `ask()` gets 401, the person goes to `/sign-in` with "You were signed out"; if it gets anything else, to the "unknown" state.
- A double click on "Sign out" is stopped by state (home.tsx:40-43), which holds only because React flushes a click's state synchronously (reasoning). A ref would not depend on that.
- `/password` shows the old session's address until a submit when another tab has signed in as somebody else. The submit changes nothing (403) and then shows the new address.
- A 403 for a wrong origin on a call that sends the token would be called "out of date"; a person cannot be signed in at a wrong origin, so it is not reachable.

**G25 — Note — `lib/api.ts` and `lib/messages.ts`**
- `call` takes `path: string`; only the seven literals are passed. No `Authorization`. `credentials` is left at the default (same-origin), which is right; `cache: "no-store"` is right.
- No body can make it throw: every access is guarded, and a forgery token that is not a legal header value throws inside the `try` and becomes status 0.
- What can reach a page from an answer: the address and the role (through `UntrustedText`, and the address as the read-only field's `value`), and a number from `Retry-After`. `Retry-After: 1e300` would show "in 1.67e+298 minutes"; it is still a number.
- `fetch` follows redirects by default; the policy's `connect-src` is the bound.
- A 200 to sign-in whose body is not a session shows the generic sentence though the cookie is set.
- Against section 4, sentences and links match row by row. Differences:
  - any 422 on a link page that names no `token` shows the password rule (the note: "naming `password`");
  - `/forgot` 422 and the link-page rows set a `field`;
  - "not complete" on `/reset` adds a link "Ask for a new link" the note does not list;
  - sign-out, as G11.
- Nothing the API really sends on these calls falls to the generic sentence where the note maps it elsewhere, but for sign-out's 503 `busy` (G11).
- `tokenOf` is right: 43 characters, anchored, one leading `#` removed.

**G26 — Note — Accessibility as built, and contrast**
- Every field has a `<label for>`; hints are tied by `aria-describedby`; `aria-invalid` is set on the named field.
- The `<h1>` of every page has `tabIndex={-1}`: not in the tab order, acceptable. A mouse click on it shows the outline (`h1:focus`).
- "Show passwords" is the label when there are two password fields.
- The button says "Signing in…", "Sending…" or "Saving…" with `aria-disabled` and stays focusable. The `<noscript>` sentence is on all six pages.
- Contrast, by calculation:

| Text on background | Ratio |
| --- | --- |
| #4a4a4a on #ffffff | 8.86 |
| #ffffff on #0b4f9e | 8.00 |
| #ffffff on #5c5c5c | 6.69 |
| #1a1a1a on #fdf0f0 | 15.66 |
| #1a1a1a on #eef8f1 | 16.02 |
| #1a1a1a on #f3f3f3 | 15.68 |
| #0b4f9e on #ffffff | 8.00 |
| #0b4f9e on #fdf0f0 | 7.20 |
| #0b4f9e on #eef8f1 | 7.36 |
| #1a1a1a on #f0f0f0 (read-only field) | 15.27 |
| #a4161a on #ffffff (refused border) | 7.75 |

All are above 4.5. No inline style, and no `href` or `src` from a value.

**G27 — Note — Infrastructure, from knowledge where marked**
- The root `vitest run` skips the browser files (81 files listed, none of them).
- `requireBuild` now ignores `*.test.ts(x)` and reads `lib/`.
- `boundary.test.ts`'s `isTest` covers `browser/` by directory, so the rename changes nothing there. `tools/selftest` names no browser file.
- The browser job's PostgreSQL service matches the harness's default address.
- A GitHub runner has a non-loopback IPv4 address on `eth0`, and a local connection to it arrives from it (from knowledge, not run).
- README: the grep fits the link's form, and "works once, for seven days" matches `INVITATION_LIFETIME_MS`.
- The worker's `PSA_DASHBOARD_URL` in Compose equals the API's.
- Lint suppressions in the diff: none. The one `as unknown as` (journey:147) is test-side for the exposed binding. The `as Record<string, unknown>` casts in `lib/api.ts` follow type guards.

**G28 — Note — The design review's responses against the code**
- D1 to D7, D10 to D16 and N1 to N7 are as claimed.
- Not fully as claimed:
  - D9 and J19: G2.
  - D4 and J20's page-text clause: G3.
  - D3 "asserts both addresses first": G4.
  - D15 "a quoted string only": G6.
  - Section 8's threat-model rows: G17.

---

## J1 to J20: does the test do what the row says, and could it fail

| Case | Does the row | Could fail if the rule broke |
| --- | --- | --- |
| J1 | Yes; the address is read after load, the 422, the 204 and Back | Yes. The focus assertion is G1's blind spot |
| J2 | Yes | Yes |
| J3 | Yes; focus is put in the first field by script, not by Tab from the top | Yes |
| J4 | Yes. The regex matches `auth.ts:194-195` exactly; one `Set-Cookie` recorded | Yes: a `Domain`, `Secure` or another `Max-Age` fails it |
| J5 | Yes, the new password signing in included | Yes |
| J6 | Yes. The first wait in the loop is empty after the first turn; the second is right | Yes: without a lock the cookie assertion fails; a dropped attempt leaves the right password working and fails too |
| J7 | Yes; it counts `auth_tokens` rows of kind `reset` after the worker's line, expecting 1 | Yes; a small race for the unknown address's work, which runs after the answer |
| J8 | The hash assertions are sound; "first asserts the addresses" is not done (G4). Read before J11 and at the end | Yes |
| J9 | Partly (G8) | Yes for what it visits |
| J10 | Yes | Only for server-rendered paint (G16) |
| J11 | Yes, with the count unchanged | Yes |
| J12 | Yes; "opened afresh still works" only through J2's same-tab path | Yes |
| J13 | Yes, two forms, any request | Yes |
| J13a | Yes | Yes. Its address check before release cannot see a native POST to the same address; J20 would |
| J14 | Yes | Yes |
| J15 | Yes: Enter, then Enter and a forced click | Yes. Mutants M18 and M19 are for this case; not run against it |
| J16 | Yes, both paths, and "said once" | Yes |
| J17 | Yes | Partly (G7) |
| J18 | Yes for the sentence, the button and no move | "No address" cannot (G7) |
| J19 | No: two answers missing (G2) | Yes for those it gives |
| J20 | All clauses but "no page's text" (G3). Storage is read in the main context only; origin, the seven calls, no non-GET outside `/api/`, no policy refusal, the passwords in no address | Yes |

---

## Source mutants (49), against `lib/messages.test.ts`, `lib/api.test.ts`, `components/forms.test.tsx`, `boundary.test.ts`

Killed by `forms.test.tsx` (17):

| # | Mutant |
| --- | --- |
| M1 to M4 | Drop `method="post"` on each of the four forms |
| M5 | `method="get"` on sign-in |
| M6 | "Sign out" button untyped |
| M8 | A second, untyped button in the sign-in form |
| M9, M10 | `disabled={false}` on sign-in and on the link form |
| M11 | `ready` starts true |
| M12 | Remove `noValidate` (forgot) |
| M13, M14 | Remove `spellCheck={false}`; remove `autoCorrect` |
| M15 | Email field `type="email"` |
| M16 | Username field on `/password` not `readOnly` |
| M17 | Address not through `UntrustedText` |

Killed by `messages.test.ts` (10):

| # | Mutant |
| --- | --- |
| M26, M27 | Sign-in 401 to generic; 401 with any code |
| M28 | Minutes rounded down |
| M29 | Reset 410 loses the link to `/forgot` |
| M30 | 422 `token` keeps the form |
| M31 | `sendsToken` defaults true |
| M32, M33 | `tokenOf` takes 42 characters; no end anchor |
| M34 | Every 503 is "busy" |
| M35 | `/password` 429 to generic |

Killed by `api.test.ts` (9):

| # | Mutant |
| --- | --- |
| M36 | No forgery token on sign-out |
| M37 | Forgery token on sign-in |
| M38 | A path changed |
| M39 | `cache: "no-store"` removed |
| M40 | `credentials: "include"` |
| M41 | `accept` removed |
| M42 | A 200 that is no session keeps 200 |
| M43 | `Retry-After` absent becomes 0 |
| M44 | A body that is not JSON not caught |

Survived the four test files (13):

| # | Mutant | What would catch it |
| --- | --- | --- |
| M7 | "Try again" on `/password` untyped | Nothing: the branch is rendered by no test and visited by no browser case. Harmless today (it is in no form) |
| M18 | Remove `preventDefault()` | Browser only: J3, J15, J20 (not run against the mutant) |
| M19 | A second submit is sent | Browser only: J15 |
| M20 | `memory.forget()` during render in `Home` | Nothing I can name: the unit tests do not see it and the journey would likely pass. R6's "never while rendering" is held by reading alone |
| M21 | Password not emptied after a refused sign-in | Browser: J3. The type check fails for it, incidentally (unused import) |
| M22 | `tokenOf` bypassed in `LinkForm` | Browser: J12. The type check fails, incidentally |
| M23 | Fragment not removed on `/reset` | Browser: J7 and J12 |
| M24 | Every 401 says "signed out" | Browser: J4's last assertion |
| M25 | Shown password not hidden before sending | Nothing (G20) |
| M45 | The request body logged in `lib/api.ts` | Nothing (G5) |
| M46 | `memory.forget` keeps the session | Browser, probably: J4's "no word of being signed out" (reasoning) |
| M47 | Notice without `tabIndex` | Browser: J1 and J3 focus assertions |
| M48, M49 | Token to `localStorage`; token and password to the console | M48: J20's storage read. M49: nothing (G5) |

## What holds, by evidence

- **No form can be submitted by the browser itself.** The markup test kills M1 to M6 and M8 to M11; J13, J13a, J15 and J20's "no non-GET outside `/api/`" passed in a real browser.
- **No password or token in an address, a title or storage as built.** By grep and J20, with the gaps of G3 and G5.
- **Every sentence is from the fixed list.** `messages.ts` has no path from a body to text, and `api.ts` gives pages only status, code, field names and seconds. Mutants M26 to M35 and M42 to M44 are killed.
- **The seven calls, their headers, and the forgery token on two of them alone.** M36 to M41 killed; J20's set of seven equal in the browser.
- **The source of a sign-in is the browser's address, not the forged header.** J8's set equality, read twice.
- **The cookie over `http` is as the note says.** J4, against `auth.ts:190-195`.
- **Lock, reset, a stale session and a stale token behave as R7 and R8 say** on the paths J6, J7, J16 and J17 walk.
- **Contrast** of every pair in `global.css` is above 6.6:1.
- **NFR-P4 figures in STATUS** (about 1.3 s paint; about 2.9 s and 3.3 s usable) agree with what I saw (1244 ms; 2726 ms and 3303 ms).

## Findings by severity

| # | Severity | One line |
| --- | --- | --- |
| G1 | Medium | A refusal naming the focused field is announced by nothing |
| G2 | Medium | J19 lacks `/password` 429 and `new_password`; many rows never in a browser |
| G3 | Medium | J20 never reads a page's text for a token |
| G4 | Medium | The "addresses" test asserts neither address; J8 carries the claim |
| G5 | Medium | Nothing watches the console; the file checks know no storage or log |
| G6 | Medium | R13's checks pass `router.replace("/" + x)` and other forms |
| G7 | Medium | J18's "no address" cannot fail; J17 cannot tell stale from fresh |
| G8 | Low | J9's "longest sentence" is not; states not under axe |
| G9 | Low | Heading focus only after programmatic moves |
| G10 | Low | An empty form's sentences are not section 4's; an empty password is a counted attempt |
| G11 | Low | "Still signed in" where the page cannot know |
| G12 | Low | "Try again" silent; `ask()` races |
| G13 | Low | `dev-setup.sh` swallows a failed invitation |
| G14 | Low | The CI grep needs no token |
| G15 | Low | 17 of 20 sign-ins, not "about fourteen" |
| G16 | Low | What J10's 3 s bounds |
| G17 | Low | T21 to T25 not updated; stale comments |
| G18 | Low | "As the server sends it" for two client-only states |
| G19 | Low | Spent token stays in state |
| G20 | Low | Hide-before-send one tick late; "Show password" untested |
| G21 | Low | Two typed passwords without `local-only` |
| G22 to G28 | Note | The ops guard; R10, R6 to R8, `api.ts` and `messages.ts` as read; accessibility and contrast; infrastructure; review responses |

---

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: the dashboard's tests, the type check, the
browser cases (31 passed) and `make check`, after the fixes.

| # | Answer |
| --- | --- |
| G1 | Fixed. A message that names the field already in focus is shown with `role="alert"`; any other message has no role and is announced by the move of focus, as before. Not tried with a screen reader, by the reviewer or by the author. |
| G2 | Fixed in part. `/password` 422 `new_password` (its sentence and its focus) and `/password` 429 are now asserted, in J9 where somebody is signed in. The note's J19 row says so and says the other rows are held as functions only. The rest is in #411. |
| G3 | Fixed. The page's markup is read for the token after the invitation page loads, and before and after the reset is confirmed; each token is tied to its own call's address. |
| G4 | Fixed by the title: the test now says what it asserts, and that J8 holds the addresses. |
| G5 | Fixed. `boundary.test.ts` refuses `console.`, `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` and `document.title` under `app`, `components` and `lib`, with failing examples; the journey records every console line of every page and asserts that none holds a token or a typed password. M20 (memory assigned while rendering) is still held by reading alone: #411. |
| G6 | Fixed in part. The `router` and `call` rules now need the whole literal and the closing bracket or comma; `pushState`, an assignment to `location` or `location.hash`, `action={`, `formAction={`, `href = {` and a second `fetch(` in `lib/api.ts` are refused, each with a failing example. Not refused, and not claimed: `router["replace"]`, a destructured `replace`, `sendBeacon`, `WebSocket`, `createElement`. The file is a net; the policy is the control. |
| G7 | J17 fixed: it asserts one read of the session after the refused sign-out. J18 not changed; the note's row no longer claims "no address shown" and says why the case cannot show it. |
| G13 | Fixed in part: the operator's own words are printed when the owner is not invited again. The script still goes on. |
| G14 | Fixed: the step needs the 43 characters. |
| G15 | Fixed in the note: seventeen of twenty, two of five. The margin is small and the last case fails at more than 18. |
| G17 | Fixed: the comment in `docker-compose.yml` and in `link-form.tsx`. Not fixed: T21 to T25 and the traceability rows' old words (#411). |
| G21 | Fixed: both are `local-only` words now. |
| G8 to G12, G16, G18 to G20, G22 | Not fixed. Listed in #411. |
| G23 to G28 | Read. Nothing to change. |
