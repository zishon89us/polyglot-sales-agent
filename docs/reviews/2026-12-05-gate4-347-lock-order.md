# Gate 4 review: the end of a turn locks the contact first (#347)

Date: 2026-12-05. Reviewed: the first commit of the change (`37c27ed`),
then, narrowly, the fix of its High finding. Each reviewer was an
independent agent that did not write the code, working in a copy of
the repository. Both reports are below as they were returned,
unedited. The author's response follows them.

## The first report

Gate 4 review of HEAD 37c27ed in /tmp/review-347. PostgreSQL was up; both #347 tests pass on HEAD; the working tree is restored and clean.

**Findings**

R1 (High, but it predates this commit) — the fix is incomplete: a conversation -> contact path remains through the handovers foreign key.
- Where: `packages/db/src/handover.ts:198` (INSERT INTO handovers), reached with the conversation held and no contact lock from `outbound.ts:608` (joinHandover, tapped), `:1157` (raiseEmergency), `:1243` (answerUnreadable) and `:1926` (recordSend, two fallbacks).
- What is wrong: the insert takes FOR KEY SHARE on the contact through the FK `(tenant_id, contact_id)`. The webhook does not always hold only NO KEY UPDATE: `contactFor` updates `contacts.phone` and `contacts.channel_user_id` (`inbound.ts` about lines 101, 116 and 134). Both are in non-partial UNIQUE constraints (0001 line 72, 0003 line 9), so those updates take the full FOR UPDATE-strength row lock, which blocks KEY SHARE.
- Evidence: in a scratch schema, an update of a unique column blocked the FK insert (lock timeout on `FOR KEY SHARE OF x`); an update of a non-key column plus FOR NO KEY UPDATE did not. I did not reproduce the full deadlock against the real code.
- Scenario: a contact known by phone only has a turn that ends in raiseEmergency (holds the conversation). A webhook for the same person now carries a userId, so contactFor sets `channel_user_id`, then waits in lockConversation. raiseEmergency's handover insert waits on the contact. Deadlock; the same happens when a known identifier arrives with a changed phone.
- Suggested change: call `lockContactOf` first in joinHandover, raiseEmergency, answerUnreadable and recordSend (or in every lease-holding transaction that may reach applyHandoverTrigger), and add a test where the holder does a key update.

R2 (Medium) — doc untrue: `docs/design/notes/m3-u2-sessions.md:61-63`.
- "a turn that only stores a handover, an emergency or a fixed answer does not write the contact and does not lock it" is false: it KEY SHARE-locks the contact (R1).
- "no key is changed" holds for consent but not for the webhook's contactFor.
- The comment in `sessions.ts` ("the order is contact, conversation, everywhere") and the STATUS.md entry overstate in the same way.
- Suggested change: state the FK lock and the contactFor key updates as an open limit, or fix R1.

R3 (Low) — same doc paragraph and the `finishTurn` comment say "a stop or a start that the model read". The flag is `"stop" | "resume"`, and resume lifts nothing (`consent.ts`, F3).

R4 (Low) — `packages/db/test/sessions.test.ts:806-821`: on the throw paths ("never came to wait", or `failed`), `running` is never awaited. After the COMMIT in `finally` it finishes in the background and can write during the next test. Suggested change: `await running.catch(() => {})` in `finally` after the COMMIT.

R5 (Low) — `sessions.test.ts:811`: the `n === 1` poll counts any ungranted lock in the database, not a wait on the contact by the operation's backend. An unrelated waiter (autovacuum, say) could satisfy it early; the probe would then usually still pass, so a regression could be masked rather than a false failure raised. Suggested change: filter on `locktype IN ('transactionid','tuple')` and on the pid blocked by the administrator's pid (`pg_blocking_pids`).

R6 (Low) — test gaps:
- no test covers finishTurn with `made.consent` or `made.handover`;
- nothing pins `FOR NO KEY UPDATE` in applyConsent (I did not run that mutant; no test appears to depend on it);
- no test for the R1 paths.

R7 (Low) — `outbound.ts:325`: finishTurn now locks the contact before it knows the lease is held, so a stale turn briefly blocks webhooks for that contact. Harmless, noted only.

