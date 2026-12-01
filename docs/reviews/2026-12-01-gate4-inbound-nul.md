# Gate 4 review: U+0000 in an inbound message (#328, G11)

Date: 2026-12-01. Reviewed: pull request #371 as first committed, in
which the store took the character out of a text and of a tapped
button's payload. The reviewer was an independent agent that wrote
none of it, working in a copy of the repository with no network. The
report is below as it was returned, unedited. The author's response
follows it.

## The report

Gate 4 review of 9698dc9 (U+0000 removed from `body` and `buttonPayload` in `storeInbound`)

No High finding. The fix closes G11 as stated for the only customer-written field that reaches the store unvalidated (`body`). Three Medium/Low findings follow.

R1 (Medium) — a payload that is only U+0000 still undoes the webhook, and cleaning the payload is the wrong reading.
- Probe: `buttonPayload: "\u0000"` becomes `""` and throws 23514 `messages_button_payload_check`; the good message in the same batch is lost.
- Probe: `"core.\u0000stop"` is stored as `core.stop`, which `turn.ts:365` reads as the opt-out button. The store turns a non-conforming token into a core button.
- Not reachable today: both the WhatsApp parser (`parse.ts:138`) and the mock reader test `BUTTON_PAYLOAD` first and demote a failing tap to an unread kind.
- Change: do not clean `buttonPayload`. Either leave it to throw like any identifier, or have the store demote a non-matching payload to an unread kind as the channels do. Fix the comment and STATUS to match.

R2 (Medium) — the STATUS sentence "so no other channel has to" is broader than what was done.
- Probes, all throwing 22021 and undoing the whole webhook: `inReplyTo`, `userId`, `kind` (the channel's type name), a status's `channelMessageId` (fails at `RECEIPT_LOCK`), and a status's `errorCode`.
- The API answers 503 "send it again" (`webhook.ts:136`), so a redelivering channel loops forever on it.
- The mock reader lets through an unchecked `channelMessageId` (only non-empty), `userId`, `channelType` and `errorCode`. It does validate `inReplyTo` and nulls it; WhatsApp validates identifiers.
- These are set by the channel or webhook signer, not the customer, so this is not a customer-triggerable denial of service today. "Refused whole" for identifiers is correct.
- Change: say "body only; a channel must still validate identifiers, type name and error code", or validate in `split()` in `apps/api/src/sink.ts`. `inReplyTo` should be nulled when it fails `CHANNEL_MESSAGE_ID` (the mock's rule), not cleaned.

R3 (Low) — a body of only U+0000 is stored as kind `text` with body `""`.
- No constraint is violated (probe stored it).
- Downstream is safe: `textsOf` in `turn.ts` skips `""`, the turn ends `no-reply`/`no-text`, and `outbound.ts:1317` filters `body <> ''`.
- The customer gets silence and the message is not counted as unread. The contract's `checkText` treats blank as invalid; a note or test for the empty case would do.

R4 (Low) — tests.
- Mutant "clean body only": killed.
- Mutant "`replace` instead of `replaceAll`": killed.
- Mutant "clean `inReplyTo` too": survived; nothing pins `inReplyTo`.
- Mutant "clean the identifier in the INSERT only": survived, but it is behaviourally equivalent, because the earlier `= ANY($1)` lookup throws first.
- Missing tests: payload of only U+0000, body of only U+0000, `inReplyTo` with U+0000.

Could not fault
- Deduplication: keyed on `channelMessageId`, which is untouched.
- Consent keyword and emergency reading: both run on the stored body, so they see what is kept. Removing U+0000 can only make "ST\u0000OP" read as STOP, which is the right reading.
- Rate limit: unaffected.
- `captionOf`: constrained to two values.
- Job payloads: hold only UUIDs.
- Comment claim that the WhatsApp parser already strips: true (`parse.ts:89`).

What I ran
- `pnpm exec vitest run packages/db/test/inbound.test.ts`: baseline 101 passed.
- A temporary probe block of 8 cases, since removed.
- 4 mutants of `/tmp/review-328/packages/db/src/inbound.ts`, each restored.
- `git status` is clean.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Accepted: the payload is no longer changed. A payload that holds the character undoes the webhook, like an identifier, and is a test |
| R2 | Medium | The comment and STATUS now say "the text only", and that a channel must check its tokens itself. **Not done:** the mock channel's reader still passes an unchecked message identifier, user identifier, type name and error code; recorded on #328 |
| R3 | Low | A test stores a text that was nothing but the character; the comment says a turn reads no text in it. The customer gets no answer to such a message |
| R4 | Low | Tests for the payload, the answered message's identifier and the customer's identifier |
