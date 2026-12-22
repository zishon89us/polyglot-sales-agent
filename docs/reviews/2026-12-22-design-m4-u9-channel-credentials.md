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
