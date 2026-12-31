# Design review: the server sends a signed-in page's first content (#464)

Reviewer: an independent subagent that did not write the note, on
2026-12-31, reading a copy of the repository; it ran nothing. Its
report is below, unedited. The author's response follows it, and then
the narrow review of the two High findings' answers.

---

# Review of m4-u18c-first-content.md (design note, nothing built)

Summary: 13 findings: 2 High, 6 Medium, 4 Low, 1 Note.

Read only inside /tmp/review-d3; nothing changed, nothing run. Next.js itself could not be read (no node_modules), so every statement about the framework's internals is from knowledge of Next.js 15/16, not from its source; see "Not checked".

## Findings

### C1 - High - Section 2 step 6, S5, section 1 (forgery token), section 6
**What is wrong.** Step 6 says that until the browser's own answer "every button that sends something is as it is today while a page is not ready: shown, and not acting". No such state exists today, and two of the existing forms would act.

- Today a signed-in page without a session shows no form at all: `components/home.tsx:25-26` returns "Loading." and `components/setup.tsx:420-422` the same. Forms are drawn only with a `Session`, whose `csrfToken` is a required string (`lib/api.ts:25-37`).
- "Ready" in `components/use-form.ts:28-30` means "this component's effect has run", i.e. hydration. It becomes true seconds before the browser's `GET /session` answers. A hydrated form with no token would send without `x-csrf-token`, get 403 `csrf-failed` (`apps/api/src/guard.ts:340-348`), and the page would run R8 ("This page was out of date"), which is false.
- `components/credentials-form.tsx:117` empties the access-token field at every submit, before anything else (T1). Pressed in that window, a pasted WhatsApp token is thrown away for a request that cannot succeed.
- `components/name-form.tsx` (the `<form method="post">` near line 80 and its button near line 106) does not use `useForm` and its submit button is never `disabled`. Today that is harmless because the form only exists after script ran. In a server-sent document it is an enabled native form: on the slowed processor there are seconds between paint and hydration in which a press makes the browser POST `display_name` to `/`, straight to the framework. That breaks U7 R10(c) ("that one button is disabled in the markup the server sends", `m4-u7-sign-in-pages.md:89`). The sign-out button is `type="button"` and is only dead, not harmful.

**Why High.** Built as written it breaks R10 on the landing page and the maintainer is told (section 1) that forms simply "wait, as today".

**What would put it right.** A rule of its own: what a form is while there is content and no token (button `disabled` in the server's markup, enabled by an effect only once a token is held; the credentials field not emptied before that), `NameForm` brought under `useForm`, a `Session`-without-token type, and a browser test that holds the scripts back (as J13a does) and presses each button of a server-sent `/` and `/setup`. Section 6 must list R10 as touched.

### C2 - High - Step 5, S9, section 6 (P2, P4), `/setup`
**What is wrong.** `components/setup.tsx:425-427` mounts the signed-in page with `key={who.session.csrfToken}`, with the stated purpose "nothing read under one session is ever drawn under another". The document's content has no token (S5). When the browser's own answer arrives the key changes, `SignedIn` is remounted, `useSetup` starts again at "asking" and asks `GET /tenant` and `GET /tenant/channel` (`components/use-setup.ts:108-111`). So about 2 to 3 seconds after load, what the server sent disappears, "Loading" regions show, the content returns, and anything typed into the settings, hours or credentials fields meanwhile is lost. The alternative is to drop that key rule, which the note never says.

The note is also silent on whether the browser still asks for the tenant and the channel itself. Step 5 names only `GET /session`. P2 has three clauses (`m4-u18a-setup-page.md:49`); section 6 rewrites only "nothing in the markup". The other two ("then the tenant and the channel are asked for, each once"; "no form for credentials is shown until `GET /tenant/channel` has answered 200") change too, unsaid. If the browser does not re-ask, tenant data fetched under the document's cookie is shown and edited under a session checked only by email and role (C10).

**What would put it right.** Say which: (1) keep the key, accept the remount and say the page redraws (then the gain is paint time only, and fields must be inert until then), or (2) replace the key with a rule that states what ties document content to the browser's session, and whether tenant and channel are re-read quietly (T7's path, `use-setup.ts:32-37`). List P2's other clauses and the key rule in section 6. Add a browser test: type in a field before the browser's answer, the text is still there after.

