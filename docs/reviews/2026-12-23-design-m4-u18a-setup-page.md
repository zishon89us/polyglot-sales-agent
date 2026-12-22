# Design review: M4 U18, first part, the setup page

Reviewer: independent, read-only, in `/tmp/review-d`. Nothing was changed, run or built. Browser and password-manager behaviour is reasoned, not observed; each such point is marked "not verified".

## What I read

- The note `docs/design/notes/m4-u18a-setup-page.md` (whole), `docs/decisions-needed.md` row 76, and the last entry before "## Next" in `docs/STATUS.md` (lines 1509-1517).
- `docs/requirements/user-stories.md`: US-D6 (1-7), US-D1, US-D7.
- `m4-u7-sign-in-pages.md`: R1-R13, sections 6 and 10 in full; section 4 not read line by line.
- `m4-u8-tenant-setup.md`: S1-S13 (rule rows only).
- `m4-u9-channel-credentials.md`: K5, K8, K10, K12-K16, D3, D4, D8 (rule rows only).
- API: `apps/api/src/tenant.ts` and `channel.ts` (whole), `packages/core/src/settings.ts` and `channel-credentials.ts` (whole), parts of `packages/core/src/profile.ts` and `names.ts`, `apps/api/src/guard.ts` (problem codes and lines 330-360), `packages/db/src/channel.ts` (`readChannelStatus`), `docs/design/openapi.yaml` (`ChannelStatus`, `Tenant`).
- Dashboard: `lib/api.ts`, `lib/messages.ts`, `components/use-form.ts`, `sign-in-form.tsx`, `password-field.tsx`, `untrusted-text.tsx`, `boundary.test.ts` (whole), and greps of `notice.tsx`, `server/forward.ts`, `server/headers.ts`, `app.test.ts`, `browser/journey.browser.test.ts`, `tools/journey-setup.sh`, `apps/mock-whatsapp/src/server.ts`.
- `docs/process/review-checklists.md`: reviewer instructions and Gate 2.

## Findings

