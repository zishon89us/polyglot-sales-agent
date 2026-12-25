# Gate 4 review: setup page, the credentials form and "Check now"

**Verdict: no High finding; pass with 3 Medium and 8 Low.** By reading, the token rules T1 to T3 hold on every path I could follow. The weak points are the tests, one edge where a 200 is treated as "not answered", and a few statements in 10d.

I ran only the unit command (baseline 238 passed) and 21 mutants, each restored; `git status --short` is empty. I did not run browser tests, a build or typecheck. Every "a browser case would catch it" below is from reading `browser/setup.browser.test.ts` through the diff, not from running it.

Paths are under `/tmp/review-k/apps/dashboard/` unless they start with `docs/`.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| C1 | Medium | `lib/api.ts:349-351`; `components/credentials-form.tsx:153-155`, `258-260` | A 200 whose body is not in the expected shape is treated as "the API did not answer". The page skips the T7 re-read, keeps the old status and says "The service could not answer. Try again." The API may have stored the credentials or replaced the number. | `shaped` rewrites such a 200 to `status: 0`; both forms call `onAnswered` only when `answer.status !== 0`. T7 says "answered at all". Only reachable if the API and `channelOf` disagree. | On that path re-read both the channel and the tenant, or keep the real status so T7 fires, and do not say "Try again". |
| C2 | Medium | `components/credentials-form.test.ts:18-31`, `33-47` | The scan's test names claim more than it checks. "Read once from the form" only counts the literal `typed(form, TOKEN)`; "nothing of the file writes to a log or a store" is a five-word regex. | M9 (`form.dataset["t"] = String(new FormData(form).get(TOKEN))`) and M8 (early return before the read while `sending`) both pass the unit command. The file header does admit it is a weak check, which is why this is not High; on a strict reading of your severity rule it could be. The browser helper `nowhere()` would catch both as read. | Rename the tests to what they check. Add to the scan: no `FormData`, `namedItem`, `.elements`, `dataset`, `setAttribute`, `history.`, `location`, `fetch(`; and that `typed(`/`empty(` follow `preventDefault` with no `return` between. |
| C3 | Medium | `components/credentials-form.tsx:106`, `120-128`; `docs/design/notes/m4-u18a-setup-page.md` 10d "Tested" | T4's "the status is read again, so the question is asked anew" has no test at any level, yet 10d lists "T4's three turns" as tested. | M3 (drop `asked.under === channel`) survives the unit command. The browser T4 case has no check or re-read between the question and the confirmation, so it would survive there too. | Add a browser case: ask, "Check now" answered 200, paste, submit, expect the question again and one PUT fewer. Or correct 10d. |
| C4 | Low | `components/credentials-form.tsx:106`, `219-225` | After the question, a "Check now" answered 200 makes the button read "Connect" again while the notice still says "press Replace the number". The next press asks again. | `confirmed` becomes undefined when `channel` is a new object (`use-setup.ts:76-79`); nothing touches the notice. | When the question lapses, replace the notice, or say in it that it lapsed. |
| C5 | Low | `components/credentials-form.tsx:120-125`, `161-166` | A question asked while another entering is in flight is overwritten by that entering's refusal, but `asked` stays set. The button says "Replace the number" under a notice about something else. | The ask path takes no lock; the in-flight non-200 path calls `notice.show` and never clears `asked`. A 200 does clear it through the new `channel`. | Clear `asked` when any answer arrives, or refuse the ask path while `sending`. |
| C6 | Low | `components/use-form.ts:37-39`; note 10d "One request about the number at a time" | 10d says a press of either form while one is on its way "says so". A second press of "Check now" during its own check returns silently. | `useForm`'s `busy` guard returns before `send`, so `means.take()` and the `STILL_SENDING` notice are never reached. Not tested. | Say so in 10d, or have `CheckForm` rely on the shared lock alone. |
| C7 | Low | `components/setup.tsx:401-403`; `components/credentials-form.tsx:243-252` | If a check's 200 answers "not connected" or a null last result, `CheckForm` unmounts in the same update, so its notice and focus are lost. | The form is drawn only when `channel.connected && channel.lastCheckResult !== null`; `onChannel` comes before `notice.show`. Needs an answer the API is said not to give (it answers 409). | Draw the notice outside the conditional form, or keep the form mounted until the next reading. |
| C8 | Low | `components/use-setup.ts:57-65`, `76-79`; `components/setup.tsx:311-319` | The quiet re-read can be dropped in favour of an older state. A settings save processed before the entering but answered after the re-read started calls `putTenant`, which takes the turn; the newer reading is discarded. | `put` always takes a turn; P4a assumes the reading in flight is the older one. Needs a save and an entering overlapping with answers out of order. The state stays stale until reload. | After a save's answer, if a quiet re-read was dropped, ask quietly again. |
| C9 | Low | `components/credentials-form.tsx:103`, `122`; `lib/setup-messages.ts:318` | `asked.id` is React state holding what was typed in the number field when it is 5 to 20 digits. A token of exactly 20 digits pasted there would sit in state. | T1 forbids the token in state; `IDENTIFIER` is `^[0-9]{5,20}$`, and T5 allows a 20-character token. Real WhatsApp tokens are not numeric, so this is theoretical. | Note it in section 8, or keep only a boolean plus a compare against the field at submit. |
| C10 | Low | `components/credentials-form.tsx:129-132`, `153-160` | A token pasted into an identifier field stays on screen in clear on every non-422 path: 429, 409, network failure, the busy-lock return. | Only a 422 naming the field empties it. This matches T5a's wording, so it is a gap in the rule, not in the code; section 8 does not list it. | Add to section 8, or empty an identifier that does not match `IDENTIFIER` on any refusal. |
| C11 | Low | `lib/setup-forms.test.ts` (the T4 test); `lib/setup-forms.ts:103-117` | The T4 test sits inside `describe("P6a: the hours' form")`. `replaceStep` is placed between the doc comment of `PERIODS_A_DAY` and that constant, orphaning the comment. | Failing output reads "P6a: the hours' form > T4: …". | Move both. |

