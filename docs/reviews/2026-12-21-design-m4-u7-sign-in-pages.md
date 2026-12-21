# Design review: the pages for signing in (M4 unit U7)

Date: 2026-12-21. Reviewed: the design note as first written
(`design/notes/m4-u7-sign-in-pages.md`, before any code). The reviewer
was an independent agent that did not write the note, reading a copy
of the repository with no network. The report is below as handed back,
not edited; the author's response follows it.

---

## The report: "Design review: the pages for signing in (M4 unit U7)"

- **Date:** 2026-12-21
- **Reviewed:** `docs/design/notes/m4-u7-sign-in-pages.md` (201 lines), before any code.
- **Verdict:** two High findings (D1, D2) and five Medium (D3 to D7) should be answered in the note before code; the rest are Low or Notes.

**What I read**

- `apps/api/src/auth.ts` and `apps/api/src/guard.ts`, whole; `session-limit.ts`; the top of `hash-gate.ts`.
- `packages/core/src/access.ts`.
- `docs/design/notes/m4-u4-signing-in.md`, sections 1 to 9.
- `docs/design/notes/m4-u6-dashboard-skeleton.md`, whole, and its design review's D2 and N1.
- `apps/dashboard`: `boundary.test.ts`, `server/serve.ts`, `server/forward.ts`, `server/headers.ts`, `server/config.ts`, `app/*`, `components/*`, `next.config.ts`, `package.json`; where the browser harness listens (by grep).
- `apps/worker/src/email.ts` (link building), `packages/email/src/index.ts` (`logSender`), `apps/worker/src/main.ts:153`.
- `packages/db/migrations/0022_sign_in.up.sql` (`source_limits`); `packages/db/src/signin.ts` (only what a password change does to the failure list).
- US-D1, US-D10, NFR-P4, S6, U2, U3; ADR 0008 (the cookie paragraph); threat model T20 to T25 and T61 to T63; the plan's U7 row and "### U7"; `openapi.yaml` (the response lists of the seven operations).

**What I did not check**

- Nothing was run: no test, no browser, no server. Every statement about a browser or about Next.js 16.5.3 is from reading and memory, and is marked "unverified" where the finding rests on it.
- Next.js's own source: router, prefetch, route announcer, how its patched `history.replaceState` treats a fragment.
- Chromium's current treatment of `Secure` cookies on loopback addresses, and of `no-store` pages in the back/forward cache.
- The devtools "Fast 3G" figures in section 6. They match what I remember (1.44 Mbit/s, 675 kbit/s, 562.5 ms); not checked against the tooling.
- `openapi.yaml` schemas beyond the response lists; ADR 0008 beyond the cookie paragraph; the database functions beyond one grep.
- Whether CI machines have `::1` or a non-loopback address (D3 depends on it).

---

## High

### D1 — High — The cookie of section 1 and J4 is not the cookie the API sets on the test stack

- **Evidence**
  - `apps/api/src/auth.ts:190-195`: `secure` is true only when the origin is `https`; the name is `secure ? "__Host-session" : "session"`, and `Secure` is appended only then.
  - `m4-u4-signing-in.md:290-291`: "An `https` origin gives `__Host-session` with `Secure`; an `http` one gives `session` without it."
  - ADR 0008, lines 193-195, says the same and gives the reason.
  - The note, lines 30-34, says the cookie is `Secure` on plain `http://127.0.0.1` and that a Safari developer cannot sign in. J4 (line 181) expects `__Host-session` and `Secure`.
- **Effect**
  - J4 fails against correct code, or gets "fixed" by changing the product.
  - The Chromium and Safari sentences describe a situation that does not occur. The README change of section 8 would tell Safari developers something false.
  - The production cookie (`__Host-session`, `Secure`) is seen by no browser in any test of this project; the note implies it is.
- **Suggested text, section 1:** "On the local stack and in the browser test the dashboard's address is `http`, so the API names the cookie `session` and does not mark it `Secure` (ADR 0008; U4, section 6). The production cookie, `__Host-session` with `Secure`, is held by the API's own tests and is **not seen by a browser in this unit**: nothing here serves HTTPS."
- **Suggested text, J4:** "named `session`, `HttpOnly`, `SameSite=Lax`, path `/`, no domain, not `Secure`, ending about 12 hours ahead."
- Add the production cookie to "Not tested". Delete the Chromium and Safari sentences.

### D2 — High — A password can go into the address before the script runs, or with scripts off

- **Evidence**
  - R8 (line 70) asks for "a real `<form>` and a submit button".
  - Section 2 (lines 43-44): pages are rendered on the server, the form a client component. So the form's markup is in the HTML before any script.
  - Section 1 (lines 21-23) says that without JavaScript "a page shows one sentence"; nothing says the form is absent.
  - Section 6 targets a slow network and a processor slowed four times, so seconds pass between paint and hydration.
  - `form-action 'self'` (`server/headers.ts:22`) allows a native submit to the page's own address.
- **Effect:** a form with no `method` submits as GET to the page's address. Enter before hydration, or with scripts off, navigates to `/sign-in?email=…&password=…`. The password is then in the address bar, in the browser's history, and in the request target the dashboard gives the framework, which in development prints paths. On `/reset` and `/invitation` the same puts a new password in the address. R5's "not in an address" is broken by the design, not by a bug.
- **Unverified:** not run. It rests on HTML's default method and on React attaching `onSubmit` only at hydration.
- **Suggested rule (new R10):** "No form can be submitted by the browser itself. Every form has `method="post"`, so that a native submit can never write a field into an address. Its submit button is `disabled` in the markup the server sends and enabled by the script once it runs; a form whose default button is disabled is not submitted by Enter. The sentence for no JavaScript is in `<noscript>`."
- **Suggested tests:** in `make check`, each form's markup has `method="post"` and a disabled submit button. In the browser, with scripts off, typing and pressing Enter leaves the address unchanged and sends no request.

