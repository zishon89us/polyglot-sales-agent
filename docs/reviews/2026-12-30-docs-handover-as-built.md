# Review: the documents against what the handover with staff built (#458)

Reviewer: an independent subagent that did not write the change, read
only, on 2026-12-30. It was asked one thing: is every statement the
change adds true of the code. Its report is below, unedited. The
author's response follows it.

---

# Review of /tmp/review-h.diff: is every added statement true of the code?

**Verdict:** no statement in the diff is the opposite of the code, and none claims something built that is not. I found no High. There are 4 Medium and 8 Low findings: mostly omissions in lists that read as complete, one cell that contradicts itself, and one plan claim I could not support from the files read.

Method: read-only, 16 reads, nothing run, no search. Claims of the form "nothing calls X" or "no route exists" could not be checked without a search and are under "Not checked".

## Statements that are untrue, imprecise or unsupported

| Id | Severity | Where | The statement | What the code does | Suggested wording |
| --- | --- | --- | --- | --- | --- |
| D1 | Medium | `docs/requirements/traceability.md`, row US-D7 | The old text "Not yet: criterion 4 (what a removed user held: U11) and criterion 5 …" is kept, and the new sentence "M4 unit U11 (#80), of criterion 4: removing a user leaves every handover they held unheld …" is appended straight after it. | Criterion 4 is built in the database: `packages/db/src/people.ts:342` calls `endHoldsOf` in the removal's transaction, tested at `packages/db/test/hold-ends.test.ts:165-177`. The cell now says both "not yet" and "built". The Tests column of the row was not given `hold-ends.test.ts`; it also lacks a full stop before "M4 unit U11". | Change the old sentence to "Not yet: criterion 5 (a reply sent around a removal: U14)." Put the U11 sentence before it, with "in the database only, no route". Add `packages/db/test/hold-ends.test.ts` to the Tests column. |
| D2 | Medium | `docs/design/state-machines.md`, new table, last row | "The holder is removed, signs out of their last session, resets their password, or signs in with no session left" given as what ends a hold on a handover that stays attached. | Two more ways exist. (a) Their last session is deleted because another user signed in on its browser: `signin.ts:473-482`, reason `session-replaced` (`hold.ts:40-41`), tested at `hold-ends.test.ts:299-305`. (b) The holder's sessions all ran out and a customer's message next finds the hold: `hold.ts:163-166`, reason `sessions-ran-out`, tested at `takeover.test.ts:775-796`. Also, "last session" in code means none left that has not run out (`signin.ts:468-472`; `hold-ends.test.ts:285`). | "The holder is removed; their last live session is ended (a sign-out, or another user signing in on its browser); they reset their password; they sign in with no session left; or their sessions have all run out and the customer's next message finds the hold." |
| D3 | Medium | `state-machines.md`, bullet "After a hand-back" | "A turn of the assistant that was running across a take and a hand-back stores nothing, except an emergency." | Not exact. `finishTurn` (`outbound.ts:391-401`) stores no reply, no handover for another reason, no consent the model read and no check record, but it does mark the batch as dealt with. `runTool` refuses only tools that start after the take (`outbound.ts:1477-1484`); a tool that ran before the take keeps its row and its effects. `takeConsent` (`outbound.ts:679-714`) has no `handedBackSince` look, so a stop or start by keyword or button is still applied; `markNotAnswering` (`outbound.ts:731-766`) has none either. With an emergency, `applyFlag` and the check record are stored too (`outbound.ts:417-420`). The test title uses the same words but asserts only "no outbound message" (`hand-back.test.ts:339-370`). | "… stores no reply, runs no further tool and makes no handover, except for an emergency; its batch is marked as dealt with. A stop or start by keyword or button is still applied, and a tool that ran before the take stays." |
| D4 | Medium | `docs/plans/m4-handover-dashboard.md`, "### U11", "every exit criterion of the row above has a test there" | That H3 has "a test that tries to break it", and that the lock order holds "by a test of the kind #381 added". | See the criterion-by-criterion list below. Under the plan's own definition of H3 (line 73-75: "attached exactly while waiting or in progress"), no test in the four files tries to break it. The test labelled "(H3)" (`hand-back.test.ts:339`) is about a turn in flight not answering. `handover-staff.test.ts:157-201` tries to break the new hold and answer constraints, not attachment against state. A lock-order test exists, but I could not confirm it is "of the kind #381 added". "There" reads as `hold.ts`; the tests are in `packages/db/test/`. | Name the test per criterion in the paragraph. For H3, either name the test that sets `session_id` against the state (if M3's `handover.test.ts` has one) or say "H3 as M3's constraint test has it; U11 adds …". |
| D5 | Low | `traceability.md`, row US-D3, "of criteria 4 and 5, a hand-back after a staff message and with none ends as the story says" | Reads as criteria 4 and 5 met in the database. | The end states are right (`hold.ts:415-427`; `hand-back.test.ts:289-325`), and "does not reply until the customer's next message" is tested (`hand-back.test.ts:327-337`, `494-506`). But criterion 4 also says the assistant "then has the staff messages as context". That is not built: `sessionHistory` takes only customer texts and assistant replies, "never a staff member's message" (`outbound.ts:1373-1396`). | Add "(that the assistant then has the staff messages as context is not built: U14)". |
| D6 | Low | `traceability.md`, row US-D3, criterion 3 | "a second user is refused while the holder is signed in" | What is refused is a second takeover (`hold.ts:255-257`; `takeover.test.ts:441-449`). The criterion's "cannot send until it is released" has nothing to refuse, since nothing sends. No test file is named for this clause (it is `takeover.test.ts`), and the row's Tests column is left empty. | "a second user's takeover is refused while the holder is signed in (`takeover.test.ts`); that they see who holds it, and cannot send, is not built". Fill the Tests column. |
| D7 | Low | `state-machines.md`, bullets 1 and 2 on a takeover | "The customer is told nothing for the reason `staff`"; "A takeover of a `detached` handover attaches it … as any trigger does". | True as worded, but a reader may conclude a takeover never messages the customer. A takeover that re-attaches a handover with another reason stores "a person will reply": `handover.ts:269-270`, `hold.ts:214` (the `tell` argument); `takeover.test.ts:520-539` expects `told: "handover"`. | Add to bullet 2: "The customer is then told a person will reply if the handover has a reason other than `staff`." |
| D8 | Low | `state-machines.md`, bullet 2 | Names only `detached`. | `followed-up` is treated the same (`hold.ts:246`; `handover.ts:176`, `211-229`), though nothing enters that state yet. A `detached` one 14 days old is closed as `expired` and a new one made for `staff` alone (`handover.ts:181-190`; `takeover.test.ts:579-591`). The refusal with no active session also applies when the contact has no handover at all (`hold.ts:258-260`; `takeover.test.ts:541-546`). | "… of a `detached` (or `followed-up`) handover …; one detached 14 days or more is closed as expired and a new one made; with no active session any takeover is refused." |
| D9 | Low | `state-machines.md`, bullet 1 | "a reason added later is told once, while the handover still waits" | True for the ordinary telling (`handover.ts:271-275`; `takeover.test.ts:390-425`). Two exceptions. An `emergency` reason is told the emergency text in any state, `in-progress` included, at most once in 60 minutes (`handover.ts:267-268`). And M3's rule tells again if every telling of this attachment failed or expired (`outbound.ts:638-660`). | "… is told once (again only if that telling failed), while the handover still waits; an emergency is told as the urgent mark says, in any state." |
| D10 | Low | `state-machines.md`, bullet 1 | "An assistant reply that waited is discarded." | True for a pending reply never tried (`handover.ts:250-256`; `takeover.test.ts:210-224`). One whose earlier send ended unknown is left (`unknown_outcomes = 0` condition; `takeover.test.ts:365-372`). One being sent at the take is discarded only when its send comes back to be retried (`outbound.ts:1985-2002`; `takeover.test.ts:275-286`). | "… is discarded, also one that was being sent and comes back to be tried again; one whose outcome nobody knows is left." |
| D11 | Low | `docs/design/notes/m3-u11-handover.md`, "Changed in M4 unit U11", first claim | "a reason added to a handover that had the reason `staff` alone is told to the customer once" | Only while the handover is `waiting` (`handover.ts:271`; `takeover.test.ts:414-425`). The state-machines bullet has that condition; this paragraph drops it. | Add "while it still waits for its first staff message". |
| D12 | Low | `m3-u11-handover.md`, same paragraph, last sentence | "For a handover no staff member touched, everything below is as it was." | Not supported as a blanket. `runTool` now runs no tool once the session has any `waiting` or `in-progress` handover, whatever its reason (`outbound.ts:1477-1484`), which covers one made mid-turn by two fallbacks. I read the note only to line 140 and cannot say whether "below" speaks of tools. | "… as it was, but that a turn in flight when the session is handed over runs no further tool (A15)", or check the rest of the note first. |

