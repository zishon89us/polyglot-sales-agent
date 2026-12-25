# Gate 4 review: setup page, the settings and hours forms; and a narrow check of G1

Everything below is from reading the copy at `/tmp/review-j` and from 21 mutants run with the one permitted unit command (baseline 234 passed). No browser test, build or typecheck was run. `git status --short` is empty at the end.

## Part A

**Verdict: not ready to pass.** No High finding, but five Medium ones: stale form fields can revert another person's change, a dropped submit is silent, the as-built note misstates what is sent, the time fields may be untypeable on an iPhone, and the unit command tests no form behaviour.

### Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| A1 | Medium | `components/hours-form.tsx:56,64`; `components/settings-form.tsx:220,259` | A value nobody touched can be sent (P6, P6a). Each form compares against the newest read, but its fields can still show an older one. | `HoursForm` builds `rows` once in `useState` (line 56) and only resets them on its own save (line 76). A settings save replaces `tenant.settings` wholesale (`setup.tsx:303-308`), so `hours` becomes the answer's while the rows stay old. If the answer's hours differ (another owner, another tab), an untouched "Save hours" sends the old list instead of "Nothing was changed."; the text view above shows the new hours. Mirror case: after an hours save, `Fields key={drawn}` is not bumped. From my memory of React's source (not run), inputs with a non-empty initial value, the select and the checkboxes keep their old values, so the next "Save" would send them. | Give each form its own baseline: the read its fields were drawn from, updated only when that form redraws. Or redraw the untouched fields of the other form when a save's answer differs. |
| A2 | Medium | `docs/design/notes/m4-u18a-setup-page.md` §10c; `lib/setup-forms.ts:41-43` | Section 10c is untrue of the code in two places, and cites the wrong rule in a third. | 10c: "an emptied one as `null`". The code sends `""` (`change[field] = typed[field]`), and the unit test pins `{ currency: "" }`. P6 itself does not say null. 10c: "A 403 `role-not-allowed`". The code and API use `forbidden-role` (`lib/setup-messages.ts`, `apps/api/src/guard.ts:90`, P5). 10c heads refusals "(P7)"; P7 is warnings, refusals are P6. | Correct 10c. If `null` was the intended wire value, that is a code change needing a decision. |
| A3 | Medium | `settings-form.tsx:226-228`; `hours-form.tsx:69-71` | A submit ignored because the other form is saving gives no sign at all. | `take()` false leads to a bare `return`: no notice, no focus move. `useForm` sets `sending` true and false around a `send` that resolves almost at once, so the button does not visibly change. An owner who presses "Save" then "Save hours" sees "Saved." take focus in the settings form and has nothing telling them the hours were not sent. 10c documents "does nothing", so this is as built, not a slip. | Hold the lock as state so the other submit shows it is waiting, or show a fixed sentence from `lib/` on the ignored form. |
| A4 | Medium | `hours-form.tsx:116,134` | `inputMode="numeric"` on fields that must hold `09:00`. | As far as I know, iOS shows a digits-only pad for `numeric`, with no colon; an owner on an iPhone could then not type a valid time. Not verified on a device. Section 4 says "two text fields" and asks for no input mode. | Drop `inputMode`, or verify on iOS and Android first. |
| A5 | Medium | `components/setup.test.tsx`; `browser/setup.browser.test.ts` | The unit command checks no behaviour of the forms, and some behaviour is checked nowhere. | `setup.test.tsx` mocks `use-setup`/`use-session` and renders static markup. Every behavioural mutant in the components survived it (table below). Seven mutants would also survive the browser cases as read: the settings form never releasing the lock, the settings form ignoring the lock, the read hours left unsorted, `put` taking no turn, and the three under Part B. The "P4a" browser case covers one direction only (settings saving, hours blocked); its title says so. No case asserts that typed-but-unsaved text in the other form survives a save: the P4a case types Tuesday 10:00 and never looks at it again. | Add component tests with a DOM for `send`: lock released after 200, 422 and a throw; both directions of the lock; the other form's typing kept. Add a unit row with an unsorted read. |
| A6 | Low | `settings-form.tsx:239-241`; `setup.tsx:312-314` | A 401 at a save leaves the form drawn, with no message and a live button, until navigation completes. | `onAnswer` calls `useSession`'s `ended` directly, not `useSetup`'s `over`, so `gone` is never set and the tenant stays drawn. A reading's 401 does hide it. Section 4 says the forms "are taken away". The browser case only waits for the URL. | Route a save's 401 through the same `gone`. |
| A7 | Low | `settings-form.tsx:165-189` | Template languages: P6 asks for `aria-describedby` and `aria-invalid` at the field. | Only the `<fieldset>` has `aria-describedby`; neither checkbox has either attribute. The notice's link goes to the Arabic checkbox, which is unmarked. No test refuses `template_languages`, `default_language`, `name` or `time_zone` in the form. | Put `aria-invalid` and `aria-describedby` on both checkboxes; add a case. |
| A8 | Low | `hours-form.tsx:109,127,148,161` | Words on the page that are neither in `lib/` nor in 10c's list (P1/R2). | ", {day}, period {n}" and " to {day}" are written in the component. They are spoken as part of label and button names. | Move to `FORM_WORDS`; list them in 10c. |
| A9 | Low | `settings-form.tsx:150-152` | An API-supplied text is drawn without `UntrustedText` (P8). | A default language the page does not know becomes `<option>{settings.default_language}</option>`. `lib/api.ts` accepts any string for it. React escapes it, and an `<option>` cannot hold the `<span dir="auto">`, so this is a deviation with no markup risk. The core only stores supported languages today. | Say so in 10c as an exception, or show a fixed "(unknown)" label and keep the value. |
| A10 | Low | `hours-form.tsx:141-162` | "Add a period" and "Remove" stay live during the form's own save, and focus is lost on removal. | A row added while the save is in flight is thrown away by `setRows(rowsOf(answer))` at line 76. "Remove" deletes the focused button, and the fourth "Add" removes itself, so focus falls to `<body>`. Section 6 names no rule for this. | Disable both while sending; move focus to the day's next control or its legend. |
| A11 | Low | `lib/setup-forms.ts:29-30,45`; `lib/api.ts:206` | A read the form cannot represent would be sent untouched. | `strings()` accepts any tags. A read of `["ar","fr"]` or `["ar","ar"]` makes `sameSet` false with nothing ticked differently. Not reachable today: the core stores a de-duplicated subset of ar/en (`packages/core/src/settings.ts:176,185`). | Compare only over the tags the form has, or reject the shape in `api.ts`. |
| A12 | Low | `hours-form.tsx:51-56` | A ref is written during render. | `next()` increments `count.current` inside the `useState` initialiser. Under StrictMode it runs twice and ids skip. Harmless here (ids are client-only), but against React's rule. | Derive ids in the initialiser from the index and keep the counter for handlers. |
| A13 | Low | `settings-form.tsx:239`; `hours-form.tsx:82` | A save still in flight when `SignedIn` is remounted can sign the new session out. | The forms have no turn guard on unmount. An old save answered 401 calls `ended`, which belongs to `Setup` and is still live: `memory.forget` and a move to `/sign-in`. `onSaved` is a no-op on the unmounted part. Needs a `pageshow` or session change during a save; narrow. | Give `means` a "still mounted" check before `onAnswer`. |

