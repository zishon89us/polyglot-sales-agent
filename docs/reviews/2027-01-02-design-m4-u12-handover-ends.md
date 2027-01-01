# Design review: how a handover ends (M4 U12)

Reviewer: an independent subagent that did not write the note, on
2027-01-02, reading a copy of the repository; it ran nothing. Its
report is below, unedited. The author's response follows it, and then
the narrow review of the answer to its High finding.

---

# Review of m4-u12-handover-ends.md (M4 unit U12, "how a handover ends")

Summary: 1 High, 5 Medium, 7 Low, 4 Notes. Read only, nothing run; line numbers are those of the copy in /tmp/review-u12.

## Findings

### P1 (High) - Section 1, section 8 a, decisions row 83 a: the cost of taking the 24 hours out now is understated
The note asks the maintainer to accept (a) on a description that is narrower than what the code will do.

- **It is every handed-over session, not "a customer who has asked for a person".** Step 10 (`joinHandover`, packages/db/src/outbound.ts:592-672) silences the assistant for any `waiting` handover whatever its reason. The only way out while the customer keeps writing is `silenceRanOut` / `detachHandover` at outbound.ts:628-631, which L1 removes. That covers `limit`, `repeated-failure`, `provider-failure`, `sensitive-topic` and a wrong `emergency` match.
- **Two earlier acceptances rest on the bound L1 removes, and neither is named.** Row 53 (docs/decisions-needed.md:82) was accepted as "gets nothing more for up to 24 hours: right or wrong alarm alike". Row 55 b (line 84) was accepted as "those sessions stay silent into the next day". After L1 both are unbounded for a customer who writes once a day. A session handed over for the daily token budget stays silent on later days although the budget has reset; today the detachment lets the next day's turn answer.
- **The customer is told nothing again.** "A person will reply" is sent again only if every telling of the present attachment failed (outbound.ts:637-658; `toldThisAttachment`, packages/db/src/handover.ts:284-293). Under M3 each 24-hour detachment and re-attachment told them again. After L1 there is one telling for the life of the session, and the holding message is U16's. Section 1 does not say so.
- **The reason given for not waiting is weak.** "The waiting list of U13 needs the states to be the real ones": the states are the same seven either way. M3's rule only adds `detached` rows whose session is still open, which the list shows as unanswered in both cases.
- **A cheaper order is not offered.** Build L2, L3, L9, L10 and the closing now, and remove L1 in the pull request that first lets staff answer or hand back (U14, which also carries the three routes: row 78 f, decisions-needed.md:107). The only extra is that `detachHandover` must also queue the L3 job while it lives.

To put it right: rewrite the second bullet of section 1 and row 83 a with the three facts above, name rows 53 and 55 and M4 U11's D7 (m4-u11-handover-with-staff.md:83) as changed, and put the order above as the other way of choice a. Nothing is deployed, so no customer is harmed today; the finding is about what is being accepted.

### P2 (Medium) - L3: "otherwise nothing" strands a handover when the job runs a fraction early
L3 treats "not yet 14 days" and "was attached again" alike: the job does nothing and is deleted.

- `enqueueJob` takes `runAt` as a JavaScript `Date` (packages/db/src/jobs.ts:43, 80), which has milliseconds only.
- `detached_at` is `last_message_at + 24 h` with microseconds (packages/db/src/sessions.ts:88, 98-107; `stamp` adds microseconds per row, sessions.ts:51-58).
- A job queued the way channel.ts:391-398 does it is therefore due up to 999 microseconds before the true moment. A run inside that gap finds 14 days not reached, does nothing, and no job is left until a worker restarts (L9) or a trigger finds the handover. That breaks H2 for that handover.
- It is rare with the real clock, and certain in a test that steps the clock to the exact millisecond.

L2 has the same truncation. There the job re-queues for the same instant, which heals with a real clock and spins for ever under a fixed test clock.

To put it right: in L3, "still `detached` and not yet due" queues the job again for the due time. In both, compute the run time in SQL from the stored column, or round up to the next millisecond.

### P3 (Medium) - L9, section 5 h: a sweep at worker start only is not enough for H2
A timer job that fails its attempts is dead (jobs.ts:211-251) and nothing replaces it until a worker process next starts, which may be weeks. The alert tells the operator a job died, not that a handover will now never end. The same holds for a handover attached by an API or webhook process running an older build during a deploy, after the new worker has swept.

L9 also says "no queued job" where K26, which it cites, tests `queued` or `running` (packages/db/src/channel.ts:488-492). Harmless given L10, but not "as K26".