---

## Medium

### D3 — Medium — J8 cannot be set up as written, and contradicts J11 and section 1

- **Evidence**
  - J8 and line 174: the dashboard listens "on an address that is not the one the API trusts".
  - The U6 review measured (its D2 table, review lines 381-390): a process connecting to `127.0.0.2` connects *from* `127.0.0.1`. Its N1 fix therefore has the client **bind** `127.0.0.3` (U6 note, lines 168-175).
  - A browser cannot be told which address to bind (unverified: I know of no Chromium or Playwright option).
  - The API's source rule: the first address from the right that is not trusted (U6 note, lines 141-146).
- **What happens on loopback:** the API on `127.0.0.1` must trust `127.0.0.1`, the address the dashboard connects from. Chromium also arrives at the dashboard from `127.0.0.1`, wherever it listens. The dashboard appends `127.0.0.1`; the API skips it as trusted and counts `203.0.113.9`. J8 then fails against correct code. If instead the API trusts nothing, the header is never read and J8 cannot fail: N1 again.
- **Three more faults**
  - `source_limits.source` is `sha256("4:<address>")`, 32 bytes (`auth.ts:119-121, 311`; migration `0022:75-89`), readable by `psa_cross` only. "Holds the browser's own address" must say that.
  - J11 opens the dashboard at `localhost`. A dashboard listening only on `127.0.0.2` is not there.
  - Section 1 says development is `http://127.0.0.1`.
- **A setup that can fail** (one of these; neither tried):
  - The API listens on `::1` and trusts `::1` alone; `PSA_API_URL=http://[::1]:port` (`config.ts:68` accepts it); the dashboard listens on `127.0.0.1`. The dashboard reaches the API from `::1`, the browser reaches the dashboard from `127.0.0.1`.
  - Or the API listens on the machine's non-loopback address and trusts that address alone.
- **Suggested J8:** "The test asserts both addresses first, as U6's does: the API sees the dashboard from the one address it trusts, and the dashboard sees the browser from another. With every request carrying `X-Forwarded-For: 203.0.113.9`, after a sign-in `source_limits` has a `sign-in` row whose `source` is `sha256('4:127.0.0.1')` and none whose `source` is `sha256('4:203.0.113.9')`. If the addresses cannot be had, the test fails and says so."
- **J11:** say what the dashboard listens on so that `localhost` reaches it, or use a second port or address whose origin is not `PSA_DASHBOARD_URL`.

### D4 — Medium — K3 claims more than `history.replaceState` gives, and J1 checks only the address bar

- **Evidence:** K3 (line 128): "At once… The token is then in no history entry, no bookmark made after." J1 checks that "the fragment is gone from the address bar at once".
- **Problems**
  - **"At once" is false.** The fragment is read by a client component, after the script has loaded and hydrated: seconds on the network of section 6. Until then it is in the bar and in the entry.
  - **`replaceState` replaces the tab's session-history entry.** That covers Back, a crash-restore and a later bookmark. Whether Chromium also removes the first address from its stored history, from address-bar suggestions and from history synced to the person's account is **unverified**; I believe it does not. The note claims it.
  - **An extension that may read tabs sees the whole address.** Nothing prevents it; the note does not say so.
  - **The framework.** Next.js patches `history.replaceState` and keeps its own canonical address, which it writes back to history on later router updates. Whether that copy ever holds the fragment in 16.5.3 is **unverified**. J1 looks once.
- **What limits the harm:** the token dies at its first use and after 1 hour or 7 days. The exposure is a link opened and not used, on a shared machine.
- **Suggested K3:** "As soon as the page's script runs, the fragment is taken out of the tab's history entry (`history.replaceState`, with a fixed path). From then it is not in the address bar, not behind Back, and not in a bookmark made after. **Not claimed:** the browser's own list of visited addresses and what it syncs may keep the first address; an extension that reads tabs sees it. The token is single-use and short-lived, which is the control. Recorded in the threat model."
- **Suggested J1 additions:** the fragment is still absent after the 422, after the 204, after following the link to `/sign-in` and after Back; and the token appears in no request but the body of the POST.
- **Looked at and fine:** a fragment is in no `Referer` and no request line; `<Link>` prefetch sends none; a mail scanner that fetches the link gets a page that does nothing.

### D5 — Medium — Session routes: a stale forgery token, and `GET /session` answering 429 or 503, have no behaviour

- **Evidence**
  - `guard.ts:340-348`: a wrong `X-CSRF-Token` is 403 `csrf-failed`.
  - `auth.ts:365-373`: a new sign-in ends the session of the cookie it came with and makes a new token.
  - `guard.ts:351-354`: `GET /session` and `POST /auth/password` can answer 429 with `Retry-After`. Sign-out cannot (`neverLimited`).
  - 503 comes from the guard, the hash gate (`busy`, 5 s), a lock wait (`busy`, 1 s) and the forwarder (`unavailable`; queue full with `retry-after: 1`).
  - The note: R7 covers 401 only. `/` says "204, or 401". The `/password` table has no 403.
- **Effect**
  - **Two tabs.** Tab A is signed in. Tab B signs in again, as the same person or another. Tab A's token is now the old session's. "Sign out" or a change of password in tab A answers 403 and shows "The service could not answer. Try again." every time. Tab A may show one person while the cookie is another's.
  - **`/` and `/password` when `GET /session` is not 200 or 401.** Not specified. Two wrong choices are open: send the person to `/sign-in` (they are signed in) or show a blank page.
