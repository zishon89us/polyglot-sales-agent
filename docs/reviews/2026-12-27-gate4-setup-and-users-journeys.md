# Gate 4 review: the setup and users journeys against the real API

Read only, in `/tmp/review-r`; nothing was run. No High finding in either part. Both parts have Medium findings that should be fixed before these journeys are relied on in CI or cited as evidence.

Paths are relative to `/tmp/review-r`. `setup-journey` = `apps/dashboard/browser/setup-journey.browser.test.ts`, `users-journey` = `apps/dashboard/browser/users-journey.browser.test.ts`, `real.ts` = `apps/dashboard/browser/real.ts`.

## Part A: the setup journey (and real.ts)

**Verdict: accept after A1 to A4.** The stale-notice check came out clean: every notice poll in this file waits for a text that differs from what was there before. The weak points are assertions about "nothing changed" that only read the page's own state, a one-second poll window against a real stack, and clean-up gaps in `real.ts` off the normal path.

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| A1 | Medium | setup-journey:189, 203, 212-214 | "Changes nothing" is asserted on page state that a refusal never updates, so it cannot fail for the API's rule. `main()` is only replaced on a 200. `missing()`/`state()` could change only through the quiet re-read, which the test does not wait for. | `components/credentials-form.tsx:141-167` (`onChannel` only when `value !== undefined`); `components/setup.tsx:355-359` | After S2 (and once after the two 422 cases) call `openSetup()` and assert on the fresh page. It costs nothing against the ten an hour. |
| A2 | Medium | setup-journey:141-142 | "Nothing was saved, the contact that was right included" has the same defect: a 422 never calls `onSaved`. The second save then sends the contact again, so nothing later tells the difference. | `components/settings-form.tsx:248-259`; setup-journey:144-150 | `openSetup()` between the refused and the right save, assert the item is still missing, then retype. |
| A3 | Medium | every `expect.poll` in both files (15 here, 19 in users-journey) | No poll timeout is set anywhere, so each poll has the runner's default. That is 1,000 ms in the Vitest versions I know; I did not verify it for 5.1.0. Here a poll waits on browser, dashboard, API, database and sometimes the stand-in. The older real journey uses no `expect.poll`; the 145 polls in the mocked files wait on answers the test gives. | `browser/vitest.config.ts:5-12` (no `expect.poll`); `package.json:34`; setup-journey:71-72, 219, 249 | Set `expect: { poll: { timeout: 10_000 } }` in `browser/vitest.config.ts`, or pass a timeout in the journeys. |
| A4 | Medium | real.ts:64-95, 141-146; setup-journey:40-55 | Off the normal path the stack and database are left behind. (a) The no-IPv4 throw is before the `try`, so the database made at setup-journey:41 is never dropped. (b) If `beforeAll` times out at 120 s while `startReal` is pending, `real` is never assigned and `afterAll` stops nothing. `start()` has no timeout of its own. | real.ts:65-72 against 95; `test/process.ts:78-88`; setup-journey:57-59 | Move the address check inside the `try`. Give the test a stop handle before the first await, or give `startReal` an overall deadline under the hook's. |
| A5 | Low | real.ts:76-94 | `stop()` has no `try/finally` and no SIGKILL. A throw from `browser.close()` or `dashboard.stop()` skips the children and the drop. A child that ignores SIGTERM hangs `afterAll` to the 60 s hook timeout and the database is not dropped. | real.ts:77-78, 88-89; `test/process.ts:92-95` | Wrap each step in `finally`; send SIGKILL after about 5 s; always drop. |
| A6 | Low | setup-journey:129 | `region("settings")` contains the form's `<select>`, whose option text "Urdu" is always there. The assertion cannot fail. The save itself is held by the notice and the API's warning. | `components/settings-form.tsx:154-158` inside `components/setup.tsx:370-387` | Read the `<dd>` of the default language, or the select's value after a fresh load. |
| A7 | Low | setup-journey:76-90, 261-278 | S9 can miss a leak in four places: request headers are not recorded; response bodies are not read; `document.cookie` cannot see an HttpOnly cookie; the console and the outputs of the API, worker and dashboard are not scanned (the API's output is thrown away). What it does check is sound: `withToken.length > 0` guards against `postData()` being null, and any address containing `local-only-` fails. | setup-journey:48-50, 83; real.ts:138 | Record `request.allHeaders()`; use `context.cookies()`; keep the API's and dashboard's output and assert neither token is in any of the four outputs. |
| A8 | Low | setup-journey:7-8; note 10e ("six times") | The count is not the limit's. The button is pressed six times (175, 196, 207, 218, 243, 248). Five PUTs are sent (line 246 asserts the fifth press sends none). Two are 422 before the count, so three count, plus one "Check now": four of ten. | `apps/api/src/channel.ts:99-108, 140`; `packages/core/src/access.ts:37` | Say "four counted of ten". |
| A9 | Low | real.ts:117-137 | The stand-in is given the whole `settings`: both database addresses and `PSA_CREDENTIAL_KEYS`, which it does not need. The users journey starts and waits for a stand-in it never uses. | real.ts:121, 134-137, 155-157 | Give the stand-in only its three values; make it optional per journey. |
| A10 | Low | real.ts:96-98, 147-154 | Ports are chosen, then listened on seconds later, with the browser files running in parallel. The probe binds 127.0.0.1 while the dashboard listens on 0.0.0.0. If the API dies at start, the error is "waited too long for the API" with none of its output. Same shape as the older journey. | `test/process.ts:45-52`; real.ts:138 | Keep the API's output and put it in the error; fail fast on a child's `exit`. |
| A11 | Low | setup-journey, whole file | A failure cascades: after a failed S1, "Check now" waits 30 s for a form that is not there and reports a timeout, as does S8. The `until` deadline of 30 s equals `testTimeout`, so its message is never the one shown. | `browser/vitest.config.ts:10`; real.ts:44 | Skip the rest of a file after the first failure; give `until` 20 s. |
| A12 | Low | `tools/journey-setup.sh:2-3` | The comment says the script is for the sign-in pages' journey only; `real.ts` now runs it too. | real.ts:169 | Update the comment. |

**Answers with no finding**

- **Titles and stale notices.** S5 polls `data-kind` on the first notice. S7 goes "Saved." to NOTHING_SAVED to SAVED. The hours notice is its own. Credentials go NOTHING_ENTERED, then links (the fixed case), then the rejection sentence, then ENTERED; the page is reloaded at line 226, so S8's question and second ENTERED are fresh.
- **Limits.**

  | Limit | Allowed | Used | Left |
  |---|---|---|---|
  | Sign-ins by source | 20 in 15 min | 1 | 19 |
  | Credential entries and checks | 10 an hour | 4 | 6 |
  | Session requests | 300 a minute | about 40 over the whole run | ample |

  Each file has a new database and a new API process, so a re-run starts from zero.
- **Settings.** They match the older journey's `beforeAll` (journey.browser.test.ts:214-230) except the base URL, which points at the stand-in. Every secret is marked `local-only-`. The stand-in and API listen on 127.0.0.1. Line 276 asserts every browser request went to the dashboard.
- **Reach.** The dashboard is on 0.0.0.0 for the run with a password that is in the repository. Only test data is behind it; the older journey does the same.
- **"Found by it: the API takes all three."** True as worded, but the rule was written down before the page was built (`packages/core/src/channel-credentials.ts:38-39`). The mocked file still sends it empty (`setup.browser.test.ts:1003`).
- **Not shown by the file.** "Answering" is the API's flag only; no customer message is sent (no `PSA_MOCK_WEBHOOK_URL`). "Check now" is shown by the API's answer, not by the stand-in's record. STATUS and 10e do not claim more.

**Product matters (question 7)**

- **Business account ID.** The form gives no sign it is required. An empty one is refused with "An identifier is 5 to 20 digits, as WhatsApp shows it." and the field is emptied (`lib/setup-messages.ts:248-258`). The page also models a null account (`components/setup.tsx:246`, `credentials-form.tsx:190`), which an owner cannot produce through this API.
- **Home page.** An agent is offered "Set up your business" (`components/home.tsx:71`; asserted as expected at users-journey:112). The link leads to a page that says only an owner can change these.

## Part B: the users journey

**Verdict: accept after B1 to B3, with A3 applying here too.** The API-refusal case is sound. The risks are one race in the page's lock, one assertion made before its region is drawn, and document claims wider than the file.

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| B1 | Medium | users-journey:185-198 | Race. After the last-owner refusal the page shows the notice and then awaits a re-read of the list while still holding its one lock. The test polls the notice, reads one attribute, and the next test presses "Remove" at once. If the GET is still out, the press gets STILL_SENDING, no question opens, and line 198 fails. Nothing visible marks the re-read's end. Every other change in the file is followed by a poll the re-read satisfies (159, 171, 202). | `components/users.tsx:519-523` (notice, then `await readList`), 570-571 (lock released after), 584-586 | Start `owner.waitForResponse` for GET `/api/v1/users` before confirming and await it after the notice; or press "Remove" inside a retry until the question opens. |
| B2 | Medium | users-journey:122-129 | "No form on the page" is asserted when only the settings region is `here`. The credentials and "Check now" forms live in the channel region, which may still be loading, so for them the assertion can pass before they could be drawn. | `components/setup.tsx:389-409` | Poll the channel region to `here` first, as `openSetup` does at setup-journey:72. |
| B3 | Medium | `docs/requirements/traceability.md:37`; `docs/STATUS.md:1556-1563` | (a) The traceability row's new text sits in the last cell after "not applicable", while its middle cell still says "Not yet: the screen (U18)". It claims criterion 6, of which the journey shows only the demotion of the last owner; note 9c lists "an owner removing themselves" as not run. (b) STATUS says the two journeys are the exit case "but for one of its same three checks". For the users page the accessibility pass and 360 pixels run only in the mocked file. | users-journey:177-191; `users.browser.test.ts:965-982`; note 9c "Not run"; plan row U18 (`docs/plans/m4-handover-dashboard.md:165`) | Move the text to the right cell and drop "Not yet: the screen". Say criterion 6 is shown for demotion only. In STATUS say where the two checks run. |
| B4 | Low | users-journey:204-216; note 9c "Learned by it" | The claim matches the code but no assertion holds it: the test never checks that the sign-in page has no notice before it types. | `components/use-session.ts:57-59`; `lib/memory.ts:11-25` | Add `expect(await agent.locator("#notice").count()).toBe(0)` after line 208. |
| B5 | Low | users-journey:116-117 | "No route of the users was asked" rests on a fixed 300 ms wait and has no positive control. `agentCalls` is never shown to record anything. | users-journey:38-43 | Also assert `agentCalls` contains `GET /api/v1/session`; poll for that instead of the fixed wait. |
| B6 | Low | users-journey:80-106 | One test holds the invitation, the worker's email (up to 30 s), the re-read loop (up to 30 s), a password set and a sign-in, under a 30 s test timeout. A slow worker fails it with a bare timeout. | `browser/vitest.config.ts:10`; real.ts:44 | Give this test its own timeout of 90 s. |
| B7 | Low | note 9c ("two people in a browser each"); users-journey:100 | It is one browser with two contexts. Cookies are separate, which is what matters, but the words say more. | users-journey:36-37; real.ts:159 | Say "a browser context each". |

**Answers with no finding**

- **Stale notices and already-true polls.** INVITED_NOW is the first invite notice. ROLE_CHANGED at 158 follows a fresh load. The second role change rightly polls `data-role`, not the repeated sentence. The last-owner sentence replaces ROLE_CHANGED, and REMOVED replaces that. The `data-status` and `data-role` polls at 105, 159 and 171 each wait for a change. Line 190 is true beforehand but backed by the notice.
- **The re-read loop.** "Read the list again" takes no lock (`users.tsx:702`). The line is "No link has been emailed so far" until the worker issues the link (`lib/users-messages.ts:51-58`), so the loop is not true at its first pass. The 300 ms wait is inside a retry.
- **`real.link("invitation", 2)`.** An email's text holds the link once (`apps/worker/src/email.ts:327-328`). Only a re-run of the owner's email job could make the count wrong.
- **The API's refusal (question 5).** The header name is the API's (`apps/api/src/guard.ts:22`). The order is Origin, session, forgery token, count, role (`guard.ts:311, 332, 340-348, 351, 356`). The test asserts the code `forbidden-role`, so a 403 `csrf-failed` would fail it. All three routes are owner routes (`tenant.ts:58`, `users.ts:68, 73`). The GET is a fair case; its forgery header is unused. Line 148 shows the invitation was not made. Not tried: PATCH/DELETE `/users/:id`, PUT `/tenant/channel` and the check; same guard line.
- **Limits.**

  | Limit | Allowed | Used | Left |
  |---|---|---|---|
  | Sign-ins by source | 20 in 15 min | 3 (owner, agent, the removed agent's refused one) | 17 |
  | Invitations by owners | 20 an hour | 1 (the operator's is not counted, `packages/db/src/people.ts:121`) | 19 |
  | Invitations to one person | 3 an hour | 1 | 2 |
  | Owner's session requests | 300 a minute | about 30, plus at most about 70 if the loop runs its full 30 s | ample |
  | Agent's session requests | 300 a minute | about 15, the three refused included | ample |

**Product matters (question 7)**

- A removed person who signs in is told to wait 15 minutes or reset their password (users-journey:213-215). Neither will help. This is the price of saying nothing about who exists.
- "Make owner" is sent with no question, while "Make agent" asks (`lib/users-messages.ts:98-109`; users-journey:155-158).
- A demoted owner's open page keeps showing everyone's address until their next press (users-journey:172-174).

## Not checked

- Nothing was run. A3 and B1 are read from the code, not seen to fail.
- The poll default of Vitest 5.1.0.
- `hours-form.tsx`, `use-setup.ts`, `lib/api.ts` and the dashboard's forwarding of Origin and the forgery header to the API.
- That `storeCredentials` leaves a check result, which the "Check now" form needs in order to appear.
- Whether "rupees" is refused and "+15550100" accepted by the settings rules.
- How fast the API and worker exit on SIGTERM, how often the worker polls for jobs, and the database harness's `drop`.
- The whole of `apps/mock-whatsapp/src/server.ts` beyond its token check, and note 7's remaining cases against the mocked files.

## Author's response, Part A

No High finding, so no narrow review follows; every fix below is checked by the author only. Part B is answered in the pull request that holds the users journey, in this file.

| Id | Answer |
| --- | --- |
| A1, A2 | Fixed: after the refused save and after the refused token the page is loaded afresh, and what is missing, the state and the number are read from the API's new answer |
| A3 | Fixed the first way, for every browser file: a poll waits up to ten seconds. The runner's own default is one second (read in its code) |
| A4 | Partly fixed: the look for an address is inside the `try`, so a failure there drops the database too. Not done: a hook that times out while `startReal` is still starting leaves the processes and the database behind |
| A5 | Fixed: each step of stopping is tried whatever became of the one before, a child that does not leave in five seconds is killed, and the database is always dropped |
| A6 | Fixed: the choice and the fact shown are read on a page loaded afresh |
| A7 | Partly fixed: the headers of every request, the browser's cookies, and everything the API, the worker, the stand-in and the dashboard wrote are searched for both tokens. Bodies of answers are not read: in 10e as not run |
| A8 | Fixed: 10e and the file say three enterings and one check counted |
| A9 | Partly fixed: the stand-in is given its own values and no database address or key. It is still started for the users journey, which does not use it |
| A10 | Partly fixed: when the API or the stand-in does not come up, the error holds what it wrote. Ports are still chosen before they are listened on, as in the older journey |
| A11 | Partly fixed: `until` gives up after twenty seconds, under a test's thirty, so its own message is the one shown. The rest of a file is not skipped after a failure: in 10e |
| A12 | Fixed |
| Product matters | Not changed; in 10e for the maintainer |

## Author's response, Part B

No High finding, so no narrow review follows; every fix below is checked by the author only.

| Id | Answer |
| --- | --- |
| B1 | Fixed the first way: the case waits for the reading that follows the refusal before it ends |
| B2 | Fixed: the channel's part is waited for before the page is said to have no form |
| B3 | Fixed: the traceability row's text is in the cell for what is built, "Not yet: the screen" is gone, and it says criterion 6 is shown for a demotion only; STATUS says where the accessibility pass and 360 pixels run for each page |
| B4 | Fixed: the case asserts the sign-in page has no notice |
| B5 | Fixed: the fixed wait is gone; the case waits until the agent's browser is seen to have asked for the session again, and then holds that it asked for no route of the users |
| B6 | Fixed: 90 seconds for that case |
| B7 | Fixed: 9c says one browser, a context each |
| A3 | Applies here through the browser files' configuration, changed with Part A |
| Product matters | Not changed; in 9c as seen in the run |
