# Gate 4 review: the paint time on the setup and users pages (#449)

Reviewer: an independent subagent that did not write the change, read
only, on 2026-12-28. Its report is below, unedited. The author's
response follows it.

---

# Gate 4 review: the paint time on the setup and users pages

**Verdict: not ready to merge as written.** The /users case holds a 3,000 ms limit with a 68–84 ms margin, and the one argument in the diff that CI will be faster does not hold. Separately, the measurement samples the largest paint at one instant and cannot show that it is the final one. Nothing was run; everything below is from reading the eight files.

Paths: `/tmp/review-t.diff`, and `/tmp/review-t/{real.ts, users-journey.browser.test.ts, setup-journey.browser.test.ts, journey.browser.test.ts, users.tsx, setup.tsx, page.tsx, nfr.md}`.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| P1 | High (risk, not proven: the diff has no CI figure) | users-journey.browser.test.ts:266-267 | The /users limit is asserted with a 2.3–2.8% margin on the worst of five loads. Part of the time is CPU work under ×4 throttling, which scales with the runner's speed. | Measured 2,916 and 2,932 ms against 3,000. The latency floor for anything drawn after the session is 3 × 562.5 = 1,687.5 ms (document, scripts, session; real.ts:244-250), so about 1,230 ms is script transfer plus throttled parse, hydrate and paint. The note itself says "a slower machine fails it" (diff:221-222). | Do not merge on the local figure. Get the logged figure from a CI run of this branch first; if it is not comfortably under, move the paint earlier in the page (see answer 2) or record without asserting until it is. |
| P2 | Medium (High if a larger block exists; cannot tell without the CSS) | real.ts:252-267, copied from journey.browser.test.ts:921-936 | The observer resolves on its first callback, which carries only the entries buffered at that moment, just after `waitForSelector` sees the DOM state. A larger block painted with or after the list is either missed (reported value too early) or caught (case fails at about 3.7 s). | `waitForSelector` waits for DOM visibility, not a presented frame. On /users the list arrives at 3,677 ms and brings `p[data-fact="invited"]` (users.tsx:197-206) and the invite form's closing paragraph (users.tsx:345). At 360 px a sentence wrapping to two lines can exceed the one-line H2 in area. The new accessibility case creates that invited row just before the paint case (users-journey:241-243). | After `usable`, wait two animation frames plus a short settle (e.g. 500 ms), then read `observer.takeRecords()` or the buffered list and take the last entry. Log every candidate, not only the last. |
| P3 | Medium | docs/design/notes/m4-u18b-users-screen.md (diff:219-222) | "CI measured 1,192 ms, so CI's figure is expected well under" does not follow. | 1,192 ms is below the 1,687.5 ms floor for anything drawn after the session, so CI's largest paint on `/` was a server-sent element, not the one the local 3,068 ms measured. The two figures compare different elements, not machine speed. Also, 3,068 > 3,000 means J10 itself failed on that machine (journey.browser.test.ts:952); neither the note nor STATUS says so. | Delete the inference. State which element each figure was of, and that J10 failed locally. |
| P4 | Low | real.ts:268-269, 274 | The logged element is from the last load, but the time is the worst of five; they can be of different loads. | `element = paint.element` is overwritten each load; `paint: Math.max(...paints)`. | Keep the element of the load that gave the maximum. |
| P5 | Low | real.ts:221-226 and 237; both notes ("as the sign-in pages' journey measures it") | Not a faithful copy of J10: `paintOf` sets a 360×640 viewport; J10 does not. Largest-paint candidates are clipped to the viewport, so the figures are not comparable with J10's. | J10 uses `newContext()` with no viewport (journey.browser.test.ts:904, 159-167), so Playwright's default 1280×720, plus an `x-forwarded-for` header. Everything else is identical, plus a `try/finally`. | Say in the doc comment and the notes that the viewport is 360×640 and J10's is not. |
| P6 | Low | setup-journey:332, users-journey:266 | `expect(measured.paint).toBeGreaterThan(0)` cannot fail. | A buffered observer's callback never fires with an empty list, so `?? -1` (real.ts:262) is unreachable. With no entry the `evaluate` hangs until the 180 s test timeout. | Race the observer against a timer (e.g. 5 s) that resolves −1, so the assertion means something. |
| P7 | Low | users-journey:247 | `passes.length > 0` cannot fail on any page with content. | J9 uses `> 5` (journey.browser.test.ts:813). | Use J9's bound or drop it. |
| P8 | Low | setup-journey:322-334 | The /setup case holds only the server-sent H1: document plus stylesheet. A regression in the session, tenant or channel reads cannot fail it. | 1,232 ms ≈ two round trips; settings at 3,751 ms are logged and unasserted. The note says this plainly (diff:191-194), so it is a limit of the requirement's letter, not a misstatement. | Optional: assert a loose bound on `usable` so the case holds something of the content. |
| P9 | Low | users-journey:238 ("the same checks as every page (NFR-U2, U3, P4)") | The requirements apply to "each main screen", and the list does not name a users screen. | nfr.md:28, 100-101: sign-in, waiting list, conversation, bookings, business data, metrics, settings. The viewport is a width only: no `isMobile`, scale factor or touch; the "mid-tier phone" is carried by the ×4 CPU rate alone. | Word it as an extension of the requirement, or cite where /users is made a main screen. |
| P10 | Low | docs/STATUS.md (diff:173); m4-u18a note (diff:198) | STATUS and the note give 2,916 ms; a second run gave 2,932. One line of the setup note is left unwrapped after the edit. | Task statement; diff:198 is one long line. | Give the worst figure seen; rewrap. |
| P11 | Low | users-journey:243 | `expect.poll` with no timeout waits vitest's default (1 s unless configured) for a POST plus a list read. | Same pattern exists at line 88, so no new risk class; config not available to me. | None if the config raises it; otherwise pass a timeout. |

