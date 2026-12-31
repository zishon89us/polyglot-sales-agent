# M4 unit U18c: the server sends a signed-in page's first content (design note)

Status: **measured on 2027-01-01, and not to be built now** (section
11). Both fixes were measured. The cheaper one holds 3 seconds on all
three pages in CI and is taken first, under the maintainer's standing
instruction; it reverses the answer of 2026-12-30, and decisions row
81 says how to reverse it back. **This design is kept on file:** it
is much the faster (about 1.2 seconds on every page), and is what to
build if the cheaper fix stops holding. Proposed and revised after
its design review, 2026-12-31. The
review is `docs/reviews/2026-12-31-design-m4-u18c-first-content.md`;
it found two things that would not have worked as written (what a
form is before the browser holds a token, and the setup page drawing
itself twice) and a cheaper fix the note had not put. A narrow review
of those two answers found the second not yet put right; the note was
revised again (steps 5 to 8, S14), and a third check found that put
right, with no High finding open. Section 10 answers each finding.
Nothing is built, and **nothing is to be built
until section 9's measurement is done.**

Why: issue #451. NFR-P4 asks that each main screen's largest paint
come within 3 seconds on a slow line and a slow processor. No page
behind the sign-in is known to meet it. Found on 2026-12-28 and
2026-12-31, worst of five in CI: the setup page 3,356 ms, the users
page 3,360 ms, and the page somebody lands on once signed in 2,716 ms
(3,056 ms on the slower test machine). On 2026-12-30 the maintainer chose the fix: **the
server sends the content.** This note says how, and what that changes
in rules the dashboard has held since M4 U6.

## 1. What is honest to say first

- **Nobody has measured that this meets NFR-P4,** and nobody has
  measured the cheaper fix either (section 8, f). Section 9 measures
  both, in a branch that is thrown away, before any of this is built.
- **A cheaper fix exists and was not among the choices put to the
  maintainer on 2026-12-30.** It starts the browser's own questions
  earlier. (This first said it "keeps every rule as it is"; its own
  design review showed it changes five, named in
  `m4-u18d-early-questions.md`, section 6.) If the measurement shows it
  holds 3 seconds with room to spare, the author will recommend it
  and ask, because that would reverse the maintainer's answer.
- **This design undoes two rules on purpose.** Since M4 U18a (P2)
  nothing of a tenant is in the markup the server sends, and since U7
  (R6) a page loaded afresh shows nothing of a person until the
  browser itself has asked the API. After this, the document sent to
  a signed-in person holds what the page shows of them and of their
  business.
- **The gain is in when a page can be read, not in when it can be
  used.** What the server sent is for reading. Every field and button
  is disabled until the browser has itself asked everything it asks
  today, and that is no sooner than today; it is expected to be a
  little later (next point). **The cheaper fix does the opposite: it
  makes a page usable sooner than today.**
- **For those seconds the page shows forms that cannot be used.**
  Disabled fields are skipped by the keyboard, announced as
  unavailable and drawn grey, and in some browsers their text cannot
  be selected. The setup page also shows its settings as plain text
  outside the fields, which stays readable and selectable. The page
  says one quiet sentence while it is so ("Getting this page ready.")
  and takes it away when no part is still "shown": each is live or
  has failed. The time the channel was last checked is drawn by the
  browser and is empty in the document; it blinks once more when the
  page is drawn anew. When the browser's
  own session answer comes, the page is drawn anew once: a link that
  had focus and a selection of text lose it at that moment.
- **The whole document waits for the API.** The server asks before it
  hands the request to the framework, so the heading and the scripts
  of every signed-in load are later by the API's answer time: one
  request for `/`, two in turn for `/setup`, at most a second in all
  (S8). On one machine that is expected to be milliseconds. Not
  measured.
- **The dashboard's server makes requests of its own for the first
  time.** Until now it only passed a browser's requests on, one out
  for one in (U6). Section 3 says what it may ask, of whom, with what.
- **A document alone now reaches the API.** Today a document costs
  the API nothing until the page's script runs. After this, loading
  one touches the session (its idle time starts again) and counts
  against the session's 300 requests a minute: 1 for `/` or 3 for
  `/setup` from the server, and then the browser's own 1 or 3 as
  today. Another site can make a signed-in person's browser load
  these documents (the cookie is sent on a move from another site);
  it learns nothing from that, and spends that person's allowance
  twice as fast as it can today.
