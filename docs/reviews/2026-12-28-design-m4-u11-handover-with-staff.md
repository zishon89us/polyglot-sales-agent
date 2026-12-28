# Design review: the handover with staff (M4 U11)

Reviewer: an independent subagent that did not write the note, read
only, on 2026-12-28, of the note as first written (commit `docs(design):
the handover with staff (M4 U11)`). Its report is below, unedited. The
author's answers are in the note's section 11.

---

# Design review: the handover with staff (m4-u11)

**Verdict: not ready to build from.** Three rules cannot be built as stated against the code as it is (E1, E2, E3), D4 contradicts itself (E4), and five sequences end differently from what the note says (E5 to E9). The lock argument of section 7 holds for deadlocks, but not for a hold surviving a removal (E7).

All paths are under `/tmp/review-u`. "Note" is `docs/design/notes/m4-u11-handover-with-staff.md`.

## Findings

| Id | Sev | Where | What is wrong | Evidence | What to change |
| --- | --- | --- | --- | --- | --- |
| E1 | High | Section 1 ("24-hour detachment stays"), section 4, A8, A12, section 10 | The note keeps M3's 24-hour detachment and adds a check "a hold only in the two attached states", but names neither place that detaches as something this unit changes. `detachHandover` and the session-ending UPDATE in `openSession` set `state = 'detached', session_id = NULL` and nothing else. With A12's check, each fails on a held handover. `openSession` is called by `sessionFor`, so storing the customer's next inbound message would fail too. If the hold is cleared instead, then 24 hours after `attached_at` the customer's next message detaches the handover, `joinHandover` returns "none", and the assistant answers in a session the holder believes they hold. A4 does not move `attached_at`, so taking over a 23-hour-old handover gives a one-hour hold. `raiseEmergency` detaches then re-attaches, so A8's "the hold stays" is false after 24 hours. | `packages/db/src/handover.ts:289-295`; `packages/db/src/sessions.ts:94-98, 122-135`; `packages/db/src/outbound.ts:601-609, 1161-1171`; note lines 35-37, 76, 99, 103, 199-202 | Give the hold's end at both detachments a rule number and put `sessions.ts` and `detachHandover` in section 10's list. Decide and state what the 24-hour rule does to a held handover: exempt it, restart `attached_at` at a take, or say plainly that a hold lasts at most 24 hours before U12. Add a test for it, and for an emergency after 24 hours of hold. |
| E2 | High | D3, A2 ("the customer is told nothing") | As built, the first customer message in a handed-over session with no live telling for this attachment is told "a person will reply". A takeover with the reason `staff` alone stores no telling, so `live.rowCount === 0` and `joinHandover` sends the handover text. The note does not name `joinHandover` as changed, and section 8 has no test that a customer writing during a staff-only hold is sent nothing. | `packages/db/src/outbound.ts:615-630`; `docs/design/notes/m3-u11-handover.md:147-158`; note lines 60, 93 | State the rule for `joinHandover` when the only reason is `staff`, and what it does once another reason is added. Add the test. Or decide the customer is told at their next message, and put that to the maintainer under row 70. |
| E3 | High | D6, section 9d, section 10 | "Starts the turn cap again from 0" cannot be done as described. The cap is not a column: it is `count(DISTINCT turn_id)` over `ai_traces` for the session, read in two places. Migration 0028's list has no column for a restart point. The reset of `guardrail_fallbacks` is nearly redundant: a handover already sets it and `unreadable_batches` to 0. | `packages/db/src/outbound.ts:118-119, 208, 905`; `docs/design/state-machines.md:217`; `packages/db/src/handover.ts:234-241`; note lines 63, 199 | Add a column such as `sessions.turns_counted_from`, change `turnsOf` in both uses, and list it in the migration. Say that `unreadable_batches` needs nothing and why. |
| E4 | Medium | D4, section 4 rows "signs out" and "no dashboard session left", A10 | D4 mixes two models. (1) A sign-out clears every hold of the user, even when that user has a second live session on another device. Expiry of one of two sessions clears nothing. Holds are not tied to a session (no such column). (2) Expiry leaves the column set and "counts as unheld". If nobody takes it, the holder's next sign-in puts the hold back in force with no act and no audit entry. Sessions idle out after 1 hour and end after 12 hours at most, so this is routine. (3) "Counts as unheld for every rule above" means an owner's release of such a hold is refused `not-holder`, so the stale column can be cleared only by taking. (4) Section 6 does not say whether `held` reports the column or the computed value. (5) Other ways sessions end are not classified: a password reset deletes all, a password change deletes the others, a sign-in replaces one. | `packages/db/src/signin.ts:301-304, 341, 405-410, 453-473, 568, 686`; `packages/core/src/access.ts:112-114`; `docs/design/data-model.md:186-194`; note lines 61, 78-79, 101 | Pick one model. Either the hold is cleared (and audited) by whatever deletes the user's last session and lazily at the next take, and never revives; or it is purely computed and sign-out clears nothing. State the two-session case. Define `held` and release under a lapsed hold. |
| E5 | Medium | A2, section 8 H3 | (a) `held` is in the status list of migration 0001, but nothing in `packages/db/src` sets it, so "`pending` or `held`" describes a state no assistant reply has. (b) M3 discards only `status = 'pending' AND unknown_outcomes = 0`; A2 drops the qualifier without saying so. (c) A reply in `sending` at the takeover is not discarded. If that send is to be retried, `apply` puts it back to `pending`, and the send job does not look at handovers, so it goes out after the takeover. "A reply the channel was already given is not recalled" does not cover a retry. The H3 test "never sent, also when the sending step runs at once" is not decidable as written. | `packages/db/migrations/0001_core_tables.up.sql:106`; `packages/db/src/handover.ts:243-247`; `packages/db/src/outbound.ts:1625, 1648-1654, 1819-1825` | Say which statuses, with the `unknown_outcomes` rule. Say what happens to a `sending` reply that comes back for retry while handed over, and make the test name both orders and their results. |
| E6 | Medium | A5, section 9h, section 8 | "The assistant does not answer what arrived while staff held it" holds only if a turn ran during the hold and marked the batch handled. A message whose turn job has not yet run at the hand-back is still unhandled. Its turn then finds no handover and answers it. A5 states no mechanism, and the test passes or fails by timing. | `packages/db/src/outbound.ts:597-599, 631-635`; `packages/db/src/sessions.ts:101-105` (a session's end does mark them) | A hand-back marks the session's unhandled inbound messages as handled in its transaction. Test with a turn job queued across the hand-back. This also settles (d), a message right after the hand-back. |
| E7 | Medium | A11, section 7 | The deadlock argument is sound, but the safety one is not. A1 reads the asker's row unlocked "before any lock". A takeover that read before the removal and commits after the removal's UPDATE of handovers leaves a hold by a removed user. The FK accepts it, since removed users are kept. Only D4 hides it, and D4 is an unanswered choice (9a); under its "otherwise" only an owner's release would end that hold. Sign-out has the same race, and `endSession` holds no user row today, contrary to section 7's wording. | `packages/db/src/people.ts:316-341`; `packages/db/migrations/0021_users.up.sql:26, 243`; `packages/db/src/signin.ts:459-463`; note lines 135-145 | Each take locks the asker's row `FOR SHARE` with `removed_at IS NULL`, before the contact's lock. That conflicts with the removal's `FOR NO KEY UPDATE` and is taken while holding nothing, so section 7's invariant still holds. Test removal against a take for "no hold by a removed user", not only for no deadlock. |
| E8 | Medium | A8, section 8 H1 | "Absorbed as before … and the customer told what that reason tells" contradicts itself. As before, a trigger that is added tells nothing unless it is an emergency. So a model-read trigger (`requested`, `sensitive-topic`) at the end of a turn that a takeover overtook is added silently. Only a button tap gets a telling, through E2's path. The H1 test "the customer told once, for the customer's reason" fails in the order takeover-first for those triggers. The plan's topic #140 is this question, and the note's header does not list #140. | `packages/db/src/handover.ts:251-259`; `packages/db/src/outbound.ts:387-409`; `docs/plans/m4-handover-dashboard.md:307-310` | State the telling rule for a reason added to a handover that has told nothing for this attachment. Change `applyHandoverTrigger` or the claim. |
| E9 | Medium | A1 | "A turn and an act of staff are one after the other, never interleaved" is untrue. A turn is several transactions under a lease held across the model call, and a takeover only takes row locks between them. What keeps H3 is the check at each turn end that the session was handed over meanwhile, which the note never names. The note does not say the takeover ignores the lease. | `packages/db/src/outbound.ts:330, 380-386, 1028-1037, 1232`; `packages/db/src/sessions.ts:22-27` | Replace the claim with the real argument, naming every turn end that must check. Say the take neither takes nor waits for the lease. Add a test of a takeover while the model call is in flight. |
| E10 | Medium | Section 1, section 9f, decisions row 78 | Choice (f) is understated. Routes are `agent`, so any agent, not only "an owner with a script", can take over every active conversation. Before U13 no route lists what is held. Before U15 nobody is emailed. An owner's release does not un-silence (A6), so the owner must release, take and hand back each one. The only bound on the silence is the 24-hour rule, which E1 leaves undecided. | `docs/design/openapi.yaml:1235, 1336, 1374`; `docs/decisions-needed.md:84`; note lines 97, 193 | Put the worst case in 9f and row 78 as it is. Consider owner-only or unserved until U14. |
| E11 | Low | D2, section 9b | The change to the machine's "Staff message" row for `detached` and `followed-up` is workable, since an open reply window implies an active session. Two effects are not stated. Between the take and the send the handover is `waiting` and the customer has been told "a person will reply" (M3's re-attachment) with the assistant silenced. And A3 does not say that unsent assistant replies of that session are discarded at the re-attachment, while A4 says "nothing is discarded". US-C14, 17 and plan row U14's exit criterion "one from a detached handover attaches the current session" change meaning; the plan is not among the documents to change. | `docs/requirements/user-stories.md:250`; `docs/design/state-machines.md:171`; `docs/plans/m4-handover-dashboard.md:161`; `packages/db/src/handover.ts:234-256` | State both effects in A3. Add the plan and US-C14, 17 to the documents changed. |
| E12 | Low | Section 6 | "Changes what two answer" does not add up: three operations are built and all answer `Handover`. The schema requires `conversation_id`, `overdue` and `opened_at` and has `held_by_user_id`. The note's answer omits `conversation_id` and `overdue` and replaces the holder field. The schema is shared with `listHandovers` and `closeHandover`. `handovers` has no `conversation_id` column. | `docs/design/openapi.yaml:3053-3123`; `docs/design/api.md:316` | Give the exact schema change and what `overdue` is before U16. |
| E13 | Low | D6, D7 | A session handed over for the daily token budget and handed back is handed over again at the next message and told again, since the budget is "not touched". After (d) the cap is per interval between hand-backs. Row 78 says the second; the note says neither. | `docs/decisions-needed.md:61, 84` | Say both in D6. |
| E14 | Low | A6, section 4 | A takeover with the reason `staff` alone that is released, or whose session ends, becomes `detached`. It sits on the waiting list as unanswered and counts in the handover-rate metric until a trigger finds it after 14 days. | `docs/design/state-machines.md:117-118`; `packages/db/src/handover.ts:181-190` | State it, or close such a handover at the session's end. |
| E15 | Low | Header, section 1 | The header claims US-D3, 2 to 5. Criterion 3 ("they see who holds it and cannot send") is deferred to U13 and U14, and only `held: "another"` is built. | `docs/requirements/user-stories.md:428` | Say criterion 3 is met in part. |
| E16 | Medium | Section 8 | Tests are missing, unwritable or unable to fail. See the list below. | — | Add or reword as listed. |