## Answers with no finding

**1. The measurement**
- **Last entry:** `list.getEntries().at(-1)` is right; candidates arrive in order and each is larger than the one before.
- **User input:** Chrome stops reporting candidates after the first input or scroll; there is none here, since `waitForSelector` and `evaluate` generate no input.
- **Preset:** latency 562.5 ms, 1.44 Mbit/s down and 675 kbit/s up are the DevTools "Fast 3G" values.
- **Does throttling reach the page's fetches:** yes. `Network.emulateNetworkConditions` applies to every request of the page target, and the API calls are same-origin fetches to the dashboard, so each pays 562.5 ms.
- **Service-side latency:** the dashboard-to-API hop on 127.0.0.1 is not throttled; it is counted only at its real local speed. The emulation is per request and does not model connection setup.

**2. What sets the H2's time on /users**
- Document (562.5 ms), then stylesheet and scripts in parallel (≥ 1,125 ms; the H1 at about 1,232 ms fits), then hydrate, then GET /api/v1/session (≥ 1,687.5 ms), then the H2 at 2,916 ms.
- GET /api/v1/users follows; the list at 3,677 ms is 761 ms later, one more round trip plus render.
- Cheapest page change (suggestion only, not assumed in scope): have `page.tsx` send a static block larger than the H2, such as a one-sentence description under the H1. It holds nothing of the users, so the rule at page.tsx:3-4 stands, and the largest paint moves to about 1.2 s.
- That makes /users like /setup: the case would then hold only the document (P8).
- Sending the H2 itself from the server would show it to agents and signed-out visitors before removal.
- Reading the users in parallel with the session is ruled out by users-journey:121, which asserts an agent's browser asks no users route.