- **Suggested text**
  - R6: "A 403 `csrf-failed` on a call that sends the token makes the page ask `GET /session` once and show who is signed in now, with 'This page was out of date. Try again.' It does not repeat the call itself."
  - R7: "Any other answer to `GET /session` (429, 503, no answer) shows the generic sentence and a button to try again; nothing of a person is shown and nobody is sent to `/sign-in`."
  - `/`: "Sign-out that fails says the person is still signed in."
- Add a `lib/messages.ts` row for 403 on a session route, and a case for each.

### D6 — Medium — The browser's own validation makes rows of section 4 unreachable; J1 depends on how the test types

- **Evidence:** lines 117-120 give the new-password field a `minlength`. R8 implies an email field. Nothing says `noValidate`.
- **Effect**
  - With `minlength="12"`, a person who types 11 characters gets the browser's own bubble, in the browser's language, with no `role="alert"` and no focus rule. No request is sent, so the sentence for 422 is never shown.
  - J1's "11 characters: the rule's sentence, and the link still works" then passes or fails by whether the driver's typing counts as user input (unverified which).
  - The same for `required` and `type="email"` against the 422 rows of `/sign-in` and `/forgot`, and for J9's "with a message".
- **Suggested text:** "Forms are `noValidate`. The page makes no check of its own beyond empty fields: it sends and shows the API's answer. `minlength` is not set." Or the reverse; one, stated, with J1 matching.
- **Also:** `minlength` counts UTF-16 units and the API counts code points after NFC, so the browser never refuses what the API takes. The note's "counts differently" is right but harmless.

### D7 — Medium — "Show password" turns a password into ordinary text for the browser

- **Evidence:** lines 117-118. No rule on the field's other attributes.
- **Effect:** a shown password is `type="text"`. Spell-check then applies, and in some browsers that is a cloud service receiving the text. A phone's autocorrect and autocapitalise can change what was typed, with no second field to catch it. The keyboard may learn the word.
- **Suggested text:** "Every password field has `spellCheck={false}`, `autoCapitalize="none"`, `autoCorrect="off"`, whether shown or not. The field goes back to hidden before the request is sent. The control is a checkbox with a label, or a `type="button"` with `aria-pressed`; never a submit button." Add the attributes to the markup test.

---

## Low

### D8 — Low — Section 4, row by row, against what the API sends

Confirmed right: 401 `sign-in-failed`; 410 `link-invalid`; 202; `/password` 422 naming `current_password` for both a wrong and a locked one (`auth.ts:499`); every 429 carries `Retry-After` (`guard.ts:100-105`), so "without it, later" is only a net.

| Page | Answer | The note | What is wrong |
| --- | --- | --- | --- |
| `/sign-in` | 422 | "Enter your email address and your password." | The API names `email` for something typed that is not an address by its rule, narrower than a browser's (`auth.ts:298-301`), and `password` for one over 1,024 bytes (`303-306`). Map by field: "That is not an email address." |
| `/sign-in` | 503 `busy` (hash line full, `Retry-After: 5`) | Generic | The likeliest failure under load (U4, section 1). "The service is busy. Try again in a few seconds." would be truer |
| Every page | 503 `unavailable` from the forwarder (F11) | Generic | "The browser cannot know whether the API acted." On sign-in the person may be signed in; on a link page see the 410 row |
| `/forgot`, `/reset`, `/invitation` | 403 `csrf-failed` | No row | Same cause as on `/sign-in`. One shared row |
| `/password` | 422 `new_password` | "A password is at least 12 characters." | Also sent for one over 1,024 bytes (`auth.ts:495-498`). "…at least 12 characters, and not extremely long." |
| `/password` | 429 | "Try again in a minute." | Right as an upper bound: the session limiter's `Retry-After` is 1 to 60 s (`session-limit.ts:56`). Say it is that limiter |
| `/password` | Locked | No way out offered | U4 says the reset is the way out. Add the link to `/forgot`, as on `/sign-in` |
| `/password` | 401 | R7 | Right; the API also clears the cookie (`auth.ts:518-521`) |
| `/reset`, `/invitation` | 422 | One sentence | A 422 can name `token` (`auth.ts:412-414`). K2 makes it unlikely; map it to "not complete", not to the password rule |
| `/reset`, `/invitation` | 410 after a first try that got no answer | "Can no longer be used" | The first POST may have set the password. Add: "If you have just set a password here, sign in." with a link |
| `/invitation` | 410 when the account already has a password (U4, T10) | "Ask whoever invited you for a new one." | Wrong advice for someone who accepted already. Same addition |
| `/forgot` | 429 | N minutes | Right; up to 60. It reveals nothing: counted by source before any lookup (`auth.ts:464-471`) |

### D9 — Low — Rules with no case that would fail if the rule were broken

No component test library exists (U6, section 8), so the wiring from answer to sentence to focus is tested only in the browser, and only for the rows J reaches.

| Rule | Missing case |
| --- | --- |
| R3 | `/sign-in?next=https://example.invalid` and `?return_to=/password`: after signing in the address is `/` |
| R4 | Two submits while the first is held: one request |
| R5 | After J3's 401 the password field is empty and the address is kept. At the journey's end `localStorage` and `sessionStorage` are empty and no address visited held a typed value |
| R6 | Storage empty; after a reload, sign-out still works (shows `GET /session` supplied the token) |
| R7 | A 401 on a POST: session deleted in the database, then "Sign out" or a change of password |
| R1, K1, K5 | The browser's requests are recorded for the whole journey: every one is to the dashboard's origin; every call under `/api/` is one of the seven; the token is in one request body and in no address; the page's text never holds it |
| K4 | Reload before submitting: "not complete". The link opened again still works |
| Section 4 | Never seen in a browser: sign-in 422 and 429; `/password` 429 and `new_password`; `/forgot` 422 and 429; the generic sentence. Twenty sign-ins would poison the source, so answer these by intercepting the request in the browser, and say that is what is done |
| All | No content-security-policy violation is reported during the whole journey. U6 looked at two page loads and no client-side navigation; the framework's route announcer runs only on navigation (unverified whether it trips `style-src`) |

