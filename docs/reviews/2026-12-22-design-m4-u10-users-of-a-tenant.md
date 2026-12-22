# Design review: M4 unit U10, users of a tenant (the report and the answers)

The report of an independent reviewer (a subagent that did not write the
note, working in a copy with no network), saved as it was handed back.
The author's response follows it.

---


- **Date:** 2026-12-22
- **Under review:** `docs/design/notes/m4-u10-users-of-a-tenant.md` (155 lines; no code for it exists).
- **Read:** the note in full; `packages/db/migrations/0021_users.up.sql` and `0022_sign_in.up.sql` in full; `packages/db/src/staff.ts` and `signin.ts` in full; `packages/core/src/access.ts`; the address rule in `packages/email/src/index.ts`; `apps/api/src/auth.ts` (sign-in, confirm, reset request); `apps/api/src/guard.ts` (error handler, guard hook); `apps/ops/src/commands.ts` (by search); `apps/worker/src/email.ts` (the invitation's text); US-D7 and US-D10; ADR 0008's amendment ("Links", "Limits", "The audit log"); ADR 0015 lines 74-90; `data-model.md` `users` and "Rules the tables keep by themselves"; `api.md` error table and section 2; `openapi.yaml` paths `/api/v1/users`, `/api/v1/users/{userId}` and schemas `User`, `UserInvite`, `UserRole`; the plan's U10 row and "### U10"; the U4 note by search (section 3, steps of a confirmation, P7, Q2/Q3, A7).
- **Not checked:** nothing was run (no tests, no database), so every statement about PostgreSQL's behaviour is from reading and is marked where it is a guess. Not read: the issues' own text (#101, #193, #197, #224 are known only as the docs quote them), the glossary beyond a search, `threat-model.md` beyond a search for "invit", the test files, `0021`/`0022` down migrations, `0023`, ADR 0011, the U3 and U5 notes, how the OpenAPI file is tied to the routes by a test, whether request bodies are validated against `format: email`.

## Summary

P1 is sound at the table: reading the code, no path leaves two rows with one address and both with a password, and an invitation's insert can no longer be refused because of another tenant. No finding is High by the definition given. The weight is in eight Medium findings: the note changes two things ADR 0008 and the data model say without recording them for the maintainer (D1, D2), leaves a promise of ADR 0015 unanswered (D3), does not say how the accept route gets from an index refusal to 410 (D4), does not say where P9's count is kept (D5), has no way out for a person who accepted the wrong invitation (D6), leaves US-D10 criterion 2 false as written (D7), and uses an error code the API's design does not have (D8).

## Findings

### D1 — Medium — P1 changes a rule of the data model and of ADR 0008; the note says the ADR "promised" it, and it did not

- **Place:** lines 7-13, section 2.
- **Evidence:** `docs/adr/0008-dashboard-authentication.md:234-236` promises only that "an invitation is answered alike … what the owner is shown afterwards is U10's design note's". `docs/design/data-model.md:103` states "Unique across all tenants among users who are not removed", and `:108-112` says "The table cannot hide that; the code that invites must answer alike either way". So the design as recorded expected the index to stay and the code to answer alike. The note's argument that the list is the oracle is correct, but its remedy is a change of a recorded decision, and it considers only one option (for example, a pending invitation kept apart from `users` is not weighed).
- **Suggested change:** say plainly that P1 replaces the data model's rule and is the maintainer's to take; add a row to `docs/decisions-needed.md` (none is written; the note does not mention the file) covering P1, P9's figure (the agent's, like row 69's) and D2; name one rejected alternative and why.

### D2 — Medium — The operator loses a message ADR 0008 expressly kept, and can now invite a first owner who can never accept, unnoticed

- **Place:** section 2, "What must change with it", rows `ops owner invite` and `inviteOwner`; V17.
- **Evidence:** `docs/adr/0008-dashboard-authentication.md:236-239`: "**Not so for the operator** … `ops owner invite` says whether the address has an account in the tenant or is another tenant's. The operator can read every tenant already." `apps/ops/src/commands.ts:106` is that message. With P1, `ops tenant create --owner-email` for an address active elsewhere writes the row and sends a link that is 410 for ever. The tenant has no owner who can sign in and nobody is told (the note, lines 63-64: "Nothing tells them why").
- **Suggested change:** keep the operator's knowledge. `ops` may look up, as the cross-tenant role, whether the address has a password anywhere, and either refuse or warn. Otherwise record the change to ADR 0008 as a decision. V17 then changes.

### D3 — Medium — ADR 0015 says this note tells how an owner sees an invitation that was not delivered; the note is silent

- **Place:** P16, section 6.
- **Evidence:** `docs/adr/0015-email.md:82-83`: "an owner sees the invitation as not delivered (U10's note says how)". P16 has two statuses, `invited` and `active`. An invitation whose email failed three times, one past its 7 days, and one that can never be accepted (P1) all read `invited`.
- **Suggested change:** either add what the list shows (for example the link's expiry, or a `delivery` field read from the job or the token row), or say in section 6 that it is not done here, and amend ADR 0015's sentence. An expired invitation showing as `invited` for ever should be stated either way.

### D4 — Medium — P8 cannot happen on the code as it stands: the index's refusal is a 503 today, and the note does not say what catches it

- **Place:** P1 fourth bullet, P8.
- **Evidence:** `packages/db/src/signin.ts:540` (`UPDATE users SET password_hash …` in `useLink`) has no handling of 23505. `apps/api/src/auth.ts:428-437` only tests the boolean. `apps/api/src/guard.ts:245-263` turns any error but a lock timeout into `UNAVAILABLE` and logs `dashboard-unavailable`. Built as written without more, A's user opening B's link gets a 503 and an error line per attempt.
- **Suggested change:** say that `useLink` (not the route) catches 23505 by the constraint's name `users_one_address` and returns false, and that any other 23505 is still an error. Say that "the link is not spent" follows from the rollback. Also say:
  - The password is hashed (step 4, 64 MB) before the refusal on every attempt, because `readLink` runs inside the tenant and cannot see the other row. Either accept that (the link's holder only, behind the hash gate) or add a cross-tenant check before the hash.
  - A second accept at the same moment waits on the first's transaction inside the index check, under `lock_timeout`: 503 `busy`, then 410 on retry (a guess from PostgreSQL's behaviour; not run).
  - A link that was 410 because of P8 starts working if the other tenant removes the person within the 7 days. Intended? Say so; no case shows it.

### D5 — Medium — P9: where the count is kept is not said, and the choices differ in what they stop

- **Place:** P9, V9.
- **Evidence:** `packages/db/migrations/0022_sign_in.up.sql:75-89`: `source_limits` admits only the kinds `sign-in` and `reset-request`, is keyed by a source's hash, is outside any tenant and is granted to `psa_cross` only. The session limit is in the API's memory (`guard.ts:234`, `SessionLimiter`). Neither fits "20 in an hour for a tenant".
  - Counting `auth_tokens` rows fails: P4 and P11 delete them (`staff.ts:97-100`; `0022:61-62`), so invite, take back, invite again never reaches 20.
  - Counting `user.invited` audit rows works, but no index on `audit_log` for it was found (not searched fully).
  - A new table or column needs the migration to say so.
- **Also unsaid:**
  - What two invitations at once that would both be the twentieth do (a lock is needed).
  - Whether a 409 (P5) or a 422 counts ("counted when the route is called" reads as yes; V9 does not test it).
  - What `Retry-After` holds.
  - Whether the operator's invitations count or are refused, now that P1 makes `inviteOwner` "the same function".
  - That one owner can use up the tenant's hour for another (acceptable, but say it).
  - That ADR 0008's "Limits" table gains the row.
- **Suggested change:** decide each. A per-user figure as well (as resets have: `RESET_EMAILS`, `access.ts:88`) would stop 20 emails an hour to one mailbox by P4, and leaks nothing since it is counted on the tenant's own row.

### D6 — Medium — A person who accepted the wrong invitation has no way out, and a look-alike business name makes that likely enough to say

- **Place:** Q3, Q7, section 6.
- **Evidence:** the invitation's subject and text carry the tenant's name (`apps/worker/src/email.ts:274-276`), which an owner sets (the plan, line 281, "The tenant's name as a setting"). Tenant B can name itself like A and invite A's invitee. Once the person accepts B's link, A's invitation is 410 for ever (P1). Only B's owner can undo it: an agent cannot remove themselves (P14 is an owner's), and `ops` has no command that removes a user (`apps/ops/src/commands.ts:115-125`). Q7's "it is the mailbox's holder who chooses" does not cover a choice made under a false name. It is no worse than the present index (an invited row in B would block A outright today), so this is not a regression, but the note is where it should be written.
- **Suggested change:** add to Q7's "Left": the look-alike name, and that recovery needs B's owner or the operator by hand. Add to section 6 "no way for a user to leave a tenant, and no operator's command to remove one", or add one. The same email text says "invited to manage" (`email.ts:276`), which is wrong for an agent: say whether the text changes by role.

### D7 — Medium — US-D10 criterion 2 as written is no longer always true

- **Place:** P1, P8.
- **Evidence:** `docs/requirements/user-stories.md:514`: "Given an invited person opens a valid link, when they set a password of at least 12 characters, then their account is active." Under P8 a link that is unused and unexpired answers 410 when the address is active elsewhere. `docs/design/api.md:103` describes `link-invalid` as "used, expired or unknown. One answer for all three".
- **Suggested change:** list both as documents to change (a fourth reason: "its address has an account already"), and put the wording of US-D10, 2 before the maintainer with D1. The person is told only "link invalid": say whether the page's text for 410 should mention the possibility, since nothing else ever tells them.

### D8 — Medium — The error code is `already-user` in the API's design, `already-a-user` in the note

- **Place:** P5, V7.
- **Evidence:** `docs/design/api.md:99`: "409 | `already-user` | The address already belongs to a user of this tenant".
- **Suggested change:** use `already-user`, or list api.md as changed. `api.md:98` ("The only owner cannot remove or demote themselves") also needs P13's wording (an owner with no password does not count).

### D9 — Low — P13's change to the trigger is described by intent, not by what fires when

- **Place:** "P13's change to the table".
- **Evidence:** `0021_users.up.sql:94`: the trigger is `AFTER UPDATE OF role, removed_at`; the count is at `:83-85`. "Adds the same check when a password is emptied" needs the trigger to fire on `password_hash` too. No code path empties a password without a removal (`signin.ts:335`, `:540`, `:660` all store a hash), so the added check guards only future code or a hand-run statement: say so.
- **Unsaid:**
  - Whether the check applies when the row being removed or demoted itself has no password (taking back an invited owner, or P4 re-inviting an invited owner as agent, which is a role change through this trigger). Reading the note it does apply and passes because the acting owner has a password. With the operator's path "the same function", a re-invitation by `ops` in a tenant with no owner who can sign in would be refused if it lowers a role, and `ops` only invites owners, so this is unreachable today. State it.
  - The data model's sentence at `data-model.md:119-121` ("counts as an owner here; whether that is right is U10's") is answered and must be rewritten.
- **Checked and found right:**
  - An acceptance racing the only active owner's self-removal: the removal counts committed rows only, so it is refused unless the acceptance has committed (the safe side).
  - Two owners removing each other: the advisory lock, unchanged.
  - US-D7, 6 holds. "By anybody" is vacuous through the API (only an owner acts, and the last owner who can sign in is the actor), and is stricter than the story for a tenant whose other owner is only invited: say that this is a deliberate reading of "one owner".

### D10 — Low — Merging `inviteOwner` into the owner's path changes what the operator's command does, beyond the message named

- **Place:** section 2 table, last row; P4.
- **Evidence:** `staff.ts:94-96` returns `not-an-owner` for a user of the tenant who is not an owner, and writes nothing; `commands.ts:105` tells the operator. Under P4 "the role becomes the one now asked for", so `ops owner invite` for an invited agent would make them an owner. The savepoint at `staff.ts:70-88` tests the constraint name `users_one_address`. With P1 the insert can only meet the new per-tenant index, whose name the note does not give, and the `address-taken` branch becomes dead. The audit details today hold `by: "ops"` (`staff.ts:111`); P17's list does not.
- **Suggested change:** name the second index; say whether `not-an-owner` stays for the operator; say what marks an operator's invitation in the audit log when there is no actor.

### D11 — Low — `findUserByAddress` and the generated column: buildable, with three things to say

- **Place:** section 2 table, first row; V16.
- **Evidence:** `signin.ts:58-63` takes `rows[0]` with no order from `WHERE email = $1 AND removed_at IS NULL`. Under P1 that can be several rows, so the `has_password` condition is necessary, not an optimisation. With it, the first index gives at most one row (yes). The existing policy `cross_lookup … USING (true)` (`0022:12`) suffices. A stored generated column can be granted by itself (a guess from PostgreSQL's documentation; PostgreSQL 16 per `docker-compose.yml:36`).
  1. If the unique index's predicate is `password_hash IS NOT NULL` and the query says `has_password`, the planner will probably not use that index (a guess). Write the predicate on the same column as the query, or the lookup reads the whole table at every sign-in.
  2. A simpler way is not weighed: narrowing the policy itself to `removed_at IS NULL AND password_hash IS NOT NULL`. A policy's expression is, as far as I know, not subject to the role's column grants (a guess, to verify), and it would also stop the cross-tenant role reading invited users' addresses at all.
  3. The U4 note's rule "An address names at most one user who is not removed … the lookup is always of the user with that address who is not removed" (`m4-u4-signing-in.md:87-91`) and its case A7 (`:250`: an invited address now takes the unknown-address path, with the log line `unknown-address`, `auth.ts:327`) change. The note lists neither.
- **Checked and unaffected:** `readPasswordState`, `judge`, `finishSignIn`, `finishPasswordChange`, `requestReset` (all by user id, inside the tenant); `useLink` for a reset (the address is already in the index; another tenant's invited row is not); `issueLink`; `useSession`; the triggers `user_sessions_for_a_present_user` and `auth_tokens_for_a_present_user`; a removal (the row leaves both indexes; "a removed user stays removed" keeps it out). No path was found that leaves two rows with one address and two passwords: every writer of a hash goes through the index.

### D12 — Low — P2: three small gaps

- **Place:** P2, V8, V16.
- **Evidence and changes:**
  1. `isStaffAddress` (`access.ts:19-42`) and `emailProblem` (`email/src/index.ts:57-88`) are the same rule but for case. The table's check can express it, but as several conditions (the pattern, no `..`, the `@` within the first 65 characters, no label over 63, 254 bytes), not "the same pattern". No case holds the table to the function: V8 goes through the API, which refuses first. Add a case that inserts each of V8's addresses as the application's role and is refused by the table.
  2. "Not folded" agrees with `ops` (`commands.ts:111`, `:313`) and disagrees with sign-in and the reset request, which fold ASCII (`auth.ts:284-289`). An owner who types `Ana@Example.com` is refused while the same person signs in typing it. Either fold as sign-in does or say why not.
  3. The check holds for removed users' rows too. Every address stored so far came through `isStaffAddress`, so failing the migration is right and `NOT VALID` is not needed. Say what the operator does if it does fail (no command changes or removes a user).
  4. `openapi.yaml:2431-2433` has `format: email`, which is wider than the rule; if bodies are validated by the schema, the 422's body may not be the one V8 expects (not checked).

### D13 — Low — The way back of the migration

- **Place:** V16 "its way back".
- **Evidence:** once two tenants hold one address among users not removed, `users_one_address` as `0021:34` wrote it cannot be made again.
- **Suggested change:** say what the down migration does then (fails, naming ids; the plan's usual rule), and test that.

### D14 — Low — Retention: a stranger's address is kept, and the milestone disagrees

- **Place:** P6, P11, section 6 last bullet; #193.
- **Evidence:**
  - `data-model.md:143-144`: an invitation never accepted is kept "until the owner removes it; no job clears it, which is M6's retention work". The note says M5.
  - Under P1 the rows now include addresses of people who never had anything to do with the tenant. After P11 the removed row still holds the address until a job that is not built (`data-model.md:656`, 12 months).
  - Expired invitation rows in `auth_tokens` are deleted only by a re-invitation or a removal.
  - P17's "none holds an address" is right (ADR 0008, "The audit log"), but the note does not say the consequence: who was invited or removed can be read only from the user's row, and only until retention empties it.
- **Suggested change:** add these to section 6. Say whether taking back an invitation (a user who never had a password, so is nobody's actor except as a subject) could empty the address at once. Fix the milestone.

### D15 — Low — P16 and the schema

- **Place:** P16.
- **Evidence:** `openapi.yaml:2416-2421` has `removed` in `User.status`. "Oldest first" has no tie-break (two rows in one transaction have one `created_at`).
- **Suggested change:** say whether `removed` leaves the enum (if a test ties the file to the routes, an unused value may or may not matter: not checked), and order by `created_at, id`.

### D16 — Low — P12: an invited user's role

- **Place:** P12, P4.
- **Suggested change:** say that `PATCH` works on an invited user (it seems to; P4 changes the role another way), that 200 carries the `User` (`openapi.yaml:644-649`), and that a demoted owner's open page keeps a forgery token that is still good for an agent's routes (harmless: the role is read per request, `signin.ts:419`). The U4 audit helper (`signin.ts:36-48`) writes no details, so P17's entries need their own insert.

### D17 — Note — The plan's U10 names #156 and #115; the note's head does not

- **Evidence:** `docs/plans/m4-handover-dashboard.md:302-303` ("removals and role changes in the audit log (#156, #115)") against the note's lines 3-5. `m4-u0-findings.md:129` says of #224 "the threat is added": no entry for it was found in `threat-model.md` by a search for "invit", and the note does not say it adds one.

### D18 — Note — Cases that cannot fail, and rules with no case

- **V2 "the statements run are the same (counted)":** a test can count statements only through a hook on the pool. It then shows one code path, not equal time, and it is true by construction, since the application's role cannot see the other tenant's rows at all. Two sharper checks: the invite function is given no cross-tenant handle (by its type), and the insert succeeds for A's active address (the thing P1 changed).
- **V10 "a request already past the guard completes":** needs a hook between the guard and the handler; say how, or drop it to U14, whose story it is.
- **No case for:**
  - P8's "the link is not spent" (V3 shows no password was set, not that the link still works later).
  - P14 (removing oneself: 204 then 401; demoting oneself).
  - P16's order and the absence of removed users.
  - P11's audit flag.
  - P17's "no address" for `user.role-changed` and `user.removed`.
  - P12's same role writing nothing.
  - P4's `again`.
  - P9 for re-invitations, 409s and `Retry-After`.
  - P13's 409 for demoting an invited owner by re-invitation.
  - The table refusing what P2 refuses (D12).
- V4 covers Q7's mechanism but not what the losing owner sees.

### One answer (question 2): what was looked for and not found

- An invitation's insert cannot be refused because of another tenant: the first index holds only rows with a password, the second is per tenant. So P7's claim holds for the invite route, and there is no wait on another tenant's transaction there.
- The 409, the limit, the list and the audit log are all the tenant's own.
- A's owner cannot learn that B invited their user.
- B's invitation has no effect on the victim's sign-in or reset in A, or on A's owner removing or re-inviting them. The exception is D4's third bullet: after A removes them, B's pending link works.
- The remaining oracle is the acceptance, open only to whoever holds the mailbox, which Q1 says.
- The remaining nuisance is email volume (D5).

## US-D7 criteria

| Criterion | Rules | Verdict |
| --- | --- | --- |
| 1. Invite by email as owner or agent; link 7 days, once | P1 to P9; V1, V6 | Partly: built here, but a link can be valid and unusable (D7), an invitation not delivered or expired is not shown (D3), the limit's store is undecided (D5) |
| 2. What an agent can and cannot do | V1, V15 only | Not here (U5's; bookings and attendance M5) |
| 3. Removal ends sessions within 60 seconds; no sign-in | P10, P11; V10, V11 | Met by the table's trigger as it stands (`0022:50-67`), at the commit |
| 4. A removed user's handed-over sessions return | P18 | Not here (U11) |
| 5. A reply submitted before the removal is sent | P10's instant; V10 in part | Partly: the instant is defined here; the reply is U14's; V10's check needs a hook (D18) |
| 6. The one owner cannot remove or demote themselves | P13, P14; V12 | Met, and stricter (an invited owner does not count); trigger change under-specified (D9); P14 has no case |

## Other documents that must change

- `docs/decisions-needed.md`: a row for P1, for D2 (the operator's message) and for P9's figure.
- `docs/adr/0008-dashboard-authentication.md`: "Links, and what an unknown address learns" (`:234-239`: how "alike" is kept; the operator's sentence); "Limits" (a row for P9).
- `docs/adr/0015-email.md:82-83`: "U10's note says how" (D3).
- `docs/design/data-model.md`: `users.email` (`:103`); the paragraph "The unique address tells one tenant…" (`:108-112`); "A tenant keeps an owner" (`:116-121`); the new column and its grant; "Access before the tenant is known" (`:585`, "of the user who is not removed" becomes "who has a password"); `:143-144` and the retention table (`:656`) per D14.
- `docs/design/api.md`: the error table (`:98` `last-owner`, `:99` `already-user`, `:103` `link-invalid`); section 7's limits; `:260` on `acceptInvitation`.
- `docs/design/openapi.yaml`: `User.status` (`removed`); `format: email` on `User` and `UserInvite` if the narrower rule is to be stated; the description of 410 on `acceptInvitation`; a 429 description for the tenant's limit.
- `docs/design/notes/m4-u4-signing-in.md`: section 3 (`:87-91`), case A7 (`:250`), Q3 (`:369`), step 5 of a confirmation (`:310-314`, the index's refusal).
- `docs/design/threat-model.md`: an entry for #224 (Q1) and for Q7 with D6's look-alike name; T23's "As built".
- `docs/requirements/user-stories.md`: US-D10, 2 (D7), if the maintainer agrees.
- `docs/plans/m4-handover-dashboard.md`: "### U10" (a design note first; what was built) and U18's row if the list gains a field.
- Code comments that state the old rule: `0021_users.up.sql:32-33`, `staff.ts:5-7` and `:67-69`, `access.ts:24-26`, `email/src/index.ts:55-56`, `commands.ts:106`.

---

## Author's response

No High finding, so no narrow review was run. The note was rewritten;
**the changes were checked by the author only.** The note's own rules
are P1 to P19; the findings below are this review's.

| # | Answer |
| --- | --- |
| D1 | Fixed. Section 2 says P1 replaces the data model's rule and is the maintainer's to take (decisions row 75), and weighs the alternative of invitations kept apart from `users`. |
| D2 | Fixed. The operator keeps its message: the command looks the address up as the cross-tenant role before inviting and refuses as today. Case V19. |
| D3 | Fixed. The list gives `invitation_expires_at` for an invited user: null while no link has been made, so an invitation that ran out and one whose email has not gone can both be seen (P16). ADR 0015's sentence is to be amended with the code. |
| D4 | Fixed. `useLink` catches the index's refusal by name and answers "not usable"; the hash's cost is accepted and said; a link refused this way works again if the other business removes the person, and that is said and has a case (V3). The wait of a second acceptance on the first's transaction is not designed further: it is the lock timeout's 503 `busy`, then 410. |
| D5 | Fixed. P9: counted from the tenant's own audit rows under the tenant's row lock, with an index; what counts; `Retry-After`; a figure for one user as well; the operator not counted; the lock-out accepted. |
| D6 | Fixed in words: Q7's "Left" and section 6 say there is no way out without the wrong business's owner or the operator by hand. No command is added. The email's text by role is P19. |
| D7 | Fixed in the note: section 2 lists US-D10 criterion 2 and `link-invalid` as changing, if the maintainer agrees, and the page's sentence gains the case. |
| D8 | Fixed: `already-user`. |
| D9 | Fixed: the trigger's two changes are spelled out; it asks for another owner only when the row has a password; it is not made to fire on `password_hash`, and why. |
| D10 | Fixed by not merging: the operator's function stays its own, keeps `not-an-owner` and `by: ops`; the second index is named. |
| D11 | Fixed: the index's condition is written with the generated column; U4's note and case A7 are listed as changing. Narrowing the policy instead was not chosen: whether a policy's expression may read a column the role has no grant on was a guess, and the column is certain. |
| D12 | Fixed: the check as several conditions; a case that inserts directly (V8); capitals are folded as sign-in folds; the operator's command still refuses them, unchanged. `format: email` in the OpenAPI file is left: bodies are checked by the route, not by the schema. |
| D13 | Fixed: V18. |
| D14 | Fixed: section 6's retention paragraph (M6); taking back an invitation empties the address at once (P11). |
| D15 | Fixed: `removed` leaves the list of statuses; order by `created_at` then `id`. |
| D16 | Fixed: P12. |
| D17 | Fixed: the head names #156 and #115; the threat rows are listed in section 7. |
| D18 | Fixed: V2 no longer counts statements; "a request already past the guard" is left to U14; cases added for the link not spent (V3), removing and demoting oneself (V14), the list (V17), `again` (V6), the limits (V9), the table's own refusals (V8). |
