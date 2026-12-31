# M4 unit U18d: a signed-in page asks the API as soon as its document is read (design note)

Status: **proposed, not reviewed**, 2027-01-01. Nothing of it is
built; a rough build was measured and thrown away
(`m4-u18c-first-content.md`, section 11).

Why: issue #451. No page behind the sign-in meets NFR-P4's 3 seconds
for the largest paint: what such a page shows of a person comes only
after the app's code has loaded, run, and asked the API. This note
moves the asking earlier and changes nothing else. It is the cheaper
of two fixes, taken first (decisions row 81); the other, the server
sending the content, is designed in `m4-u18c-first-content.md` and
kept.

## 1. What is honest to say first

- **The room is not large.** The rough build, in CI, worst of five
  loads: `/` 2,200 ms, `/setup` 2,628 ms, of 3,000 allowed. On the
  slower test machine the setup page's content was there only after
  3,119 ms. A slower runner, or a page that shows more, can take a
  page past 3 seconds again; then the other design is what is left.
- **The users page gains less than was measured.** The rough build
  asked early for the list of users and measured 2,576 ms. That
  breaks a rule of that page (Q3), so this design asks early only for
  the session there. Its figure is not known until it is built, and
  its case goes on recording without holding 3 seconds unless the
  figure allows it. The requirements do not name the users page among
  the main screens.
- **One new place holds the forgery token for a moment:** the
  session's answer, unread, in one property of the page's window,
  from when the document is read until the app takes it (Q5, Q7).
  R6 of the sign-in pages' note gains that line.
- **A page's document holds an inline script for the first time.** It
  is a constant of the source with the request's nonce; nothing of a
  request, of the API or of a person is in it (Q1).
- **Somebody not signed in who loads `/setup` is refused three times
  where today it is once** (Q3). A refusal changes nothing in the
  API.
- **That the framework does not run this script again when its router
  shows a page is expected, not shown** (Q9). If it does run, the
  rules below make that harmless.

## 2. What happens, in order

1. A browser asks for the document of `/`, `/setup` or `/users`.
2. The document holds one small script, before the app's own. As soon
   as the browser reads it, it asks the API for what the page will
   first ask anyway (Q3), and keeps the unread answers.
3. The app's code loads and runs, as today. The page asks its first
   questions, as today, through the one function that asks
   (`call` in `lib/api.ts`).
4. For a `GET` whose answer the script already asked for, that
   function takes the script's answer, once, and makes no request.
   Everything after that point is today's code, unchanged: the same
   readers, the same states, the same handling of a 401.
5. Any later question for the same address is a new request.

If the script did not run, failed, or its answer is too old, step 4
finds nothing and the page asks as today.

## 3. The rules