### E16 in detail

- **No test named:**
  - A3's refusal `no-active-session`, and A3's 14-day closing under a takeover.
  - A6: the assistant stays silent after a release.
  - A8: the hold stays when a trigger is absorbed.
  - A10: entries for removal and sign-out, and "no number or name of the customer" (the test says only "no text").
  - A12: the `answered_at` check.
  - D3: nothing told at the customer's next message.
  - D4: two sessions, a hold coming back, and sign-out. The heading says "Removal and sign-out" but only removal is described.
  - A takeover during a model call.
  - The holder's removal concurrent with their own hand-back.
  - Two owners: one releases while the holder hands back.
- **Cannot be written before U14:**
  - A7 "called from the step that records a send, inside its transaction and locks".
  - A7 "a message of a user who no longer holds, accepted late, still answers". No staff message row can exist yet, and the function's input is not specified.
  - A5 "the staff's messages among the history".
- **Could not fail because of this unit:**
  - "An insert of a second open handover by hand: refused by the index" and the two H3 check rows. They test migration 0013 as built.
  - "A message that arrived during the hold is not answered by itself" passes trivially unless the E6 timing is forced.
  - "One audit entry … no text of a message" cannot fail if the function takes no text.

## Answers to the nine questions, in brief

1. **Truth.** Untruths: A1's "never interleaved" (E9); A2's `held` and the missing `unknown_outcomes` qualifier (E5); A8's "as before" (E8); section 7's "a sign-out holds the user's row" (E7); section 6's "changes what two answer" (E12). The rest is true: states entered in M3, the index and check of 0013, the 14-day rule, the four operations, and the 409 table.
2. **The machine.** Hand back from `waiting`, a trigger in `detached` and `followed-up`, and "removed staff user held it" all agree. Undeclared differences: E1 (detachment against the hold), E8, E11.
3. **D4.** It is computable: expiry is not stored, but `ENDED` is plain SQL over `last_used_at` and `created_at` (`signin.ts:301-302`; the constant is private and must be shared). A concurrent sign-in is harmless, because the taker wins. The rule is inconsistent and the hold can come back (E4).
4. **Sequences.**
   - (a) Safe by the turn-end checks, but not stated (E9).
   - (b) `pending` is discarded; a `sending` reply and its retry are sent, unstated (E5).
   - (c) The message joins and is marked handled, but the customer is told (E2); a job queued across the hand-back answers old messages (E6).
   - (d) Answered, correct once E6 is fixed.
   - (e) E1.
   - (f) Serial under the handover's row lock. The loser is refused `not-holder`. Safe, but no test.
   - (g) No deadlock: the FK's KEY SHARE does not conflict with the removal's `FOR NO KEY UPDATE`, and the removal changes no key column (`people.ts:318, 330-332`).
   - (h) The hold survives (E7).