### C3 - Medium - S5, section 4
**What is wrong.** S5 removes two named fields. The session answer also carries `tenant_id`, `expires_at` and `status` (`apps/api/src/auth.ts:244-255`). They would pass into the hand-over header and, if the object is given to the client component, into the framework's inline data in the document. Section 4's "never" column names the user's identifier and says nothing of the tenant's. For `/tenant` and `/tenant/channel` section 4 says "as the API answers them": every field the API adds later lands in documents with no decision taken.

**What would put it right.** An allow-list on the server: for the session exactly email, role, display name; for the other two exactly the fields `lib/api.ts` reads. Test: an answer with an extra field; the document does not hold it.

### C4 - Medium - S11 against S5
**What is wrong.** S11: the page reads the hand-over "with the same functions that read an answer of the API". The session's reader refuses a body without a string `csrf_token` (`lib/api.ts:93-96`) and is not exported. As written, S5 plus S11 means every hand-over is "not in its shape" and the feature silently never shows anything; or the reader is loosened for real API answers too. Step 2's "200 of the right shape" also implies a shape check in `server/`, a second validator the note does not place.

**What would put it right.** Name a separate reader for the token-less form, say where the server-side check lives, keep `sessionOf` strict.

### C5 - Medium - S1, section 5 (missing rows)
**What is wrong.** S1 excludes the framework's router. It does not exclude the browser's own speculative loads (address-bar prefetch, speculation rules; they send the cookie and `sec-purpose: prefetch`) nor a cross-site top-level navigation, on which a `SameSite=Lax` cookie is sent (`auth.ts:200-201`). Today a document costs the API nothing until the page's script runs. After this, a document alone, with no script run:

- reads the tenant's settings on the server;
- touches the session's idle timer (`packages/db/src/signin.ts:422-427`), so a browser's speculative loads can keep a session alive;
- counts 2 (`/`) or 3 (`/setup`) against the session's 300 a minute (`guard.ts:351`, `session-limit.ts:15-19`), then the browser's own call makes 3 or 4 where today it is 1 or 3. Another site that can navigate a window to `/setup` repeatedly spends the victim's allowance faster and without waiting for script.

Nothing is disclosed cross-site (H4 to H6 and `frame-ancestors 'none'` hold, `server/headers.ts:23,43-46`), but the document's size and time now differ for a signed-in person, where today every document is the same but for the nonce: a new "is this person signed in, owner of a configured business" signal by timing.

**What would put it right.** S1: no first request when `sec-purpose` or `purpose` names a prefetch or prerender. A row in section 5 for cross-site navigation and for the session's count, with the figures per document. Say in section 1 that a document load now touches the session.

### C6 - Medium - Section 1, S8, section 8 (b)
**What is wrong.** Because the server asks before it hands the request to the framework (step 2), the whole document, heading and script tags included, waits for the API: one round trip for `/`, two in sequence for `/setup`, each on a new connection (S7; a TLS handshake each if `PSA_API_URL` is https, `server/config.ts:60-66`). So first paint and the start of script download move later for every signed-in load, by the API's time, up to 1 s. Section 1 says none of this; only S8 hints at it for "a slow API". "About as long as today's wait" for forms is therefore only expected, and is optimistic: script starts later and hydrates a larger tree before the browser's `GET /session` can even be sent.

Choice (b) is described as "less code" only. Its real advantage is that the framework can stream the heading and scripts first and the content when the API answers, so first paint does not regress. That is not said, so the choice is not put fairly.

**What would put it right.** A bullet in section 1: "first paint is later by the API's answer time, at most 1 s; measured in PR 1". Record first contentful paint and time-to-form before and after. Restate (b) with streaming.

### C7 - Medium - Section 7 (NFR-P4 test)
**What is wrong.** J10 waits for `[data-state="in"]` and then reads `settledPaint` (`browser/journey.browser.test.ts:968-1034`, the `measure("/", ...)` call near line 1019; `browser/real.ts:303-306`). With content in the document that selector is present at first paint. `settledPaint` stops after 1.5 s without a new candidate (`real.ts:258-264`). On the slow line the browser's own answer, and whatever it paints (C2's redraw, a notice, an S9 replacement), can come later than that. The case would then pass without seeing it: the same blind spot #451 was (`real.ts:229-231`). The "usable" figure would also record first paint, not "a form can be sent".