### Answers with no finding

1. **What is sent.**
   - The settings form sends only the six texts and `template_languages`; the hours form sends only `business_hours`. Neither can send the other's.
   - Nothing is trimmed (`typed` returns `field.value`).
   - A read `""` or an absent setting equals an empty field and is not sent.
   - An unknown language tag stays selected through the extra option and is not sent.
   - A time zone is plain text.
   - Template-language order does not matter.
   - Hours are compared after sorting both sides, so order is tolerated.
   - An empty week is sent only when `settings.business_hours` is absent; once read as `[]` it is "Nothing was changed.".
   - Emptied fields go as `""`, not null (A2).
2. **The lock.** `take` is followed at once by `try/finally release` in both forms; an exception, either early return or an unmount still releases. Two saves cannot be in flight: the ref is checked and set synchronously. The nothing-changed return happens before `take`.
3. **After a save.**
   - `setDrawn`, `onSaved` and the notice land in one batch, so the settings fields redraw from the answer.
   - The other form's typed text is kept: nothing remounts it.
   - `put` takes a turn, so a late GET cannot overwrite a save.
   - In this slice no GET can be in flight while a form exists, because `ask` sets `asking`, which unmounts the forms.
   - That same fact is a hazard for the next slice: P4's re-read after credentials cannot use `ask` as it is without losing typed text.
