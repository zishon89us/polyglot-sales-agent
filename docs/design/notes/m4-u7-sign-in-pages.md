# Design note: the pages for signing in (M4 unit U7)

Status: written by the agent on 2026-12-21, **before any code**,
because these pages handle passwords, the tokens of links, and the
session. Reviewed the same day
(`reviews/2026-12-21-design-m4-u7-sign-in-pages.md`: two High findings
and five Medium, all answered in this text; the two High fixes were
then checked by a narrow second review, which found both fixed and
two Medium gaps in the second fix's wording, answered here too). Issue
#407. Requirements:
US-D1; US-D10; NFR-U2, U3, P4. Built on: the routes of U4
(`notes/m4-u4-signing-in.md`), the guard of U5, the dashboard of U6
(`notes/m4-u6-dashboard-skeleton.md`). Decisions: ADR 0002, ADR 0008.

## 1. What is honest to say first

- **These pages decide nothing.** Every rule is the API's: who may
  sign in, what a password must be, when a link is dead, when an
  account is locked. A page sends what was typed and shows one of a
  few fixed sentences for the answer. It never shows the API's own
  words, and never text that came from the address bar.
- **No page creates an account** (US-D10, 3): the only way in is a
  link the operator's command, or later an owner, had sent.
- **A person who is locked out is not told so,** because the API does
  not tell (U4, section 1). The sign-in page can only say that the
  address or the password is not right, or that there were too many
  attempts.
- **A dead link is found only after a password was typed and sent.**
  The API has no call that checks a token without using it.
- **The pages need JavaScript.** The API takes JSON and a header a
  plain form cannot send. Without it a page shows one sentence saying
  so, and its form cannot be submitted (R10).
- **English only.** The dashboard's language for staff is not a
  requirement of v1.0 that this unit can find.
- **Once signed in there is nowhere to go yet.** The landing page says
  who is signed in, and offers a change of password and signing out.
  The first screen of the product is U8's.
- **The cookie a browser holds in this unit's tests is not the
  production one.** On the local stack and in the browser test the
  dashboard's address is `http`, so the API names the cookie `session`
  and does not mark it `Secure` (ADR 0008; U4, section 6). The
  production cookie, `__Host-session` with `Secure`, is held by the
  API's own tests and is **not seen by a browser in this unit:**
  nothing here serves HTTPS.
- **A session that ends is noticed only at the next call.** `/` goes
  on showing who was signed in until something is clicked. Not built:
  a warning before the end, though the answer says when it is.
- **The browser test's origin is not a secure context** (it is plain
  `http` at an address that is not a loopback one). The pages use
  nothing that needs one.
- **NFR-P4 names an emulated mid-tier phone on "Fast 3G".** What this
  unit measures is in Chromium on the test machine, with the network
  and the processor slowed through the browser's own tooling. It is
  not a phone. Section 6 says what is measured and what it is worth.

## 2. The pages

All are pages of the Next.js app, rendered for each request (U6), with
the form itself a client component. No page reads or writes anything
on the server: the browser calls the API through the dashboard's
forward, as U6's rule asks. No page's markup holds a secret or text
from a request, which answers what U6 left open about compressed
pages.

| Address | For | Calls |
| --- | --- | --- |
| `/sign-in` | Anybody. Someone already signed in who signs in again gets a new session in place of the old (U4) | `POST /api/v1/auth/sign-in` |
| `/` | Whoever is signed in; anybody else is sent to `/sign-in` | `GET /api/v1/session`, `POST /api/v1/auth/sign-out` |
| `/password` | Whoever is signed in | `GET /api/v1/session`, `POST /api/v1/auth/password` |
| `/forgot` | Anybody | `POST /api/v1/auth/password-reset/request` |
| `/reset` | Whoever holds a reset link, `/reset#<token>` (the worker builds it) | `POST /api/v1/auth/password-reset/confirm` |
| `/invitation` | Whoever holds an invitation link, `/invitation#<token>` | `POST /api/v1/auth/invitations/accept` |

The placeholder page of U6 becomes `/`.