### D10 — Low — J5 to J7 and the limits: sound for one run on a fresh database, with a gap in J6

- **Sign-ins counted from the one source** (only well-formed ones count; J11's 403 is refused before the count, `guard.ts:311`):

| Case | Sign-ins | Running total |
| --- | --- | --- |
| J3 | 2 | 2 |
| J5 | 1 | 3 |
| J6 | 6 | 9 |
| J7 | 1 | 10 |
| J9 | 1 (a failed one, for the state with a message) | 11 |
| J10 | 0 or 1 (a fresh context needs the cookie) | 11 or 12 |

- **Margin:** 10 to 12 of 20 in 15 minutes. Reset requests: J7 makes 2, J9 one more: 3 of 5 in an hour. One reset email of 3.
- **So:** the journey does not trip a limit once. A second run within 15 minutes on the same database does, and so does a retried case or J10 measured several times with a sign-in each. Say: "a new database for every run; no case is retried; J10 reuses the cookie."
- **J6 can pass with no lock.** J5 never signs in with the new password. If the change stored something else, J6's "right one" is wrong for that reason. Add to J5: "signs in with the new password, then signs out." That is 1 more sign-in.
- **J6's five are not five.** J5's refused old password is already one failure, so the lock falls on J6's fourth; a successful change clears the list (`signin.ts:669`). With the added sign-in, K5 clears it and the five are five.
- **J7:** the email is made after the answer and by a job, so the test must wait for the worker's line and pick the reset's link, not J1's invitation. "The same sentence for both addresses" cannot fail at the page: it shows one sentence for 202. Say so, or also assert that no job was written for the unknown address.
- **The worker's output can be read:** `logSender` writes `to`, `subject` and `text` with the link as one JSON line to standard output (`packages/email/src/index.ts:156-171`; `apps/worker/src/main.ts:153`). It needs `PSA_ENV=development` and the worker's `PSA_DASHBOARD_URL` equal to the origin the browser uses. Say both.

### D11 — Low — J10 measures little on `/sign-in` and may be unstable on `/`

- **`/sign-in`:** the largest paint is server-rendered text. Its time is roughly two or three round trips of 562 ms (page, stylesheet). It is met however long the script takes, and says nothing of when the form can be used.
- **`/` signed in:** if "Signed in as…" is larger than the `<h1>`, the measure includes the script, hydration at a quarter speed and `GET /session`. That can sit near 3 s and vary with the CI machine.
- **Suggested text:** "The test names the element that was the largest paint. It also records the time until the form can be used (the script's marker), which NFR-P4 does not ask for and which is the honest figure for a page that needs its script. Each is the worst of five loads. The paint is read with a buffered observer before any input."

### D12 — Low — Focus on a `role="alert"` element; the disabled button; what axe-core cannot see

- **Focus on an alert (lines 138-141):** an element with `role="alert"` is announced when it appears, and again when focus lands on it. It is focusable only with `tabIndex={-1}`. A `role="status"` element inserted with its text is often not announced at all.
- **Suggested text:** "A failure that names a field: focus goes to the field, which has `aria-invalid` and `aria-describedby` the message; no live role. Any other message: its element has `tabIndex={-1}` and is focused; no live role, since focus says it. After a move to another page, focus goes to that page's `<h1>`."
- **R4:** a focused button that becomes `disabled` loses focus in some browsers. Use `aria-disabled="true"` and ignore the click, with "Signing in…" as the button's text. D2's disabled-until-script state is before anyone has focus, so it stays `disabled`.
- **"No violation of any impact":** realistic for six small forms, and U6 holds it on two pages with the rules pinned (`@axe-core/playwright` 4.14.1). Say what happens to results axe marks "incomplete": list them in the pull request.
- **Add to "Not tested":** what a screen reader says and how often; focus order; that focus is visible (axe does not check it); contrast in the focused and error states; zoom to 200% and 320 px; forced colours; no warning before a session ends.
- **Cheap to add:** J3 done with the keyboard alone.
- `lang="en"` is set (`app/layout.tsx`); nothing to do.

### D13 — Low — Acceptance criteria the note is thin on

- **US-D10, 2 (12 characters):** the rule is shown only after a refusal. Put "At least 12 characters" under the field from the start, tied by `aria-describedby`. The dashboard may not import the core (`boundary.test.ts:109-112`), so "12", "15 minutes" and "one hour" are copies. Have a test that imports `PASSWORD`, `LOCKOUT` and `RESET_LIFETIME_MS` hold the sentences to them.
- **US-D1, 4 (a session ends):** R7 sends the person to `/sign-in` with no word of why, and what was typed on `/password` is lost. `/` goes on showing "Signed in as" after the session has ended, until something is clicked. Suggested: "`/sign-in` reached by R7 says 'You were signed out. Sign in again.', from a value in memory, never from the address. Not built: a warning before the end, though `expires_at` is in the answer."
- **US-D10, 3 (no account without an invitation):** true by absence. One sentence in section 1: "No page creates an account."
- **Unstated:** what `/sign-in` does for someone already signed in. A second sign-in replaces the session, U4's A12; say it. A dead link is found only after a password was chosen and sent: there is no call to check a token. Say it in section 1.

### D14 — Low — "The page's memory" needs a place, and an emptying

- **Evidence:** R5, R6, K4: "held in the page's memory only".
- **Shared on the server:** a module-level variable in a file the server also renders is one variable for every visitor of that process. Safe only if nothing assigns it while rendering. Suggested: "held in React state, or in a module variable assigned only inside an event handler or an effect, never while rendering."
- **Across pages:** a module variable does survive client-side moves between pages and is lost on a reload, as R6 assumes. Sound.
- **After sign-out:** the move to `/sign-in` is client-side, so memory lives on. Suggested: "On sign-out and on any 401 the token, the address and the role are emptied before the move. `/` shows nothing of a person until `GET /session` has answered 200 for this showing of the page."
- **Back after sign-out, from another site:** whether Chromium keeps a `no-store` page in its back/forward cache is **unverified** (I believe newer versions do in some cases). Cheap net: on `pageshow` with `persisted`, ask `GET /session` again.

### D15 — Low — R8 does not hold on three pages; R9 has holes

- **R8:** `/password`, `/reset` and `/invitation` have a `new-password` field and no username. A password manager cannot tell whose password it is saving. On `/password`, add a read-only field with `autocomplete="username"` holding the session's address (a `value`, which the file checks allow). On the two link pages the page does not know the address; say that as a limit.
- **R9, "no address from a value":** the check sees only `href={` and `src={` (`boundary.test.ts:91`). `router.replace(value)`, `location.assign(value)` and `fetch(value)` pass it. Extend the check: `fetch(` appears only in `lib/api.ts`; `router.push(` and `router.replace(` take a quoted string only.
- **R9, `process.env`:** the check covers `app/` and `components/` (`boundary.test.ts:87`), not the new `lib/`. Add it. Add the new files to the "there are files to read" list (`boundary.test.ts:131-142`).
- **Nothing in sections 3 to 6 is refused by the checks as written:** `aria-describedby={id}`, `tabIndex={-1}`, `minLength={12}`, `<Link href="/forgot">` and `router.replace("/sign-in")` all pass. Focus by `.focus()` needs no `setAttribute(`.
- **Nothing the policy forbids is needed:** same-origin `fetch`, no inline handler, `<noscript>` text.

### D16 — Low — Contradictions and loose ends inside the note

- **K4** says the token is "sent once, in the body of the one `POST`". J1 sends it twice (the 422, then the good one). Say "only in the body of that call, as often as the person submits".
- **K4, reload:** a phone that drops the tab while the person opens a password manager reloads the page and shows "not complete". The sentence tells them what to do; say it is a known cost.
- **R5** empties password fields "after a failed sign-in or change". Unstated for `/reset` and `/invitation` after a 422. Keeping what was typed, with "Show password", is kinder there.
- **U6 left a question for U7** (U6 note, lines 247-248): compression of pages that hold a secret. Answer it: "No page's markup holds a secret or text from a request; the session's answer comes from the API." I found no compression in `apps/api/src/server.ts` or its `package.json` by grep; not checked further.
- **Section 8:** drop the Safari note from the README change (D1). Add the threat model's new residual from D4.
- **The plan's U7 row is covered** (J1, J3, J6, J7, J9). NFR-P4 says "each main screen"; the note measures two of six pages. Say why those two.

---

## Notes

- **N1. Session fixation: confirmed none.** A sign-in always makes a new identifier and token (`auth.ts:332-333`), sets the cookie over the old one (`385`), and ends the session of the cookie it came with (`365-373`). A refusal sets and clears nothing.
- **N2. Enumeration through the pages: none found beyond U4's own timing residual.** The 422, 429 and 403 of sign-in are decided before any lookup (`auth.ts:293-316`; `guard.ts:311`). `/forgot` answers before any lookup (`auth.ts:473-479`). The pages add no difference of their own, provided D8's sentences stay keyed on status, code and field only.
- **N3. R3 is sound.** Nothing from the query reaches a page as designed. D9 gives it a case.
- **N4. Showing the address and role:** through `UntrustedText`, from a `no-store` answer. No issue found.
- **N5. Section 1's loopback sentence is moot after D1.** Whether Chromium keeps a `Secure` cookie for `127.0.0.2` as for `127.0.0.1` is unverified, and no longer matters.
- **N6. English only** is consistent with `lang="en"` and with the requirements read.

## Findings by severity

| # | Severity | One line |
| --- | --- | --- |
| D1 | High | Section 1 and J4 describe a cookie the API does not set over `http` |
| D2 | High | A native form submit can put a password in the address |
| D3 | Medium | J8 cannot be built on loopback as written; it conflicts with J11 |
| D4 | Medium | K3 overstates `replaceState`; J1 looks once |
| D5 | Medium | A stale forgery token, and 429 or 503 from `GET /session`, are unhandled |
| D6 | Medium | Browser validation against the 422 rows and J1 |
| D7 | Medium | "Show password" without spell-check and autocorrect rules |
| D8 | Low | Section 4's rows against the API |
| D9 | Low | Rules with no failing case |
| D10 | Low | Limits across the journey; J6's gap |
| D11 | Low | J10's meaning and stability |
| D12 | Low | Focus, alerts, the disabled button, what is untested |
| D13 | Low | Acceptance criteria thinly covered |
| D14 | Low | Where memory lives and when it is emptied |
| D15 | Low | R8 on three pages; R9's holes |
| D16 | Low | Contradictions and loose ends |

---

## Author's response

Rule and case numbers below are the revised note's (R1 to R13, K1 to
K5, J1 to J20).

