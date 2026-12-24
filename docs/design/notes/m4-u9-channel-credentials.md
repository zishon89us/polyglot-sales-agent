# M4 unit U9: channel credentials, and the tenant that stops answering

Issue #415. Stories: US-D6, criteria 3, 5 and 6. NFR-S5. State machines,
section 9. Decisions question 4 (the key). Carries #178, #220, #95, #197,
#191 and #293 as far as they concern credentials.

Written before the code and reviewed before it
(`docs/reviews/2026-12-22-design-m4-u9-channel-credentials.md`: four
High findings, all answered here; a narrow second review checked those
four and found one more, N1, answered here too; a third look checked
that one). Finding numbers of that review are given as "review D1" and so
on, to keep them apart from this note's own decisions D1 to D10.

## 1. What changes

Until now one access token, from the worker's environment, sends for
every tenant, and a tenant is "connected" when an operator has named
its number. After this unit:

- each tenant has its own credentials for its number, entered by its
  owner (or by the operator's command), checked with the channel before
  they are stored, stored encrypted, and never given back;
- the worker sends with the tenant's own token;
- a tenant answers only while its credentials are verified;
- a send that the channel refuses because of the token makes them
  unverified at once, and the credentials are checked once a day;
- when credentials stop being verified, the tenant's notification
  address and the operator are each told, once.

The code is built in two parts, each its own pull request. **Part one**
is everything but the daily check: storing, checking, sending, the
refused send, the notice (sections 3 to 9). **Part two** is the daily
check (section 10). Part one alone is safe to run: a token that dies
is caught at the next send. Both are built.

## 2. What was read, and what is assumed

Read on 2026-12-22:

- Business phone numbers, WhatsApp Business Platform:
  <https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/>.
  A number is read with `GET /<version>/<phone number id>` and a bearer
  token; the example asks for `fields=status` and is answered with the
  number's `id`.
- Graph API reference, WhatsApp Business Account:
  <https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account>.
  Error code 190 is an access token that is not valid.

| # | Assumption | If it is wrong |
| --- | --- | --- |
| C1 | Reading a number by its identifier with a token succeeds only when that token may act for that number | A token for another business's number would pass the check and fail at the first send. If the send's refusal is not one K17 knows as the token's, nothing unverifies it: sends fail, each with its code in the log, and nobody is told |
| C2 | A token that is not valid, has expired or was revoked is answered with HTTP 401, or with an error whose `code` is 190, on a check and on a send alike | The check would call it `indeterminate` with the code `refused` (K8), so stored credentials stay verified; a send would not unverify either (K18), and the tenant's sends fail, each with its code in the log, until an owner enters credentials again |
| C3 | Reading a number the token cannot see is answered with a 4xx | It is then `indeterminate` with the code `refused` at a check (K8), and on entering it is answered `credentials-rejected` (K10). If the channel answered 5xx for it instead, an owner who mistyped an id would be told the channel is unavailable |
| C4 | Reading a number has no effect on it and is not charged | None known |
| C6 | **No longer assumed** (the maintainer's answer to decisions row 74 (g), 2026-12-24: only a 401 means refused). It was: a 4xx other than 408 and 429, on reading a number, is always about the token or the number. The Gate 4 review of the check recalled throttling answered with 400 or 403 | With K8 as it now is, a passing 400 or 403 unverifies nobody. What is lost: a token that the channel refuses at a check with a status other than 401 stays verified until a send is refused as the token's (K18), or, if the channel goes on refusing, until the daily check's six in a row alert the operator (K24, part two) |
| C5 | One app, the deployment's own, receives every tenant's webhooks, so one signing secret covers all of them (#220). The tenant's token is a token of the business's system user that the app may use | A deployment with an app per tenant would need the secret found by the number before the signature is checked, which the order of checks forbids. Not built |

None of this was tried against the real channel: v1.0 runs against the
stand-in, which is made to behave as assumed.

**Figures.** Every figure in this note that no requirement gives is the
agent's proposal, for the maintainer (decisions row 74): 5 seconds for a
check; 10 checks an hour for a tenant; 30 minutes before a check that
could not complete is tried again; a token of 20 to 4,096 characters; a
key's id of 1 to 16 characters and secret of at least 32 bytes; a hint
only for a token of 40 characters or more.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **The API makes the check itself when credentials are entered and when an owner asks for a check** (#178). It is the one outbound call the API makes, bounded by a 5-second limit and by K12's limit | An owner who has just typed a token must be told whether it works before the page lets them go on. A job would need the token stored before it is known to be good, which criterion 3 forbids ("verified … stored") |
| D2 | **The key** (question 4): `PSA_CREDENTIAL_KEYS`, read by the API, the worker and `ops`. The first key encrypts; any decrypts. Never in the database, a log or an error. Rotation is written in section 7 and not built | As proposed in the plan |
| D3 | **A tenant has at most one channel account** (the table gains `UNIQUE (tenant_id)`), **and its number may be changed by entering other credentials.** Conversations keep pointing at the account, so history stays with the tenant; a message waiting to be sent goes out from the new number | The table already has one account per tenant in every code path; a second number is not in v1.0's scope |
| D4 | **A number another tenant holds is refused only after the channel has accepted the credentials for it,** with its own code, `number-held`, and a notice to the operator (#95, #197) | Whoever holds a working token for a number controls that number: telling them it is in use here tells them nothing they could not learn by sending it a message. Anybody else gets `credentials-rejected` |
| D5 | **The business account identifier is stored and not checked.** Nothing uses it before templates (M5) | Checking it needs a second call and permission the token may not have. Said as a limit |
| D6 | **The operator's command connects a number with its credentials** (#293): `ops channel connect` takes the token from an environment variable it is told the name of, never from an argument, and stores it by the same function as the API, **as the application role inside the tenant** (as `ops profile load` works). Without a token it is refused | An argument is recorded and is visible to other processes. The demo and the end-to-end run need a tenant that answers without a browser |
| D7 | **A tenant whose account has no verified credentials is not answering,** in the worker's own test as well as in what the API shows. Accounts that exist when the migration runs have none. Section 6 says what each thing that connects a number today becomes | Section 9 of the state machines, as written since M1. No deployment has real tenants |
| D8 | **On entering, a check that cannot complete stores nothing** and answers 409 `channel-unavailable`, as the API's design has it. Criterion 6 ("the state does not change") is about credentials already stored | Storing a token nobody has verified would make "stored" mean less than "verified" |
| D9 | **Whoever is told is told when credentials stop being verified, whether or not the tenant was answering until then** (review D14). Section 9 says "on entering `not-answering` for this reason"; a tenant that also lacks a setting was not answering already, and its owner still has to learn that the token died. The text says what is true in both cases: "cannot send or receive" | A deviation from the letter of section 9, recorded in its "As built" row |
| D10 | **A result is written only if the credentials are still the ones it is about** (review D1). The account has a `credentials_id`, a random `uuid` (`gen_random_uuid()`) made new by every store, in the storing statement. Whatever checks or sends reads it **in the one statement that reads the token and the number**, and every write of a result names it: a result for credentials that have been replaced writes nothing and tells nobody. It is an identifier and not a count because a job's payload may hold identifiers only (narrow review N1), and the daily job and the notice must carry it | A send or a check is an HTTP call made with no transaction open; without this an old token's failure would unverify new, good credentials |

## 4. Rules

### The key and the stored value

| # | Rule |
| --- | --- |
| K1 | **What is encrypted:** the access token alone. AES-256-GCM, a fresh 96-bit nonce from the system's random source for each encryption. The key is derived from the secret with HKDF-SHA-256 (salt: the key's id; info: the fixed label `psa channel credentials v1`) and kept in the process, by key id; a decrypted token is never kept. **Authenticated with it:** the text `v1`, the key's id, the tenant's id and the account's id, each UUID as its 16 bytes, the two texts each preceded by its length in one byte. So a value copied to another row, or relabelled with another key or version, does not decrypt. The number is not part of it: an account keeps its id when its number changes |
| K2 | **What is stored:** `v1.<key id>.<nonce>.<ciphertext and tag>`, the last two in base64url with no padding. Read strictly: exactly four parts; `v1`; a key id of K3's form; a nonce of exactly 12 bytes; 17 to 4,112 bytes of ciphertext and tag; any other spelling, padding included, "does not parse". A value that does not parse, names a key that is not configured, or fails authentication is **unreadable**; the error says which of the three and holds no part of the value |
| K3 | **`PSA_CREDENTIAL_KEYS`:** pairs `id:secret` separated by commas. An id is 1 to 16 lower-case letters and digits. A secret is at least 32 characters of printable ASCII with no space and no comma (what base64 is written with; nothing that cannot be seen in a paste); it should be 32 random bytes in base64, and the process can check its length, not its randomness. An empty list, a short secret, a repeated id or a bad id stops the process at start, naming the variable and never a secret. In production (`PSA_ENV`, as every other such refusal) a secret that holds `local-only` stops it too. **The API, the worker and `ops` must be given the same list;** each says at start which key ids it holds, never a secret |
| K4 | **The account's id is made by the application** when it stores credentials for a tenant that has no account, so that it can be authenticated (K1) before the row exists |

### What is entered, and the check

| # | Rule |
| --- | --- |
| K5 | **The token as entered:** 20 to 4,096 characters of printable ASCII without spaces. **`phone_number_id` and `business_account_id`:** 5 to 20 digits, as `ops channel connect` takes a number's id today. Anything else is 422 naming the field; the token is never repeated |
| K6 | **The check:** `GET <base>/<version>/<phone number id>?fields=id` with the token as a bearer, 5 seconds, **redirects never followed** (as a send). Base and version are the deployment's; only the digits of the number's id come from a request. Made by the channel's adapter (`Channel.checkCredentials`), which gives one of three answers and a fixed code, never the channel's own words |
| K7 | **`ok`:** HTTP 200 and a JSON body whose `id` is the number's id as a string |
| K8 | **`rejected`:** HTTP 401 and no other status (decisions row 74 (g), answered 2026-12-24). Also, with no call made, a number's identifier or a token that could not be sent at all (`bad-sender`, `bad-credentials`): K5 refuses such values before a check, so only a damaged row reaches here. **`indeterminate`:** no answer in 5 seconds, a connection that fails, a redirect, 408, 429, any 5xx, a 200 whose body is not as K7 says, **and any other 4xx, with the code `refused`.** That one code is told apart where credentials are being entered (K10, and the operator's command): the channel answered and did not accept, so nothing is stored and the answer is 409 `credentials-rejected`, not `channel-unavailable`. For stored credentials it is `indeterminate` like the rest: `verified_at` is not touched. The body of such an answer is not read, so an error code 190 under a 400 is not seen at a check |
| K9 | **A send** tells one refusal apart from all others: HTTP 401, or an error whose `code` is 190, is `token-rejected`. Every other refusal keeps the code it has today (`not-authorised` for a 403 without 190, `meta-<code>` and so on) and says nothing about the credentials. The adapter for the real channel and the mock channel both change; the contract test holds both |

### Entering, checking, reading

| # | Rule |
| --- | --- |
| K10 | **Entering (`setChannelCredentials`):** the body is checked (K5: 422 does not count against the limit); then the limit (K12); then the check, with no transaction open. `ok`: K11. `rejected`, and `indeterminate` with the code `refused` (K8): 409 `credentials-rejected`. Any other `indeterminate`: 409 `channel-unavailable`. In both refusals nothing is stored and what was stored before is untouched |
| K11 | **Storing,** in one transaction whose first statement locks the tenant's row (`FOR NO KEY UPDATE`), so two owners saving at once go one after the other and the later wins. The tenant's account is changed, or made (K4), under a savepoint: number, business account, the encrypted token, the hint (K14), a new `credentials_id`, `verified_at` and `last_check_at` now, `last_check_result` `ok`. **If the unique index on the number refuses it** (the only way another tenant's number is met: no query reads another tenant's row), the savepoint is rolled back, a notice for the operator is queued (K19), **the transaction commits** (the refusal is its result, not an error thrown through it), and the answer is 409 `number-held`. Else one audit row (`channel.credentials-set`: the user, the number's id, whether the number changed; no token, no hint) |
| K12 | **The limit:** entering and asking for a check together, 10 in an hour for a tenant, counted in a row of a small table of the tenant's own, under the tenant's row lock, before the call is made. Over it: 429 with `Retry-After`, and no call. `ops` and the daily check are not counted. **One owner can use up the hour for another;** accepted, since both are owners of the one tenant |
| K13 | **Asking for a check (`checkChannel`):** the limit; the stored token, its `credentials_id` and the number are read in one statement and the token decrypted; the check is made with no transaction open; the result is written as K15. The answer is 200 with the channel's status as it then is, whose last result says `ok`, `rejected` or `indeterminate`. With no credentials stored: 409 `not-connected`. With a stored value that is unreadable: the status with last result `unreadable`, and nothing changed |
| K14 | **Reading (`getChannel`),** for anybody signed in: whether a number is connected, its id, the business account's id, whether the credentials are verified, when they were last checked and the last result, and a hint: the token's last four characters **if the token is 40 characters or longer, else none**. **No answer of any route, no log line, no audit row, no job and no error holds the token or its encrypted form** |
| K15 | **Writing a result** (from a check, K13 and part two): one transaction that first reads the account's row under a lock (`FOR NO KEY UPDATE`) **only if its `credentials_id` is the one that was checked** (D10); if it is not, nothing is written. So the write knows whether `verified_at` was set before. Every completed check writes `last_check_at` and `last_check_result`, `indeterminate` included. **`verified_at` is the state, and only `ok` and `rejected` touch it:** `ok` sets it if it was null; `rejected` empties it. A change of `verified_at` writes one audit row (`channel.verified`, `channel.unverified`, with what found it) and, when it was emptied, queues the notice (K19) in the same transaction. A result that changes nothing of `verified_at` writes no audit row |
| K16 | **What is missing** (`getTenant`, a save's answer, `ops tenant list`): `channel` when no number is connected, `channel-credentials` when one is and `verified_at` is null |

### Sending

| # | Rule |
| --- | --- |
| K17 | **The worker sends with the tenant's token,** read with its `credentials_id` and the number in the one statement that picks the message to send, and decrypted, as the application role in the tenant's scope. An account that is not verified sends nothing: the send fails as `credentials-unverified`. A value that is unreadable sends nothing: `credentials-unreadable`. **Neither changes the credentials or tells anybody** (review D7): an unreadable value is the deployment's fault, a key missing from a list |
| K18 | **`token-rejected` from a send** (K9, and nothing else) empties `verified_at`, in the transaction that records the failed send, as K15 writes a `rejected`, with the `credentials_id` the send read: one audit row, one notice. HTTP 429, 408 and 5xx are classed before this, as they are today: an error body that names code 190 under one of those changes nothing |
| K19 | **The notice** is a job of the tenant's own, which the application role may queue. A job's payload holds identifiers only, so the reason is the job's type: `channel-unverified`, carrying `accountId` and `credentialsId`, queued only in the transaction that changes `verified_at` from a time to null; and `channel-number-held`, carrying `tenantId`, queued by K11's refusal. **So "once" is the database's:** five sends failing together empty `verified_at` once. **The handler of `channel-unverified` first reads the account in the tenant's scope: if its `credentials_id` is not the notice's, or it is verified, it does nothing** (the owner has entered credentials since). Else it sends the tenant's email, if the tenant has a notification address the sender takes, and queues the operator's alert as the cross-tenant role, which alone may queue one. **The handler of `channel-number-held` queues the operator's alert and emails nobody.** Email is sent at least once: a handler that stops between the two is run again |
| K20 | **The emails** are fixed English text. The tenant's: the business's name, that the assistant cannot send or receive for it until its channel credentials are entered again, and where. The operator's alert gains two kinds, told apart by the key its payload holds, as the two kinds it has today are: `unverifiedTenantId` ("the channel refused this tenant's credentials") and `numberHeldTenantId` ("this tenant entered working credentials for a number another tenant holds"). Each is described from its payload alone, with the tenant's id and no name (`AlertSubject`, `alertSubject` and `alertEmail` each gain the kinds: a worker without them would send "an alert this version cannot describe" and lose the tenant's id); the cross-tenant role reads nothing of the credentials. Neither email holds a token, a number, or anything a customer wrote |
| K21 | **Messages while not verified:** the worker's test of "answering" is K16's query, so an inbound message is marked `received-while-not-answering` as since M3 and no model is called. **The fixed texts that are sent today even when a tenant is not answering (the emergency text, an opt-out's confirmation) are not sent either:** there is no token to send them with. They fail as `credentials-unverified` |
| K22 | **Verified again:** a later `ok` (an owner entering credentials, or a check) sets `verified_at`; nobody is emailed. Messages that arrived meanwhile are not answered |

**When a key is missing from one process's list,** the API and the
worker disagree for as long as that lasts: `verified_at` says answering,
the worker runs the turn, and the send fails as `credentials-unreadable`.
K3's start-up line and the failed sends' codes are how an operator sees
it. Nothing is unverified by it and no tenant is emailed.

## 5. Privileges, by role and column

`channel_accounts` after this unit's migration:

| Role | May |
| --- | --- |
| The application role, inside its tenant | Read every column of its own account. Insert its own account. Update `receiving_number_id`, `business_account_id`, `credentials_encrypted`, `token_hint`, `credentials_id`, `verified_at`, `last_check_at`, `last_check_result`, `indeterminate_run`, and no other column (never `id`, `tenant_id`, `channel`, `created_at`) |
| The cross-tenant role | Read `id`, `tenant_id`, `channel`, `receiving_number_id`, `created_at`: what routing a webhook needs. **Its table-wide right to read is taken away and given back by column,** so it cannot read `credentials_encrypted`, the hint or `credentials_id` (which is no secret, and travels in job payloads that role can read: it is left out of the grant only because routing does not need it). It no longer inserts an account: `ops channel connect` works as the application role (D6) |

The table itself keeps: one account for a tenant; a number unique across
tenants (as now); `verified_at` null unless credentials are stored; a `credentials_id`
whenever credentials are stored.

**What this widens** (review D5): everything that runs as the
application role in a tenant's scope (the worker's turn, a pack's tools,
every route) could now repoint that tenant's number or empty its
credentials. The role is shared by the API and the worker, so column
rights cannot tell them apart. The owner check is the API's. It is in
the threat table (H8).

Which role reads the encrypted value: always the application role in
the tenant's scope, for a send, a check and the daily job.

## 6. What connects a number today, and what it becomes

| Today | After part one |
| --- | --- |
| `PSA_WHATSAPP_ACCESS_TOKEN` in the worker's environment, `docker-compose.yml`, `.env.example`, the worker's config and `HandlerOptions.accessToken` | Gone from the worker. `.env.example` and Compose keep one demo token under a name that says so (`PSA_DEMO_ACCESS_TOKEN`), which only `tools/dev-setup.sh` reads, and gain `PSA_CREDENTIAL_KEYS` with a `local-only` key for the API, the worker and `ops` |
| `ops channel connect --tenant --channel --number-id`, as the cross-tenant role, no call to the channel | Also `--business-account-id` and `--token-env <name>`. Needs the application role's address, the keys, and the channel's base address and version, which `ops` now reads; it gains the channel's adapter. It makes the check (K6 to K8), stores as K11 and prints `verified`, or says which of `rejected`, `unavailable`, `number-held` and stores nothing. The record holds the number's id, never the token or the variable's value |
| `tools/dev-setup.sh` connects the demo number when it is not connected | Runs after the stand-in is up (Compose already orders it so), passes `--token-env PSA_DEMO_ACCESS_TOKEN`, and treats "this tenant already has this number, verified" as done. **The quickstart stays five commands:** nothing is added to what a person types |
| `seedTenant` (the tests' helper) inserts a `mock` account as the cross-tenant role | Inserts it with verified credentials for the mock channel's token, encrypted under a key the harness exports, as the application role. Tests that pass `accessToken` to the worker's handlers pass the harness's keys instead |
| `evals/src/run.ts` inserts a tenant and its account directly and sends with the one token | Stores credentials through the same database function as everything else |
| `tools/e2e.test.ts` uses the one token | Uses what `dev-setup` stored |
| About a dozen test files insert a bare account themselves (the worker's, the turn's, the disclosure's, outbound, sessions, inbound, profile, the API's, the operator's) | Go through one shared helper of the harness that stores verified credentials for the mock channel. The isolation test's list of grants changes with section 5 |

## 7. The key, and replacing it (written, not built)

To replace a key: add the new pair at the front of the list **of all
three processes** and start them again; from then on every save
encrypts with it, and the old one still decrypts. Values written before
stay under the old key until their owner enters credentials again or a
command rewrites them. **That command is not built.** Until it is, an
old key cannot be taken out of the list without making the accounts
still under it unreadable (K17): their sends fail, and nobody but the
operator, reading the logs, is told. A key that leaks therefore cannot
be fully retired in v1.0 without each affected owner entering their
token again: said here and in the threat model.

## 8. The stand-in

`mock-whatsapp` answers `GET /<version>/<number id>` as K7 and K8
assume: 200 with the `id` for its one token and any number (it knows
every number, as its sends do); 401 with code 190 for any other token;
and whatever a test has told it to answer next (`/mock/fail-next`, as
for sends), which is how a test gets a 404 for a number. What is
injected is one queue for sends and checks alike, whichever comes next;
it can be a status of 400 to 599 only, so a redirect or another id is
tested against a server of the test's own. The in-process mock channel does the same. Their sends
answer 401 with code 190 for a wrong token, as K9 expects.

## 9. Cases, part one

| Case | What it shows |
| --- | --- |
| E1 | **A fixed vector:** a given secret, key id, tenant id, account id, nonce and token give exactly one stored text, written in the test. A changed label, salt or order of the authenticated fields fails it |
| E2 | A value encrypted for one account decrypts for it and for no other tenant or account; a changed byte anywhere, the version or key id relabelled, a key that is not configured, padding, five parts, a short nonce: each is unreadable, the error says which kind and holds no part of the value |
| E3 | Two encryptions of one token differ; the second key in the list decrypts what it encrypted when it was first |
| E4 | A key list: empty, a short secret, a repeated id, a bad id, a secret with a space or a character that cannot be seen, a secret pasted where an id belongs, `local-only` in production: each stops the start, and the message holds no secret |
| E5 | The adapter's check: each row of K7 and K8 against a stubbed call, and over HTTP for ok, a wrong token, 404, 429, 503, a redirect and an answer that never ends; with a redirect (not followed, the token not sent on), a 403 without 190, a 404, a 408, a 429, a 500, a body that is not JSON, another id, and no answer in time. The token is in no error |
| E6 | The adapter's send: 401 (also with a body that is not JSON), a 400 with code 190 and a 403 with code 190 are `token-rejected`; a 403 without 190 is `not-authorised`; a 500 and a 429 whose body names 190 are what they are today; the mock channel agrees |
| E7 | Entering good credentials: the column does not hold the token, the account is verified, the audit row has the number's id and no token, `getChannel` shows the last four for a long token and no hint for one of 39 characters, the tenant with every setting is answering |
| E8 | Entering a token the channel rejects, and a number it answers 404 for: 409 `credentials-rejected`, nothing stored, credentials stored before still verified and still sending |
| E9 | Entering while the channel does not answer: 409 `channel-unavailable`, nothing stored |
| E10 | A number another tenant holds, with a working token: 409 `number-held`, the other tenant's account untouched, one `channel-number-held` notice queued and still there after the answer, no audit row; its handler queues the operator's alert and sends no email. With a token the channel rejects: 409 `credentials-rejected`, no notice |
| E11 | Changing to another number: the route follows it (`channel_routes`, #191), a message to the old number is unroutable, conversations stay, the `credentials_id` is another, a message that was waiting is sent from the new number |
| E12 | `checkChannel`: `ok` on unverified sets it verified with one audit row; `rejected` empties it, one audit row, one notice; `indeterminate` writes the time and the result and nothing else; `ok` twice writes one audit row; none stored: 409 `not-connected` |
| E13 | **A stale result** (D10), three ways: a check held open while new credentials are stored then answers `rejected`; a send held open likewise then answers 401; each leaves the new credentials verified and queues no notice. (The daily job's is F3) |
| E14 | The limit: the eleventh in an hour is 429 and the stand-in saw ten calls; a 422 was not counted; a second API process shares the count |
| E15 | `channel-credentials` is in what is missing, in `getTenant`, in a save's answer and in `ops tenant list`, for an account that is not verified |
| E16 | An agent reads the status and can neither enter nor check; another tenant's owner reaches only their own; no session, no forgery token |
| E17 | The worker sends with the tenant's token: two tenants with different tokens, each send carries its own. An account that is not verified: `credentials-unverified`, nothing reaches the stand-in, nothing changes. A value under a key the worker lacks: `credentials-unreadable`, the account still verified, no notice |
| E18 | A send answered 401: the account is unverified, one audit row, one notice; the tenant is not answering; the next inbound message is marked and no model is called. Five such sends racing in five transactions: one notice. A send answered 403 without 190, or 500: nothing changes |
| E19 | The notice's handler: the tenant's email and an operator's alert; a tenant with no notification address, or one the sender refuses: the operator's alone; run twice: two tenant emails at most, and that is said. Each kind of alert has its own subject line and names the tenant's id. The texts hold no token, no number, no customer's text. A tenant that already lacked a setting gets the same notice (D9). **A notice handled after new credentials were stored and verified does nothing** |
| E20 | Privileges: the cross-tenant role's `SELECT credentials_encrypted`, `token_hint` and `credentials_id` are refused, and its insert; the application role cannot change `channel`, `id` or `tenant_id`, nor another tenant's row; a second account for a tenant, `verified_at` without credentials and credentials without a `credentials_id` are refused by the table |
| E21 | `ops channel connect` with the token in a named variable: checked, stored, verified; the record and the output hold no token. Rejected, unavailable and held: each said, nothing stored. Without a token: refused |
| E22 | **The scan.** Across one run that enters, checks, is rejected, sends and is refused: the output of the API, the worker and `ops`, every problem body, every row of `audit_log`, `jobs` (payload and last error) and `operator_log` are searched for each token used, its base64 and its percent-encoded form, the bearer header's value, and the ciphertext part of each stored value. **A control:** a token planted in a log line on purpose is found by the same search |
| E23 | The migration: forward and back with rows; an account that existed is not verified afterwards; the way back destroys every stored token, and says so |

## 10. Part two: the daily check

| # | Rule |
| --- | --- |
| K23 | **One job for an account's current credentials** (`channel-check`), carrying `accountId` and `credentialsId`. It is queued for 24 hours later whenever credentials are stored. A job whose `credentialsId` is not the account's ends and queues nothing: storing again starts a new chain, and the old one dies at its next run |
| K24 | When it runs, the check is made with no transaction open and the result written as K15. `ok` or `rejected`: the next is queued for 24 hours later. `indeterminate`: for 30 minutes later (criterion 6, "within the hour"); **after six of those in a row, for 24 hours later, with an operator's alert (a third kind, `unreachableTenantId`, queued as the cross-tenant role, as K19's),** the run being counted in a column of the account, `indeterminate_run`, which K15's transaction raises on `indeterminate` and sets to zero on `ok`, `rejected` and a store, so a channel that never answers is not asked every half hour for ever (review D6) |
| K25 | A value that is unreadable: nothing changes, an operator's alert (a fourth kind, `unreadableTenantId`, queued as the cross-tenant role), and the next is queued for 24 hours later. The chain does not end on it |
| K26 | **Accounts that have no job** (none of their current credentials that waits or runs) when part two is first run (credentials stored under part one) are given one at the worker's start: the sweep goes tenant by tenant as the application role, which alone reads `verified_at` and `credentials_id`, and for each verified account whose tenant has no waiting `channel-check` (told by the job's type: that role cannot read a payload) it queues one |
| K27 | A job that fails for another reason (the database) is retried as any job is; a dead one alerts the operator as any dead job does, and K26 gives the account a job again at the next start |

| Case | What it shows |
| --- | --- |
| F1 | `ok` queues the next for 24 hours and writes the time; `rejected` unverifies, one notice, and queues for 24 hours; `indeterminate` changes only the time and result and queues for 30 minutes |
| F2 | Six `indeterminate` in a row: the seventh wait is 24 hours and one alert is queued; an `ok` resets the count |
| F3 | A job for credentials that have since been replaced: it writes nothing and queues nothing; the new credentials' own job is there |
| F4 | An unreadable value: nothing changes, one alert, the next in 24 hours |
| F5 | The start-up sweep: a verified account with no job gets one; one with a job gets no second; an unverified one gets none |
| F6 | Storing twice in a row leaves, after both old jobs have run, one chain |

**As built (part two), where it says more than the rules above:**

- **K24's alert is raised at the sixth result in a row that could not
  tell and at every one after it,** not once. The checks are then a day
  apart, so that is one alert a day for as long as the channel does not
  answer. It is so because the alert is queued by another role, after
  the result is written: were it raised only at the sixth, a run that
  failed between the two would be tried again as the seventh and the
  alert lost.
- **A refusal that is not a 401** (K8, `refused`) is one of those that
  could not tell: half an hour later, and the operator's alert from the
  sixth. The alert's words cover both: the channel did not answer, or
  answered with something other than yes or no.
- **The next check is not queued when one of the same credentials
  already waits.** A run that is tried again therefore does not start a
  second chain (K27). A job is about its credentials: their identifier
  is the job's `subject_id`, and a waiting job of credentials since
  replaced is not counted, here or by the sweep. (The first version
  counted any waiting check of the tenant; its Gate 4 review showed an
  order in which the current credentials then lost their chain: G1.) One
  way to lose the chain is left, and it needs a worker that is down for
  over half an hour: a run waiting to be tried again while the next
  check it queued has already run, which then ends dead. The next
  start's sweep gives the account its check back.
- **K25's alert is queued before the next check is,** so a run that
  fails between the two alerts twice and never queues twice.
- **K26's job is due at once,** not a day later: nothing says when such
  an account was last checked by anything but an owner. "No job" is no
  check of the account's current credentials that waits or runs. **If
  the sweep fails the worker starts all the same** and writes one
  `loop-error` line that names the job's type: every other job matters
  more, and the next start tries again.
- **An account whose channel this worker does not have** ends its check
  dead (`channel-unknown`), which alerts as any dead job does; the sweep
  gives it a job again at the next start, which ends the same way.
  **That is one dead job and one alert for each start of a worker,
  with no bound:** a worker that restarts in a loop alerts at each.
- **An unverified account keeps its chain** (K24: `rejected` queues the
  next a day later), and an `ok` verifies it again with an audit row
  whose `found` is `daily`. The sweep gives an unverified account
  nothing (F5): if its chain is lost, entering credentials starts one.
- **Not bounded, as H10 says:** the application role can queue
  `channel-check` jobs for its own tenant. Each that names the
  account's current credentials is one call to the channel and, from
  the sixth that cannot tell, one alert; decisions row 74 (i) is open.
  The same role can delete its tenant's waiting check, which ends the
  chain until the next start's sweep.

## 11. Threats

| # | Threat | Answer | Left |
| --- | --- | --- | --- |
| H1 | The database is read by somebody who should not (a backup, an injection) | The token is encrypted with a key that is not in the database, bound to its row | The last four characters of a long token are stored in the clear; the stored value's length gives the token's |
| H2 | The key leaks | Keys are listed, so a new one can be put first | An old key cannot be retired in v1.0 without owners entering tokens again (section 7) |
| H3 | A token is written to a log, an error or the operator's record | The route's parser, the function that encrypts, the adapter's two calls, `ops`' environment and the worker's send are the only code that holds a token, and none writes it; errors carry fixed codes; the command takes it from the environment; the scan (E22) | A proxy between the service and the channel sees it, as it sees every send |
| H4 | An owner's session is used to point the tenant at an attacker's number | Entering needs the owner's role and the forgery checks; it is in the audit log with the number's id | Nothing tells the other owners. The audit log cannot be read through the API yet |
| H5 | Somebody uses the check to try tokens, or to make the service call the channel in a loop | Only an owner, only for their own tenant, 10 an hour; only the digits of a number's id reach the address called | — |
| H6 | The one signing secret leaks (#220, C5): its holder can forge inbound messages for every tenant | Named as the model; the list of secrets lets it be replaced without a gap | One secret for all tenants is the design of a deployment with one app |
| H7 | A tenant enters a number that is another tenant's | D4 | The holder of a working token learns the number is in use here. Each such attempt is a notice to the operator, up to K12's ten an hour |
| H8 | Code that runs as the application role for a tenant repoints its number or empties its credentials | Column rights keep it from the account's identity and channel; the table keeps one account; the change is not possible for another tenant's row | The role is the API's and the worker's alike: a fault in a pack's tool could do what only an owner should (section 5). **The same code could set the tenant's own count of checks back** (K12): the limit is the code's, not the database's (Gate 4 of the table, G7) |
| H9 | A channel error that is not about the token stops a healthy tenant answering and emails people | At a send only 401 or code 190 counts (K9); at a check, only 401 (K8; decisions row 74 (g)); a stale result is dropped (D10) | **The other way round since that answer:** a token the channel refuses at a check with a status other than 401 stays verified until a send is refused as the token's (K18). A channel that answered 401 for a passing fault would still unverify. The unverifying emails the tenant and the operator; an owner's check or re-entry verifies again, and nobody is emailed for that |
| H10 | Code that runs as the application role queues notices of its own tenant, many times over | The alert names the job's own tenant, never the payload's; an account of another tenant is not found; a notice about credentials that are verified or replaced says nothing; the name in the email is one line of 60 characters at most | **Not bounded** (Gate 4 of the notices, G1): each `channel-number-held` job is one email to the operator, and each `channel-unverified` job that names the tenant's unverified credentials is one email to the tenant's notification address, which the same role can change and nobody confirms, and one alert. The same role can delete its own queued notice, so that nobody is emailed; the audit row stays. Accepted for now as H8 is: the role is the product's own code. To be decided with the daily check, which adds alerts of its own |

**As built, the notices (Gate 4, G4, G5, G7):** an email is sent at
least once and at most six times for one notice (a job's runs), not
"two at most" as E19 has it; an email that failed for good raises the
alert before the notice's job ends dead, so the operator then gets two
emails for it; the tenant's email says what must be entered and by
whom but names no page, because the dashboard has none for credentials
yet, and it is sent whether or not the dashboard's address is set.

**As built, the operator's command and the set-up script (Gate 4, G2,
G3, G7):** the command says when it replaced a tenant's number, and
refuses the names of this product's own secret settings as the token's
variable. `tools/dev-setup.sh` does not treat "already connected and
verified" as done, as section 6 has it: it checks and stores again at
every run, which needs the stand-in up and writes one audit row and two
rows of the operator's record each time.

**As built, K21 (Gate 4, G2):** an opt-out's confirmation was never
sent for a tenant that is not answering (US-C7, 6), so for a tenant
without verified credentials it is not queued at all; it does not "fail
as `credentials-unverified`". The emergency text is stored and fails so,
and the handover and the notice to staff are made all the same.

## 12. What this unit does not do

- No screen (U18).
- Nothing with templates or the business account's identifier (M5).
- No command that encrypts stored values again under a new key.
- The real channel is not called. Every statement in section 2 is an
  assumption until somebody runs it with a real number.
- Unanswered conversations are not listed on re-entering answering
  (U13).
- Notices for `number-held` are not gathered into one.

## 13. Other documents this unit changes

`api.md` (the error table gains `number-held` and `not-connected`;
`channel-unavailable` says nothing was stored when entering; "Channel
credentials"; what is missing); `openapi.yaml` (`ChannelStatus` gains
`verified`, `business_account_id` and `last_check_result` in place of
`last_error`; `ChannelCredentials` gains K5's lengths and patterns; the
enum of what is missing); `data-model.md` (`channel_accounts`: the new
columns, `UNIQUE (tenant_id)`, the checks, section 5's grants; the
limit's table); `state-machines.md`, section 9 (an "As built" row, with
D9); the threat model (T10, T11, and H8 and H9 as rows); the glossary's
fixed values (the figures, once the maintainer has agreed them);
`.env.example`, `docker-compose.yml` and the README where they name the
token; ADR 0011 (`channel connect` uses the tenant's role);
`decisions-needed.md` (row 74: the figures, D3, D4, D8 and D9).