## 3. Rules for every page

| # | Rule |
| --- | --- |
| R1 | A page calls only addresses that start with `/api/v1/` on its own origin, each written out in one file (`lib/api.ts`); none is built from a value. `fetch` appears in that file only. No `Authorization` header exists. **Since m4-u18d:** and in `lib/early.ts`, as the text of the script a signed-in page's document carries, which asks by `GET` addresses that `lib/api.ts` also asks and no other |
| R2 | What a page shows for an answer is chosen from a fixed list by the answer's status and `code` (and, for 422, the `field` of its errors) in one function (`lib/messages.ts`). Nothing else of the answer's body is shown. An answer the list does not know, an answer that is not JSON, and a failed request all show "The service could not answer. Try again." |
| R3 | **There is no "return to" address.** After signing in the person goes to `/`; after signing out, to `/sign-in`. Every move the pages make is to an address written out in the code; none comes from the query, the fragment or the API |
| R4 | While a form's request is on its way the button says so, is marked `aria-disabled`, and a second submit is not sent |
| R5 | A password is held in the form's own state and nowhere else: not in storage, not in an address, not in the page's title, not logged. After a failed sign-in or change of password the password fields are emptied and the address stays. On `/reset` and `/invitation` what was typed stays after a refusal, so that it can be put right |
| R6 | The forgery token, the address and the role of who is signed in are **held in React state, or in a variable of a module that is assigned only inside an event handler or an effect, never while a page is rendered** (on the server such a variable is one for every visitor). They are never in storage. A page loaded afresh asks `GET /session`. On signing out and on any 401 they are emptied before the move. **Since the users screen (m4-u18b, W5) a fourth thing is held the same way:** the user's own identifier, when the session's answer carries one that is a UUID in lower case; it is never shown. **Since the name's form (m4-u11b) a fifth:** the person's display name, or that they have none. **Since m4-u18d one more place, for a moment:** the session's answer, unread, in one property of the window, from when the document's script asked for it until the app takes it, about 10 seconds at most |
| R7 | Any answer 401 to a call that needs a session empties what R6 holds and sends the person to `/sign-in`, which then says "You were signed out. Sign in again." (from a value in memory, never from the address). **Any other answer to `GET /session` but 200** (429, 503, none) shows the generic sentence and a button to try again: nothing of a person is shown and nobody is sent away |
| R8 | A 403 `csrf-failed` on signing out or on a change of password means the session is no longer the one this page knew (somebody signed in again in another tab). The page asks `GET /session` once, shows who is signed in now, and says "This page was out of date. Try again." It does not repeat the call itself. What a sign-out that fails says is in section 10. **The change of one's own name (m4-u11b) is a third such call,** and does the same |
| R9 | Fields carry what a password manager needs: `autocomplete` of `username`, `current-password` or `new-password`, a `name`, a real `<form>` and a submit button. `/password` also has a read-only field with the session's address, as `username`. `/reset` and `/invitation` cannot have one: the page does not know whose link it is, and a password manager may save the new password without a name |
| R10 | **No form can be submitted by the browser itself.** (a) Every form has `method="post"`, so that a native submit, or a script of somebody else's that calls the form's own `submit`, could never write a field into an address. (b) **A form has exactly one submit button.** Every other `<button>` in a form is written `type="button"`, and no form has an `<input>` of type `submit` or `image`: a button with no `type` is a submit button, and a form with no submit button at all is submitted by Enter. (c) That one button is `disabled` in the markup the server sends, and **is enabled by state that an effect of the form's own component sets, the component that carries `onSubmit` on the `<form>`;** never by a script outside React and never by a value computed while rendering. So it is never enabled before its handler works. (d) `onSubmit` calls `preventDefault()` as its first statement, on every path, a second submit while a request is on its way included (R4 leaves the button a working one). (e) At a submit the values are read from the form's fields, not only from what was typed since the script ran: a password manager, or a person on a slow line, may have filled them before. The sentence for no JavaScript is in `<noscript>` |
| R11 | Forms are `noValidate` and set no `required`, `minlength` or `type="email"` check of the browser's: the page sends what was typed and shows the API's answer, in its own sentence, where a screen reader finds it. The one check a page makes is K2's |
| R12 | Every password field has `spellCheck={false}`, `autoCapitalize="none"` and `autoCorrect="off"`, shown or not. "Show password" is a checkbox with a label; a shown field goes back to hidden before the request is sent |
| R13 | The dashboard's own checks of U6 hold for these files, and are widened for them: no address in a page from a value, which now also means `router.push(` and `router.replace(` take a quoted string only and `fetch(` is in `lib/api.ts` only; no `process.env` under `lib/` either; no inline style; no markup from a string; no server action; no workspace import |