5. **D6.** E3 and E13. No abuse by a customer, who cannot trigger a hand-back. The other session marks (disclosed, awaiting retry, language) need nothing.
6. **Security.** No act US-D7, 2 forbids. `no-active-session` reveals only what staff may read, provided the tenant check comes first. (f) is E10.
7. **Tests.** E16.
8. **Section 9.** Choices made silently that are the maintainer's: the 24-hour rule under a hold (E1), telling at the next message (E2), the fate of `sending` replies (E5), and the `staff`-only handover counted as unanswered (E14). (f) is framed too mildly (E10).
9. **Exit criteria.**
   - Columns: covered, though the migration list is short (E1, E3).
   - Discard: covered in part (E5).
   - Second user refused: covered.
   - Hand-back both ways: covered, through A7's function called by a test.
   - Removed holder: covered, except the race (E7).
   - H1 and H3 tests: named, but two cannot fail and one is undecidable (E16, E5).
   - Lock-order test: described.

## Checked and found sound

- M3 enters exactly `waiting`, `detached` and `closed-unanswered` (reason `expired`).
- H1's partial unique index and the attached-exactly check are in migration 0013, lines 31-32 and 50-51.
- A detached handover over 14 days old is closed only when a trigger finds it (`handover.ts:181-190`).
- The lock order is contact then conversation, wherever a turn ends in a handover (`outbound.ts:328, 592, 1147, 1898`).
- Section 7's no-deadlock argument holds.
- `not-holder` covering "nobody holds" matches `api.md:89`.
- D5 matches the state machines ("answers at the moment the channel accepts it").
- A removed user's sessions are deleted by trigger and none can be made afterwards (0021, lines 128-146 and 243).

