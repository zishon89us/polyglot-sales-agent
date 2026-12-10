# Gate 4 review: the email package (M4 unit U3, first part)

Date: 2026-12-10. Reviewed: the package's first commit (`3e9aa95`),
twice, and then, narrowly, the fix of its two High findings
(`df35337`). Each reviewer was an independent agent that did not write
the code, working in a copy of the repository against an SMTP server of
its own on the loopback address.

**Why two full reviews.** The environment restarted while the first
reviewer worked, and a second was started in the belief that the first
was lost. Both finished. They did not see each other's work, and they
found the same two High faults. All three reports are below as they were
returned, unedited. The author's response follows them.

## The first report

Gate 4 review of U3 (`packages/email`), in `/tmp/review-u3`. Baseline: 51 tests pass; working tree left clean.

## Findings

**R1 — High — `packages/email/src/index.ts:52`, `smtp.ts:105`**
`ADDRESS` admits `! # $ % & ' ( ) * + - . / 0-9 = ? A-Z ^ _ ` a-z { | } ~`. nodemailer reads `(`…`)` as a comment and rewrites the recipient, so mail goes to an address other than `to`. Run against a loopback server:
- `a(x)b@example.com` → `RCPT TO:<b@example.com>`, header `To: a <b@example.com>`
- `a@b(c)d.com` → `RCPT TO:<a@b>` (another domain)
- `a@(evil.org)example.com` → display name `"evil.org"`

Each was delivered and reported `refused / smtp-recipient`. Migration 0021's check admits parentheses, so stored addresses can reach this.
Fix: drop `(` and `)` from the class (consider `%`, `!`, backtick, trailing dot too), and pass `to: { name: "", address }` plus an explicit `envelope`.

**R2 — High — `smtp.ts:105`**
The `accepted` check compares against the raw string, but nodemailer normalises. `Owner@Example.COM` → RCPT `Owner@example.com`, delivered, reported `refused`. `a.@example.com` and `a)@example.com` likewise (quoted local part). `index.test.ts:25` blesses `Owner.Name+tag@Example.com`. A live link is delivered while the caller is told "refused for good".
Fix: judge by `info.rejected.length === 0 && info.accepted.length === 1`; add a test.

**R3 — Medium — `smtp.ts:71-83`**
Session and configuration failures become `refused`, so they are never retried: AUTH 535 → `refused smtp-535`; greeting 554 → `refused`; STARTTLS answered 502 → `refused smtp-502`; EHLO 500 → `refused`. A rotated password silently kills every invitation and alert.
Fix: `refused` only when `command` is MAIL FROM, RCPT TO or DATA; otherwise `failed`.

**R4 — Medium — `smtp.test.ts`, ADR 0015 Confirmation**
The ADR asks for the adapter's test "with TLS refused and accepted". No test completes STARTTLS or meets a bad certificate; `rejectUnauthorized` is asserted only as an option value. My self-signed STARTTLS run gave `failed smtp-esocket` with nothing sent after STARTTLS, so behaviour is right but untested.

**R5 — Medium — `AGENTS.md:133`**
The commit says only "Adds nodemailer 10.6.4". No vulnerability check is recorded anywhere, and the ADR's promised re-check in this PR is absent.

**R6 — Low — `smtp.ts:31,43-57`**
"How long one attempt may take, in all" is false: three separate phase timers, and `socketTimeout` is an inactivity timer (by code reading). `dnsTimeout` is unset but capped by `connectionTimeout`.

**R7 — Low — `index.ts:37,64,132`; `smtp.ts:71`**
`send` can throw: a non-string `to` or missing `text` (TypeError from `emailProblem`), a throwing `write` in `logSender`, `createTransport` outside the `try`, a null rejection in `reasonOf`.

**R8 — Low — false or loose statements**
- `index.ts:49`: "as the users' table takes an address". 0021 also admits `" , : ; < > [ \ ]` and requires lowercase.
- `smtp.ts:2`: "the only file … that names that library". `package.json` and `boundary.test.ts` do too; architecture.md's "one file of it" likewise.
- The boundary scan covers `apps`, `packages`, `tools`, `evals` only, not root files.