## 4. What each page shows

Sentences are fixed; the ones below are the list of R2. Three rows
hold on every page that calls the API:

| Answer | Shown |
| --- | --- |
| 403 `csrf-failed` on a call that sends no forgery token | "This page was opened at an address the service does not expect. Open the dashboard at its own address." (what `localhost` in place of `127.0.0.1` gives) |
| 503 `busy` | "The service is busy. Try again in a few seconds." |
| 503 `unavailable`, anything else, no answer | The generic sentence. **The page cannot know whether the API acted:** see the 410 row below |

**`/sign-in`** (email, password)

| Answer | Shown |
| --- | --- |
| 200 | Goes to `/` |
| 401 `sign-in-failed` | "The email address or the password is not right, or there have been too many wrong attempts. If you are sure of both, wait 15 minutes, or reset your password." with a link to `/forgot` |
| 422 naming `email` | "That is not an email address the service knows how to read." |
| 422 naming `password`, or neither | "Enter your email address and your password." |
| 429 | "Too many attempts from this network. Try again in N minutes." N from `Retry-After`, rounded up; without it, "later" |

**`/`**: `GET /session` 200 shows "Signed in as" the user's address and
role, through the component for text somebody else wrote, and nothing
of a person before that answer; a link to `/password`; a button "Sign
out" (204 or 401: to `/sign-in`).