4. **Refusals.**
   - 422: text fields and the select get `aria-invalid` and `aria-describedby` pointing at an existing `error-<name>`.
   - Every link target (`#field-…`) exists.
   - Typed text stays, since the `key` is unchanged.
   - 403 `forbidden-role`: the sentence is shown and the session is asked once.
   - 429, 503 busy, 403 csrf and anything else each get a sentence.
   - A 422 naming only unknown fields gets the generic sentence.
   - The only answers that leave a form with no message are the 401 (A6) and the ignored submit (A3).
5. **P8.** The 422's `message`, `title` and `allowed` never leave `lib/api.ts`; only `field` strings do, and they are filtered through `SETTING_FIELDS` before use as keys. No API text reaches an `id`, `href`, `aria-*`, `data-*` or class. The one exception to `UntrustedText` is A9.
6. **Accessibility.**
   - Every input has a label.
   - Each weekday is a fieldset with a legend.
   - Button names are unique ("Remove Monday, period 1", "Add a period to Monday").
   - `.unseen` is a standard clip.
   - The notice takes focus on each showing.
   - The submit is `disabled` until ready and `aria-disabled` while sending.
7. **Claims resting only on browser tests.** In 10c and the STATUS entry: one save at a time, the answer taking the page's place, refusal marking and links, focus on the notice, redraw after a save, the 403 and 401 paths, and "nothing sent when unchanged" in the hours form. The STATUS line "Tested as markup and in a browser…" is accurate. The untrue claims are in A2.
8. **CSS.** Nothing wrong found in the added rules.

### Mutants

Unit result is from the permitted command. The browser column is my judgement from reading the cases, not a run.

| # | Mutant | Unit | Browser as read |
| --- | --- | --- | --- |
| M1 | `setup-forms`: absent and empty no longer equal | killed | |
| M2 | `sameSet` made order-sensitive | killed | |
| M3 | never-set hours treated as `[]` | killed | |
| M4 | read hours not sorted before comparing | **survived** | survives (fixtures are sorted) |
| M5 | half-filled row dropped | killed | |
| M6 | settings form never releases the lock | **survived** | survives (no later save needs the lock) |
| M7 | settings form ignores the lock | **survived** | survives (only the other direction is tested) |
| M8 | `Field` loses `aria-describedby` | survived | caught |
| M9 | `SignedIn` key removed | **survived** | survives (see Part B) |
| M10 | forms drawn for an agent | killed | |
| M11 | `onSaved` drops `state` | survived | caught |
| M12 | a fifth period offered | survived | caught |
| M13 | `usePart` cleanup takes no turn | **survived** | survives (see Part B) |
| M14 | fields not redrawn after a save | survived | caught |
| M15 | hours form sends when nothing changed | survived | caught |
| M16 | notice takes no focus | survived | caught |
| M17 | demoted owner: session not asked | survived | caught |
| M18 | hours labels lose day and period | survived | caught (`getByLabel`) |
| M20 | hours form never releases the lock | survived | caught (422 then a second save) |
| M21 | `gone` not applied after a 401 | **survived** | survives (the case only waits for the URL) |
| M22 | `put` takes no turn | **survived** | survives (no reading in flight at a save) |

There is no M19; it was planned and not run.

### Not checked

- Any browser behaviour, including React's handling of changed `defaultValue`/`defaultChecked` (A1's second half) and the iOS keyboard (A4).
- Whether the API's `missing: business_hours` is exactly "`business_hours` absent from the settings" (P6a's wording against the code's test).
- What the API answers for `""` or `null` in a setting.
- `boundary.test.ts`'s guard contents, the lib tests for `saveRefusal`, and unit test lines 190-290 in detail.
- The 360 px layout and the automated accessibility pass.
- The wording of `OUT_OF_DATE`, and whether anything refreshes the token after `csrf-failed`.

## Part B

**G1: fixed.**

