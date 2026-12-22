# M4 unit U9: channel credentials, and the tenant that stops answering

Issue #415. Stories: US-D6, criteria 3, 5 and 6. NFR-S5. State machines,
section 9. Decisions question 4 (the key). Carries #178, #220, #95, #197,
#191 and #293 as far as they concern credentials.

Written before the code and reviewed before it
(`docs/reviews/2026-12-22-design-m4-u9-channel-credentials.md`).

## 1. What changes

Until now one access token, from the worker's environment, sends for
every tenant, and a tenant is "connected" when an operator has named
its number. After this unit:

- each tenant has its own credentials for its number, entered by its
  owner (or by the operator's command), checked with the channel before
  they are stored, stored encrypted, and never given back;
- the worker sends with the tenant's own token;
- a tenant answers only while its credentials are verified;
- the credentials are checked once a day, and a send that the channel
  refuses as unauthorised makes them unverified at once;
- when a tenant stops answering for that reason, its notification
  address and the operator are each emailed, once.

The code is built in two parts, each its own pull request: **part one**
stores and checks (sections 3 to 7); **part two** is the daily check,
the refused send and the emails (sections 8 and 9).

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
| C1 | Reading a number by its identifier with a token succeeds only when that token may act for that number | A token for another business's number would pass the check and fail at the first send, which then makes it unverified (rule K14) |
| C2 | A token that is not valid, has expired or was revoked is answered with HTTP 401, or with an error whose `code` is 190 | The check would call such a token "cannot tell" for ever and the tenant would keep answering with sends that fail; K14 still catches it at a send |
| C3 | A number the token cannot see is answered 400 or 404 with an error of code 100 or with `error_subcode` 33 | Treated as "cannot tell", not as rejected: see K8 |
| C4 | Reading a number has no effect on it and is not charged | None known |
| C5 | One app, the deployment's own, receives every tenant's webhooks, so one signing secret covers all of them (#220). The tenant's token is a token of the business's system user that the app may use | A deployment with an app per tenant would need the secret found by the number before the signature is checked, which the order of checks forbids. Not built |

None of this was tried against the real channel: v1.0 runs against the
stand-in, which is made to behave as assumed.

## 3. Decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | **The API makes the check itself when credentials are entered and when an owner asks for a check** (#178). It is the one outbound call the API makes, bounded by a 5-second limit and by a limit of 10 an hour for a tenant | An owner who has just typed a token must be told whether it works before the page lets them go on. A job would need the token stored before it is known to be good, which criterion 3 forbids ("verified … stored") |
| D2 | **The key** (question 4): `PSA_CREDENTIAL_KEYS`, a list of `id:secret` pairs, read by the API, the worker and `ops`. The first encrypts; any decrypts. Never in the database, a log or an error. Rotation is written in section 6 and not built | As proposed in the plan |
| D3 | **A tenant has at most one channel account, and its number may be changed by entering other credentials.** Conversations keep pointing at the account, so history stays with the tenant | The table already has one account per tenant in every code path; a second number is not in v1.0's scope |
| D4 | **A number another tenant holds is refused only after the channel has accepted the credentials for it,** with its own code, `number-held`, and an alert to the operator (#95, #197) | Whoever holds a working token for a number controls that number: telling them it is in use here tells them nothing they could not learn by sending it a message. Anybody else gets `credentials-rejected`, the same as for a wrong token |
| D5 | **The business account identifier is stored and not checked.** Nothing uses it before templates (M5) | Checking it needs a second call and permission the token may not have. Said as a limit |
| D6 | **The operator's command connects a number with its credentials** (#293): `ops channel connect` takes the token from an environment variable it is told the name of, never from an argument, and stores it by the same function as the API. Without a token it is refused | An argument is recorded and is visible to other processes. The demo and the end-to-end run need a tenant that answers without a browser |
| D7 | **A tenant whose account has no verified credentials is not answering,** in the worker's own test as well as in what the API shows. Accounts that exist when the migration runs have none | Section 9 of the state machines, as written since M1. No deployment has real tenants: the demo and the tests are connected again by their own scripts |
| D8 | **On entering, a check that cannot complete stores nothing** and answers 503 `channel-unavailable`. Criterion 6 ("the state does not change") is about credentials already stored | Storing a token nobody has verified would make "stored" mean less than "verified" |

## 4. Rules, part one

| # | Rule |
| --- | --- |
| K1 | **What is encrypted:** the access token alone. AES-256-GCM, a fresh 96-bit nonce from the system's random source for each encryption, the key derived from the secret with HKDF-SHA-256 (salt: the key's id; info: a fixed label). The tenant's id and the account's id are authenticated with it, so a value copied to another row does not decrypt |
| K2 | **What is stored:** `v1.<key id>.<nonce>.<ciphertext and tag>`, the last two in base64url. A value that does not parse, names a key that is not configured, or fails authentication is "cannot be read": the account is treated as unverified, nothing is sent with it, and the error says which of the three without any part of the value |
| K3 | **A key:** an id of 1 to 16 lower-case letters and digits, and a secret of at least 32 bytes. Fewer, a repeated id or an empty list stops the process at start, naming the variable and never the secret. A secret that holds the words `local-only` is refused when `NODE_ENV` is `production` |
| K4 | **The token as entered:** 20 to 4,096 characters of printable ASCII without spaces. Anything else is 422, and the token is not repeated |
| K5 | **`phone_number_id` and `business_account_id`:** 1 to 32 digits, as `ops channel connect` takes a number's id today |
| K6 | **The check:** `GET <base>/<version>/<phone number id>?fields=id` with the token as a bearer, 5 seconds. Made by the channel's adapter (`Channel.checkCredentials`), which gives one of three answers and a fixed code, never the channel's own words |
| K7 | **`ok`:** HTTP 200 and a body whose `id` is the number's id |
| K8 | **`rejected`:** HTTP 401; or HTTP 400 or 403 with an error of code 190. **Everything else is `indeterminate`:** no answer in time, a connection that fails, 429, any 5xx, a body that is not what was expected, and a number the token cannot see (C3). Only what the channel itself says is an authentication failure counts as one |
| K9 | **Entering (`setChannelCredentials`):** the body is checked (K4, K5); then the limit (K12); then the check. `ok`: K10. `rejected`: 409 `credentials-rejected`, nothing stored, what was stored before is untouched. `indeterminate`: 503 `channel-unavailable`, the same |
| K10 | **Storing,** in one transaction whose first statement locks the tenant's row (`FOR NO KEY UPDATE`): if another tenant's account has the number, 409 `number-held` and an operator's alert is queued; else the tenant's account is made or changed: number, business account, the encrypted token, the token's last four characters, `verified_at` and `last_check_at` now, `last_check_result` `ok`; one audit row |
| K11 | **Asking for a check (`checkChannel`):** the limit, then the stored token is decrypted and checked. `ok` or `rejected` is written as in K15; `indeterminate` changes nothing (criterion 6). The answer is the channel's status as it then is. With no credentials stored: 409 `not-connected` |
| K12 | **The limit:** entering and asking for a check together, 10 in an hour for a tenant, counted before the call is made; over it, 429 with `Retry-After`. It is in the database, so two API processes share it |
| K13 | **Reading (`getChannel`),** for anybody signed in: whether a number is connected, its id, the business account's id, the token's last four characters, whether the credentials are verified, when they were last checked and the last result. **No answer of any route, no log line, no audit row and no error holds the token or its encrypted form** |
| K14 | **Sending:** the worker decrypts the tenant's token for each send. If it cannot be read (K2), or the account is not verified, nothing is sent and the send fails as `not-authorised` does today. (What a refused send does to the credentials is K17, part two) |
| K15 | **`verified` is one fact:** `verified_at` is not null. A check that says `ok` sets it if it was null; `rejected` empties it. Each of the two changes writes one audit row; a check that changes nothing writes none |
| K16 | **What is missing** (`getTenant`, a save's answer, `ops tenant list`): `channel` when no number is connected, `channel-credentials` when one is and its credentials are not verified. The worker's own test of "answering" is the same query |

**Privileges.** The application role, inside its tenant, may insert and
update its own account's row (today it may only read it). The
cross-tenant role keeps what it has and gains no column of the
credentials: it cannot read `credentials_encrypted`. The check that a
number is another tenant's is the unique index's own refusal, not a
read of the other tenant's row.

## 5. The stand-in

`mock-whatsapp` answers `GET /<version>/<number id>` as K7 and K8
assume: 200 with the `id` for its one token and a number it knows; 401
with code 190 for any other token; and whatever a test has told it to
answer next (`/mock/fail-next`, as for sends). The in-process mock
channel does the same. The demo's token stays the one in
`.env.example`.

## 6. The key, and replacing it (written, not built)

To replace a key: add the new pair at the front of the list and start
the processes again; from then on every save encrypts with it, and the
old one still decrypts. Values written before stay under the old key
until their owner enters credentials again or a command rewrites them.
**That command is not built.** Until it is, an old key cannot be taken
out of the list without making the tenants still under it stop
answering (K2), which the daily check would then report as it reports
any credentials that cannot be used. A key that leaks therefore cannot
be fully retired in v1.0 without each affected owner entering their
token again: said here and in the threat model.

## 7. Cases, part one

| Case | What it shows |
| --- | --- |
| E1 | A value encrypted for one account decrypts for it and for no other tenant or account; a changed byte anywhere, a key that is not configured and a value that does not parse are each "cannot be read", with no part of the value in the error |
| E2 | Two encryptions of one token differ; the second key in the list decrypts what it encrypted when it was first |
| E3 | A key list: empty, a short secret, a repeated id, a bad id, `local-only` in production: each stops the start, and the message holds no secret |
| E4 | The adapter's check: each row of K7 and K8 against a stand-in server, the timeout included; the token is in no error and no log line |
| E5 | Entering good credentials: stored encrypted (the column does not hold the token), verified, the audit row has no token, `getChannel` shows the last four and never more, the tenant with every setting is answering |
| E6 | Entering a token the channel rejects: 409, nothing stored, and credentials stored before still work |
| E7 | Entering while the channel does not answer: 503, nothing stored |
| E8 | A number another tenant holds, with a working token: 409 `number-held`, the other tenant's account untouched, one alert queued. With a token the channel rejects: 409 `credentials-rejected`, no alert |
| E9 | Changing to another number: the route follows it (`channel_routes`, #191), a message to the old number is unroutable, conversations stay |
| E10 | `checkChannel`: `ok` on unverified sets it verified with an audit row; `rejected` empties it; `indeterminate` changes nothing; twice `ok` writes one row |
| E11 | The limit: the eleventh in an hour is 429 before any call is made |
| E12 | An agent reads the status and can neither enter nor check; another tenant's owner reaches only their own |
| E13 | The worker sends with the tenant's token: two tenants with different tokens, each send carries its own; an account that is not verified, or whose value cannot be read, sends nothing |
| E14 | `ops channel connect` with the token in a named variable: checked, stored, the record and the output hold no token; without one: refused |
| E15 | The log scan: across a run that enters, checks, rejects and sends, no line of the API or the worker holds a token or an encrypted value |
| E16 | The migration: its way back and forward with rows; an account that existed is not verified afterwards |

## 8. Rules, part two

| # | Rule |
| --- | --- |
| K17 | **A send the channel refuses as unauthorised** (`not-authorised` from the adapter) empties `verified_at`, in the transaction that records the failed send, with `last_check_result` `rejected` |
| K18 | **Entering not-answering for this reason:** only the statement that changes `verified_at` from a time to null queues the two emails, in its own transaction: one to the tenant's notification address, if it has one, and one operator's alert. A tenant already unverified queues none. So "once" is the database's, however many sends or checks fail together |
| K19 | **The emails** are fixed English text with the tenant's name and id (the operator's) or name (the tenant's), and what to do. No token, no number, no customer's text |
| K20 | **The daily check** is one job for an account, queued when credentials are stored (replacing any that waits) for 24 hours later. When it runs: `ok` or `rejected` is written as K15 (and K18), and the next is queued for 24 hours later; `indeterminate` changes nothing and the next is queued for 30 minutes later (criterion 6: "within the hour"). An account with no credentials has no job |
| K21 | A job that fails for another reason (the database, a value that cannot be read) is retried as any job is, and a dead one alerts the operator as any dead job does |
| K22 | **Verified again:** a later `ok` (an owner entering credentials, or asking for a check) sets `verified_at`; nobody is emailed. Messages that arrived meanwhile are marked as they have been since M3 and are not answered |

## 9. Cases, part two

| Case | What it shows |
| --- | --- |
| F1 | A send refused as unauthorised: the account is unverified, the tenant is not answering, two emails are queued, the next inbound message is marked `received-while-not-answering` |
| F2 | Five sends refused at once for one tenant: two emails, not ten |
| F3 | A send that fails for another reason (a 500, a timeout) changes nothing |
| F4 | The daily job: `ok` queues the next for 24 hours; `rejected` unverifies and emails once; `indeterminate` changes nothing and queues for 30 minutes |
| F5 | Entering credentials replaces the waiting job: one job for an account at any time |
| F6 | A tenant with no notification address: the operator alone is emailed |
| F7 | Neither email holds the token, the number or anything a customer wrote |

## 10. Threats

| # | Threat | Answer | Left |
| --- | --- | --- | --- |
| H1 | The database is read by somebody who should not (a backup, an injection) | The token is encrypted with a key that is not in the database, bound to its row | The last four characters are stored in the clear |
| H2 | The key leaks | Keys are listed, so a new one can be put first | An old key cannot be retired in v1.0 without owners entering tokens again (section 6) |
| H3 | A token is written to a log, an error or the operator's record | Nothing takes the token but the function that encrypts and the adapter's call; errors carry fixed codes; the command takes it from the environment; a scan (E15) | A proxy between the service and the channel sees it, as it sees every send |
| H4 | An owner's session is used to point the tenant at an attacker's number | Entering needs the owner's role and the forgery checks; it is in the audit log | Nothing tells the other owners. The audit log cannot be read through the API yet |
| H5 | Somebody uses the check as a way to try tokens, or to make the service call the channel in a loop | Only an owner, only for their own tenant, 10 an hour; the address called is the deployment's, never from the request | — |
| H6 | The one signing secret leaks (#220, C5): its holder can forge inbound messages for every tenant | Named as the model; the list of secrets lets it be replaced without a gap | One secret for all tenants is the design of a deployment with one app |
| H7 | A tenant enters a number that is another tenant's | D4 | The holder of a working token learns the number is in use here |

## 11. What this unit does not do

- No screen (U18).
- Nothing with templates or the business account's identifier (M5).
- No command that encrypts stored values again under a new key.
- The real channel is not called. Every statement in section 2 is an
  assumption until somebody runs it with a real number.
- Unanswered conversations are not listed on re-entering answering
  (U13).