## Not checked

- Whether a contact can have two conversations. If so, a takeover on the second would move the attachment and un-hand the first session (`handover.ts:175, 211`).
- Whether a turn in flight can run tools (bookings) after a takeover.
- `lease.ts` (whether `holdsLease` locks the conversation row).
- The "users have no name" claim: I saw only the column grants in migration 0021 (`email`, `password_hash`, `role`, `removed_at`), not the table definition.
- `m4-u10-users-of-a-tenant.md`, the route inventory, the #381 test itself, the audit function's columns, and the executable model `handover_machine.py`.
- Nothing was run.

---

# Part B: the narrow review of E1, E2 and E3

By a second independent subagent, read only, of the revised note
(commit `docs(design): the handover note revised after its review`).
Unedited. It found a new High finding, N1; the note's section 11
answers N1 to N8, and Part C below is the check of N1's fix.

# Narrow re-review: E1, E2, E3 of the handover-with-staff note (M4 U11)

Read only; nothing was run. Paths are under `/tmp/review-u`. "Note" is `docs/design/notes/m4-u11-handover-with-staff.md`.

| Id | Verdict |
| --- | --- |
| E1 | **Fixed, with a new problem** (N1 High, N2 to N4 Medium, N5 Low) |
| E2 | **Fixed in the design** (N6, N7 Low) |
| E3 | **Fixed in the design** (N8 Low) |

