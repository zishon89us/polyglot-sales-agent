# Gate 4 (code) review: `/setup`, showing (m4-u18a, second slice)

**Verdict: changes requested.** One High (G1): the tenant and channel held in state are drawn again for one commit under whatever session answers after a `pageshow` from the browser's cache. It is found by reading only; no test here can exercise it. Everything else is Medium or Low. Unit tests pass at baseline (219/219), and `git status --short` is empty.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | High | `apps/dashboard/components/setup.tsx:242-244`, `use-setup.ts:34,57-62` | A previous reading is drawn under a new session (P2, P4). | `Setup` stays mounted and `usePart` state is only reset inside `ask`, which the effect calls after commit. Sequence: `in` with parts `here` → `pageshow` persisted → `asking` (regions hidden, parts kept) → session answers 200 for another person or tenant → the regions are committed with the OLD values → only then the effect sets `asking`. The same happens via `unknown` → "Try again" → `in`. An answer still in flight when `pageshow` fires is also stored and drawn the same way. | Move `useSetup` and the regions into an inner component mounted only while `who.state === "in"`, so its state is dropped on any `asking`/`unknown`. Bump the turn in a cleanup. Add a browser case: dispatch `pageshow` with `persisted: true`, change the session's answer, hold `/tenant` unanswered, and assert no old value is in the body. |
| G2 | Medium | `use-setup.ts:30-62` | The hook has no test at all. | `setup.test.tsx:35` mocks `useSetup`; there is no `use-setup.test`, and no jsdom in the repo. The turn counter (P4a, which the design review's answer D7 says has "a component test") and "one that fails leaves the other" rest only on the browser test, which never orders two answers. A mutant removing `mine !== turn.current` would survive everything. | Test `usePart` in the browser with two held routes answered out of order, or extract the turn logic to a plain function and unit test it. |
| G3 | Medium | `apps/dashboard/browser/setup.browser.test.ts:189` | The test's title claims the failed part "takes focus"; nothing asserts it. | No `document.activeElement` check in the file. Mutant k (remove `ref.current?.focus()`) survives the unit tests and would survive this test as read. | Assert the active element is the settings region's `.notice` after the failure, or drop the claim. |
| G4 | Medium | `setup.tsx:36-41` (`Failed`), `:71-73` (`Region`) | Focus handling departs from U7 section 6 in three ways. | (1) The tenant feeds two regions, so two `Failed` mount together; effects run in tree order and the settings region's sentence wins, skipping the state region's. The focused sentence does not say which region it is about. (2) `Failed` focuses on first load, taking focus from the `h1` (`Heading`) or wherever the person was; `Unknown` deliberately does not (`asks > 1`). (3) After "Try again" the focused button is unmounted; on success nothing takes focus, so it falls to `body`, and "Loading." is never announced. | Focus only after a press of "Try again" (not on first load), and only one sentence per reading. On success after a retry, move focus to the region's `h2` (`tabIndex={-1}`; the CSS rule `h2:focus-visible` is already there and is dead today). |
| G5 | Medium | `setup.tsx:83-95`, `lib/setup-messages.ts:55-62` | Owner and agent are told to do things the page gives no way to do. | The missing list shows "The WhatsApp number's credentials are not verified. Enter them.", "Choose the currency…" and so on, with no form on the page, to an agent too. 10b's "Nobody is told 'Enter them below.' yet" is true word for word, but "Enter them." is shown and the browser test asserts it (line 124). The sentences are section 4's and not false. | Either accept it for this slice and say so in 10b, or add one sentence for the owner that the forms come later. Maintainer's call. |
| G6 | Low | `use-setup.ts:36-45` | After a 401 on one part, the other part is still drawn. | `ended` navigates, but a 200 for the other part arriving before the move sets `here` and is drawn; values already drawn stay until `/sign-in` loads. The browser test (line 231) checks "no Noor" only after the URL is `/sign-in`, so it cannot fail on this. | Have `ended` put the page in a "leaving" state that draws nothing (falls out of G1's fix if `leave` sets `who` to `asking`). |
| G7 | Low | `use-setup.ts:53` | `over.current = ended` is written during render. | Against React's rule on refs; harmless here because every `ended` closes over the same stable `leave`. Biome's recommended set and `boundary.test.ts` do not forbid it; R6 is about the token, address and role only. | Make `ended` a `useCallback` in `use-session.ts` and drop the ref, or assign in an effect. |
| G8 | Low | `use-setup.ts:36-45` | No cleanup on unmount. | An answer after leaving the page calls `ended`, so a 401 moves the person from another page via an unmounted component; `setPart` after unmount is a no-op. | Bump `turn` in an effect cleanup. |
| G9 | Low | `setup.tsx:120`, `:143` | `key` built from the API's values. | `api.ts` does not remove duplicates: `template_languages: ["ar","ar"]` or two equal periods give duplicate keys (a React warning, and wrong reuse on update). Keys never reach the DOM. | Use the index; the lists are drawn whole each time. |
| G10 | Low | `setup.tsx:99`, `:142-147` | Empty values show an empty `dd`. | `api.ts` accepts `""` for `currency` etc. and `[]` for `template_languages`; "Not set." is shown only for `undefined`. | Treat `""` and `[]` as not set, or leave and note it. |
| G11 | Low | `setup.tsx:179`, `api.ts:325-326` | `dateTime` may hold a string that is not a valid HTML datetime. | `Date.parse` in Chrome accepts loose forms. It is an escaped, non-address attribute and P9 asks for it, so no harm. | Optionally require an ISO form in `channelOf`. |
| G12 | Low | `setup.test.tsx:214` | Two `UntrustedText` uses are not held by a test. | Mutant o (closing time written bare) survives: only `09:00` is checked. An unknown tag in `template_languages` is not checked either. | Add `12:00` and an unknown template tag to the assertions. |
| G13 | Low | `setup.tsx` (literals) | Words outside `lib`: "Pack", "Loading.", "Try again", "Back", the three headings. | P1/R2 put sentences in `lib`; the guard does not check it. 10b does list them. | Move to `setup-messages.ts` if R2 is meant to cover labels. |

## Answers to the questions with no finding

- **P2, first render.** `asking` returns only "Loading." and `unknown` only `Unknown`; no region or value is drawn (mutant a caught). `useSetup` first calls the API in an effect once `signedIn` is true; it cannot call when nobody is signed in. Server markup holds only the `h1`, the `noscript` and "Loading.".
- **Effect.** `ask` is stable (`read` is a module constant, `isOver` has no dependencies), so the effect runs only when `signedIn` changes. No loop. Strict mode in dev asks twice and the first answer is dropped. Fast presses of "Try again" each raise the turn; only the last answer is used.
- **P8 / X1.** Every API value goes through `UntrustedText`: name, pack, time zone, unknown language tags (default and template), currency, contact, email, opening and closing times, both identifiers, the hint. Known tags show the page's own name. The time's text is made by `Intl`, not the API. The only API value in an attribute is `dateTime`; none is in `id`, `href`, `aria-*`, `data-*`, `className` or `title`. `tenant.name` (top level) is never shown.
- **`When` cannot throw** for a real answer: `api.ts` rejects a value whose `Date.parse` is NaN in the same browser, so `new Date(at)` is valid and `format` does not raise.
- **Sentences.** State, the eleven channel statuses, the facts (null business account, no hint, no time) and `missing: []` match section 4. "Enter them below." is never shown (`canEnter={false}`; mutant c caught). The labels match 10b word for word.
- **Structure.** One `h1`, then three `h2`; each `section` has `aria-labelledby` (untested: mutant l survives, and axe would not flag it). `dl > div > dt + dd` is valid, as is `ul` in `dd`. "Back" is a literal `href="/"`.
- **P5.** An agent sees the same three regions plus "Only an owner can change these." above them; an owner sees exactly the same minus that sentence. No form, field or submit for either.
- **Documents.** 10b and the STATUS entry are true of the code, apart from the nuance in G5. No test asserts the home page's old sentence (`not built yet` appears only in `home.tsx`).

## Mutants (unit command as given, about 3 s each)

| Mutant | Result | Caught by |
| --- | --- | --- |
| a: regions drawn when `unknown` | killed | "while that is being asked, and when it could not be told…" |
| b: `value()` without `UntrustedText` | killed | "a text the page did not write is written as characters…" |
| c: `ownerOnly` always shown | killed | "P5: an agent is told…" and "a fact the answer does not hold…" |
| d: `StateOf` shows the codes | killed | "not answering: the sentence, then one item…" |
| e: `weekday === at` | killed | "each of the eight and the pack has its label…" |
| f: token fact with null hint | killed | "a fact the answer does not hold is not shown…" |
| g: `Failed` drawn in a `here` region too | killed | "each part by itself…" (substituted: a failed part has no value to draw) |
| h: `useSetup(true, …)` | killed | "the parts are asked for only once somebody is signed in" |
| i: `When` starts with the API's text | killed | "the facts: the two identifiers and the hint…" |
| j: owner and agent sentence swapped | killed | "P5: an agent is told…" |
| m: phone number ID bare | killed | "the facts…" |
| n: opening time bare | killed | "a text the page did not write…" |
| p: unknown tag bare | killed | "a text the page did not write…" |
| q: no `dateTime` | killed | "the facts…" |
| k: `Failed` does not focus | **survived** | nothing (G3) |
| l: no `aria-labelledby` | **survived** | nothing |
| o: closing time bare | **survived** | nothing (G12) |

One further mutant (business account ID bare) did not compile and is not counted.

## The browser test, as read

- The selectors match the markup: `[data-region]` and `data-state` on `section`, `.notice` inside the region, `time[datetime]`, `[data-only-an-owner]`. The `li` locator in the state region does not pick up the hours' `li`s. The text "Monday: 09:00 to 17:00" is what `textContent` gives.
- Each of these could fail: the three GETs, the missing list, no `img`, the time's text equal to the browser's own, the agent's sentence, the retry sequence with call counts, the move to `/sign-in`, axe and 360 pixels.
- Weak: "takes focus" is unasserted (G3), and "no Noor" after the 401 is checked on the sign-in page (G6).
- 10b's claims that rest only on this test: the three GETs once each, the time written by the browser, a part failing and being asked again, the accessibility pass, 360 pixels, and markup-as-characters in a real DOM.

## Not checked

- The browser tests, the build and the typecheck were not run. G1 is from reading; I did not observe whether the stale commit is painted (passive effects normally run after paint, so one frame is likely).
- Whether a browser's cache restores `/setup` in practice given the server's cache headers; `use-session.ts` handles `persisted`, so the design treats it as reachable.
- `lib/api.ts` beyond the two shape checks, and `setup-messages.test.ts`.
- Contrast and visual layout of the new CSS; the paint time.

## Author's response

G1 was High. A narrow review checked its fix; its report follows the table. The others are checked by the author only.

| Id | Answer |
| --- | --- |
| G1 | Fixed as proposed: the regions and what reads them are `SignedIn`, mounted only while the session is `in` and keyed by the session's forgery token, so another session starts it afresh. A browser test fires `pageshow` (persisted) with another session answering and `/tenant` held, records every drawing of the body with a MutationObserver and finds the first reading in none. Author's mutant (the old state kept while asking) fails it. |
| G2 | Fixed the second way: the turn logic is `lib/turns.ts`, with tests for two answers in either order. The design answer D7's "component test" is this one. That one part's failure leaves the other is still only the markup test and the browser's. |
| G3 | Fixed: the browser test asserts the active element after the second failure (the sentence) and after the answer (the heading), and that nothing has focus on first load. |
| G4 | Fixed as proposed: no focus on first load; a failed tenant reading is said once (the settings' region is not drawn); after "Try again", focus goes to the sentence or to the region's `h2`. "Loading." is still not announced: not done. |
| G5 | Accepted for this slice and said in 10b. The forms are the next two pull requests of this batch. |
| G6 | Fixed: once a 401 was met, `useSetup` gives out both parts as `asking`. A browser test, added after the narrow review, holds the way to the sign-in page and looks at the page being left. |
| G7 | Fixed: assigned in an effect. |
| G8 | Fixed: leaving takes a turn. |
| G9 | Fixed: index keys. |
| G10 | Fixed: `""` and `[]` are "Not set.", with a test. |
| G11 | Not done: harmless as the review says. |
| G12 | Fixed: `12:00`, `24:00` and an unknown template tag (twice) are asserted. Mutant l's gap also: `aria-labelledby` is asserted. |
| G13 | Fixed: `PAGE_WORDS` in `lib/setup-messages.ts`. |

## The narrow review of G1's fix

It ran as "Part B" of the review of the next pull request, by a reviewer that did not write the fix. Its words, unedited but for the level of its headings (the line numbers are that pull request's, which is built on this one):

### Part B

**G1: fixed.**

- **(a) No value read under one session can be committed under another.** `Setup` returns a `<p>` or `Unknown` for `asking` and `unknown`, so `SignedIn` and all its state unmount on those paths: `pageshow`, and `unknown` then "Try again".
  - `who` can go from `in` X straight to `in` Y: `ask` only sets `asking` when coming from `unknown`, and `askWho` calls it after a 403. In that case `key={who.session.csrfToken}` remounts `SignedIn` in the same commit.
  - Two sessions sharing a token is not possible in practice: `apps/api/src/auth.ts:333` makes each session's token from 32 random bytes at sign-in, the only creation site I found.
  - Same session with a changed role keeps the mount, which is P5's intent.
- **(b) An old mount's reading cannot reach the new one.** The cleanup takes a turn, so `newest(mine)` fails before `over` is called: no state set, no `ended`. The exception is a form's save, not a reading (A13, Low).
- **(c) The browser case would fail on the old code and does not pass vacuously.** The old `Setup` kept the parts and committed the regions before the effect re-asked, so the observer would record "Asia/Riyadh". The case asserts `drawn.length > 0` and waits for the new mount's `asking`. It covers only the `pageshow` path with no reading in flight.
- **(d) Nothing touched is broken.** `Region` focuses only after a press, and its ref resets on remount. The settings region is still left out when the tenant failed (`setup.tsx:329`). `asked.current ??= turns()` is the accepted lazy ref initialisation. The `latest` ref is written in an effect.

#### New finding

| Id | Severity | Where | What is wrong | Fix |
| --- | --- | --- | --- | --- |
| B1 | Medium | `components/setup.tsx:375`; `components/use-setup.ts:290-296,329-331` | Three parts of the fix are held by no test. Removing the `key` (M9), the cleanup's turn (M13) or `gone` (M21) passes the unit command, and would pass the browser cases as read. The `key` is the only guard on the direct `in` X to `in` Y path. No test title claims these, so this is a gap, not a false claim. | A component test with a DOM: change the session's token with no `asking` between and assert nothing old is drawn; unmount with a reading in flight and assert `ended` is not called; a 401 reading hides both parts. |

#### What was read

`components/setup.tsx`, `use-setup.ts`, `use-session.ts`, `lib/turns.ts`, the G1 browser case, `setup.test.tsx` lines 40-110, `apps/api/src/auth.ts` (token creation and the session body), and the Part B diff for `setup.tsx` and the start of `use-setup.ts`.

Not checked: whether the API can change a live session's user or tenant in place; `lib/memory.ts`; `turns.test.ts`.

## Author's response to the narrow review

| Finding | Answer |
| --- | --- |
| B1 | Partly fixed, checked by the author only. `gone`: a browser test holds the way to the sign-in page and finds nothing of the tenant on the page being left; a mutant without `gone` fails it. The `key`: in this pull request nothing takes the session from one to another with no `asking` between, so the test is in the next one, where a refused save does. The cleanup's turn is held by no test: said here, not fixed. The repository has no DOM for component tests; these are browser tests. |
