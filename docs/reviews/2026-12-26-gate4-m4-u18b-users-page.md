# Gate 4 review: the users page

**Verdict: no High finding; four Medium (U1–U4) should be fixed or accepted in writing before merge.** I found no order of events in which today's code sends a removal or demotion for the wrong person, without its question, or for a changed row. That safety rests on one line with no test at any level (U1). One browser test title claims a case it never runs (U2).

Method: I read `users.tsx`, the hooks, `lib/users-messages.ts`, the note and the browser test, and ran 14 mutants with the unit command. Browser tests, build and typecheck were not run, as instructed. `git status --short` in `/tmp/review-p` is empty.

All paths below are under `/tmp/review-p/apps/dashboard/` unless they start with `docs/`.

## Findings

| Id | Sev | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| U1 | Medium | `components/users.tsx:56-62, 418, 529-546, 658-662` | `confirm` compares the fresh reading with the row of the current render, not with what the question was drawn for. `Asked` keeps only id, change, text and turn. So rule (b) holds only because every reading closes the question (line 418), and nothing tests that line. | Mutant E (delete line 418) passes all 325 unit tests, and no browser case leaves a question open across a reading. With E: question "Take back this invitation?" open, "Read the list again" shows the row as active, the question stays, Confirm reads again, `unchanged(active, active)` holds, and DELETE goes for an active person. That is the design review's D1. | Keep `status` and `role` in `Asked` and compare against those in `confirm`. Add a browser case: question open, "Read the list again", question gone, no request. |
| U2 | Medium | `browser/users.browser.test.ts:618-650` | The title says "a confirmation held back by another change leaves the question open only until the list is read again". The body never presses a confirming button: the invitation closes the question (`users.tsx:597`), and the held-back press is the row's first "Remove". The held-back branch of `confirm` (`users.tsx:531-535`) is reachable only by a second press of the confirming button, and no case does that. | Mutant C (`confirm` never refuses for the lock) survives the unit tests, and no browser case would catch it: a double press then sends two DELETEs or PATCHes. By the brief's rubric this could be read as High; I rate it Medium because the duplicate is for the same confirmed identifier. | Rename the test to what it checks. Add a case: hold the confirmation's reading, press Confirm twice, expect one reading, one DELETE and the "still being sent" sentence. |
| U3 | Medium | `components/users.tsx:711-717, 723`; `components/use-session.ts:44-63` | `recheck` sets `checking` false in `finally` whatever `ask` did. Two outcomes leave `who` as the old owner session: a 401 (`use-session.ts:57-59` only calls `leave`), and an `ask` dropped by a newer turn (`:50-52`). `Owner` is then mounted again under a session just found ended or still being asked, and its mount effect sends another `GET /users`. | W4 says the owner's part is mounted only while the session is known to be an owner's. The list itself is drawn only if the API answers 200, so I saw no exposure given the API's guard; it is one extra users request, the list's heading with "Loading.", and a second `leave("ended")`. No test covers forbidden-role followed by 401, or own demotion followed by 401. | Mount the owner's part after a recheck only when that `ask` answered "in"; for example have `ask` resolve with what it found, or key `Owner` on `asks` and wait for it to change. |
| U4 | Medium | `components/users.tsx:587-594, 529-550, 553-556, 596-597` | After Confirm is pressed and while its reading is out, "Cancel" stays enabled. It closes the question and puts focus back on the row's button, and `confirm` then sends the removal or demotion anyway. A press on another row, or "Invite", closes the question the same way while the request goes on. | `cancel` only sets state; `confirm` never looks at `asked` again after its await. The person sees the question withdrawn, then "Removed." Not tested. | Make Cancel and the confirming button not ready while a confirmation is out, or have `cancel` take a turn that `confirm` checks before `send`. |
| U5 | Low | `components/use-session.ts:82-88`; `components/users.tsx:390-403, 406-447` | `ended` is a new function on every render of `Users`, so `away` and `readList` are new, and the mount effect (`[readList]`) runs again on every render of `Users` while `Owner` stays mounted. Each such render drops readings in flight, shows "Loading." in place of list and form (a typed address is lost), and sends one `GET /users`. | **Not a loop or storm today.** `Owner`'s own state changes do not re-render `Users`, and every current state change in `Users` passes through "asking" or `checking`, which unmounts `Owner`. It is one request per parent render, waiting for the first cause of one (a router context change, a future state in `Users`). | Wrap `ended` in `useCallback([leave])`, or hold `ended`/`recheck` in refs and give the mount effect `[]`. |
| U6 | Low | `components/users.tsx:381, 181-182, 80-84` | `back` is cleared only by `press`, `act` and `confirm`; not by a reading or an invitation. A `RowButton` that mounts later with `focus > 0` takes focus. | After Cancel on row A: the list fails and "Try again" redraws `People`, or A changes from invited to active (the Remove button moves to another branch at 228-252), or A's role flips and flips back. If this lands with a notice, the button's effect runs after the notice's and takes its focus. | Clear `back` in `readList`. |
| U7 | Low | `components/users.tsx:414`; `docs/design/notes/m4-u18b-users-screen.md` 9b | "An older reading dropped" within one mount has no test. So W12's "an older answer never takes a newer one's place" and W9's "a press whose reading was overtaken asks nothing" are unheld. 9b says section 6's cases are tested and lists as untested only the answer after the page has gone. | Mutant F (drop `newest(mine)`) survives the unit tests. The only late reading in the browser file (763-818) is dropped by the unmount, not by the turn. | Add a browser case with two readings answered out of order; correct 9b. |
| U8 | Low | `lib/users-messages.ts:13, 162-164`; `components/users.tsx:396-399, 499-501` | "Only an owner can change the users." (section 4) is never shown: `away` returns true before any notice and the owner's part is unmounted. If the session then answers "owner" again, the list returns with no word that the change was refused. | `told.text` is unused when `notAnOwner` is set. | Either show the sentence after a recheck that ends "owner", or take the row out of section 4. |
| U9 | Low | `components/users.tsx:710, 714, 732` | `checked` is never reset. After any recheck, a later agent answer (for example the `pageshow` re-ask) gives the agent's sentence focus although no change of one's own role preceded it. The case "no focus on a first load for an agent" is right in code but unheld. | Mutant I (always focus) survives the unit tests; the browser W3 case (227-239) does not look at focus. | Reset `checked` once used; assert in the W3 case that the sentence does not have focus. |
| U10 | Low | `components/use-form.ts:127-129`; `components/users.tsx:336, 561-563` | Two sentences off W12. A second "Invite" (Enter in the field; the button is only `aria-disabled`) while the first is out says nothing, where W12 says a held-back press says so. A double press on a row's "Remove" says "Another change is still being sent…" when only a reading is out. | The form's own lock returns before the page's `invite` runs. 9b states the lock covers readings, so the second is the note's own choice of words being loose. | Accept and say so in 9b, or let the form report a held-back submit. |
| U11 | Low | `components/users.tsx:503-505, 636` | The list's notice is never taken down. "Removed. They can no longer sign in here…" stays above a later question about another person and after later readings. | `useFormNotice` only has `show`. W10 asks only that it stays over the reading that follows. | Clear it when a question opens. |
| U12 | Low | `lib/api.ts:41-78`; `components/users.tsx:449-455` | No timeout on a request. One that never settles holds `busy` for the life of the mount, and every change answers "still being sent" until a reload. | No `AbortSignal` or timeout in `call`. Same as the other pages. | Note it in section 7. |
| U13 | Low | `components/users.tsx:185`; `docs/STATUS.md:1556-1565`; note 9b | Three wordings looser than the code. The row is an `li` with `aria-labelledby` and no `role="group"`, where W14 and a unit title say "group". STATUS says "nothing is asked of the API" for an agent, but `GET /session` is. 9b's "section 6's cases" include "each 422" and "the same session with another role", but only a 422 for `email` (273-277) and another session via `pageshow` are in the browser file. | As cited. | Reword, or add `role="group"` and the cases. |

