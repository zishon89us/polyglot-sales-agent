# Gate 4 review: #411, what the review of the sign-in pages left open

The report of an independent reviewer (a subagent that did not write the
code, working in a copy with no network), saved as it was handed back.
The author's response follows it.

---

- **Date:** 2026-12-22
- **Commit reviewed:** `0eb7e9e1dfe8d3cf1a587677c6ef28ff1e55a136` ("fix(dashboard): what the review of the sign-in pages left open"), against `HEAD~1`, in `/tmp/review-411`.
- **Verdict:** no High. One Medium (F1): the test the note names for the R12 fix cannot tell the fix from the code before it. Eight Low, three Notes. The code changes themselves do what the commit says.

## What I ran

| Run | Result |
|---|---|
| `pnpm -s run typecheck` | passes, no output |
| `pnpm exec vitest run apps/dashboard/lib apps/dashboard/components apps/dashboard/boundary.test.ts` | 5 files, 146 of 146 pass |
| `pnpm exec vitest run apps/dashboard/app.test.ts` | 13 of 13 pass |
| `PSA_BROWSER=/usr/bin/google-chrome pnpm exec vitest run --config apps/dashboard/browser/vitest.config.ts` (once) | 2 files, 32 of 32 pass, 75.8 s |
| 20 source mutants, each against typecheck and the no-build tests | 1 killed by a test, 19 survive the tests (table below) |

`git status --short` is empty at the end. Nothing was committed, and no process I started is left running. **The copy's build is now stale**: the mutants touched files under `components` and `lib`, so `app.test.ts` and the browser cases will refuse to run in `/tmp/review-411` until it is rebuilt.

## What I did NOT check

- **No mutant was run in a browser** (no rebuild allowed). Every "the browser would catch it" below is reasoning from reading J21, not a run.
- **Issue #411 itself** (no network). Its list is taken from the task and from the earlier review's response table.
- React dev-mode behaviour, a screen reader, any browser but Chrome, and a real bfcache restore.
- The threat model, and the README.
- The journey records console lines only to assert that none holds a token or a password. It does not assert that there are no warnings, and a production build would not print React's `flushSync` warning anyway. "No console errors" is therefore not something this run shows.

## Findings

### F1 — Medium — J21's "type at the moment the request leaves" cannot tell `flushSync` from the code before it

- **Where:** `journey.browser.test.ts`, J21 part 2 (`atSending` is read inside the `page.route` handler); note section 10: "the change is flushed to the page first. J21 reads the field's type at the moment the request is made."
- **Why (reasoning, not run):** the route handler runs in the test's Node process after the browser has issued the request, and `getAttribute` is a further round trip to the page. With plain `setShown(false)` (the code G20 complained of), React commits the change at the end of the click's event, long before that round trip returns. The read would be `"password"` either way.
- **What the assertion does hold:** `setShown(false)` being removed altogether (mutant M2, the old M25), and the checkbox being unticked afterwards.
- **Also:** only `/sign-in` is exercised. The `flushSync` in `link-form.tsx` and `password-form.tsx` is held by nothing (M3, M4), and `p.show` appears in the journey at lines 972 and 988 only.
- **Severity reasoning:** not High, because the test can fail and the code is right by reading. Medium, because the document's sentence rests on a read that does not discriminate.
- **Suggested fix:** read the type inside the page, at the call: `page.addInitScript` that wraps `window.fetch` and records `document.querySelector('[name=password]').type` synchronously when `/api/v1/auth/sign-in` is called. Or reword section 10 to "J21 shows the field is hidden by the time the request is answered".

### F2 — Low — R8 in the note still says what section 10 says is gone

- `docs/design/notes/m4-u7-sign-in-pages.md:87`, last sentence of R8: "A sign-out that fails says the person is still signed in."
- Section 10 (line 296) says that sentence "is gone: it claimed what the page could not know". The code agrees with section 10 (`home.tsx:53-59`).
- `STILL_SIGNED_IN` is gone from the code. The only other mention is the historical design review (`docs/reviews/2026-12-21-design-m4-u7-sign-in-pages.md:118`), which is right to keep.
- **Fix:** strike or reword R8's last sentence, pointing to section 10.