**`/password`** (current password, new password, with "At least 12
characters" under the new one from the start)

| Answer | Shown |
| --- | --- |
| 204 | "Your password is changed. Any other device that was signed in has been signed out." |
| 422 naming `current_password` | "The current password is not right, or there have been too many wrong attempts. You can also reset your password." with a link to `/forgot` |
| 422 naming `new_password` | "A password is at least 12 characters, and not extremely long." |
| 429 (the limit of one session, U5) | "Too many requests. Try again in a minute." |

**`/forgot`** (email)

| Answer | Shown |
| --- | --- |
| 202 | "If an account has this address, an email with a link is on its way. The link works for one hour." **The same for any address** (US-D10, 4): the page has one sentence for 202 and cannot tell the cases apart |
| 422 | "Enter an email address." |
| 429 | "Too many requests from this network. Try again in N minutes." It is counted by source before any account is looked up, so it says nothing of an address |

**`/reset`** and **`/invitation`** (new password, with "At least 12
characters" under it from the start)

| Answer | Shown |
| --- | --- |
| No token of the right form in the address; or 422 naming `token` | "This link is not complete. Open it again from the email." No form |
| 204 | "Your password is set." and a link to `/sign-in`. For a reset also: "Every device that was signed in has been signed out." |
| 410 `link-invalid` | "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one. If you have just set a password here, sign in." with a link to `/sign-in`. For a reset, also a link to `/forgot`; for an invitation, "Otherwise ask whoever invited you for a new one.", and before "If you have just": "; or this email address already has an account here with another business" (unit U10's P1: an invitation has that fourth reason) |
| 422 naming `password` | "A password is at least 12 characters, and not extremely long." |

The figures in the sentences (12 characters, 15 minutes, one hour) are
copies: the dashboard may not import the package that holds them. A
test, which may, holds each sentence to the constant.

## 5. The token of a link

| # | Rule |
| --- | --- |
| K1 | The token is the fragment of the address, which a browser sends to no server: the dashboard never receives it with the page's request, so it is in no log of the dashboard's |
| K2 | The page reads the fragment once, when its script runs. It is taken only if it is exactly 43 characters of `A-Z a-z 0-9 _ -`; anything else is "not complete" and nothing is sent |
| K3 | **As soon as the page's script runs,** the fragment is taken out of the tab's history entry (`history.replaceState`, with a path written out in the code). From then it is not in the address bar, not behind Back, and not in a bookmark made after. **Not claimed:** until the script runs it is in the bar; the browser's own list of visited addresses, and what it syncs to an account, may keep the first address; an extension that reads tabs sees it. That the token is used once and is short-lived (an hour, or seven days) is the control |
| K4 | The token is held in the page's state only, and sent only in the body of that page's one call, as often as the person submits. Loading the page again loses it and shows "not complete"; a phone that drops the tab while the person opens a password manager does that. Opening the link again from the email works. A known cost |
| K5 | The token is never shown, never put in an address the page calls or links to, and never passed to another page |

The policy of U6 lets the page load nothing from another origin and
call none; a fragment is in no referrer and no request line; the
framework's prefetch of a link sends none.

## 6. Accessibility, a narrow screen, and speed

- Every field has a visible `<label>`; a rule shown under a field is
  tied to it by `aria-describedby`.
- **A refusal that names a field:** focus goes to the field, which has
  `aria-invalid` and is described by the message. **Any other
  message:** its element can take focus (`tabIndex={-1}`) and is
  focused. No live role in either case: focus is what makes a screen
  reader say it, once. After a move to another page, focus goes to
  that page's `<h1>`: a move the code makes or a link of the dashboard
  alike (the heading of the page a load opens is left alone).
- Each page has its own `<title>` and one `<h1>`.
- At 360 pixels wide no page scrolls sideways, with the longest
  message showing.
- Checked by axe-core on each page, empty and with a message: no
  violation of any impact (NFR-U2 asks for none that is critical or
  serious). What axe-core marks "incomplete" is listed in the pull
  request.
- **Speed (NFR-P4).** On `/sign-in` and on `/` signed in, the two
  pages a person meets every day; the four others are met once or
  rarely and are of the same weight. In Chromium with the network held
  to 1.44 Mbit/s down, 675 kbit/s up and 562.5 ms of delay (the
  tooling's "Fast 3G"), the processor slowed four times, and an empty
  cache: the largest contentful paint, read with a buffered observer
  before any input, and **the time until the form can be used** (the
  script has enabled its button), which the requirement does not ask
  for and which is the honest figure for a page that needs its script.
  Each is the worst of five loads; the test names the element that was
  the largest paint; the paint must be at most 3 seconds. The figures
  seen are written in the pull request.

## 7. Tests

**In `make check`, with no browser:**

- `lib/messages.ts`: every row of section 4, and the unknown answer;
  each figure in a sentence against the constant it copies.
- `lib/api.ts` with a stand-in for `fetch`: each call's method,
  address, headers and body; the forgery token on the two calls that
  need it and on no other; an answer that is not JSON; a failed
  request.
- Each form rendered to markup, as the server sends it: `method="post"`,
  `noValidate`, every `<button>` with a `type` written out, exactly
  one of them `submit` and that one `disabled`, no `<input>` of type
  `submit` or `image`, its labels, `autocomplete`,
  `name`, the attributes of R12, the `<noscript>` sentence, and no
  value in any field.
- U6's file-reading checks, widened by R13, with a failing example
  for each new one.

**In a browser** (`make browser`; CI's browser job gains a PostgreSQL
service), against the real API and the real worker, with a database
made for the run and removed after it. **No case is tried twice:** the
limits by source would be met.

The addresses, which the test finds and asserts before anything else,
and fails saying so if it cannot:

- The API listens on `127.0.0.1` and trusts `127.0.0.1` alone, which
  is where the dashboard's connections to it come from.
- The dashboard listens on `0.0.0.0`. The browser opens it at the
  machine's first IPv4 address that is not internal, as the operating
  system lists it, and so arrives from that address, which the API
  does not trust. That origin is `PSA_DASHBOARD_URL` for the API and
  the worker. A machine with no such address (a laptop with no
  network) cannot run these cases.
- **J11 is the one case that reaches the dashboard from the address
  the API trusts** (`127.0.0.1`); there the source is whatever the
  browser says, which is U6's same-host case. The guard refuses J11's
  sign-in before anything is counted. J8's two readings of the table
  are made before J11 and again at the end of the run.
- While `make browser` runs, the dashboard, with a real API and an
  owner's account in a database made for the run behind it, can be
  reached from the machine's network.
- The worker runs with `PSA_ENV=development` and no email settings, so
  it writes each email, link and all, as a line of its output, which
  is where the test reads a link from.

Every request the browser makes is recorded for the whole run.

| # | Case |
| --- | --- |
| J1 | An owner is invited (the operator's function). The test waits for the worker's line and opens the link. The fragment is gone from the address bar once the script has run, and is still gone after each step below and after Back. A password of 11 characters: the rule's sentence, the field keeps what was typed, and the link still works. A good one: "Your password is set" |
| J2 | The same link opened again and a password sent: "can no longer be used", with the link to `/sign-in` |
| J3 | **By the keyboard alone.** Signing in with a wrong password: the sentence of 401, focus on it, the password field empty and the address kept. With the right one: `/` says the address and the role |
| J4 | The cookie, from the `Set-Cookie` of the sign-in's answer and as the browser holds it: named `session`, `HttpOnly`, `SameSite=Lax`, path `/`, no `Domain`, not `Secure`, ending about 12 hours after that answer. Loading `/` again keeps the person signed in, and signing out then works (the token came from `GET /session`) |
| J5 | Changing the password with a wrong current one, then rightly; signing out; `/` then goes to `/sign-in`; the old password no longer signs in; **the new one does**, and the person signs out again |
| J6 | Five wrong passwords, then the right one: still the sentence of 401 (locked) |
| J7 | `/forgot` for that address and for one nobody has: the one sentence, and **one reset job in the database, for the known address only.** The test waits for the worker's reset line (not J1's invitation) and opens it: a new password; then signing in with it works (the lock is lifted) |
| J8 | **The source.** Every request of the browser carries a forged `X-Forwarded-For: 203.0.113.9`. First the test asserts the two addresses above from what the API and the dashboard see. Afterwards the table of sign-in counts by source, which keeps a hash, has a row whose source is the hash of the browser's own address and none whose source is the hash of `203.0.113.9` |
| J9 | Each of the six pages, empty and with a message: axe-core finds nothing; at 360 pixels nothing scrolls sideways |
| J10 | The speed case of section 6. It signs in once and uses that cookie for all its loads. **From 2026-12-31 to 2027-01-01 the signed-in page's time was recorded and not held** (#451); since m4-u18d it is held to 3 seconds again |
| J11 | The dashboard opened at `http://127.0.0.1` and its port, which is not the origin the API was told: signing in shows the sentence for 403 |
| J12 | `/reset` and `/invitation` with no fragment, with one of the wrong form, and loaded again after a good one: "not complete", no form, and no request to the API. The link opened afresh from the email still works |
| J13 | With scripts off: `/sign-in` shows the `<noscript>` sentence; typing in both fields and pressing Enter in each sends no request of any kind, a move to another page included. The same on `/forgot` |
| J13a | With the page's scripts held back by the test: both fields of `/sign-in` are filled; the scripts are let through; the form is submitted: signed in (R10, e) |
| J14 | `/sign-in?next=https://example.invalid/` and `?return_to=/password`: after signing in the address is `/` |
| J15 | Two submits while the first answer is held back, the second by Enter: one request, and no move to another page |
| J16 | **A session that ended.** The session is removed in the database; "Sign out", and on another load a change of password, each go to `/sign-in`, which says "You were signed out" |
| J17 | **Another tab signed in again.** Signing out in the first tab: "This page was out of date", and the page then shows who is signed in now |
| J18 | `GET /session` answered 429 and 503 by the test in the browser's place: the generic sentence and a button; not sent to `/sign-in` (the page is loaded afresh with nobody signed in, so the case cannot show that an address known before is hidden: that is held by reading `home.tsx` alone) |
| J19 | Answers the journey cannot reach without meeting a limit, given by the test in the browser's place and **said here to be so:** sign-in 422 and 429; `/password` 429 and `new_password` (given in J9, where somebody is signed in); `/forgot` 422 and 429; 503 `busy`; no answer. The rows of section 4 no browser case gives are listed in the Gate 4 review, finding G2, and are held by `lib/messages.test.ts` as functions only |
| J20 | Over the whole run: every request went to the dashboard's own origin; every call under `/api/` is one of the seven of section 2, or since m4-u11b the change of a name; each token is in the body of its one page's calls and in no address and no page's text; `localStorage` and `sessionStorage` are empty at the end; **no request to an address outside `/api/` had a method other than `GET`** (a form the browser submitted itself would be one); **no violation of the content security policy was reported on any page or move between pages** |

Sign-ins counted from the one source over J1 to J18: seventeen, as counted by the run, of
the twenty allowed in fifteen minutes. Reset requests: two of five.

**Not tested:** the production cookie in a browser; Safari and
Firefox; a real phone; what a screen reader says and how often; the
order of focus, and that focus can be seen; contrast in the focused
and refused states; zoom to 200 per cent; forced colours; a password
manager; what the browser's own history keeps of a link (K3); the
back/forward cache after signing out, for which the pages ask
`GET /session` again when shown from it.

## 8. Documents to change

`docs/STATUS.md`; the threat model (T21 to T25 where a page now
exists; a new entry for the token in the address bar and what K3 does
not claim); `README.md` (how to get a first owner signed in on the
local stack); the traceability table's rows for US-D1 and US-D10; ADR
0008's confirmation that a sign-in through the dashboard is counted
against the browser's address.

## 10. Changed after the Gate 4 review (#411)

- **Signing out that gets no answer, or an answer that says nothing of
  what the API did,** now says "Signing out may not have worked. Try
  again.": the page cannot know. A busy service and too many requests
  get their own sentences, as on every page. The sentence "You are
  still signed in" is gone: it claimed what the page could not know.
- **"Try again"** shows "Loading." while the question is out, so it
  cannot be pressed twice; an answer to an older question is dropped;
  a second failure puts focus on the sentence.
- **A link's token is held in a variable of the component, not in its
  state, and is let go once it is spent** (a 204, or a link that can no
  longer be used).
- **A shown password is a password field again before the request
  leaves** (R12): the change is flushed to the page first. J21 reads
  the field's type inside the page, in the call that makes the request,
  for the sign-in form. The other two forms do the same and no case
  looks at them.
- **A question that is never answered** leaves "Loading." until the
  browser itself gives up, which can be minutes: no call has a time
  limit of its own. That was so for a first load and is now so for
  "Try again" as well.
- **Held by reading alone:** that a spent token is let go (a variable
  of a component cannot be seen from outside), and that an answer to an
  older question is dropped (no case makes two questions race).
- **An empty password with an address is a counted attempt** and
  answers as a wrong one does: R11 leaves every check to the API, and
  the API does not refuse an empty password as a body. The sentence
  "Enter your email address and your password." of section 4 is reached
  only for a password the API cannot read at all.
- **What NFR-P4's three seconds bound** in J10 is the largest paint,
  which on the sign-in page is text the server sends. **On `/` it is
  the page's own content,** which comes after the app's code has run
  and taken the answer the document's script asked for (m4-u18d).
  From 2026-12-31 to 2027-01-01 that case was not held, because the
  content came a little after 3 seconds (#451); it is held again.
  When a signed-in person can use `/` is recorded and not asserted.
- **The browser cases run the operator's commands through a script of
  `tools/`** (`journey-setup.sh`), as `dev-setup.sh` does. ADR 0011's
  rule is that no route can run them; a test that sets a tenant up as
  an operator would is not a route.
