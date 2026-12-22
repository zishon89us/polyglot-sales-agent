# Design review: M4 unit U9, channel credentials (the report, the answers, and the narrow review)

Two reports of independent reviewers (subagents that did not write the
note, each working in a copy with no network), saved as they were handed
back, with the author's response to each. The first reviewed the note
as first written; the note was then rewritten; the second checked only
the four High findings.

---


- **Date:** 2026-12-22
- **Under review:** `docs/design/notes/m4-u9-channel-credentials.md` (181 lines, read in full), in the copy at `/tmp/review-u9d`.
- **Read:** `user-stories.md` US-D6 and US-C1; `nfr.md` NFR-S5; glossary "Answering", "Operator"; `state-machines.md` section 9; `api.md` error table (lines 80-106), role section, "Channel credentials" (370-381); `openapi.yaml` lines 440-530 and 2609-2652, response `Busy` (2270); `data-model.md` `channel_accounts` (84-91); threat model rows found by "credential" (T10, T11, T40, F2); plan rows for U9 and question 4; `packages/channel/src/index.ts` (SendFrom, SendResult, Channel); `packages/channel-whatsapp/src/send.ts` 126-203; `packages/channel-mock/src/index.ts` 232-246; `apps/worker/src/handlers.ts` 100-260, `config.ts` (grep); migrations `0001` (tables, trigger, grants), `0002` (jobs policies, 55-73), `0022` (`source_limits`); `packages/db/src/settings.ts` 26-86, `jobs.ts` (signatures, 110-114, 335-384), `operator.ts` 120-134, `outbound.ts` 1585-1600; `apps/worker/src/email.ts` 140-230; `apps/ops/src/commands.ts` (channel connect); `apps/api/src/guard.ts` (grep); `tools/dev-setup.sh` 40-68; greps of `tools/e2e.test.ts`, `evals/src/run.ts`, `docker-compose.yml`, `.env.example`, `packages/db/test/harness.ts` 182-190.
- **NOT checked:** the two Meta pages the note cites (no network), so C1-C5 and every statement here about what the Graph API answers is unverified; `apps/api/src/tenant.ts`; `packages/db/src/handover.ts` (a grep for "answering" found nothing there; the answering query I read is in `settings.ts` and `profile.ts`); `apps/mock-whatsapp/src/server.ts` beyond a grep; threat model T1 and T3 by number; the `missing` enum in `openapi.yaml` (lines 2469, 2593); the glossary's fixed-values table; `inbound.ts` routing in detail. Nothing was run and nothing was changed.

## Findings

### D1 — High — No rule stops a stale result from unverifying new credentials (K11, K17, K20)
A result is written to the account without checking that the credentials are still the ones that were checked.
- **K17:** a send with the old token is refused after an owner has stored a new token. K17 empties `verified_at` of the new, good credentials and K18 emails two people. The worker reads the number and token at send time (`packages/db/src/outbound.ts:1595`), and the HTTP call is outside any transaction.
- **K11:** an owner's check that started before a co-owner's save writes `rejected` over the new credentials.
- **K20:** a daily job claimed before a save does the same. `cancelJobs`/`replaceJob` remove only queued jobs (policy `tenant_cancel`, `0002_jobs_and_lease.up.sql:65`).

**Change:** add a rule: "a result applies only if the credentials are still the ones that were checked". Give the row a `credentials_version` that every store increments (or compare the stored value). Every write of K11, K15, K17 and K20 carries `WHERE … AND credentials_version = $checked`; a result that misses writes nothing and queues no email. Add a case for each of the three paths.

### D2 — High — `not-authorised` from a send is wider than K8's "rejected" in one direction and narrower in the other (K17 against K8)
`packages/channel-whatsapp/src/send.ts:193-195` maps **every** 401 and **every** 403 to `not-authorised` without reading the error code. Anything else with a code becomes `meta-<code>` (196-202).
- **Wider:** a 403 without code 190 on a send unverifies the tenant and emails two people (K17, K18). (Guess: the Graph API uses 403 for permission and policy errors.) K8 calls the same answer `indeterminate` at a check, so the owner's check then says `ok`, the tenant is verified again, the next send gets 403, and it is emailed again. K18's "once" is per transition, so this repeats with no bound.
- **Narrower:** a revoked token answered 400 with code 190 (K8 allows for it) is `meta-190` on a send, so K17 never fires. C2's fallback ("still catches it at a send") does not hold for that case.

**Change:** one classification for both calls. The adapter reports "authentication failure" only for 401 or code 190, under a new distinct code, and K17 keys on that code alone. The note must list the change to `send.ts`, the mock channel (`packages/channel-mock/src/index.ts:243`) and the contract test. Add a case: a send answered 403 without 190 changes nothing.

### D3 — High — The application role cannot queue an operator's alert (K10, K17, K18)
`0002_jobs_and_lease.up.sql:60-62`: the insert policy for `psa_app` refuses `type = 'operator-alert'` ("no tenant's code may queue one"). K10 queues the alert in the API's tenant transaction. K17/K18 queue it in the worker's send transaction, which runs as the application role (`handlers.ts` uses `options.app`). Both are refused as written.

Also:
- `alertSubject` (`packages/db/src/jobs.ts:336-382`) knows two kinds. A third is emailed as "an alert this version cannot describe" (`email.ts:215-218`).
- `alertEmail` is documented as "No tenant's name" (`email.ts:187-188`); K19 puts the name in the operator's email.
- If the alert is queued by the cross-tenant role in a second transaction, "once is the database's" (K18) no longer follows from one statement.

**Change:** decide and write one of:
- (a) a new tenant-scoped job type the application role may queue in the same transaction (for example `credentials-unverified`), whose handler sends both emails or queues the alert as the cross-tenant role; or
- (b) a trigger or a `SECURITY DEFINER` function.

Say which role, which job type, the payload (identifiers only), the new `AlertSubject` kind, and whether the name appears in the operator's email. K10's alert is in part one, so this decision is needed for part one.

### D4 — High — The privileges paragraph contradicts D6 and the migration as it stands
- **"It cannot read `credentials_encrypted`" is false unless the migration changes the grant.** `0001_core_tables.up.sql:176` gives `psa_cross` table-level SELECT on `channel_accounts`, which covers columns added later. The migration must revoke it and grant SELECT by column. The note does not say so, and E16 does not test it.
- **"The cross-tenant role keeps what it has" conflicts with D6.** `ops channel connect` runs as the cross-tenant role (`packages/db/src/operator.ts:120-134`) and must now write the encrypted token, last four, `verified_at` and the audit row. It must also UPDATE when the tenant already has an account; the role has only SELECT and INSERT today.
- **"By the same function as the API" needs a decision.** The API's function runs as the application role inside the tenant with the tenant's row lock. Either `ops` enters the tenant's scope as the application role, or the cross-tenant role gets column INSERT/UPDATE (write without read is possible).
- **`ops tenant list` (K16) needs `verified_at` readable by the cross-tenant role.**
- **Who reads the encrypted column is not stated.** Worker send, API check and daily job (a job with a tenant) all read as the application role. That agrees with T11 ("read inside the tenant's transaction") but the note should say it.