**What would put it right.** Wait for a marker set when the browser's own answer has been applied (and forms are enabled), then read the paint; record that marker's time as "usable".

### C8 - Medium - Section 9
**What is wrong.** PR 1 is called "the measurement" but contains the whole mechanism: S1 to S11 and six tests. If the figure fails, all the security-sensitive code has been written and reviewed for nothing. Also, f, g, i and j are put in PR 2, yet PR 1 already ships a document with typed text (the display name and email, `components/home.tsx:67-71`), S9 and S10. Their tests (markup in a name, Back, sign-out then Back, two tabs) belong to PR 1. Section 5's k and section 7's lists are assigned to no PR.

**What would put it right.** PR 0: a throwaway branch that puts fixed content of realistic size in the two documents and runs J10 and the setup case; no API calls, not merged. Then PR 1 with f, g, i, j, k.

### C9 - Medium - Section 8 (a sixth choice is missing)
**What is wrong.** The note never puts the smaller fix: keep R6 and P2, and remove waiting instead of moving data. (1) Start `GET /session` when the document is parsed (a nonce-carrying early script or a preload) rather than after the bundle has run (`use-session.ts:65-66`); (2) on `/setup` ask tenant and channel at the same time as the session instead of after it (`setup.tsx:427`, `use-setup.ts:108-111`); a 401 costs nothing. On the test line each round trip is at least 562.5 ms of latency (`real.ts:298`). The misses are 56 ms (`/`, 3,056 ms) and about 300 ms (`/setup`). My estimate, not measured: (2) alone takes `/setup` to roughly 2.7 s, (1) takes `/` to well under 3 s; margins are thin and the pages will grow (the inbox), which is the honest argument for the chosen design. Whether a preload is reused by a `fetch` with `cache: "no-store"` (`lib/api.ts:57-58`) I did not verify; an early script avoids the question.

**What would put it right.** Add it as row f with the measurement, so the maintainer accepts the two undone rules knowing the cheaper option and why it is not enough.

### C10 - Low - S9
S9 compares email and role. The existing rule compares sessions (`setup.tsx:425-427`). An address is unique only among users who can sign in (`packages/db/migrations/0026_users_address_rule.up.sql:60-65`), and the tenant is not compared at all, although the answer carries `tenant_id` and `lib/api.ts` drops it. Reaching a wrong match needs a re-invitation into another tenant within seconds, so it is remote; but the comparison should be on the tenant too, or the content always re-read (C2).

### C11 - Low - S4, S7, S8, S12 (missing rules for the server's own requests)
- F4's input is deleted before the framework is called (`server/serve.ts:65-67`); the first request must read `x-forwarded-for` before that loop. Not said; row d's test would catch it.
- No rule for a socket with no address (F5, `forward.ts:197-202`), nor for the browser going away while first requests are out (F13, `forward.ts:317-324`): they must be aborted, their slots released, the framework not called.
- No limit on the size of an answer the server buffers; the forwarder streams and never held a body.
- The API's answer headers are not mentioned. A bad cookie gets `set-cookie` clearing it (`guard.ts:334-336`); the server must drop it, and the note should say so.
- F10's counter is private to the forwarder (`forward.ts:183-188`); sharing it is a change to reviewed code that section 6 calls "unchanged". U6's stated invariant "one request in is at most one request out" (`m4-u6-dashboard-skeleton.md:65-66`) is no longer true and is not listed in section 6.
- S12 "nothing of an answer is logged": outside production the framework's console text is written to standard error as it is, and that text can hold "a header's value" (`server/console.ts:2-3,29-34`). The hand-over header is now such a value.

### C12 - Low - S6 (expected, stated as fact)
"As the nonce is handed over today" is true of the mechanism (`serve.ts:69-70`) but the nonce is read by the framework, not by a page: no file under `app/`, `components/` or `lib/` reads a request header today. That a server component sees a header set on the `IncomingMessage` is expected, not shown here. The header's name must avoid the prefixes the framework strips or uses itself. The page must become async. PR 0 or the first test of PR 1 should prove it before anything rests on it.