**Could not fault**
- finishTurn with `made === undefined` writes no contact, handover or consent row. failTurn, markNotAnswering, applyRateLimit, runTool, abandonTurn, beginTurn, claimNextSend and sessionFor/openSession only read contacts without a lock. operator.ts and service.ts do not touch contacts or conversations, and no code in apps/* does.
- FOR NO KEY UPDATE in applyConsent loses nothing: it conflicts with itself, `UNIQUE (tenant_id, contact_id)` means one conversation per contact, and consent_records inserts need only KEY SHARE.
- lockContactOf under RLS: a missing or foreign conversation gives a NULL subquery, no row and no error, and holdsLease then returns lost-lease. No code updates `conversations.contact_id`, though no trigger or column grant forbids it.
- Both mutants (removing each lockContactOf call) fail exactly their own test.
- The helper commits on every path; each test file gets its own database (`harness.ts:99`).
- No new inversion found with the session, message or handover rows, or with RECEIPT_LOCK.

**Not checked**
- The pre-existing ring between two multi-message webhooks (contacts [A,B] against [B,A]), which the doc calls the known limit.
- DEGRADED_LOCK interplay in afterHealthCheck beyond a grep.
- apps/* tests and the full test suite.
- Any run under real concurrency or load.

## The narrow report, on the fix of R1

**R1: fixed.** Every path that inserts a row referencing contacts while holding a conversation now locks the contact first. Working tree is restored (`git status` clean).

**1. Paths.** Only three tables reference contacts: conversations, handovers, consent_records. `phone` and `channel_user_id` are in non-partial unique constraints, so the webhook's updates are key-changing and R1 was real.
- `INSERT INTO handovers` exists only in `applyHandoverTrigger`, which has five callers, all in `packages/db/src/outbound.ts`:
  - finishTurn (:389) is reachable only via `made.handover`, so `made !== undefined` and the contact is locked (:327).
  - joinHandover (:590), raiseEmergency (:1138), answerUnreadable (:1206) and recordSend (:1853) now lock it.
- In `apps/worker/src/turn.ts`, provider failure, turn cap, budget and requested handovers all go through `handOver` → finishTurn with `made`.
- finishTurn with `made === undefined` and failTurn insert no handover or consent record and do not write the contact.
- `waitingHandover`, `detachHandover` and `tellCustomer` only lock or update handovers and insert messages; none takes a foreign-key lock on contacts.
- applyConsent is called from finishTurn (with `made`) and takeConsent (:658), both locked.
- The conversations insert in `inbound.ts` runs after the contact lock.

**2. recordSend order: safe.** The contact lock is the first lock taken, after an unlocked read. storeInbound takes RECEIPT_LOCK and message/session rows only after its message loop, and requests no contact or conversation afterwards. No other transaction holds a conversation, RECEIPT_LOCK or message row and then wants a contact. No new cycle.

**3. Tests.** All four `#347` tests pass. Mutants (`void 0;`):
- :1138 raiseEmergency: fails correctly (`expected false to be true`).
- :590 joinHandover: fails, but only with "the operation never came to wait for the contact" (see N1).
- :1206 answerUnreadable and :1853 recordSend: all pass, so both are untested, as the note admits.

**N1 (Low)** `packages/db/src/outbound.ts:590`, `packages/db/test/sessions.test.ts:910`. joinHandover reaches `applyHandoverTrigger` only when the session has a waiting handover, so it always updates and never inserts. It never took a key-share lock on the contact; R1 was wrong to name it. The lock is harmless, and the test shows only that the lock exists, not a prevented deadlock. Suggested: keep the lock for uniformity and correct the comment and note, or drop both.

**N2 (Low)** `packages/db/test/sessions.test.ts`. No test covers the contact lock in recordSend (a real insert path, second fallback) or answerUnreadable. Suggested: add the same `KEY_CHANGE` test for each.

**4. Doc bullet: mostly true.** Two inaccuracies:
- It lists "a tap on the person button" as a stored handover (N1).
- The handover list omits finishTurn's handovers (requested, provider failure, limit); these were already covered.

The `FOR NO KEY UPDATE` claim holds (`consent.ts:85`), as does the tested / not tested statement.

**Not checked:** webhooks carrying several customers (the stated known limit); two webhooks moving numbers between two contacts in opposite directions; operator/API handover actions beyond a grep for locks; the full test suite.

## Author's response

One High finding, fixed, and the fix checked by the second reviewer.
**The other fixes were checked by the author only.**

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | High | **Fixed.** The emergency, the unreadable message, the tap and the second fallback lock the contact first. The narrow review: fixed |
| R2 | Medium | Fixed: the note, the comment in `sessions.ts` and the STATUS entry say what is locked and what the limit is |
| R3 | Low | Fixed: "a stop the model read" |
| R4 | Low | Fixed: the helper waits for the operation on every path |
| R5 | Low | Fixed: the helper counts only a backend that waits for its holder (`pg_blocking_pids`) |
| R6 | Low | Partly. Tests for the emergency and the tap were added. **Open** (#347): `finishTurn` with a consent or a handover; nothing pins `FOR NO KEY UPDATE` in `applyConsent` |
| R7 | Low | Left as it is: a stale turn holds the contact for one short transaction |
| N1 | Low | The lock in `joinHandover` is kept so that the places read alike; its comment and the note now say that it prevents nothing there |
| N2 | Low | **Open** (#347): no test of the lock in `recordSend` or `answerUnreadable` |
