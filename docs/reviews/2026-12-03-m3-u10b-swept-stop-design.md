# Design review: a stop in a message that no turn reads (#343; the opt-out note, section 3a)

Date: 2026-12-03. Reviewed: section 3a of
`docs/design/notes/m3-u10b-opt-out.md` as first proposed, before any
code: the two places that mark a customer's messages without a turn
would first apply the stop and start keywords among them, with no
confirmation. The reviewer was an independent agent that did not
write it, reading a copy of the repository. The report is below as it
was returned, unedited. The author's response follows it.

## The report

Review of section 3a and the changed bullet in section 1 of docs/design/notes/m3-u10b-opt-out.md. Read-only; nothing run.

D1 (High; P14 becomes false, log lost). `takeConsent` calls `openSession` before `applyConsent` (packages/db/src/outbound.ts:655-656). Under 3a the sweep inside `openSession` applies the turn's own batch first, silently, and marks it.
- `applyConsent` then sees K2 or K4, so `changes` is empty and the P14 change is never logged.
- For a batch that is only "START" from an opted-out contact, `taken` is empty (packages/db/src/consent.ts:119-133), so `ended` is false and the turn goes on and gives "START" to the model.
- For [STOP, START] the acts are applied twice, leaving two `opt-in` consent records.
Change: the sweep returns its `ConsentResult`, and `takeConsent` uses that result instead of applying again when the session was swept. Add a row for it.

D2 (High; deadlock that can undo a webhook). The webhook locks contact, then conversation (packages/db/src/inbound.ts:259-266, with the comment "one order everywhere"). `applyConsent` locks the contact with the conversation already held (consent.ts:86). `takeConsent` already has this inversion; 3a extends it to `beginTurn` (outbound.ts:136-140, 184) and `finishTurn` (outbound.ts:329). A webhook for the same contact can be the transaction Postgres aborts.
Change: the rule should say the sweep reads the messages first and touches the contact only when there is an act. `beginTurn`, `finishTurn` and `takeConsent` should lock the contact before `lockConversation`. In the webhook path the contact is already held, so that path is safe.

D3 (Medium; the reason for "nothing is told" is wrong for the webhook path). When `sessionFor` sweeps (packages/db/src/sessions.ts:111-125), a new session opens in the same transaction and the reply window is open, so a confirmation could be stored there. US-C7 criterion 1 asks for "one confirmation"; criterion 6 is the only stated exception (docs/requirements/user-stories.md:151-156). Either store the telling in the new session, or record the silent case as a decision against criterion 1. The section 1 bullet says "without a confirmation" with no caveat.

D4 (Medium; silent opt-in). Z4 silently writes an `opt-in` consent record for a contact who may never have had consent. Section 3 justifies STOP-then-START by "asked for in the words of the confirmation" (note line 97), and no confirmation was sent here. `recorded_at` is also the sweep's time, not the customer's (US-C7 criterion 5, "with its time").
Change: in a sweep, a start lifts only an opt-out that existed before the sweep; or stamp with the message's `created_at`.

D5 (Medium; the not-logged case). `consent_records` is written only for a start (consent.ts:123-127). A swept stop leaves `opted_out_at`, which a start erases, and `messages.consent = 'stop'`. Say in the note that the message mark is the evidence. Better, return the changes (as in D1) so that `storeInbound` and `beginTurn` log them.

D6 (Medium; M5). The sweep runs only when the conversation is touched. M5's send-time check must end stale sessions before reading `opted_out_at`, or a reminder can go out before the STOP is applied. Add this to section 5 or 7.

D7 (Low; table). Missing rows:
- K5: a start-button tap when not opted out is marked `ignored`.
- A button whose payload is not a core one, and a text with a null body: no act.
- Swept consent messages get `messages.consent`, so they are left out of history (outbound.ts:1318); Z6's "START" is not.
- The old session holds STOP and the new message is START: opted out silently, then opted in and confirmed by the turn.
- The sweep reached from `finishTurn`.
Also: Z5's "at the later moment" should read "at the sweep's time", since every act shares one `at`. Z11's other-tenant half is only row-level security.

Could not fault:
- New START after swept STOP, and the reverse: the new message is stored after the sweep, so the end state is right.
- Z6 and Z7 match `applyConsent`.
- Step 5 runs before the rate-pause, not-answering and handover marks (apps/worker/src/turn.ts:350-395), so Z10 holds.
- `psa_app` has UPDATE on contacts and INSERT on `consent_records` (migrations 0001:173, 0015:29), and every `openSession` caller runs in `withTenant`.
- `consentKeyword` and `coreButton` are in packages/core, which packages/db already depends on.
- No K rule depends on the opt-out's time.

Not read: packages/db/test/isolation.test.ts, section 2 of the note, and the rate-pause code beyond a grep.

## Author's response

Two High findings, and both are right. **Nothing was built.** The
proposal is not withdrawn but stopped: what it needs is more than a
follow-up's change, and two of its questions are the maintainer's.

| Finding | Severity | Response |
| --- | --- | --- |
| D1 | High | Accepted. As proposed, a turn's own batch would have been applied silently by the sweep inside `takeConsent`, and a "START" given to the model. Any build must have the sweep hand back what it applied |
| D2 | High | Accepted, and wider than this proposal: `takeConsent` already locks the contact with the conversation held, against the webhook's order (#347). A build must first make the order one, in the turn's three functions. That is a change to every turn's transaction and wants its own unit |
| D3 | Medium | A question for the maintainer (decisions row 61): told in the new session, or silent against US-C7, criterion 1 |
| D4 | Medium | The same row: whether a start that no turn read lifts an opt-out at all |
| D5 | Medium | For the build: the sweep hands back its changes so that they are logged |
| D6 | Medium | Recorded on #343 for M5: a send the business starts must end stale sessions before it reads the opt-out |
| D7 | Low | For the build |
