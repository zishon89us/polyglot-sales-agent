# M4 unit U18c: the server sends a signed-in page's first content (design note)

Status: **proposed, not reviewed**, 2026-12-31. Nothing of it is built.

Why: issue #451. NFR-P4 asks that each main screen's largest paint
come within 3 seconds on a slow line and a slow processor. Two pages
miss it: the setup page (about 3.3 seconds in CI) and, found on
2026-12-31, the page somebody lands on once signed in (3,056 ms on the
test machine). On 2026-12-30 the maintainer chose the fix: **the
server sends the content.** This note says how, and what that changes
in rules the dashboard has held since M4 U6.

## 1. What is honest to say first

- **Nobody has measured that this meets NFR-P4.** The reasoning is
  that the content then arrives with the document, whose heading is
  painted at about 1.2 seconds today. The first pull request of
  section 9 measures it before anything else is built on it, and
  stops if the figure does not hold.
- **It undoes two rules on purpose.** Since M4 U18a (P2) nothing of a
  tenant is in the markup the server sends, and since U7 (R6) a page
  loaded afresh shows nothing of a person until the browser itself
  has asked the API. After this, the document sent to a signed-in
  person holds what the page shows of them and of their business.
- **The dashboard's server makes requests of its own for the first
  time.** Until now it only passed a browser's requests on (U6, F1
  to F14). Section 3 says what it may ask, of whom and with what.
- **The forgery token does not go into a document** (S5). So a
  person can read the page sooner but cannot send a form until the
  browser has asked `GET /session` itself, as today. Where that is
  on the slow line: about as long as today's wait for the page.
- **It covers two pages.** The users page holds NFR-P4 today by a
  small margin, and holds it only because its list is smaller than
  its heading: the same thing that hid the landing page's miss. It
  is not covered here (section 8, d). The inbox of U13 and U14 is
  not built; it will need this.
- **A person not signed in gains nothing,** and is sent to the
  sign-in page by the browser as today.

## 2. What happens, in order

1. A browser asks for the document of `/` or `/setup`.
2. The dashboard's server, before it hands the request to the
   framework, asks the API on the person's behalf (section 3):
   `GET /api/v1/session`, and for `/setup`, when that answered 200,
   `GET /api/v1/tenant` and `GET /api/v1/tenant/channel` at once.
3. It hands the framework what was answered, without the forgery
   token and without the user's identifier (section 4).
4. The page's server component gives that to the page's component,
   which renders the same markup it renders today once the browser
   has its answers. The document holds the content.
5. In the browser, the page shows that content from the start. It
   asks `GET /session` itself, as today, and holds the token and the
   identifier in memory, as today (R6).
6. Until that answer, every button that sends something is as it is
   today while a page is not ready: shown, and not acting.
7. If the browser's own answer is not for the same person (S9), or
   is not a 200, the page does exactly what it does today with that
   answer, and what the server sent is no longer shown.

If anything in step 2 is not a 200 of the right shape, in time, the
server hands the framework nothing and the page is today's page:
"Loading.", then the browser asks. **Every failure falls back to the
page as it is now,** which is tested and reviewed.

## 3. What the server may ask (the rules)

