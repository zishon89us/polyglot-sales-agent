# Gate 4 review: the owner's invitation (M4 unit U3, third part)

Date: 2026-12-13. Reviewed: the part's first commit (`063669e`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database, with no
network. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Gate 4 review: M4 U3, the owner's invitation"

**No High finding.** The token does not reach a log, job row, operator-log row or column; the link cannot be made to point elsewhere. There are four Medium findings: two in the ops command's failure path, one audit omission against ADR 0008, and one test that does not test what it names.

## What I ran
- Baseline, from `/tmp/review-inv`: `staff.test.ts` 14 passed, `email.test.ts` 74 passed, `ops.test.ts` 95 passed, `environment.test.ts` 40 passed.
- 31 mutants, one at a time, each restored with `git checkout`: 23 killed, 8 survived.
- Two scratch test files (since deleted):
  - Against the database: a deterministic race, a removed user, addresses at the limits, overlapping issues, the real clock.
  - In the worker: 31 `PSA_DASHBOARD_URL` values, 29 tenant names through `invitationEmail` and `emailProblem`, 17 edge addresses through both address rules.
- My random address fuzz (400,000 strings) produced 0 accepted addresses, so it proves nothing; question 6 rests on reading and the 17 edge cases.
- `git status --short` is empty at the end.

## Findings