- **The commonest arrival gains nothing.** After signing in, the
  landing page is shown by the router, not loaded as a document, and
  S1 leaves the router's requests alone. A typed address, a bookmark
  and a reload gain. NFR-P4 is measured on a document's load.
- **It is written for two pages and must cover three.** When this
  note was first written the users page held NFR-P4, and held it only
  because its list was smaller than a heading. With names in the list
  it misses (#463). Section 8's d is changed: the users page takes
  its first content the same way, by a row in S1's file and the
  fields of `GET /users` in S5's list, **which puts every user's
  address and name of a business into an owner's document.** Its
  steps, forms and tests are not written out here; they are the setup
  page's, part for part, and are written before its pull request. The
  inbox of U13 and U14 is not built; it will need whatever is chosen
  here.
- **A person not signed in gains nothing,** and is sent to the
  sign-in page by the browser as today.

## 2. What happens, in order

1. A browser asks for the document of `/` or `/setup`.
2. The dashboard's server, before it hands the request to the
   framework, asks the API on the person's behalf (section 3):
   `GET /api/v1/session`, and for `/setup`, when that answered 200,
   `GET /api/v1/tenant` and `GET /api/v1/tenant/channel` at once.
3. From each answer it takes the fields of a written list and nothing
   else (S5), and hands those to the framework (S6).
4. The page's server component gives that to the page's component,
   which renders the markup it renders today once the browser has its
   answers, **with every field and button disabled** (S14). The
   document holds the content.
5. In the browser, the page shows that content from the start, in a
   state of its own, marked as its own in the markup: **shown, and
   not live.** The page's component keeps the content in its state,
   **until the browser's first session answer and no longer** (step
   7).
6. The browser asks `GET /session`, as today.
7. **When the session answers 200 for the same person (S9), the page
   is drawn anew, once,** by the component that is keyed by the
   session's token, as today. The content is given to **that first
   mount of the keyed component and to no other,** and the page's
   component lets go of its copy at that moment, as it does at any
   session answer that is not that first 200. A later mount (the
   browser's keep of the page shown again, a session with another
   token after a refused save, "Try again") begins at "asking", as
   today. On the first mount two things differ from today:
   - On `/setup` each part (the tenant, the channel) begins in a
     fourth state beside today's three, **"shown":** it holds what
     the server sent, drawn as it would be, with its fields and
     buttons disabled. Today a part begins as "asking", which is
     drawn "Loading.".
   - The keyed component asks for the tenant and the channel when it
     is mounted, as today, each once, and that first question does
     not turn a "shown" part into "asking".
8. **Each part goes live by itself, on its own answer,** as each
   region does today: a 200 puts the browser's own answer in the
   place of what the server sent, the part's forms (only the forms,
   and only at this change from "shown", not at a later quiet read)
   are drawn anew from it, since a form keeps what it was first
   given, and are enabled;
   any other answer is that part failed, as today, with nothing older
   shown. On `/` there are no parts: the name's form and the sign-out
   button are enabled when the session is held. Nothing could be
   typed before a part was live, so nothing typed is lost. The page
   is then exactly today's page, holding only what the browser itself
   was answered.
9. If the browser's own session answer is not for the same person
   (S9), or is not a 200, the page does exactly what it does today
   with that answer, and what the server sent is no longer shown.

If anything in step 2 is not a 200 of the right shape, in time, the
server hands the framework nothing and the page is today's page:
"Loading.", then the browser asks. **Every failure falls back to the
page as it is now,** which is tested and reviewed.

## 3. The rules

