# Gate 4 review: a scripted stand-in, and a grounded answer end to end (M3 unit U18, first part)

Date: 2026-11-30. Reviewed: pull request #366 as first committed. (Two
of its later commits had headers over 72 characters, which the commit
lint refuses and which cannot be changed once pushed, so the same
changes were committed again on a new branch and #366 was closed
unmerged; the files are the same.) The
reviewer was an independent agent that wrote none of it, working in a
copy of the repository with no network and no Docker. The report is
below as it was returned, unedited. The author's response follows it.

## The report

GATE 4 REVIEW, commit 929746d (stand-in-script)

No path found by which a stand-in answers in production, and no leak of the script file's content or path to logs. One High under your rubric: a test comment overstates what the log scan covers.

FINDINGS

R1. High (false statement about what was tested; the fix is a comment or a pattern) — tools/e2e.test.ts, the log-scan test (~l.374-378).
- The comment says the pattern covers "every text a customer sent and every reply, scripted, fixed or echoed". It does not.
- Customer texts not covered: "is it 7 SAR then?", "hello, anyone" (the pattern has `anyone\?`, with the question mark), "please help he is not breathing", "STOP", "Start.".
- Replies not covered: the disclosure ("automated assistant"), "A person will reply" / "We are closed", the emergency text, both opt-out confirmations.
- The STATUS entry and the traceability row are narrower ("those texts", "a scripted, checked answer, a blocked one and a fixed text") and are true.
- Change: either reword the comment to "the number and the texts of the echo, scripted, blocked and flag cases", or add `7 SAR|hello, anyone|not breathing|automated assistant|person will reply|emergency|no more messages|messages again`.

R2. Medium — tools/e2e.test.ts, new test, last assertion (~l.205).
- `sent` is fetched before the `again` round trip, so `filter(body === "A haircut is 120 SAR.")).toHaveLength(1)` checks a stale snapshot and passes whatever happens after it.
- Under the comment "one more copy, not the first one taken for it" it reads as proof, but the real proof is inside echoRoundTrip (`copies !== 1` relative to the baseline).
- Change: fetch again after `again` and expect 2, or delete the line.

R3. Medium — packages/ai/src/standin.test.ts l.100, "an earlier message of the session fits no rule now".
- Mutant M3 (match on all customer messages, not the latest) survived both unit files, so the title's second half is not shown at unit level.
- Only the e2e order (haircut, then manicure) would catch it.
- Change: put a full "how much is a haircut" before an assistant message in the request and expect the echo.

R4. Low — apps/worker/src/main.ts l.127-137.
- Both script failures throw a plain `Error`, so the log line is `could-not-start`, code `Error`, names `["PSA_MODEL_SCRIPT"]`.
- That is safe, but "unreadable" and "rule 3: ..." cannot be told apart, and `script.problem` is discarded.
- Change: `startFailure(msg, "script-unreadable" | "script-invalid")`.
- "running" is also logged before the script is read; the same holds for the prompts, so this is not new.

R5. Low — standin.ts readStandInScript checks shape only.
- Any flag, language or claim kind is accepted, and so is a reply of any length or with control characters (the echo is capped at 1,000; a scripted reply is not).
- These fail at run time instead: output.ts gives invalid-output and the fallback, and two in a row hand the session over.
- `"claims": null`, `"flags": null` and `"language": null` are read as absent. A file with a BOM is "not JSON".
- Change: check flags against the known seven and cap the reply, or say "shape only" in the doc comment.

R6. Note — tools/e2e.ts.
- If the mock restarts between the baseline and the reply, the count never exceeds `before` and the trip times out.
- A restart during the 1 s sleep gives "arrived -N times".
- The existing restart test kills the mock before the round trip starts (the baseline is then 0, via the catch), so neither occurs today.

R7. Note — standin.ts.
- `latestTexts` repeats the body of `standInReply`.
- In `itemOf`, a `null` element in services throws inside the try, so that data message is skipped even if a later element matches (probed).

COULD NOT FAULT

Safety
- `standInModel: config.modelAdapter !== BEDROCK`; the adapter is BEDROCK only when PSA_MODEL_ADAPTER is exactly bedrock.
- An empty or unknown adapter is a settings failure.
- With bedrock, `modelScript` is never set and main.ts tests `config.bedrock` first, so PSA_MODEL_SCRIPT is ignored.
- `settingsNamed` extracts only `PSA_*` names; neither message carries the path or the content, and reader problems carry only a rule index.
- The answer goes through the same output schema and checkReply as a model's.

standin.ts (probed with node)
- Malformed JSON, `[]`, `null`, a `__proto__` key, array-shaped claims and an extra claim key are all refused.
- With no data message, non-JSON data, `business: {}`, `services: "x"` or a non-string id, the item is returned unchanged and nothing throws.
- Marked data resolves; of duplicate names the first wins.

e2e.ts
- The baseline is read before the webhook is sent.
- The copies filter now also requires the number id.

Compose (by reading only)
- WORKDIR is /app, `COPY . .`, and .dockerignore does not exclude `tools/`.
- The worker command has no working_dir override; PSA_ENV is development.
- dev-setup.sh loads tools/demo-profile.json, which has Haircut at 12000 and SAR, and connects 100000000000002.
- The CLI's echo trip comes first and takes the disclosure; `endsWith` covers it anyway.
- A re-run works through the baseline.
- CI's compose job runs `node tools/e2e.ts`.

