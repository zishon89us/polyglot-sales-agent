# Design note: the pages for signing in (M4 unit U7)

Status: written by the agent on 2026-12-21, **before any code**,
because these pages handle passwords, the tokens of links, and the
session. Issue #407. Requirements: US-D1; US-D10; NFR-U2, U3, P4.
Built on: the routes of U4 (`notes/m4-u4-signing-in.md`), the guard of
U5, the dashboard of U6 (`notes/m4-u6-dashboard-skeleton.md`).
Decisions: ADR 0002, ADR 0008.

## 1. What is honest to say first

- **These pages decide nothing.** Every rule is the API's: who may
  sign in, what a password must be, when a link is dead, when an
  account is locked. A page sends what was typed and shows one of a
  few fixed sentences for the answer. It never shows the API's own
  words, and never text that came from the address bar.
- **A person who is locked out is not told so,** because the API does
  not tell (U4, section 1). The sign-in page can only say that the
  address or the password is not right, or that there were too many
  attempts.
- **The pages need JavaScript.** The API takes JSON and a header a
  plain form cannot send. Without it a page shows one sentence saying
  so. Not built: forms that work with no script.
- **English only.** The dashboard's language for staff is not a
  requirement of v1.0 that this unit can find; the customer's
  languages are the product's, not these pages'.
- **Once signed in there is nowhere to go yet.** The landing page says
  who is signed in, and offers a change of password and signing out.
  The first screen of the product is U8's.
- **The session cookie is marked `Secure`, and development is plain
  `http://127.0.0.1`.** Chromium keeps such a cookie for a loopback
  address; the browser test shows it. **Safari is known not to** (not
  tried here), so a developer on Safari cannot sign in to the local
  stack. Production is HTTPS and is not affected.
- **NFR-P4 names an emulated mid-tier phone on "Fast 3G".** What this
  unit measures is the largest contentful paint in Chromium with the
  network and the processor slowed through the browser's own tooling
  to that preset's figures. It is one browser on the test machine, not
  a phone, and section 7 says what the figures are.

## 2. The pages

All are pages of the Next.js app, rendered for each request (U6), with
the form itself a client component. No page reads or writes anything
on the server: the browser calls the API through the dashboard's
forward, as U6's rule asks.

| Address | For | Calls |
| --- | --- | --- |
| `/sign-in` | Anybody | `POST /api/v1/auth/sign-in` |
| `/` | Whoever is signed in; anybody else is sent to `/sign-in` | `GET /api/v1/session`, `POST /api/v1/auth/sign-out` |
| `/password` | Whoever is signed in | `GET /api/v1/session`, `POST /api/v1/auth/password` |
| `/forgot` | Anybody | `POST /api/v1/auth/password-reset/request` |
| `/reset` | Whoever holds a reset link, `/reset#<token>` (the worker builds it) | `POST /api/v1/auth/password-reset/confirm` |
| `/invitation` | Whoever holds an invitation link, `/invitation#<token>` | `POST /api/v1/auth/invitations/accept` |

The placeholder page of U6 becomes `/`.

## 3. Rules for every page

| # | Rule |
| --- | --- |
| R1 | A page calls only addresses that start with `/api/v1/` on its own origin, each written out in one file (`lib/api.ts`); none is built from a value. `credentials` are the browser's default for the same origin; no `Authorization` header exists |
| R2 | What a page shows for an answer is chosen from a fixed list by the answer's status and `code` (and, for 422, the `field` of its errors) in one function (`lib/messages.ts`). Nothing else of the answer's body is shown. An answer the list does not know, an answer that is not JSON, and a failed request all show "The service could not answer. Try again." |
| R3 | **There is no "return to" address.** After signing in the person goes to `/`; after a link is used, to `/sign-in`; after signing out, to `/sign-in`. No page takes an address to go to from the query, the fragment or the API |
| R4 | While a form's request is on its way the button is disabled and says so; a second submit is not sent |
| R5 | A password is held in the form's own state and nowhere else: not in storage, not in an address, not in the page's title, not logged. After a failed sign-in or change the password fields are emptied; the address stays |
| R6 | The forgery token (`csrf_token`, from signing in or from `GET /session`) is held in the page's memory only and sent as `X-CSRF-Token` on signing out and on a change of password. It is never in storage; a page that is loaded afresh asks `GET /session` for it |
| R7 | Any answer 401 to a call that needs a session sends the person to `/sign-in` |
| R8 | Fields carry what a password manager needs: `autocomplete` of `username`, `current-password` or `new-password`, a `name`, a real `<form>` and a submit button |
| R9 | The dashboard's own checks of U6 hold for these files too: no address in a page from a value, no inline style, no markup from a string, no server action, no workspace import |