## E1: the 24 hours and the session's end against a hold

What is now sound:
- Both statements that set `state = 'detached'` (`packages/db/src/handover.ts:289-295`, `packages/db/src/sessions.ts:94-98`) have a rule that clears the hold in the same statement (A13, note line 116), and both are in section 10 (note lines 240-242).
- For a `waiting` handover, held or not, the new check is satisfied on both paths. The other state changes (the 14-day close at `handover.ts:183-188`, re-attachment at `212-221`) either act on an already unheld row or end in an attached state.
- "Hold set but not in force" is defined: the check clears it and the 24 hours start then (A13). It can be built in the worker's transaction: `user_sessions` is readable by `psa_app` under the tenant's policy (`packages/db/migrations/0021_users.up.sql:114-119`).
- No unending silence: a holder's dashboard sessions run out, the customer's next message then clears the hold, and 24 hours later the handover detaches.

New findings:

| Id | Sev | What is wrong | Evidence | What to change |
| --- | --- | --- | --- | --- |
| N1 | High | **A session ending on an `in-progress` handover has no buildable rule.** Three readings, and the two the note supports fail. (a) Section 4 as written, "→ detached": `answered_at` stays set in `detached`, so A14's new check fails inside `openSession`, and storing the customer's next message fails. (b) The code as it is: both detaching statements act only on `state = 'waiting'`, so the handover stays `in-progress`, held, on an ended session. The next trigger in the new session is "attached", sets `state = 'waiting'` with `answered_at` set, and the same check fails at a turn's end; the stale hold also moves to the new session. (c) The state machine, "→ `answered`": all checks pass, but section 2 says `answered` is not entered in this unit. Reachable once A7 is called (by this unit's own test, then by U14's real send). | Note lines 59, 87, 110, 117; `sessions.ts:94-98`; `handover.ts:211-221, 291-292`; `docs/design/state-machines.md:176, 193-195` | State the session-end rule for `in-progress`: either `answered` (hold cleared, `ended_at` set, `answered_at` kept), or `detached` with `answered_at` cleared and the machine changed. Widen both statements' `WHERE`. Add a test: in-progress, held, session ends, next message stored, next trigger. |
| N2 | Medium | **The 24-hour check against `in-progress` is unstated.** `waitingHandover` returns both attached states, but `detachHandover` acts only on `waiting`. For an unheld `in-progress` handover over 24 hours old, `joinHandover` detaches nothing and returns "none". The turn then calls the model, and at its end finds the handover and stores no reply. Every customer message costs a model call and a counted turn for silence. Section 4 says "unheld `waiting`"; A13 says "an unheld one". | `packages/db/src/outbound.ts:597-609, 380-386`; `handover.ts:274-275, 291-292`; note lines 87, 116 | Say in A13 that the 24 hours apply to `waiting` only, and that `joinHandover` and the emergency path skip the check for `in-progress`. Add a test. |
| N3 | Medium | **`hold_ended_at` is defined by meaning, not set on each path.** A6 (release) and A13's own check say so. A12 (removal), D4 (last session deleted; sign-in with none live) and an owner's release do not. If one path misses it, a handover attached over 24 hours ago is detached at the customer's next message and the assistant answers at once. No check can enforce it. | Note lines 72, 109, 115, 116 | List every path that ends a hold on an attached handover as setting `hold_ended_at`, or name one function all of them call. Add a test per path. |
| N4 | Medium | **The emergency path is not in section 10's list.** A8's "therefore never detaches a held one" is true only if `raiseEmergency`'s own copy of the 24-hour test is changed. As built it tests `attachedAt` alone and calls `detachHandover`, which under A13 would clear the hold and re-attach unheld. Section 8's test would catch it; the list of changes would not prompt it. | `outbound.ts:1161-1171`; note lines 111, 240-243 | Add the emergency path to section 10 and state the shared rule once: held and in force; held and not in force; unheld from the later time. |
| N5 | Low | A11 does not list a hold cleared by A13's check, or one replaced by a take, among audited events. | Note line 114 | Add them or say why not. |

