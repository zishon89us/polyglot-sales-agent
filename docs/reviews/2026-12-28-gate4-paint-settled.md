# Gate 4 review: the settled reading of the largest paint (#449, #452)

Reviewer: an independent subagent that did not write the change, read
only, on 2026-12-28. It read the fix to #449 made after that pull
request's first review (Part A) and the same reading applied to the
sign-in journey in #452 (Part B). Its report is below, unedited. The
author's response follows it.

---

# Review: settled LCP reading (paintOf and J10)

**Verdict: not ready to merge.** The reading logic is correct, but the setup case's name states a fact it never asserts (Q1), and no post-change J10 figure is shown although its `/` reading will rise sharply (Q2). Nothing was run; everything is from reading the six files.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| Q1 | High | setup-journey.browser.test.ts:325, 335-336 | The name says "NFR-P4 is not met by the setup page", but the case only asserts `> 1000` and `<= 6000`. It passes when the page meets NFR-P4. | The author's own response says that locally, with settings saved, the heading stays largest at 1,224 ms. This case runs last in the file ("over the whole run"), so that is probably its state. A reading of 1,224 ms passes a test named "not met". | Rename to what is held: "largest paint is recorded and under 6 seconds; NFR-P4 not asserted here (#451)". Do not use `test.fails` with `<= 3000`: the result depends on the fonts. |
| Q2 | High (risk, no figure supplied) | journey.browser.test.ts:923-956, 969-970 | J10 now reads after the session-dependent content, still against 3,000 ms. Nothing supplied shows J10 was run with the new reading, and the author's response does not mention J10. | The earlier review's P3 says CI's old `/` figure, 1,192 ms, was a server-sent element read early, and that the local figure was 3,068 ms (a failure). The settled reading removes the early read. Anything drawn after the session has a floor of 1,687.5 ms; `/users` gives 2,744 ms in CI and 2,916–2,940 ms locally. | Get the logged J10 figures for both pages from a CI run of this branch before merging. If `/` is over or near 3,000 ms, treat it as `/setup` was treated (#451) rather than merging a flaking case. |
| Q3 | Medium | real.ts:272-284; journey.browser.test.ts:936-948 | The settle is a fixed 1.5 s window, not a test of finality. A miss makes the figure smaller, so the case passes. | The timer is wall-clock but the main thread runs at ×4, so 1.5 s buys about 375 ms of unthrottled work. The author found 500 ms insufficient locally; a runner twice as slow halves the margin again. Each later request costs 562.5 ms, so a chain of three after `usable` (≥ 1,687.5 ms) is outside the window, and two fit only if transfer and ×4 render take under 375 ms. On `/setup` a miss reads about 1.2 s, the same as the legitimate "heading is largest" state. | Settle on quiet, not a constant: restart the timer in the observer callback, resolve after 1.5 s with no new candidate, cap at about 10 s. Better still, also wait for no in-flight requests. Assert or log the gap between the last candidate and the read. |
| Q4 | Medium | setup-journey:335; users-journey:266; journey:967-968 | The lower bounds cannot fail for the reason the author gives for P6 ("a paint … read as the first tiny candidate fails"). They fail only on −1. | The first candidate is the server-sent H1 at 1,224–1,232 ms, which is over 1,000. In J10, nothing can paint before the document's 562.5 ms latency, so `> 500` is equivalent to "an entry exists". No legitimate `/sign-in` paint is under 500 ms, so the bound is not wrong, only weak. | Return the candidate count and assert `>= 1`; drop the magic numbers. An early read is caught by Q3's fix, not by a floor. |
| Q5 | Low | journey.browser.test.ts:904-957 | J10 has no `try/finally`. A throw from `waitForSelector` or `evaluate` leaves the throttled context open for the "over the whole run" cases that follow. | `fresh.close()` at line 957 is reached only on success; `paintOf` has the `finally` (real.ts:292-294). | Wrap as in `paintOf`, or have J10 call a shared reader. |
| Q6 | Low | real.ts:261-288; journey.browser.test.ts:926-952 | The `evaluate` promise has no bound of its own. If `requestAnimationFrame` never fires, it hangs to the 180 s limit with no message. | Nothing races the two-frame wait. | Race against a timer that rejects with a message. |
| Q7 | Low | real.ts:229-233; review file, P6 row of the response | The comments are stale. The doc comment says J10 reads "at the moment `usable` appears", which this diff changes. The P6 response says "No timer was added: with no entry the case ends at its time limit"; the timer now exists and no entry gives −1. | Diff lines 9-11 against real.ts:229-230. | Correct both. |
| Q8 | Low | real.ts:261-288 and journey.browser.test.ts:926-952 | The 25-line reader is duplicated verbatim. A fix to one (Q3) will drift from the other. | The two blocks are identical. | Export the page function from real.ts and use it in J10. |