## 4. What each page shows

Sentences are fixed; the ones below are the list of R2.

**`/sign-in`** (email, password)

| Answer | Shown |
| --- | --- |
| 200 | Goes to `/` |
| 401 `sign-in-failed` | "The email address or the password is not right, or there have been too many wrong attempts. If you are sure of both, wait 15 minutes, or reset your password." with a link to `/forgot` |
| 422 | "Enter your email address and your password." |
| 429 | "Too many attempts from this network. Try again in N minutes." N from `Retry-After`, rounded up; without it, "later" |
| 403 `csrf-failed` | "This page was opened at an address the service does not expect. Open the dashboard at its own address." (what `localhost` in place of `127.0.0.1` gives) |

**`/`**: `GET /session` 200 shows "Signed in as" the user's address and
role, through the component for text somebody else wrote; a link to
`/password`; a button "Sign out" (204, or 401: to `/sign-in`).

**`/password`** (current password, new password)

| Answer | Shown |
| --- | --- |
| 204 | "Your password is changed. Any other device that was signed in has been signed out." |
| 422 naming `current_password` | "The current password is not right, or there have been too many wrong attempts." |
| 422 naming `new_password` | "A password is at least 12 characters." |
| 429 | "Too many requests. Try again in a minute." |

**`/forgot`** (email)

| Answer | Shown |
| --- | --- |
| 202 | "If an account has this address, an email with a link is on its way. The link works for one hour." **The same for any address** (US-D10, 4) |
| 422 | "Enter an email address." |
| 429 | "Too many requests from this network. Try again in N minutes." |

**`/reset`** and **`/invitation`** (new password)

| Answer | Shown |
| --- | --- |
| No token of the right form in the address | "This link is not complete. Open it again from the email." No form |
| 204 | "Your password is set." and a link to `/sign-in`. For a reset also: "Every device that was signed in has been signed out." |
| 410 `link-invalid` | "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one." For a reset, a link to `/forgot`; for an invitation, "Ask whoever invited you for a new one." |
| 422 | "A password is at least 12 characters." |

A new password has one field and a box "Show password"; there is no
second field to type it again. The field's `minlength` is a hint: the
browser counts differently from the API for some characters, and the
API's 422 is the rule.

## 5. The token of a link

| # | Rule |
| --- | --- |
| K1 | The token is the fragment of the address, which a browser sends to no server: the dashboard never receives it with the page's request, so it is in no log of the dashboard's |
| K2 | The page reads the fragment once, when it loads. It is taken only if it is exactly 43 characters of `A-Z a-z 0-9 _ -`; anything else is "not complete" and nothing is sent |
| K3 | **At once the fragment is taken out of the address bar,** by replacing the history entry with the same page's address without it. The token is then in no history entry, no bookmark made after, and not in a screenshot of the bar |
| K4 | The token is held in the page's memory only, and sent once, in the body of the one `POST`. Loading the page again loses it: the page then says the link is not complete |
| K5 | The token is never shown, never put in an address the page calls or links to, and never passed to another page |

The policy of U6 lets the page load nothing from another origin and
call none, and its referrer policy sends no address elsewhere; a
fragment is not in a referrer in any case.

