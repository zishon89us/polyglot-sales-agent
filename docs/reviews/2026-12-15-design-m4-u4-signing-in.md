# Design review: signing in (M4 unit U4), before the code

Date: 2026-12-15. Reviewed: the note's first commit (`docs/design/notes/m4-u4-signing-in.md`
as first written, before any code). The reviewer was an independent
agent that did not write the note, reading a copy of the repository,
with no network; it ran nothing. The report is below as handed back,
not edited; the author's response follows it.

---

## The report: "Design review: M4 U4, signing in"

**There is one High finding (D1).** Three Mediums (D2, D3, D4) turn into lock-outs or deadlocks if built as literally written.

## What I read
The note in full; ADR 0008 in full; migration 0021 in full; `staff.ts` and `tenant.ts` in full; the U3 note; ADR 0015 (the token rules); glossary lines 153–156; NFR-S6; US-D1, D7, D10; api.md §2, §4, §7; the seven routes and their schemas in `openapi.yaml`; threat model T20–T24; the plan's U4 row; data-model `users`, `user_sessions`, `auth_tokens`; `apps/api/src` config, main, server, webhook (by search); the worker's `email.ts` handler.

## Findings

| ID | Sev | Where | What is wrong | Evidence | Suggested change |
|---|---|---|---|---|---|
| D1 | High | §3 "each of the three names at most one row"; step 3; A6 | False for `users`. A removed user keeps the address and the re-invited person is a second row. A one-row lookup that meets the removed row takes the dummy path, so the re-invited owner cannot sign in, and Q2 writes no reset. | 0021 lines 32–34 (index is `WHERE removed_at IS NULL`); U3 case I8; data-model retention (address emptied 12 months after removal) | State the lookup as `email = $1 AND removed_at IS NULL`. Add a case: removed and re-invited address signs in the new user. |
| D2 | Medium | P1 | Normalisation is stated only for a password being set. Read literally, sign-in and `current_password` hash raw input, so an NFD-typed password fails and counts toward the lock. Whether 1,024 bytes is measured before or after NFC is open. | Note line 135; ADR 0008 lines 175–177 | Say NFC applies wherever a password is hashed; fix the order of the byte check. |
| D3 | Medium | Step 5, §7 step 5, §8 "holding the user's row" | Lock strength is unstated. With `FOR UPDATE`: `changePassword` holds the user and waits to delete session S; `signOut(S)` has deleted S and waits for the audit row's foreign-key lock on the user. Deadlock. | 0021 lines 249–250 (`audit_log_actor` FK); `staff.ts` lines 60, 165 use `FOR NO KEY UPDATE` | Name `FOR NO KEY UPDATE` everywhere. Say what a 3-second lock timeout (api.md §7) is answered with. |
| D4 | Medium | F1; §6 cookie | "Exactly the configured address" does not say the value is reduced to an origin first. A configured trailing slash, `:443` or upper case would refuse every POST. `originOf` lives in the worker, which the API cannot import. Unset in development is undefined (the worker treats it as optional). The API does not read the variable today. | `apps/worker/src/email.ts` lines 88–92; `apps/api/src/config.ts` facts (no `noDashboardAddress`) | Move `originOf` to a shared package; compare against it; define the unset case; add the production fact. |
| D5 | Medium | `getSession`; A1 | Contradicts the `Session` schema: it requires `expires_at` (not in the note, and idle-or-total is undefined) and forbids a tenant name (`additionalProperties: false`). | openapi lines 2127–2146 | Decide `expires_at`; drop the name or change the schema. |
| D6 | Medium | §4 `source_limits`; §1 | Unbounded growth: one row per /64, the sweep is "not built" and has no owning unit. The existing limiter caps at 10,000 sources. §1 says rows are "deleted" when next met; §4 says the window restarts in place. | Note lines 37–39 vs 94–96; `bad-signature-limiter.ts` line 33 | Give the sweep an owner now; reconcile the two texts; add the rows to the personal-data inventory. |
| D7 | Medium | S1; §3 | Every sign-in, including refused ones, is a write on the cross-tenant pool, and every cookie request a read. That pool is 4 connections shared with the webhook, so a flood of 429s can starve inbound messages. | `apps/api/src/main.ts` line 33 | Use a separate pool, or an in-memory pre-check before the database. State it in §1. |
| D8 | Medium | "A source is…" | The first-64-bits rule is new: the webhook uses `request.ip` whole. Applied to an IPv4-mapped address (`::ffff:a.b.c.d`) it puts all IPv4 clients in one bucket. "Cannot be worked out" is undefined, and 20 requests then block everyone in that bucket. | `webhook.ts` line 110 | Treat mapped addresses as IPv4; define the shared-bucket case. |
| D9 | Medium | P4, A9; §1 | Confirmations and `changePassword` share the queue with sign-in, with no reserved slot. 2 slots ÷ 0.223 s ≈ 9 hashes/s ≈ 8,070 per 15 minutes ≈ 404 sources at 20 each. A flood therefore blocks the reset that is "the way out". §1 omits this, though ADR 0008 lines 171–174 state it. | Note line 138; ADR 0008 | Reserve a slot or a separate small queue; state it in §1. A9 counting the source is sensible. |
| D10 | Medium | §9 "A GET changes nothing…" | Contradicts N2, N3 (delete) and N5 (write) on `getSession`. The test cannot be written as stated. Minor risk: with `SameSite=Lax`, a cross-site top-level GET refreshes a victim's idle timer. | Note lines 191–194 vs 290–291 | Exempt session bookkeeping explicitly. |
| D11 | Medium | §3 grants | Column grants alone return no rows: the three tables force row-level security with a policy for `psa_app` only, and `psa_cross` cannot bypass it. `sign_in_state` and `source_limits` grants are not listed. "Removed at removal" for `sign_in_state` has no mechanism (the removal trigger is 0021's; removal is U10's). | 0021 lines 36–39, 114–117, 169–172; `bootstrap.ts` line 58 | Add `FOR SELECT TO psa_cross` policies (not the usual `FOR ALL`); list the grants; extend the trigger in 0022. |
| D12 | Medium | §7 step 5 "check 3 again" | The re-check omits the hash. A job retry can replace the hash during step 4; the old token, dead per ADR 0015, then sets the password. | ADR 0015 lines 68–74; `staff.ts` lines 173–176 | Re-check `token_hash` under the lock. Also refuse an invitation whose user already has a password. |
| D13 | Medium | §8 step 5 | "The invitation's job with another lifetime" is not buildable as is: `issueInvitationLink` filters `kind = 'invitation'`, uses the 7-day constant, and the handler builds `/invitation#`. Reset rows whose job died, and expired ones, are never swept (3 an hour per address under attack). | `staff.ts` lines 153, 177; `email.ts` line 328 | Specify a parameterised function; add token rows to the sweep. |
| D14 | Low | §1 "39", "four accounts" | Under S3 the first request opens the window, so the burst is 19 + 20, not "20 then 19"; a little over 15 minutes gives 40. And 39 attempts ÷ 5 = 7 accounts locked at once, not four. | Note lines 27, 31–34, 125 | Correct both figures. |
| D15 | Low | §1 timing; P6 | A known address costs two transactions more, and a wrong password also a write. That is measurable over many samples, so T23's "identical timing" is not delivered. A stored hash with old parameters differs in cost from the dummy. | Note lines 20–23; threat model T23 | Say "not distinguishable in one attempt"; amend T23. |
| D16 | Low | A11 with P6 | Two simultaneous correct sign-ins during a parameter upgrade: the second sees a changed hash and gets 401. A10's reason is also wrong: step 5's re-read refuses before any trigger does. | Note lines 155–156, 179 | Compare against "password set", not the hash string. |
| D17 | Low | Step 5, A12 | A cookie of a different user is not covered: the old session lives on. "Ended sessions" is undefined. Whether N1 clears the cookie, and with which attributes, is open. | Note lines 163–164, 190 | Add the rows. |
| D18 | Low | K7 | An outsider who keeps the account locked also blocks the signed-in user's `changePassword`, answered as "wrong current password". | Note line 113 | State it in §1, or exempt a live session. |
| D19 | Low | P2; openapi | `SignIn.email` has `format: email`; P2 and A5 want 401 for a non-address. The four public routes lack 403 and the hash routes lack 503 in openapi; confirmations list a 429 the note has no rule for. `busy` is not in api.md §2 (`link-invalid` and `rate-limited` are). `csrf-failed` there says "token" only. | openapi line 2119, routes at 179–350 | List these as Part Three changes. |
| D20 | Low | §11 "a clock the test moves" | Session and token times are the database's clock by grant and by the data model. Which clock decides N2, N3, S5, T5 is unstated. | 0021 lines 118–121; data-model `user_sessions` | Say comparisons take an injected `now`, as `stamp` does. |
| D21 | Note | §8 step 2; Q3; S5; A8 | After-answer work has no rule for a rejection or a shutdown that closes the pools. An invited person with an expired invitation gets 202 and nothing, ever. S5's hour boundary is open. A8 says "—" but the statement adds one. | `main.ts` line 74 | Decide each. |