**R9 — Low — `index.ts:107`**
`answerNext({kind:"accepted"})` is untested. `sent` is the live mutable array.

**R10 — Low — `smtp.ts:52`**
A user with no password sends an empty password. EHLO announces `os.hostname()` to the provider.

## Mutants
Killed: requireTLS false, rejectUnauthorized false, the `emailProblem` call dropped (smtp, log, memory), refused/failed swapped, loopback gate dropped, `localhost` admitted, disableFileAccess/UrlAccess, the `from` check, minVersion, `secure`, logger/debug/pool, reply text in `reason`, control characters, subject and text limits, address with space, quote or two `@`.

Survivors:
- `ADDRESS` admitting `,`
- `ADDRESS` admitting `<` `>`
- `ADDRESS` admitting `:` `;` (each rejecting test also fails for another reason)
- the `accepted` check dropped
- `transport.close()` dropped
- timeouts ignored
- `code` pattern dropped in `reasonOf`
- `permanent` = any 5xx (503 untested)
- `ADDRESS_MAX_BYTES + 1`
- memory `accepted` not stored

## Could not fault
- Subject and text injection: CR, LF, U+2028/9 refused; dot-stuffing correct (`.\n`, `\n.\nQUIT` arrive as one message, no extra command); encoded-word subjects are re-encoded.
- STARTTLS: sent even when unadvertised; a non-220 reply aborts; `ignoreTLS`/`opportunisticTLS` are reset by the library under `requireTLS`; HELO fallback refused; `tls` options reach the upgrade. No AUTH or MAIL before TLS in four hostile scripts.
- Loopback gate: only the literals `127.0.0.1` and `::1`.
- `reason` carried no reply text or address in 21 scripted cases. 4xx at RCPT → failed; 5xx at DATA → refused; timeout → `failed smtp-etimedout`.
- nodemailer: MIT-0, no dependencies, no install scripts, Node ≥20 (repo ≥22.18); pinned exactly in `package.json` and the lockfile with integrity.
- Tests bind and connect only to 127.0.0.1.

## Not checked
PR body; registry or advisory data (no network); DNS-failure path (read only: EDNS → failed); implicit-TLS run; "first dependency of M4" and "before M3 closed" in STATUS and the plan; CI flakiness beyond the closed-port reuse race in "no server there".

Experiment scripts and outputs are in `/tmp/exp-u3`.

## The second report, of the same commit

Gate 4 review of HEAD 3e9aa95 in /tmp/review-u3. On arrival `smtp.ts` carried a leftover mutant (refused/failed swapped); restored with `git checkout -- .`. Tree is clean now. 51 tests pass in about 0.6 s. All scenarios below were run against a local fake SMTP server on 127.0.0.1.

## Findings

**R1 High — packages/email/src/smtp.ts:105 (`info.accepted.map(String).includes(email.to)`)**
A delivered message is reported `refused` whenever nodemailer normalises the address. `A@EXAMPLE.COM` gives `RCPT TO:<A@example.com>`, the message is taken, and the result is `{refused, smtp-recipient}`. The same happens for `Owner.Name+tag@Example.com`, which index.test.ts:25 asserts is valid, and for `a..b@example.com` (sent as `"a..b"@…`). This breaks ADR 0015's "accepted": a live link is delivered and the job is told "refused for good".
Fix: drop the comparison (nodemailer already throws when the one recipient is rejected) or check `info.accepted.length === 1 && info.rejected.length === 0`. Add a mixed-case-domain test.