To put it right: run the sweep as a recurring job (the daily row of architecture.md "Timers"), or from the heartbeat as `provider-health` is. Say which rows it locks: K26 holds the account row (channel.ts:481-485) so that two workers starting together do not both queue.

### P4 (Medium) - Section 7: pull request 1 leaves the documents contradicting the code
All of section 6 is placed in pull request 2. Pull request 1 builds `closeHandover` with four words and the new check. After it merges:

- docs/design/openapi.yaml:3207-3216 still says free text of 1 to 200 characters.
- docs/design/data-model.md (`handovers`, from line 413) still says `closed_reason` is unconstrained.
- Traceability for US-C14 18 and 21 is unwritten.

L4's "its timer is cancelled" names a job type that exists only in pull request 2.

To put it right: move the API, OpenAPI, data-model check and traceability (18, 21) lines to pull request 1, and the cancellation to pull request 2 (or drop it, see P9). With that, 1 stands alone; nothing else in it needs the timers.

### P5 (Medium) - Section 6: the list of what becomes false is incomplete, and one reference is wrong
- **Wrong reference.** "M4 U11's note: A13 and section 7, i". Section 7 of that note is "Locks"; choice i is in section 9 (m4-u11-handover-with-staff.md:253).
- **Not listed in the same note.** A6 ("the 24 hours of silence count from the release", line 118); A8 (the reason the hold survives an emergency, line 120); the row of section 4's table (line 96); D7 (line 83); the tests named at 208-210.
- **Not listed elsewhere.** Decisions rows 53, 55 and 78 i. architecture.md "Timers": the "Session end" row says "each message, replacing the previous one ... Not built", and the expiry row says the job is cancelled when the handover leaves the state; L2 and L3 do neither. The header comments of packages/db/src/hold.ts:1-6 and 130-137.
- **Tests that exist for the removed rule.** packages/db/test/takeover.test.ts:762-800; handover-staff.test.ts:292; hand-back.test.ts:273; apps/worker/src/disclosure.test.ts:1722. disclosure.test.ts:2796 uses the 24-hour detachment as its way back to an answering assistant and needs another.

### P6 (Medium) - L4, L7: a close of `waiting` resets the turn cap, which was accepted for a hand-back only
"The turn cap counting from now" copies `handBack` (packages/db/src/hold.ts:446-449). Row 78 d accepted that for a hand-back, so that the assistant answers after it. A close with `spam` then gives that customer a fresh cap and an answering assistant at the next message, and a close of a `limit` handover hands over again at once only for the budget, not the cap. This is not among the six choices of section 8.

To put it right: add it as a choice, or say why a close should differ from a hand-back here.

### P7 (Low) - L4 and section 6: the transition table is not "as designed"
state-machines.md:173 gives "Staff close" from `waiting` with no holder condition. L4 adds holder-only for `waiting` and anybody for `detached`. Section 6 says the table is as designed and adds no "Staff close" row to "The hold, as built" (state-machines.md:194-200), where the take, release and hand-back rows are.

### P8 (Low) - L4: a `detached` handover already 14 days old when staff close it
A trigger or a takeover closes it as `expired` first (packages/db/src/handover.ts:181-190). L4 does not say whether a staff close of such a row stores the staff's reason or `expired`. Say which, and test it.

### P9 (Low) - L4: "its timer is cancelled" is neither needed nor consistent
`cancelJobs` removes queued rows only (jobs.ts:98-108) and L10 already makes the job a no-op, so it is safe but adds nothing. The L2 job is not cancelled at a close of `waiting`, nor the L3 job at a re-attachment. Cancel in all three or in none, and make architecture.md "Timers" agree.

### P10 (Low) - L3, L8: when and how an expiry is recorded
L3 insists `detached_at` is the moment and not when it was noticed, then ends the handover "at the time of the run". The two expiry paths that stay (handover.ts:183-188, reached from the API process through `takeOver`) have no logger, so "one log event" holds for the job only. Say whether `ended_at` is the due moment, and that the found-late paths record nothing.

### P11 (Low) - Section 4: the refusal for a bad reason has no name
Every other answer is named. "Refused before anything is read" needs one, so that the later route can map it to 400 or 422 (openapi.yaml:1474-1485).

### P12 (Low) - Section 1: `answered` too is reached by tests alone
L2 times the end of an `in-progress` handover, but nothing calls `answerHandover` before U14 (hold.ts:463-478). Section 1 says so for staff closing only. US-C6 7 (inactivity) is therefore met in the database and by tests, not in use.

