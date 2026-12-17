# Gate 4 review: links and passwords (M4 unit U4, part three)

Date: 2026-12-17. Reviewed: the part's first commit (`7c7e68c`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository against a running database, with no
network. The report is below as handed back, not edited; the author's
response follows it.

---

## The report: "Gate 4 review: M4 U4 part three, links and passwords"

**No High finding.** No Medium either: four Low, six Notes. Three of the mutants survive; two of those are real gaps in the tests (shutdown wait, "before any lookup").

## What I ran

All in `/tmp/review-u4c`, one vitest run at a time. `git status --short` is empty at the end; the scratch probe is deleted.

| Command | Result |
| --- | --- |
| `pnpm exec vitest run apps/api/src/auth.test.ts` | 84 passed |
| `pnpm exec vitest run apps/worker/src/email.test.ts` | 82 passed |
| `pnpm exec vitest run packages/db/test/signin.test.ts` | 69 passed |
| `pnpm exec vitest run tools/docs-checks.test.ts` | 16 passed |
| `yaml` 2.9.1 `parseDocument(..., {uniqueKeys:true})` on `docs/design/openapi.yaml` | 0 errors, 0 warnings |
| Scratch probe (10 tests, built as `auth.test.ts` builds its server, via `inject`) | 10 passed after I fixed two clock mistakes of my own |
| 22 mutants, each restored with `git checkout` | 19 killed, 3 survived |

## Answers by question (probe evidence)

1. **Confirmations.**
   - Token: the worker hashes the 32 bytes and mails them as base64url (`email.ts:337,342`); the API hashes the decoded bytes (`auth.ts:574`). They agree; mutant c fails 9 tests.
   - Aliasing: a token with the last character's low bit flipped is accepted (204). Only the holder can make an alias (R9).
   - 410: seven cases (unknown, each kind at the other route, invitation whose user has a password, expired, used, removed user) gave the same status, body and headers apart from `date`, with zero hashes.
   - Burning or blocking: nobody without the token reaches `useLink`; a 422 or a 503 leaves the link usable (T2 and the F1/P4 test).
   - Acceptance sets no cookie (T1).
   - Reset: sessions ended, other resets dead, lock lifted, old password refused (T7). My probe confirmed a reset asked for and confirmed while locked removes the `sign_in_state` row and ends the session.
   - Race T4: both requests hash, one wins; that is as designed.
2. **Reset request.**
   - Known and unknown addresses: same status, body and headers. The 422 depends on the address's form only; the 429 on the source only.
   - Kelvin sign in either part of the address, and a leading space: 422.
   - Per-user limit: 12 requests from 12 sources gave 3 jobs; 10 concurrent requests gave 3 jobs.
   - A valid link survives four further requests. Asking neither locks nor signs out anybody.
   - Job payload is `{tokenId}` only; the audit row's `details` is `{}`.
   - Shutdown: Fastify's own close hook is registered at `preReady` and avvio runs hooks last-in first-out. So the server stops taking requests first, then this hook waits. The 5 s timer is unref'd. With the user's row held, `close()` returned after 5000 ms.
   - See R1, R2, R4, R7.
3. **Changed password.**
   - Order F1 → session → token → body is tested; mutant j is killed.
   - Wrong and locked answers are identical in status, body and headers.
   - Another session's token: 403. An extra field (`user_id`): 400. The user id comes only from the session (`auth.ts:653,665`).
   - A new password equal to the current one: 204 after two hashes; it ends the other sessions and writes the audit entry. The note does not forbid it.
   - Gate full: 503 `busy`, `Retry-After: 5`, no `sign_in_state` row.
   - A removed user gets the dummy and 422. A hash that changed meanwhile is 422, uncounted.
   - See R3.
4. **Worker.**
   - `issueLink` selects by `kind` (`staff.ts:155,177`), so a reset job naming an invitation's row sends nothing (tested).
   - The email goes to `users.email` read under the row lock (`staff.ts:164-186`), never to anything from the request.
   - Subject and text are constants plus the link, so there is nothing to inject. `emailProblem` runs inside every sender (`packages/email/src/index.ts:133,159`, `smtp.ts:133`).
   - No `dashboardUrl`: `no-dashboard-address`, not retried (`email.ts:328`).
   - A retry replaces the hash and restarts the hour.