### C13 - Low - Sections 5 and 7 (tests)
- Row h has no test and its argument is narrower than the risk: the token is out, but the email and the business's settings now sit in one compressed body with text an owner typed. The practical exposure is small (the owner already sees those addresses), and the claim about the token is right; the row should say this rather than "no token".
- S5's test covers the token; nothing tests that an email or business name is in no log line (S12).
- "In none of the framework's requests" (section 7, S5) has no meaning I can find.
- Row d cites U6's S1 to S5; S5 there is a request sent straight to the API (`m4-u6-dashboard-skeleton.md:183`) and has no first-request form.
- S2 ("no cookie, no request") is tested only by what the document holds, not by what the API's stand-in received.
- Row b's test must be run both without a cookie and with a valid one, or it cannot tell "taken off" from "overwritten".
- S13 rests on the framework setting `no-store` (H10, `m4-u6-dashboard-skeleton.md:222`). Now that a document is personal the server should set `cache-control: no-store, private` itself on these two paths; the note's own test then guards it.

### C14 - Note - Section 1 (scope)
After signing in, the landing page is reached by the router (`components/sign-in-form.tsx:34`), which S1 excludes. The commonest arrival at `/` therefore gains nothing; only a typed address, a bookmark or a reload does. The requirement is measured on a document load, so the figure is unaffected, but section 1 should say it.

## Answers in brief
1. Works? S1, S3, S6, S10 are feasible. S10 has a precedent: `lib/memory.ts:37-40` with `components/heading.tsx:13-17` already tells a load from a router showing by a module variable set in an effect; production only (`server/config.ts:41-43`), so no double mount. Hydration matches if the flag is false at first render. Steps 5 and 6 do not work as written (C1, C2, C4).
2. Safe? No cross-person leak found in the design; the gaps are C1, C3, C5, C11.
3. Honest? Not fully: C6, C9, C14; S6 is expectation (C12). BREACH: right on the token, incomplete (C13).
4. Complete? No: C2, C4, C8, C11, C13.
5. Choices: a, c, d, e defensible and fairly put; b defensible but unfairly put (C6); a sixth is missing (C9).

## Checked and found sound
- A server-side `GET` needs no `Origin` and no token: G1 and G3 apply to changing methods only (`guard.ts:25,308-313,340-348`). `GET /session` is role `agent` (`auth.ts:550-552`).
- A made-up cookie: one lookup, 401, no counter, no lock-out, no audit row (`auth.ts:210-240`, `guard.ts:332-338`). Section 5 e is right.
- Cookie passed whole: the API takes the first cookie of its name from the header text (`auth.ts:210-224`); the same text gives the same session. S4's reasoning holds.
- Exact comparison of `request.url`: `/?x`, `//`, `/setup/`, `/%73etup`, the absolute form, `HEAD`, and every `?_rsc=` request fail an exact match and get today's page. Safe direction; the header list of S1 is then a second net. (`next-router-segment-prefetch` is missing from it, harmless for the same reason.)
- S3 and row c; row b (the header is overwritten at `serve.ts:70` style, and deleted first).
- Inline data: the policy allows only nonce-carrying scripts (`headers.ts:15`); row f's test is the right one.
- Framework failure after hand-over: `serve.ts:74-78` answers 503 or destroys; nothing of the request is logged in production.
- `connection()` in the layout (`app/layout.tsx:19`) keeps pages per-request; a page reading a header is dynamic anyway.
- F4 for the server's own request is the right source for the API (`apps/api/src/server.ts:63`).

## Not checked
- Next.js 16.5.3's source: that `headers()` shows a header set on the request object, that nothing in it caches or forwards request headers, its exact router header names, whether it compresses documents under a custom server, and whether it keeps a `cache-control` set beforehand.
- Any timing: every figure in C6, C7 and C9 is reasoning from the latency setting, not a measurement.
- Preload reuse with `cache: "no-store"`.
- `apps/api/src/tenant.ts` and `channel.ts` (which fields those answers carry), the users page, the threat model document, `forward.test.ts`, the Dockerfile and any proxy in front of the dashboard.
- Browsers other than Chromium; back-forward cache behaviour for `no-store` documents.

---

## Author's response

Each finding is answered in the note's own section 10. Two were High
(C1, C2); both were accepted and the note revised. A narrow review of
those two answers follows.

---

## Part B: the narrow review of the answers to C1 and C2

Reviewer: a second independent subagent, on 2026-12-31, reading a copy
with the revised note and the name's form as #463 leaves it; it ran
nothing. Its report, unedited:

