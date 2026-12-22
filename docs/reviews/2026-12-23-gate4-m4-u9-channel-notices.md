# Gate 4 review: M4 U9, the two channel notices

No High finding. Three Medium findings: nothing bounds what the application role can make the worker send, and two guards have no test that fails without them. The code follows K19, K20, D9 and E19 in every case I ran.

## What I ran

All inside `/tmp/review-t`, one vitest at a time; `git status --short` is empty at the end.

**The copy does not test itself as shipped.** `/tmp/review-t/node_modules` is a symlink to `/home/claude/polyglot-sales-agent/node_modules`, so `@polyglot-sales-agent/db`, `core` and `email` resolve to the original repository, not the copy. My first mutant run therefore "passed" every mutant in `packages/db`. I compared nine files with `cmp` (the files under review plus the harness, `core` and `email` sources); all were identical. I then ran everything with a vitest config kept outside the repository (`/tmp/g4/vitest.config.ts`) that maps each `@polyglot-sales-agent/*` import to the copy's own source. All results below are from that config.

| Run | Result |
| --- | --- |
| `vitest run apps/worker/src/channel-notice.test.ts` (as instructed, imports resolve to the original) | 1 file, 10 passed (10) |
| Same file, imports mapped to the copy | 1 file, 10 passed (10) |
| `apps/worker/src/email.test.ts`, mapped | 1 file, 82 passed (82) |
| 16 mutants against `channel-notice.test.ts`, mapped | 10 killed, 6 survived (table below) |
| Scratch probe file `apps/worker/src/zz-gate4.test.ts` (8 probes X1–X7 and X10, since deleted) | 8 passed; values quoted in the findings |

## Findings