## E2: what the customer is told

A9 is enough to build both places from. The rule sits inside `applyHandoverTrigger`, so every call site inherits it (`outbound.ts:390, 613, 1172, 1260, 1988`).

- **Takeover, then button tap:** the tap's trigger is "added" and A9 tells there. The telling is stored with `created_at = at >= attached_at`, so `joinHandover`'s `live` query in the same transaction finds it and does not tell again (`outbound.ts:611-630`; `handover.ts:115-128`). Told once.
- **Button tap, then takeover:** told at creation (`handover.ts:254-255`). A4 adds `staff`; a live telling exists, so nothing more. Told once.
- **Model trigger absorbed by a staff-only handover:** told at the turn's end (`outbound.ts:387-401`); the next message finds it live. Told once.
- **Staff-only hold, customer writes:** `joinHandover` must skip when the only reason is `staff`. A9 states it and section 8 has the test.
- **Emergency:** unaffected. The emergency branch comes first in `applyHandoverTrigger` (`handover.ts:252-253`), its telling carries the handover's id and so counts as live, and `needsEmergency` in `joinHandover` is independent of the new rule. An urgent handover always has a non-staff reason (`0013` line 33-34).

| Id | Sev | What is unclear | Evidence | What to change |
| --- | --- | --- | --- | --- |
| N6 | Low | A4 says "nothing is told", but A9's "also when a reason is added" read literally tells at a take that adds `staff` to a handover whose tellings all failed. Told once at most either way. | Note lines 107, 112 | Say whether adding `staff` is a reason added for A9. |
| N7 | Low | A model trigger absorbed by a staff-only handover that is already `in-progress` tells "a person will reply" after a person has replied. `joinHandover` must also read the reasons after the tap's trigger, not from `waiting.reasons` read at line 597. | `outbound.ts:597, 613`; note line 112 | State both. |