| # | Rule |
| --- | --- |
| S1 | **Only for a document.** The server asks the API only for a `GET` whose path is exactly `/` or `/setup`, and which is not a request of the framework's router: one with an `rsc`, `next-router-prefetch`, `next-router-state-tree` or `next-action` header gets today's page. A link shown on a page is fetched ahead of a press by the router; that must not read anybody's settings. The table of paths and their calls is written out in one file |
| S2 | **Only with a cookie.** A request with no `cookie` header causes no request to the API at all. Somebody not signed in costs the API nothing more than today |
| S3 | **Only to the API, only these three addresses.** The host is the one of the dashboard's configuration, as for a forwarded request. The paths are constants. Nothing of the browser's address, query or headers chooses where a request goes or what it asks. The method is `GET` |
| S4 | **With what a forwarded request would carry, and nothing else.** The `cookie` header as it came, whole and unread (the dashboard still parses no cookie: if a browser sends two cookies of one name, the API must see the same header from the server as it will from the browser); `x-forwarded-for` built as F4 builds it, so that the API counts the request against the browser's address and not the dashboard's; `accept: application/json`; `host` and `connection: close` as F3. No other header of the browser's request is passed |
| S5 | **The forgery token never enters the framework.** The server takes `csrf_token` and the user's `id` out of the session's answer before handing it over. They are in no markup, no script of a document and no log. A test reads a document for the token the API issued and does not find it |
| S6 | **How it is handed over:** one request header, set by the server on the request it gives the framework, as the content security policy's nonce is handed over today. Its name is added to the names taken off every incoming request first (`NOT_FOR_THE_FRAMEWORK`), so a browser cannot supply a page's content. Its value is the answers' JSON, encoded so that any text is safe in a header |
| S7 | **Within the limits of forwarding.** These requests count among F10's 64 connections at once. When none is free the server does not wait: it hands over nothing. A new connection for each, never reused (F10) |
| S8 | **Within a time.** All of a document's first requests together get 1,000 ms from the moment the document was asked for. Past it they are aborted and the server hands over nothing. A slow API makes a page at most a second later than today's, never absent |
| S9 | **The browser's own answer decides.** When the browser's `GET /session` answers, the page compares the address and the role with what the server sent. The same: the page goes on. Different, or any answer but 200: what the server sent is dropped from the page, and the page does what it does today with that answer (401: to the sign-in page; 429, 503, none: the generic sentence and "Try again", with nothing of a person shown, R7) |
| S10 | **Used once.** What the server sent is taken up by the first showing of the page after a document was loaded, and never again. The router keeps what a document held and gives it back on Back; by then the person may have changed their settings on that very page. A page shown again by the router, or by the browser's own keep of it (`pageshow`, as today), asks the API as today |
| S11 | **Checked like any answer.** The page reads what the server handed over with the same functions that read an answer of the API (`lib/api.ts`), and shows it through the same components: text is text (R2, P8). Anything not in its shape is as if nothing was handed over |
| S12 | **Nothing is kept on the server.** No variable outside a request holds an answer; nothing is cached by the framework (the document stays `no-store`, H10, and a test reads the header on a document with content); nothing of an answer is logged. The log gains one event with no values in it, for a first request that failed or ran out of time |
| S13 | **The document is the person's alone.** `cache-control: no-store` as today. The headers of H1 to H9 are unchanged: no new source in the policy, no inline script without the nonce |

## 4. What is in a document, and what never

| In the document, for whoever the API says is signed in | Never in a document |
| --- | --- |
| Their email address, role and display name (`/` and `/setup`) | The forgery token |
| The business's settings, hours and state, as `GET /tenant` answers them (`/setup`) | The user's identifier |
| The channel's state as `GET /tenant/channel` answers it (`/setup`): what the setup page shows today | Anything the API does not answer to that person's role today |
| | Anything of another tenant: the API decides by the session, as for every request |

The channel's credentials are in no answer of the API and so in no
document.

## 5. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **One person is sent another's content.** The worst case of this design | The server holds nothing between requests (S12); what is handed over travels on the request object it belongs to, not in a variable (S6); the document is `no-store` (S13). **Test:** many documents asked for at once with two sessions of two tenants and with none: each holds only its own person's address and business, and the ones with no cookie hold neither |
| b | **A browser supplies its own content** by sending the hand-over header | The header is taken off every incoming request (S6). Test: a request carrying it gets today's page. It could only ever have changed what that same browser is shown, and only as text |
| c | **The server is made to ask for something else** (another host, another path) | S3: nothing of a request chooses the address. Test: the requests the API's stand-in received, for documents asked with hostile paths, queries and `host` headers, are the three and no other |
| d | **The API counts the dashboard as the source** of every first request, and its limits by source stop counting browsers | S4: `x-forwarded-for` as F4. Test: U6's S1 to S5 cases, for a first request |
| e | **Somebody not signed in makes the dashboard work for them:** a flood of documents, each causing requests to the API | S2 (no cookie, no request); a made-up cookie costs one `GET /session`, which the same person could send through `/api/` today; S7 (the same 64 connections, and no waiting) |
| f | **Text of a business ends up as markup or script in a document.** A business's name is typed by its owner; it is now in the server's markup and in the data the framework writes into the document for the browser | The same components render it as text; the framework escapes what it writes into a document. **Test:** a business whose name and settings hold markup, a closing script tag and a line separator: the document's markup holds them as text, the page shows them as text in a browser, and the policy reports nothing |
| g | **A stale page.** Back shows settings as they were when the document was first sent | S10. Test in a browser: change a setting, leave by a link, press Back: the page shows the changed setting, or asks |
| h | **The token leaks by the size of a compressed document** (the attack known as BREACH needs a secret and chosen text in one compressed answer) | S5: no token is in a document |
| i | **A person signs out, and Back shows their content** | As today: the browser's keep of a page asks again on `pageshow` and shows nothing meanwhile; the document is `no-store`. Test in a browser: sign out, press Back: nothing of the person is shown |
| j | **Two tabs, two people.** A document's content is for one session and the browser's own answer for another | S9 |
| k | **The router fetches a page ahead of a press** and the server reads settings nobody asked to see | S1 |