**Change:** write the exact grants per role and column, and add a case: the cross-tenant role's `SELECT credentials_encrypted` is refused.

### D5 — Medium — Widening the application role is not acknowledged as a risk
With INSERT/UPDATE on its own row, everything that runs as `psa_app` in a tenant's scope (the worker's turn, a pack's tools, every API route) can repoint the tenant's number, blank its credentials or set `verified_at`. Column privileges cannot separate the API from the worker because they share the role, and the worker needs UPDATE of `verified_at` (K17).

**Change:**
- Grant UPDATE only on the named columns: never `tenant_id`, `id`, `channel`, `created_at`.
- Add a CHECK that `verified_at` is null when `credentials_encrypted` is null.
- Add `UNIQUE (tenant_id)` for D3. Today nothing but code keeps one account per tenant (`0001:25-32`), and the present `connectChannel` takes no lock.
- State the accepted residue in section 10 and the threat model.

### D6 — Medium — A number the token cannot see is "channel unavailable" for ever (K8, C3, K9, K20)
- **On entering:** an owner who mistypes the number id gets 503 `channel-unavailable` every time. That is wrong information, and each attempt spends one of the 10 an hour (K12).
- **For stored credentials:** a number removed from the business is polled every 30 minutes for ever (K20). There is no back-off, no cap and no alert, and the tenant shows "answering" while sends fail.

Criterion 6 and section 9 define the indeterminate class as "timeout, channel unavailable". A definite 400/404 from the channel is neither.

**Change:**
- On entering, any definite 4xx other than 429 is a refusal: 409, nothing stored. This is safe because nothing is stored either way. Use `credentials-rejected`, or a separate `number-not-found` if D4's reasoning allows it.
- For stored credentials, keep "no change" if wanted, but cap the half-hourly retries. After N, go back to daily and alert the operator.
- State the owner's experience.

### D7 — Medium — K14's own refusal and K2's "cannot be read" are not kept apart from K17, and the API and worker can disagree about "answering"
- K14 says the local refusal "fails as `not-authorised` does today". K17 fires on `not-authorised`. Unless the local refusal has its own code, a key missing from the worker's list (an operator's mistake) unverifies every tenant under that key and emails them all.
- K16 says the worker's test of answering "is the same query" (`verified_at` not null). SQL cannot know that a value is unreadable. So with a missing key the API shows the tenant as answering, the worker runs the model turn and spends tokens, and the send is refused locally. K2's "treated as unverified" is therefore not true of K16.
- K21 retries an unreadable value until the job is dead. A dead job is not queued again, so that account's daily check chain ends for good.

**Change:**
- Give local refusals distinct codes (`credentials-unverified`, `credentials-unreadable`) that K17 ignores.
- Say what the turn does before the model call when the value is unreadable.
- Say that an unreadable value never changes `verified_at`.
- In K20, an unreadable value queues the next check instead of dying, or the chain is restarted on the next store or by a sweep.

### D8 — Medium — What `indeterminate` writes is contradictory, and an owner cannot see that their check did not complete (K11, K13, K15, K20)
`data-model.md:91` lists `indeterminate` as a value of `last_check_result`. K11 and K20 say `indeterminate` "changes nothing". K13 shows "when last checked and the last result". K11 answers 200 with the unchanged status, so the page cannot say "the channel did not answer".

**Change:** say that "state" means `verified_at`. Then either `last_check_at`/`last_check_result` are written for every result (including `ok` on an already verified account, which K15 leaves unclear), or `checkChannel` answers 503 for `indeterminate`. Fix the data model to match.

### D9 — Medium — `channel-unavailable` is 409 in api.md and 503 in the note
- `api.md:101` has 409 `channel-unavailable`. D8 and K9 say 503.
- `openapi.yaml` lists 503 for both operations, but as response `Busy`, whose description names only `busy` and `unavailable` (2270-2281).
- `number-held` and `not-connected` are in no table.
- `checkChannel` lists 409 (good, for `not-connected`). `setChannelCredentials` lists 409, 422, 429, 503 (good).

**Change:** choose one status. If 503, say whether `Retry-After` is sent and whether anything that counts 5xx is affected. Update the places listed at the end.

### D10 — Medium — `ChannelStatus` and `ChannelCredentials` do not match K13, K4, K5
- `ChannelStatus` (`openapi.yaml:2624-2652`) has `connected`, `phone_number_id`, `token_hint`, `last_checked_at`, `last_error`. K13 also needs `verified` and `business_account_id`, and a "last result" where the schema has `last_error`.
- `ChannelCredentials` has no lengths or patterns for K4 and K5.
- There is no `channel` field. K10 does not say which `channel` value a new row gets, or how the API chooses the adapter for a `mock` account.
- K5 says "as `ops channel connect` takes a number's id today". It does not: ops takes 5 to 20 digits (`apps/ops/src/commands.ts:456`); 1 to 32 is `send.ts:137`.
- `getChannel` with `x-role: agent` agrees with K13.

### D11 — Medium — D7's blast radius is one sentence
"The demo and the tests are connected again by their own scripts" does not say what each of these becomes:

| Place | What the note must decide |
| --- | --- |
| `tools/dev-setup.sh:58-67` | The command now needs a token variable, `PSA_CREDENTIAL_KEYS`, and the stand-in running when it is called. Its "already connected (23505)" branch changes meaning |
| `apps/ops` | Reads neither `PSA_WHATSAPP_BASE_URL` nor `PSA_WHATSAPP_API_VERSION` today (no match in `apps/ops/src`), has no adapter, and `CHANNELS` is `whatsapp` only. It also needs a `--business-account-id` (D5) or a statement that it is optional |
| `packages/db/test/harness.ts:182-190` (`seedTenant`) | Inserts an unverified `mock` account with a non-digit id (`mock-number-<label>`) as the cross-tenant role. Under D7/K14 every existing worker test stops sending unless it stores verified credentials, with which key and which role |
| `evals/src/run.ts:258` | Inserts the row directly. `evals/src/run.ts:317` and `evals/src/score.ts:91` use the one token |
| `tools/e2e.test.ts:90,96` | Uses the one token |
| `docker-compose.yml:26`, `.env.example:52` | `PSA_WHATSAPP_ACCESS_TOKEN` to be removed; `PSA_CREDENTIAL_KEYS` to be added for api, worker and ops, with a `local-only` demo key |
| `apps/worker/src/config.ts:29,89,174`, `main.ts:164`, `HandlerOptions.accessToken` (`handlers.ts:108-113`) | Removed, or kept and ignored |
| The roughly 15 tests passing `accessToken: MOCK_ACCESS_TOKEN` | Not mentioned |

