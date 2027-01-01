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