| ID | Sev | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| R1 | Medium | `apps/ops/src/commands.ts:334`; `apps/ops/src/main.ts:98-106` | `tenant create --owner-email` creates the tenant, then `inviteOwner` can throw a database error (application role unreachable, wrong password: `app()` only checks the variable is non-empty). The operator sees `ops: the command failed (<code>)` with no tenant identifier. A retry makes a second tenant. | By reading, not run: only `NotInvited` carries the id; `main.ts` hides any message not starting `ops: `. | Catch any error after `createTenant` and rethrow an `ops:` error naming the id; or probe the app connection before creating. |
| R2 | Medium | `packages/db/src/operator.ts:71`; `apps/ops/src/ops.test.ts:1466-1469` | When the tenant is created but the invitation is refused, the finished record has `subject_id` NULL. The tenant's name is never recorded either, so the operator log has no link from that command to the tenant it made. The note's "its record says why" is true, but the record does not say which tenant. | The test pins `["finished", "owner-address-taken", null]`. | Record the subject on this failure path, or put the tenant id in the outcome. |
| R3 | Medium | `packages/db/src/staff.ts` (whole file); `docs/adr/0008-dashboard-authentication.md:266-270` | ADR 0008 says "an invitation sent" is written to the tenant's audit log with the user as subject. `inviteOwner` writes no audit row, and the note's "Not done" does not say so. | `grep -n audit packages/db/src/staff.ts` returns nothing. | Write the row (actor NULL), or state the gap in the note and amend the ADR. |
| R4 | Medium | `packages/db/test/staff.test.ts:165` | Test I7 does not reach the savepoint / unique-violation path it is named for. | Mutant `ac` (on 23505 return `address-taken` without re-reading) passed `staff.test.ts` 4 runs of 4. In my 20-pair loop under that mutant, 19 pairs returned `address-taken`, so the path is reachable but not from I7. The real code is correct: with a held uncommitted insert, same tenant gives `invited, again: true`; other tenant gives `address-taken`. | Make I7 deterministic: hold an uncommitted insert on a second connection, as I did. |
| R5 | Low | `packages/db/src/staff.ts:60`; note §3 last line | "A removed user's address is free again … case I1" is true but untested. | Mutant `o` (drop `removed_at IS NULL`) survived. My run on real code: `invited, again: false`, two user rows, the old job gets `nothing`. | Add the test. |
| R6 | Low | `packages/db/src/staff.ts:98` | The DELETE's `kind = 'invitation'` is unpinned; without it an unused reset would be deleted. | Mutant `d` survived all three files. Real code keeps the reset (my run). | Add a reset row to I2. |
| R7 | Low | `apps/worker/src/email.ts:323` | Nothing pins that a thrown error holds no token. Harmless today: `failJob` stores only `errorCode`, and `main.ts:189` logs no message. | Mutant `e1` (link as the error's message) survived. | Assert the rejected error's message and code lack the token in W3/W4. |
| R8 | Low | `apps/ops/src/commands.ts:347` | The early check for `PSA_DB_APP_URL` on `tenant create --owner-email` is untested. Without it the tenant is created and then the command fails. | Mutant `v` survived. | Test: no app role means no tenant and no record. |
| R9 | Low | `apps/worker/src/email.ts:34-50` | `originOf` accepts more than "nothing after the host and port" says, silently normalised. The result is always `url.origin`, so no path, query or credentials get through; this is laxness, not a hole. | Accepted: `https://d.example.com/..`, `/%2e%2e`, `/\u0000`, `https:d.example.com`, `https://@d.example.com`, `https://d.example.com;x`, `https://0x7f.1` (becomes `https://127.0.0.1`, passes the production https test). Refused: `\@evil.example`, `//`, userinfo, `?`, `#`, ftp. | Require `text` to equal `url.origin`, with an optional trailing `/`. |
| R10 | Low | `apps/worker/src/email.ts:262-273, 290-296`; note W9 | W9 overclaims "no hidden mark". Invisible characters outside Cc/Cf pass: U+3164, U+2800, U+034F, U+115F and private-use give "You are invited to  on Polyglot…". A URL as the name (`http://evil.example/login now`) is placed in subject and body, where mail clients link it. Only the operator sets names today; this matters once owners can rename (U8). | My 29-name run: all pass `emailProblem`, so no name can kill a tenant's invitations; longest subject 163 units, under 200. | Narrow the claim; consider dropping `://` or dots from names in email. |
| R11 | Low | `apps/worker/src/email.ts:167-172, 312`; `docs/adr/0015-email.md:155-158` | `sendOnce` counts runs, not sends. Each `no-dashboard-address` run (W7) uses one, so after three such runs the first failed send is final. The ADR says three attempts that reached the server. | By reading; `JOB_MAX_ATTEMPTS` is 6. | Say so in the note's W7 row. |
| R12 | Low | `docs/adr/0008-dashboard-authentication.md:234` | "An invitation is answered alike whether or not the address already has an account anywhere" is not amended for the operator, who is told `address-taken`, `has-account`, `not-an-owner`. The note is honest about it; the ADR is not. | Commit touches ADR 0011 and 0015, not 0008. | One line in ADR 0008. |
| R13 | Note | `apps/worker/src/email.ts:6-8` | Stale header: "Not here yet: the invitation…". | — | Edit it. |
| R14 | Note | `packages/db/src/staff.ts:156-166` | Two overlapping runs of one job both get `issued` and both send; the last commit wins, so one delivered link is dead. If the slower send arrives last, the newest email is the dead one. ADR 0015 covers reruns but not this ordering. | My run: both `issued`, one hash left, about 7 days remaining. | Mention in the note. |
| R15 | Note | `packages/db/src/staff.ts:168` | `auth_tokens_times_in_order` fails only when `now` precedes `created_at`. Real code uses `clock_timestamp()` after the row's `now()`, so only a clock stepped back over 7 days hits it. | Passing year 2000 gives 23514. | None. |
| R16 | Note | `packages/db/src/staff.ts:163` | The `found.removed` check and the `FOR NO KEY UPDATE` in `issueInvitationLink`, and the constraint-name test at line 81, are unpinned. The first is redundant today: removal deletes unused tokens. | Mutants `n`, `t`, `ab` survived. | Optional. |

Answers with no finding:
- **Q1:** the token is `randomBytes(32)` from `node:crypto` when no source is given; only its SHA-256 is stored; the payload holds `tokenId` only.
- **Q2:** lock order is user, then `auth_tokens`, then jobs in both functions, matching removal; an agent with no password gets `not-an-owner`; a used token is never deleted.
- **Q5:** the address is never recorded or printed; refusals do not repeat input; `tenant create` without `--owner-email` never asks for the app role; the usage text is accurate.
- **Q6:** the two address regexes are identical apart from case, with the same length rules. No address `isStaffAddress` takes is refused by the table's CHECK; a 254-byte address and seven others were inserted successfully (an eighth edge address was correctly refused by `isStaffAddress`).

## Mutants

| Mutant | Result | By |
|---|---|---|
| (a) drop `used_at IS NULL` | killed | staff L3; email W5 |
| (b) drop expiry condition | killed | staff L5 (email tests do not) |
| (c) drop the DELETE | killed | staff I2, I7; email W6; ops "again" |
| (d) drop `kind = 'invitation'` in the DELETE | **survived** | — |
| (e1) link in the thrown error's message | **survived** | — |
| (e2) store token bytes, no hash | killed | email W1, W2, W3 (5 tests) |
| (f) drop pathname check | killed | email "…/app is refused" |
| (g) `ownerEmail` in `tenant create` record | killed | ops, 3 tests |
| (g2) same in `owner invite` | killed | ops, 3 tests |
| (h) accept http in config | killed | email "production refuses the log writer…" only |
| (i) skip `has-account` | killed | staff I3; ops |
| (j) drop `?`/`#` text check | killed | email, 2 tests |
| (k) drop username/password check | killed | email |
| (l) drop `=?` replacement; (y) drop 60 limit; (aa) keep Cf/Cs | killed | email W9 |
| (m) no-dashboard final | killed | email W7 |
| (n) drop removed check in issue | **survived** | — |
| (o) drop `removed_at IS NULL` in invite | **survived** | — |
| (p) lifetime 8 days | killed | staff L1 |
| (q) skip `not-an-owner` | killed | staff I4 (ops does not) |
| (r) constant token when no source | killed | email W2 |
| (s) `?t=` instead of `#` | killed | email W1–W3 |
| (t) drop user lock in issue | **survived** | — |
| (u) one generic refusal code | killed | ops, 2 tests |
| (v) `tenant create` does not pre-check app role | **survived** | — |
| (w) drop kind filter in issue | killed | staff L4 |
| (x) bad payload not final | killed | email W8 |
| (z) `again` always false | killed | staff I2; ops |
| (ab) any 23505 treated as the address index | **survived** | — |
| (ac) no re-read after 23505 | **survived** | — |

## What I did not check
- R1 and R11 are from reading; I did not run the ops binary against an unreachable application role.
- The SMTP sender's `reason` strings and how a real mail server encodes a non-ASCII subject.
- The other isolation levels: `withTenant` issues a plain `BEGIN`, so I assumed the server default is READ COMMITTED.
- `worker.test.ts` beyond mutants h and r; `make check`; the end-to-end run.
- `docs/design/data-model.md` and `api.md` section 4 beyond the lines this commit changed; I saw no contradiction in those.
- Whether the API process needs `PSA_DASHBOARD_URL` too.
- My mutant script is left in `/tmp/mutrun`, outside the repo.

---

## Author's response

Written by the agent that wrote the code, on 2026-12-13. No High
finding, so no narrow review was asked for. **Every fix below was
checked by the author only**, by the tests named and, for R4, by
running the reviewer's mutant again.

| ID | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed: any failure after the tenant is made is rethrown as `TenantWithoutOwner`, whose message names the tenant and says not to create it again. Test: a constraint that refuses the owner's row (23514) |
| R2 | Medium | Fixed: `recorded` keeps a failure's `subjectId` when it is an identifier; the two failing paths of `tenant create` now record the tenant |
| R3 | Medium | Fixed: `inviteOwner` writes `user.invited` to the tenant's audit log, with the user as subject, no actor and no address. Test I1 |
| R4 | Medium | Fixed: I7 holds an uncommitted row on a second connection, for this tenant and for another. The reviewer's mutant `ac` now fails I7 (run once) |
| R5 | Low | Fixed: test I8 |
| R6 | Low | Fixed: I2 holds a reset, which stays |
| R7 | Low | Fixed: W3 asserts that what the handler throws holds no token |
| R8 | Low | Fixed: a test that no tenant is made and nothing recorded |
| R9 | Low | Fixed: the setting must be written as the address it is read as (an optional trailing slash and upper case aside), with a plain host name. The reviewer's seven values are in the refused list |
| R10 | Low | The claim is narrowed in the note (W9 and section 1). The characters are not filtered: left to the unit that lets an owner rename a tenant |
| R11 | Low | Said in the note, section 1 |
| R12 | Low | Fixed: one sentence in ADR 0008 |
| R13 | Note | Fixed |
| R14 | Note | Said in the note, section 1 |
| R15 | Note | Nothing done |
| R16 | Note | Not done: three survivors (`n`, `t`, `ab`) are left unpinned. The reviewer calls the first redundant today |
