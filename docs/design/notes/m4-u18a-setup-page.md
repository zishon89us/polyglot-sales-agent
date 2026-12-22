# M4 unit U18, first part: the setup page (design note)

Status: **proposed**, 2026-12-23. No code is written from this note
until it has been reviewed (AGENTS.md, section 11) and the maintainer
has read section 9. The plan's unit U18 is "Screens: setup and users";
this note is the setup page only. The users screen waits for unit U10,
whose rule about addresses waits for the maintainer (decisions row 75).

Requirements: US-D6 (the screen of criteria 1, 3, 4 and 7); US-D1, 2 (an
agent changes nothing); NFR-U2, U3, P4. It builds on the pages of unit
U7 (`m4-u7-sign-in-pages.md`, whose rules R1 to R13 hold here), on the
tenant's setup at the API (`m4-u8-tenant-setup.md`) and on the channel's
credentials (`m4-u9-channel-credentials.md`).

## 1. What is honest to say first

- **The page adds no rule about data.** Every check is the API's; the
  page sends what was typed and shows the API's answer in its own fixed
  sentences (U7's R2 and R11). So this note decides what a person sees
  and can do, and nothing about what is stored.
- **A token is typed into a web page here for the first time.** Section
  5 is about that one field and is the part to read with most care.
- **The page can show less than the API holds.** Business hours with
  more than four periods a day cannot exist (U8's S6), and the page can
  edit all that can.
- **The daily check is not built** (U9, part two). The page shows when
  credentials were last checked and what was found; it does not say
  they are checked every day.

## 2. The page

One page, `/setup`, rendered for each request like the others, its forms
client components. `/` gains a link to it.

| Address | For | Calls |
| --- | --- | --- |
| `/setup` | Whoever is signed in. An owner sees forms; an agent sees the same facts and no form | `GET /api/v1/session`, `GET /api/v1/tenant`, `PATCH /api/v1/tenant/settings`, `GET /api/v1/tenant/channel`, `PUT /api/v1/tenant/channel`, `POST /api/v1/tenant/channel/check` |

## 3. Rules

| # | Rule |
| --- | --- |
| P1 | U7's R1 to R13 hold: the six addresses are written out in `lib/api.ts`; every sentence is chosen in `lib/messages.ts` by status, `code` and the `field` of an error; no move to an address from a value; one request at a time for a form; no form the browser can submit itself |
| P2 | **Nothing of the tenant is shown before `GET /session` has answered 200**, and nothing of it is in the markup the server sends. Then the tenant and the channel are asked for, each once. An answer other than 200 to either shows the generic sentence and "Try again" for that part alone: the other part is still shown |
| P3 | **The state comes first:** a heading, then "The assistant is answering customers." or "The assistant is not answering customers yet.", and under the second a list of what is missing. Each item is a fixed sentence chosen by the code in `missing` (section 4). A code the page does not know is one item, "Something else is missing. Ask whoever runs this service.", however many unknown codes there are; the code is not shown |
| P4 | **The state shown is the API's last answer, never worked out by the page.** A save's answer carries `answering` and `missing` and replaces what is shown. After entering credentials or a check, the page asks `GET /tenant` again, since those answers do not carry the state. If that call fails, the state's part shows the generic sentence, not the old state |
| P5 | **An agent sees no form:** the settings as text, the channel's status, and "Only an owner can change these." The role is the session's. This is for the person, not a guard: the API refuses an agent (403 `forbidden-role`), and for that answer, which a page left open while a role changed can meet, the page says "Only an owner can change this." and asks `GET /session` once |
| P6 | **A settings form sends only what was changed** from what the page last read, as one `PATCH`. With nothing changed the button says so and no request is made. A 422 is shown field by field: each problem's `field` picks a fixed sentence shown at that field (`aria-describedby`, `aria-invalid`), and focus goes to the summary notice, which links to each field. What was typed stays. Nothing of the answer's `message` or `allowed` is shown |
| P7 | A warning in a save's answer is a fixed sentence by its code, shown with the saved state, not as an error (US-D6, 7). A code the page does not know shows nothing |
| P8 | **Text the page did not write is shown through the component for it** (U6): the tenant's name, the support contact, the notification address, the identifiers of the number and the business account, the hint. They are a tenant's own values and are still never put in markup as markup, in an attribute that is an address, or in the page's title |
| P9 | Times are shown from `last_checked_at` in a `<time>` element whose `dateTime` is the API's value, as text made by `Intl.DateTimeFormat` in the browser's own zone and language, after the script has run; before that, nothing |
| P10 | **Leaving with something typed:** nothing is kept anywhere but the fields. A page loaded afresh shows what the API holds |

## 4. What the page shows

**What is missing** (P3):

| Code | Sentence |
| --- | --- |
| `currency` | "Choose the currency your prices are in." |
| `support_contact` | "Give a contact customers can be pointed to." |
| `notification_email` | "Give the email address that is told when a customer needs a person." |
| `business_hours` | "Say when your staff are there to answer." |
| `channel` | "Connect your WhatsApp number." |
| `channel-credentials` | "WhatsApp did not accept the stored credentials. Enter them again." |

**The settings** (an owner's form; U8's S3 to S6 are the API's rules)

| Field | Control | For a 422 naming it |
| --- | --- | --- |
| `name` | One line of text | "A name is one line of 1 to 100 characters with a letter or a digit." |
| `time_zone` | One line of text, with a `<datalist>` of the zones `Intl.supportedValuesOf("timeZone")` gives in this browser (a help, not a check) | "That is not a time zone the service knows, such as Asia/Riyadh." |
| `default_language` | A `<select>` of the six supported languages, by name and tag | "Choose one of the languages listed." |
| `template_languages` | Two checkboxes, Arabic and English | "Choose Arabic, English or both." |
| `currency` | One line of text, three letters | "That is not a currency code the service knows, such as SAR." |
| `support_contact` | One line of text | "That is not a phone number, an email address or a web address the service can read." |
| `notification_email` | One line of text, `autocomplete="email"` | "That is not an email address the service knows how to read." |
| `business_hours` | For each weekday a group with its periods, each an opening and a closing time as two text fields of the form `09:00`; "Add a period" up to four; "Remove" for each. No period at all for a day is "Closed" | "Hours are written like 09:00 to 17:00; a closing is later than its opening; periods of one day do not overlap." |
| `settings` (a key the API does not take) | — | The generic sentence: the page sent something it should not have |

- A save that is answered 200: "Saved." with any warning; the fields now
  hold what the answer holds.
- The warning `default-language-has-no-templates` (its code as
  the core has it): "Messages the business sends first exist in Arabic
  and English. In another default language they are sent in a language
  you have enabled, or held back."
- 429: U7's sentence for the limit of one session.
- The supported languages and the two template languages are copies, as
  U7's figures are: a test, which may import the core, holds them to it.

**The channel** (anybody signed in)

| What `GET /tenant/channel` answers | Shown |
| --- | --- |
| `connected: false` | "No WhatsApp number is connected." |
| connected, `verified: true` | "Connected." the number's identifier, the business account's identifier, "Access token ending in" the hint (or "Access token stored." without one), "Last checked" the time |
| connected, `verified: false`, a result of `rejected` | "WhatsApp did not accept these credentials when they were last checked." and the same facts |
| connected, `verified: false`, no credentials (no hint, no time) | "A number is connected, and its credentials have not been entered." |
| a last result of `indeterminate` | Beside the above: "The last check could not reach WhatsApp. The credentials are unchanged." |

## 5. Entering credentials, and the token

An owner's form: the number's identifier, the business account's
identifier, the access token; and, apart from it, a button "Check now"
when credentials are stored.

| # | Rule |
| --- | --- |
| T1 | **The token is never in React state, a ref's value, storage, an address or a log.** Its field is an uncontrolled `<input type="password">` that the form's handler reads once, at the submit (U7's R10, e), and empties in the same handler before the request is awaited, whatever the answer will be. A second try means typing or pasting it again |
| T2 | The field has `autocomplete="off"`, `spellCheck={false}`, `autoCapitalize="none"`, `autoCorrect="off"`, and no "show" control: a token is pasted, not composed, and is never shown on a screen by this page. **A browser may still offer to save it as a password;** `autocomplete="off"` is a request browsers may ignore for a password field. That is said in section 8, not solved |
| T3 | The two identifiers are ordinary text fields, filled with what is connected when something is; the token's field is always empty when the page is drawn |
| T4 | **Replacing a number is asked for twice.** If a number is connected and the identifier typed is another, the first submit sends nothing: the page says "This replaces the connected number. Messages to the old number will then reach nobody here." and the button becomes "Replace the number". The token typed stays in its field for that second submit and is emptied by it. Changing the identifier again takes the question back. No dialog of the browser is used |
| T5 | The answers: 200, "Connected. WhatsApp accepted these credentials." and the status as answered; 409 `credentials-rejected`, "WhatsApp did not accept these credentials for this number. Nothing was changed."; 409 `channel-unavailable`, "WhatsApp could not be reached. Nothing was changed. Try again in a moment."; 409 `number-held`, "This number is connected to another business on this service. Nothing was changed. If that is a mistake, ask whoever runs this service."; 422 by field (identifiers: "An identifier is 5 to 20 digits, as WhatsApp shows it."; token: "That does not look like an access token: it has no spaces and is at least 20 characters."); 429, "Too many checks this hour. Try again in N minutes." from `Retry-After` |
| T6 | "Check now": 200 shows the status answered, with for `ok` "WhatsApp accepted the stored credentials.", for `rejected` the sentence of section 4, for `indeterminate` "WhatsApp could not be reached. The credentials are unchanged.", for `unreadable` "This service cannot read the stored credentials. Tell whoever runs it; entering them again also works."; 409 `not-connected`, "There are no stored credentials to check."; 429 as T5 |
| T7 | After an entering or a check that was answered at all, the state is asked for again (P4) |
| T8 | The limit is the tenant's, ten an hour for entering and checking together (U9's K12), and one owner can use it up for another. The page does not count; it shows the API's 429 |

## 6. Accessibility, a narrow screen, and speed

As U7's section 6, for this page: the automated accessibility pass in
each state a browser case reaches; every field has a label; a group of a
weekday's periods is a `<fieldset>` with a `<legend>`; a notice that
appears takes focus; nothing is said by colour alone ("Connected" and
"not accepted" are words); the page is usable at 360 px wide without
scrolling sideways; the server-rendered page paints within NFR-P4's
three seconds on the build CI makes. English only; the tenant's own
values are shown in whatever script they are in, each in an element
with `dir="auto"`.

## 7. Tests

- **Sentences:** every code of sections 4 and 5 has its sentence, and an
  unknown code has the generic one (`lib/messages.test.ts`).
- **Components:** an agent's view has no `<form>` and no `<input>`; the
  token's field is empty when drawn and after each answer; only changed
  settings are sent; a 422 marks its fields; the replace question (T4)
  is asked once and taken back by a change; an unknown `missing` code is
  one item.
- **A scan of the page's own code:** the token's field has no `value`,
  `defaultValue` or `onChange`, and `useState`/`useRef` are not given
  it; the dashboard's existing checks (R13) cover the new files.
- **In a browser, with the API, the worker's stand-in for WhatsApp and
  a database** (the journey's set-up gains the stand-in): S1, an invited
  owner fills in the four settings, connects the number with the demo
  token and reads "The assistant is answering customers."; S2, a token
  the stand-in refuses changes nothing; S3, the stand-in stopped,
  "could not be reached"; S4, an agent sees the facts and no form, and
  the API refuses the agent's own request; S5, a default language of
  Urdu is saved with its warning; S6, hours with two periods a day are
  entered, saved and read back; S7, a refused field keeps what was
  typed and takes the notice; S8, the replace question; S9, after any
  of S1 to S3 the token is in no field, no storage and no address, and
  the page's markup does not hold it. The accessibility pass, the 360 px
  check and the paint time run on the page in the states S1, S2, S4.
- **Not tested here:** a real browser's own offer to save the token.

## 8. Limits, said plainly

- A browser or a password manager may keep the token (T2). An owner who
  enters it on a shared computer leaves it to that browser's rules.
- The token crosses the dashboard's forward to the API in a request's
  body, over whatever carries the dashboard: in production that is
  https (ADR 0008; the API refuses to start otherwise). The dashboard's
  server does not log bodies (U6); a proxy in front of it is the
  deployment's.
- The page is English, and its sentences are not the API's: a rule the
  API changes needs its sentence changed here by hand, and only the
  tests that may import the core tie the two.
- Two owners editing at once: the later save wins for a setting both
  changed (U8's S10), and the earlier owner's page shows what it last
  read until it is loaded again.
- No list of templates (`listTemplates`, M5), no opening hours (the
  pack's, M5), no user list (U10).

## 9. For the maintainer

| # | The note proposes | Otherwise |
| --- | --- | --- |
| a | One page, `/setup`, for settings and the channel | Two pages |
| b | An agent sees the settings and the channel's status, the token's last four characters included, as the API already answers an agent | The page hides the hint from an agent though the API gives it |
| c | No control to show the token while typing (T2) | A "show" checkbox, as for passwords |
| d | Replacing a number is asked for twice (T4); the API itself does not ask | No question; or the API refuses a change of number without a flag (as decisions row 74 (j) asks of the operator's command) |
| e | The first part of U18 is built before U10: the users screen comes after | Wait for U10 and build U18 whole |

## 10. Documents this part changes when it is built

`docs/design/api.md` (nothing of the API changes; the page is named
where the operations are listed); `docs/requirements/traceability.md`
(US-D6's screen); `docs/design/threat-model.md` (a row for the token in
a page: T1, T2 and what is left); `docs/STATUS.md`; the U7 note's list
of pages.
