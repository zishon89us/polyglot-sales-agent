# Gate 4 review: a browser step's own time limit

## Verdict

**Pass, no High finding.** The change is complete (all five contexts covered) and hides no failure. Three Medium findings limit what it delivers; none blocks the merge.

Read only: four files read, nothing run. Statements about Playwright and vitest behaviour are from knowledge of the libraries, not from the installed versions.

Paths: `/tmp/review-s.diff`; `/home/claude/polyglot-sales-agent/apps/dashboard/browser/setup.browser.test.ts` ("setup"), `users.browser.test.ts` ("users"), `vitest.config.ts`.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| T1 | Medium | setup:109, 333, 406; users:108, 772 | A step that takes 15 to 30 s in a case that otherwise finishes under 30 s passed before and fails now. I found no step that legitimately waits that long, so it is not High, but the cold first `goto` of each file is the candidate. | Old limit was Playwright's 30 s default, equal to `testTimeout: 30_000` (vitest.config.ts:10). Whether the app is prebuilt was not checked: the header says "the built app" (setup:1-2), but it is started with `PSA_ENV: "development"` (setup:36). | Check CI step durations before merging, or state the narrowing in the PR. |
| T2 | Medium | setup:22-26; users:20-24 | The comment promises more than the change gives. A hang is named only if it starts in the first 15 s of the case, and only for steps that take a timeout. | A 14 s `goto` followed by a hanging `fill` fails at 29 s, 1 s inside the limit. Two slow steps followed by a hang still die silently at 30 s. Uncovered steps are listed under question 2. | Reword to "a locator action, a navigation or a wait for an address". Consider 10 s, or raise `testTimeout`, for more margin. |
| T3 | Medium | setup:128, 150, 156; users:131, 149 | An `expect` that throws inside a route handler leaves the request unanswered. The change then names the step that waited, not the cause. | setup:128 throws before `saves.push` (130) and `json` (131). At setup:581-583 the next step is `waitForURL`, which would report "Timeout 15000ms" while the real failure (the header check) is at best an unhandled rejection. | Out of scope here; open an issue. Catch in the handler, record the error, answer 500, and assert that none was recorded. |
| T4 | Low | setup:26; users:24 | The constant is written twice and not tied to `testTimeout`. "Half a case's own time" goes stale if the config changes. A sixth `newContext` would silently lack the limit. | vitest.config.ts:10; five separate `setDefaultTimeout` lines in the diff. | One shared helper that makes a context, or derive the value from the config. |
| T5 | Low | vitest.config.ts:6-12 | Nothing stops the two files running at once, each with its own app, stand-in API and Chromium. On a small runner this is a plausible source of the slowness itself. | No `fileParallelism` or pool setting in the config; `beforeAll` at setup:33-42 and users:31-40. | Check whether the CI timeouts coincide with both files running; try `fileParallelism: false`. |
| T6 | Low | the PR | Nothing shows the new message was seen once. | The diff has no test, and none is practical. | Paste one deliberate failure (a wrong locator) into the PR. |

## Question 1: coverage

Complete. `newContext` appears five times, each followed by `setDefaultTimeout`:
- setup:108-109, 332-333, 405-406
- users:107-108, 771-772

There are no multi-line `newContext({` calls, no `browser.newPage()`, no `page.setDefaultTimeout` or `setDefaultNavigationTimeout` that would override it, and no popups. Every page comes from `context.newPage()` after the limit is set. `AxeBuilder({ page })` (setup:1236, users:983) uses the same page; I did not check whether it opens another page internally.

## Question 2: what the limit applies to

**Covered (15 s, error names the call and locator):**
- Locator actions: `fill`, `click`, `press`, `selectOption`, `uncheck`.
- Locator reads that wait for the element: `textContent`, `getAttribute`, `inputValue`, `isDisabled`, `isChecked`.
- `page.goto`, since no navigation timeout is set separately.
- `page.waitForURL` and `page.waitForSelector` (the latter is not used).

**Not covered (still silent to 30 s if they hang):**
- `page.evaluate` and `evaluateAll` (setup:192, 203, 257, 301, 364, 379, 839, 857, 1239; users:169, 199, 228, 930, 986). They hang if the page is mid-navigation or the renderer is stuck.
- `new AxeBuilder({ page }).analyze()` (setup:1236; users:983).
- `context.close()` in every `finally`, plus `browser.newContext`, `context.newPage` and `page.route` (setup:108-122). These are protocol calls with no limit, so a stalled Chromium hangs here.
- `page.content()`, `page.title()`, `count()`, `allTextContents()`. They do not wait, but have no limit against a stuck browser.
- `route.fulfill` and `route.continue`, and the `await held` / `await ended` / `await leaving` promises in handlers (setup:355, 422, 427, 694; users:662, 709, 786, 914). These do not block the test body, and every `finally` releases them before closing. I did not confirm whether `context.close()` waits on a pending handler.
- `page.waitForTimeout` is a fixed 200 to 300 ms sleep and is unaffected.