## Answers with no finding

1. **W9/W10 sequences.**
   - (a) Without a question: no. `press` goes to `act` only when `questionFor` is undefined, which is "make owner" and "new link" (`users.tsx:557`); `confirm` is reachable only from an open question whose id matches (`:659`).
   - (b) Changed row: no today, given U1's invariant. `press` and `confirm` each read under the lock and test `unchanged`.
   - (c) Other identifier: no. `send(change, now)` with `now.id === drawn.id === asked.id`.
   - (d) Twice: no; the lock is held from the reading to the end of `send` (but see U2 for the test).
   - A press on row B while A's reading is out is refused and A's question still opens.
   - "Read the list again" mid-way makes the press's or confirmation's reading "dropped": nothing asked, nothing sent, lock released in `finally`, and the newer reading closes any question.
   - An invitation in flight holds the lock. Unmount: `send` stops at `:484` and a reading returns "dropped".
   - "Send a new link" sends the last-read role without a question; section 7 says so.
2. **Lock.** Every path that takes it releases it in `finally`. `press` returns before its own `try` when it delegates to `act`, and the refused paths return before `try`, so no flow releases another's lock. For the form's own lock see U10, for a hung request U12.
3. **W4.**
   - (a) An agent gets `OwnersOnly`; no users route is asked.
   - (b) `setChecking(true)` precedes `ask()` in the same tick. The request leaves before React commits, but no render can show the list beside a new answer, since any render after that point has `checking` true.
   - (c) Every change of session passes through "asking" or `checking`, so `Owner` remounts. The `key` is unreachable today (mutant K survives everywhere).
   - (d) `gone` draws only "Loading.".
   - `ask` does not reject, and `finally` covers it anyway, so no stuck "Loading.". After a recheck that ends "owner", `Owner` is new with a fresh reading; lost are the notices and a typed address (U8). Exceptions are U3.