| Id | Severity | File:line | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| G1 | Medium | `apps/worker/src/email.ts:427-463`, `467-475`; `packages/db/src/jobs.ts:413-426` | Nothing bounds the notices the application role can queue. Each `channel-number-held` job becomes one operator email with no state check at all. Each `channel-unverified` job naming the tenant's real, unverified credentials becomes one email to the tenant's notification address plus one alert. The application role can update that address and the tenant's `name` (migrations 0007:93, 0023:26), and the address is not confirmed. | X1: 25 jobs inserted as the application role (payload naming tenant b) gave 25 operator emails, all naming tenant a. X2: 20 extra jobs after one real refusal gave 21 emails to `victim@example.org` and 21 alerts. The subject was "The assistant cannot send or receive for you. Your bank needs you at http://evil.example/login now". What does hold: the alert always names the job's own tenant; another tenant's account is not found; `inSubject` caps the name at 60 characters on one line. | Make "once" the worker's too: record the `credentials_id` a notice was sent for and skip a repeat. Do not raise an alert while one of the same kind and tenant is queued (a partial unique index, or a check in `raiseChannelAlert`). Or record the limit as accepted in the note. |
| G2 | Medium | `apps/worker/src/email.ts:472-473`; `apps/worker/src/channel-notice.test.ts:285-316` | The comment says the payload's tenant is not read, but no test fails if it is. This is the only guard against alerting about another tenant. | Mutant M7 (tenant taken from `job.payload.tenantId`) passes 10 of 10. `storeCredentials` always queues a payload equal to the job's tenant, so the test cannot tell the two apart. | Add a case: a `channel-number-held` job of tenant a whose payload names tenant b; the alert must name a. |
| G3 | Medium | `packages/db/src/channel.ts:378`; `apps/worker/src/channel-notice.test.ts:202-230` | K19's "if its `credentials_id` is not the notice's … it does nothing" has no test that fails without the condition. The existing case stores new credentials that are verified, so `verified_at IS NULL` alone decides it. | Mutant M2 (condition dropped) passes 10 of 10. The code itself is right: in X10 (two credentials refused in turn, two notices) it sent 1 email and 1 alert. | Add X10 as a test: store, refuse, store others, refuse; two notices run; one email, one alert. |
| G4 | Low | `apps/worker/src/email.ts:453-460`, `174` | The deliberate choice (alert before rethrow on a final failure) is sound on the ordinary path but not exactly-once. (a) The operator gets two emails for one event: the channel alert and the generic dead-job alert. (b) If the failed run is not recorded after the alert was raised, the job is still claimed at attempts 3 of 6; it is taken again, the email is tried a fourth time, and the alert is raised again. (c) `job.attempts` counts claims, so runs that failed before the sender use up tries; an email can be final on its first real try (not verified by a run; read from `sendOnce` and `CLAIM`). | Ordinary path: M5, M6, M9, M11 and M12 are all killed, and the test at 255-283 pins one `unverifiedTenantId` alert plus one `jobId` alert. X4: after the dead run I set the job back to `running` with its claim run out; the next run of it ended dead again and there were 2 `unverifiedTenantId` alerts. More than two was not run. | Say (a) to (c) in the handler's comment and in the note, or remove duplicates as in G1. I would not change the order. |
| G5 | Low | `apps/worker/src/email.ts:456-459`, `462`, comment `421-425`; test title at `channel-notice.test.ts:232` | When the alert's insert fails, its error replaces the email's. A refused address is then tried again on every run, and the job dies with the database's code, not `email-refused-…`. On the success path the tenant is emailed once per run until the alert goes in. So the bound is six emails per notice (`JOB_MAX_ATTEMPTS`), not the "two at most" of E19 and the test title. | X5 (email refused, alert insert throws `57P01`): results `retry` ×5 then `dead`, `last_error` `57P01`, only a `jobId` alert. X6 (email accepted, insert throws): 6 tenant emails, then dead, only a `jobId` alert. In both the operator's only email names a job, not the tenant. | State the real bound ("at most six for one notice"). In the catch, keep the email's error if the insert throws, so the job ends dead at once with the email's code. |
| G6 | Low | `apps/worker/src/email.ts:391-392` | No test puts a hostile name through `channelUnverifiedEmail`; the text line uses the same cleaned value as the subject. | Mutant M10 (raw name, no `inSubject`) passes 10 of 10. The code is right: X7 ran ten names (CR LF plus "Bcc:", an encoded word, `==??=`, a direction override and zero-width mark, 500 letters, 100 emoji, a lone surrogate, blank spaces, U+2028, 70 "é"). `emailProblem` found no problem in any; the longest subject was 161 characters (limit 200); no surrogate pair was split. A second guard exists at line 452: an email `emailProblem` objects to is not sent. | Add two or three of those names as a test of this email. |
| G7 | Low | `apps/worker/src/email.ts:400-401` | K20 says the tenant's email says "where". Without `PSA_DASHBOARD_URL` the email has no place at all and the job still succeeds (a link job fails in that case). With it, only the origin is given. STATUS records that no page exists; the text still says "An owner of the business can enter them again". | Read from the code and the test at 168-179. Whether an owner's route exists in this copy: not verified. | Record the missing "where" in the note's "As built" row, not only in STATUS. Decide whether a missing dashboard address should fail the job. |
| G8 | Low | `packages/db/migrations/0002_jobs_and_lease.up.sql:65-66` (policy), `apps/worker/src/email.ts:462` | The operator's alert about a tenant depends on a job the tenant's own role may delete while queued. | X3: as the application role, `DELETE FROM jobs WHERE type = 'channel-unverified'` removed 1 row; no email, no alert. | Accept and record, since the audit row `channel.unverified` remains (not verified here). |
| G9 | Low | `apps/worker/src/channel-notice.test.ts:168`, `232`, `241-252` | Titles do not match what is checked. Line 168 says "the tenant's name is seeded as the subject expects" but tests the blank-name fallback. Line 232 says "two emails at most" but asserts three sends across two scenarios. "Handled twice" is a copied row, not one job run again. | Read. M14 (number-held job with no tenant not refused) passes 10 of 10; only the cross-tenant role can make such a job. | Rename; add a null-tenant case or drop the claim. |
| G10 | Low | `packages/db/src/channel.ts:378` | `c.tenant_id = $2` is not distinguished from row-level security by any test. | M3 passes 10 of 10; the "another tenant's account" case at 220-229 is carried by the tenant's scope (inferred, not run without the policy). | None needed; say in the comment that the condition is a second guard. |

**Leak check (item 1).** I found no departure from K19, K20, D9 or E19 in what either email or the alert holds.
- `readUnverifiedNotice` selects only `t.name` and `t.notification_email` (`channel.ts:376`).
- `alertSubject` reads nothing for the two kinds (`jobs.ts:392-397`).
- The alert's payload is one key and the tenant's id (`jobs.ts:421-425`).
- The alert's text has the id and no name (`email.ts:222-241`); the test at 159-164 checks this and passes.
- D9 holds: the handler does not ask whether the tenant was answering.