| Finding | Response |
| --- | --- |
| D1 High | Accepted. Section 1 says which cookie a browser holds here (`session`, not `Secure`) and that the production one is seen by no browser in this unit; J4 expects that cookie; the Chromium and Safari sentences are gone; "Not tested" names the production cookie. Checked by the narrow review below |
| D2 High | Accepted as suggested: R10 (`method="post"`, a submit button disabled until the script runs, the sentence in `<noscript>`), a markup test in `make check` and the browser case J13 with scripts off. Checked by the narrow review below |
| D3 Medium | Accepted, with the reviewer's second setup turned round: the API stays on `127.0.0.1` trusting `127.0.0.1`; the dashboard listens on every address and the browser opens it at the machine's address that is not a loopback one, so it arrives from an address the API does not trust. The test asserts both addresses first and fails if there is no such address. J8 reads hashes; J11 opens the dashboard at `127.0.0.1`, which is then not the origin the API was told |
| D4 Medium | Accepted: K3 as suggested, with what is not claimed; J1 looks after every step and after Back; J20 looks for each token in every request; the threat model gets the residual |
| D5 Medium | Accepted: R7 for every answer of `GET /session` but 200; R8 for a stale forgery token; cases J17 and J18 |
| D6 Medium | Accepted: R11, forms are `noValidate` and set no check of the browser's |
| D7 Medium | Accepted: R12 |
| D8 Low | Accepted row by row: sentences by field; 503 `busy`; a shared row for 403; the 410 sentence that tells a person who has just set a password to sign in; a 422 naming `token` is "not complete"; the way out of a lock on `/password` |
| D9 Low | Accepted: J14 to J16, J19 (said to be answers given in the browser's place) and J20 |
| D10 Low | Accepted: a database for the run, no case tried twice, J5 signs in with the new password, J7 waits for the reset's own line and counts jobs in the database |
| D11 Low | Accepted: section 6 says what is measured, names the element, adds the time until the form can be used, and why two pages |
| D12 Low | Accepted: focus without a live role; `aria-disabled` while a request is on its way; J3 by the keyboard; the list of what is not tested |
| D13 Low | Accepted: the rule under the field from the start; the copies held to the constants by a test; "You were signed out"; the sentences in section 1 |
| D14 Low | Accepted: R6 says where the values live and when they are emptied; the pages ask again when shown from the back/forward cache |
| D15 Low | Accepted: R9's read-only field and its limit on the link pages; R13 widens U6's checks |
| D16 Low | Accepted: K4's wording and its known cost; R5 for the link pages; the answer to U6's open question in section 2; section 8 |
| N1 to N6 | Nothing to change |

---

## The narrow second review: "Narrow review: the High findings of the design review of M4 unit U7"

Asked for because a gate is not passed while a High finding is open.
A different independent agent, shown the revised note, checked only
the fixes for D1 and D2, and D3's setup for the tests. Its report, as
handed back and not edited:

- **Date:** 2026-12-21
- **Verdict:** D1 fixed. D2 fixed, with two new problems (N1, N2: R10 is true only under conditions it does not state). D3 fixed, with Low loose ends (N4 to N6).

**Read**

- The revised note `docs/design/notes/m4-u7-sign-in-pages.md`, whole.
- The first review and the author's response: D1, D2, D3.
- `apps/api/src/auth.ts` 100-215 and 286-318; `apps/api/src/guard.ts` 300-360; `apps/api/src/config.ts`; `apps/api/src/server.ts` 57-64.
- `packages/core/src/access.ts`.
- `apps/dashboard/server/`: `config.ts`, `serve.ts`, `console.ts`, `forward.ts`, `headers.ts`; `config.test.ts` 77-88.
- U6 note, section 3, "What the API counts".
- Next.js 16.5.3 in `node_modules`: `action-handler.js` 425-465 and `server-action-request-meta.js` 37-40.

**Ran** (throwaway files in `/tmp/narrow-u7`, loopback ports 4600 to 4603, all stopped)

- Node 22.23.5 server on `0.0.0.0`, called by Node `fetch` and by headless Chrome 158.0.8127.107 through `playwright-core`.
- The repo's Fastify 5.12.8 with `trustProxy: ["127.0.0.1"]` and `false`.
- `dashboardOrigin` from the repo's source.
- Ten small forms in Chrome, scripts on and off.

**Not checked**

- The repo's app, API, worker and tests: none was run. Everything about React hydration and about what Next.js does with a POST is from reading and reasoning.
- Firefox and Safari form behaviour.
- macOS: source addresses, the firewall prompt.
- GitHub-hosted runners: from knowledge only.
- `ADR 0008` and the U4 note.

---

## D1 (the cookie): fixed

- **The code** (`auth.ts:190-195`, `385`): for an `http` origin, `session=<id>; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`. No `Domain`, no `Secure`, no `Expires`.
- **Lifetime:** `Max-Age` is `SESSION.totalMs / 1000` = 43,200 s. A browser turns that into an end 12 hours after it received the cookie, so J4's "ending about 12 hours ahead" is right. The test should measure from the sign-in's answer, with a tolerance, since J4 runs after J3.
- **Section 1 and J4** match the code on every attribute.
- **No sentence left that assumes `Secure`.** The Chromium and Safari sentences are gone; "Not tested" names the production cookie; section 8 has no Safari note.
- One Low point on how J4 can see "no domain": N6.

## D2 (a password in the address): fixed, with new problems N1 and N2

**What Chrome did** (same results with scripts on and off):

| Form | Action | Result |
| --- | --- | --- |
| `method="post"`, no `action`, enabled submit | Enter | `POST` to the page's own address, fields in the body, address unchanged |
| No `method`, enabled submit (the old design) | Enter | `GET ?email=…&password=…`: D2 as first reported, confirmed |
| One field, submit `disabled` | Enter | No request |
| Two fields, submit `disabled` | Enter in either | No request |
| Two fields, a checkbox, submit `disabled` | Enter in fields; Enter and Space on the checkbox | No request |
| Read-only username, two password fields, submit `disabled` (`/password`) | Enter | No request |
| As above plus `<button type="button">` | Enter; click it | No request |
| As above plus a `<button>` with **no `type`**, before the disabled one | Enter in a field | **`POST` with the password** |
| The same, after the disabled one | Enter in a field: no request. Click or Enter on it | **`POST` with the password** |
| One password field, **no submit button at all** | Enter | **`POST` with the password** |
| Any, submit `disabled` | Forced click on the disabled button | No request |

- **(a) holds.** `method="post"` with no `action` writes no field into the address.
- **(b) holds** for one field, two fields, and with a checkbox.
- **(c)** A `type="button"` button is harmless. A button with no `type` is a submit button and defeats the rule: N1.
- **(d)** With scripts off I found nothing else that submits, given exactly one submit button and that one disabled.
- **Scripts on:** a script that calls `form.submit()` (some password managers' auto-submit; from knowledge, not tried) skips both the disabled button and `onSubmit`. `method="post"` is what keeps the password out of the address then.

**The window in hydration** (reasoning, not run)

- React listens at the root from the moment `hydrateRoot` is called, and an effect of a component runs after that component's hydration is committed, when its `onSubmit` is known to React.
- So a button enabled by state set in an effect of the form's own component is never enabled before its `onSubmit` works.
- The note's wording, "enabled by the script once it runs", does not bind the code to that. Ways to get it wrong:
  - an inline or separate script that removes `disabled` from the DOM;
  - a flag computed while rendering (`typeof window`), which mismatches in hydration and may leave the button disabled for good;
  - a handler put on the button's click and not on the form.
- A second gap: R4 uses `aria-disabled`, so the button stays a working default button while a request is on its way. Enter then fires `submit` again. If the handler returns early for "already sending" before it calls `preventDefault()`, the browser posts the form itself. The same if the handler throws first. See N2.

**If a native POST happens anyway** (by reading)

- `serve.ts:57-80` gives it to Next.js; nothing of the dashboard reads or logs a body.
- Next.js 16.5.3 treats a urlencoded `POST` without an action header as "an MPA action" and returns `null` before reading the body (`action-handler.js:454-463`), then renders the page as for a GET.
- The pages hold no text from a request, so nothing is reflected. `console.ts` prints the framework's text in development only; I found no line there that would print a body.
- What remains: the password crosses the wire once more, in a body, on the same connection it would use for the API; and Chrome keeps the form data with the history entry for a reload ("resubmit the form?").
- **Not run against the real app.**

**Can J13 fail?**

- Yes, by its second clause only. "Leaves the address as it was" cannot fail: a native `POST` goes to the same address (row 1 above). "Sends no request" fails if the button is enabled, provided the recorder counts navigation requests.
- J13 cannot fail for a missing `method="post"`; the markup test in `make check` holds that.
- J13 covers `/sign-in` with scripts off. It does not cover the five other forms, a second button, or R4's second submit: N3.

## D3 (J8's addresses): fixed, with Low loose ends

**Measured on this machine** (Linux; `lo` 127.0.0.1, `eth0` 192.0.2.2 from `os.networkInterfaces()`):

| Server on `0.0.0.0`, client connects to | Server's `socket.remoteAddress` |
| --- | --- |
| `192.0.2.2` (Node `fetch`) | `192.0.2.2` |
| `192.0.2.2` (headless Chrome) | `192.0.2.2` |
| `127.0.0.1` (both) | `127.0.0.1` |

So the note's claim holds: the browser arrives from the non-loopback address.

**What Fastify counts** (real Fastify, request from 127.0.0.1):

| API trusts | `X-Forwarded-For` as the API gets it | `request.ip` | J8 |
| --- | --- | --- | --- |
| `127.0.0.1` | `203.0.113.9, 192.0.2.2` (dashboard appended) | `192.0.2.2` | passes |
| `127.0.0.1` | `203.0.113.9` (dashboard stopped appending) | `203.0.113.9` | **fails**, as it should |
| nothing | either | `127.0.0.1` | **fails**: the row is not the hash of the browser's address |
| `127.0.0.1` | `203.0.113.9, 127.0.0.1` (browser at `127.0.0.1`, J11) | `203.0.113.9` | see N4 |

- J8 can now fail for both faults the first review named. The hash is `sha256("4:192.0.2.2")` (`auth.ts:119-122`, `311-316`).
- **`dashboardOrigin("http://192.0.2.2:3001")`** returns that origin (run). The API's `readConfig` accepts it in development by reading: the only other use is `noDashboardAddress`, a production check.
- **J11:** at `http://127.0.0.1:<port>` the browser's `Origin` differs from `source.origin`, so `guard.ts:310-313` answers 403 `csrf-failed` before anything is read or counted. As the note says. By reading.
- **The dashboard's config** takes `PSA_DASHBOARD_HOST=0.0.0.0` (`config.ts:71-74`; held by `config.test.ts:78`).
- **No non-loopback address:** the note says the test fails and says so. Acceptable for CI: GitHub-hosted runners have one (from knowledge, not checked). A laptop with no network cannot run `make browser`; the README should say so.

## Contradictions with the note's other rules

- **R4 against R10:** two mechanisms on one button (`aria-disabled` while sending, `disabled` before the script). Not a contradiction, but R10's "no form can be submitted by the browser itself" is false during R4's state unless N2 is written in.
- **R9 against R10:** none. One submit button satisfies both, if N1 is written in.
- **U6, section 3, against section 7's setup:** U6 says the trusted list "must not hold any address a browser can connect to the dashboard from". Here the dashboard listens on every address, `127.0.0.1` among them, which is trusted. That is what J11 uses. Known and needed, but unsaid: N4.
- **Section 4's 403 row** ("what `localhost` in place of `127.0.0.1` gives") is true of the local stack, and of the test only in J11's form. No change needed.
- **Section 6**, "the script has enabled its button", agrees with R10.

---

## New findings

### N1 — Medium — R10 holds only if the form has exactly one submit button and no button without a `type`

- **Evidence:** the table under D2. An untyped `<button>` in the form posts the password on Enter or on a click, scripts on or off, with the real submit button disabled. A one-field form with no submit button posts on Enter.
- **Where it bites:** a "Show password" control built as a button (D7's own alternative), a "Try again" button (R7), "Sign out" inside a form.
- **Suggested text, added to R10:** "A form has exactly one submit button, and it is the disabled one. Every other `<button>` in a form is written `type="button"`; no form has an `<input>` of type `submit` or `image`."
- **Suggested markup test:** in every form, each `<button>` has an explicit `type`; exactly one is `submit`, and it is `disabled`.

### N2 — Medium — R10 does not say how the button is enabled, nor that the handler always stops the browser's own submit

- **Evidence:** the hydration reasoning under D2; R4's `aria-disabled`.
- **Suggested text, added to R10:** "The button is enabled by state that an effect of the form's own component sets, the component that carries `onSubmit` on the `<form>`; never by a script outside React and never by a value computed while rendering. `onSubmit` calls `preventDefault()` as its first statement, on every path, a second submit while a request is on its way included."
- **Unverified:** not run against React 19 or Next.js 16.5.3.

### N3 — Low — J13's first clause cannot fail, and nothing watches for a native POST in the rest of the run

- **Suggested J13:** "…pressing Enter in each field sends no request of any kind, a navigation included."
- **Suggested addition to J20:** "no request to an address outside `/api/` had a method other than `GET`." That one line would fail for N1, N2 and R4's second submit on any page the run visits.
- **Suggested addition to J15:** the second submit is by Enter, not by a click.

### N4 — Low — J11 sends the forged header from the trusted address, and the setup breaks U6's rule without saying so

- **Evidence:** the fourth row of the Fastify table. From `127.0.0.1` the API would count `203.0.113.9`. Today the guard refuses J11's sign-in before the count, so J8's "no row for `203.0.113.9`" holds by that alone.
- **Suggested text, section 7:** "J11 is the one case that reaches the dashboard from the address the API trusts; there the source is whatever the browser says, which is U6's same-host case. J8's two assertions on the table are made before J11 and again at the end of the run."
- **Also say:** while `make browser` runs, the dashboard, with a real API and an owner's account in a throwaway database behind it, can be reached from the machine's network.

### N5 — Low — "Every address" and "the machine's own address" should say IPv4

- **Evidence:** listening on `::` failed here (`EAFNOSUPPORT`). Where it works the peer is written `::ffff:a.b.c.d`. Fastify returned that form as `request.ip` (run); `sourceOf` maps it to `4:a.b.c.d` (by reading). An IPv6 link-local address carries a zone that `dashboardOrigin` does not take.
- **Suggested text:** "The dashboard listens on `0.0.0.0`. The browser opens it at the machine's first IPv4 address that is not internal, as `os.networkInterfaces()` gives it."
- **Unverified:** a machine with several such addresses; macOS.

### N6 — Low — J4's "no domain" may not be visible in the browser's cookie store, and the run is not in a secure context

- **"No domain":** the driver's cookie list gives a `domain` for every cookie, the host itself for a host-only one. For an IP address that is the same value a `Domain` attribute would give (from knowledge; not tried). Suggested J4: "…no `Domain` attribute, read from the `Set-Cookie` of the sign-in's answer."
- **Secure context (measured):** `isSecureContext` is `false` at `http://192.0.2.2` and `true` at `http://127.0.0.1`. Every case but J11 now runs where `crypto.subtle`, `crypto.randomUUID` and the clipboard do not exist, unlike production and unlike the local stack. A grep of Next.js's `dist/client` found no use of them. Suggested sentence for section 1: "The browser test's origin is not a secure context; the pages use nothing that needs one."

### N7 — Low — R10 makes "typed before the script ran" an ordinary state, and R5 keeps a password in state only

- **Reasoning, not run:** the fields can be used while the button is disabled. A password manager, or a person on section 6's slow network, fills them before hydration. Controlled fields whose state starts empty then hold text React does not know, and the first submit sends empty values: the 422 sentence, for a form that looks filled.
- **Suggested text, R5 or R10:** "At submit the values are read from the form's fields, not from state kept per keystroke; or the effect that enables the button first copies what the fields already hold."
- **Suggested case:** fill both fields with the scripts held back, release them, submit: signed in.

## Findings by severity

| # | Severity | One line |
| --- | --- | --- |
| N1 | Medium | An untyped second button, or no submit button, lets the browser post the password |
| N2 | Medium | How the button is enabled, and `preventDefault()` on every path, are not in the rule |
| N3 | Low | J13's address clause cannot fail; no run-wide watch for a native POST |
| N4 | Low | J11 forges the source from the trusted address; the setup's exposure is unsaid |
| N5 | Low | Say IPv4 and `0.0.0.0` |
| N6 | Low | "No domain" in J4; the test origin is not a secure context |
| N7 | Low | Fields filled before hydration |

---

## Author's response to the narrow review

Both High findings are fixed by its verdict. Its new findings are
answered in the note; **these last changes were checked by the author
only.**

| Finding | Response |
| --- | --- |
| N1 Medium | Accepted as suggested: R10 (b), and the markup test of section 7 holds it for every form |
| N2 Medium | Accepted as suggested: R10 (c) and (d) |
| N3 Low | Accepted: J13 looks for any request, on two forms; J15's second submit is by Enter; J20 fails on any request outside `/api/` that is not a GET |
| N4 Low | Accepted: section 7 says J11 is the one case from the trusted address, that J8 reads the table before it and at the end, and that the stack under test can be reached from the machine's network while it runs |
| N5 Low | Accepted: `0.0.0.0`, and the machine's first IPv4 address that is not internal |
| N6 Low | Accepted: J4 reads `Set-Cookie` as well; section 1 says the test's origin is not a secure context |
| N7 Low | Accepted: R10 (e), and case J13a |