## Answers with no finding

1. **T1.**
   - The token is read at `credentials-form.tsx:116` and emptied at `:117`, after only `preventDefault` and `currentTarget`. That is before `replaceStep` (`:120`), the lock (`:129`) and the only `await` (`:136`).
   - It lives in the `accessToken` constant, the async closure until the request settles, and the JSON body. It is in no state, ref, notice, error, log, URL, storage or attribute; `call` (`lib/api.ts:32-75`) logs nothing and puts nothing in the path.
   - The only sender is `enterCredentials`, a PUT to `/api/v1/tenant/channel` (`lib/api.ts:368-386`). `checkChannel` sends no body.
   - The token is not trimmed or altered; the identifiers are trimmed (`:118-119`), as 10d says.
   - `typed`/`empty` use `form.elements.namedItem("channel-access-token")`, which matches the field's `name`; no other element has that id or name.
   - Before the effect runs: the form is drawn only after a client-side reading, so it is never in server markup, and the handler is attached at commit. With the button disabled, Enter does not submit implicitly; `method="post"` keeps a native submit out of the URL in any case. Not observed in a browser.
2. **T2/T3.** All listed attributes are present (`:196-206` for the token, `:71-75` for the identifiers). The form has one button, so no "show" control. The token input has no `value` or `defaultValue`. `key={drawn}` wraps only the identifiers (`:179-192`), so the token field is never redrawn with content.
3. **T4.** Every sequence behaves as the note says, apart from C3 to C5.
   - Ask then confirm sends and clears `asked`.
   - Ask then a different 5-to-20-digit id asks again.
   - Ask then the connected id sends.
   - Ask then a new status asks again.
   - Confirm, any answer, same id asks again.
   - A confirm that meets the lock consumes the confirmation, which fits "next submit only".
   - The trimmed value is both compared and sent.
4. **T5/T5a/T6.** `enterRefusal` and `checkRefusal` are used as written. Marks are set from `refusal.fields` (`:161`), whose keys are limited to the page's own. Marks are cleared on a 200, on the question, and by any later refusal. The aria ties are at `:76-77` and `:207-210`. A 401 leaves the page through `parts.ended`; a 403 for the role asks who is signed in; status 0 gives the generic sentence with no re-read.
5. **T7 and the quiet re-read.**
   - A reading answered after unmount, or after a newer turn, is dropped.
   - A 401 on it leaves the page.
   - "Try again" cannot be left stuck in "asking".
   - 10d is true of the code: when the quiet re-read fails, the settings region and both its forms are removed and typing is lost (`setup.tsx:369`). When it succeeds, typing stays, because `SettingsForm` and `HoursForm` keep their own base.
   - `onAnswered` fires for every answer except a 401, an unmounted page and status 0; see C1 for the misshaped 200.
6. **The lock.** `take` is outside the `try` and `release` is in `finally` in both forms, so it is not left taken unless `fetch` never settles; there is no timeout. `CredentialsForm` calls `preventDefault` first on every path. It has no `busy` ref of its own, and the shared lock serves the same purpose.
7. **CheckForm.** Owner only, and only when connected with a last result (`setup.tsx:398-403`). It reads no field. The non-ok notice is `second ?? main` (`credentials-form.tsx:250-251`).
8. **P8/X1.** No API text is drawn raw. The identifiers go only to `defaultValue`. Field names from the API are used only as keys, filtered by `Object.hasOwn` against the page's own tables. All sentences are the page's.
9. **Accessibility.** Three labels with matching `for`; the hint is always in `aria-describedby`; notices take focus by `turn`; the three link targets exist as ids.
10. **Words.** All come from `lib/setup-messages.ts`.