Not answered by this design, and said: a script running in the
person's page can read the document, as it can read every answer of
the API today. The content security policy is what stands against
such a script, unchanged.

## 6. What changes in earlier notes

- **M4 U18a, P2:** "nothing of [the tenant] is in the markup the
  server sends" becomes: nothing, unless the API answered the
  server's own request with that person's cookie for this document.
- **M4 U7, R6:** the token and the identifier are held as before. The
  address, the role and the name may now also come from the document,
  for the first showing only (S10).
- **M4 U7, R7 and R8:** unchanged.
- **M4 U6, F1 to F14:** unchanged for a browser's request. The server
  gains a second kind of request to the API, S1 to S8.
- **M4 U6, H10:** unchanged, and newly important.
- **Threat model:** one entry, for section 5's a.

## 7. Tests

Besides those named in section 5:

- **The fallbacks, each:** the session's answer 401, 429, 503, not
  JSON, of the wrong shape, cut off, later than S8's time; the
  tenant's or the channel's the same while the session's is good; no
  connection free (S7). In each the document is today's document,
  byte for byte but for the nonce, and the browser's page ends where
  it ends today.
- **S1:** each of the router's headers, on `/` and `/setup`: no
  request to the API. A `POST`, a `HEAD`, a path with a trailing
  part, `/users`, `/sign-in`: none.
- **S5:** the token and the identifier are in no document, in none
  of the framework's requests and in no log line of the run.
- **S9:** the browser's answer names another address, or another
  role: the server's content is gone from the page and today's path
  runs.
- **The journeys as they are** (sign-in, setup, users) pass
  unchanged but where a case waits for "Loading.".
- **NFR-P4:** the two pages' cases hold 3 seconds again and the
  bound of 6 is taken out. The time until a form can be sent is
  recorded, and is not asked for by the requirement.
- **Not tested, and said:** a browser other than Chromium; a proxy
  between the browser and the dashboard that ignores `no-store`.

## 8. Choices taken, for the maintainer

Each is the proposal, taken under the standing instruction of
2026-12-30; none is built. A row here can be changed by its letter.

| # | Taken | The other way |
| --- | --- | --- |
| a | The forgery token stays out of the document; forms wait for the browser's own `GET /session` (S5) | The token is in the document and forms work at once: one request fewer, a secret in every page, and section 5's h to answer |
| b | The dashboard's own server asks the API, by the forwarder's rules and limits, and hands the answers over (S6) | The framework's server components ask the API themselves: less code, a second place inside the framework's bundle that holds cookies and talks to the API, outside F10's limits |
| c | One second for the first requests (S8) | Longer: a slow API holds every page. None: a page waits as long as forwarding does, 30 seconds |
| d | `/` and `/setup` only | `/users` too, now: it holds NFR-P4 today, and its list grows with the business |
| e | Somebody not signed in gets today's page and is moved by the browser | The server answers a redirect to the sign-in page: faster for them, and a second place that decides who is signed in |

## 9. What is built in which pull request

1. **The measurement first.** The server's first requests (S1 to S4,
   S7, S8), the hand-over (S5, S6) and the landing page taking it up
   (S9 to S11), with section 5's tests a to e and h. The landing
   page's case holds 3 seconds again. **If it does not, this stops
   and the note is revised.**
2. **The setup page,** with section 5's f, g, i and j in a browser,
   and the setup case holding 3 seconds. #451 closes.
3. **With U13 and U14:** the inbox takes its first content the same
   way, by a row in S1's table.