| # | Rule |
| --- | --- |
| S1 | **Only for a document a person asked for.** The server asks the API only for a `GET` whose address, as it came, is exactly `/` or `/setup`, and which carries none of: the framework router's headers (`rsc`, `next-router-prefetch`, `next-router-segment-prefetch`, `next-router-state-tree`, `next-action`), or a `sec-purpose` or `purpose` header (a browser loading ahead of a press). Any other request gets today's page. The paths and their calls are written out in one file |
| S2 | **Only with a cookie.** A request with no `cookie` header causes no request to the API. Somebody not signed in costs the API nothing more than today |
| S3 | **Only to the API, only these three addresses.** The host is the one of the dashboard's configuration, as for a forwarded request. The paths are constants. Nothing of the browser's address, query or headers chooses where a request goes or what it asks. The method is `GET` |
| S4 | **With what a forwarded request would carry, and nothing else.** The `cookie` header as it came, whole and unread (the API takes the first cookie of its name from the header's text; the same text gives the same session as the browser's own request will); `x-forwarded-for` built as F4 builds it, **read before the forwarding headers are taken off the request for the framework**; `accept: application/json`; `host` and `connection: close` as F3. No other header of the browser's request is passed. A socket with no address: no first request (as F5) |
| S5 | **A written list of fields, and no other.** From the session's answer: the email address, the role, the display name. From the tenant's and the channel's: exactly the fields the dashboard's readers in `lib/api.ts` read today, listed in one file that a test holds to those readers. **Never:** the forgery token, the user's identifier, the tenant's identifier, the session's expiry, or any field the API adds later. Of an answer's headers nothing is kept (a `set-cookie` among them is dropped; the browser's own request gets its own). A test gives the API's stand-in an answer with extra fields and reads the document for them |
| S6 | **How it is handed over:** one request header, set by the server on the request it gives the framework. Its name is added to the names taken off every incoming request first (`NOT_FOR_THE_FRAMEWORK`), so a browser cannot supply a page's content. Its value is the listed fields as JSON, encoded so that any text is safe in a header. **That a page's server component can read a header set this way is expected and not shown:** today only the framework reads one (the policy's nonce). Section 9's first step proves it |
| S7 | **Within the limits of forwarding.** These requests count among F10's 64 connections at once, by one counter shared with the forwarder. When none is free the server does not wait: it hands over nothing. A new connection for each, never reused. An answer's body is read up to 64 KiB; longer, and nothing is handed over. If the browser goes away, the requests are aborted, their places freed, and the framework is not called (as F13) |
| S8 | **Within a time.** All of a document's first requests together get 1,000 ms from the moment the document was asked for. Past it they are aborted and the server hands over nothing. A slow API makes a page at most a second later than today's, never absent |
| S9 | **The browser's own answers decide.** When the browser's `GET /session` answers, the page compares the address and the role with what the server sent. The same: the content stays until steps 7 and 8 replace it. The comparison is made once, at the browser's first session answer. **It decides only whether the content is taken away early:** it is always read again, and nothing can be sent against it. Different, or any answer but 200: what the server sent is dropped, and the page does what it does today with that answer (401: to the sign-in page; 429, 503, none: the generic sentence and "Try again", with nothing of a person shown, R7). The server's requests and the browser's carry the same cookie, so they name the same session unless it ended or was replaced in between; and nothing can be sent against the server's content (S14) |
| S10 | **Used once.** What the server sent is taken up by the first showing of the page after a document was loaded, and never again. The content itself comes to the page's component as what it is first given and is kept in its state until the browser's first session answer (step 7); **that it has been used** is a variable of a module, set inside an effect, as the page's heading already tells a load from a move by the router (R6 allows this). The router keeps what a document held and gives it back on Back; by then the person may have changed their settings. A page shown again by the router, or by the browser's own keep of it (`pageshow`), asks the API as today |
| S11 | **Read by readers of its own.** The page reads what the server handed over with readers written for it, in `lib/api.ts` beside the readers of the API's answers and sharing their checks of each field. The reader of a session stays as strict as it is: a session without a forgery token is not a session, and what the server sent is not one. On the server the check is only: a 200, JSON, an object; then S5's list. Anything the page's reader refuses is as if nothing was handed over. Everything is shown through the same components: text is text (R2, P8) |
| S12 | **Nothing is kept on the server, and nothing is written.** No variable outside a request holds an answer; nothing is cached by the framework; nothing of an answer is logged. The log gains one event with no values in it, for a first request that failed or ran out of time. **The hand-over header's value is taken out of what the framework writes to the console** (`server/console.ts` passes that text on outside production, and it can hold a header's value); a test reads the run's log and standard error for an address and a business's name |
| S13 | **The document is the person's alone.** On these two paths the server itself sets `cache-control: no-store, private` and does not rely on the framework for it; a test reads the header on a document with content. H1 to H9 are unchanged: no new source in the policy, no inline script without the nonce |
| S14 | **What the server sent is read, not used.** While a page, or a part of `/setup`, is shown and not live: (1) every form's submit button is `disabled` in the markup the server sends, as R10 (c) asks, and the form's other controls are inside a disabled `fieldset`; the sign-out button is `disabled` too. (2) **A form is enabled by its own effect, and only when it is live:** `useForm` is told whether the form is live (it holds a session with a token and, on `/setup`, its part's own answer), and its effect sets "ready" to that, and again when that changes; the channel's credentials form, which has its own copy of this, the same. R10 (c) then holds as it is written: by state an effect of the form's own component sets, never by a value computed while rendering. (3) **Every handler refuses when its form is not live,** after stopping the browser's own submit and before it reads or empties anything; T1 ("the token field is emptied at every submit") gains that one case, which is not a submit. So the attribute is not the only thing between a press and a request. (4) The not-live state has a mark of its own in the markup, so that nothing, a test included, takes it for the live page. **What the components need for this:** a type for who is signed in without a token (`lib/api.ts`); the name's form and the three forms of `/setup` to take a token that may be absent; the landing page a third state beside "asking" and "in"; a part of `/setup` a fourth; the hours form's add and remove buttons under the same rule |

## 4. What is in a document, and what never

| In the document, for whoever the API says is signed in | Never in a document |
| --- | --- |
| Their email address, role and display name (`/` and `/setup`) | The forgery token |
| The fields of `GET /tenant` that the setup page shows today (`/setup`) | The user's and the tenant's identifiers; the session's expiry |
| The fields of `GET /tenant/channel` that the setup page shows today (`/setup`) | Any field the readers of `lib/api.ts` do not read today (S5) |
| | Anything the API does not answer to that person's role today, or of another tenant: the API decides by the session, as for every request |

The channel's credentials are in no answer of the API and so in no
document.

## 5. What could go wrong, and what stands against it

| # | What | What stands against it |
| --- | --- | --- |
| a | **One person is sent another's content.** The worst case of this design | The server holds nothing between requests (S12); what is handed over travels on the request object it belongs to, not in a variable (S6); the document is `no-store, private` (S13). **Test:** many documents asked for at once with two sessions of two tenants and with none: each holds only its own person's address and business, and the ones with no cookie hold neither |
| b | **A browser supplies its own content** by sending the hand-over header | The header is taken off every incoming request (S6). Test, without a cookie and with a good one: a request carrying the header gets, respectively, today's page and the API's content, never its own. It could only ever have changed what that same browser is shown, as text |
| c | **The server is made to ask for something else** (another host, another path) | S3. Test: the requests the API's stand-in received, for documents asked with hostile paths, queries and `host` headers, are the three and no other |
| d | **The API counts the dashboard as the source** of every first request | S4. Test: U6's cases S1 to S4 (what `x-forwarded-for` came, and what the API then counts), for a first request |
| e | **Somebody not signed in makes the dashboard work for them** | S2, tested by what the API's stand-in received: nothing. A made-up cookie costs one `GET /session`, which the same person could send through `/api/` today, and which changes nothing in the API (no counter, no lock-out, no audit row); S7 (the same 64 connections, and no waiting) |
| f | **Text of a business ends up as markup or script in a document** | The same components render it as text; the framework escapes what it writes into a document; the policy runs only scripts with the nonce. **Test:** a display name and a business's name holding markup, a closing script tag and a line separator: the document's markup holds them as text, the page shows them as text in a browser, and the policy reports nothing |
| g | **A stale page.** Back shows settings as they were when the document was first sent | S10. Test in a browser: change a setting, leave by a link, press Back: the page shows the changed setting, or asks |
| h | **Something leaks by the size of a compressed document** (the attack known as BREACH needs a secret and text the attacker chooses in one compressed answer) | The forgery token, the one secret that would let another site act, is in no document (S5). **What is in one:** the person's address and their business's settings, beside text that only that business's own staff can choose. Small, and not nothing; no test |
| i | **A person signs out, and Back shows their content** | As today: the browser's keep of a page asks again on `pageshow` and shows nothing meanwhile; the document is `no-store`. Test in a browser: sign out, press Back: nothing of the person is shown |
| j | **Two tabs, two people.** A document's content is for one session and the browser's own answer for another | S9, and S14: nothing could be sent meanwhile. Test in a browser, the API's stand-in answering the browser as another address and as another role |
| k | **A page is fetched ahead of a press,** by the router or by the browser, and the server reads settings nobody asked to see | S1. Test: each header of S1 on each path: nothing reaches the API's stand-in |
| l | **A press before the page's script has run.** The document now holds forms; on the slow processor there are seconds before the script runs | S14 (1): the browser submits nothing itself (R10). **Tests:** the document's own bytes, not the page in a browser, hold `disabled` on every submit button, every `fieldset` and the sign-out button of `/` and `/setup`; and in a browser with the scripts held back (as J13a holds them) each button is pressed: no request leaves the browser. A disabled field cannot be typed in or take Enter, which is why the bytes are read |
| m | **A press after the script has run and before the browser holds a token.** A form sent then would be refused as forged, and the page would say it was out of date, which is false | S14 (2) and (3). Test in a browser, the browser's `GET /session` held back: every button and field is disabled, and a submit made by a script is refused by its handler with no request and no field emptied; released, and then the tenant's and the channel's answers one at a time: each part is enabled on its own answer. **An observer set before the release sees no region marked as asking and no "Loading." at any moment,** which a comparison of the text before and after could not see. The stand-in answers the browser with one setting that differs from the document's: the text and the field both hold the browser's. **And after the page is live,** a session with another token is brought (and, apart, the page is shown again from the browser's keep): the regions show "Loading.", not the document's content |
| n | **Another site makes a person's browser load these documents,** which now reach the API | It learns nothing: the answer cannot be read, framed or timed apart from a load (H4 to H6, `frame-ancestors`). It can keep the person's session from going idle, and spend their 300 a minute at 4 a load where today a load with scripts costs 3. **A new signal, and said:** a signed-in person's document is larger and later than anybody else's, where today every document is the same but for the nonce. No test |

Not answered by this design, and said: a script running in the
person's page can read the document, as it can read every answer of
the API today. The content security policy is what stands against
such a script, unchanged.

## 6. What changes in earlier notes

- **M4 U18a, P2,** all three of its clauses. "Nothing of the tenant
  is in the markup the server sends": nothing, unless the API
  answered the server's own request with that person's cookie for
  this document. "Then the tenant and the channel are asked for, each
  once": unchanged, and their answers take the place of what the
  server sent, part by part (steps 7 and 8); they are asked by the
  keyed component, as today. "No form for credentials is shown until
  `GET /tenant/channel` has answered 200": **shown, disabled, and not
  enabled until then** (S14).
- **M4 U18a, the key of the signed-in page** ("nothing read under one
  session is ever drawn under another"): kept, and true as before of
  everything the browser reads, because the reads stay inside the
  keyed component. **One exception, and said:** at the keyed
  component's first mount after a document's load, and at no other,
  what the server sent is drawn under the browser's session without
  having been read under it, disabled, until each part's own answer
  replaces it (S9, S14).
- **M4 U18a, P4:** a part has a fourth state, "shown". "Nothing older
  is shown in its place" holds for a part that failed. **P4a:**
  unchanged.
- **M4 U18a, T1:** the token field is emptied at every submit; a
  press on a form that is not live is not a submit (S14, 3).
- **M4 U7, R6:** the token and the identifier are held as before. The
  address, the role and the name may now also come from the document,
  for the first showing only (S10).
- **M4 U7, R10:** its words are unchanged. `useForm` changes: "ready"
  follows whether the form is live, where today it means only that
  the script has run (S14, 2). The name's form was brought under it on 2026-12-31 (#463).
- **M4 U7, R7 and R8:** unchanged.
- **M4 U6, "one request in is at most one request out":** no longer
  true of a document's request, which is up to three out (S1 to S8).
  True of a forwarded request as before.
- **M4 U6, F10:** its counter is shared with the first requests. That
  is a change to the forwarder's code, small, and reviewed as one.
- **M4 U6, H10:** a document's `cache-control` is the server's own on
  these two paths (S13).
- **Threat model:** one entry for section 5's a, one for n.

## 7. Tests

Besides those named in section 5:

- **The fallbacks, each:** the session's answer 401, 429, 503, not
  JSON, not an object, cut off, longer than S7 allows, later than
  S8's time; the tenant's or the channel's the same while the
  session's is good; no connection free. In each the document is
  today's document, byte for byte but for the nonce, and the
  browser's page ends where it ends today.
- **S1:** a `POST`, a `HEAD`, `/?x`, `//`, `/setup/`, `/users`,
  `/sign-in`: nothing reaches the API's stand-in.
- **S5:** the token, both identifiers and an extra field of each
  answer are in no document and in no line of the run's log or
  standard error.
- **S7:** the browser's connection closed while a first request is
  out: the request to the stand-in is aborted and a place is free.
- **The journeys as they are** (sign-in, setup, users) pass, changed
  only where a case waits for "Loading.".
- **NFR-P4, measured so that it cannot miss a late paint again:** the
  case waits for a mark the page sets when no part is still "shown"
  (each is live or has failed; step 8), then reads the largest paint; the mark's time is recorded as
  "usable". The two pages' cases hold 3 seconds and the bound of 6 is
  taken out. First paint and "usable" are recorded before and after.
  **"Usable" gets a bound too,** set from step 0's figures and
  written here before the first pull request: this design may make a
  page usable later than today, and by how much is held, not hoped.
- **The not-live state:** the accessibility rules find nothing in it;
  its sentence is there, and is gone when no part is still "shown".
- **Not tested, and said:** a browser other than Chromium; a proxy
  between the browser and the dashboard that ignores `no-store`;
  rows h and n of section 5. **Firefox is known to keep a control's
  enabled or disabled state over a reload** in some cases; if it does
  so here, a reloaded document could show an enabled button on
  markup that says disabled. S14 (3) still refuses the press once the
  script runs; before that, a native submit would be possible. The
  same is true of the sign-in page today. Not looked into.

## 8. Choices, for the maintainer

(a) to (e) are the proposals, taken under the standing instruction of
2026-12-30; none is built, and each can be changed by its letter.
**(f) is not taken either way: it waits for the measurement.**

| # | Taken | The other way |
| --- | --- | --- |
| a | The forgery token stays out of the document; a page is read at once and used when the browser has asked what it asks today (S5, S14) | The token and everything else in the document, and the page live at once: fewer requests, a page usable sooner, a secret in every page, and the browser's own answers no longer what the page rests on |
| b | The dashboard's own server asks the API, by the forwarder's rules and limits, and hands the answers over (S6). **Its cost: the whole document waits for the API** | The framework's server components ask the API themselves. The framework could then send the heading and the scripts first and the content when the API answers, so nothing is later than today. Its cost: a second place, inside the framework's bundle, that holds cookies and talks to the API, outside F10's limits and the forwarder's tests |
| c | One second for the first requests (S8) | Longer: a slow API holds every page. None: a page waits as long as forwarding does, 30 seconds |
| d | **Changed on 2026-12-31:** `/`, `/setup` and `/users`. The users page misses NFR-P4 since its list shows names | `/` and `/setup` only, as first proposed, and the users page left missing |
| e | Somebody not signed in gets today's page and is moved by the browser | The server answers a redirect to the sign-in page: faster for them, and a second place that decides who is signed in |
| f | **Measured (section 11): the other way is taken first.** This design | **The smaller fix:** stop waiting (it was first said here to keep every rule; it changes five, see its own note). The browser asks `GET /session` as soon as the document is read, from a small script carrying the nonce, not after the app's code has loaded and run; and on `/setup` it asks for the tenant and the channel at the same moment, not after the session's answer. Nothing of a person is in a document; the server makes no request of its own; none of section 5 arises. The script holds the answers, the token among them, until the app takes them: one more place than R6 names today. **It makes a page usable sooner than today; this design makes it readable sooner and usable no sooner.** **Whether it meets 3 seconds is not known.** On the slow line each trip costs at least 562.5 ms; the pages miss by 56 ms and about 300 ms; the reviewer's estimate, not measured, is that it would pass with thin margins. Against it: pages grow, and the inbox will show more than either page |

## 9. What is done in which order

0. **The measurement, in a branch that is not merged.** Three things
   are built roughly and thrown away: (i) a page's server component
   reading a header the server set (S6's open question); (ii) the three
   documents holding fixed content of the pages' real size, with no
   request from the server to the API, the not-live sentence in
   them, and the browser asking what it asks today and the page going
   live (steps 6 to 8); (iii) section 8's f, really. For today's
   pages, (ii) and (iii): the largest paint, first paint and
   "usable", by J10 and the setup case. The figures go into this
   note, five loads each, on the test machine and in CI. What (ii)
   cannot show is the document's wait for the API (S8); that is
   measured in step 1. **Then:** if f holds 3 seconds on both pages
   with at least 300 ms to spare in CI, the author recommends f and
   asks the maintainer, since that reverses the answer of 2026-12-30.
   If (ii) does not hold 3 seconds, this design is withdrawn. If
   (ii) holds and makes a page usable later than today by more than
   500 ms, that goes to the maintainer with the figures before
   anything is built. If
   neither holds, #451 goes back to the maintainer with the figures.
1. **The landing page,** if this design stands: the server's first
   requests (S1 to S8, S12, S13), the hand-over (S5, S6), the page
   taking it up (S9 to S11, S14), with every test of section 5 that
   does not need `/setup` (a to e, f for a name, g to m) and section
   7's. The landing page's case holds 3 seconds again.
2. **The setup page,** with f, g, j, l and m for its forms, and the
   setup case holding 3 seconds.
2a. **The users page,** its rules written out first as an addition to
   this note, with the same tests; an agent's document holds no list,
   as an agent's page shows none. Its case holds 3 seconds. #451
   closes.
3. **With U13 and U14:** the inbox takes its first content the same
   way, by a row in S1's file.

## 10. The design review's findings, answered

| Id | Severity | Answer |
| --- | --- | --- |
| C1 | High | **Accepted; the note is changed.** There was no such state as "shown, and not acting". S14 is it: disabled in the server's markup, enabled only with a token and the browser's own answers, no handler before that; section 5's l and m are its tests, one with the scripts held back. R10 is in section 6. The name's form is under `useForm` since #463 |
| C2 | High | **Accepted; the note is changed, twice.** What the server sent is for reading; the browser asks everything it asks today. The first answer said "one change to the live page" and did not say how; the narrow review (E1) showed that the keyed component as it is would start at "Loading." again. **Now (steps 5 to 9, S14):** the keyed component is mounted on the session's answer, as today, and asks for the tenant and the channel itself, as today; each part begins as "shown", with the server's content, and goes live on its own answer. The reads stay inside the key, so its guarantee holds as before, with the one exception section 6 names. Section 1 says the gain is in reading, not using, and what the not-live seconds cost |
| C3 | Medium | **Accepted.** S5 is a written list held to the readers by a test, with the never-list widened |
| C4 | Medium | **Accepted.** S11: readers of its own; the session's reader stays strict; the server's check is placed |
| C5 | Medium | **Accepted.** S1 leaves a browser's loads ahead of a press alone; section 1 and section 5's n say what a document now costs and signals |
| C6 | Medium | **Accepted.** Section 1; (b) is restated with what the other way gains |
| C7 | Medium | **Accepted.** Section 7: the case waits for the live mark |
| C8 | Medium | **Accepted.** Section 9 starts with a step 0 that is not merged; the tests are moved to the first pull request that ships what they test |
| C9 | Medium | **Accepted, and it changes what is asked of the maintainer.** Section 8's f, section 1's second point, and step 0 measures it for real |
| C10 | Low | **Answered by C2's fix.** The content is always read again by the browser, and nothing can be sent against the server's. S9 says why the two requests name one session. The tenant's identifier stays out of the document (S5) |
| C11 | Low | **Accepted,** each: S4 (read before the headers are taken off; no address), S7 (the browser going away; a size; the shared counter), S5 (answer headers), S12 (the console), section 6 (the invariant and F10) |
| C12 | Low | **Accepted.** S6 says it is expected; step 0 (i) proves it |
| C13 | Low | **Accepted,** each: row h reworded; S12's and S5's log test; the phrase without meaning removed; row d's cases; S2 tested at the stand-in; row b both ways; S13 sets the header itself |
| C14 | Note | **Accepted.** Section 1 |

### The narrow review of C1's and C2's answers

| Id | Severity | Answer |
| --- | --- | --- |
| E1 | High | **Accepted; the note is changed.** The second of the reviewer's two shapes, part by part: steps 7 and 8, S14, and section 6 on P2, P4, the key and its one exception. "One change" is struck. A part that fails is that part failed, as today (step 8) |
| E2 | Medium | **Accepted.** Section 1 says the page is drawn anew once and what that costs; row m's observer sees a "Loading." that came and went |
| E3 | Medium | **Accepted.** S14 (2) and (3): `useForm` is told whether the form is live; every handler refuses when it is not; T1 and R10 are in section 6 |
| E4 | Medium | **Accepted.** Section 1; a quiet sentence while not live; section 7's check of that state; step 0 measures with the sentence in |
| E5 | Medium | **Accepted.** Step 0 records "usable" for all three and its (ii) includes going live; row f says the difference in use; "usable" gets a bound, and a figure at which the maintainer is asked |
| E6 | Low | **Accepted.** S14's last sentence lists what the components need |
| E7 | Low | **Accepted.** Row l reads the document's bytes; S14 (4) gives the state its own mark |
| E8 | Low | **Accepted.** S10, step 5 |
| E9 | Low | **Accepted.** S9 says what the comparison still decides; it is kept, so that another person's content goes at once |
| E10 | Note | **Said, not looked into:** section 7 |

### The third check, of E1's answer

It found E1 put right and no High finding. Its four findings are
answered here, **checked by the author only.**

| Id | Severity | Answer |
| --- | --- | --- |
| G1 | Medium | **Accepted.** Step 5, step 7, S9, S10 and section 6: the content goes to the keyed component's first mount after a document's load and to no other, and the page lets go of its copy then; row m gains the test |
| G2 | Low | **Accepted.** The sentence goes, and the mark is set, when no part is still "shown" (sections 1 and 7) |
| G3 | Low | **Accepted.** Step 8 says what is drawn anew and when; row m's stand-in answers with a setting that differs |
| G4 | Low | **Accepted as a cost, and said** in section 1: only the forms are drawn anew at step 8, and the time blinks once at step 7 |

## 11. The measurement (section 9, step 0), 2027-01-01

Two branches that are not merged, each a rough build (pull requests
#467 and #468, opened so that CI would measure, and closed):

- **The cheaper fix (section 8, f).** A small script in each page's
  document asks the API as soon as the document is read: the session,
  and on `/setup` the tenant and the channel, on `/users` the list.
  The app takes those answers when its code has loaded.
- **The server reads the content.** Rougher than this design: the
  page's server component asks the API itself with the visitor's
  cookie (section 8, b's other way), and the whole answer, the
  forgery token included, goes to the page, which is live at once.
  It shows what a document with content paints like. **It does not
  measure this design's "usable":** by S14 a page would be usable
  when the browser has asked what it asks today, which is about
  today's figure.

Largest paint, worst of five loads, on the slow line and the slowed
processor. In CI each page's largest paint is its own content. The
figure after "then" is read by the test once it has seen the content
in the page, on the slowed processor, and is the latest of five
loads: an upper bound on when the content was there, later than the
paint, and not what NFR-P4 holds.

| Page | Today | Cheaper fix | Server reads |
| --- | --- | --- | --- |
| `/`, in CI | 2,728 ms (then 3,000) | **2,200 ms** (then 2,524) | 1,208 ms |
| `/setup`, in CI | 3,396 ms (then 3,527) | **2,628 ms** (then 3,020) | 1,220 ms |
| `/users`, in CI | 3,400 ms (then 3,502) | **2,576 ms** (then 3,013) | 1,216 ms |
| `/`, test machine | 2,968 ms (then 3,269) | 2,424 ms (then 2,620) | 1,248 ms |
| `/setup`, test machine | content at 4,112 ms | content at 3,119 ms | 1,268 ms |
| `/users`, test machine | 3,644 ms (then 4,158) | 2,728 ms (then 3,188) | 1,272 ms |

On the test machine the setup page's largest text is its heading
(its fonts differ from CI's), so the paint figure there says nothing
of the content; the content's own time is given.

**What the figures say.**

- **Step 0 (i) is shown:** a page's server component reads a header
  the dashboard's server set on the request. The cheaper fix's script
  takes its nonce that way, and ran under the policy.
- **The cheaper fix holds 3 seconds on all three pages in CI,** with
  372 ms to spare on `/setup`, 424 ms on `/users` and 800 ms on `/`.
  That is section 9's rule for recommending it. It also makes each
  page usable about half a second sooner than today.
- **Its room is not large, and on the slower test machine the setup
  page's content is there only after 3,119 ms.** A slower runner, or
  a page that shows more, can take it past 3 seconds again.
- **The server reading the content is about 1.2 seconds on every
  page, with 1.8 seconds to spare,** and does not grow with what a
  page shows. Nothing else measured comes near it.
- **One test fails under the cheaper fix as roughly built:** the
  script asks for the users' list before it can know the person's
  role, so an agent's browser asks for it and is refused, which the
  users page's rule forbids ("no route of the users is asked for an
  agent"). Asking only for the session there was measured afterwards
  on the test machine: 3,300 ms, against 2,728 ms. The fix as
  designed asks for the list and changes that rule (decisions row
  82).

**What is done with them.** The cheaper fix is designed and built
first (design note M4 U18d): it is small, nothing of a person goes
into a document, and it closes the miss in CI. (As first written this
said it "keeps every rule of the dashboard but one line of R6". Its
design review showed that wrong: it changes five rules, which that
note's section 6 names.) This design stays here,
reviewed and unbuilt, for the day the cheaper fix no longer holds,
which the inbox of U13 and U14 may bring. The two can be had
together: this one for when a page can be read, that one for when it
can be used.