5. **Cross-cutting.**
   - No route reads a tenant or user id from the request.
   - Log lines carry only `errorCode`, which is a pattern-checked code or class name (`jobs.ts:111`).
   - `no-store` is on every answer I saw.
   - A 20 kB JSON body is 400 on all four new routes; the 16 KiB limit comes from the parser at `auth.ts:425`. See R6 for other content types.
   - Unknown fields are 400. A `__proto__` key is 400. A duplicate key takes the last value.
   - All four routes are inside the scope with the error handler and the parser.

## Findings

| ID | Severity | Where | What is wrong | Evidence | Suggested fix |
| --- | --- | --- | --- | --- | --- |
| R1 | Low | `apps/api/src/auth.ts:374-376` | Nothing tests the shutdown wait. The note's section 8 step 2 promise ("waits up to five seconds before it closes its pools") can be deleted unnoticed. | Mutant p survives, 84/84. | Test: hold the user's row, ask, `close()`, assert the reset is written or that close waited. |
| R2 | Low | `auth.ts:357`; `auth.test.ts:1219` | "Sent before anybody is looked up" (T23, api.md) rests on `setImmediate`, and no test tells it from starting the lookup in the same tick as the answer. The existing test only races one administrator query against the work's several. | Mutant z (`Promise.resolve()` for the `setImmediate` promise) survives. Mutant e (await it all) is killed. | Start the work from the reply's `finish` event or an `onResponse` hook, and test with a database stub that records whether a query began before the answer ended. |
| R3 | Low | `packages/db/src/signin.ts:649-654` via `auth.ts:662` | `changePassword` racing the same session's sign-out (or its ending): `judge` matches, the own-session check throws a plain `Error`, and the user gets 503 `unavailable` with an error log line instead of 401. Nothing is written (rolled back). | By reading; not raced. | Return a `refused` kind and answer 401. |
| R4 | Low | `auth.ts:362-365` | If `options.log` throws inside the failure handler, `run` rejects. In production nobody awaits it until `onClose`, so it is an unhandled rejection, which ends a Node process by default. At close, `settled()` rejects into the hook. | Probe, with a throwing log and a closed pool: `settled()` threw. The no-awaiter case is reasoned, not run. | Wrap the log call in try/catch, or add a final `.catch(() => undefined)`. |
| R5 | Low (docs) | `docs/design/openapi.yaml`, the seven auth routes | The response lists still do not match the code. (a) 503 is not listed on `signOut`, `getSession`, `requestPasswordReset`; all can answer 503 `unavailable` or `busy` (`auth.ts:394-414`; the reset request awaits `countSourceAttempt` before answering). (b) `Busy` describes only the gate and the lock, yet the same status carries `unavailable`. (c) `getSession` lists 403, which a GET cannot get. (d) `TokenPassword.token` has no 43-character pattern. (e) `maxLength: 1024` counts characters where the code counts bytes after NFC. (f) No `Retry-After` header is declared on `TooManyRequests` or `Busy`. | Parsed listing: sign-out `204 400 401 403`; session `200 400 401 403`; reset request `202 400 403 422 429`. (c) to (f) predate this commit. | Add 503 to those three, widen `Busy`, add the pattern and headers. |
| R6 | Note | `auth.ts:422-442` | Only the JSON parser carries the 16 KiB limit. A `text/plain` body is read up to the server's default before 400, without a session. | Probe: 500 kB `text/plain` → 400 `malformed` after the body was accepted. Same for sign-in, so it predates this part. | Set `bodyLimit` on the scope, or remove the text parser there. |
| R7 | Note | `auth.ts:355-367, 610-630` | Queued work is bounded per source (5 an hour) but not in total. Each accepted request holds a closure and may wait in the pool's queue. | By reading. | A cap on `pending.size`, dropping silently with the same 202. |
| R8 | Note | `auth.ts:596-597`; api.md | Confirmations have no source limit, by decision. A made-up token costs one cross-tenant query; a real unused link can fill the "other" hash line (2 running, 4 waiting) until used. | By reading; P1 shows zero hashes for unusable links. | None needed; the threat model could say so. |
| R9 | Note | `auth.ts:47,574` | 43 characters carry 258 bits, so four strings name one token (also true of the session cookie). Harmless, but undocumented. | Probe P2: alias → 204. | Optionally require the canonical last character. |
| R10 | Note | `auth.test.ts` | Mutant i survives: nothing shows that `changePassword` waits in the "other" line rather than the sign-in line (P4). Functionally the same; it changes only who a flood crowds out. | 84/84. | A test like F1/P4's with `other: 0`, for `/auth/password`. |
| R11 | Note | design note, section 8 | A new password equal to the current one is accepted and ends the other sessions. Not a defect; nothing says so either way. | Probe: 204, 2 hashes. | State it. |