# Narrow review: are C1 and C2 put right in the revised m4-u18c note?

**C1: put right** (as a rule; three gaps, none High). **C2: not put right** (the decision is made, but the mechanism that makes it true is missing: E1). New findings: High 1 (E1, the residue of C2, not a new defect), Medium 4 (E2 to E5), Low 4 (E6 to E9), Note 1 (E10).

Read only inside /tmp/review-d4; nothing changed, nothing run. Statements about React and browsers are from knowledge, not from source (see "Not checked").

## Findings

### E1 - High - Steps 6 to 8, S14 (last two sentences), section 6 (P2, the key)
**What is wrong.** "One change to the live page, no Loading. in between, the key kept" cannot be built from the components as they are, and the note does not say what changes.

- Today the tenant and the channel are asked for by the keyed component itself. `SignedIn` is mounted with `key={who.session.csrfToken}` (`components/setup.tsx:427`). Its `useSetup` starts each part at "asking" (`use-setup.ts:52`), asks on mount (`use-setup.ts:108-111`), and each ask first sets "asking" (`use-setup.ts:58-60`), which `Region` draws as "Loading." (`setup.tsx:88`).
- So a keyed live component mounted at step 7 starts at "asking", draws "Loading." in three regions and asks both a second time. That is C2 again, and it breaks "each once", which section 6 calls unchanged.
- For step 7 to hold, the asks must move out of `SignedIn` to the level of `Setup`, and `SignedIn`/`useSetup` must take the answers as their first state and not ask on mount. The note says none of this.
- Moved out, the key no longer does what section 6 says it does. Today "nothing read under one session is ever drawn under another" holds by construction: the reads live and die with the keyed component, and its turns drop late answers (`use-setup.ts:69-75`). Read outside it, an answer can arrive after the session changed (`pageshow`, `use-session.ts:70-75`) and be mounted under the new key. "Kept for the live page" then tells the maintainer more than is true.
- S14 and step 7 disagree on when. S14 enables "for the part they belong to" (per part). Step 7 says "when those have answered", in one change. Today each region goes live alone; under step 7 the settings forms wait for the channel's answer, however slow, with nothing on the page saying so.
- Step 8 does not say what is shown when the tenant answers 429 and the channel has not answered yet.

**What would put it right.** One paragraph choosing one of two shapes:
- (A) All at once. `Setup` asks for the tenant and the channel after the session's 200, and holds the answers with the token they were asked after. It mounts the keyed `SignedIn` only when both have answered (200 or not), with those answers as `useSetup`'s first parts and no ask on mount. An answer whose token is not the current session's is dropped. Say that P2's reads are now made by the page, not by the keyed component.
- (B) Per part. The keyed `SignedIn` mounts when the session answers, with the server's content as a fourth part state ("shown": drawn, disabled). Each part goes to "here" or "failed" on its own answer; the first ask does not set "asking". Then "one change" is struck from step 7 and S14. The reads stay inside the key, so section 6's sentence stays true. Each form must be drawn anew when its part goes from "shown" to "here", because the forms keep their first props as state (`settings-form.tsx:226`, `hours-form.tsx:56-57`).

(B) keeps the key's guarantee and today's per-region liveness; it looks the better one.

### E2 - Medium - Step 7, section 7 (NFR-P4 test), row m
**What is wrong.** A keyed remount at step 7 replaces every DOM node of the page, even when the first render shows the same content. The note treats it as invisible. It is not quite:
- Focus on a link inside it (`setup.tsx:410-412`) is lost, and so is a text selection and possibly a screen reader's place.
- `When` draws empty and fills in an effect (`setup.tsx:206-216`), so "last checked" blinks and its row can shift.
- The largest-paint test will most likely not count same-size replacement nodes (a new candidate must be larger), so it neither fails on this nor proves there was no flash.
- Row m compares the text before and after, which cannot see a "Loading." that came and went.

**What would put it right.** Say that step 7 remounts and what that costs (focus, selection). Have the pre-live state take focus from nothing, or restore it. In row m, set an observer before the answers are released and assert that no region ever had `data-state="asking"`. Shape (B) of E1 confines the remount to the session's answer.

