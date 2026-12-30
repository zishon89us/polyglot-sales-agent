# Design review: a staff user's display name (M4 U11b)

Reviewer: an independent subagent that did not write the note, read
only, on 2026-12-30, of the note as first written (commit `docs(design):
a staff user's display name (M4 U11b)`). Its report is below, unedited.
The author's answers are in the note's section 9.

---

# Design review: a staff user's display name (m4-u11b)

**Verdict: not ready to build from.** Two High findings would break invitation acceptance as written (a wrong route path, and a pull-request order that leaves the live invitation page unable to accept). Section 3 is too vague to implement consistently in the API and the table, and N7 contradicts both the note's own section 5 and the data model. I found no path by which a colleague's address reaches an agent, and none by which one user changes another's name.

Read only; nothing was run. Paths are relative to `/tmp/review-i`.

## Findings

| Id | Severity | Where | What is wrong | Evidence | What to change |
| --- | --- | --- | --- | --- | --- |
| G1 | High | Section 4, `acceptInvitation` row | The route is given as `POST /api/v1/auth/invitation`. No such route exists. Built literally, this adds a second public route or renames a served and tested one. | `apps/api/src/auth.ts:444`; `docs/design/openapi.yaml:348-350`; `apps/api/src/inventory.test.ts:63` | Write `POST /api/v1/auth/invitations/accept`. One-line fix. |
| G2 | High | Section 10 (PR 1 the API, PR 2 the screens) with N2 | The route reads its body with `fields(body, ["token","password"])`, which refuses any body whose keys are not exactly those. Once PR 1 makes `display_name` required, the existing page (which sends only token and password) gets 400 `malformed`. Until PR 2 merges and deploys, nobody can accept an invitation, including the first owner of a new tenant. The link is not burned, but it runs out in 7 days. | `apps/api/src/auth.ts:161-171, 412-415`; `apps/dashboard/components/link-form.tsx:64-68`; `docs/requirements/user-stories.md:479` | Put the field on the invitation page in the same PR as the API change. Or have PR 1 accept an absent name (stored null, N4 asks later) and make it required in PR 2. |
| G3 | Medium | N2; section 4 ("422 at that field") | "Refused without one" does not say how. Under the API's convention a missing key is 400 `malformed` with no field named; only a present but bad value is 422 at `display_name`. The dashboard needs to know which answer to map to the field. | `apps/api/src/auth.ts:161-171, 413-414` | State: key absent or not a string is 400 `malformed`; a string that breaks section 3 is 422 at `display_name`. Add a test for each. |
| G4 | Medium | Section 4 ("the link is not used up by a refusal"); section 6 | The note does not say where the name is checked. The route's order is: token form, password form (422), `findLink`/`readLink` (410), hash (expensive, behind the hash gate), `useLink`. A name checked after the hash costs a gated hash per bad name on a public route. A name left to the table's check fails inside `useLink` and comes back as 503 through the error handler, not 422. | `apps/api/src/auth.ts:416-442`; `apps/api/src/guard.ts:250-263`; `packages/db/src/signin.ts:605-617` | State: the name is validated beside the password check, before `findLink` and before any hash. `useLink` takes the normalised name and sets it in the same `UPDATE` that sets `password_hash`, inside the `set_password` savepoint. |
| G5 | Medium | N2, section 4 (the reset) | `acceptInvitation` and `confirmPasswordReset` share one handler (`confirm(kind)`) and one schema, `TokenPassword`, with `additionalProperties: false`. A required `display_name` cannot go into the shared schema without making it required for a reset. The note never says the schema and the field list must split. | `apps/api/src/auth.ts:411-445`; `docs/design/openapi.yaml:319-330, 348-361, 2364-2379` | Name a new schema for acceptance; `TokenPassword` stays for the reset. The handler takes its field list by kind. Test: a reset sent with `display_name` is 400 and changes no name. |
| G6 | Medium | Section 1 bullet 3; decisions row 79 (g) | "The owner an operator set up … has none" is true only of an owner who has already accepted. An operator makes a first owner by writing an invitation; that owner sets a password through `acceptInvitation` and so will be asked for a name there. | `packages/db/src/staff.ts:77, 107`; `packages/db/src/operator.ts:91` | Say: users who accepted before this unit have none; every later user, first owners included, gives one at acceptance. Correct row 79 (g) to match. |
| G7 | Medium | N7; section 5 last row; section 8 (e) | Self-contradiction. Section 5 says the name goes "with the user's row, as the address is". The address is emptied at once for a taken-back invitation and set to null 12 months after `removed_at`. N7 says the name is "erased only with the tenant". So the name outlives the address, against "collect the minimum". Also, "the tenant's export" names something I did not find: the only export in the data model is US-D5's, of one contact. | `docs/design/data-model.md:712, 722`; `docs/design/notes/m4-u10-users-of-a-tenant.md:114, 120`; `AGENTS.md` section 7, Privacy | Choose one and put it to the maintainer in (e): the name is nulled by the same rule and job as `users.email`, after which past messages say "a removed user"; or it is kept longer, with the reason stated. Add a `users.display_name` row to the personal-data inventory. Delete "export" or name which one. |
| G8 | Medium | N6; section 5 ("a message to a customer: no") | US-D5's export of a contact holds every message, and the design's message carries `sent_by_user_id`. The note does not say whether a staff message in that export carries the sender's name. If it does, the customer the export is made for learns it, against N6. | `docs/requirements/user-stories.md:451`; `docs/design/openapi.yaml:3028`; `docs/design/data-model.md:722` | Add a row to section 5: a contact's export holds no staff name. Name a test for U14 or M5. |
| G9 | Medium | Section 3, the "reorder or hide" row | "Zero-width characters other than the joiners" is not a list of code points, so two builders (the API and the table) will differ. Not clearly covered: U+200E/200F and U+061C (marks; not embeddings, overrides or isolates); U+2028/2029 (category Zl/Zp, not control); U+00AD, U+034F, U+2060, U+FEFF, U+180E; tag characters U+E0001 and U+E0020-E007F; unassigned, private-use and surrogate code points. | Note section 3; nothing in `packages/core` yet | State by category. Refuse Cc, Cf, Zl, Zp, Cs, Co, Cn and every Default_Ignorable_Code_Point, with exactly U+200C and U+200D excepted. Refuse a joiner at either end or next to a space. Put the list in one exported function with a table-driven test. |
| G10 | Medium | Section 3, "at least one letter" | Blank-rendering code points are letters by category: U+3164, U+115F, U+1160, U+FFA0 are all `Lo`. A name of U+3164 alone passes every rule and shows as nothing in the holder field. Braille blank U+2800 beside one letter is a similar case. | Note section 3 | Covered if G9's Default_Ignorable rule is adopted (those four are default-ignorable). State that the letter test is `\p{L}` applied after that refusal. Add U+3164 as a test name that must fail. |
| G11 | Medium | Section 3, first and fourth rows | Two rules claim the same characters. Tab and newline are white space ("inner runs become one space") and control characters ("no control characters"). The note does not say whether "Sara\nKhan" is refused or stored as "Sara Khan", nor in what order normalise, collapse, trim, refuse and count run. Section 7 asks for "a name that breaks each rule", which cannot be written until this is settled. | Note sections 3, 7 | Fix the order: NFC (or NFKC, see G12); refuse forbidden code points; map each white-space run to one U+0020; trim; count; letter test. Say which set "white space" is (Unicode White_Space) and that tab and newline are refused, not collapsed. |
| G12 | Medium | Section 3, "normalised to NFC"; "No @" | NFC keeps compatibility characters. Fullwidth "Ｏｗｎｅｒ", mathematical and enclosed letters pass as distinct names. Fullwidth ＠ (U+FF20) and small ﹫ (U+FE6B) pass the "@" rule. The stated purpose, "so an address is not shown to an agent through the name", is not achievable: "sara at example dot com" passes. The claim is overstated here and in decisions row 79 (b). | Note section 3; `docs/decisions-needed.md:85` | Normalise with NFKC (as RFC 8266's Nickname profile does), then apply the rules; Arabic presentation forms then also fold to standard letters. Reword the purpose: "so an address is not typed or autofilled into the field by mistake; a user who wants to disclose their own address can do so in words". |
| G13 | Medium | Section 1 bullet 1; N5; N8; section 4 `held_by_name` | The impersonation risk is admitted but understated, and nothing mitigates it. An agent may name themselves as the owner does, or "Owner", "Admin", the business's name, or the interface's own words ("another user", "You", "Nobody"). Agents see only the name on a hold or a staff message. N8's remedy ("the owner's list has the address beside each") helps only an owner, and only in the list. The handover answers no identifier once U11 replaces `held_by_user_id` with `held`. So nobody looking at a conversation can tell two same-named users apart. The threat model has no entry for this; my search for "impersonat", "display", "colleague" there found nothing. Section 10 does not list `threat-model.md`. | `docs/design/notes/m4-u11-handover-with-staff.md:142-146`; `docs/design/api.md:283-286`; `AGENTS.md` section 7 ("revisit it at every milestone") | Add a threat-model entry and list the file in section 10. Refuse the interface's own placeholder strings as names. Answer an owner the holder's and the sender's address or identifier beside the name (an owner may already read addresses). Put "agents cannot tell two same-named colleagues apart" to the maintainer under (c). |
| G14 | Medium | N3; section 5 audit row; section 4 ("No limit of its own") | The name on a past staff message is the sender's current name, and the audit entry holds neither old nor new name. An agent can rename, act, and rename back; nobody can later say what a colleague was shown. The only limit is the session's request count, so each change also writes an audit row without bound, and a change to the same name is not said to write nothing. | Note N3, sections 4, 5; `packages/db/src/people.ts:274-292` (a role change writes nothing when unchanged) | Either accept and state this in section 1 and section 8, or mitigate: a small limit counted from the audit log (as invitations are), no entry and no write for an unchanged name, and the owner's view of G13. Keeping names out of the audit log is consistent with existing entries and should stay. |
| G15 | Medium | Section 6 | The table check and the API check can disagree, and section 6 says only "what a table can hold". Unspecified: what "control character" is in SQL (a POSIX class depends on the database's locale and may or may not match U+200C/U+200D, which the API allows and Urdu, Hindi and Bengali names need); what "space" is at the ends. If the table refuses what the API accepted, the answer is 503 and PostgreSQL's error detail carries the failing row. Also, "without knowing Unicode classes" is too strong: PostgreSQL can check `IS NFC NORMALIZED`. | `packages/db/migrations/0021_users.up.sql:19-24` (the existing checks use explicit ranges); `apps/api/src/guard.ts:261-263` | Write the table's check with explicit code-point ranges, each a strict subset of what the API refuses. Add a test that every name the API accepts in its table-driven list is stored, joiners included. Count in the API by code points (`[...name].length`), which is what `char_length` counts. |
| G16 | Low | Section 4, `Handover` row | "Beside `held`": the OpenAPI file and `api.md` still have `held_by_user_id` ("A second user sees `held_by_user_id`"). `held` exists only in the U11 note. The row also does not say that `held_by_name` follows `held` as computed in force: a holder whose sessions ran out is answered as "nobody", and the name must then be null although the column still names them. | `docs/design/openapi.yaml:3090`; `docs/design/api.md:316`; `docs/design/notes/m4-u11-handover-with-staff.md:99, 142-146` | Say "non-null only when `held` is `another` and that user has a name". Note that U14 replaces `held_by_user_id`. |
| G17 | Low | N5 against section 4 | N5 names three places a name is shown. Section 4 has a schema row for two; the sender of a staff message has none, though the design's message has `sent_by_user_id`. | `docs/design/openapi.yaml:3028` | Add the row (`sent_by_name`, with the same null rule and what a removed sender shows), or say U14's note defines it. |
| G18 | Low | Section 4, "For: owner, agent" | The API has three roles, and `agent` means any signed-in user; `getSession` is `x-role: agent`. "owner, agent" is not a value a route can declare. | `apps/api/src/guard.ts:30-31`; `docs/design/openapi.yaml:237` | Write `agent`. |
| G19 | Low | Section 4, `changeOwnName` | 204 leaves the dashboard holding a session answer with the old name; the home page keeps the session in a hook. Nothing on the server caches it (the user's row is read on every request), but the note does not say the page must ask again. The path is new in shape: the only own-account change today is `POST /auth/password`. `PUT` is in use elsewhere, so the method is acceptable. | `apps/dashboard/components/home.tsx:16-20`; `apps/api/src/auth.ts:490, 532`; `packages/db/src/signin.ts:427-449` | Answer 200 with the `Session` body, or state that the page re-reads `getSession`. No recent authentication is needed; the note could say so. |
| G20 | Low | Section 6, grants | True that the tenant's role updates by column and needs a new grant. Not stated: the cross-tenant role reads `users` by column and must not be granted `display_name`; and `useSession`'s row type and the session body must gain the field. | `packages/db/migrations/0021_users.up.sql:41-43`; `packages/db/migrations/0022_sign_in.up.sql:13`; `packages/db/migrations/0026_users_address_rule.up.sql:57`; `packages/db/src/signin.ts:370-383` | Add: no grant to `psa_cross`, with a test that its read of the column is refused. |
| G21 | Low | N6, "the model" | After a hand-back the assistant has the staff messages as context. The note names no test that prompt assembly leaves the sender's name out. NFR-V7 and NFR-V2 list phone numbers and contact names only, so the existing scans do not look for a staff name. | `docs/requirements/user-stories.md:429`; `docs/requirements/nfr.md:62, 67` | Name the prompt test (with U14) and extend the two NFRs' wording to staff names. |
| G22 | Low | Section 5, emails to staff | Leaving U15 open is acceptable, but U15's emails go to every staff user, agents included. A name in them is consistent with N5; an address is not. | Note section 5 | Add the constraint now: "U15 may hold a name, never a colleague's address". |

## Question 8: the tests of section 7

**Rules with no test named:**
- N4 (the prompt, and using the dashboard without a name).
- N6 for the model and for the customer (G8, G21).
- N7 (a removed user's name is still answered and marked).
- N8 (two users are stored with the same name).
- A missing name as against a bad one (G3).
- A bad name costs no hash (G4).
- A reset sent with `display_name` (G5).
- The API and the table agree (G15).
- The cross-tenant role cannot read the column (G20).
- `held_by_name` null cases: deferred to U13/U14, but no rule is written for them to test against (G16).
- An unchanged name writes no audit entry (G14).
- Tagalog and English names; section 7 lists four scripts of six.

**Tests that could not fail as described:**
- "No request changes another's (there is no route that could name one, and the inventory holds that)". The inventory compares served routes with the OpenAPI file and roles. It does not check that no route takes a user identifier with a name. Replace with: `changeOwnName` sent with an extra `user_id` field is 400, and user B's row is unchanged after A's change.
- "No route an agent may call answers an address of another". Today no agent route answers anything about another user (`/users` is owner-only; handover routes are not served), so it passes with nothing under test. It must be written over the inventory's whole list of agent routes, so it starts to bite when U13/U14 add routes.
- "Another tenant's owner sees nothing of it". This is the existing tenant isolation of `listUsers`; it adds nothing unless it also covers the cross-tenant role.
- "No log line of the requests above holds the name". The server's logger is off and the guard logs codes only, so this passes trivially. It means something only if it includes a refused name and a refusal by the table.

## Question 9: choices the note makes without putting them to the maintainer

- The PR split and the transition for a required field on a served, tested route (G2). Section 8 (a) presents "required" without saying it changes the existing flow and its tests.
- The name is never nulled after removal, while the address is after 12 months (G7). Section 8 (e) offers only "stays" or "erased at removal".
- Nobody is told when a name changes, and the audit log keeps no names (G14).
- An owner is shown no more than an agent on a hold or a message (G13).
- NFC rather than NFKC, and no reserved words (G12, G13).
- "No limit of its own" (G14).
- What a contact's export holds (G8).
- U15's emails (G22).

## Checked and found sound

- Users have only an address: `users` has no name column (`0021_users.up.sql:10-31`), and `TenantUser`, the session body and the `User` schema carry none.
- The invitation page sets a password only, and a reset is the same handler and component.
- The tenant's role has column-level `INSERT` and `UPDATE` on `users`; an invitation's `INSERT` needs no change. Migration 0029 is the next number (0028 is the last).
- "The dashboard has no way to put raw markup on a page": `apps/dashboard/boundary.test.ts:34-59, 244` refuses `dangerouslySetInnerHTML` and `innerHTML`.
- An invitation page and a home page exist for the field and the prompt.
- An agent reading their own address from `getSession` is consistent with N5. No served route an agent may call answers another user's address. `api.md` section 5 gives agents nothing under Users.
- Logs: `logger: false` (`apps/api/src/server.ts:62`). The guard and the auth routes log an event and a code, never the error's words or a body. `invalid(...)` problems are answered, not logged. A refused name is not written by the API.
- An audit entry without the name matches existing entries: none holds an address.
- `changeOwnName` takes the user from the session, so it cannot name another user. As a non-GET route under `/api/v1` it gets the Origin and forgery checks and the session count from the guard, without code of its own.
- "Marked as removed" is buildable: `removed_at` is on the row and the tenant's role may select it.
- `held_by_name` leaks nothing across tenants (row-level security on `users` and `handovers`). It does not let an agent enumerate users beyond those who hold or sent something, which N5 intends.
- Names with apostrophes, hyphens and dots ("O'Neil", "Abd al-Rahman", "Dr. Sara") pass section 3. Every one of the six languages' names has a `\p{L}` letter. 60 code points is ample for Indic names with combining marks.
- Not requiring recent authentication for a name change is right.

## Not checked

- PostgreSQL's own server log settings. A check constraint's refusal writes "Failing row contains …" with the row's values to the server log by default; whether deployment suppresses that is not in the files read (bears on G15).
- Whether any audit-log reading route for owners exists or is planned (bears on G14).
- `docs/design/threat-model.md` beyond a keyword search; `docs/design/notes/m4-u4`, `m4-u5`, `m4-u7` in full.
- The figures in `apps/api/src/session-limit.ts`.
- `apps/ops/src/commands.ts` line by line; I relied on `packages/db/src/staff.ts` for how a first owner is made.
- Prompt assembly code: a search of `packages/*/src` for prompt files naming staff found nothing, so G21 rests on the user story, not on code.
- The design review file the note cites (`docs/reviews/2026-12-30-design-m4-u11b-display-name.md`) and `tools/log-shape.test.ts`.
- Nothing was run.

---

# Part B: the narrow review of G1 and G2

By a second independent subagent, read only, of the revised note.
Unedited. The note's section 9 says how its findings are answered.

# Narrow re-review: m4-u11b display name, G1 and G2

Read only, 5 tool calls, nothing run. Statements about ECMAScript and Unicode are from knowledge, not from executing anything.

**G1: fixed.** Section 4 names `POST /api/v1/auth/invitations/accept`, which is the served route (`apps/api/src/auth.ts:444`) and the `acceptInvitation` path in `docs/design/openapi.yaml:348-350`.

**G2: fixed.** Section 10 item 1 and section 8 (a) put the page's field and the API's requirement in one pull request, so no merged state refuses invitations. One residual gap remains (M1 below); it is not High.

**No new High finding.** Nothing in sections 3, 4, 6 or 10 is unbuildable, burns or permanently refuses an invitation, locks a user out, or shows a name or address to someone the note excludes.

## New findings

### M1 (Medium): the note is silent on the mixed-version window at each deployment
The API and the dashboard are separate services with separate images (`docker-compose.yml:74` and `:108-112`). One pull request does not make them switch at the same instant.

- **New API, old page still open:** the old page sends `{token, password}` (`apps/dashboard/lib/api.ts:145-146`). `fields()` wants exactly the listed keys (`apps/api/src/auth.ts:161-171`), so the answer is 400 `malformed`.
- **What the user sees:** `messageFor` has no case for 400 on this page and falls to the generic message with no field marked (`apps/dashboard/lib/messages.ts:117-136`). The form and the token stay (`apps/dashboard/components/link-form.tsx:76-81`), so retrying fails the same way.
- **The link is not burned:** the 400 returns at `auth.ts:412-415`, before `findLink` at `:426`.
- **Recovery:** a reload loses the token, because it was taken out of the address bar (`link-form.tsx:31-39`). The user must open the link from the email again, which loads the new page and works within the link's 7 days.
- **New page, old API:** three keys against a two-key list gives the same 400 until the API is replaced.

This is acceptable, but the note should say it in one or two sentences. Section 8 (a)'s "no invitation is ever refused for it" is too strong; "no link is used up; a page open across the deployment must be opened again from the email" is accurate.

### M2 (Medium): section 10 does not name the page's message mapping
Today any 422 on the invitation page that is not at `token` is shown as a refused password at the `password` field (`apps/dashboard/lib/messages.ts:132-134`). Unless `messageFor` changes in pull request 1, a bad name shows as a bad password. Section 10 item 1 says only "the page's field"; it should add the 422 at `display_name` and its message.

### L1 (Low): how `useLink` takes the name for one kind and not the other is unstated
It is buildable. `useLink(app, tenantId, tokenId, kind, tokenHash, passwordHash, now?)` (`packages/db/src/signin.ts:574-582`) serves both kinds, and the single `UPDATE users SET password_hash` is at `:607` inside the savepoint (`:605-616`).

- The note should say the name travels with the kind, for example `{kind: "invitation", displayName} | {kind: "reset"}`, so a reset cannot carry one.
- The catch at `:608-612` rethrows everything but the one-address conflict. A table check refusing a name would therefore be a 503 with the link unspent, never a burned link. That rests on section 6's "refuses less" test, as the note says.

### L2 (Low): the column grant works, with one unconfirmed assumption
- `psa_app` has UPDATE by column (`packages/db/migrations/0021_users.up.sql:43`), so adding `display_name` is needed and sufficient.
- `psa_app` has table-wide SELECT (`0021:41`), so it reads the new column with no grant.
- `psa_cross` has column SELECT only (`0022_sign_in.up.sql:13`, `0026_users_address_rule.up.sql:57`), so it gets nothing by default, as section 6 wants.
- `withTenant` sets only `app.tenant_id` (`packages/db/src/tenant.ts:69`) and no role. I did not confirm that the pool connects as `psa_app`.

### L3 (Low): section 3 is expressible in Node 22, with four things to state
`String.prototype.normalize("NFKC")` and, with the `u` flag, `\p{Cc}`, `\p{Cf}`, `\p{Zl}`, `\p{Zp}`, `\p{Cs}`, `\p{Co}`, `\p{Cn}`, `\p{White_Space}`, `\p{L}` and `\p{Default_Ignorable_Code_Point}` (alias `\p{DI}`) are all in ECMAScript's property tables. NFKC leaves U+200C and U+200D alone and folds Arabic presentation forms to base letters, so the joiner exception survives.

- U+200C and U+200D are themselves Cf and default-ignorable, so the exception must be tested before the refusal, not after.
- "Space" in the joiner exception is evaluated at step 2, before step 3 collapses. It must mean White_Space, not U+0020.
- `Cn` depends on the runtime's Unicode version. The browser's first check and the API can disagree on recently assigned characters; the API decides.
- Default-ignorable includes the variation selectors U+FE00 to U+FE0F, so an emoji written with one is refused. None of the six test languages needs them, but the note should say so.

### L4 (Low): no name found that the API accepts and the table refuses
Every range in section 6's check is Cc, Zl, Zp or Cf, all refused at step 2. U+00A0 and U+3000 become U+0020 under NFKC, U+0085 is Cc, and after step 3 only single inner U+0020 remains. Fullwidth "@" folds to "@" and is refused by both. This assumes a UTF-8 database, so `char_length` counts code points.

### L5 (Low): `changeOwnName`'s limit is buildable as `inviteUser`'s is
`waitFor` counts `audit_log` rows by action and subject in a window and returns the seconds to wait (`packages/db/src/people.ts:113-133`); a 24-hour copy over `user.name-changed` works. `audit_log.action` is only checked non-empty (`0001_core_tables.up.sql:121`), so the new action needs no migration.

- `inviteUser` holds the tenant's row first (`people.ts:153`). The name change needs the user's row held the same way, or two simultaneous requests both pass the count.
- The note does not say whether the 429 carries `Retry-After`, as `limited` does (`people.ts:110`).

### L6 (Low): 400 for a non-string `display_name` differs from the token's treatment
A non-string `token` is 422 at `token` today (`auth.ts:417-418`); the note makes a non-string `display_name` 400. Either is buildable; the note should say it is deliberate.

### L7 (Low): callers of the acceptance route
No non-test caller breaks beyond the two the pull request changes anyway: `apps/dashboard/lib/api.ts:146` and `apps/dashboard/components/link-form.tsx:68`. Nothing in `tools/`, `apps/ops` or `evals` calls the route or `useLink`; `tools/dev-setup.sh:44` and `tools/journey-setup.sh` only create an invitation.

Tests that must change, none listed in the note:
- `apps/api/src/auth.test.ts:1026` (the shared helper), `:1068`, `:1102`, `:1108`
- `apps/dashboard/lib/api.test.ts:66`, `:118`
- `apps/dashboard/browser/journey.browser.test.ts` (it drives the form; around `:342` and `:1089`)
- the direct `useLink` callers in `packages/db/test/`: `signin.test.ts`, `address-rule.test.ts`, `people.test.ts`, `hold-ends.test.ts`

## Not checked
- The text of the generic message shown for the 400.
- The connection role of the application's pool, and the database's encoding.
- `apps/api/src/inventory.test.ts`, `packages/db/test/policy-check.test.ts` and the `TokenPassword` schema body in `openapi.yaml`.
- Whether step 7's words "in each language the dashboard has" can be reached from `packages/core`.
- Sections 1, 2, 5, 7 and 9 beyond what G1 and G2 touch; findings G3 to G22.
- Anything at run time: no regular expression, normalisation, migration or test was executed.