Add a table "what connects a number today → what it becomes", and a statement that the quickstart stays within five commands (AGENTS.md:526), i.e. `dev-setup` does it all.

### D12 — Medium — The part split has two unowned gaps
- **The first daily job.** Credentials stored after part one merges and before part two have no job; K20 queues only "when credentials are stored". Part two needs a backfill (migration or start-up sweep) for every verified account. Not said.
- **The interval between merges.** A revoked token leaves the tenant "answering" with every send failing and nobody told, because K17 is part two. C1 and C2's "If it is wrong" column cites K14 where K17 is meant. Say that this is accepted for the interval, or move K17 without the emails into part one.
- K10's operator alert (part one) depends on D3's decision and on email text that K19 places in part two.
- `replaceJob` does not guarantee "one job for an account at any time" (F5). Its own comment says two replacements can leave two (`packages/db/src/jobs.ts:110-114`), and a job that is running is not replaced, so it queues a second chain. Make the job carry `credentials_version` (D1) and end without re-queuing when it is stale.

### D13 — Medium — K12 does not say where the count lives
- `source_limits` (`0022_sign_in.up.sql:75-89`) is keyed `(kind, source bytea(32))`, its `kind` CHECK admits only `sign-in` and `reset-request`, it has no tenant, and it is granted to `psa_cross` only. Using it needs a new kind, a 32-byte key derived from the tenant id, and the cross-tenant role in this route. Otherwise a new tenant-scoped table is needed. Decide.
- Counting before the call means one owner, or one stolen owner session, can lock a co-owner out of fixing credentials for an hour. The 503s of D6 count too. Say that this is accepted, or count per user as well as per tenant.
- Not stated: whether `ops channel connect` and the daily job are exempt (they should be), and whether a 422 counts (K9's order says no; say so).

### D14 — Medium — K18 against "entering not-answering for this reason"
K18 emails on the change of `verified_at` from a time to null, whatever else is missing. A tenant already not answering because a setting is missing is not "entering not-answering" (section 9; US-C1 criterion 8, "stops answering"), yet both emails are sent.

That is probably the better behaviour, since the owner must learn the token died. But it is a deviation that the note does not state, and the fixed text (K19) must not say "has stopped answering" when it had not been answering.

**Change:** record it as a decision, with wording that fits both cases and a case for it.

Also:
- K17 says the change is made "in the transaction that records the failed send"; K18 says "in its own transaction". Say which.
- "Once" is once queued. `sendOnce` is at-least-once (`apps/worker/src/email.ts:147-152`). Say so.

### D15 — Medium — Cryptography: sound in outline, under-specified in six places (K1-K3, section 6)
AES-256-GCM with a random 96-bit nonce, a per-key HKDF-SHA-256 derivation and row-binding AAD is appropriate. The nonce-reuse bound (about 2^32 encryptions per key) is far from reachable. Decrypting per send costs microseconds; cache the derived key per key id, never the token. Tag comparison in the platform's GCM is not a timing concern. Missing:
1. **The account's id at first insert.** The AAD needs it before encrypting, but the id is the database's default (`0001:26`). Say that the application generates the UUID, or that the row is inserted and then updated in the same transaction.
2. **The secret's encoding and the list's syntax.** "At least 32 bytes" of what: base64, hex, text? Thirty-two typed characters are not 256 bits. Require a decoded length of at least 32 bytes in a stated encoding. State the separators, and that `:` and the list separator cannot occur in a secret.
3. **The AAD's exact bytes.** State the fixed-length encoding of the two UUIDs. Include `v1` and the key id: the key id is bound implicitly through the HKDF salt, but the version is not authenticated at all. That is harmless with one version and a downgrade lever once a `v2` exists.
4. **Parsing strictness.** Exactly four parts; key id matching K3's pattern; a 12-byte nonce; ciphertext of at least 17 bytes with a stated maximum; canonical unpadded base64url, anything else "does not parse".
5. **`NODE_ENV`.** The project decides production by `PSA_ENV` (threat model T40; `apps/api/src/config.ts`). `NODE_ENV` appears in no non-test source. Use `PSA_ENV`.
6. **Section 6's hazard.** A key list that differs between the API, the worker and `ops` produces D7's failure. Say that all three must hold the same list, and what each does at start (K3 checks only the form).

Notes:
- The number is not in the AAD. This is correct given D3 (changing the number keeps the account's id); say so.
- The ciphertext's length reveals the token's length.
- H1's "bound to its row" is accurate.
- A known-answer vector for K1 is missing from the cases (D18).

### D16 — Low — The last four characters
- The hint is acceptable for real tokens, which are long. K4's minimum of 20 would reveal a fifth of a token; show the hint only above a stated length, or raise the minimum. (The demo token `local-only-mock-token` is 21 characters.)
- The hint is shown to agents (K13) and stored in the clear (H1 says so).
- Say whether the audit row holds the hint and the number id.

### D17 — Low — The check call: details
- **Redirects.** K6 does not say they are never followed. `send.ts:163-164` uses `redirect: "manual"` precisely so the token does not travel. Say the same; 3xx is `indeterminate`.
- **The `id` in a 200.** Say whether a string or a number is accepted. Another id is `indeterminate`, which is fine.
- **SSRF.** Base and version come from configuration, and digits-only (K5) is enough for the path. H5's "never from the request" should read "only the digits of the number's id are from the request".
- **Ordering.** K9's order (check, then transaction) is right. K11 should say the same: read and decrypt, call with no transaction open, then write under D1's guard. Two owners saving at once is last-writer-wins under the tenant's row lock; say so.
- **K10 after a unique violation.** A 23505 aborts the transaction, so the audit and alert cannot follow in it. Use `ON CONFLICT DO NOTHING` or a savepoint, and tell "another tenant's" apart by the constraint's name after the tenant's own row has been handled by UPDATE.
- **H7.** A `number-held` alert per attempt, up to 10 an hour, is not de-duplicated.
- **D5.** Not checking the business account is acceptable as a stated limit.

### D18 — Medium — Testability
**Rules with no case:**
- K16: `channel-credentials` in `missing`, in `getTenant`, in a save's answer and in `ops tenant list`. E5 shows only "answering".
- K21 and K22.
- K12 across two processes, and whether a 422 or `ops` counts.
- K15's "a check that changes nothing writes none" under two concurrent checks.
- H4.
- The privileges (D4, D5).
- D1's three stale paths.
- K18 when a setting is already missing.
- Part two's backfill.
- K1's derivation. A fixed vector (key, ids, nonce giving a stored string) is needed. Without it, a wrong HKDF passes E1/E2, and a later change of the label silently orphans every stored value.

**Cases that need tightening:**
- **E15** cannot fail as written. It must name what is scanned: API, worker and `ops` output; problem bodies; `audit_log`; `jobs.payload` and `jobs.last_error`. It must name what is searched for: the token, its base64 and URL-encoded forms, the bearer header, the ciphertext part of the stored value. It needs a positive control: a planted token that the scanner must find.
- **F2** needs real concurrency (five transactions racing), not five in sequence.
- **E11** should assert that no call reached the stand-in.
- **E4** should include a redirect and a 403 without 190.
- **E9** should say what happens to a message already pending on a conversation when the number changes. It is sent from the new number (`outbound.ts:1595`); state this as intended.
- **E7** covers one of the six `indeterminate` rows at the API. That is acceptable if E4 covers the rest.

### D19 — Low — Other points
- **Numbers without a source:** 5 seconds; 10 an hour; 30 minutes; 20-4,096; 1-16; 32 bytes; 24 hours ("once a day"). Each should go in the glossary's fixed values, or be marked as the agent's proposal as `api.md:115` does.
- **K14 on a not-verified account:** "nothing is sent" includes the emergency text, which is sent today even when a tenant is not answering (`apps/worker/src/disclosure.test.ts:1996`, case E3). (Guess: it also includes opt-out confirmations.) Say so and say what status those messages get. They fail for good, which is a second reason D2's false positives matter.
- **Section 6 against K21:** section 6 says the daily check "reports" unreadable values "as it reports any credentials that cannot be used". K21 makes that a dead job's alert, not K18's emails. Align them.
- **H3 overstates:** "Nothing takes the token but the function that encrypts and the adapter's call". The route's body parser, the validator, `ops`' environment and the worker's send path hold it too.
- **D1 says "the one outbound call the API makes".** This agrees with threat model F2, and the API already reads the base URL and version (`apps/api/src/config.ts:71-72`).
- **The down migration** destroys every stored token; say so in E16.

## Requirements table

| Requirement | Rule(s) | Met? |
| --- | --- | --- |
| US-D6.3 verified, stored encrypted, never shown in full | K1, K2, K6-K10, K13; D8 | **Partly.** Met in intent; D4 (cross-tenant role can read the ciphertext as written), D6 (wrong answer for a mistyped number), D15 items 1-2 |
| US-D6.5 re-evaluated on save / check / authentication error; daily check | K15, K16, K17, K20 | **Partly.** D2 (K17 not aligned with K8), D1 (stale results), D7 (API and worker can disagree), D12 (no first job for credentials stored between the merges); nothing in part one alone |
| US-D6.6 cannot complete → no change, retried within the hour | K11, K20 (30 minutes), D8 | **Partly.** 30 minutes satisfies "within the hour". On entering nothing is stored and nothing is retried, a defensible reading that D8 states. D6: a definite 4xx is put in this class and retried for ever. D8 (this report): what is written is contradictory |
| Section 9: a setting is saved | K16 (U8) | Met; no case for `channel-credentials` (D18) |
| Section 9: check succeeds | K10, K11, K15, K22 | Met, subject to D1 |
| Section 9: rejected, or an authentication error on any call; email once | K8, K11, K15, K17, K18, K19 | **Partly / not as written.** D2, D3 (alert cannot be queued), D14 (emails when not "entering"), D1 |
| Section 9: cannot complete → no change, retry within the hour | K11, K20 | Partly (D6, D8) |
| Section 9: daily timer | K20 | Partly (D12: backfill, two chains; D7: the chain dies on an unreadable value) |
| Section 9: re-entering answering | K22; section 11 defers the list to U13 | Partly, as stated: not answered is met; the list is not in this unit (US-C1.7) |
| US-C1.8 one email each to the tenant and the operator | K18, K19 | Partly (D2 repeats, D3, D14; "once" is once queued) |
| NFR-S5 encrypted; never in logs; unit test and log scan | K1, K2, K13, E1, E15 | Partly (E15 unspecified, D18) |

## Places that must change

**`docs/design/api.md`**
- Line 101: `channel-unavailable` status (409 → 503, or the note changes), and its wording for entering ("nothing was stored").
- Error table: add `number-held` (409) and `not-connected` (409); add a not-found code if D6 is accepted.
- Lines 370-377: `missing` gains `channel-credentials`.
- Lines 379-381 ("Channel credentials"): add the check on demand, the limit of 10 an hour, what `getChannel` returns, and `number-held`.
- Role table, line 281: no change (agent reads, owner enters and checks).

**`docs/design/openapi.yaml`**
- `ChannelStatus` (2624-2652): add `verified` and `business_account_id`; rename or redefine `last_error` as the last result, with an enum; decide what is `required`.
- `ChannelCredentials` (2609-2623): `minLength`/`maxLength`/`pattern` for K4 and K5.
- `components/responses/Busy` (2270): add the code `channel-unavailable`, or define a separate response for the two channel operations; say whether `Retry-After` is sent.
- `Conflict` response description: add the new codes if it enumerates them (not checked).
- `missing` items (2469, 2593): add `channel-credentials` if enumerated (not checked).
- `checkChannel`: no status to add (409, 429 and 503 are already listed). Add a description of what 200 means after `indeterminate` (D8).

**`docs/design/data-model.md`**
- `channel_accounts` (84-91): add `business_account_id`, the last-four column and `credentials_version` (D1); nullability; `UNIQUE (tenant_id)` (D3 of the note); the CHECK tying `verified_at` to credentials; the meaning of `last_check_result` = `indeterminate` (D8); the per-role column grants (D4).
- The limit's table (D13).
- Decision 11 (routes by trigger) is unchanged; note that a changed number reaches `channel_routes` by the foreign key's cascade.

**Also**
- `state-machines.md` section 9: an "As built in U9" row, including D14's decision.
- Threat model: T10 (key list, last four, old key not retirable), T11 (now in force), and a row for the application role's new write access (D5).
- Glossary fixed values (D19).
- `packages/channel/src/index.ts` header comment and `Channel` interface: add `checkCredentials` and the new authentication-failure code.
- `.env.example`, `docker-compose.yml`, README quickstart (D11).

---

## Author's response to the first review

The note was rewritten. Its own decisions are numbered D1 to D10 and are
not this review's findings; where a row below says "the note's D10" it
means the note's.

| # | Answer |
| --- | --- |
| D1 (High) | Fixed. The note's D10 and K15: the account has a `credentials_version` that every store raises; whatever checks or sends reads it with the token; every write of a result names it, and a result for an older version writes nothing and tells nobody. Cases E13 and F3. |
| D2 (High) | Fixed. K9: a send reports `token-rejected` only for HTTP 401 or an error of code 190, and K18 keys on that alone; a 403 without 190 keeps `not-authorised` and changes nothing. K8: at a check, a definite 4xx is "rejected". The asymmetry is stated (H9). Cases E5, E6, E18. |
| D3 (High) | Fixed. K19: a job of the tenant's own (`channel-notice`), which the application role may queue in the transaction that empties `verified_at`; its handler sends the tenant's email and queues the operator's alert as the cross-tenant role. The operator's email keeps no name (K20). |
| D4 (High) | Fixed. Section 5 gives the grants by role and column: the cross-tenant role's table-wide read is taken away and given back for five columns; it no longer inserts an account; `ops channel connect` works as the application role in the tenant (the note's D6). Case E20. |
| D5 | Fixed: update only on named columns; `UNIQUE (tenant_id)`; `verified_at` null without credentials; the residue is H8. |
| D6 | Fixed. At a check a definite 4xx is `rejected` (K8), so a mistyped number is told so. Half-hourly retries are capped at six, then daily with an alert (K24). |
| D7 | Fixed: local refusals have their own codes and change nothing (K17); an unreadable value does not end the daily chain (K25); the disagreement between the API and the worker when a key is missing is stated after K22. |
| D8 | Fixed: `verified_at` is the state; every completed check writes the time and the result, `indeterminate` included (K15); `checkChannel` answers 200 with that result (K13). |
| D9 | Fixed: 409 `channel-unavailable`, as `api.md` has it (the note's D8). The new codes are listed in section 13. |
| D10 | Fixed: section 13 lists the schema changes; K5 uses the operator's 5 to 20 digits. The `channel` of a new row is the deployment's one channel, said in section 6 only by what `ops` and the API are built with: to be made explicit in the code's pull request. |
| D11 | Fixed: section 6. |
| D12 | Fixed by moving the split: part one is everything but the daily check, so no interval exists in which a dead token goes unnoticed. The sweep is K26; one chain is K23. |
| D13 | Fixed: K12 (a table of the tenant's own, under the tenant's row lock; what counts; the lock-out accepted). |
| D14 | Fixed: the note's D9, K18 (one transaction), K19 (at least once). |
| D15 | Fixed: K1 (the authenticated bytes, the cached derived key), K2 (strict reading), K3 (`PSA_ENV`, the list's syntax, the same list in all three, a secret's length is checked and its randomness cannot be), K4 (the id). |
| D16 | Fixed: a hint only for 40 characters or more (K14); the audit row holds the number's id and no hint (K11). |
| D17 | Fixed: redirects (K6), the `id` as a string (K7), the savepoint (K11), the order of K13. `number-held` notices are not gathered: said in section 12 and H7. |
| D18 | Fixed: cases E1, E13 to E15, E18 to E20, E22 (with its control), F2 to F6. |
| D19 | Fixed: the figures are marked as the agent's and go to decisions row 74; K21 says the fixed texts are not sent; H3 reworded; E23 says what the way back destroys. |

---

# The narrow review


Date 2026-12-22.

**Verdict:** D2 and D4 are fixed, D1 is fixed with one remaining point, and D3 is fixed in its decision but cannot be built as written (N1, High). There is one new High, three Medium and four Low findings.

**Read** (all under `/tmp/review-u9n`):
- `docs/design/notes/m4-u9-channel-credentials.md`, whole.
- `first-review.md`, findings D1 to D5 and the requirements table.
- `packages/db/migrations/0001_core_tables.up.sql` lines 20-66, 136-142, 170-177.
- `packages/db/migrations/0002_jobs_and_lease.up.sql` lines 1-18, 55-74.
- `packages/db/src/jobs.ts` lines 30-92, 326-385.
- `apps/worker/src/email.ts` lines 172-232.
- `apps/worker/src/handlers.ts` lines 92-116, 216-232, 300-312, 385-410.
- `packages/db/src/outbound.ts` lines 1570-1625.
- `packages/channel-whatsapp/src/send.ts` lines 150-206.
- `packages/channel-mock/src/index.ts` lines 232-248.
- `packages/db/src/operator.ts` lines 100-135.
- `apps/ops/src/commands.ts` lines 396-422, 444-468.
- `packages/db/src/inbound.ts` lines 215-260.
- `packages/db/src/settings.ts` lines 35-70, `packages/db/src/profile.ts` lines 60-85.
- `packages/db/test/harness.ts` lines 170-195.
- `docs/adr/0011-operator-access.md` lines 234-256.
- Greps for `channel_accounts` and `not-authorised` across `apps`, `packages`, `evals`, `tools`.

**Not checked:**
- Anything in the note outside what the four fixes touch.
- Migrations 0003 to 0023, apart from a grep that found no later change to `job_payload_ok` and no list of allowed job types.
- The webhook routing code itself. That it reads only `channel_routes` is inferred from the grep (no cross-role read of `channel_accounts` in any `src`), not read.
- The body of `recordSend`, and whether `messages` has a CHECK on stored error codes.
- `withTenant`'s commit and rollback behaviour (only its signature was read; "rolls back on a throw" below is a guess).
- Which role each test file uses for its direct inserts into `channel_accounts`.
- Nothing was run.

## D1 (a stale result unverifies new credentials): Fixed with a remaining point

- **Every writer of a result is named and guarded.** The owner's check (K13 → K15), the send (K18, "by K15's statement with the version the send read") and the daily job (K24 → K15, K23, F3) all carry the version. K11 is the store itself: it writes the result of a check of the token it is storing and raises the version in the same statement.
- **No unguarded writer of `verified_at` found.** K22 goes through K11 or K15. The migration leaves it null (D7, E23). `ops channel connect` uses K11 (D6). K26 queues only.
- **The race closes under READ COMMITTED.** A result's `UPDATE … WHERE id = … AND credentials_version = v1` racing a store's UPDATE of the same row goes one of two ways.
  - The store commits first: the result's UPDATE waits on the row lock, re-evaluates its WHERE against the new row, finds v2, and changes nothing.
  - The result commits first: it empties `verified_at` for v1, which is true of v1, and the store then writes v2 verified.
  - This rests on the row lock alone. K11's lock on the tenant's row is not needed for it; it serialises two stores.
- **Remaining point 1: "in one read" is not a rule.** D10 says "reads the version with the token"; K13 and K17 do not say one statement. Today the send reads the number in `OLDEST_WAITING` (`packages/db/src/outbound.ts:1592-1595`), then calls the channel outside any transaction. The token, version, `verified_at` and the receiving number must all come from that one statement; otherwise a send can pair an old number with a new token and version. Add half a sentence to K17 and K13.
- **Remaining point 2: the notice.** It carries the version (K19), but see N1 (it cannot as written) and N3 (the handler does not re-check it).

## D2 (`not-authorised` wider and narrower than "rejected"): Fixed

- **K9 is now "HTTP 401, or an error whose `code` is 190" → `token-rejected`.** K18 keys on it "and nothing else". This replaces `send.ts:193-195`, where every 401 and 403 is `not-authorised`.
- **403 with code 190** is `token-rejected` by K9's wording ("`not-authorised` for a 403 without 190"). **401 with a body that is not JSON** is `token-rejected` by "HTTP 401". Neither has a case; see N5.
- **The check's "rejected" fits the state machine.** K8 (401, or any 4xx but 408 and 429) matches `state-machines.md:507`: "check is rejected by the channel, or the channel returns an authentication error on any call".
- **The asymmetry is stated and safe.** H9 and C1 say a check is wider than a send. I can construct no loop: a send unverifies only on 401 or 190, and a check verifies only on a 200 with the right `id`. The opposite case (a token that reads the number but may not send) is stated in C1 as "nobody is told".
- **Nothing outside tests keys on the channel's `not-authorised`.**
  - `packages/core/src/conversation.ts:87`, `packages/ai/src/types.ts:107` and `bedrock.ts` are the AI provider's code of the same name and are untouched.
  - Channel uses: `send.ts:194`, `packages/channel-mock/src/index.ts:243`, and tests (`whatsapp.test.ts:807,812`, `mock.test.ts:188`, `apps/mock-whatsapp/src/server.test.ts:111`).
  - K9 and section 8 name the adapter, the mock, the contract test and the stand-in.
- **No list of send codes exists to extend.** I found none in code or docs (grep for `no-recipient` hits only the two adapters). The note does not mention code lists, and none appears to be needed. Not checked: a CHECK on the stored code in `messages`.

## D3 (the application role cannot queue an operator's alert): Fixed with a remaining point, and the point is High (N1)

- **The decision is made.** Option (a) of the first review: a tenant's job `channel-notice` queued by the application role, whose handler queues the operator's alert as the cross-tenant role (K19).
- **The policy allows the type.** `0002:60-62` refuses only `operator-alert`. The type's CHECK is a pattern (`0002:32`), and no migration lists allowed types.
- **The worker can queue the alert as the cross-tenant role.**
  - The cross policy on `jobs` is `USING (true) WITH CHECK (true)` (`0002:67`), with a full INSERT grant (`0002:73`).
  - Email handlers take their own options and already hold a cross handle (`email.ts:174-175`).
  - `HandlerOptions.cross` is optional (`handlers.ts:98-105`), so the new handler must require its own.
- **"Once is the database's" holds on both paths.** The check path queues in K15's transaction. The send path queues in `recordSend`'s transaction, which is the application role's (`handlers.ts:394-395`). The condition is that the notice is queued only when the statement reports the change from a time to null; see N6.
- **The payload cannot be stored as written: N1.**
- **The new alert kind is not stated: N2.**
- **`number-held` emails the tenant as written: N4.**
- **The outer transaction's commit for `number-held` is only implied: N7.**

## D4 (the privileges paragraph): Fixed

- **The grants are exact and buildable.**
  - Revoke the cross role's table-wide SELECT and INSERT (`0001:176`) and grant SELECT on five columns.
  - Grant the application role INSERT and UPDATE by column.
  - The policy `tenant_isolation … FOR ALL … WITH CHECK (tenant_id = app_tenant_id())` (`0001:139-140`) already covers INSERT and UPDATE; only the grants are missing, and section 5 gives them.
- **Nothing in `src` reads `channel_accounts` as the cross role.**

  | Reader | Role | Covered |
  | --- | --- | --- |
  | `packages/db/src/inbound.ts:233-236` (`SELECT id … WHERE receiving_number_id`) | application, in `withTenant` | yes |
  | `packages/db/src/outbound.ts:1595` (the send's join) | application | yes |
  | `packages/db/src/settings.ts:53`, `profile.ts:75` (`EXISTS`) | application (`ops tenant list` calls it with `app()`, `commands.ts:404-413`) | yes |
  | `packages/db/src/operator.ts:124-128` (`INSERT … RETURNING id`) | cross | replaced by D6 |

  - Routing by number reads `channel_routes`, on which the cross role keeps SELECT (`0001:177`). This is inferred, not read.
  - The five columns granted to the cross role are therefore more than any current reader needs. That is harmless.
  - The first review's "`ops tenant list` needs `verified_at` readable by the cross role" does not apply: that command reads as the application role.
- **The trigger and foreign key still work for the application role.** `channel_routes_sync` is `SECURITY DEFINER` with a fixed `search_path` (`0001:43-60`), so it writes `channel_routes` as its owner whoever inserts or updates the account. A changed number reaches `channel_routes` through `ON UPDATE CASCADE` (`0001:39`). `channel_routes` has no row-level security. Guess, not checked: the function's owner is the migration's role.
- **`ops channel connect` as the application role** matches ADR 0011's amendment of 2026-11-23 (lines 234-250: `ops` already holds `PSA_DB_APP_URL` and works inside one tenant's scope). Section 13 lists the ADR.
- **Who inserts accounts as the cross role today.** `connectChannel` (`operator.ts:120-134`), `seedTenant` (`harness.ts:184-188`) and `evals/src/run.ts:258` are all in section 6. Not all tests are: N8.

## New findings caused by the fixes

### N1 — High — K19's and K23's job payloads cannot be stored
- **What is wrong.** A job's payload may hold only keys ending in `Id` whose values are UUIDs. The table's CHECK enforces it (`0002:6-14`, `0002:40`), and `enqueueJob` refuses the same before the insert (`packages/db/src/jobs.ts:68-78`).
- **Where the note breaks it.** K19 carries "the account's id, the version and the reason". K23 carries "the account's id and the version". A number and a word are both refused.
- **Why it is High.** D10's guard for the daily job (F3) and for the notice depends on the version travelling in the job. The note makes no decision on how.
- **Suggested change.** Decide one of:
  - (a) Make the version a UUID, new at every store, carried as for example `credentialsId`, and carry the reason in the job's type (`channel-unverified`, `channel-number-held`). The table's rule becomes "changes at every store"; "never lower" goes, and E20 changes.
  - (b) Loosen `job_payload_ok` in this unit's migration. That weakens a rule made because `jobs` is read across tenants; I do not recommend it.
- **The same applies to the operator's alert.** Its reason cannot be in the payload either. `alertSubject` tells kinds apart by key name (`jobs.ts:355-381`), so one key per reason would work, for example `unverifiedAccountId` and `numberHeldTenantId`.

### N2 — Medium — The new alert kind is not written
- **What is wrong.** `AlertSubject` has two kinds and `unknown` (`jobs.ts:336-349`). `alertEmail` answers anything else with "an alert this version cannot describe" (`email.ts:214-218`).
- **What the note says.** K20 gives the operator's text but does not say that `AlertSubject`, `alertSubject` and `alertEmail` gain a kind, what the alert's payload is, or what `alertSubject` reads.
- **A constraint to state.** After section 5 the cross role cannot read `verified_at` or the version, so the alert must be describable from its payload alone.
- **Part two.** K24's and K25's alerts (six indeterminate results; an unreadable value) need kinds too.
- **Suggested change.** Add a rule naming each kind, its payload key and its text.

### N3 — Medium — The notice's handler does not re-check the version
- **What happens.** A notice for version 1 is queued correctly. Before its handler runs (a worker that is down, an email retry), the owner stores version 2, verified. The handler then tells the owner and the operator that the assistant "cannot send or receive" when it can.
- **Why Medium.** K19 does not address it. The event was true when queued and the window is normally short.
- **Suggested change.** The handler first reads the account as the application role in the tenant's scope (the job is the tenant's). If the version is not the notice's, or `verified_at` is set, it ends without email and without an alert. Add the case to E19. This needs N1 settled.

### N4 — Medium — Read literally, K19 emails the tenant for `number-held`
- **What is wrong.** K19's handler "sends the tenant's email … and queues the operator's alert" for every notice. K20 has one tenant text ("cannot send or receive"). E19 has no case by reason.
- **Conflict within the note.** D4 and K11 say `number-held` is "a notice to the operator".
- **Effect.** A tenant that is verified on its own number and tries a held one would be told it cannot send or receive.
- **Also.** The payload's "account's id" names no row when the tenant had no account (K4's id is rolled back with the savepoint).
- **Suggested change.** State in K19 that reason `number-held` sends no tenant email, and that its notice carries the tenant's id. Add the case to E10 or E19.

### N5 — Low — K9 does not give the order against 429 and 5xx, and two cases are missing
- **What is wrong.** `send.ts:187-192` tests 429, then 5xx and 408, before the authorisation branch. K9's "an error whose `code` is 190", read literally, would make a 500 or 429 carrying 190 `token-rejected`, which is not retried and unverifies.
- **Suggested change.** Say 429, 408 and 5xx are classified first, as now. Add to E6: a 403 with 190, a 401 whose body is not JSON, and a 500 with 190.

### N6 — Low — K15's "one statement" must also report whether `verified_at` was set
- **What is wrong.** The notice and audit row depend on "changed from a time to null". The same statement also writes `last_check_at` when nothing changes, so its row count cannot tell the two apart.
- **Suggested change.** Say how the statement learns the old value: lock and read the row in the same statement or transaction, with the version guard on the locked read. E18's "five racing, one notice" then tests it.

### N7 — Low — K11 does not say the outer transaction commits on `number-held`
- **What is wrong.** The savepoint is rolled back, the notice queued and 409 answered; E10 expects "one notice queued". If the function throws the 409 out of `withTenant`, the notice is lost. That `withTenant` rolls back on a throw is a guess; only its signature was read.
- **Suggested change.** Add "the transaction commits; the refusal is its result, not an error thrown through it".

### N8 — Low — Section 6 does not list every test affected
- **The grant table.** `packages/db/test/isolation.test.ts:47,59` holds the expected grants (`channel_accounts: "SELECT"` for the application role, `"INSERT,SELECT"` for the cross role). It changes with section 5.
- **Direct inserts.** About a dozen tests insert a bare account: `worker.test.ts:65`, `turn.test.ts:101`, `disclosure.test.ts:136,576,4298`, `outbound.test.ts:50`, `sessions.test.ts:66`, `inbound.test.ts:63`, `profile.test.ts:552`, `apps/api/src/app.test.ts:66`, `apps/ops/src/ops.test.ts:207`. Under D7 and K17 those tenants stop answering and sending.
- **Suggested change.** Add one row to section 6: these go through a shared helper that stores verified mock credentials.

## Contradictions between the fixes and the rest of the note

- **K10's 409 `channel-unavailable` against D8, K13 and section 13:** consistent.
- **K21 against K17:** consistent. Both fail the fixed texts as `credentials-unverified`.
- **Section 1's split against K19:** consistent. The notice and its handler are in part one. Part two's alerts (K24, K25) lean on N2.
- **H9's "nobody is emailed for that":** correct for re-verification. The unverification by a passing 4xx at a daily check does email both people, which H9's "Left" column says only as "would unverify". Low; say it.
- **Only N4 is a real contradiction:** D4 and K11 against K19 and K20.

---

## Author's response to the narrow review

| # | Answer |
| --- | --- |
| D1's remaining point | Fixed: the note's D10, K13 and K17 say the token, its `credentials_id` and the number come from one statement. |
| N1 (High) | Fixed, by the reviewer's option (a). The version is an identifier, `credentials_id`, made new by every store; jobs carry it as `credentialsId` beside `accountId`; the reason of a notice is the job's type (`channel-unverified`, `channel-number-held`); the operator's alert tells its kinds apart by the key of its payload. The table's rule "never lower" is gone; "a `credentials_id` whenever credentials are stored" replaces it. `job_payload_ok` is not loosened. **A third, short look by an independent reviewer checked this one fix**; its report is below. |
| N2 | Fixed: K20 names the two alert kinds of part one, K24 and K25 the two of part two, each described from its payload alone. |
| N3 | Fixed: the handler of `channel-unverified` reads the account first and does nothing if the credentials have been replaced or are verified (K19; a case in E19). |
| N4 | Fixed: `channel-number-held` carries the tenant's id, queues the operator's alert and emails nobody (K19; E10). |
| N5 | Fixed: K18 says 429, 408 and 5xx are classed first; E6 has the three cases. |
| N6 | Fixed: K15 reads the row under a lock, guarded by `credentials_id`, before it writes, so it knows whether `verified_at` was set. |
| N7 | Fixed: K11 says the transaction commits and the refusal is its result. |
| N8 | Fixed: a row in section 6. |
| H9's wording | Fixed. |

---

# Third look: finding N1 of the narrow review (M4 unit U9)

- **Date:** 2026-12-22.
- **Read:** `docs/design/notes/m4-u9-channel-credentials.md` (D10, K11, K13, K15, K17 to K27, section 5, E10, E13, E18 to E20, F1 to F6, and searches for `version`, `higher`, `lower`, `rais`, `count`, `stale`); `packages/db/migrations/0002_jobs_and_lease.up.sql` lines 1-70; `packages/db/src/jobs.ts` lines 28-96 and 326-400; `apps/worker/src/email.ts` lines 184-232.
- **Not read:** `payloadProblems` and `JOB_TYPE`, which `enqueueJob` uses. They are imported from `@polyglot-sales-agent/core` (jobs.ts:19-25), and the review copy holds only `packages/db`. That `enqueueJob` applies the same rule as the database rests on its doc comment alone (jobs.ts:62-66).
- Nothing was run.

## Verdict: Fixed with a remaining point

N1 itself is fixed: no job in the note carries a number or a word any more. The remaining point is that K24's count of six has nowhere to be kept (N1-a below).

### 1. Payloads and types

The database's rule (0002:8-14): an object of at most 20 keys, each key matching `^[a-z][A-Za-z]{0,37}Id$`, each value a string in UUID form. The type's rule (0002:32): `^[a-z][a-z-]{0,39}$`.

| Job | Payload in the note | Accepted by the database |
| --- | --- | --- |
| `channel-unverified` (K19) | `accountId`, `credentialsId` | Yes |
| `channel-number-held` (K19) | `tenantId` | Yes |
| `channel-check` (K23) | `accountId`, `credentialsId` | Yes |
| Operator's alert (K20) | `unverifiedTenantId` or `numberHeldTenantId` | Yes |
| Operator's alert (K24) | `unreachableTenantId` | Yes |
| Operator's alert (K25) | `unreadableTenantId` | Yes |

- **Keys:** the longest is 19 characters, against a limit of 40; no job has more than 2 keys, against a limit of 20.
- **Types:** all three fit the type's CHECK; the longest, `channel-number-held`, is 19 characters.
- **Who may queue:** the application role may queue the three tenant jobs, because the insert policy refuses only `operator-alert` (0002:60-62). K19 has the alert queued as the cross-tenant role, which that policy requires.
- **Values:** they pass only if `credentials_id` is a UUID. The note calls it "an identifier" and never gives its type (N1-c).

### 2. The guard D10 with an identifier

It works. Every use is a test of equality, and none needs an order.

- **K11:** a new `credentials_id` at every store, under the tenant's row lock.
- **K13, K17:** the id is read in the same statement as the token and the number.
- **K15:** the locked read happens only if the id is the one that was checked; otherwise nothing is written.
- **K18:** the send's write uses the id the send read.
- **K23:** a job whose `credentialsId` is not the account's ends and queues nothing (F3, F6).
- **K19:** the handler re-reads in the tenant's scope and does nothing if the id differs or the account is verified (E19).
- **Leftover wording:** none. Every remaining `version` is the channel API's version (line 42, K6, lines 160 and 182) or the stored format's `v1` (K1, K2, E2). `higher` and `rais` do not occur; `lower` occurs only as "lower-case" (K3).
- **Section 5 and E20:** consistent with an identifier. The application role may update `credentials_id`, the cross-tenant role may not read it, and the table refuses credentials without one. See N1-b.

### 3. The alert's keys

They fit `alertSubject`. It tells kinds apart by which key holds a UUID, `jobId` or `unparsedEventId` (jobs.ts:355-378), and none of the four new keys collides with those. Each new kind can be described from the payload alone (K20: the tenant's id, no name), so the cross-tenant role need read nothing of `channel_accounts`.

## New findings

**N1-a, Medium: K24's "six in a row" has no place to live.** This is the same class as N1, left over rather than caused by the fix.
- K24 and F2 ("an `ok` resets the count") need a count of consecutive `indeterminate` results across a chain of separate jobs.
- A payload cannot hold a number (0002:12-14), and section 5 lists no such column on the account.
- Guess: the author may mean the job's `attempts`, or a handler's deferral (jobs.ts:319). The note says neither.
- Suggested change: add a column such as `indeterminate_run` to the account, written by K15's transaction and set to zero by `ok`, `rejected` and K11, and add it to section 5's list of columns the application role may update. Otherwise, state the mechanism.

**N1-b, Low: section 5 withholds `credentials_id` from the cross-tenant role, but the fix now puts it in `jobs.payload`.** Caused by the fix.
- The cross-tenant role reads every job (0002:67), so it can read every `credentialsId`.
- The identifier is not a secret, so nothing leaks. But E20's refused `SELECT credentials_id` suggests a protection that does not exist.
- Suggested change: one sentence in section 5 saying the identifier is no secret, appears in job payloads, and is withheld from the column grant only because routing does not need it. Or grant it and drop that part of E20.

**N1-c, Low: the note never says `credentials_id` is a `uuid` or how it is made.** Caused by the fix.
- The payload rule needs UUID form (0002:14), and D10 needs an id that is never reused for an account.
- Suggested change: in D10 or K11, "a `uuid`, random (`gen_random_uuid()`), made in the storing statement".

**N1-d, Low: K24 and K25 do not say which role queues their alerts.**
- K19 says it for its own alert. The application role is refused an `operator-alert` (0002:61), and the daily job's handler otherwise works as the application role in the tenant's scope.
- Suggested change: add "queued as the cross-tenant role, as K19" to both.

**N1-e, Low: the note does not name the code that must change for the four new kinds.**
- It mentions neither `alertSubject`, the `AlertSubject` type (jobs.ts:336-350) nor `alertEmail` (email.ts:190).
- A worker without the new branches sends "An alert was raised that this version cannot describe" with the alert job's id only (email.ts:214-218), so the tenant's id is lost.
- Suggested change: list the two functions and the type among the changes. Add a case to E19 or F2 that each of the four kinds produces its own subject line and the tenant's id.

**N1-f, Low: K26's sweep must put `credentialsId` in each job it queues, and no role is named for it.**
- The cross-tenant role can read neither `verified_at` nor `credentials_id` (section 5), so the sweep has to run tenant by tenant as the application role.
- The application role cannot read a payload (0002:68-70), so "no waiting `channel-check`" can be judged by type only. That suffices with one account per tenant.
- Guess: the earlier text had the same gap for `verified_at`, since I did not see the note before the fix.
- Suggested change: say in K26 that the sweep runs in each tenant's scope as the application role and tests by type.

---

## Author's response to the third look

No High finding is open. **These last changes were checked by the
author only.**

| # | Answer |
| --- | --- |
| N1-a | Fixed: a column `indeterminate_run` on the account, raised and reset by K15's transaction (K24; section 5). |
| N1-b | Fixed: section 5 says the identifier is no secret and why it is left out of the grant. |
| N1-c | Fixed: the note's D10. |
| N1-d | Fixed: K24, K25. |
| N1-e | Fixed: K20 names the type and the two functions; E19 has the case. |
| N1-f | Fixed: K26. |