### The plan's exit criteria for U11 (row at line 158), one by one

1. **The staff columns exist:** `handover-staff.test.ts:150-202` (the table's constraints on the hold, its time, the holder's tenant, the answer). Migration 0028 itself not read.
2. **A takeover discards an assistant reply not yet sent:** `takeover.test.ts:210-224`; being sent at the take, `275-286`.
3. **A second user is refused while another holds:** `takeover.test.ts:441-449`; boundaries at `467-485`.
4. **A hand-back with and without a staff message ends as the story says:** `hand-back.test.ts:311-325` and `289-309`, minus the context clause (D5).
5. **A removed holder's sessions return unheld:** `hold-ends.test.ts:165-177`; races at `179-262`.
6. **H1 and H3 each have a test that tries to break it:** H1 has `takeover.test.ts:506-516` (two takes at once, labelled H1) and `hand-back.test.ts:714-719`. H3 has none in these files under the plan's definition (D4).
7. **The lock order holds, by a test of the kind #381 added:** `hand-back.test.ts:667-722`; also `takeover.test.ts:662-683` and `hold-ends.test.ts:218-262`. The "kind #381" part is unverified.

## Checked and true

- **Take over, all three cells:** unheld gives the asker the hold and adds `staff` (`hold.ts:266-277`; `takeover.test.ts:427-437`, in-progress at `487-504`). Held by the asker stays (`hold.ts:252-254`). Held by another is refused while the holder has a live session, for an owner too, otherwise replaced (`hold.ts:255-265`; `takeover.test.ts:441-485`).
- **Release, all three cells:** unheld refused, for an owner too; holder unheld and stays; an owner releases another's hold, an agent does not (`hold.ts:383-391`; `hand-back.test.ts:206-271`).
- **Hand back, all three cells:** unheld refused; held by another refused, owner included; the holder gets what the M2 table says, `closed-unanswered` with `handed-back-unanswered` or `handed-back` (`hold.ts:412-427`; `hand-back.test.ts:289-325`, `614-623`; M2 table row at `state-machines.md:172`).
- **Session ends:** `waiting` becomes `detached`, `in-progress` becomes `answered`, and the hold goes in the same statement (`sessions.ts:97-107`; `handover-staff.test.ts:205-245`).
- **The four listed ends of a hold:** removal (`people.ts:342`), sign-out of the last session (`signin.ts:521`), password reset (`signin.ts:618-621`), sign-in with none left (`signin.ts:352-355`); each tested in `hold-ends.test.ts`.
- **Takeover of a session not handed over:** made in `waiting`, held, told nothing at the take or at the next message (`handover.ts:265-270`; `outbound.ts:655-660`; `takeover.test.ts:210-224`, `376-388`).
- **Takeover of a detached handover:** attached and `waiting`; with no active session `no-active-session` (`hold.ts:258-260`; `takeover.test.ts:520-555`).
- **The 24 hours bullet:** matches `silenceRanOut` (`hold.ts:138-170`): `waiting` only, never a held one, counted from `greatest(attached_at, hold_ended_at)`; tests at `takeover.test.ts:762-831` and `hand-back.test.ts:273-285`.
- **After a hand-back:** every unhandled customer message of the session is marked (`hold.ts:432-436`), and the cap counts calls begun after it (`hold.ts:446-449`; `outbound.ts:124-128`; `hand-back.test.ts:724-761`).
- **The emergency exception:** `outbound.ts:389-395`; `hand-back.test.ts:456-492`.
- **m3 note, claims 2 to 4:** the 24 hours do not detach a held or answered handover (`hold.ts:156-168`; `handover.ts:353-360`); a session's end makes an answered one `answered` (`sessions.ts:99-102`); a trigger never moves an attached handover, it throws (`handover.ts:212-219`; `handover-staff.test.ts:321-364`). The note's H-b does say "No" for an added reason, as the paragraph says.
- **Criteria numbers:** US-D3 criteria 2 to 5 and US-D7 criterion 4 are what the traceability sentences say they are (`user-stories.md:427-430`, `482`).
- **Traceability, the rest:** "the staff message stood in for by the function a send will call" is `answerHandover` through `staffAnswer` (`hand-back.test.ts:192-196`). US-D7's "unheld and still attached, in the removal's transaction, and another user takes one at once" holds (`people.ts:317-344`; `hold-ends.test.ts:165-177`).
- **Plan paragraph:** the quotation of U14's criterion is word for word (`m4-handover-dashboard.md:161`).