### P13 (Low) - L2: the subject and the conversation are not said
For "one queued job per handover, replaced" to work with `replaceJob` (jobs.ts:116-122) the subject must be the handover's id. The handler finds the conversation from the handover's contact, read unlocked, then locks contact and conversation, as `attachedFor` does (hold.ts:329-342). The re-queue from inside the running job must be a new row: a deferral is capped at one hour (packages/core/src/jobs.ts:41). The note should state all three. `openSession` has no tenant argument (sessions.ts:71-75), so the L3 queue must take the tenant and `detached_at` from the update's returned rows.

### P14 (Note) - Left with no rule and not said to be left
- What a close or an expiry does to the overdue mark and escalation clock (state-machines.md:179; architecture "Timers", Escalation row). It is U16's; say so.
- "Unanswered" in the handover rate (state-machines.md:117-118): a handover closed as `spam` or `answered-elsewhere` counts as unanswered. True by the definition; the owner will see it in M5.
- The 7-day timer of a `followed-up` handover closed by staff (M5).

### P15 (Note) - L1: the piece that stays is separable but nearly without effect
The not-in-force hold is ended inside `silenceRanOut` (hold.ts:163-168). It can be lifted out for both callers (outbound.ts:628, 1211). After L1 it only writes `hold_ended_at` and an audit entry: `takeOver` already treats such a hold as unheld (hold.ts:255, 262-265), and U13 must compute "in force" itself. Keep it for the audit trail, and say it also runs on the emergency path.

### P16 (Note) - L5: `other` with no text
US-C14 18 ("the reason staff chose") is met by a fixed list. What is lost is why for `other`; nothing in U13 to U16 as planned reads the text. The audit entry carries the word.

### P17 (Note) - L3 and rows made under M3's rule
A `detached` row made by `detachHandover` has `detached_at` 24 hours after attachment, not its session's end (handover.ts:353-360). L9 expires it 14 days from that. Only test data exists.

## Checked and found sound
- **US-C6 8, US-C14 16:** a session's end detaches a `waiting` handover and a message in the new session is answered (sessions.ts:98-107; state-machines.md:169).
- **US-C14 20:** L3 counts from `detached_at`, which is the session's own end (`s.ended_at`, sessions.ts:101), not when it was noticed.
- **US-C14 21, L6:** both existing writers of `closed_reason` satisfy the check (handover.ts:184; hold.ts:418-426, null for `handed-back`). The app role may insert, select and delete jobs for its tenant (migration 0002, lines 60-72). Both job type names fit `JOB_TYPE` (core/jobs.ts:38).
- **L2 run time:** `last_message_at` only grows (sessions.ts:140, 165), so a job queued from it is early or on time, never late. Every attachment goes through `applyHandoverTrigger` (handover.ts:194-230; `takeOver` calls it, hold.ts:266), inside a tenant transaction, so a handover attached while no worker runs still gets its job.
- **No path leaves a live attached handover without a job** other than those in P2 and P3. A job for a handover that is closed or detached stops; two jobs converge to one, since each re-queue replaces under the conversation's lock.
- **Locks:** a turn holds a lease, not the row, across the model call. The webhook already ends sessions under a turn in flight (`sessionFor`, inbound.ts:279), and a turn whose session ended stores nothing (outbound.ts:345-349, 1201-1208). The job waits briefly on the row, with no deadlock if it takes contact then conversation, and needs no deferral.
- **All nine callers of `openSession`** run inside `withTenant` with the conversation locked.
- **Closing `waiting`** matches `handBack` statement for statement but for the reason; `in-progress` refused matches the table (state-machines.md:173).
- **Races:** a close against `takeOver`, `releaseHold`, a session's end and the expiry job is serialised by the contact and conversation locks. A close that finds its session over closes a `detached` row, which anybody may.
- **Section 5 i** is true of M4 U11 as built (hold.ts:163-168).

## Not checked
- The text of issue #193 (only the note's summary).
- handover_machine.py beyond that it has a `staff_close` event; whether its 21 transitions still match.
- m3-u2-sessions.md S3, S4, S10, W2 in the note itself (read through sessions.ts and state-machines section 3).
- Tenant deletion (state machines section 9) as a possible ninth closing reason.
- Whether packages/db/test/harness.ts:303 makes rows the new checks would refuse.
- apps/worker/src/handlers.ts beyond its deferral pattern; the send path's treatment of a telling still pending when a timer ends its session.
- No test was run and no SQL executed.

---

## Author's response

