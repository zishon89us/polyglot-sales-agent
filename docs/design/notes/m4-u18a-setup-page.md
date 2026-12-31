# M4 unit U18, first part: the setup page (design note)

Status: **proposed**, 2026-12-23; revised the same day after its design
review (`docs/reviews/2026-12-23-design-m4-u18a-setup-page.md`; section
11 answers each finding). No code is written from this note until the
maintainer has read section 9. The plan's unit U18 is "Screens: setup and users";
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
- **The page can edit every value the API can hold.** Business hours
  have at most four periods a day (U8's S6), and the editor has room for
  four.
- **The page cannot clear a setting**, since the API cannot (no null; an
  empty text is refused). An emptied field of a setting that has a value
  is sent, and the API's refusal is shown.
- **The page does not say credentials are checked every day,** though
  they are (U9, part two). It shows when they were last checked and
  what was found.

## 2. The page

One page, `/setup`, rendered for each request like the others, its forms
client components. `/` gains a link to it.

| Address | For | Calls |
| --- | --- | --- |
| `/setup` | Whoever is signed in. An owner sees forms; an agent sees the same facts and no form | `GET /api/v1/session`, `GET /api/v1/tenant`, `PATCH /api/v1/tenant/settings`, `GET /api/v1/tenant/channel`, `PUT /api/v1/tenant/channel`, `POST /api/v1/tenant/channel/check` |

## 3. Rules

| # | Rule |
| --- | --- |
| P1 | U7's R1 to R13 hold, with two changes said here. **R1:** the six addresses are written out in `lib/api.ts`, whose `call` gains `PATCH` and `PUT`; the guard's pattern gains the two, and its rows that must fail keep `DELETE` and a built address. **R2:** this page shows values from an answer's body (P8 says which and how); every sentence is still chosen by fixed code in the dashboard's `lib` (`lib/messages.ts` and, for this page, `lib/setup-messages.ts`) by status, `code` and the `field` of an error, and nothing of an answer's `title`, `detail`, `message` or `allowed` is shown. The rest as U7: no move to an address from a value; one request at a time for a form; no form the browser can submit itself |
| P1a | **A 200 whose body is not the shape expected is no answer** (status 0, the generic sentence), decided in `lib/api.ts` by a check written for each of the four bodies: the tenant, a save, the channel's status, a check. Only the checked values leave that file |
| P2 | **Nothing of the tenant is shown before `GET /session` has answered 200**, and nothing of it is in the markup the server sends. Then the tenant and the channel are asked for, each once. (**Since m4-u18d** the document's script asks for them beside the session; they are still neither taken nor shown before the session's 200.) The page has four regions, each with its own answer: the state, the settings, the hours, the channel. An answer other than 200 shows the generic sentence and "Try again" in the regions it feeds and nowhere else. **No form for credentials is shown until `GET /tenant/channel` has answered 200:** the question of T4 needs what is connected |
| P3 | **The state comes first:** a heading, then "The assistant is answering customers." or "The assistant is not answering customers yet.", and under the second a list of what is missing. Each item is a fixed sentence chosen by the code in `missing` (section 4). A code the page does not know is one item, "Something else is missing. Ask whoever runs this service.", however many unknown codes there are; the code is not shown |
| P4 | **The state shown is the API's last answer, never worked out by the page.** A save's answer carries `answering` and `missing` and replaces those two and nothing else. After entering credentials or a check, the page asks `GET /tenant` again, since those answers do not carry the state; **of that answer only `answering` and `missing` are used:** the fields of the settings and the hours, and what P6 compares them with, are not touched, so nothing typed is lost. If that call fails, the state's region shows the generic sentence, not the old state, and the other regions stay |
| P4a | **An older answer never replaces a newer one.** The state's region has one counter, raised whenever a save, an entering, a check or a reading that feeds it is started; an answer is used for the state only if the counter is still what it was when its request began |
| P5 | **An agent sees no form:** the settings as text, the channel's status, and "Only an owner can change these." The role is the session's. This is for the person, not a guard: the API refuses an agent (403 `forbidden-role`), and for that answer, which a page left open while a role changed can meet, the page says "Only an owner can change this." and asks `GET /session` once. If the session then says agent, the forms are taken away, with whatever was typed in them, a token included, and the agent's view is shown; any other answer is U7's for the session |
| P6 | **The settings form sends only what was changed** from what the page last read, as one `PATCH`. A setting the API left out and a field left empty are the same and nothing is sent; an emptied field of a setting that had a value is sent, and its 422 shown. The template languages are compared as a set. With nothing changed the button says so and no request is made. A 422 is shown field by field: each problem's `field` picks a fixed sentence shown at that field (`aria-describedby`, `aria-invalid`), and focus goes to a summary notice whose links are written-out anchors (`href="#field-currency"` and so on, one for each field; `Message.links` gains them). That is a change from U7's section 6, where focus goes to the one field: here there can be several. What was typed stays, but for T5a |
| P6a | **The hours are a form of their own** with its own button, "Save hours". It sends the whole list, compared with what was read as the sorted list the API answers. **While `business_hours` is in `missing` it sends the list even when it is empty:** "Save hours" with no period on any day is the owner saying the staff keep no hours, and the page says under the button what an empty week means: "Saving with no hours on any day records that your staff keep no hours." (as built, section 10c: the first wording, "With no hours, your staff are treated as away at all times.", said what a handover does, which this page cannot hold itself to). Saving another setting never sends hours |
| P7 | A warning in a save's answer is a fixed sentence by its code, shown with the saved state, not as an error (US-D6, 7). A code the page does not know shows nothing |
| P8 | **Text the page did not write is shown through the component for it** (U6): the tenant's name, the pack's name, the support contact, the notification address, the identifiers of the number and the business account, the hint. They are a tenant's own values and are still never put in markup as markup, in an attribute that is an address, or in the page's title |
| P9 | Times are shown from `last_checked_at` in a `<time>` element whose `dateTime` is the API's value, as text made by `Intl.DateTimeFormat` in the browser's own zone and language (on a page otherwise English: section 9, g), after the script has run; before that, nothing |
| P10 | **Leaving with something typed:** nothing is kept anywhere but the fields. A page loaded afresh shows what the API holds. After a save answered 200 the form is drawn anew from the answer (a `key` that changes), since its fields are uncontrolled; the number of periods shown for a day is React state, their values are not |
| P11 | **Every button that asks the API is the one submit of a `<form>`** and has U7's lock (R4, R10): "Save", "Save hours", the credentials' submit, "Check now" (a form with no field), "Try again". "Add a period" and "Remove" are `type="button"` and ask nothing |

## 4. What the page shows

**What is missing** (P3):

| Code | Sentence |
| --- | --- |
| `currency` | "Choose the currency your prices are in." |
| `support_contact` | "Give a contact customers can be pointed to." |
| `notification_email` | "Give the email address that is told when a customer needs a person." |
| `business_hours` | "Say when your staff are there to answer." |
| `channel` | "Connect your WhatsApp number." |
| `channel-credentials` | "The WhatsApp number's credentials are not verified. Enter them." (the code says a number is connected and not verified, and no more: not that any were stored or refused) |

**The settings** (an owner's form; U8's S3 to S6 are the API's rules)

| Field | Control | For a 422 naming it |
| --- | --- | --- |
| `name` | One line of text | "A name is one line of 1 to 100 characters with a letter or a digit." |
| `time_zone` | One line of text, with a `<datalist>` of the zones `Intl.supportedValuesOf("timeZone")` gives in this browser (a help, not a check) | "That is not a time zone the service knows, such as Asia/Riyadh." |
| `default_language` | A `<select>` of the six supported languages, by name and tag | "Choose one of the languages listed." |
| `template_languages` | Two checkboxes, Arabic and English | "Choose Arabic, English or both." |
| `currency` | One line of text, three letters | "That is not a currency code the service knows, such as SAR." |
| `support_contact` | One line of text | "That is not a phone number in international form (a plus and 8 to 15 digits) or an email address." |
| `notification_email` | One line of text, `autocomplete="email"` | "That is not an email address the service knows how to read." |
| `business_hours` (its own form, P6a) | For each weekday a group with its periods, each an opening and a closing time as two text fields of the form `09:00`; "Add a period" up to four; "Remove" for each. No period at all for a day is "Closed" | Shown once, at the form, since the API names the setting and not the period (section 9, i): "Hours are written like 09:00 to 17:00, two digits each. A closing is later than its opening. 24:00 can only be a closing. Hours past midnight are two periods, one on each day. Periods of one day do not overlap, and a day has at most four." |
| `settings` (a key the API does not take) | — | The generic sentence: the page sent something it should not have |

- A save that is answered 200: "Saved." with any warning; the fields now
  hold what the answer holds.
- A save answered 422 that names fields: the form's own notice is
  "Nothing was saved. See each field marked." (the API saves nothing
  when anything is refused: U8's S2), with each field's sentence at
  the field. For the hours' form, which has one sentence and no field
  to mark, "Nothing was saved." comes before that sentence.
- With nothing changed, the button's notice is "Nothing was changed."
- A session that has ended while the page was open (401): "You were
  signed out. Sign in again.", U7's sentence, and the forms are taken
  away as for a person who is not signed in.
- The warning `default-language-has-no-templates` (its code as
  the core has it): "Messages the business sends first exist in Arabic
  and English. In another default language they are sent in a language
  you have enabled, or held back."
- 429: U7's sentence for the limit of one session.
- The pack is shown as text beside the name (US-D6, 2: it is chosen when
  the tenant is created and is not changed here).
- The supported languages and the two template languages are copies, as
  U7's figures are: a test, which may import the core, holds them to it.

**The channel** (anybody signed in)

The main sentence is chosen by `connected`, `verified` and the last
result, by the first row that fits, and a second sentence by the last
result alone, so that every status the API can answer has both decided:
one, plus two times five.

| The first that fits | Main sentence |
| --- | --- |
| not connected | "No WhatsApp number is connected." Nothing else |
| a result of `unreadable`, verified or not (only a check's own answer says it, and the stored `verified` is not changed by it) | "A number is connected, but this service cannot read its stored credentials. Tell whoever runs it; entering them again also works." |
| verified, and a result that is not `rejected` | "Connected." |
| otherwise: not verified, or verified with `rejected` (which the database's own rule keeps from being stored; were it answered, the page would not say "Connected.") | "A number is connected, and its credentials are not verified. The assistant does not answer until they are." and, to an owner only, "Enter them below." |

| `last_check_result` | Second sentence |
| --- | --- |
| none, `ok`, `unreadable` | Nothing |
| `rejected` | "WhatsApp did not accept the credentials when they were last checked or used." |
| `indeterminate` | "The last check got no clear answer from WhatsApp." (not "could not reach": since decisions row 74 (g) a refusal that is not a 401 is this result too) |

With either connected sentence come the facts the answer holds, each
only if it is there: the number's identifier; the business account's
identifier, or "No business account identifier is stored." when it is
null; "Access token ending in" the hint when there is one, and nothing
about a token when there is none (the page cannot tell a short stored
token from no token, and does not say which); "Last checked" the time
when there is one. The page never says credentials "have not been
entered": the API does not answer that.

## 5. Entering credentials, and the token

An owner's form: the number's identifier, the business account's
identifier, the access token; and, apart from it, a form of one button,
"Check now", when the status has a last result.

| # | Rule |
| --- | --- |
| T1 | **The token is never in React state, a ref's value, storage, an address or a log.** Its field is an uncontrolled `<input type="password">` that the form's handler reads once, at the submit (U7's R10, e), and empties in the same handler before anything is awaited, **at every submit of the credentials form without exception**, whatever is then done or answered. The reading and emptying come before the lock of U7's R4 is looked at: a submit met while another is in flight empties the field and sends nothing. A second try means pasting it again, also after a refusal for another field. "Check now" is another form and does not touch the field |
| T2 | The field is named `channel-access-token` and has `autocomplete="off"`, `spellCheck={false}`, `autoCapitalize="none"`, `autoCorrect="off"`, the attributes by which three password managers are asked to leave a field alone (`data-1p-ignore`, `data-lpignore="true"`, `data-bwignore`), and no "show" control: a token is pasted, not composed, and is never shown on a screen by this page. **A browser or a manager may still offer to save it, or fill the field with a saved password of this site;** all of these attributes are requests. A filled password of 20 characters or more would be sent to WhatsApp as a token and refused there. That is said in section 8, not solved (section 9, f) |
| T3 | The two identifiers are text fields with `autocomplete="off"`, `inputMode="numeric"` and `spellCheck={false}`, filled with what is connected when something is (the business account's is empty when it is null). The page draws the token's field empty; what a browser then puts in it is T2's limit |
| T4 | **Replacing a number is asked for, and the token is pasted again.** If a number is connected and the identifier submitted is another **and is 5 to 20 digits** (a copy of the API's rule, held to the core by a test; anything else is sent as an ordinary entering, which the API refuses with a 422 before any check, so that T5a empties it: a token pasted as the identifier never meets the question), that submit sends nothing: the token's field is emptied as at every submit (T1), and the page says "This replaces the connected number. Messages to the old number will then reach nobody here, and a reply still waiting will go out from the new number. To go on, paste the token again and press Replace the number." The button becomes "Replace the number", for that identifier and for the next submit only: a submit with any other identifier asks again or, with the connected one, is an ordinary entering; and after the confirmed submit is answered, whatever the answer, or the status is read again, the question is asked anew. No dialog of the browser is used |
| T5 | The answers: 200, "Connected. WhatsApp accepted these credentials." and the status as answered; 409 `credentials-rejected`, "WhatsApp did not accept these credentials for this number. Nothing was changed."; 409 `channel-unavailable`, "WhatsApp could not be reached. Nothing was changed. Try again in a moment."; 409 `number-held`, "This number is connected to another business on this service. Nothing was changed. If that is a mistake, ask whoever runs this service."; 422 by field (identifiers: "An identifier is 5 to 20 digits, as WhatsApp shows it."; token: "That does not look like an access token: it has no spaces and is at least 20 characters."; the form's own notice: "Nothing was changed. See each field marked."); 429, "Too many requests. Try again in N minutes." from `Retry-After` ("Try again later." when the answer carries none), a sentence true of both limits that answer so, the session's and the tenant's ten checks an hour |
| T5a | **A refused identifier is emptied, not kept:** on a 422 naming `phone_number_id` or `business_account_id` that field is emptied, since the likeliest wrong value there is a token pasted into the wrong field, and it would otherwise stay on the screen in clear |
| T6 | "Check now", shown when the status has a last result: 200 shows the status answered by section 4's sentences, with for `ok` "WhatsApp accepted the stored credentials."; 409 `not-connected`, "There are no stored credentials to check."; 429 as T5 |
| T7 | After an entering or a check that was answered at all, the state is asked for again (P4, P4a) |
| T8 | The limit is the tenant's, ten an hour for entering and checking together (U9's K12), and one owner can use it up for another. The page does not count; it shows the API's 429 |

## 6. Accessibility, a narrow screen, and speed

As U7's section 6, but for where focus goes after a refusal (P6), for
this page: the automated accessibility pass in
each state a browser case reaches; every field has a label; a group of a
weekday's periods is a `<fieldset>` with a `<legend>`; a notice that
appears takes focus; nothing is said by colour alone ("Connected" and
"not accepted" are words); the page is usable at 360 px wide without
scrolling sideways; the server-rendered page paints within NFR-P4's
three seconds on the build CI makes (that paint is of the page without
the tenant, which P2 keeps out of the server's markup, as U7's section
10 says of `/`). English only; the tenant's own
values are shown in whatever script they are in, each in an element
with `dir="auto"`.

## 7. Tests

- **Sentences:** every code of sections 4 and 5 has its sentence, and an
  unknown code has the generic one; an unknown warning has none (P7)
  (`lib/messages.test.ts`).
- **`lib/api.ts`:** each of the four bodies with a wrong shape is status
  0 (P1a). The guard: `call("PATCH", …)` and `call("PUT", …)` pass,
  `call("DELETE", …)` and a built address still fail (P1).
- **Components:**
  - an agent's view has no `<form>` and no `<input>` (P5); a 403
    `forbidden-role` followed by a session that says agent takes the
    forms away (P5);
  - each of the eleven statuses of section 4 shows its two sentences
    ("Connected." never with `unreadable` or `rejected`; "Enter them
    below." never to an agent),
    and a null business account and a missing hint show what is said
    there;
  - only changed settings are sent; an unset setting left empty is not
    sent; an emptied one is (P6); a 422 marks its fields and the summary
    links to them;
  - hours: an empty week is sent while `business_hours` is missing and
    not otherwise; a save of another setting sends no hours (P6a);
  - the token's field is empty when drawn and after every submit, the
    one that only asks T4's question included; the question is asked
    again for a third identifier and after the confirmed submit is
    answered; a token as the identifier is sent, refused and emptied
    without the question (T4, T5a); a submit during another empties the
    token and sends nothing (T1); a refused identifier is emptied (T5a);
  - the token's field carries each attribute of T2, and the identifiers'
    each of T3;
  - two answers for the state arriving out of order: the older is
    dropped (P4a); a failed re-read shows the generic sentence in the
    state's region and leaves typed settings alone (P4);
  - with the channel's reading failed there is no credentials form (P2);
    with the tenant's reading failed the channel's region is still shown
    (P2);
  - the server's markup of `/setup` holds nothing of the tenant (P2);
  - a time is in a `<time>` with the API's value (P9);
  - an unknown `missing` code is one item (P3).
- **A scan of the page's own code:** the token's field has no `value`,
  `defaultValue` or `onChange`, and `useState`/`useRef` are not given
  it; the dashboard's existing checks (R13), changed as P1 says, cover
  the new files.
- **In a browser, with the API, the stand-in for WhatsApp and a
  database.** The journey's set-up gains the stand-in, which answers
  the call a credentials check makes (`GET /:version/:phoneNumberId`,
  401 for a token that is not its own; the compose run already connects
  through it), and a tenant with an invited owner **for each case that
  enters or checks**, so that no case meets another's count of ten an
  hour. S1, an owner fills in the settings and the hours, connects the
  number with the demo token and reads "The assistant is answering
  customers."; S2, a token the stand-in refuses changes nothing; S5, a
  default language of Urdu is saved with its warning; S6, hours with
  two periods a day are entered, saved and read back; S7, a refused
  field keeps what was typed and takes the notice, and a token pasted
  as the number's identifier is no longer on the page after the
  refusal; S8, the replace question, with the token pasted twice; S9,
  after S1, S2 and each step of S8 the token is in no field, no storage
  and no address, and the page's markup does not hold it. The
  accessibility pass, the 360 px check and the paint time run on the
  page in the states S1 and S2.
- **Not in a browser, and why:** S3, WhatsApp not reached, is a
  component test over the API's own test of `channel-unavailable`
  unless the stand-in's injected failure can be set from the browser
  run, which is found out when it is built and said in that pull
  request. S4, an agent, is the component tests above and the API's own
  test that an agent is refused: nothing can make an agent until U10,
  and the browser case is added with U10.
- **Not tested at all:** what a real browser or a password manager
  saves or fills (T2), restores into a text field on going back, or
  keeps in its history of forms.

## 8. Limits, said plainly

- A browser or a password manager may keep the token, or fill its field
  with a password saved for this site, whatever the field asks (T2). An
  owner who enters it on a shared computer leaves it to that browser's
  rules. A filled password that is sent goes to WhatsApp, which refuses
  it; it is not stored here.
- A browser may restore what was typed in an identifier's field when the
  owner goes back to the page; the token's field, being a password
  field, is not expected to be restored. Neither was observed.
- A refusal about hours is shown at the form, not at the period that
  caused it (section 9, i).
- After any refusal the token is pasted again (T1), a mistyped
  identifier included.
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
| b | An agent sees the settings (the notification address and the support contact among them), the identifiers of the number and the business account, and the token's last four characters, all as the API already answers an agent | The page hides some of these from an agent though the API gives them |
| c | No control to show the token while typing, and the field is emptied at every submit, so a refusal means pasting again (T1, T2) | A "show" checkbox, as for passwords; or the token kept in the field after a refusal |
| d | Replacing a number is asked for by the page, with the token pasted a second time (T4); the API itself does not ask | No question; or the API refuses a change of number without a flag (as decisions row 74 (j) asks of the operator's command) |
| e | The first part of U18 is built before U10: the users screen and the browser case for an agent come after | Wait for U10 and build U18 whole |
| f | The token's field asks browsers and managers not to save or fill it (`autocomplete="off"` and the managers' attributes), and the note accepts that they may do either (T2, section 8) | `autocomplete="new-password"`, which stops filling in more browsers and invites an offer to save; or no entering of a token in a page at all, the operator's command only |
| g | The page is English only, with times in the browser's own language and zone | Times written in English too |
| h | A 429 says "Too many requests", true of both limits | The API answers the tenant's check limit with a code of its own, and the page says "Too many checks this hour" (an API change) |
| i | A refusal about hours is one sentence at the hours form listing every rule | The API names the period in the `field` (an API change), and the page marks it |
| j | "Save hours" with an empty week, while hours are missing, stores an empty list: the staff keep no hours (P6a) | A separate control, "My staff keep no fixed hours" |

## 10. Documents this part changes when it is built

`docs/design/api.md` (nothing of the API changes; the page is named
where the operations are listed); `docs/requirements/traceability.md`
(US-D6's screen); `docs/design/threat-model.md` (a row for the token in
a page: T1, T2 and what is left); `docs/STATUS.md`; the U7 note's list
of pages.

## 10a. As built, first slice: the calls and the sentences

Built first, with no page: what the page will call and what it will
say, so that each can be tested by itself. The maintainer's yes to
decisions row 76 was given on 2026-12-24.

- **`lib/api.ts`** gains `PATCH` and `PUT` and five calls: the tenant, a
  save, the channel, entering credentials, a check. Each 200 is passed
  on only as the values a shape check has read, under the page's own
  names; a 200 of another shape is status 0 (P1a). The file's stated
  rule about what leaves it is rewritten for that (P1).
- **`lib/setup-messages.ts`** holds the sentences of sections 4 and 5
  that are chosen by a code, a status or a field: what is missing
  (P3), a refused setting (P6), the warning (P7), the channel's two
  sentences for all eleven statuses, the refusals of entering and of a
  check (T5, T6), and the test for T4's question. **Not in it,** and
  the page's own when it is built: the labels of the facts ("Access
  token ending in", "Last checked"), "Closed", the buttons' words and
  P6a's sentence about an empty week.
- **The boundary's guard** takes the two methods and still refuses a
  built address with either, and any other method.
- **Sentences the note did not have, now in sections 4 and 5:** the
  form's own notice for a 422 that names fields ("Nothing was saved."
  or "Nothing was changed.", then "See each field marked."); "Nothing
  was changed." for a save with nothing to send; "Try again later."
  for a 429 with no time; and U7's sentence for a 401. The first
  version of the 422's notice said "Some of this was not saved", which
  is false: nothing is (Gate 4, G1).
- **The shape checks are by type, with three bounds** (G5): a hint is
  four characters, a last check is a time that can be read, a weekday
  is 1 to 7. An identifier is any text: the API answers whatever the
  account holds. A setting present as null is refused; the API leaves
  an unset one out and sends no null (G6).
- **Tested:** `lib/setup-messages.test.ts` and `lib/api.test.ts`. The
  missing codes are held to the API's design file, and the languages,
  the warning's code, the settings' names and an identifier's form to
  the core.
- **Not built:** the page, its forms and its components (P2, P4a, P5,
  P10, P11, T1 to T3), and every browser case. Nothing calls these yet.

## 10b. As built, second slice: the page, showing

`/setup` exists and shows; it changes nothing yet. An owner and an
agent see the same three regions: whether the assistant is answering
and what is missing, the settings as text, and the channel's status
with its facts. The forms are the next slices' (settings and hours;
then credentials and "Check now").

- **Three regions, two readings.** The state and the settings are both
  the tenant's reading, so they fail and are asked for again together;
  the channel's is its own (P2). The note's four regions become four
  when the hours' form is built.
- **Words the page adds, which sections 4 and 5 did not spell out:**
  the regions' headings ("Is the assistant answering?", "Your
  business", "Your WhatsApp number"); the settings' labels ("Name",
  "Pack", "Time zone", "Default language", "Languages for messages you
  send first", "Currency", "Support contact", "Email for
  notifications", "Business hours"); a setting with no value, "Not
  set."; a weekday with no period, "Closed"; the facts' labels ("Phone
  number ID", "Business account ID", "Access token ending in", "Last
  checked"). A language is shown by its name where the page knows the
  tag, and as the tenant's own text where it does not.
- **What the page has read lives only while somebody is signed in.**
  The part of the page that reads the tenant is mounted once the
  session is known and is started afresh for another session, so
  nothing read under one session is drawn under another, also when the
  browser shows the page again from its own keep (the first version
  kept it for one drawing: Gate 4, G1). After a 401 nothing of the
  tenant is given out while the page is being left.
- **A reading that fails is said once.** The state and the settings are
  one reading; when it fails the settings' region is not drawn.
  Nothing takes focus when the page is first drawn; after "Try again"
  focus goes to the sentence if it failed again and to the region's
  heading if it was answered.
- **The missing list tells an owner and an agent to do things this
  slice gives no way to do** ("Choose the currency…", "Enter them.").
  They are section 4's sentences and true; the forms follow.
- **A value that is empty is "Not set."** like one that is absent.
- **Whose answer counts** (P4a) is `lib/turns.ts`, tested by itself;
  in this slice nothing can ask for a part twice at once but the
  browser showing the page again.
- **"Try again" is a button, not a form's submit,** as U7's page for an
  unknown session has it: P11's sentence about every button that asks
  holds for the forms, which are not built yet.
- **The home page links here** ("Set up your business").
- **Nobody is told "Enter them below." yet:** the sentence points at
  the form for credentials, and is shown only where that form is on
  the page, which is nowhere until its slice.
- **Tested:** `components/setup.test.tsx` (the markup, for an owner and
  an agent, each part answered, failed and waiting), and in a browser
  with the API's answers given by the test: the page as an owner and
  as an agent, the accessibility pass and 360 pixels in three states,
  a time written by the browser, and a part that fails and is asked
  for again. **Not tested:** against the real API in a browser (the
  journey's cases S1 to S9 come with the forms), and the paint time.

## 10c. As built, third slice: an owner changes the settings and the hours

`/setup` gives an owner two forms inside the region "Your business",
under what is shown: "Change your settings" (button "Save") and "Change
your hours" (button "Save hours"). An agent's page has neither. The
form for the number's credentials and "Check now" are the next slice.

- **What is sent** is worked out by `lib/setup-forms.ts` (P6, P6a):
  only the settings whose typed value differs from what the form's
  fields were drawn from, an emptied one as an empty text, which the
  API answers; the hours as the whole list, and an empty week only
  while no hours were ever stored. With nothing to send, no request is
  made and the form says "Nothing was changed.".
- **Each form compares with what its own fields were drawn from,** not
  with a newer reading: a save of one form can bring somebody else's
  change to the other's settings, which is then shown as text above
  while the other form's fields still hold what they held. That form,
  untouched, sends nothing (Gate 4, A1). Its fields are drawn anew at
  its own save, or when the page is read again.
- **One save at a time** for the two forms together (P4a): a submit
  while the other form's save is on its way sends nothing, and its
  form says: "Another change is still being sent. Nothing was sent from here. Try again in a moment."
  What was typed stays. While the hours are being saved, their rows
  cannot be added to or removed.
- **A save's answer takes the tenant's place** on the page: the
  settings shown, the state and its missing list are that answer's
  (P4), and a reading still on its way is dropped as older.
- **Refusals** (P6): a 422 marks each field the API names with its
  sentence, tied to the field, and the notice lists a link to each;
  what was typed stays. The hours have no field to mark: one sentence.
  A 403 `forbidden-role` asks again who is signed in, after which an
  agent's page has no form. A 401 goes to the sign-in page, and nothing
  of the tenant stays drawn meanwhile. An answer to a save sent from a
  page that has since gone is dropped.
- **The notice takes focus** when shown, saved or refused.
- **The fields are the browser's own** (uncontrolled); after a save
  they are drawn anew from the answer. Time zones are offered from the
  browser's own list, as suggestions: any text can be sent.
- **Words this slice adds**, the page's own: "Change your settings",
  "Change your hours", "Save", "Saving…", "Save hours", "Add a period",
  "Remove", "Opens", "Closes"; and two sentences at the hours' form:
  "Times are written like 09:00, in your business's time zone."
  and "Saving with no hours on any day records that your staff keep no hours."
- **Words only a screen reader says,** which tell one period's
  controls from another's: ", Monday, period 1" after "Opens" and
  "Closes", " Monday, period 1" after "Remove", " to Monday" after "Add
  a period".
- **One text of the API's is drawn without the component for such
  text:** a default language the page does not know is the text of an
  `option`, which can hold no element. It is written as characters.
- **The time fields ask for no keyboard:** a digits-only one has no
  colon on some phones (Gate 4, A4; not tried on a phone).
- **Not done here:** nothing warns before leaving the page with
  unsaved typing; a period's fields are not marked one by one (section
  9, i); after "Remove", focus is not moved to a neighbouring control;
  template languages the form has no box for, which the core does not
  store today, would be sent as changed.

## 10d. As built, fourth slice: the credentials and "Check now"

An owner has two more forms, in the region "Your WhatsApp number":
"Enter your number's credentials" (button "Connect") and, when a check
has had a result, a form of one button, "Check now". An agent has
neither. With these the page has every form of section 2.

- **The token (T1, T2)** is read once in the submit's handler, into a
  constant of that call, and its field is emptied in the same breath:
  before the question of T4, before the lock, before anything is
  awaited. It is in no state and no ref. The field is a password field
  named `channel-access-token`, drawn with no value, with the
  attributes of T2 and no control that shows it. Under it the page
  says: "Paste the token each time. This page does not show it again."
- **The identifiers** are sent with spaces around them removed; the
  token is sent as typed.
- **T4** is `replaceStep` in `lib/setup-forms.ts`: asked once for each
  identifier, for the next submit only; a status that takes the old
  one's place (an entering or a check answered 200, or the part read
  again) makes the question new.
- **One request about the number at a time,** entering and "Check now"
  together: a press of either while one is on its way sends nothing,
  says so with the sentence of 10c (and, at the credentials' form,
  still empties the token's field). A second press of "Check now"
  during its own check is the one case that says nothing.
- **A 200's status takes the page's place** (P4), and the identifiers'
  fields are drawn anew from it. A check answered `ok` says "WhatsApp
  accepted the stored credentials."; any other result says the
  status's own sentence of section 4 at the button.
- **T7:** after an entering or a check, whatever came of it, a
  failed request included, the tenant is asked for again, **without taking away what is shown
  meanwhile**, so that a settings form somebody is typing in stays.
  What is shown meanwhile is still the API's last answer; if the new
  reading fails, the part has failed like any other, and typing in its
  forms is lost.
- **Refusals** as T5, T5a and T6. A 403 for the role and a 401 are
  handled as at the settings' forms.
- **Words this slice adds**, the page's own: "Enter your number's
  credentials", "Access token", "Connect", "Connecting…", "Replace the
  number", "Check now", "Checking…".
- **Tested** as markup and in a browser with the API's answers given
  by the test: what is sent, the token in no field, markup or storage
  of the page before the answer is in and after it, T4's three turns,
  T5a, the limits' sentences, and that a check leaves the credentials'
  fields alone. A scan of the form's own code is a weak check and
  says so. **Known and not solved** (Gate 4, C1, C4, C7 to C10): a 200
  whose body the page does not understand is shown as "The service
  could not answer. Try again." though the API may have acted, and
  the number's status is not read again by itself; when the question
  about replacing lapses because the status changed, its sentence
  stays on the page while the button says "Connect"; a quiet reading
  of the tenant can be dropped for an older save's answer that came
  later; the identifier a replacement was asked about is held in the
  page's state, so a token of 5 to 20 digits pasted there would be,
  which no WhatsApp token is; a token pasted as an identifier stays
  on the screen after a refusal that is not a 422 naming that field.
  **Not tested:** a reading of the tenant that fails after an
  entering; section 7's journey cases S1 to S9
  against the real API and the stand-in for WhatsApp; what a password
  manager or a browser's own memory does with the field (section 8);
  the paint time.

## 10e. As built: the journey against the real API

`browser/setup-journey.browser.test.ts` runs section 7's cases in a
real browser against the real API, the real worker, a database and the
stand-in for WhatsApp (`apps/mock-whatsapp`), started by
`browser/real.ts`. An owner invited by the operator's command sets a
password, signs in and sets the business up.

- **Run:** S1 (connected with the token the stand-in accepts, and "The
  assistant is answering customers."), S2 (a token the stand-in
  refuses changes nothing), S5, S6 (read back on a page loaded
  afresh), S7 (a refused setting; a token pasted as the identifier),
  S8 (the replace question, the token pasted twice), S9 (after each
  the token is in no field, markup, storage or address, and over the
  whole run in no request but the body of the one that enters
  credentials), "Check now", and the accessibility pass and 360 pixels
  on the page with the assistant answering.
- **Found by it, and held by a case:** the API takes all three values,
  so an entering with the business account left empty is refused at
  that field. The cases with the API's answers given by the test had
  sent it empty and been answered as the test chose.
- **One tenant serves every case,** not one for each as section 7
  planned: three enterings and one check are counted, of the ten an
  hour (a refusal for a value's form is not counted).
- **"Changes nothing" is asked of the API,** on a page loaded afresh
  after each refusal, and not read off a page that a refusal never
  updates (Gate 4, A1, A2).
- **What "answering" means here** is the API's word for the tenant's
  state. No customer's message is sent in this run.
- **Two things about the pages, seen in these runs and not changed:**
  the credentials form does not say beforehand that the business
  account is required; and an agent's first page offers "Set up your
  business", which leads to a page they can only read. Both are the
  maintainer's to decide.
- **The paint time (NFR-P4) is measured at the end of the run. Since
  m4-u18d (2027-01-01) the case holds 3 seconds again;** what follows
  is how it stood before, when the setup page did not meet it (#451). Five loads on "Fast 3G"
  and a processor slowed four times, on a screen 360 by 640, the worst
  taken. **In CI the largest paint is of the settings: 3,336 and 3,412 ms
  on two runs, against 3,000.** On the machine this was written on it is the same with no
  settings saved yet (a paragraph, 3,528 ms); with settings saved the
  heading is the largest there (1,224 ms), the fonts being other than
  CI's. Which block is largest depends on the machine; CI's is the
  figure that counts. The heading, which
  the server sends, is painted at about 1.2 seconds; the settings come
  after three trips on the slow line, one after another. The case
  records the figure and holds only that it is under 6 seconds, so
  it passes on a machine like this one. **The
  first measurement gave the heading's time and passed:** it read the
  largest paint when the settings appeared in the page, before they
  were painted. It now waits until a second and a half have passed
  with no new candidate. The sign-in pages' journey (J10) read the
  first way too and now reads the same way, on its own wider screen.
- **Not run:** S3 (WhatsApp not reached) and S4 (an agent; the users
  page's journey has it); the accessibility pass in the state of S2.
  S9 does not read the bodies of answers. A failure early in the file makes the later cases fail too, each after its own
  wait.

## 11. The design review's findings, answered

The report is `docs/reviews/2026-12-23-design-m4-u18a-setup-page.md`,
unedited. The four High findings were answered and a narrow review
checked those four answers; its report follows the first in that file.
The other answers are checked by the author only.

| Finding | Answer |
| --- | --- |
| D1 | Fixed: the sentence for `support_contact` names a phone number or an email address, as the API takes |
| D2 | Fixed: section 4 chooses the main sentence by `connected` and `verified` and a second by the last result, so each of the eleven statuses is decided, and each is tested |
| D3 | Fixed: the page no longer says credentials "have not been entered", and says nothing of a token when there is no hint. No property is added to the API |
| D4 | Fixed: T1 has no exception. The submit that asks T4's question empties the token like any other, and the owner pastes it again. Decisions row 76 (c), (d) and STATUS say the same |
| D5 | Fixed: T5a empties a refused identifier; T3 gives the attributes; S7 has the case. What a browser restores or keeps is in section 8 as not observed |
| D6 | Fixed as far as a page can: T2 names the field, adds the managers' attributes and says filling is possible and what then happens; section 8 says it; section 9 (f) puts the choice to the maintainer |
| D7 | Fixed: P4a, with a component test |
| D8 | Fixed: P4 says the re-read replaces `answering` and `missing` only; P2 gives each region its own answer |
| D9 | Fixed: P6 defines absent and empty and the comparisons; P6a makes hours their own form, which can store an empty week. Read to check it: the database holds `business_hours` as null until set, and an empty list is not null |
| D10 | Fixed: P1 names the changes to `call`, the guard and R2; P1a the shape checks |
| D11 | Fixed: one sentence true of both limits; the other way is section 9 (h) |
| D12 | Decided and said: one sentence at the form listing every rule (section 4); the other way is section 9 (i) |
| D13 | Fixed: S4 is component tests and the API's test until U10. Read to check it: the operator's commands invite an owner only |
| D14 | Fixed: the stand-in's route was read (401 for another token, and a queue of injected failures); a tenant for each case that enters or checks; S3 is a browser case only if the injected failure can be set from that run |
| D15 | Fixed: section 4 and T3 say what a null business account shows and holds |
| D16 | Fixed: P2, no credentials form until the channel's reading answered 200 |
| D17 | Fixed: P6 and section 6 state the change from U7 and the written-out anchors |
| D18 | Fixed: P11 |
| D19 | Fixed: P10 |
| D20 | Fixed: P5 |
| D21 | Fixed: the pack is shown as text (section 4, P8) |
| D22 | Fixed: section 9 gains (f) to (j), and (b) and (c) say more; decisions row 76 follows |
| D23 | Fixed: section 7 names a test for each |
| D24 | Fixed: section 1's bullet reworded; T4's sentence gains the waiting reply; section 6 says what the paint is of |

**The narrow review's findings** (the second report in the same file),
answered. N1 was High; a second narrow review checked its answer, and
its report is the third in that file. The rest are checked by the
author only.

| Finding | Answer |
| --- | --- |
| N1 | Fixed: the sentence for `channel-credentials` says "not verified" and no more |
| N2 | Fixed: a result of `unreadable` has a main sentence of its own, before "Connected." Read to check it: `unreadable` is said by a check's answer only and the stored `verified` is not changed by it |
| N3 | Fixed: T4's question is asked only of an identifier of 5 to 20 digits; anything else is sent, refused by the API and emptied (T5a), with a component test |
| N4 | Fixed: T1 says the emptying comes before the lock, and that "Check now" does not touch the field |
| N5 | Fixed: "Enter them below." is an owner's only; the second sentences name "the credentials"; "Connected." is never shown with `rejected`; T4 says the button is armed for one submit |