| # | Rule |
| --- | --- |
| Q1 | **The script is a constant.** One server component draws it, given a list of addresses that are literals in the page's own source, of a closed set written in one file. Its text is a fixed piece of code and those addresses. **No value from a request, from the API or from a person is in it,** and it is drawn as a script element's text, not by any of the ways the dashboard forbids for putting a string into a page as markup (X2 stays as it is). A test holds each page's script to its exact text |
| Q2 | **It carries the request's nonce,** read from the content security policy that the dashboard's server puts on the request for the framework (H1). With no nonce found, no script is drawn and the page is today's. The policy itself does not change |
| Q3 | **What is asked early, by page.** `/`: `GET /api/v1/session`. `/setup`: that, `GET /api/v1/tenant` and `GET /api/v1/tenant/channel`. `/users`: `GET /api/v1/session` only, because the script cannot know the person's role and no route of the users is asked for an agent (m4-u18b, W3). Every other page: nothing. These are requests the page makes today for anybody signed in; for somebody not signed in, `/setup` now costs three refusals where it cost one |
| Q4 | **The same request the app would make:** `GET`, `accept: application/json`, never from the browser's cache, to the page's own origin, with the cookie the browser sends. It goes through the dashboard's forwarder like any other |
| Q5 | **Where the answers are held:** one property of the window, an object with the time the script ran and, by address, the unread answer on its way. Nothing else is put on the window. R6 gains: the session's answer may be held there, unread, until taken |
| Q6 | **Taken once, by the app's first question for that address.** Taking removes it. Only a `GET` is ever taken; a request that changes something never is |
| Q7 | **Not kept.** An answer is not taken if the script ran more than 10 seconds before, and everything still held is thrown away when the session ends or is found ended (wherever the pages' memory of who is signed in is emptied) and when the browser shows the page again from its own keep (`pageshow`). So a page shown again asks the API afresh, as R6 says |
| Q8 | **A failed early question is no answer.** The script catches a failure so that the browser reports no unhandled error; the app then finds nothing usable and asks as today |
| Q9 | **Only a document's load.** The script is meant to run when a document is read. When the router shows a page, the page asks as today. Should the framework run the script then too, Q6 and Q7 bound what it can do: at most the page's first questions are asked a moment earlier |
| Q10 | **What is taken is checked for what it is:** the property must be an object of the expected shape and the answer a promise, or it is ignored. Anything else on the page that happened to bear the property's name gives the app nothing |
| Q11 | **Nothing else changes.** No rule about what is shown when, which answer wins, or what a 401 does is touched: the answer taken is the answer to the page's own first question for this load, a few seconds old at most |

## 4. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **Something a person typed ends up in the script** | Q1: the script has no input. Test: each document's script, byte for byte |
| b | **The script runs without the policy's leave, or the policy has to be loosened** | Q2. The policy is unchanged; the browser journeys already fail on any report of the policy |
| c | **Another script reads the held answer** | Only a script of the page's own origin can, and such a script can ask the API itself today. No other origin's script runs (the policy). Unchanged exposure |
| d | **An old answer is shown as now:** a page kept by the browser, or the app starting late | Q7: 10 seconds, the session's end, `pageshow`. Tests for each |
| e | **An answer for one person is taken under another:** somebody signs out and another signs in, in the same tab | A sign-in is a move by the router or a new document; Q7 empties what is held when the session ends. Test: sign out, sign in as another, and no call is answered from before |
| f | **Requests are doubled:** the script asks, and the app asks too | Q6. Test in a browser: for one load of each page, each address is asked exactly once |
| g | **An agent's browser asks for the users** | Q3. The users journey's existing case holds it |
| h | **The script breaks a page with scripts off, or a page it is not for** | It is not there (Q3); with scripts off it does not run. Existing cases |
| i | **The early question fails and the page never loads** | Q8. Test in a browser: the first request of each early address is cut; the page shows as today |

## 5. Tests

Besides those named in section 4:

- `call`, by unit tests: takes an early answer once; never for a
  method that changes something; not when older than Q7's time; not
  when the property is of another shape; falls back when the early
  question failed; a taken answer goes through the same reading as
  any other (status, code, fields, the wait).
- The document's markup: the script is before the page's content,
  carries a nonce, and is absent from `/sign-in`, `/forgot`,
  `/reset`, `/invitation` and `/password`.
- **NFR-P4:** the cases for `/` and `/setup` hold 3 seconds again and
  their bound of 6 is taken out. The users page's case records, and
  holds 3 seconds only if the built figure allows it; the pull
  request says which.
- The sign-in, setup and users journeys pass as they are, but where a
  case counts requests.
- **Not tested, and said:** a browser other than Chromium; a slower
  machine than CI's.

## 6. What changes in earlier notes

- **M4 U7, R6:** one more place (Q5), for a moment.
- **M4 U7, J20** and the setup and users pages' lists of calls: the
  same calls; some are made by the document's script.
- **M4 U18a, P2:** "nothing of the tenant is in the markup the server
  sends" holds. "Then the tenant and the channel are asked for"
  becomes: asked for when the document is read, and not shown before
  the session has answered 200, as today.
- **M4 U6, H1:** unchanged; the nonce gains a second reader.
- **Threat model:** one line under the entry for the forgery token.

## 7. What is built

One pull request: the component and its file of addresses, the taking
in `call`, the emptying, the tests, and the paint cases held again.