| ID | Sev | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| D1 | High | Section 4, `support_contact` | The sentence says "a phone number, an email address or a web address". The API takes no web address, so an owner told to try one gets the same refusal again. | `packages/core/src/profile.ts:290-292` (phone or email only); `packages/core/src/settings.ts:205-206` | "That is not a phone number in international form (a plus and 8 to 15 digits) or an email address." |
| D2 | High | Section 4, channel table | The table does not cover every status the API can answer. Connected, `verified: false`, credentials stored, last result `indeterminate` (K15: `rejected` empties `verified_at`, a later `indeterminate` overwrites the result) has no main sentence. Nor does `verified: false` with last result `ok`, after a refused send empties `verified_at` (STATUS 1474-1477). This is the revoked-token case, where the owner most needs a sentence. | Note line 97 needs "a result of `rejected`"; `packages/db/src/channel.ts:200-217`; U9 K15 | Choose the main sentence by `connected` and `verified` alone; make the last result a second sentence. List every combination and test each. |
| D3 | High | Section 4, row 4 | "No credentials" is inferred from "no hint, no time". `token_hint` is also null for any stored token under 40 characters. Whether `last_check_at` is set when credentials are stored is not verified; if not, a stored short token unverified by a refused send reads "its credentials have not been entered". The API has no "credentials stored" property. | `openapi.yaml:2646-2650`; K14; `apps/api/src/channel.ts:61-74` | Do not claim "not entered"; say "…its credentials are not verified. Enter them." Or add an explicit property to `ChannelStatus` (an API change, the maintainer's). |
| D4 | High | T1 vs T4; row 76 (c); STATUS 1513-1515 | T1 says the token is read once at the submit and emptied in the same handler. T4 says the first submit of a replacement sends nothing and the token stays. Row 76 (c) and STATUS say "emptied at every submit", which T4 contradicts. During the question the token sits in the DOM without limit (walking away, bfcache). T4 does not say whether changing the identifier empties it. The component test "empty after each answer" and S9 do not cover this state. | Note lines 109, 112; `decisions-needed.md:82` | Ask the question before a token is taken: an identifier that differs disables the token field until "Replace the number" is confirmed by a button that is not the submit. Or empty at the first submit and ask for a second paste. Then correct row 76 (c) and STATUS. |
| D5 | Medium | T3, T5, P6 | A token pasted into an identifier field is kept and shown. Those fields are plain text; the API answers 422 before any check and does not repeat the value, but "what was typed stays", so the token stays in clear on screen. Plain-text fields are also what browsers restore on reload or back and may keep in form history (not verified). No rule covers this. | `apps/api/src/channel.ts:100-103`; `packages/core/src/channel-credentials.ts:27,57-68`; note line 111 | On a 422 naming `phone_number_id` or `business_account_id`, empty that field instead of keeping it. Give both `autocomplete="off"`, `inputMode="numeric"`, `spellCheck={false}`. Add a browser case. |
| D6 | Medium | T2, T3, section 8 | T2 covers the browser saving the token, not filling the field. A text field followed by a password field on the origin of the sign-in form looks like a login form (not verified); a manager may fill the dashboard password into the token field. R10 (e) reads whatever is there at submit, and a password of 20 or more printable characters passes K5 and is sent to WhatsApp as a bearer token. T3's "always empty when drawn" cannot be held by the page, and the component test cannot see it. | `packages/core/src/channel-credentials.ts:29`; `apps/api/src/channel.ts:109-112`; U7 R9, R10 (e) | Use `autocomplete="new-password"` (browsers do not fill saved passwords into it) or keep `off` and add the managers' ignore attributes (`data-1p-ignore`, `data-lpignore`, `data-bwignore`). Name the field unlike `password`. Say in section 8 that filling is a risk. Put the choice in section 9. |
| D7 | Medium | P4, T7, P2 | No rule orders answers. The settings form and the channel form each run one request at a time, so a `GET /tenant` after a PUT can race a PATCH; the older answer can land last and overwrite the newer state. U7 section 10 has "an answer to an older question is dropped" only for "Try again". | Note lines 46, 115; `components/use-form.ts:27-47` (the lock is per form) | One counter for the state; an answer is applied only if no newer question or save was started since. Name a component test with two answers out of order. |
| D8 | Medium | P4, P6 | What the re-read `GET /tenant` replaces is not said. If it replaces the fields, typed and unsaved settings are lost on "Check now". If it replaces the P6 baseline but not the fields, the diff is wrong. If it fails, P2 shows the generic sentence "for that part", which also removes a form holding typed text. | Note lines 44, 46, 48 | State that the re-read replaces `answering` and `missing` only. Make the state its own region; its failure does not touch the settings form or its baseline. |
| D9 | Medium | P6 | Absent versus empty is not defined. `GET /tenant` leaves an unset setting out. The API has no way to clear a setting (no null; `""` is 422). The empty hours list is allowed by S6 and is a value, but an unset `business_hours` and "closed all week" look the same in the editor, so "only what changed" never sends `[]`. A business with no staffed hours can then never clear `business_hours` from what is missing, assuming `[]` counts as set (not verified in the db). The comparison of lists is not said. | `apps/api/src/tenant.ts:31-33`; `packages/core/src/settings.ts:170-187,220-231`; `profile.ts:254-255` (the API sorts); U8 S6 | Say: absent equals empty input and is not sent; an emptied field of a set setting is sent and its 422 shown. Hours are compared as the sorted list the API returns. While `business_hours` is in `missing`, a save sends it even when empty (or an explicit "Closed all week" control). Template languages are compared as a set. |
| D10 | Medium | P1, section 7 ("existing checks cover the new files") | The existing checks refuse this design. `call` takes only GET and POST, and the boundary test rejects any other method. The file's stated invariant, "nothing else of an answer's body leaves this file, but for who is signed in", ends. R2's "nothing else of the answer's body is shown" does not hold as written for a page that shows settings and identifiers. The note does not say what a 200 of the wrong shape does (U7 treats a malformed session as no answer). | `lib/api.ts:6-8,30,99-103`; `boundary.test.ts:95-98` and its "checks fail" row for `call("DELETE", …)` | Name the changes: PATCH and PUT added to `call` and to the guard's pattern, with rows that still fail for DELETE and for built addresses. A shape check for each 200 body in `lib/api.ts`, a wrong shape being status 0. Amend R2 explicitly; P8 is the rule for what is shown. |
| D11 | Medium | T5, T6 | Two different limits answer the same 429. The session's limit and the tenant's check limit both use `rate-limited` with `Retry-After`. "Too many checks this hour" is false when it is the session's limit. | `apps/api/src/guard.ts:100-104,351-354`; `apps/api/src/channel.ts:105-108,136-139` | A sentence true of both ("Too many requests. Try again in N minutes."), or a distinct code from the API. |
| D12 | Medium | P6, section 4 `business_hours`, section 6 | A hours error cannot be located. The API answers one problem for the field `business_hours`; the places are only in `message`, which P6 forbids showing. An owner with up to 56 time fields gets one sentence. The sentence also omits `24:00` only as a close and a period past midnight written as two. | `packages/core/src/settings.ts:220-231`; `profile.ts:231,235` | Either the API answers indexed fields (an API change), or the page marks the weekday group and the sentence lists every rule. Decide and say which. |
| D13 | Medium | Section 7, S4 | S4 needs an agent and nothing shown creates one. The journey's set-up creates a tenant and invites one owner; U10 is not built. No operator command inviting an agent was found by grep of `apps/ops/src/commands.ts` (not verified beyond that). | `tools/journey-setup.sh:10-11`; note lines 6-7 | Name how the agent comes to exist, or move S4 to a component test plus an API test until U10. |
| D14 | Medium | Section 7, S1-S3, S8 | The journey's API points WhatsApp at `http://127.0.0.1:9`, so today every entering answers `channel-unavailable`. The note does say the set-up gains the stand-in. The mock accepts one token and answers 401 to others, which fits S2; I did not verify that it serves the route the credentials check calls. S1-S3, S8 and any "Check now" share one tenant's ten an hour, so retries can meet 429. | `browser/journey.browser.test.ts:224`; `apps/mock-whatsapp/src/server.ts:325-326,406-407`; K12 | Confirm the mock answers K7's call. Give each case its own tenant, or state the count. Say how S3 stops and restarts the stand-in without disturbing the other cases. |
| D15 | Medium | Sections 4 and 5 | `business_account_id` may be null when connected. "Connected." always shows it, and T3 fills its field from it. | `openapi.yaml:2639-2642`; `packages/db/src/channel.ts:194` | Say what is shown and what the field holds when it is null. |
| D16 | Medium | T4 | T4 depends on the page knowing the connected number. P2 lets the channel part fail to load while the rest is shown. If the credentials form is shown then, a replacement is not asked about. | Note lines 44, 112 | No credentials form until `GET /tenant/channel` has answered 200. |
| D17 | Low | Section 6 vs U7 section 6 | U7: a refusal naming a field puts focus on the field, and no live role is used. P6 puts focus on a summary linking to fields. That is a reasonable change for several fields, but the note says "As U7's section 6". The summary's links must be literal `href="#field-…"` (the guard forbids `href={`), and `Message.links` knows only two targets. | `notice.tsx:44`; `boundary.test.ts:128`; `lib/messages.ts:16-18` | State the deviation, the literal anchors and the widened `Message`. |
| D18 | Low | R10 (b), (c); R4 | "Check now" is "apart from" the form and "Try again" is outside any form; `useForm` gives its lock and its enabled-after-effect only to a `<form>`. "Add a period" and "Remove" must be `type="button"`. The submit that becomes "Replace the number" confirms on a second Enter. | `components/use-form.ts:19-47` | Make "Check now" its own form with one submit, or name the shared lock. See D4 for the confirmation. |
| D19 | Low | Section 4, "the fields now hold what the answer holds" | The fields are uncontrolled (as P10 and R5 want); React does not update them from new props. | `sign-in-form.tsx:47-58` (the pattern in use) | Say how: the form is remounted by a key on a successful save. The number of hours rows is React state; their values are not. |
| D20 | Low | P5 | After 403 `forbidden-role` the page "asks `GET /session` once", and what happens then is not said. | Note line 47 | Say: the forms are taken away (which discards a typed token) and the agent's view is shown. |
| D21 | Low | Header; US-D6, 2 | `GET /tenant` answers `pack` and the page does not show it. The note claims only criteria 1, 3, 4 and 7, so this is an omission, not a contradiction. | `apps/api/src/tenant.ts:39` | Show the pack as text, or say why not. |
| D22 | Low | Section 9, row 76 | Choices that are the maintainer's and are missing: (1) accepting that a browser or manager may save or fill the token, and the attribute chosen (D6); (2) English only, with P9's dates in the browser's language on an English page; (3) an agent sees the notification address, the support contact and the business account's identifier, which (b) mentions only as "the settings"; (4) T1's cost of re-pasting the token after every refusal, a typo in an identifier included; (5) any API change that D3, D11 or D12 leads to. | Note lines 177-183 | Add them to section 9 and to row 76. |
| D23 | Low | Section 7 | Rules with no test named: P2 (nothing of the tenant in server markup; one part failing alone), P4 (a failed re-read shows the generic sentence, not the old state), P7 (unknown warning shows nothing), P9, T2's attributes (the scan names only `value`, `defaultValue`, `onChange`), T7, the 403 path of P5, D7's ordering, D2's combinations. | Note lines 132-155 | Name one test each. |
| D24 | Low | Section 1, third bullet; T4's sentence; section 6 speed | "The page can show less than the API holds" is followed by a sentence saying it can edit all that can exist. T4's warning omits that a waiting message then goes out from the new number (D3 of U9). P2 keeps the tenant out of server markup, so the three-second paint is of a shell (U7 section 10 already says this of `/`). | Note lines 23-25, 112, 125-126 | Reword; add the sentence; say what the paint measures. |

## Statements checked and found right

- A save's answer carries `answering` and `missing`; entering and a check do not (`apps/api/src/tenant.ts:66-71`; `apps/api/src/channel.ts:61-74`).
- An agent may call both GETs; the three changes are the owner's (`tenant.ts:53,58`; `channel.ts:91,97,134`).
- 403 `forbidden-role` exists and is decided after the forgery check and the session's count (`guard.ts:88-90,340-357`).
- There are eight settings and six supported languages (`settings.ts:24-33`; `names.ts:116`).
- The warning's code is `default-language-has-no-templates` (`settings.ts:43`).
- The 422 fields for business hours and template languages are each one field, not indexed (`settings.ts:178-181,224-227`).
- An empty template list is refused, so "Choose Arabic, English or both" fits (`settings.ts:174`).
- An unknown key is the field `settings` (`settings.ts:126`).
- The six `missing` codes match the API's design (`openapi.yaml:2473-2479`).
- A 422 on entering does not count against the limit and repeats no value (`channel.ts:100-103`; `channel-credentials.ts:57-68`).
- No guard test forbids `<datalist>`, `<select>`, `Intl.supportedValuesOf` or an uncontrolled input; the existing forms are uncontrolled. The dashboard's TypeScript lib is ES2023.
- The forwarder passes PUT and does not read or log bodies, by its header comment and its test's method list (`server/forward.ts:3,58`; `forward.test.ts:221`). The no-logging claim was not traced through the code.

## Gate 2 checklist, where it fits a note

- Lists the same in each document: pass for missing codes, settings, languages and the warning; fail for row 76 (c) and STATUS against T4 (D4).
- The design can be tested: fail for S4 (D13); cannot judge S1-S3 (D14).
- Failure behaviour for every external dependency: pass for WhatsApp (`channel-unavailable`, `indeterminate`); fail for the unlisted status combinations (D2).
- A rule said to be enforced by code, and its inputs others control: T1 and T3 depend on the browser and a password manager (D5, D6).
- A STRIDE entry for the trust boundary: deferred by section 10 to "when built"; cannot judge.
- The other items (C4, arc42, ADRs, data model, LLM risks) do not apply.

## What I did not check

- Any behaviour of a real browser or password manager: saving, filling, form history, bfcache, restoring fields on reload, retrying a PUT. All of D5 and D6 on that side is reasoning.
- Whether the API or a proxy logs request bodies. I read K14's claim and STATUS's account of the scan, not the logger.
- Whether storing credentials sets `last_check_at` and `last_check_result` (D3); `storeCredentials` was not read.
- Whether an empty `business_hours` list clears the `missing` code (D9); `readTenantSetup` was not read.
- Whether the mock serves the credentials-check route, and whether any operator command creates an agent, beyond one grep each.
- U7 sections 4 and 5, the prose of U8 and U9 outside the rule rows, `apps/api/src/guard.ts` outside the lines named, `forms.test.tsx`, `pages.browser.test.ts`, the `Settings` and `ChannelCredentials` schemas of `openapi.yaml`, NFR-U2, U3 and P4's text, ADR 0008 and 0011, `threat-model.md`, decisions rows 74 and 75.
- 360 px with the hours editor, and the paint time: nothing exists to measure.
- No test, build or network call was run.

---

# Narrow review: D1 to D4 in `docs/design/notes/m4-u18a-setup-page.md`

Read-only, in `/tmp/review-d2`; nothing changed, nothing run.

## Verdict per finding

- **D1: fixed.** Line 84 now says "a phone number in international form (a plus and 8 to 15 digits) or an email address", which matches `isSupportContact` (`packages/core/src/profile.ts:290-292`) and the 422 at `packages/core/src/settings.ts:200-207`.
- **D2: fixed with a remark.** Lines 103-119 decide a main sentence by `connected` and `verified` and a second by the last result, so all eleven combinations have sentences and line 175 tests each. Two combinations read badly (N2, N5).
- **D3: fixed in the channel region, not in the list of what is missing.** Lines 121-128 no longer claim "not entered" and say nothing about a token without a hint. The same kind of claim survives at line 73 (N1).
- **D4: fixed with remarks.** T1 (line 138) has no exception, and T4 (line 141) empties the token at the submit that only asks. Row 76 (c) and (d) and `docs/STATUS.md:1518-1529` say the same as the note. T4 works as steps: submit, question, paste again, press "Replace the number". Two gaps remain (N3, N4).

## New or remaining problems

| # | Severity | Line | Problem |
| --- | --- | --- | --- |
| N1 | High | 73 | The sentence for `channel-credentials` is "WhatsApp did not accept the stored credentials. Enter them again." The code only means a number is connected and its credentials are not verified (`openapi.yaml:2480-2481`, `packages/db/src/settings.ts:37`). So it is false when none were ever stored, or when the last check was `indeterminate`. It also sits on the same page as line 111, which was reworded to avoid exactly this claim. Suggested: "The WhatsApp number's credentials are not verified. Enter them." |
| N2 | Medium | 110, 119 | "Connected." can be followed by "This service cannot read the stored credentials." `statusBody` (`apps/api/src/channel.ts:61-72`) overrides only the result with `unreadable` and takes `verified` from the stored row. A check on a verified number whose value cannot be read would therefore show both sentences, the first of which misleads. I did not check whether such a check empties `verified_at`; if it does, this combination cannot occur. |
| N3 | Medium | 141, 143 | T4's question bypasses T5a. With a number connected, a token pasted into the identifier's field is "another identifier", so the submit sends nothing and asks the question. No 422 arrives, so T5a never empties the field and the token stays on screen in clear. Browser case S7 (lines 214-217) would meet the question instead of the refusal if its tenant has a number connected. Suggested: check the identifier's shape (5 to 20 digits) before asking, and empty it on failure. |
| N4 | Low | 138 | T1's "at every submit without exception" is not what the existing hook does. `useForm` returns before calling `send` while a request is in flight (`apps/dashboard/components/use-form.ts:38-40`), so a token pasted and submitted during that time stays in the field. The note should say the emptying happens before the lock, or that no submit is possible while sending. "Check now" is a separate form, so pressing it also leaves a typed token in place. |
| N5 | Low | 111, 117, 141 | Wording and small gaps: (a) "Enter them below." is also shown to an agent, who has no form (P5), and to an owner whose last result is `indeterminate`, where "Check now" may be enough. (b) "Connected." followed by "WhatsApp did not accept them…" has no antecedent for "them", and contradicts the main sentence if that combination can occur. (c) T4 does not say whether "Replace the number" stays armed after the confirmed submit is refused or after the status is read again. |

## Not checked

- The `PHONE` pattern itself; I relied on the 422 message's "8 to 15 digits".
- U9's rules K13 and K15, `storeCredentials` and `checkChannel`: which combinations of `verified` and last result can really be stored, and what an unreadable check does to `verified_at`.
- `readTenantSetup`: I took the meaning of `channel-credentials` from its doc comment and the OpenAPI description.
- Whether the submit button is disabled while sending (bears on N4).
- Any browser behaviour, and everything in the note outside D1 to D4, including decisions row 74.

---

# Narrow review: token-scan console wrapper and the `channel-credentials` sentence

## Verdicts

| Fix | Verdict |
| --- | --- |
| 1. `collectOutput()` in `tools/token-scan.test.ts` | **Fixed** for the reported finding (an `Error` given to the console is now caught). One new Medium gap remains, below. |
| 2. Sentence for `channel-credentials` in `docs/design/notes/m4-u18a-setup-page.md`, section 4 | **Fixed**. The sentence is true in every case the code can be answered. |

## Fix 1: mutants

Each was inserted just before `const read = readChannelCredentials(request.body);` in `apps/api/src/channel.ts`, run alone, then restored.

| Mutant | Test result | Names the console? |
| --- | --- | --- |
| (a) `console.error(new Error(JSON.stringify(request.body)));` | Fails | Yes: 7 entries, `"where": "this process's console.error"` |
| (b) `console.warn("failed", { cause: new Error("x", { cause: new Error(String(...access_token)) }) });` | Fails | Yes: 7 entries, `"where": "this process's console.warn"` |
| (c1) `console.log("%s", { toString: () => String(...access_token) });` | **Passes** | Not caught |
| (c2) `console.log("%s", new (class { #t = String(...access_token); toString() { return this.#t; } })());` | **Passes** | Not caught |

What `collectOutput` does, as read:
- It wraps `write` of `process.stdout` and `process.stderr`.
- It wraps every function-valued key of `console` except `Console`, and asserts more than 15 were wrapped.
- It keeps strings as they are and every other value as `inspect(value, WHOLE)` (depth 12, no string or array limit), joined by spaces, then calls the original.

## New finding (Fix 1 only)

**N-A, Medium: the wrapper keeps each argument as `util.inspect` renders it, not what the console prints after applying a format string.**

Where the first argument holds `%s`, `%j`, `%o` or similar, Node's console converts the later arguments differently from `inspect`. I compared the two outside the test on this Node (v22.23.5), using `util.format` against the wrapper's own expression:

| Call | Console's text holds the token | Wrapper's text holds the token |
| --- | --- | --- |
| `"%s"` with an object that has its own `toString` | yes | no |
| `"%s"` with a class instance (private field, `toString()`) | yes | no |
| `"%j"` with a class instance that has `toJSON()` | yes | no |
| `"%o"` with a non-enumerable property (`%o` shows hidden ones) | yes | no |
| A template string `${secret}` (control) | yes | yes |

- **Why it matters:** a value that holds a token in a private field and prints itself through `toString` or `toJSON` is a common shape for a secret wrapper. `console.log("%s", thing)` on one gets past the scan.
- **Why Medium, not High:** a plain string token with `%s` is still kept, and so is an `Error`, which was the original finding. The gap needs both a format specifier and a self-converting or hidden-property value.
- **Smallest repair:** also keep `util.format(...values)` for the same call, beside the inspected text.
- **Limit of my evidence:** in the two passing runs vitest printed no stdout lines at all, so I did not see the token on the terminal. The claim that the console prints it rests on the `util.format` comparison, not on the test run.

**Could the wrapper throw or lose output in a way that matters?**
- **Throwing:** not in practice. `inspect` does not call getters or proxy traps and handles cycles. A throwing `[inspect.custom]` would throw in the real console too.
- **Loss beyond N-A:** `console.dir(x, { depth: null })` on a value nested deeper than 12 would print more than the wrapper keeps (Low, contrived).
- **Stream wrapper under vitest:** mutants c1 and c2 passed, so console text under vitest does not go through the wrapped `process.stdout.write`. The console wrapper is the only net for console calls, which is why N-A is not covered by the stream wrapper.
- **Separate consoles:** a `new console.Console(stream)` is not wrapped. It is caught only if its stream is this process's stdout or stderr.

## Fix 2: the sentence

The note now reads: "The WhatsApp number's credentials are not verified. Enter them." with the gloss "(the code says a number is connected and not verified, and no more: not that any were stored or refused)".

What the code says:
- `packages/db/src/settings.ts` line 82 adds `channel-credentials` exactly when a `channel_accounts` row exists for the tenant (`connected`) and `VERIFIED` is false.
- `VERIFIED` in `packages/db/src/channel.ts` is "an account of the tenant has `verified_at IS NOT NULL`".
- `docs/design/openapi.yaml` describes it as "`channel-credentials` when one is and its credentials are not verified".

The cases that give the code are a number connected with no credentials ever entered, and one whose `verified_at` was emptied by a rejected check or send. "Not verified" is true in both, and the sentence no longer claims anything was stored or refused. The note's own findings table (line 327) records N1 as fixed in the same words.

No new finding on this sentence.

## Not checked

- Anything in the test beyond `collectOutput`, the token forms and the final assertion; in particular where `restore` is run.
- Why vitest showed no stdout lines in the passing runs.
- Any console method other than `error`, `warn` and `log`, and the `depth: null` case, which I reasoned about but did not run.
- Whether "WhatsApp" is right where the account's channel is another one, and whether a non-owner (who cannot enter credentials) is shown "Enter them."
- The rest of the design note, and the two review reports themselves (I did not open them; I worked from your description of the findings).

`git status --short` in `/tmp/review-t3` is empty. My helper files are in `/tmp/rv`, outside the repo.
