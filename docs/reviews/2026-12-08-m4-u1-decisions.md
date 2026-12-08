# Review of the decisions of M4 unit U1

Date: 2026-12-08. Reviewed: the amendments of that date to ADR 0002 and
ADR 0008, and ADR 0015 and ADR 0016, as first written. The reviewer was
an independent agent that did not write them, reading a copy of the
repository. The report is below as it was returned, unedited. The
author's response follows it.

## The report

Review of staged U1 decisions in /tmp/review-u1 (nothing changed; 12 tool calls).

## Findings

| id | Sev | Where | What is wrong (evidence) | Suggested change |
|---|---|---|---|---|
| A1 | High | 0002 amendment; 0008 "Limits" | The dashboard forwards `/api` "unchanged", so `apps/api` sees the dashboard container as the client unless that hop adds a forwarded-for header and is listed in `trustedProxies` (`apps/api/src/config.ts:23`, `server.ts:53`). Otherwise every user is one source: 20 sign-ins per 15 minutes for everyone. Neither ADR says so. | State that the hop adds the client address and must be a trusted proxy, with a test. Or have the edge proxy route `/api` straight to `api`. |
| A2 | High | 0015 "sent by the worker, from a job" | It does not say where the raw invitation/reset token lives between request and send. Only the hash is stored (T23, `auth_tokens`), and job payloads hold "identifiers only" (data-model, `jobs`). A builder must either put the token in the payload or cannot build the link. | Decide: the job mints the token and stores its hash at send time; say what a retry does. |
| A3 | Medium | 0008 hashing | The parameters fail with Node's default `maxmem` (32 MiB). Run here on 22.23.4: `ERR_CRYPTO_INVALID_SCRYPT_PARAMS ... memory limit exceeded`; it works with 128 MiB. The ADR never mentions `maxmem`. | Record the `maxmem` value. |
| A4 | Medium | 0008 "two hashes at once… the rest wait" | The queue is unbounded and the check order is unstated. At ~223 ms that is ~9 hashes/s per process; a few hundred sources within their limits (≈2.2/s per 100) fill it, and real sign-ins wait without end. Unstated: whether the source limit and lockout are checked before hashing, whether a locked account still hashes (api.md decision 1 hides locking), and whether reset, invitation and change-password share the slots. | Source limit before any hash; bounded queue with 429/503 and a wait limit; locked accounts hash the dummy; name the sharing. |
| A5 | Medium | 0008 forgery check 1 | "Every request that is not GET" includes `POST /webhooks/whatsapp`, which has no `Origin`. An absent or `null` Origin is undefined. Server-side calls from Next.js carry none. | Scope to `/api/v1`; absent or null is refused; mutations come from the browser only. |
| A6 | Medium | 0002 amendment | The Next.js process now relays every password and session cookie, yet "holds no secret", and the alternative is rejected on process-isolation grounds. Threat model F5 is "Browser → `api`" with no entry for this hop. | State it as a consequence; add a threat. |
| A7 | Medium | 0008 reset | "The same work for a known and an unknown address" is false: the known one writes a token and a job. T23 promises identical timing. Unstated whether a new reset invalidates earlier links (if so, the 3-per-hour cap lets an attacker block a victim's reset). | Make the work equal or record the residual; say earlier links stay valid. |
| A8 | Medium | 0008 audit log | `audit_log` is tenant-owned with a user actor; a failed sign-in for an unknown address has neither. Failed sign-ins are attacker-driven growth of an append-only table. Unstated whether the source address or attempted address is stored. | Define the entry; cap or aggregate. |
| A9 | Medium | 0016 placeholder guard | The guard matches the substring `local-only` (`packages/core/src/environment.ts`). A key of "32 random bytes" in hex or base64 cannot carry it; encoding is unstated. Confirmation names only the worker, though `api` holds the key too. | Fix the encoding and how the placeholder is recognised; guard both processes. |
| A10 | Medium | 0015 | "Tests… none opens a socket" contradicts Confirmation's "`smtp` adapter set against a local stand-in", an unnamed new component. "Over TLS" does not say STARTTLS is required or certificates verified. | Reconcile; require TLS and verification. |
| A11 | Medium | 0008 sources (T22) | A source is one address; an IPv6 /64 defeats it. One source can still lock four accounts per window. | Count IPv6 by /64; record the residual. |
| A12 | Low | 0016 | "Decrypted only by the worker and the daily check", but `checkChannel` is an API route and `api` holds the key. The key identifier is free text inside a `:`-delimited string and echoed in errors. | Name who runs `checkChannel`; restrict the identifier's characters. |
| A13 | Low | 0008 cookie | `__Host-`/`Secure` over `http://localhost` (compose, CI browser tests) is not accepted by every browser. Password "characters" and normalisation are undefined against the 1,024-byte cap. | State both. |
| A14 | Low | 0015 driver | NFR-V2 lists phone numbers, contact names and message bodies, not staff addresses. | Reword or extend NFR-V2. |
| A15 | Low | Form | README: a changed decision "gets a new record that supersedes"; 0002 and 0008 are amended in place. The 0002 amendment has no consequences or confirmation. | Note the amendment convention in the README. |

## Documents now disagreeing (unchanged by the diff)
- api.md §7: per-source and signed-in limits "Not set"; no reset-per-address row. §4: no Origin check, no `SameSite=Lax`, no password maximum.
- data-model: `user_sessions` lacks the CSRF token and a creation time; `channel_accounts` lacks last-four; `users.password_hash` format; nowhere for limit counters.
- threat-model: F5 flow and diagram; T40 says the fake-model and logged-email checks are "not built", while `standInModel` and `loggingNoticeWriter` exist in code; §7/§8 still list #156 as open.
- architecture: no `packages/email`; browser-to-api path.

## U1 "done when"
Every listed item is recorded. "Read by the maintainer" is not evidenced for row 69. #156's criteria are not quoted in the findings page ("every criterion but the last"); against threat-model §7's list all are addressed, subject to A7 and A8.

## Could not fault
- OWASP lists N=2^16, r=8, p=2 (from memory).
- `crypto.argon2` is absent on 22.23.4; engines is `>=22.18`.
- `productionProblems` and `trustedProxies` exist.
- 32-byte identifiers with SHA-256; constant-time compare; new identifier at sign-in.
- Random 96-bit GCM nonces at this volume; tenant and account as associated data.
- Last four characters in clear (matches api.md §6).
- No state-changing GET found in api.md.

## Not checked
- Package versions and licences (nodemailer, argon2): no network.
- The 223 ms timing.
- Whether Next.js rewrites add forwarded headers.
- The queue's actual retry waits against the 1-hour reset link.
- Issue texts beyond what the repository quotes.

## Author's response

Two High findings, both accepted and fixed; the fixes were then checked
by a second, narrow review, whose report is the next section. **The
other fixes were checked by the author only.**

| Finding | Severity | Response |
| --- | --- | --- |
| A1 | High | Fixed. Both amendments say that the dashboard adds the browser's address and must be a trusted proxy, with a test in U6, and what is done if the framework cannot be made to |
| A2 | High | Fixed. ADR 0015: the job makes the token and stores its hash; each attempt makes a new one; the lifetime runs from then |
| A3 | Medium | Fixed: `maxmem` of 128 MiB, checked by running it; the default refuses the parameters |
| A4 | Medium | Fixed: the order, the dummy hash for a locked account, the slots shared by every use, eight waiting for at most five seconds, then 503. What is left (many sources can still starve sign-in) is stated |
| A5 | Medium | Fixed: the dashboard's routes only; no `Origin` or `null` is refused |
| A6 | Medium | Fixed: stated as a consequence of ADR 0002's amendment; the threat is U6's to add |
| A7 | Medium | Fixed otherwise than suggested: a reset is answered before the address is looked up, so the time cannot depend on it; a new link does not end an earlier one |
| A8 | Medium | Fixed: what is written and for whom; nothing for an unknown address; a locked account's attempts are one entry |
| A9 | Medium | Fixed: base64; the example's value is a marked phrase, not a key; both processes refuse it in production |
| A10 | Medium | Fixed: the adapter's own test starts a server on the loopback address; TLS required and verified |
| A11 | Medium | Fixed: IPv6 by 64 bits; the four accounts stated |
| A12 | Low | Fixed: only the worker decrypts, held by a test on imports; who makes the first verification is U9's; the identifier's characters |
| A13 | Low | Fixed: the cookie on `http://localhost`; how a password is counted |
| A14 | Low | Fixed: the driver no longer cites NFR-V2 for it |
| A15 | Low | Fixed: the README says what an amendment is; ADR 0002's has consequences and a confirmation |
| The documents out of step | — | Listed in ADR 0008's amendment with the unit that changes each. **Not changed here.** T40's stale "not built" is added to U6's scope |
| "Read by the maintainer" | — | True of rows 62, 63 and 65, which the maintainer answered. **Not of row 69:** the figures and the choice of scrypt wait for it |

## The narrow report, on the fixes of A1 and A2

Returned by a second independent agent, unedited.

Verification of A1 and A2 in /tmp/review-u1b (nothing changed; 4 tool calls).

**A1: partly fixed.** Forwarding, the trust requirement, a named test (U6; ADR 0002 Confirmation) and the fallback (the edge proxy routes `/api` straight to `apps/api`) are all stated and agree across ADR 0002 and ADR 0008. Spoofing is not addressed: see N1.

**A2: partly fixed.** The bullet answers where the token lives, and agrees with `jobs` (identifiers only) and with the 7-day and 1-hour lifetimes of US-D10. It does not contradict ADR 0008: "replaces the hash" is within one request's row, while "does not end an earlier one" is across rows. Neither record says so. Gaps: N2 to N4.

**New findings**

- **N1 (Medium; ADR 0002 amendment, ADR 0008 "Limits").** "Adds the browser's address" is loose, and wrong with an edge proxy in front, where the dashboard's peer is that proxy. `server.ts:57` passes an address list to `trustProxy`, which is only safe if the dashboard appends its connection's peer address. If it copies or sets a value from the incoming header, a browser can name its own source.
  - Suggested: state that the dashboard appends its peer address and never replaces the header or reads its leftmost entry; that `PSA_TRUSTED_PROXIES` lists the dashboard and the edge proxy by address; and that the U6 test sends a forged `X-Forwarded-For` and checks it is not counted.
- **N2 (Medium; ADR 0015 token bullet).** A retry after the link was used is unstated (worker stops after sending, before the job is marked done). The job would store a new hash on a used row and email a second live link, breaking "used once".
  - Suggested: the job does nothing if the row is used or expired.
- **N3 (Medium; same bullet).** If an attempt is delivered but reported failed, the retry kills the delivered link; if the later attempts then fail, the person holds only a dead link. The text covers only a "lost" email.
  - Suggested: state this as a consequence, and that the hash is committed before the send.
- **N4 (Low; `data-model.md:110-113`, ADR 0008 "out of step" list).** `auth_tokens` now needs a nullable `token_hash` and `expires_at`, and one row per reset request. It is not on the list.
  - Suggested: add it, for U2/U4.
- **N5 (Low; review file line 61).** It promises the second review's report as "the next section"; there is none.

**Not checked**
- Whether Next.js rewrites append or overwrite the header.
- The `proxy-addr` right-to-left walk: from memory, not run.
- The queue's retry waits.
- ADR 0016 and findings A3 to A15.

## Author's response to the narrow report

No High finding. Both were "partly fixed", by three Medium gaps, each
now closed in the text. **These last fixes were checked by the author
only.**

| Finding | Severity | Response |
| --- | --- | --- |
| N1 | Medium | Fixed: the dashboard appends the address of whatever connected to it, never replaces or reads the header; the API trusts the dashboard and any proxy in front by address; U6's test forges a header |
| N2 | Medium | Fixed: a job that finds its row used or expired does nothing |
| N3 | Medium | Fixed: stated as a consequence; the hash is committed before the send |
| N4 | Low | Fixed: `auth_tokens` is on ADR 0008's list |
| N5 | Low | Fixed: this section |