Checked and found right: the threat model's T20–T24, api.md and STATUS.md claim nothing the code does not do. The note's section 12 list for part three was done in full (403 on the four public routes, 503 on the four that hash, 429 removed from the confirmations, T23's timing corrected).

## Mutants

| | Mutant | Result | Killed by |
| --- | --- | --- | --- |
| a | skip `readLink` | killed | T3 (hash count) |
| b | both routes "invitation" | killed | T3, T7, "lasts one hour" |
| c | hash the token string | killed | 9 tests (T1, T2, T3, T4, T5, T7, T11, F1/P4, …) |
| d | "setting" → "checking" | killed | T2 |
| e | await the lookup before answering | killed | "does not wait for the lookup"; "a failure after the answer" |
| f | 202, never run the work | killed | 8 tests (Q1, Q4, Q7, T7, …) |
| g | ignore the source count's refusal | killed | Q5/S2 |
| h | count as "sign-in" | killed | Q5/S2 |
| i | `changePassword` in the sign-in line | **survived** (functionally the same; R10) | none |
| j | session without the F3 token check | killed | changePassword F1–F3 |
| k | `matched: true` always | killed | K7 |
| l | hash the new password always | killed, not survived as expected | K7 (hash count) |
| m | 204 on "failed" | killed | K7 |
| n | always `/invitation#`; always `invitationEmail` | both killed | the reset email's test |
| o | reset job → `linkHandler("invitation")` | killed | the reset email's test |
| p | remove `onClose` | **survived** (R1) | none |
| q | drop the failure handler | killed | "a failure after the answer", by the missing log line, not by detecting an unhandled rejection |
| r | drop the ASCII test | killed | "a letter of another script…" (in the sign-in block) |
| v (mine) | confirmations in the sign-in line | killed | F1/P4 (5 s wait, then fails) |
| w (mine) | locked → verify the real hash | killed | K7 |
| z (mine) | no `setImmediate` before the work | **survived** (R2) | none |

## What I did not check

- Real timing over a socket: everything went through `inject`, and I used no clock.
- The `changePassword` / sign-out race (R3) and the no-awaiter case of R4 are reasoned, not run.
- Production pool settings. My probe's pool showed no 3-second lock timeout, so the 5000 ms close wait is what the race gives; I did not confirm what `main.ts`'s pools do when a lock is held.
- `pg` pool behaviour when `closeDatabase` runs with work still in flight after the 5 s.
- The SMTP sender end to end; the dashboard pages (U7); `make check`, lint and type-checking (vitest does not type-check, so the mutants were not).
- ADR 0015 and ADR 0008's amendments beyond the lines grep showed.
- The diffs to `docs/requirements/traceability.md` and `packages/db/test/signin.test.ts`, beyond reading them.

---

## Author's response

Written by the agent that wrote the code, on 2026-12-17. No High and no
Medium finding, so no narrow review was asked for. **Every fix below
was checked by the author only**, by the tests named.

| ID | Severity | Response |
| --- | --- | --- |
| R1 | Low | Fixed: a test holds the user's row, asks, closes the server, and finds that the close waited and the reset was written |
| R2 | Low | Fixed: the work is begun by the route's `onResponse`, when the answer has left, not by a turn of the event loop. A test records the order: answered, then the lookup |
| R3 | Low | Fixed: a session that is not the user's own is the result `no-session`, answered 401 with the cookie cleared. The database package's test covers the result; **no test** races a sign-out over HTTP |
| R4 | Low | Fixed: nothing in that chain can reject unheard |
| R5 | Low | (a), (b), (d), (f) fixed in the OpenAPI file; (e) said in the field's description. (c) left: `getSession` lists a 403 it cannot give, as before this part |
| R6 | Note | Fixed: the scope takes a JSON body or none; a body of another type is refused unread. Test, with 500 kB |
| R7 | Note | Fixed: at most a hundred pieces of such work at once; over that is dropped with the same answer. Said in the note. **No test** fills it |
| R8 | Note | Said in the threat model's T23 |
| R9 | Note | Nothing done |
| R10 | Note | Fixed: a test with the others' line full |
| R11 | Note | Said in the note; a test |
