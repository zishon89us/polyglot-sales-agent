# M4 unit U18d: a signed-in page asks the API as soon as its document is read (design note)

Status: **built** on 2027-01-01 as section 7 says, after its design
review. Proposed and revised after that review, 2027-01-01
(`docs/reviews/2027-01-01-design-m4-u18d-early-questions.md`). The
review found one High finding: the note said it kept rules that it
changes (R1 and the nets over R1 and X2). Section 6 now names them,
and section 8 answers every finding. Three findings changed the
design itself: which answers may be taken and when (Q6, Q7), what
ends the script's requests (Q7), and what the users page asks (Q3). A narrow review then found those put right, with no High
finding open, and six smaller ones, answered at the end of section 8.

Why: issue #451. No page behind the sign-in meets NFR-P4's 3 seconds
for the largest paint: what such a page shows of a person comes only
after the app's code has loaded, run, and asked the API. This note
moves the asking earlier. It is the cheaper of two fixes, taken first
(decisions row 81); the other, the server sending the content, is
designed in `m4-u18c-first-content.md` and kept.

## 1. What is honest to say first

- **The room is not large.** A rough build, in CI, worst of five
  loads, largest paint: `/` 2,200 ms, `/setup` 2,628 ms, `/users`
  2,576 ms, of 3,000 allowed. In CI the largest paint of each page is
  its own content (a paragraph of the name's form, a row of the
  settings, a row of the list), so those are the content's times.
- **On the slower test machine the content is later:** `/` 2,424 to
  2,576 ms, `/users` 2,728 ms, and the setup page's settings only
  after about 3,100 ms. There the setup page's largest text is its
  heading (the fonts differ), so its case passes on the heading's
  time and says nothing of the settings. A slower runner, or a page
  that shows more, can take a page past 3 seconds; then the other
  design is what is left.