## Not checked

- "With no route to it yet" / "No route is served" / "`api.md` and `openapi.yaml` … describe routes that are not built": `apps/api` and those files were not read.
- "Nothing sends a staff member's message before unit U14, so `in-progress` and `handed-back` are reached only by tests": supported only by the comment at `hold.ts:468-469` and by how the tests reach those states; callers of `answerHandover` were not searched. The same holds for `answered`, which the sentence does not mention.
- Everything about decisions row 78 (not answered; items b and f) and what the M4 design note proposes; the issue numbers (#80, #381); "The table above is the design of M2".
- `packages/db/migrations/0028_handover_staff.up.sql`: not read; its constraints are known only through `handover-staff.test.ts`.
- `consent.ts`: not read, so D3's point about a stop keyword rests on `takeConsent` having no hand-back look, not on what `applyConsent` then stores.
- The m3 note beyond line 140, and whether M3's own `handover.test.ts` holds an H3 constraint test.
- Whether any of the tests pass: nothing was run.

---

## Author's response

No High finding. Every one is acted on, in the documents; no second
review was run.

| Id | Answer |
| --- | --- |
| D1 | Fixed: the cell no longer says both; the test file is in its column |
| D2 | Fixed: the row has all the ways a hold ends, as proposed |
| D3 | Fixed: the bullet says what such a turn does and does not, as proposed |
| D4 | Fixed: the plan's paragraph names the test for each criterion, says H3 has no new test of the table's own check, and that the lock-order test was not compared with #381's |
| D5, D6 | Fixed in the US-D3 row, with its Tests column |
| D7 to D10 | Fixed in the two bullets, as proposed |
| D11, D12 | Fixed in M3's note |

Of what the review did not check, checked by the author with a search:
nothing under `apps/` calls `takeOver`, `releaseHold`, `handBack` or
`answerHandover`, so no route serves them and nothing answers a
handover outside the tests.