### E3 - Medium - S14, section 6 ("R10: unchanged")
**What is wrong.** R10 (c) asks that the button be enabled "by state that an effect of the form's own component sets ... never by a value computed while rendering" (`m4-u7-sign-in-pages.md:89`). `useForm`'s effect runs once, at hydration (`use-form.ts:28-30`).
- On `/` there is no key, so `NameForm` stays mounted. Its `ready` is true seconds before the token comes, and the button would be enabled by a prop from the parent, changed in a fetch's continuation (`use-session.ts:56-58`): not an effect, and not the form's own state.
- S14's "enabled by an effect" is therefore either false on `/` or needs a change to `useForm` that the note does not name.
- "No handler can run" rests only on the DOM attribute. T1 says the token field is emptied "at every submit without exception" (`m4-u18a-setup-page.md:147`; `credentials-form.tsx:116-117`). No handler refuses when there is no token.

**What would put it right.** `useForm(live)`, whose effect sets `ready` to `live` and depends on it; R10 (c) then holds as written. `CredentialsForm` has its own copy of this (`credentials-form.tsx:96-109`) and needs the same. Each handler returns after `preventDefault()` when not live, before anything is read or emptied; write that into T1 as the one case that is not a submit.

### E4 - Medium - S14, section 1 (accessibility and use, unsaid)
**What is wrong.** Disabling every field is safe, and its cost is not stated.
- Disabled controls are skipped by Tab, announced as unavailable, and drawn greyed.
- In some browsers their text cannot be selected or copied.
- For seconds on the slow line the page shows forms that look broken, with no sentence saying they are getting ready and no announcement when they become usable. That time is not bounded: under step 7 it is as long as the slowest answer.
- Softened by one thing: on `/setup` the same values are also plain text (`SettingsOf`, `setup.tsx:166-203`).

**What would put it right.** Say it in section 1. State that the text of the settings stays readable and selectable outside the fields. Decide on a quiet status sentence while not live (it adds text to the paint, so step 0 should measure with it). Add an accessibility check of the not-live state to the tests.

### E5 - Medium - Section 1 against section 7, section 8 row f, section 9 step 0
**What is wrong.** "Read, not used" is now said in section 1 and row a, but the decision does not rest on it.
- Section 7 records "usable" with no bound. "A little later" can be up to S8's second, plus E1's wait for the slowest answer.
- Row f does not say the one thing that now separates the two fixes: f makes a page usable sooner than today, this design later.
- Step 0's rule compares largest paint only. Its (ii) has "no request to the API", so it measures neither the document's wait nor step 7.

**What would put it right.** Step 0 records "usable" for today, (ii) and (iii), and (ii) includes steps 6 and 7. Row f states the difference in use. Section 7 holds a bound on "usable" against today's figure.

### E6 - Low - S14, what the components need (answering "can they do it")
Yes, with these changes, which S14 should list in one line each:
- `lib/api.ts`: a type without a token. `Session.csrfToken` is required (`lib/api.ts:25-37`). S11 says so; S14 does not.
- `name-form.tsx:23,38`: takes a `Session`; needs the name and an optional token. Its input (line 73) has no `disabled`.
- `home.tsx:85`: the sign-out button has only `aria-disabled`; `Home` needs a third state beside "asking" and "in" (lines 25-30).
- `settings-form.tsx:27`, `credentials-form.tsx:32`: `csrfToken: string` in the means.
- `hours-form.tsx:148,159`: the add and remove buttons are `disabled={form.sending}` only.
- Simplest for the fields: one `<fieldset disabled>` round each form's controls, with the submit button's own `disabled` kept for R10 (c).

### E7 - Low - Rows l and m (tests)
- Row l presses Enter "in each field", but a disabled field cannot take focus, so that half passes without testing anything. Assert `disabled` on each control in the document's bytes (not the DOM) as well.
- The not-live state needs a `data-state` of its own. Today's journeys wait for `[data-state="in"]` (`home.tsx:64`, `setup.tsx:363`) and would then act on disabled controls.

### E8 - Low - S10 against step 4
Step 4 hands the content to the component as props; hydration needs it at the first render. S10 calls it "a variable of a module, set inside an effect". Only the "already used" flag can be that. Say so, and say that `Setup` keeps the content in state until step 7, or E1's remount has nothing to draw.

### E9 - Low - S9
With everything always read again and nothing sendable, the comparison of address and role now decides only whether the content disappears early. Say that, or drop the comparison and let step 7 replace it.