## Mutants (unit command only)

| # | Mutant | Unit | Browser case as read |
| --- | --- | --- | --- |
| M1 | No trim of the number id | survives | caught (T1 case sends `" 100000000000001 "`) |
| M2 | Confirmation kept after a send | survives | caught (T4: "Connect" after the answer) |
| M3 | `asked` survives a replaced status | survives | **not caught** (C3) |
| M4 | T5a: refused identifier not emptied | survives | caught |
| M5 | Tenant re-read also on status 0 (entering) | survives | **not caught**: no network-failure case |
| M6 | No re-read after a 200 (entering) | survives | caught |
| M7 | Lock never released (entering) | survives | caught |
| M8 | Early return while sending, before the token is read | survives, scan included | caught (busy notice never appears) |
| M9 | Token copied to a `data-` attribute via `FormData` | survives, scan included | caught by `nowhere()` |
| M10 | Check notice: main sentence only | survives | caught (indeterminate) |
| M11 | Marks not cleared when the question is asked | survives | **not caught** |
| M12 | Button never says "Replace the number" | survives | caught |
| M13 | `canEnter` always true | killed | n/a |
| M14 | Check shown without a last result | killed | n/a |
| M15 | Channel forms shown to an agent | killed | n/a |
| M16 | `onChannel` ignores unmount | survives | **not caught** |
| M17 | Lock never refuses | survives | caught (Check during an entering) |
| M18 | `replaceStep`: any confirmation serves any id | killed | n/a |
| M19 | Quiet re-read is loud | survives | caught (currency field would be lost) |
| M20 | `put` takes no turn | survives | **not caught** by this describe |
| M21 | A failed quiet re-read keeps what is shown | survives | **not caught**: no failing re-read case |

**What rests on browser tests alone.** Everything the forms do when used: T1's emptying, what is sent, T4's turns, T5a, the lock, T7, the redraw of the identifiers, focus. The unit tests cover markup, who has which form, the pure `replaceStep`, and the sentences. `use-setup.ts` has no unit test.

**The scan's brittleness.** It breaks on harmless edits: renaming `accessToken`, adding any `useState`, reformatting the two lines.

**Claims not true or not backed.** C1 (T7 "at all"), C3 ("T4's three turns" tested), C6 ("says so"). The STATUS entry's "emptied at every submit before anything else" is true by reading.

## Not checked

- Browser tests, build and typecheck were not run; no behaviour was observed in a browser, including the Enter-before-effect path and focus.
- `lib/setup-messages.test.ts` holding sentences to the note: not read.
- `channelOf`'s shape checks; the settings and hours forms beyond how they keep typed text.
- The docs are not in the diff file; I read 10d, sections 4 to 6 and 8, and the STATUS entry from the working copy.
- The U7 R-rules note was not read; R4 and R10 are taken from comments in `use-form.ts`.
- CSS, the narrow screen, the axe pass, password managers and browser restore.
- About 18 of the 35 tool calls were used.

## Author's response

No High finding, so no narrow review follows; every fix below is checked by the author only.

| Id | Answer |
| --- | --- |
| C1 | Partly fixed: the tenant is read again after any entering or check, a failed request and a 200 the page did not understand included. The number's status is not read again by itself on that path, and the sentence still says "Try again": in 10d as known and not solved. |
| C2 | Fixed: the two tests are named for what they check, and the scan also refuses `FormData`, `namedItem`, `.elements`, `dataset`, `setAttribute`, `history.`, `location`, `fetch(` and `.value`, and a `return` or an `if` between the handler's first line and the reading. It is still a scan, and still breaks on a harmless rename; the note says it is a weak check. |
| C3 | Fixed: a browser case asks, has a check answered, and finds the question asked again with nothing sent. A mutant that keeps the confirmation across a new status fails it. |
| C4 | Not done: in 10d. The next press asks again, so nothing is sent unasked. |
| C5 | Fixed: an answer to an entering, whatever it is, makes the question new. Not tested. |
| C6 | Said in 10d. |
| C7 | Not done: needs an answer the API does not give; in 10d by reference. |
| C8 | Not done: in 10d. |
| C9 | Not done: in 10d. |
| C10 | Not done: in 10d. T5a's wording is the maintainer's to widen. |
| C11 | Fixed: both moved. |