## Answers with no finding

**1. Is the settled reading correct?**
- **Late observer with `buffered: true`:** reliable. The buffered entries are delivered in one queued callback well before the 1.5 s timer.
- **`takeRecords()`:** it drains the same queue the callback drains, so it cannot duplicate or reorder. A new candidate is emitted only when larger than the last, so `seen.at(-1)` is both latest and largest.
- **`startTime` against `performance.now()`:** same time origin (navigation start), so comparable. For text, `startTime` is the render time.
- **User input:** none. `waitForSelector`, `evaluate`, `requestAnimationFrame` and `setTimeout` generate no input or scroll, so candidates keep coming.

**2. Element of the worst load**
- **`paintOf` (`>` against −1):** correct. The first load is always taken; a tie keeps the earlier load; a load with no entry (−1) is never taken.
- **J10 (`>=` against `Math.max(-1, ...paints)` before the push):** correct. The first load compares against −1; a tie takes the later load. In both, the element belongs to a load whose time equals the returned maximum.

**3. Upper bounds**
- **`/setup` `<= 6000`:** can fail on a real regression; CI's figure was 3,336 ms.
- **`/users` `<= 3000`:** can fail. The earlier P1 stands unchanged: the margin is 256 ms in CI and 60–84 ms locally, so local runs will flake.

**4. Time limit**
- **`paintOf`:** five loads at about 4 s to `usable` plus 1.5 s settle plus set-up is roughly 30–40 s.
- **J10:** ten loads is roughly 50–70 s. Both are inside 180 s unless a `waitForSelector` nears its 30 s limit, which fails anyway.

## Part A: P2/P4/P6/P7 fixed or not

- **P2: fixed as described, not as concluded.** Two frames, a late buffered observer, 1.5 s, `takeRecords`, last candidate, all candidates logged (real.ts:261-288). The reading is no longer taken at the first callback. Finality is still unproven (Q3).
- **P4: fixed.** real.ts:289-291 keeps the element of the load with the maximum.
- **P6: partly fixed, and not for the stated reason.** The −1 is now reachable through the P2 timer, so `> 1000` can fail on "no entry". It cannot detect an early read (Q4).
- **P7: fixed.** users-journey.browser.test.ts:247 is `> 5`, as J9 (journey.browser.test.ts:813).

## Not checked

- Anything at run time: no figure reproduced, and no J10 figure exists in the supplied files.
- Why 500 ms was not enough locally. A font fetched on first use by the settings block would explain it, but I had no CSS or page source.
- Whether any page fetches after `usable`; the page components were not supplied.
- Whether headless Chromium keeps `requestAnimationFrame` running in a fresh context while older contexts are open (assumed yes).
- The vitest config, the CI workflow, and the notes and STATUS files.

---

## Author's response

The fixes are checked by the author only; no further review was run.

| Id | Answer |
| --- | --- |
| Q1 (High) | **Fixed in #449.** The case is named for what it holds: the paint is recorded and under 6 seconds, and NFR-P4's 3 seconds are not held here (#451). CI's run of #449 with the settled reading: 3,412 ms, a term of the settings |
| Q2 (High) | **Answered in #452 with CI's figures,** which that pull request gives; it is not marked ready before they are read |
| Q3 | **Fixed in #449:** `settledPaint` waits until 1.5 seconds have passed with no new candidate, ten seconds at most. It does not wait for requests in flight: a block brought by a request more than 1.5 seconds after the last candidate is still missed, and the function's comment does not claim otherwise |
| Q4 | Fixed: the cases hold that there was at least one candidate; the floors are gone |
| Q5, Q8 | Fixed in #452: J10 calls `settledPaint` and closes its context in a `finally` |
| Q6 | Not done: with no frame the case ends at its 180-second limit, without a message of its own |
| Q7 | Fixed: the comment of `paintOf`; the P6 row of the earlier response is corrected here and not there, that file being the record of what was said then. A missing entry now reads as no candidate and fails the case at once |

### Added with #452

Q5 and Q8 are done there as said: J10 calls `settledPaint`, closes its
context in a `finally`, and holds at least one candidate on every
load. Locally, 21 of 21: `/sign-in` 1,260 ms; `/` 2,848 ms, a
paragraph drawn once the session is known. CI's figures for Q2 are in
the pull request.