**R2 High — packages/email/src/index.ts:52 (`ADDRESS`)**
The class admits `! # $ % & ' ( ) * + - . / 0-9 = ? A-Z ^ _ backtick a-z { | } ~`. `(` and `)` are RFC 5322 comments to nodemailer's parser, so the field is read as something else:
- `a(b)@example.com`, `a@(x)example.com`, `a@example.com(c)` all give `RCPT TO:<a@example.com>` with header `To: b <a@example.com>`. Mail goes to a mailbox other than the string given, with a display name the caller chose, and R1 then reports it `refused`.
- Migration 0021 admits parentheses, so `victim(1)@x` and `victim(2)@x` are distinct users that both mail `victim@x`, bypassing the unique index.
- `from: "(x)@example.com"` passes the constructor and sends `MAIL FROM:<""@example.com>`; `from: "a@example.com(Bank)"` sends `From: Bank <a@example.com>`.
- `(a@example.com)` gives `failed, smtp-eenvelope`, so it is retried for nothing.

Fix: exclude `(` and `)`; pass `to`/`from` as `{ name: "", address }` and set `envelope` explicitly, so nothing is parsed.

**R3 Medium — smtp.ts:77-80 (`reasonOf`)**
Session and configuration errors are classed as a permanent refusal of the message, so the job never retries:
- AUTH 535 gives `refused smtp-535`; MAIL 530 "auth required" gives `refused smtp-530`; greeting 554 gives `refused smtp-554`.
- A server (or an on-path attacker) that strips STARTTLS gives `refused smtp-502`.