## Checked and found sound
- K8 and S5 are serialised by the user's row.
- Parallel guesses cannot beat the lock: step 5 re-reads it.
- T4 and T5 match 0021 and U3 case L5.
- Deleting resets against the worker's job: both take the user's row first.
- Fixation and login forgery are covered by the new identifier and F1.
- `psa_app` already holds the DELETE and UPDATE that sessions and tokens need.
- K3 (lock from the fifth failure) is a defensible reading of US-D1 criterion 3 and the glossary.

## What I did not check
- I ran nothing; the PostgreSQL lock claims in D3 are from its documented lock modes.
- Fastify's `request.ip` behaviour and Node's scrypt thread pool.
- Whether browsers always send `Origin` through the dashboard's forwarder (U6).
- ADR 0002, ADR 0009, decisions row 69, the GitHub issues, and the rest of `openapi.yaml`.
- api.md §2 was read but its line numbers were not recorded, so none are cited.

---

## Author's response

Written by the agent that wrote the note, on 2026-12-15. Every answer
is a change to the note's text; there is no code yet. The High finding
was given a narrow second review (below). **The others were checked by
the author only.**

| ID | Severity | Response |
| --- | --- | --- |
| D1 | High | Fixed: section 3 says an address names at most one user who is not removed and that the lookup is always of that user; steps 3 of sign-in and of the reset request say so; A6 is narrowed; A13 is the re-invited person |
| D2 | Medium | Fixed: P1 (NFC wherever a password is hashed or checked; bytes measured after); cases A15, T11 |
| D3 | Medium | Fixed: P7 (`FOR NO KEY UPDATE` always; a lock wait of three seconds is 503 `busy`) |
| D4 | Medium | Fixed: section 6 (`originOf` moves to `packages/core`; the origin is what is compared; not set means F1 refuses everything and a log line says so; the production fact) |
| D5 | Medium | Fixed: `getSession` follows the schema; `expires_at` is defined; the tenant's name is dropped |
| D6 | Medium | Fixed: section 4. The count is now of any fifteen minutes (a list of times, not a window), and each counted request deletes up to twenty rows that are over; sections 1 and 4 agree; the inventory is part one's |
| D7 | Medium | Fixed: a pool of their own for these reads and counts (sections 1 and 3). No in-memory pre-check |
| D8 | Medium | Fixed: section 4 (an IPv4 address written as IPv6 is that IPv4 address; the shared source is defined and its cost said) |
| D9 | Medium | Fixed: P4 (a second line of four for confirmations and `changePassword`, served first); section 1 says what a flood still does. ADR 0008 is amended by part two |
| D10 | Medium | Fixed: section 9's sentence; section 1 says another site can keep a session from going idle |
| D11 | Medium | Fixed: section 3 (the `FOR SELECT` policies); section 4 (the grants of both tables; the removal trigger extended; K9) |
| D12 | Medium | Fixed: section 7, steps 3 and 5; cases T9, T10 |
| D13 | Medium | Fixed: section 8, steps 4 and 5 (one function for both kinds; dead and expired reset rows deleted at the user's next request). Used rows stay: section 1 |
| D14 | Low | Fixed by D6's change: with a count over any fifteen minutes the ADR's twenty, and so its four accounts, hold |
| D15 | Low | Fixed: section 1's first point; T23 is corrected by part three |
| D16 | Low | Fixed otherwise than suggested: on a changed hash, steps 4 and 5 are done once more (A11), so a sign-in at the moment of an upgrade succeeds and one after a real change is judged against the new password. A10's reason is corrected |
| D17 | Low | Fixed: step 6 and A12 (the cookie's session is ended, whoever's); "ended" is N2 and N3; N1 clears a cookie that was sent; how a cookie is cleared |
| D18 | Low | Said in section 1. Not exempted |
| D19 | Low | P2 now follows the schema (422 for what is not an address); the rest is listed in section 12 for parts two and three |
| D20 | Low | Fixed: the last paragraph before "The lockout" in section 4; section 11 |
| D21 | Note | Fixed: section 8 step 2 (a failure is logged, not retried; five seconds at shutdown); section 1 (the invited person); S5 and Q4 (the hour's boundary); A8 (not counted) |