New e2e test
- It does show the claim check, by reading reply-checks.ts and turn.ts: an amount with no claim is `amount-unclaimed`, so the haircut answer passing needs a resolved, matching claim.
- 999 against 9000 minor units fails the price comparison.
- Order: the "5 SAR" fallback is followed by a passing answer, and manicure's fallback by the fixed text and then a pass, so two fallbacks in a row cannot happen by accident.
- `999 SAR` and no `i` flag are sensible: bare `999` can occur in timestamps, and `i` would hit lowercase event names.

Docs
- The ADR 0005 addition, STATUS, .env.example and the commit message match the code.

RAN
- `pnpm exec vitest run packages/ai/src/standin.test.ts apps/worker/src/worker.test.ts`: 2 files, 72 tests, all passed.
- `tools/e2e.test.ts`, once: 14 of 14 passed in 75.5 s; no processes left behind.
- Mutants against the two unit files:
  - Killed (5): `standInModel` back to `=== STAND_IN_ECHO`; `unmarked` dropped in itemOf; script not required; unknown field allowed; case-sensitive match.
  - Survived (2): M3, match on all customer messages (R3); marks kept in latestTexts, which is equivalent for matching because of `includes`.
- `git status` is clean.

COULD NOT JUDGE
- The docker build and compose run.
- Whether `readEnvironment` consults NODE_ENV (the image sets it to production); this is unchanged by the commit.
- What `traceRecorder` stores about replies; I did not read traces.ts.
- I did not open the test fixture behind R3; the surviving mutant is the evidence.

## Author's response

One High finding: a comment in a test said more than the test looks
for. Fixed, and checked again by a narrow review (below). Every other
fix is **checked by the author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | High | Fixed both ways. The pattern now also looks for the other customers' texts ("anyone", any amount in SAR, "not breathing") and for the disclosure's and the handover's words; the comment lists what is looked for and names what is not: STOP and Start, the emergency text and the two confirmations, whose words the events' own names share |
| R2 | Medium | Fixed: the list is fetched again after the second answer and holds two copies |
| R3 | Medium | Fixed: a unit test with the question before the assistant's last reply |
| R4 | Low | Partly: both failures are a start failure with the code `settings` and the setting's name. They are still not told apart in the log |
| R5 | Low | Said in the reader's comment: the shape only |
| R6 | Note | Not changed: no test restarts the mock inside a round trip |
| R7 | Note | The empty element is passed over. The two readers of the latest texts are now one |

## The narrow review of the High fix

A second independent agent, reading only, compared every text of the
run with the new pattern and the new comment. Its report, unedited:

R1 does not hold: one gap remains, narrow. Everything else in the new comment checks out against the file. Reading only; nothing run.

Customer texts before the scan, and the alternative that matches each:
- default "end to end <letters>" x4 (tools/e2e.ts l.56): `end to end`
- "is the haircut 5 SAR?": `[Hh]aircut`, `\d SAR`
- "How much is a haircut?" / "how much is a haircut": `[Hh]aircut`
- "How much is a manicure?": `[Mm]anicure`
- "Are you a robot?": `[Rr]obot`
- "anyone?" (to the unknown number) and "hello, anyone": `anyone`
- "is it 7 SAR then?": `\d SAR`
- "please help he is not breathing": `not breathing`
- "STOP", "Start.": not matched, named in the comment as excepted
- Button tap POST (id "core.person", title "Talk to a person", replyTo): NOT matched, NOT named

Replies:
- disclosure + echo: `chatting with`, `end to end`
- echoes: `end to end`
- fallback (x3): `could not answer`
- "A haircut is 120 SAR." x2: `[Hh]aircut`, `\d SAR`
- "This is an automated assistant, not a person...": `not a person`
- handover, both variants: `person will reply` (closed variant also `We are closed`)
- emergency text and the two opt-out/opt-in confirmations: not matched, named as not looked for

Uncovered and unnamed: the button tap's title "Talk to a person". No alternative matches it ("not a person" and "person will reply" do not), and the comment's only stated exceptions among customer messages are STOP and Start. The same title goes out as the fallback's button, but the fallback body is matched, so the reply side is fine.

New findings:
- N1, Low (same kind as R1, much smaller): the comment's "the words of the customer's messages, but for the two one-word ones" is untrue for the tap. Fix by adding `Talk to a person` to the pattern or naming the tap as not looked for. The id "core.person" is an identifier and reasonably left out.
- N2, Nit: "the words of" overstates. Each message is caught by one fragment, so a log holding only "please help" or "hello" would pass.
- N3, Nit: the reason "whose words the events' own names share" is confirmed only for stop/start (events "stopped", "could-not-start", code "rate-pause-started"). My grep found no event or code containing "emergency"; that grep covered only literal `event: "..."` / `code: "..."` forms, so this is unconfirmed rather than refuted.

False-match risk: none found. `\d SAR`, `chatting with`, `end to end`, `not breathing`, `could not answer`, `not a person`, `person will reply` and `We are closed` all need a space, which the fixed JSON shape with hyphenated identifiers cannot contain. `anyone`, `robot` and `local-only` appear in apps/api, apps/worker and packages sources only in code comments and in `PLACEHOLDER_MARK = "local-only"` (packages/core/src/environment.ts l.20), not in any event, code or names literal. `5550142` against a UUID or `n` is negligible and unchanged by this commit.

### Author's response to the narrow review

The gap it found is closed, and **this last change is checked by the
author only**: no third review was made.

| Finding | Response |
| --- | --- |
| N1 | Fixed: the tapped button's title is in the pattern, and the comment names it |
| N2 | Fixed in the words: "one fragment of each message", and that a line holding another part of a message would pass |
| N3 | Fixed: the unconfirmed reason is gone. The comment says only that the emergency text and the two confirmations are not looked for |