### F3 — Low — Nothing but J21 holds any of the behaviour; three changes are held by no test at all

Survivors of every test, browser included (by reasoning):

- **The turn check** (M6): an older answer dropped. No case makes two questions race.
- **"Loading." while the question is out** (M7): J21 never looks for `[data-state="asking"]` or for the button being absent after the press.
- **The token let go** after a 204 or a dead link (M11, M12): a ref cannot be observed from outside. This is held by reading only, and the documents should say so.
- **Sign-out's 429 sentence** (M14): J21 gives no 429 to sign-out.
- **`flushSync` on `/reset`, `/invitation` and `/password`** (M3, M4).

Fix: for the first two, a J21 step that holds the first `GET /session` answer, presses "Try again", asserts "Loading." and no button, then releases the answers out of order. A 429 on sign-out is one more `route`.

### F4 — Low — The new R7 case in `forms.test.tsx` cannot fail for "shows the email in the unknown state"

- The mock's `who` holds no session when the state is "unknown", so `not.toContain("owner@example.com")` can only fail if the address comes from somewhere else.
- The only other place is `memory.session()`, which the test never fills. M18 (Home also renders `memory.session()?.email` in the unknown state) survives.
- What the case does hold: the exact "Loading." markup, the generic sentence, no form, no input, and a typed button (M16 killed, for both pages).
- **Fix:** `memory.keep({ email: "owner@example.com", … })` before rendering the unknown state, and `memory.forget()` in the `finally`.

### F5 — Low — A request that never answers now leaves "Loading." with no button

- `lib/api.ts:34-45`: `fetch` has no timeout or `AbortSignal`.
- Before this change, a hung "Try again" left the sentence and the button on the page. Now `use-session.ts:48` shows "Loading." until the browser gives up, which can be minutes.
- A first load always behaved this way, so this is a widening and not a new kind of fault; when the browser's own timeout fires, `call` returns status 0 and the page goes back to "unknown". It is not stuck forever.
- I found no state that is stuck forever otherwise:
  - a dropped older answer always has a newer question out, and `readSession` never rejects (`api.ts:66-71`);
  - `pageshow` sets "asking" and asks, and that newest answer decides;
  - `leave()` moves away.
- **Fix:** `signal: AbortSignal.timeout(…)` in `call`, or say it in the note.

### F6 — Low — `asks > 1` means "not this showing's first answer", not "Try again failed again"

`unknown.tsx:16` and its comment say the second. Two other paths reach it (reasoning from `use-session.ts:53` and `:68-72`):

- **A bfcache restore whose question fails.** `asks` is not reset by `pageshow`, so the first failure after a restore mounts `Unknown` with `asks` at 2 or more, and focus goes to the sentence without anybody having pressed anything.
- **The 403 path** (`home.tsx:47-51`, `password-form.tsx`). `ask()` fails, the page shows `Unknown` with `asks` 2, and focus goes to the sentence. That is arguably right, since the button that had focus is gone.
  - `notice.show(message)` then sets a notice that is not rendered. It appears, unfocused and stale ("This page was out of date"), when a later "Try again" succeeds. The stale notice predates this change.

Neither harms. The comment and the `asks` doc comment ("How many times this showing of the page has asked and been answered") should say what is true, or `pageshow` should reset `asks` to 0.

### F7 — Low — Which of the heading and "You were signed out" takes focus is asserted nowhere

- On `/sign-in` after a session ended, the order is:
  1. `Heading`'s effect focuses the `<h1>` (it is an earlier sibling, `app/sign-in/page.tsx:14`).
  2. `SignInForm`'s effect calls `show`, a state change (`sign-in-form.tsx:21-26`).
  3. The notice's effect focuses the notice in the next commit (`notice.tsx:190-199`).