### E10 - Note - Row l, "not tested: a browser other than Chromium"
Firefox is known to carry a control's `disabled` state over a reload unless `autocomplete="off"` is set. If that applies to a `no-store` document, a reload could show an enabled button on server markup that says `disabled`. The same holds for `/sign-in` today. E3's guard in the handlers closes it for the token and the false "out of date"; the native submit before scripts would remain.

## Answers in short
1. C1: no moment found at which the browser submits, a handler runs or the token field is emptied, in Chromium, if S14 is built with E3. Nothing in S14 contradicts R10 once `useForm` takes `live`; as written it does on `/`.
2. C2: as written, the live component's first render starts at "asking" (E1). Section 6 lists P2's three clauses and the key, but "each once: unchanged" and "kept" are not true of any buildable reading until E1 is answered.
3. Section 1's claim agrees with steps 4 to 7, S14, row a and section 6. No leftover promises earlier use; what is missing is E5.
4. No new High beyond E1. S9, S11, rows l and m and step 0 hold, with E5, E7 and E9.

## Not checked
- React's and Next.js's source (no node_modules). Remount, hydration and effect timing are from knowledge.
- Chromium's largest-paint behaviour on replaced nodes, and Firefox's form-state restoring under `no-store`: from knowledge, not run.
- Whether a browser restores typed values into the server-sent fields on reload.
- `notice.tsx`, `heading.tsx`, `unknown.tsx`, the browser tests, the API, the server code; all of sections 3 to 5 not named above; every Medium and Low of the first review.
- `hours-form.tsx` and `settings-form.tsx` were read in part (the lines cited).

### Author's response to Part B

E1 was accepted and the note revised a second time, by the reviewer's
shape (B); E2 to E10 are answered in the note's section 10. A third
check, of E1's answer alone, follows.

---

## Part C: the third check, of the answer to E1 alone

Reviewer: a third independent subagent, on 2026-12-31, reading a copy
with the note as revised the second time; it ran nothing. Its report,
unedited:

E1: put right. New findings: High 0, Medium 1 (G1), Low 3 (G2 to G4).

Read only inside /tmp/review-d5; nothing changed, nothing run. Statements about React and browsers are from knowledge, not from source.

## Answers in short

1. **No "Loading." and no empty region on the 200 path, as designed.** Before the session answers, the page draws the server's content (step 5) where today `Setup` draws "Loading." (`setup.tsx:419-421`). At step 7 the keyed component mounts with each part "shown". At step 8 each part goes straight from "shown" to "here". What changes is clear enough for a builder: `usePart` takes its first state from outside instead of `ASKING` (`use-setup.ts:52`), and the ask made on mount (`use-setup.ts:108-111`, today not quiet, so it runs `setPart(ASKING)` at `use-setup.ts:58-60`) must not set "asking" for a "shown" part. The quiet path already exists (`use-setup.ts:56-60`, `106`). One small exception is G4.
2. **Section 6's statement about the key is now true.** The tenant and the channel are still read by `usePart` inside `SignedIn` (`use-setup.ts:102-103`, `setup.tsx:286`, `427`), and late answers are still dropped on unmount (`use-setup.ts:69-75`). The exception is safe as stated for the first mount: the content was sent to this browser for the cookie it held, is drawn disabled, and S9 drops it when the address or the role differs. Same address and role in another tenant is not a practical case: `users_one_address` is unique across tenants for users who can sign in (`packages/db/migrations/0026_users_address_rule.up.sql:61-62`). It is not safe as stated for a second mount of the keyed component: G1.
3. **"Drawn anew" is coherent with the forms and is needed.** `SettingsForm` keeps its first `settings` as `base` (`settings-form.tsx:226`), `HoursForm` keeps `base` and `rows` (`hours-form.tsx:56-57`), and `CredentialsForm` keeps `drawn` and `asked` (`credentials-form.tsx:100-106`). Nothing is lost or doubled: a form that is not live has no notice, no open question (`asked` is set only in a submit, which S14 (3) refuses first) and no focus (disabled). `Region` moves focus only after "Try again" (`setup.tsx:76-82`). Nothing High or Medium here.
4. **Steps 7 to 9, S14 and section 6 agree, per part.** "One change" survives only in section 10, where it is quoted as struck. Leftovers of the old shape are in G1 (S9, S10 wording) and G2 (the sentence and the mark).
5. **No new High.**