Fix: treat as permanent only a 5xx reply to MAIL, RCPT or DATA (the error's `command` field); everything else is `failed`.

**R4 Medium — smtp.ts:31 and :55-57**
"How long one attempt may take, in all" is false. `socketTimeout` is an idle timeout, so a server trickling bytes after the greeting holds the job without bound; set-up alone may take up to about 2× `timeoutMs`. Fix: an overall deadline (AbortSignal or timer plus `transport.close()`), or correct the comment.

**R5 Low — smtp.ts:96**
`createTransport(built)` is outside the `try`. `send` also throws a TypeError for a non-string `to` or `subject`, or a null email, although the interface says it does not throw.

**R6 Low — index.ts:55-57**
- A subject may hold bidi/format characters (U+202E, U+FEFF) and a literal `=?utf-8?B?…?=`, which is sent raw and decoded by the reader.
- A lone surrogate in text passes and is sent as U+FFFD.

**R7 Low — index.ts:49-51**
The comment "as the users' table takes an address" is false: the table's class `[!-?A-~]` also admits `" , : ; < > ( )` and requires lower case.

**R8 Low — index.ts:132 (`logSender`)**
A `write` that throws makes `send` reject; untested.

**R9 Low — dependency record**
AGENTS.md:133 asks for licence, maintenance and known vulnerabilities, recorded in the pull request. ADR 0015 holds licence, publish date, dependencies and Node version, and promises "checked again" in U3. The commit records no vulnerability check and no re-check.

**R10 Low — docs/design/architecture.md:198**
"one file of it names the SMTP library": three files do (package.json, boundary.test.ts, smtp.ts).

**R11 Low — packages/email/src/boundary.test.ts:14**
The scan skips the root `package.json` and root config files, and a computed import (`"node"+"mailer"`) passes it.

## Mutants

35 made, 28 killed. Survivors:
- `ADDRESS` widened to admit `,` (`a,b@x` passes), `< >`, `: ;`, or `[ \ ]`: four survivors, because no test has one of these with a single `@`.
- `transport.close()` dropped.
- The `accepted` check dropped.
- `permanent` computed as any 5xx (503 untested).
- The three timeouts dropped.

Killed include: requireTLS false, rejectUnauthorized false, minVersion dropped, emailProblem dropped (each of the three senders), refused/failed swapped, loopback gate dropped or any-IP, disableFileAccess/UrlAccess dropped, logger true, from check dropped.

## Could not fault

- **TLS:** `requireTLS` overrides `ignoreTLS`/`opportunisticTLS` in the library (smtp-connection:130); STARTTLS merges `options.tls`, so `rejectUnauthorized` applies. No AUTH, MAIL or DATA goes out before the upgrade: without STARTTLS, with STARTTLS 454, and with a garbage handshake the server saw only `EHLO,STARTTLS`.
- **Loopback gate:** only `127.0.0.1` and `::1` pass; `[::1]`, `0x7f.1`, `127.1`, `localhost.`, `::ffff:127.0.0.1`, `2130706433`, `::1%lo` are refused.
- **Injection:** dot lines are stuffed (`.\nRSET\n…\n.` arrives as one message); CR/LF, comma, `<>`, `:;`, quote, `[]`, backslash and non-ASCII are refused in addresses.
- **Classification:** RCPT 451 failed; RCPT 550, DATA 554/552 refused; 421, timeout, DNS, TLS failed. `reason` was only ever `smtp-<digits>` or a lower-cased library code.
- **Dependency:** pinned exactly in package.json and lockfile (with integrity); MIT-0, no dependencies, no install scripts, Node >=20.
- **Tests:** only 127.0.0.1 sockets, ephemeral ports.
- STATUS, plan and AGENTS lines are true.

## Not checked

- Registry or advisory data (no network).
- A real TLS handshake with a bad certificate (no certificate tooling used).
- Pooled or proxy code paths.
- `memorySender.answerNext` beyond the mutants above.
- The pull request body.

## Author's response to the two reports

Two High findings, the same two in both, each run by both reviewers.
Both fixed; the fix was then checked by a third reviewer. **The other
fixes were checked by the author only,** by tests and by ten mutants,
of which nine were caught and one is a check no test can reach (noted
in the code).

Numbers are the first report's; the second's are in brackets.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 (R2) | High | **Fixed.** An address is letters, digits and `._+-` before the @ and a host name with a dot after it; it is given to the library as an address and nothing else, with the envelope set. `from` is checked the same way |
| R2 (R1) | High | **Fixed.** The count of recipients the server took is read, not the spelling; a test with a host in capitals |
| R3 (R3) | Medium | Fixed: only a reply to MAIL FROM, RCPT TO or DATA is for good; a sign-in, a greeting and 503 have failed for now |
| R4 | Medium | Fixed: the adapter is tested over STARTTLS with a certificate made for the run, refused when nobody vouches for it and accepted when it is trusted. The tests need `openssl` on the machine |
| R5 (R9) | Medium | In the pull request: licence MIT-0; no dependencies and no install scripts; pinned at 10.6.4, published 2026-12-06 by the library's one maintainer, two newer patch releases since; `pnpm audit --prod` on 2026-12-10: no known vulnerabilities |
| R6 (R4) | Low/Medium | Fixed: the comment says what each wait is, and an attempt has a deadline of three waits |
| R7 (R5, R8) | Low | Fixed: a sender does not throw for a value against the types, a log that cannot be written, or a transport that cannot be made |
| R8 (R7, R10, R11) | Low | Fixed: the comments and the architecture say "one source file imports"; the scan reads the root package file; a computed import is said to pass it |
| R9 | Low | A test for an accepted answer told in advance. `sent` stays the live list: it is a test's tool |
| R10 | Low | Fixed: a user and its password are set together or not at all; the server is greeted with the sending domain |
| (R6) | Low | Fixed: a subject with a character that is not shown, an encoded word written by hand, or half a character is refused; so is half a character in a text |
| Survivors | — | Each address mark now has a test with one @; 503; the deadline; the longest address. Left: `transport.close()` dropped (no test sees it), and the count check (the library throws first) |

## The narrow report, on the fixes of the two High findings

## Verification of `packages/email` at HEAD df35337 (/tmp/review-u3b)

Method: scratch vitest file with a fake SMTP server on 127.0.0.1 (now deleted; `git status` clean), plus reading nodemailer 10.6.4 `dist/esm`.

**H1: fixed.**
- Ran 56 hand-picked strings and 250 random strings over `[abAB01._+-]@[abAB01.-x].tld` through `emailProblem`, then every passing one through `smtpSender` twice: as `to` and as `settings.from`.
- Every passing string produced exactly one `MAIL FROM:<…>` and one `RCPT TO:<…>`, and a bare `To:`/`From:` header equal to the input with only the host lower-cased. No display name, second recipient, extra header or extra command.
- Passing and sent verbatim: `a+@`, `a-@`, `a_@`, `a--b@`, leading digit, `ex--ample.com`, valid and invalid `xn--` labels, 63/64/200-char labels, 240-char local part, upper case.
- Rejected: leading `+ - _`, `a.@`, `..`, numeric final label, `b.xn--p1ai`, trailing dot or newline, non-ASCII, parentheses.
- The object form skips `addressparser` (`mime-node/index.js:1132`). The `envelope` strings do still pass through it (`_parseEnvelopeAddresses`), but nothing `ADDRESS` admits is an operator to it.
- `from` goes through the same `emailProblem` check (smtp.ts:61).

**H2: fixed.**
- `Owner@EXAMPLE.Com` → `accepted`.
- RCPT 550 → `refused smtp-550`; RCPT 451 → `failed smtp-451`; RCPT 503 and 421 → `failed`.
- MAIL 550, DATA 554, end-of-data 552/550 → `refused`; end-of-data 452 → `failed`.
- Same results with `PIPELINING` advertised, including RCPT 550 followed by 354 to DATA (library sends an empty `.`, result `refused`).
- No path found where the server took nothing and the result was `accepted`.

**Item 3**
- `pnpm exec vitest run packages/email`: 87 passed.
- `err.command` strings are exactly `'MAIL FROM'`, `'RCPT TO'`, `'DATA'` (smtp-connection/index.js:1831, 1853, 1917, 1955, 1979). LMTP per-recipient errors also use `'DATA'`; pipelined refusals reuse the same errors. A real 550 at RCPT stays `refused`.
- No unhandled rejection; the timer is cleared.

**N1 (Medium), smtp.ts:155-175: the deadline does not close the connection.**
- `SMTPTransport.close()` only emits `'close'` (smtp-transport/index.js:353); it does not touch an in-flight connection.
- Scenario: server sends `250-wait` every 40 ms after RCPT or EHLO, `timeoutMs` 150. `send` returned `smtp-deadline` at 450 ms, but the server-side socket was still open 2.5 s later and stays open as long as the trickle continues. Each such attempt leaks a socket and a pending promise.
- Suggested change: pass `signal: AbortSignal.timeout(deadlineMs)` (or an `AbortController` aborted by the timer) to `sendMail`. Directly against nodemailer this rejected with `EABORT` and closed the socket. `reasonOf` would map it to `failed smtp-eabort`; map it to `smtp-deadline` if that name matters.

**N2 (Low), index.ts:58:** `ADDRESS` admits host labels over 63 characters and local parts over 64; they are sent as-is. Harmless to routing; add length bounds if wanted.

**Not checked:** real TLS/STARTTLS paths, AUTH failures, DNS, LMTP at runtime (not enabled by `transportOptions`), non-loopback hosts, the subject/text checks, `index.test.ts` coverage quality.

## Author's response to the narrow report

Both High findings: fixed. No new High finding. **These last fixes
were checked by the author only.**

| Finding | Severity | Response |
| --- | --- | --- |
| N1 | Medium | Fixed: at the deadline the library is told to stop by a signal, which closes its connection. The test now waits for the server's side to see the connection closed; without the signal it fails |
| N2 | Low | Fixed: a name of at most 64 characters and parts of a host name of at most 63 |