- So the notice wins, deterministically (reasoning). A screen reader may start on the heading and be cut off by the notice.
- J16 asserts the notice's text only (`journey:542-543, 558-559`), not focus. Its expectation is unchanged by this commit and passes.
- **Fix:** one `waitForFunction(() => document.activeElement?.id === "notice")` in J16.

### F8 — Low — Sign-out's 429 ignores `Retry-After` and bypasses `messageFor`

- **The sentence is true.** `TOO_MANY` says "in a minute"; the session limiter's window is 60 000 ms and its `retryAfterSeconds` is at most 60 (`apps/api/src/session-limit.ts:15-19, 53-57`). It matches section 4's row at note line 128.
- **The shape is odd.** `home.tsx:55` special-cases the constant, because `messageFor("session", …)` has no 429 row and would say GENERIC. A 429 row for the page in `messages.ts`, as `password` has at line 102, keeps R2's "one function" true.
- **Imports are clean.** `messageFor` is still used at `home.tsx:46` for 403 and busy. `GENERIC` is no longer imported in `home.tsx` or `password-form.tsx`, and typecheck agrees. No export is left unused.

### F9 — Low — Documents: what is said and not said

- **Section 10** says only what the code does, apart from F1's sentence about J21 and F2's contradiction with R8.
- **The ADR 0011 note** matches what I checked: both scripts exist in `tools/`, and the test at `ops.test.ts:1115-1117` looks at importers only.
- **STATUS:**
  - It lists five fixes "in the pages" and names G8 and T21 to T25 as not done.
  - It does not say that G10, G16 and G22 were answered by words only (section 10 and the ADR note), with no code or test changed. That is accurate by omission, but a reader of STATUS alone cannot tell.
  - It does not mention the G2 and G5 remainders (most of J19's rows held as functions only; M20, memory assigned while rendering, held by reading). If #411 lists them, they are still open and nothing says so.
  - "'Try again' cannot be pressed twice" is true by reading and held by no test (F3).
- **G17 remainder:** "No page yet (U7)" is removed from the US-D10 row. The US-D1 row still lacks the full stop before "M4 unit U7" ("…the seven routes of signing in M4 unit U7 (#407)"), which G17 named.
- **G18:** done. The title and header comment now say "before any effect has run", and the unknown branches are rendered (but see F4).
- **J9's comment:** it now says honestly that the sentence is not the longest. Section 6 still promises "with the longest message showing".

### F10 — Note — Heading focus, case by case (reasoning; J21 part 1 passes)

| Case | What happens |
|---|---|
| First page of a load | No focus. J21 asserts it. |
| A link, or `router.replace` | Focus on the `<h1>`. J21 asserts the link; J3 and J4 the moves. |
| A page that re-renders its `Heading` | Deps are `[]`, so the effect does not run again. |
| `/` loaded by somebody not signed in, sent to `/sign-in` | The `<h1>` is focused (it is the second heading of the load). Same as before the change. |
| Browser Back or Forward between client-side pages | The heading remounts and takes focus. Acceptable: it is a move to another page, and the note's section 6 does not exclude it. |
| bfcache restore | No remount, no focus. |
| `error.tsx` and `not-found.tsx` | Neither uses `Heading`, so they neither count nor focus. |

- `memory.moving` and `takeMoved` are fully removed; grep finds nothing in `apps` or `docs/design`.
- **Dev only:** under React strict mode the mount effect runs twice, so `arrived()` is called twice on the first page and the first heading of a load would take focus in `next dev`. Production is not affected. `next.config.ts` does not set `reactStrictMode`, and the app router's dev default is on (from knowledge).
- The counter is a module variable changed only inside an effect, so R6's rule holds and the server never counts.

### F11 — Note — `link-form.tsx` and `flushSync`, as read

- **No render path shows the form without a token.** `link` is "waiting" (button disabled), "none" (the not-complete sentence) or "held", and `token.current` and `link` are set together in `read()`.
- **`send` returns silently if `token.current` is undefined.** That is reachable only after `done` or `dead`, when the form is not rendered.
- **`hashchange`** runs the same `read()`, which reassigns `token.current` and `link`. I did not read the collapsed lines 36-54 where `done` and `dead` are reset; J-cases at `journey:320` and `:346` pass.
- **After a 204 or a dead link** the ref is undefined. The local `held` and the request body are garbage once `send` returns. Nothing else holds it.
- **`flushSync` is legal here.** `use-form.ts:124-135` calls `send(event.currentTarget)` synchronously inside the React event handler, and each `send` calls `flushSync` before its first `await`. That is an event handler, not a render or an effect. It also flushes the pending `setSending(true)`, which is harmless. `typed()` after it still reads the value: the input is uncontrolled and keeps its value across the type change, and J21 signs in with it.

### F12 — Note — The 403 path is not broken by the "asking" change

- `use-session.ts:48` turns only "unknown" into "asking". Called while "in" (`home.tsx:49`, `password-form.tsx`), the state stays "in" and the form does not unmount. J17 passes.
- M8 (set "asking" from every state) survives the no-build tests and, I think, J17 as well: `Home` keeps its notice state across its own early return, so the notice would still appear. On `/password` the form would unmount and the typed fields be lost; I do not know of a case that would see it. This is a guess.

## Sign-out answers against the note

| Answer | Shown | Right? |
|---|---|---|
| 204 | forget, to `/sign-in` | Yes |
| 401 | `ended`: forget ("ended"), to `/sign-in`, "You were signed out" | Yes (R7) |
| 403 | asks again, then the 403's sentence (out of date for `csrf-failed`, generic otherwise) | Yes (R8) |
| 429 | "Too many requests. Try again in a minute." | Yes (F8) |
| 503 `busy` | "The service is busy. Try again in a few seconds." | Yes; J21 asserts it |
| Anything else, status 0 included | "Signing out may not have worked. Try again." | Yes (section 10); J21 asserts the aborted request |

## J21, part by part: could it fail if the fix were reverted?

| Part | Could it fail? |
|---|---|
| 1. Link → heading focus | Yes: without `arrived()`, a link leaves focus elsewhere and `waitForFunction` times out. The first-load `not.toBe("H1")` catches "always true". |
| 2. Shown password hidden before sending | Only for `setShown(false)` removed. **Not** for `flushSync` removed (F1). |
| 3. Second failure focuses the sentence | Yes: without the focus, or with `asks > 0`, or without `tabIndex`. It does not hold "Loading." or the turn check. |
| 4. Sign-out unsure / busy | Yes for both sentences, and for staying on `/`. It does not cover 429. |

If J21 fails midway, its routes stay in place and J20 runs after it on the same page; a failure would cascade. Minor.

## Mutant table

"Typecheck fails" is in every case an unused import or an unreachable branch that the mutant left behind, not the behaviour being noticed; I do not count it as a kill.

| # | Mutant | Typecheck | No-build tests | Browser would catch? (reasoning) |
|---|---|---|---|---|
| M1 | sign-in: `flushSync` removed, plain `setShown(false)` | fails (unused import) | survived | No (F1) |
| M2 | sign-in: `setShown(false)` removed altogether | ok | survived | Yes, J21 part 2 |
| M3 | link-form: `flushSync` removed | fails (unused import) | survived | No |
| M4 | password-form: `flushSync` removed | fails (unused import) | survived | No |
| M5 | unknown: `asks > 1` → `asks > 0` | ok | survived | Yes, J21 part 3 |
| M6 | use-session: turn check dropped | fails (artefact) | survived | No |
| M7 | use-session: no "asking" while the question is out | ok | survived | No |
| M8 | use-session: "asking" set from every state | fails (artefact) | survived | Probably not (F12, a guess) |
| M9 | `memory.arrived()` always false | ok | survived | Yes, J21 part 1, J3, J4 |
| M10 | `memory.arrived()` always true | ok | survived | Yes, J21 part 1 |
| M11 | link-form: token kept after 204 | ok | survived | No, not observable |
| M12 | link-form: token kept after a dead link | ok | survived | No, not observable |
| M13 | home: 503 busy gets SIGN_OUT_UNSURE | ok | survived | Yes, J21 part 4 |
| M14 | home: 429 gets SIGN_OUT_UNSURE | fails (unused import) | survived | No |
| M15 | home: no answer says GENERIC | ok | survived | Yes, J21 part 4 |
| M16 | unknown: button has no `type` | ok | **KILLED** (`forms.test.tsx` R7, both pages) | n/a |
| M17 | unknown: sentence has no `tabIndex` | ok | survived | Yes, J21 part 3 |
| M18 | home: unknown state also shows the address in memory | ok | survived | No (F4) |
| M19 | SIGN_OUT_UNSURE says "You are still signed in" | ok | survived | Yes, J21 part 4 (exact text) |
| M20 | link-form: a link with no token shows the form | ok | survived | Yes, `journey:320, 346` |

Totals: 20 valid; 1 killed by a no-build test; 19 survive them. Of those 19, by reasoning, 9 would be caught by the browser cases (M2, M5, M9, M10, M13, M15, M17, M19, M20) and 10 by nothing (M1, M3, M4, M6, M7, M8, M11, M12, M14, M18).

## What holds

- Typecheck, 146 + 13 no-build tests and all 32 browser cases pass on the commit.
- No password or token is kept, shown or sent where it should not be. The token is in a ref, cleared on both spent paths, and never rendered.
- No form can be submitted by the browser: `Unknown`'s button is typed and outside any form, and a test holds that.
- No page is stuck forever; the worst case is "Loading." until the browser's own timeout (F5).
- The 403 path still keeps the form and its notice.
- Every sign-out answer gets a sentence that is true, and "in a minute" matches the limiter's 60-second window.
- `memory.moving`, `takeMoved` and `STILL_SIGNED_IN` are gone from the code.
- `flushSync` is called from an event handler, before the first `await`, in all three forms.
- The ADR 0011 note and section 10 describe the code, apart from F1 and F2.

Scratch file outside the repo: `/tmp/mut411/run.py` (the mutant runner).

---

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: the dashboard's tests, the type check, the
browser cases (32 passed) and `make check`, after the fixes.

| # | Answer |
| --- | --- |
| F1 | Fixed. J21 now reads the field's type inside the page, in the call to `fetch` that makes the request. **The author ran the mutant in a browser:** with `flushSync` taken out of the sign-in form the case failed (`expected 'text' to be 'password'`); with it back, it passes. Section 10 says the other two forms are looked at by no case. |
| F2 | Fixed: R8 points to section 10. |
| F3 | Fixed in part. J21 holds the answer to "Try again" and asserts "Loading." and no button; it gives sign-out a 429. Not fixed, and said in section 10 as held by reading alone: the dropped older answer, and the token let go. `flushSync` on the other two forms: no case. |
| F4 | Fixed: the case fills memory with a person before rendering the unknown state. |
| F5 | Not fixed; said in section 10. A time limit on every call is a change to `lib/api.ts` that deserves its own look. |
| F6 | Fixed in the comments: they say what `asks > 1` means. |
| F7 | Fixed: J16 asserts that focus ends on the notice. |
| F8 | Fixed: `messageFor` has the 429 row for the page, and `home.tsx` no longer names the constant. `Retry-After` is not shown: the window is one minute. |
| F9 | Fixed: STATUS says what was answered in words only and what is still open; the full stop in the US-D1 row. Section 6's "with the longest message showing" is not corrected (G8 stays open in #411). |
| F10 to F12 | Read. Nothing changed. |