Each finding is answered in the note's own section 9. The one High
(P1) was accepted by taking the reviewer's other order: M3's 24 hours
are not taken out in this unit. A narrow review of that answer
follows.

---

## Part B: the narrow review of the answer to P1

Reviewer: a second independent subagent, on 2027-01-02, reading a copy
with the revised note; it ran nothing. Its report, unedited:

P1: put right. New findings: 0 High, 1 Medium, 3 Low.

# Narrow review of the answer to P1: m4-u12-handover-ends.md (M4 U12), revised 2027-01-02

Scope: whether P1 is put right, whether the design works with M3's 24 hours still in place, and whether the revision introduced a new High. Read only; nothing run.

## Answers to the four questions

1. **P1 is put right.** With the rule staying, no customer is unanswered for longer than before this unit and none is told less.
   - L2 ends a handed-over session at `last_message_at` + 24 h, which is the `ended_at` that `openSession` already gives it at the next touch (packages/db/src/sessions.ts:88-90). Only the moment it is noticed moves.
   - Both callers of the rule are untouched (packages/db/src/outbound.ts:628-631 and 1211-1214), so the detachment, the answering assistant after it, and the new telling at a re-attachment (packages/db/src/handover.ts:269-270) stay as M3 built them.
   - Section 1, L1, section 2's third row, section 8 a, decisions row 83 a and its answer, plan rows U12 and U14 (docs/plans/m4-handover-dashboard.md:159, 161) and docs/STATUS.md:1564-1573 all say the rule stays. Rows 53 and 55 b keep their bound (docs/decisions-needed.md:112).
   - The removal is in the plan's U14 row in bold, with a pointer to section 6. U14 cannot miss the removal itself. What is incomplete is the list of what changes with it (R1, R2).

2. **The two timers work beside M3's rule.** No gap found in (i) to (v).
   - (i) `detachHandover` has no tenant argument (handover.ts:353), but both callers hold `tenantId` and the row has `tenant_id`, so "from the statement that detached it" is a RETURNING clause. `detached_at` is the 24-hour mark, as L1 and P17's answer say. A run time in the past is claimed at once (`run_at <= now`, packages/db/src/jobs.ts:137). In fact it is never past: the rule is noticed within 24 hours of the mark, and the job is due 14 days after it.
   - (i, emergency path) The handover is detached and attached again in one transaction (outbound.ts:1211-1222). The L3 job queued there later finds it `waiting` and does nothing; the L2 job is queued by the attachment.
   - (ii) A re-attachment sets `attached_at` and clears `detached_at` (handover.ts:218-228) and goes through `applyHandoverTrigger`, so it gets a new L2 job. A second detachment replaces the old L3 job. If the old one is already running, it reads the state under the locks and queues for the new time. No gap.
   - (iii) Right. `openSession` touches only handovers with `session_id` equal to the session (sessions.ts:98-107). The L2 job of a handover detached by M3's rule finds it unattached and stops. That session ends when next touched, like any session that is not handed over.
   - (iv) Consistent with A13 (1) and (2). `silenceRanOut` returns nothing for a hold in force and is `waiting` only (packages/db/src/hold.ts:153-168). A session's end clears the hold in the same statement (sessions.ts:104). L2 only brings that end forward to its own time.
   - (v) No bad interaction. `cancelJobs` leaves a running row (jobs.ts:103-104). The running job waits for the contact and conversation locks, reads the state after the replacement committed, and its own re-queue replaces the replacement. If it ran first, the attachment replaces what it queued. `completeJob` deletes by id (jobs.ts:178). No unique index on (tenant, type, subject) stands in the way (migration 0002, lines 50-52).
   - Jobs as they are: `enqueueJob` takes a `Date` (jobs.ts:43). A time rounded up to the millisecond in SQL passes through it without loss. No change to the jobs table is needed.

3. **L7 and choice g are consistent with `handBack` and row 78 d.** `handBack` sets `turns_counted_from` (hold.ts:446-449). The counts of fallbacks are cleared at every attachment (handover.ts:242-248), so a close needs nothing more. I found no case where a close lets the assistant answer what a hand-back of an unanswered handover would not. The "other way" of g is understated (R3).

4. **No new High.**

## Findings

### R1 (Medium) - Section 6, first list: two as-built documents will say U12 takes the rule out, and neither list corrects them
- **What is wrong.** Two documents name U12 as the unit that removes the rule. Once U12 merges without removing it, both are false. Section 6's "In this unit" list does not correct either sentence, and its U14 list does not name the first.
- **How I know.**
  - docs/design/state-machines.md:217-218: "The 24 hours of silence that M3 detaches a handover after (until unit U12 takes them out)".
  - docs/design/data-model.md:421-423: "M4 unit U12 takes that out, and until then it stays for a `waiting` handover".
  - Section 6's first list has for the data model only "the new checks; the closing reasons", and for state machines section 2 only the "Staff close" row and the timing.