4. **Own row.** Removal: `setGone`, then `memory.forget()` without "ended" and `router.replace`; no session or users request follows, and the browser case (710-728) checks it. Demotion: recheck. If the session still says owner after a 200, the list comes back showing the own row as "Agent (you)" with no notice; later changes get a 403 and a recheck each.
5. **W5.** A list without the own row is "failed" in every reading (`:427-430`). A session without an id gets `Unknown` and no users request (`:734-737`; unit mutant N killed).
6. **W11.** Reactions match the note for every status I walked on all four request kinds. The list is read again after every change but a 401 and a forbidden-role, where the list is taken away instead. After `away()` returns true only refs are written. A 401 on the list or on a PATCH or DELETE, a forbidden-role on the list, and 503 or 429 on a change have no browser case.
7. **W2/W13/W14.** No identifier or address in any attribute; ids come from the row's place; `data-status`, `data-role` and `data-question` are enumerated values. Every address goes through `UntrustedText`. A span with `dir="auto"` inside a span inside a button is valid phrasing content. Button names are unique per row as long as addresses are; "Cancel" exists once.
8. **Focus.** The question, the notices and Cancel behave as section 5 and 9b say. Problems are U6 and U9.
9. **InviteForm.** Sends the untrimmed address and the select's value ("" if the select were missing, which the API refuses). On 201 only the address is emptied; the role stays as last chosen, so a second invitation after an owner goes out as owner unless changed. `empty` on a detached form is harmless. Attributes are W8's.
10. **React.** See U5; `read.current ??= turns()` is the only ref written in render.
12. **Words.** Every sentence on the page comes from `lib/`. The "Users" link in `components/home.tsx:76` is a literal, like its neighbours there.

## Mutants (unit command; baseline 325 passed)

| # | Mutant in `users.tsx` | Unit | Browser case that would catch it (as read, not run) |
| --- | --- | --- | --- |
| A | `confirm` ignores `unchanged` | survived | B2, 481 |
| B | `press` ignores `unchanged` | survived | D1, 456 |
| C | `confirm` never refused by the lock | survived | **None** (U2) |
| D | `recheck` without `setChecking(true)` | survived | 653 |
| E | A reading does not close the question | survived | **None** (U1) |
| F | Older reading not dropped by turn | survived | **None** (U7) |
| G | Own-row check dropped | survived | 241 |
| H | No reading after a change | survived | 384, 408, 561 (list counts) |
| I | Agent's sentence always takes focus | survived | **None** (U9) |
| J | Address removed from row buttons | killed (2 tests) | — |
| K | `key` removed from `Owner` | survived | None; unreachable today |
| L | Address trimmed | survived | 301-305 (" New@Example.com ") |
| M | `leave` forgets with "ended" | survived | 710 |
| N | Session-id check dropped | killed (1 test) | — |

## Not checked

- Browser tests, build and typecheck were not run; "would catch" is from reading.
- `lib/api.ts` shape checks, `boundary.test.ts`, the CSS at 360 pixels, and the sign-in page's own code were not reviewed beyond what is cited.
- U3's two timing cases and U5's re-run are reasoned from the code, not reproduced.
- React's scheduling order behind answer 3(b) is from knowledge of React 19, not measured.

## Author's response

No High finding, so no narrow review follows; every fix below is checked by the author only.

| Id | Answer |
| --- | --- |
| U1 | Fixed both ways: the question keeps the status and the role it was drawn for, and confirming compares the fresh reading with those. A browser case opens a question, reads the list again, and finds the question gone and nothing sent; a mutant in which a reading does not close the question fails it |
| U2 | Fixed: the test is named for what it checks. A new case holds the confirmation's reading: the confirming button and "Cancel" are then disabled, a press elsewhere is held back and closes nothing, and one DELETE is sent. With the buttons disabled a second press of the confirming button cannot be made, so the lock's refusal in `confirm` is now a second net with no case of its own |
| U3 | Fixed: once the session is asked again, the owner's part stays off the page until a new answer says who is signed in. A browser case has that question answered 401: the sign-in page, and the users are not asked again |
| U4 | Fixed the first way: while a confirmation is on its way the question's two buttons are disabled, and a press elsewhere closes a question only once it has the page's lock |
| U5 | Fixed the second way, before the review was in: the two ways out are held in a ref, and the list is read once at mounting |
| U6 | Fixed: a reading clears it |
| U7 | Fixed: a browser case answers two readings out of order; a mutant that does not drop the older fails it. 9b is corrected |
| U8 | Not changed: the sentence is never shown, and 9b says so. It stays in section 4 and in `lib` for a page that would show it |
| U9 | Fixed: focus is taken once and the mark is cleared; the agent's first-load case asserts that nothing has focus |
| U10 | Accepted, and said in 9b |
| U11 | Not done: said in 9b |
| U12 | Said in 9b; it is true of every page |
| U13 | Reworded: W14's row is an item named by its address (a `role` of group on a list's item would break the list); STATUS; 9b |