## 6. Accessibility, a narrow screen, and speed

- Every field has a visible `<label>`. A message for an answer is in
  an element with `role="alert"` (a failure) or `role="status"` (a
  success), and focus is moved to it, so that a screen reader says it
  and a keyboard user is at it. A field named by a 422 has
  `aria-invalid` and is described by the message.
- Each page has its own `<title>` and one `<h1>`.
- Colours are the stylesheet's and meet the contrast axe-core checks;
  focus is visible.
- At 360 pixels wide no page scrolls sideways, with the longest
  message showing.
- Checked by axe-core on each page, in the state with a message as
  well as the empty one (NFR-U2: no violation of any impact, which is
  stricter than the requirement's "critical or serious").
- **Speed (NFR-P4).** On `/sign-in` and on `/` signed in: the largest
  contentful paint, in Chromium with the network held to 1.44 Mbit/s
  down, 675 kbit/s up and 562.5 ms of delay (the tooling's "Fast 3G")
  and the processor slowed four times, with an empty cache, is at most
  3 seconds. Measured in the test; the figures seen are written in the
  pull request.

## 7. Tests

**In `make check`, with no browser:**

- `lib/messages.ts`: every row of section 4, and the unknown answer.
- `lib/api.ts` with a stand-in for `fetch`: each call's method,
  address, headers and body; the forgery token on the two calls that
  need it and on no other; an answer that is not JSON; a failed
  request.
- Each form rendered to markup: its labels, `autocomplete`, `name`,
  and that no password is in the markup.
- U6's file-reading checks, which now read these files.

**In a browser** (`make browser`; CI's browser job gains a PostgreSQL
service), against the real API and the real worker with a database of
the test's own, the worker writing emails to its output, and the
dashboard listening on an address that is not the one the API trusts:

| # | Case |
| --- | --- |
| J1 | An owner is invited (the operator's function). The link is read from the worker's output and opened. The fragment is gone from the address bar at once. A password of 11 characters: the rule's sentence, and the link still works. A good one: "Your password is set" |
| J2 | The same link opened again: "can no longer be used" |
| J3 | Signing in with a wrong password: the sentence of 401. With the right one: `/` says the address and the role |
| J4 | The session cookie as the browser holds it: named `__Host-session`, `Secure`, `HttpOnly`, `SameSite=Lax`, path `/`, no domain. Loading `/` again keeps the person signed in |
| J5 | Changing the password with a wrong current one, then rightly; signing out; `/` then goes to `/sign-in`; the old password no longer signs in |
| J6 | Five wrong passwords, then the right one: still the sentence of 401 (locked) |
| J7 | `/forgot` for that address and for one nobody has: the same sentence. The reset link from the worker's output: a new password; then signing in with it works (the lock is lifted) |
| J8 | **The source.** Every request of the browser carries a forged `X-Forwarded-For: 203.0.113.9`. Afterwards the table of sign-in counts by source holds the browser's own address and does not hold `203.0.113.9` |
| J9 | Each of the six pages, empty and with a message: axe-core finds nothing; at 360 pixels nothing scrolls sideways |
| J10 | The speed case of section 6 |
| J11 | A page opened at another name for the same dashboard (`localhost`): signing in shows the sentence for 403 |
| J12 | `/reset` and `/invitation` with no fragment, and with one of the wrong form: "not complete", no form, and no request to the API |

**Not tested:** Safari and Firefox; a real phone; a screen reader
itself (the roles and focus are what is checked); a password manager;
the pages with JavaScript off beyond the sentence being in the markup.

## 8. Documents to change

`docs/STATUS.md`; the threat model (T21 to T25 where a page now
exists; the token in the address bar); `README.md` (how to get a
first owner signed in on the local stack); the traceability table's
rows for US-D1 and US-D10; ADR 0008's confirmation that a sign-in
through the dashboard is counted against the browser's address.