- **Why Medium.** It is the kind of contradiction P4 and P5 were about, created by the revision itself.
- **To put right.** Add both sentences to section 6's first list ("U12" becomes "U14"), in pull request 1 of section 7. Add state-machines.md:217-220 to the U14 list.

### R2 (Low) - Section 6, "Left for U14": the list omits code and what this unit itself adds
- **What is wrong.** The list names documents, the head comment of `hold.ts` and tests. It omits the following.
  - The rule's own code: the two call sites and the doc comment of `joinHandover` (outbound.ts:586-589, 628-631, 1209-1214); `detachHandover` and `HANDOVER_SILENCE_HOURS` (handover.ts:19, 346-360); their export (packages/db/src/index.ts:55); the 24-hour arithmetic inside `silenceRanOut` (hold.ts:150-169), of which only the hold-ending branch stays.
  - What this unit adds for the rule's sake: the L3 queuing in `detachHandover`; the words "and M3's rule while it lives" in L1 and L3; section 2's third row; the "detached expiry" row of architecture "Timers" as this unit rewrites it; the plan's U12 parenthesis.
- **How I know.** A search for `silenceRanOut`, `detachHandover` and `HANDOVER_SILENCE_HOURS` across the copy gives the files above; section 6, lines 131-142 of the note, names none of them but `hold.ts`.
- **To put right.** Add them to the list. The plan's U14 row already points at it.

### R3 (Low) - Section 8 g and L7: the other way costs more than the note says
- **What is wrong.** Choice g's other way is given as "the cap keeps counting: a handover made at the cap and closed is made again at the next message". But `turns_counted_from` is also the only mark by which a turn in flight learns that staff ended the handover.
- **How I know.** `handedBackSince` tests `s.turns_counted_from >= c.turn_started_at` (handover.ts:303-313), and `joinHandover` reads it when it finds no waiting handover (outbound.ts:614-626). A second read is at outbound.ts:2000.
- **What follows.** A close that did not set the column would let a turn that began before or during the hold fall through to "none" and answer a batch staff were meant to read. That is section 5 f's own risk. The design as taken (g) is sound; only the alternative is misdescribed.
- **To put right.** Say in g and L7 that the column is set at a close for both reasons, so the other way needs another mark for a turn in flight. Have section 5 f's test cover a turn running across a take and a close.

### R4 (Low) - Leftover wording from before the plan was changed
- **"Against the plan's row."** Lines 11-12 of the note ("The plan's row: M3's detachment after 24 hours is taken out"), section 1 ("though the plan's row says so"), section 8 a and decisions row 83 a all say this. The plan's U12 row already says the removal is U14's (docs/plans/m4-handover-dashboard.md:159). Section 6 still lists that plan change as to be made "in this unit". Say "against the plan's row as it was", and quote the row as it now is.
- **Decisions row 83 c.** It reads "anybody of the tenant closes one whose session has ended" (docs/decisions-needed.md:112). While M3's rule lives, a `detached` handover can have an open session in which the assistant is answering (`detachHandover` runs with the session open). L4 says `detached` and is right; the row should say "a detached one".
- **L3.** "14 days after the moment it became detached, which is the moment its session ended" is not true of a detachment by M3's rule. L1 covers it; a cross-reference in L3 would do.

## Not checked
- The tests section 6 names: that they exist as described, and which one uses the detachment as its way back. I saw only that packages/db/test/takeover.test.ts:762 has a block on the 24 hours.
- M3 U11's note, and M4 U11's note beyond rows A6, A8, A13, D6 and D7.
- docs/design/architecture.md "Timers" beyond lines 535-536.
- The worker's handlers, `failJob` and how a failed job is retried; the migration that grants the application role its rights on jobs (taken from the first review).
- Whether a daily cycle of detachment and re-attachment under M3's rule (a session at the turn cap, say) keeps a handover from ever reaching 14 days. That is M3's behaviour today and unchanged by this unit, but H2's new test should not claim more than "once the customer stops writing".
- The other findings of the first review (P4, P5, P7, P8, P10 to P12, P14 to P16) and their answers.
- No test was run and no SQL executed.

### Author's response to Part B

No High finding is open. R1 to R4 are answered in the note's section
9, checked by the author only.