## E3: the turn cap

`turnsOf` is read in exactly two places (`outbound.ts:118-119`, used at `208` and `905`), and D6 with section 10 covers both. `ai_traces` has three time columns (`packages/db/migrations/0009_traces.up.sql:12, 18, 21`): `created_at`, `turn_started_at` (the turn's) and `started_at` (the call's). The index `(tenant_id, session_id, started_at)` at line 81 serves a comparison on `started_at`. The rule is buildable.

A turn across the hand-back cannot be miscounted by more than one. During a hold no model call is made (`joinHandover` returns before it), so the only straddling case is a turn begun before a takeover whose call starts after a hand-back seconds later. With `started_at` it is counted after, which is right, since its reply is stored. With `turn_started_at` it is left out.

| Id | Sev | What is unclear | Evidence | What to change |
| --- | --- | --- | --- | --- |
| N8 | Low | D6 says "traces after it" without naming the column. `started_at` is the app's clock at millisecond precision (`packages/db/src/traces.ts:18, 48`); `turns_counted_from` would be the database's clock. A null value (never handed back) must count everything. | Note line 74 | Name `started_at`, strictly greater, null counts all. |

## Not checked

- `lease.ts` (whether `holdsLease` locks the conversation row), so the lock order of the new hold-clearing write inside `joinHandover` is taken on the note's word.
- `signin.ts`: the expression for a session that has run out, and each place sessions are deleted.
- `outbound.ts:1028-1037, 1232-1265, 1988`, read only as grep hits.
- Whether a turn that spans a takeover and a hand-back within one model call stores its reply (it would; this is E9 and E6 territory).
- Whether a contact can have two conversations; the note itself leaves this open.
- E4 to E16, and anything outside these three areas.

---

# Part C: the check of N1's fix

By a third independent subagent, read only, of the note after commit
`docs(design): the handover note after the narrow review`. Unedited.
The note's section 11 answers L1 to L4.

# Re-check of N1 (M4 U11 handover note): read only, nothing run

## Verdict

**N1: fixed in the design.** I found no ordinary sequence in which a statement fails a constraint or leaves a state the note does not define. No new High finding; four Low ones below.

All paths are under `/tmp/review-u`. "Note" is `docs/design/notes/m4-u11-handover-with-staff.md`.

## Why the fix holds

- **The rule now exists and matches the machine.** A13 (1) (note:117) sends `in-progress` to `answered` at a session's end, as `docs/design/state-machines.md:176` and `:193-195` say. Section 2 (note:59) says the state is entered here, section 4 (note:87) agrees, and a test is named (note:200-202).
- **`answered` is closed for the unique index.** `handovers_one_open_for_a_contact` covers only `waiting`, `in-progress`, `detached`, `followed-up` (`packages/db/migrations/0013_handovers.up.sql:50-51`).
- **`answered` with `ended_at` set and no `closed_reason` is allowed.** `handovers_closed_has_its_end` requires `ended_at` in `answered` (`0013:35-36`), and `closed_reason` is nullable with only a shape check (`0013:26`).
- **Sessions end in exactly one place.** The only statement setting `sessions.ended_at` is `packages/db/src/sessions.ts:88`, inside `openSession`. The other grep hit, `packages/db/src/handover.ts:185`, is `handovers.ended_at`.
- **`detachHandover` is called only by the two 24-hour paths** (`packages/db/src/outbound.ts:607`, `:1169`). A13 (2) limits those to `waiting`, so its `WHERE state = 'waiting'` (`handover.ts:291-292`) stays correct.

## The walks