**`expect.poll` is vitest's, with its own 1 s default.**
- Polls over counters or `count()` already fail readably in 1 s.
- Polls whose callback is a waiting locator read on a missing element (for example setup:211, 296, 481) behave by vitest version. Either the poll rejects at 1 s, or it awaits the last attempt, which now ends at 15 s with the locator named instead of dying silently at 30 s. Not checked which.

## Question 3: can 15 s fail a passing case?

Not by design. Every held response is released by the test, not by time, and the longest fixed wait is 300 ms. The one `goto` with a response held (setup:431) correctly omits `networkidle`. The only exposure is T1.

## Question 4: plausible causes of the 30 s hang

Common path: `open()` → `fill #field-currency` → click "Save" (setup:566-567, 581-582, 705-706, 759-760, and 474-476 with a `selectOption` between). None of these cases waits for the region to be "here" first; they rely on `networkidle` meaning the page is drawn. "A different case each time" points at the shared steps or the runner, not case logic.

1. **`goto(..., { waitUntil: "networkidle" })` slow or never idle (setup:164).** Only `**/api/v1/**` is routed (122); scripts and assets hit the real app, which shares the runner with the stand-in API, Chromium and possibly the other file's trio (T5). A request left unanswered by a thrown handler also prevents idle. Readable now: yes, as `page.goto: Timeout 15000ms exceeded`, but without naming the request that stayed open.
2. **`networkidle` settles before the page has asked for anything.** Idle is 500 ms without requests. On a starved CPU, script execution after the last chunk can exceed that, so `open()` returns with no form drawn. `fill` then waits for `#field-currency` (566, 581, 705, 759) with what is left of the 30 s. Readable now: yes, if `goto` left more than 15 s.
3. **The form is never drawn.** This happens if the session or tenant reading ended as "failed", or as an agent. Readable now: yes, `fill` names `[data-form="settings"] >> #field-currency`.
4. **"Save" not actionable.** `click` retries until the button is enabled, stable and unobscured. The page does disable buttons during a save (setup:728), and the channel region arriving late can move the layout. Readable now: yes, and best of all, since the call log says which check failed. I could not read the component to confirm a disabled-until-effect state.
5. **The save never leaves, then a long wait.** This arises if the typed value is wiped by a late re-draw, or setup:128 throws (T3). Cases that poll `saves.length` (707, 761) or the form count (568) fail readably in 1 s today. The case at setup:581-583 goes straight to `waitForURL` and hangs the full 30 s. Readable now: the step yes, the cause no.
6. **Chromium stalled in `newContext`, `newPage` or `context.close`.** Readable now: no.

If either CI failure was the case at setup:578, cause 5 is the first suspect. Otherwise causes 1 and 2 are, and the fix to consider afterwards is replacing `networkidle` with an explicit wait for the settings region in `open()`.

## Question 5: the comment and "This fixes nothing"

- "Half a case's own time" matches vitest.config.ts:10 today, but nothing enforces it (T4).
- "Fails saying what it waited for" is true only for the covered steps and only inside the first 15 s (T2).
- "This fixes nothing" is not in the diff, so I judged it as stated in the brief. It is accurate as to cause: no hang is removed. It is not the same as "changes nothing": failures arrive at 15 s, and T1's window turns a pass into a fail.

## Not checked

- The installed Playwright and vitest versions.
- `apps/dashboard/test/process.ts` and `harness.ts`, and so whether the app is prebuilt.
- The page components.
- The CI logs of the two timeouts.
- Whether `@axe-core/playwright` opens a page outside the context.
- Whether `context.close()` waits on pending route handlers.
- Whether the two files actually run in parallel in CI.

## Author's response

No High finding, so no narrow review follows; the fix below is checked by the author only.

| Id | Answer |
| --- | --- |
| T1 | Said in the pull request: a step that took between fifteen and thirty seconds passed before and fails now. In the CI runs read, no case of these files took more than about two and a half seconds; the app is built before the browser job starts (`make browser` builds first) |
| T2 | Fixed: the comment says which steps have the limit, and that a wait that begins late in a case can still outlast the case |
| T3 | Not done here; written into #447 as a way a request can stay unanswered. Neither CI failure was the case the review names for it (line 578) |
| T4 | Not done: two files, one constant each |
| T5 | In #445, which makes the browser files run one at a time. It is not shown that load was the cause |
| T6 | Done: the message of one deliberate failure is in the pull request |

The review's list under question 4 is copied into #447: it is the best account so far of where the hang can be.