- **(a) No value read under one session can be committed under another.** `Setup` returns a `<p>` or `Unknown` for `asking` and `unknown`, so `SignedIn` and all its state unmount on those paths: `pageshow`, and `unknown` then "Try again".
  - `who` can go from `in` X straight to `in` Y: `ask` only sets `asking` when coming from `unknown`, and `askWho` calls it after a 403. In that case `key={who.session.csrfToken}` remounts `SignedIn` in the same commit.
  - Two sessions sharing a token is not possible in practice: `apps/api/src/auth.ts:333` makes each session's token from 32 random bytes at sign-in, the only creation site I found.
  - Same session with a changed role keeps the mount, which is P5's intent.
- **(b) An old mount's reading cannot reach the new one.** The cleanup takes a turn, so `newest(mine)` fails before `over` is called: no state set, no `ended`. The exception is a form's save, not a reading (A13, Low).
- **(c) The browser case would fail on the old code and does not pass vacuously.** The old `Setup` kept the parts and committed the regions before the effect re-asked, so the observer would record "Asia/Riyadh". The case asserts `drawn.length > 0` and waits for the new mount's `asking`. It covers only the `pageshow` path with no reading in flight.
- **(d) Nothing touched is broken.** `Region` focuses only after a press, and its ref resets on remount. The settings region is still left out when the tenant failed (`setup.tsx:329`). `asked.current ??= turns()` is the accepted lazy ref initialisation. The `latest` ref is written in an effect.

### New finding

| Id | Severity | Where | What is wrong | Fix |
| --- | --- | --- | --- | --- |
| B1 | Medium | `components/setup.tsx:375`; `components/use-setup.ts:290-296,329-331` | Three parts of the fix are held by no test. Removing the `key` (M9), the cleanup's turn (M13) or `gone` (M21) passes the unit command, and would pass the browser cases as read. The `key` is the only guard on the direct `in` X to `in` Y path. No test title claims these, so this is a gap, not a false claim. | A component test with a DOM: change the session's token with no `asking` between and assert nothing old is drawn; unmount with a reading in flight and assert `ended` is not called; a 401 reading hides both parts. |

### What was read

`components/setup.tsx`, `use-setup.ts`, `use-session.ts`, `lib/turns.ts`, the G1 browser case, `setup.test.tsx` lines 40-110, `apps/api/src/auth.ts` (token creation and the session body), and the Part B diff for `setup.tsx` and the start of `use-setup.ts`.

Not checked: whether the API can change a live session's user or tenant in place; `lib/memory.ts`; `turns.test.ts`.

## Author's response

No High finding, so no narrow review follows; every fix below is checked by the author only. Part B is about the pull request under this one (#438) and is answered in its own review file; B1's test of the `key` is in this pull request.

| Id | Answer |
| --- | --- |
| A1 | Fixed the first way: each form compares with what its own fields were drawn from, and takes a new baseline only at its own save. A browser test has each form's save bring a change to the other's settings; the untouched form then sends nothing. A mutant comparing with the newest reading fails it. The mirror case (React keeping old field values) was not looked into: with a baseline of its own the form no longer depends on it. |
| A2 | Fixed: 10c says an emptied setting is sent as an empty text, names `forbidden-role`, and cites P6. No change to what is sent. |
| A3 | Fixed the second way: the form whose submit was not sent says "Another change is still being sent. Nothing was sent from here. Try again in a moment." and takes focus. In the note and tested in a browser. |
| A4 | Fixed: the time fields ask for no keyboard. Not tried on a phone. |
| A5 | Partly fixed, in a browser, since the repository has no DOM for component tests: the lock both ways round and let go after an answer (M6, M7), the other form's typing kept, and a unit row with an unsorted read (M4). Not done: the lock after a 422 or a throw of the settings form; `put` taking no turn (M22), which nothing in this slice can reach. |
| A6 | Fixed: a save's 401 goes through the same `gone` as a reading's. Tested only as far as the move to the sign-in page. |
| A7 | Fixed: both boxes carry `aria-invalid` and `aria-describedby`; a browser case refuses the two language settings. |
| A8 | Fixed: `PERIOD_WORDS` in `lib/setup-messages.ts`, listed in 10c. |
| A9 | Said in 10c as an exception. |
| A10 | Partly fixed: "Add a period" and "Remove" are disabled during the form's own save. Focus after "Remove" is not moved: in 10c as not done. |
| A11 | Not done: not reachable today; in 10c. |
| A12 | Fixed: the first rows are numbered by their place, and the counter is written by handlers only. |
| A13 | Fixed: an answer to a save from a page that has gone is dropped. Not tested. |