- **The second figure the cases print ("settings there", "list
  there", "usable") is not the paint.** It is read by the test after
  it has seen the content in the page, on the slowed processor, and
  is the latest of five loads: an upper bound. In CI it was about
  3,000 ms for `/setup` and `/users` with the rough build. NFR-P4 and
  the cases hold the paint, not that figure.
- **It helps a document's load only.** The first page after signing
  in, and every move by a link, is shown by the router with no
  document read; those are as they are today.
- **It changes five rules, on purpose** (section 6): where a request
  to the API may be written (R1) and the net over it; what may be put
  into a page as a script (X2's net gains a line); where the forgery
  token may be for a moment (R6); when the tenant and the channel are
  asked for (P2: now beside the session, not after it, and still not
  shown or taken before the session's 200); and what an agent's
  browser asks on the users page (W3, next point).
- **An agent who types the users page's address now causes one
  refused request for the list** (Q3). W3 said no route of the users
  is asked for an agent, "for the person, not a guard". The script
  cannot know the role when it asks. Asking only for the session
  there was measured too: 3,300 ms on the test machine, against
  2,728 ms with the list asked early. So the list is asked, and W3's
  sentence changes (decisions row 82). The refusal counts as one of
  that session's 300 requests a minute; it writes nothing else.
- **One new place holds the forgery token for a moment:** the
  session's answer, unread, in one property of the page's window,
  from when the document is read until the app takes it, and for
  about 10 seconds at most (Q5, Q7): a timer in a tab the browser has
  put to rest can fire late, and an answer older than 10 seconds is
  not taken whenever it fires.
- **The app writes an inline script for the first time.** The
  framework's own inline scripts already carry the nonce. This one is
  a constant of the source; nothing of a request, of the API or of a
  person is in it (Q1). Its text and its nonce also appear once more
  in the document, in the data the framework writes for the browser.
- **Somebody whose session has ended, or who is not signed in, is
  refused up to three times on `/setup` and twice on `/users`,**
  where today it is once. Such a refusal (a 401) counts nowhere in
  the API. A refusal for an ended session tells the browser to drop
  its cookie; Q7 says why a late one cannot sign out somebody who has
  just signed in again.
- **Somebody whose app's code takes more than 10 seconds to load and
  run gains nothing:** by then what the script asked for is ended or
  thrown away, and the page asks again, as today but one request
  later for those still on their way.
- **In development the framework will print an error** each time its
  router shows one of these pages, because it meets a script element
  while rendering in the browser. It does not run it. The tests run
  the production build and do not see this.

## 2. What happens, in order

1. A browser asks for the document of `/`, `/setup` or `/users`.
2. The document holds one small script, the first thing inside the
   page's main part. As soon as the browser reads it, it asks the API
   for what the page will first ask anyway (Q3), keeps the unread
   answers, and sets a timer that throws them away (Q7).
3. The app's code loads and runs, as today. The page asks who is
   signed in, as today, through the one function that asks (`call` in
   `lib/api.ts`).
4. That function takes the script's answer for the session, if one is
   held, and makes no request. If it is a 200, the page's next first
   questions (the tenant and the channel, or the list of users) may
   take theirs the same way. Everything after the taking is today's
   code: the same readers, the same states, the same handling of a
   401.
5. Any later question for an address is a request, as today.

If the script did not run, the page asks as today.

## 3. The rules

| # | Rule |
| --- | --- |
| Q1 | **The script is a constant.** One server component draws it, given the name of a page from a closed set; one file (`lib/early.ts`) holds the code and each page's addresses as literals. **No value from a request, from the API or from a person is in it.** It is drawn as the one text child of a script element. A test holds each page's script to its exact text, and the text holds none of `<`, `>`, `&` or a single quote |
| Q2 | **It carries the request's nonce,** read from the content security policy that the dashboard's server puts on the request for the framework (H1), by a pattern that takes only the characters a nonce is made of. With no nonce found, no script is drawn and the page is today's. The policy itself does not change. The component sits first inside each page's main part, with no boundary above it that could hold it back from the document's first piece |
| Q3 | **What is asked early, by page.** `/`: `GET /api/v1/session`. `/setup`: that, `GET /api/v1/tenant` and `GET /api/v1/tenant/channel`. `/users`: the session and `GET /api/v1/users`. Every other page, the not-found page included: nothing. **For an agent the list's answer is a refusal, made by the API before it looks anything up; the page never takes it and shows what it shows today** (W3 changes: section 6) |
| Q4 | **The same request the app would make:** `GET`, `accept: application/json`, never from the browser's cache, to the page's own origin, with the cookie the browser sends. It goes through the dashboard's forwarder like any other. **Each request has its own means to be ended** (Q7) |
| Q5 | **Where the answers are held:** one property of the window, an object with the time the script ran (by the page's own clock, which only goes forward), the unread answers on their way by address, and the means to end the requests. Nothing else is put on the window |
| Q6 | **Which answer may be taken, and when.** (1) **Once per address per document:** the first time `call` is asked for an address by `GET`, it may take the held answer; that address is marked as asked whether or not there was one, and is never answered from the script again. The answer is removed in the same step in which it is looked up, before anything is waited for, so two questions cannot take one answer. (2) **The session first:** an answer for any other address may be taken only after the session's held answer has been taken and was a 200. "A 200" is the answer's status, known once its body has been read (a 200 whose body is not a session also opens the rest; no page asks for a part without a session, and its next question for the session throws everything away); what it opens is what that same script left and nothing a later one leaves. (3) **A session question that is answered by a request** (nothing was held, or it was too old) throws away everything held. So the tenant, the channel and the list are never taken beside a session answer other than the one they were asked with. (4) Only a `GET` is ever taken |
| Q7 | **Not kept.** Everything still held is thrown away, **and those requests, if still on their way, are ended. An answer the app has taken is the app's: it is not ended, and is read as the page's own request is today.** This happens: 10 seconds after the script ran, by its own timer; when the pages forget who is signed in (a sign-out, a 401, removing oneself: wherever `memory.forget` is called from an event handler or an effect); when a session taken from the script is not a 200, its failure mark included, after its body has been read; when the page takes a session from a change's own answer; and when the browser shows the page again from its own keep (`pageshow` with the page kept, not a first load), before the page asks again. An answer is also not taken if the script ran more than 10 seconds before. **Ending the requests matters for an ended session:** each refusal tells the browser to drop its cookie when its headers arrive. One that has arrived before the session's own refusal drops a cookie that is ended anyway, before the person can sign in again. One still on its way when the pages forget who is signed in is ended there, before the move to the sign-in page, and the browser takes nothing from an ended request |
| Q8 | **A failed early question is the page's first question, failed.** The script catches the failure so that the browser reports no unhandled error, and marks it. The app, taking it, has no answer, exactly as when its own first request fails today: the generic sentence and "Try again" (R7), which then asks by a request. There is no silent second request |
| Q9 | **Only a document's load.** The framework does not run a script element it draws when its router shows a page (stated from how React builds such an element; the browser journey holds it by counting requests). If one ran all the same, Q6 (1) gives it nothing to answer: every address the page has asked is already marked |
| Q10 | **What is taken is checked for what it is:** the property an object of the expected shape, the entry a promise, and what it comes to an answer whose body nobody has read. Anything else is nothing to take, and the app asks by a request; only the script's own failure mark is Q8's case. **Whatever is on the window in place of what the script leaves cannot cost the page its question or stop a sign-out:** an error in reading or changing it is caught, and is "nothing to take" |
| Q11 | **What changes for the pages' own rules.** The answer taken is the answer to the page's own first question for this load, up to 10 seconds old. The tenant and the channel are asked for before the session has answered, where P2 says "then"; they are still not shown, and not taken, before the session's 200 (Q6, 2). A refusal's wait (`Retry-After`) is counted from an answer that may be some seconds old |

## 4. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **Something a person typed ends up in the script** | Q1: the script has no input. Test: each document's script, byte for byte, with the answer's own nonce |
| b | **The script runs without the policy's leave, or the policy has to be loosened** | Q2. The policy is unchanged; the browser journeys already fail on any report of the policy |
| c | **Another script reads the held answer** | Only a script of the page's own origin can, and such a script can ask the API itself today; the policy admits no other. Q7 bounds how long it is there |
| d | **An old answer is shown as now** | Q6 (1) and Q7. Held by unit tests with a set clock, and for throwing away through the pages' forgetting who is signed in. **The two calls in the page's own hook (a kept page shown again; a session taken from a change's answer) have no test:** nothing runs that hook outside a browser, and a browser cannot easily be made to hold an untaken answer. Both are second guards today: the next question for the session is a request, which throws everything away by Q6 (3) |
| e | **One person's tenant is shown to another:** the session's answer is not a 200, the person presses "Try again", and meanwhile the cookie is another's | Q6 (2) and (3): nothing but the session is taken unless the held session was taken and was a 200; a session asked by a request throws the rest away. Unit tests for each order |
| f | **Requests are doubled, or the script is dead and nobody notices** | Test in a browser, per page: after one load the property is there (the script ran), nothing is held in it, and each address was asked exactly once. If the script did not run the property is absent; if the app did not take, the count is two |
| g | **A late refusal signs out somebody who has just signed in again** | Q7. Test in a browser: the tenant's request is held back whole; the session is answered as refused; the page moves to the sign-in page, and the browser reports the held request as ended. **That a browser takes no cookie from an ended request is the browser's behaviour and is not tested here;** a test that showed the person signed out without the ending would need the API to hold an answer, which the journeys cannot make it do |
| h | **The script is on a page it is not for** | Q3. Test: the documents of the other pages and of an address with no page do not hold it |
| i | **The early question fails** | Q8. Test in a browser: the script's request for the tenant is cut; the settings' region says it could not be loaded, as today; "Try again" asks by a request and shows it |
| j | **A later script element with a value in it passes the nets** | X2's net gains: a script element is written in one named file and nowhere else, and its child is the one named constant (section 6) |

## 5. Tests

Besides those named in section 4:

- The taking, by unit tests: once per address, marked even when
  nothing was held; never for a method that changes something; not
  when older than 10 seconds; the session first; a session by request
  throws the rest away; not when the property or the entry is of
  another shape, or the answer's body was read; a failure mark is "no
  answer" with no request; a taken answer goes through the same
  reading as any other (status, code, fields, the wait).
- Throwing away, by unit tests: each of Q7's ways removes the
  property and ends the requests still held; a taken answer that is
  still unread stays readable.
- The script run as a browser runs it, in a unit test: its requests,
  their signal, the property's shape, a failure caught and marked,
  the timer.
- "No nonce, no script": by a unit test of the pattern, and by the
  not-found page's document.
- After a move by the router to `/setup`, each first question is
  asked once, by the app.
- **NFR-P4:** the cases for `/`, `/setup` and `/users` hold 3 seconds
  again and their bound of 6 is taken out.
- The sign-in, setup and users journeys pass as they are, but where a
  case counts requests or expects no route of the users for an agent.
- **Not tested, and said:** a browser other than Chromium; a slower
  machine than CI's; what a developer sees in development.

## 6. What changes in earlier notes and nets

- **M4 U7, R1.** Was: the addresses are each written out in
  `lib/api.ts`, and `fetch` appears in that file only. Becomes: and
  in `lib/early.ts`, as the text of the document's script, which
  holds addresses that `lib/api.ts` also asks by `GET` and no other.
  **The net over R1 (`boundary.test.ts`) changes with it:** the one
  other file may hold the script's one request, written exactly as
  the test writes it, and nothing else that asks; in `lib/api.ts` the
  request stays written exactly as before, once.
- **X2's net gains a line** (it had none for a script element,
  because none existed): a script element is written in
  `components/early.tsx` only, and its child is the script's
  constant.
- **M4 U7, R6:** one more place for the session's answer (Q5), unread
  and for at most 10 seconds.
- **M4 U7, R7:** unchanged (Q8).
- **M4 U7, J20,** and the setup and users pages' lists of calls: the
  same calls; the first of each on a document's load is made by the
  script.
- **M4 U18a, P2:** "nothing of the tenant is in the markup the server
  sends" holds. "Then the tenant and the channel are asked for"
  becomes Q11's.
- **M4 U18b, W3:** "for an agent no route of the users is asked"
  becomes: the page asks none and shows none; the document's script,
  which cannot know the role, asks for the list once and is refused.
- **M4 U6, H1 and the words "no inline script":** the policy is
  unchanged. It allows no inline script without the request's nonce;
  the app now writes one that has it.
- **The measurement's section 11 and decisions row 81** said this fix
  "keeps every rule of the dashboard but one line of R6". That was
  wrong, and is corrected to the five of section 1.
- **Threat model:** one line under the entry for the forgery token,
  and one for the late refusal (section 4, g).

## 7. What is built

One pull request: the component, `lib/early.ts`, the taking in
`call`, the throwing away, the nets, the tests, and the three paint
cases held again.

## 8. The design review's findings, answered

| Id | Severity | Answer |
| --- | --- | --- |
| K1 | High | **Accepted.** R1 and both nets are named in section 6 with their new wording; section 1 says which rules change (five, after the narrow review); the measurement's section 11 and decisions row 81 are corrected in this pull request |
| K2 | Medium | **Accepted; the design is changed.** Q6: once per address per document, marked whether or not anything was held; the session first, and only a 200 opens the others; a session by request throws the rest away. Q9 and section 4's e rest on that |
| K3 | Medium | **Accepted; the design is changed.** Q4 and Q7: one signal ends the script's requests whenever what is held is thrown away. Section 1 no longer says a refusal changes nothing; section 4's g is its test |
| K4 | Medium | **Accepted.** Section 4's f is a test that fails when the script is dead; d and e say which tests can fail (unit tests with arranged state); the nonce's test names the answer's own; section 5 names the tests that were missing |
| K5 | Medium | **Accepted in part.** Section 1 gives both figures and says what the second one is. It is not "the content after 3 seconds": in CI each page's largest paint is its content, and the second figure is the test's own later reading. The measurement's section 11 worded this badly and is corrected |
| K6 | Medium | **Accepted; decided under the standing instruction** (decisions row 82): the reviewer's (a), ask for the list and accept a refusal for an agent. Asking only for the session was measured on the test machine at 3,300 ms. The reviewer's (b), a script that reads the session's answer, was not taken: the script would no longer be input-free |
| K7 | Medium | **Accepted.** X2's net gains a line; the note says extended |
| K8 | Low | **Accepted.** Q9 states it as the framework's behaviour, with the counting test; section 1 says what development prints; the element is marked so that the hidden nonce is not reported as a mismatch |
| K9 | Low | **Accepted, the other way:** no silent retry. A failed early question is the first question failed, as today (Q8); section 4's i expects "Try again". Q11 says the wait is counted from an older answer |
| K10 | Low | **Accepted.** Q6 (1) and Q10 |
| K11 | Low | **Accepted.** Q7: the script's own timer throws everything away after 10 seconds |
| K12 | Low | **Accepted,** each: the page's forward-only clock (Q5); `pageshow` before the page asks (Q7); `memory.forget` only from handlers and effects (Q7); the pattern (Q2); the place (Q2); one text child (Q1); an old entry counts as asked (Q6, 1) |
| K13 | Note | **Accepted.** Section 1 and section 6 |
| K14 | Note | **Accepted.** Section 1 |

### The narrow review's findings

It found K1, K2 and K3 put right and no High finding. Its six
findings are answered here, **checked by the author only.**

| Id | Severity | Answer |
| --- | --- | --- |
| M1 | Medium | **Accepted.** Q4 and Q7: each request has its own means to be ended, and a taken answer is not ended. A unit test holds that a taken, unread answer stays readable when the rest is thrown away |
| M2 | Low | **Accepted.** Five rules, with P2 (section 1); the three other places that still said "keeps every rule" are corrected |
| M3 | Low | **Accepted.** Q7 gives the reason; section 4's g says what its test shows and what it does not |
| M4 | Low | **Accepted,** each: the failure mark counts (Q7); "a 200" is the answer's status (Q6, 2); what is opened is what that script left (Q6, 2) |
| M5 | Note | **Accepted.** Section 1 and decisions row 82 |
| M6 | Note | **Accepted.** "About" (section 1); the kept page only (Q7) |