## Mutants

| # | Mutant | Test fails? |
| --- | --- | --- |
| M1 | `channel.ts:378` drop `verified_at IS NULL` | Yes (1 failed) |
| M2 | `channel.ts:378` drop the `credentials_id` condition | **No** (G3) |
| M3 | `channel.ts:378` drop the `tenant_id` condition | **No** (G10) |
| M4 | `email.ts:452` send even when `emailProblem` objects | Yes (1) |
| M5 | `email.ts:456-458` no alert on a final failure | Yes (1) |
| M6 | `email.ts:456` alert on a non-final failure too | Yes (2) |
| M7 | `email.ts:473` tenant read from the payload | **No** (G2) |
| M8 | `jobs.ts:403-404` swap the two payload keys | Yes (3) |
| M9 | `email.ts:459` final failure swallowed, job done | Yes (1) |
| M10 | `email.ts:391` name used raw | **No** (G6) |
| M11 | `email.ts:452` alert raised before the email | Yes (3) |
| M12 | `email.ts:174` third failure not final | Yes (1) |
| M13 | `email.ts:433-436` drop the UUID form checks | **No**; equivalent, since the table's payload rule admits only UUIDs |
| M14 | `email.ts:469-471` number-held job without a tenant not refused | **No** (G9) |
| M15 | `jobs.ts:393` `unverifiedTenantId` read as number-held | Yes (1) |
| M16 | `email.ts:485` wrong handler registered for `channel-unverified` | Yes (5) |

## Cases of E19 with no test

- An old notice when the newer credentials are also unverified (G3).
- A number-held notice whose payload names another tenant (G2).
- A hostile tenant name in this email (G6).
- The alert's insert failing, on either path (G5).
- A notice taken again after a final failure (G4).
- The handler run with no dashboard address (only the function is called, at 168).
- "No customer's text": no customer data is seeded, so the scan at 159-162 cannot find any.

## What I did not check

- Type-checking, lint, `make check`, the whole suite.
- The SMTP sender; only the memory sender was used.
- `packages/db/test/channel.test.ts` and the rest of `channel.ts`.
- The threat model's rows T10 and T11, and whether G1 breaks a written rule there; I rated it Medium on K19's own words ("a job of the tenant's own, which the application role may queue").
- Whether the API validates or confirms a notification address beyond `isProfileEmail`.
- The handler timeout path (the handlers ignore the abort signal).
- Two workers running the same notice at once.
- More than one re-claim in X4.

## Author's response

No High finding, so no narrow review was run. **Every fix below was
checked by the author only**: mutants M2, M7, M10 and M14 and the G5
change undone were each run again and each now fails one test;
`channel-notice.test.ts` has 14 tests (10 before).

About the copy: the reviewer is right that a package's import resolved
to the original. For the two earlier reviews of this unit's database
slice it made no difference (their test imports the module by a
relative path); the review copies after this one map each package to
the copy.

| # | Answer |
| --- | --- |
| G1 | **Not bounded, and recorded as accepted for now** in the note's new threat row H10, with what does hold. The role that could do it is the product's own code, as in H8. A bound (the worker remembering which credentials it told about, or one queued alert for a kind and tenant) is to be decided with the daily check, which adds alerts of its own; the maintainer is asked in the pull request. |
| G2 | Fixed: a held number's notice of tenant a whose payload names tenant b alerts about a. |
| G3 | Fixed: store, refuse, store others, refuse; two notices run; one email and one alert. |
| G4 | Said in the handler's comment and in the note's "As built" paragraph: two operator emails for a notice that died, again if the failed run was not recorded, and a job's tries count runs that never reached the sender. The order is unchanged. |
| G5 | Fixed for the final path: if the alert cannot be queued, the email's failure is the one recorded and the job ends dead at once. For the other path the real bound is stated: six emails at most for one notice. Both are tested, with a cross-tenant connection that may not queue an alert. |
| G6 | Fixed: three hostile names through this email, subject and text. |
| G7 | Recorded in the note's "As built" paragraph. The email is sent with or without a dashboard's address: it holds no link that needs one. |
| G8 | Recorded in H10. |
| G9 | Fixed: both titles say what is checked; a held number's notice with no tenant ends dead, tested. |
| G10 | Said in the query's comment. |
| "No customer's text" | Left: the handler reads the tenant's name and address and nothing else, as the reviewer's leak check found. |