| Sequence | Result |
| --- | --- |
| `in-progress`, held → session ends | `sessions.ts:94-98`, widened per A13 (1): `answered`, `ended_at` set, `answered_at` kept, hold cleared. Passes both A14 checks and `0013:31-32`, `:35-36`, provided `session_id` is nulled (L1). |
| → customer's next message stored | `sessionFor` gets `undefined` and inserts a new session (`sessions.ts:128-142`). No handover is attached, so the assistant answers. |
| → next trigger | The select at `handover.ts:176` does not see `answered`, so a new `waiting` row is inserted (`handover.ts:197-204`) with no hold and no `answered_at`. The index permits it. |
| `in-progress` → hand-back (A5, note:109) | `handed-back` with `answered_at` kept and the hold ended. Passes, provided `ended_at` is set (L1). |
| `waiting` → hand-back | `closed-unanswered` with no `answered_at`. Passes. |
| `in-progress`, unheld, over 24 h → customer message | A13 (2): skipped, stays `in-progress`, no model call. Defined. Silence lasts until staff take and hand back, or the customer is quiet for 24 hours; that is the machine's own rule (`state-machines.md:169`, `:176`), not silence nobody can end. |
| `waiting`, held → session ends | `detached`, `session_id` null, hold cleared in the same statement, `answered_at` null. Passes. A later trigger re-attaches a row with no hold and no `answered_at` (`handover.ts:212-221`), and the 14-day close acts on the same kind of row (`handover.ts:183-188`). |
| Session over by time but not yet touched, staff act first | Hand-back gives `handed-back`. A take that looks for an active session runs `openSession`, which applies A13 (1), and then finds no open handover and no session, so it is refused `no-active-session` (A3). Defined. |

## New findings (all Low)

| Id | What | Evidence | Change |
| --- | --- | --- | --- |
| L1 | A13 (1) does not say `session_id` becomes null for `answered`, nor which time `ended_at` takes (the session's end or when it was noticed). A5 does not say `ended_at` is set. Both are forced by existing checks, so a builder would hit them at once, but the note should state them. | Note:117, :109; `0013:31-32`, `:35-36`; `sessions.ts:95` uses `s.ended_at` for `detached_at` | Add "`session_id` null, `ended_at` = the session's `ended_at`" to A13 (1), and "`ended_at` set" to A5. |
| L2 | A14's claim that the re-attachment acts only on rows with no hold and no `answered_at` is not true of the statement itself. `handover.ts:211-221` sets `state = 'waiting'` for any open row whose session differs, `in-progress` included, which would fail the `answered_at` check and carry a hold across. It is safe only because of two facts the note does not state: one conversation per contact, and every trigger runs after `openSession` in its transaction. | `handover.ts:211, 215`; `packages/db/migrations/0001_core_tables.up.sql:87`; `outbound.ts:336/390, 1153/1172, 1221/1260, 1986/1988` | State both premises in A14, or restrict the attach branch to `detached` and `followed-up`. The note's open question at :302-305 (two conversations) looks answered by `0001:87`. |
| L3 | A6 says a released handover "when its session ends is `detached` like any other". That is true only for `waiting`; a released `in-progress` one becomes `answered` under A13 (1). | Note:110 against :117 | Reword A6. |
| L4 | A hold cleared by a session's end does not go through A13 (3)'s function, so it sets no `hold_ended_at` and writes no audit entry. This is consistent with the note's wording ("stays attached") but is not said outright, and A11 lists no such entry. | Note:115, :117 | Say it is intended, or add the entry. |

## Not checked

- The bodies in `outbound.ts`: I saw only grep hits. That `openSession` precedes the trigger at `:613` in the same transaction, and that a turn's session is always the open one when its trigger is applied, are inferred from call order.
- That the `UNIQUE (tenant_id, contact_id)` at `0001:87` belongs to `conversations`: inferred from its position between the contacts and messages tables, not read.
- Migration 0028 and the exact text of the two new checks: they do not exist yet. In particular, whether the hold check also covers `held_at` and `hold_ended_at`.
- Contact deletion (`state-machines.md:181`), the follow-up states, and U12/U14/U16 paths.
- Concurrency and lock order, the emergency path's body, sign-in and session deletion.
- N2 to N8 and E1 to E16.