**3. The accessibility + 360 px case**
- The state is certain: the removal case ends with one row (line 218); this is the owner's second invitation and the first to that address, well under 20 an hour and 3 to one person.
- Setting the viewport on the shared `owner` page affects nothing after it: the paint case uses fresh contexts and only `owners.cookies()`.
- `expect(sizes[1]).toBe(360)` can fail and is meaningful.
- The violations assertion is stricter than NFR-U2 (all impacts, not only critical and serious).

**4. Order and timing**
- Five loads at about 4–6 s each fit easily in 180 s.
- `waitForSelector(usable, 30 s)` would need the runner to be about 8 times slower than the local 3.7 s; not a legitimate timeout, though STATUS records unexplained browser timeouts in CI (#447).
- Contexts are closed on every path by `try/finally` (real.ts:238-272), better than J10. On a vitest timeout the open context lasts until `real.stop()` closes the browser.
- Five loads reuse one session cookie; whether five extra reads of the tenant, channel or users routes meet any limit was not checkable. Loading /setup triggers no credentials check (setup.tsx:401-403 only draws the button).

**5. Notes and STATUS against the code**
- Matches: five loads, worst taken, 3 s; the H1 is server-sent (page.tsx:17); the H2 is drawn only once the session says an owner is signed in (users.tsx:670-671, 768-793); settings and list times are recorded and unasserted.
- Mismatches are P3, P5 and P10.
- **"U18's exit case is run whole": I cannot judge it.** The plan row is not in the diff or the copied files. The notes still list things not run (S3; the accessibility pass in the state of S2; taking back an invitation; "Send a new link"; an owner removing themselves; the invitation limits). Whether any of these belongs to the exit case decides the claim.

## Not checked
- Anything at run time: no figure reproduced, and the P2 race not observed.
- The CSS, so the relative areas of the H1, the H2 and the list's blocks at 360×640.
- The vitest config (`expect.poll` timeout, default test timeout) and the CI workflow and runner size.
- `heading.tsx`, `use-session.ts`, `users-messages.ts` (the length of the invited sentence), and the API's limits on reads.
- The plan and decisions row 77.

---

## Author's response

**P2 was right, and worse than it knew: the setup page does not meet
NFR-P4, and the first version of this change said it did.** The fixes
below are checked by the author only; no second review was run.

| Id | Answer |
| --- | --- |
| P1 | **CI's figure read: `/users` 2,744 ms** (the list's heading), from the browser job of the first commit. Locally 2,916 to 2,940 ms. The case still holds 3,000; the margin (256 ms in CI) is thin and the note says so. Nothing in the page is changed here; #451 lists what would move it |
| P2 | **Fixed, and it changed a result.** `paintOf` now waits two frames and 1.5 seconds after `usable` and takes the last candidate (the suggested 500 ms still gave the heading on this machine). `/users`: the same element as before, so nothing the list brings is larger. **`/setup`: CI's first run, by chance of timing, had already logged a term of the settings at 3,336 ms and failed. Locally, with no settings saved, a paragraph is the largest at 3,528 ms; with them saved the heading stays the largest (1,224 ms), the fonts being other than CI's.** The setup case no longer claims the requirement: it records the figure and holds 6 seconds. Issue #451 (needs-human). Every candidate of the worst load is logged |
| P3 | Fixed: the inference is deleted from the note. J10's local failure was said in the pull request and is now in neither note as an argument |
| P4 | Fixed: the element kept is of the worst load |
| P5 | Fixed: the comment and both notes say 360 by 640 and that J10's screen is wider |
| P6 | Changed to "over 1,000 ms", which a paint missed or read as the first tiny candidate fails. No timer was added: with no entry the case ends at its time limit, which is a failure too |
| P7 | Fixed: more than 5, as J9 |
| P8 | Overtaken by P2: the case now measures the settings' paint |
| P9 | Fixed: the describe and the note say it is an extension |
| P10 | Fixed: the figures are given as a range with CI's; the line is rewrapped |
| P11 | No change: the config sets ten seconds for `expect.poll` |
| "Run whole" | **Withdrawn.** STATUS now says U18's exit case is not met on the paint time |