## Findings

### G1 - Medium - Step 5, S9, S10, section 6 (the key's exception), rows g and i
**What is wrong.** The note does not say that only the first mount of the keyed component begins at "shown". The revision gives the keyed component a first state from outside, and `Setup` "keeps the content in its state" (step 5) "until steps 7 and 8" (S9, S10). Step 8 happens inside the keyed component, so `Setup` has no moment at which it lets go. The natural build is `<SignedIn key=... first={content}>` with the content left in `Setup`'s state. Every later mount then starts at "shown" with the document's content.

**How I know.** `SignedIn` can mount more than once in one life of the page:
- `pageshow` from the browser's keep sets "asking" and asks again (`use-session.ts:70-75`). React state survives that keep.
- `askWho` after a refused save (`setup.tsx:329-332`) can bring a session with another token (`use-session.ts:56-58`), which changes the key (`setup.tsx:427`).
- "unknown", then "Try again", then "in" (`use-session.ts:50`, `58`).

On such a mount the person would see settings as old as the document, possibly older than a save they just made. If the builder compares address and role only at the first answer, they are another person's, under the new session.

**Why not High.** S10's first sentence ("the first showing ... and never again") and its last ("`pageshow` asks the API as today") state the intent. A builder who holds to them builds it right. But the "already used" flag S10 names cannot gate this: it is set at the first showing, before the keyed component exists. No test catches it: row i covers only sign-out (401), and row j only the first answer.

**What would put it right.**
- In step 7 and S10: the content is given to the first mount of the keyed component after a document's load, and `Setup` drops its copy at that moment and at any session answer that is not that first 200.
- Every other mount begins at "asking", as today.
- S9's comparison is made at that one answer.
- Reword "until steps 7 and 8" in S9 and S10 accordingly.
- Section 6: add "at its first mount only" to the exception.
- One test in a browser: after the page is live, bring a session with another token (or `pageshow` with a 200) and assert the regions show "Loading.", not the document's content.

### G2 - Low - Section 1 (lines 48-49), section 7 (lines 243, 251), step 8
**What is wrong.** The "Getting this page ready." sentence and the "usable" mark are still described for the page as a whole.
- Section 1: the sentence goes "when the forms can be used".
- Section 7: it "is gone when the page is live"; the mark is set "when every part is live".

Per part, these are not defined when one part fails (it is never live) or for an agent (no forms, `setup.tsx:379`, `398`). Read literally, the sentence stays for ever beside a failed region.

**What would put it right.** Say once: the sentence goes, and the mark is set, when no part is "shown" (each is "here" or "failed").

### G3 - Low - Step 8, row m (test)
**What is wrong.** "The part's forms are drawn anew" is said only in step 8 and nothing tests it. Without the remount the fields and the base a save is compared with stay the document's (`settings-form.tsx:226`, `hours-form.tsx:56-57`), and row m still passes.

**What would put it right.** In row m, have the stand-in answer the browser with a setting that differs from the document's, and assert the field and the text both hold the browser's. Say the remount happens at "shown" to "here" only, not at a later quiet read (`use-setup.ts:106`), which today keeps a form being typed in.

### G4 - Low - Steps 4, 7, 8; `When`
**What is wrong.** The last-checked time is drawn empty until an effect runs (`setup.tsx:206-216`). So it is empty in the document, and blinks empty at the remount of step 7 and again at step 8 if `ChannelOf` is redrawn with the forms. Row m's observer (no "asking", no "Loading.") does not see it.

**What would put it right.** Say so in section 1, or redraw only the forms at step 8 and accept the blink at step 7.

## Not checked
- `lib/api.ts`, `lib/turns.ts`, `form-notice.tsx`, `unknown.tsx`, the landing page's component, any test, any server code.
- Whether the API's client has a time limit. A part whose answer never comes stays "shown" for ever, as it stays "Loading." today.
- React's behaviour (first state used at mount only, key remounts, effects after paint) and the browser's keep of a page: from knowledge, not run.
- Part A of the review, and E2 to E10's answers beyond what E1 depends on.
- Lines 148-158 (section 4) and 261-275 (section 8) of the note were not read in full.

### Author's response to Part C

No High finding is open. G1 to G4 are answered in the note's section
10, checked by the author only.
