# M4, unit U0: the findings sorted

2026-12-08 · issue #384 · unit U0 of
[`m4-handover-dashboard.md`](m4-handover-dashboard.md) · **not reviewed
by a second agent**

U0 has no code. It reads every open issue of the M4 milestone in full,
forty-nine of them, and gives each part one of four ends: **fixed here**;
**a unit's**, named, to be answered in that unit's design note;
**moved** to the milestone that builds what it is about; or **already
answered**, with where. Nothing is closed, by the agent or by this pull
request. The moves are made after the merge.

**U0 was started before M3 is closed,** on the maintainer's choice of
2026-12-08, which covers this unit and no other. No M4 code, migration
or other unit is begun by it.

The rule for a finding with several parts is M3's: the issue stays in
the earliest milestone that still has an open part, and each unit ticks
its own part.

**What "already answered" rests on.** For each such end the page names
the text that answers it, and the agent read that text on 2026-12-08.
Where a part is given to a unit, the agent did not check whether a
later document had already answered it; the unit's note does.

**U0 is not finished by this page.** Its issue stays open until the
maintainer has answered rows 62 to 70 of the decisions page: they
decide what several findings' units build.

## What changed in the documents

| File | Change | Finding |
| --- | --- | --- |
| `plans/m4-handover-dashboard.md` | A scope section for each unit; the findings by unit, by part; U3 also sends the operator's alerts; U0's own "needs" | The plan's review, P14; #282 |
| `decisions-needed.md` | Rows 62 to 69, the plan's eight questions; row 70, a takeover's exemptions | The plan; #80 |
| `requirements/user-stories.md`, "Criteria delivered later than their story" | US-D7, 2: managing bookings and recording attendance are completed in M5 | #103 |

No story's wording is changed. Each change a finding asks of a story is
made by the unit that builds the story, in the pull request of its
design note, or waits on a row.

## Each finding

### From the reviews of the requirements

| Issue | Part | End |
| --- | --- | --- |
| #74 | Deletion with a future booking, whole | Moved to M5 with US-D5. What becomes of an open handover when its contact is deleted is in the state machines, section 2 ("Contact deleted") |
| #80 | A takeover inherits what "any handover" does: the customer is told, staff are emailed, the clock starts | U11's note; row 70 |
| | The disclosure on a session whose first message is a staff member's | U14, with the disclosure's D7 (#334); row 70 |
| #81 | (a) "no further automatic message" forbade too much | Already answered: US-C14, 6 says "for that handover" |
| | (b) the clock across closing | Already answered: US-C14, 8 |
| | (c) business hours with no period on any day | U8 (may setup be complete without one?) and U16 (the clock then) |
| | (d) "next opening time" where business hours are meant | U16's note, which rewords US-C6, 6 if the maintainer agrees |
| #84 | Templates, whole | Moved to M5 with US-C16. Part (c), that setup could never be complete: already answered, the state machines' section 9 keeps templates out of a tenant's state |
| #88 | Staff cannot reach a customer outside the reply window | U14 says so plainly on the screen's side of the API; the template is M5's (row 64). Stays open, then moves to M5 |
| #89 | What counts as a turn | Already answered as built: M3 unit U12, decisions row 55 |
| | A hand-back at the cap | U11, with #138 |
| | The budget: whose sessions, the day's reset, a new customer | U11's note reads M3 unit U12's note against each; not checked here |
| #90 | Release | Already answered in the design: the API's decision 5, `releaseHandover` |
| | What "taken" means; a hold that outlives its holder's sign-in; an owner's override | U11; row 67 |
| | May staff send in a session that is not handed over | U14's note (US-D3, 2 says a takeover comes first) |
| #95 | How the operator acts and is known | Already answered: ADR 0011 |
| | Two tenants entering one number | U9, with #197 |
| | What happens when verification fails or credentials stop working | U9 (state machines, section 9) |
| | The operator's alert address has no home | Settled by U3: a setting of the worker, `PSA_OPERATOR_EMAIL`, not a row |
| | Suspending or deleting a tenant; seeing unroutable events | Moved to M6, with #193's offboarding |
| #101 | The instant a removal takes effect | U10's note: ADR 0008 deletes the sessions at once, so 60 seconds is a ceiling |
| | Changing another user's role, and that user's sessions | U10 |
| | Revoking an invitation; an expired or used link; re-inviting a removed address; one address in two tenants | U4 and U10, with #193, #197 and #224 |
| | Do sessions returned by a removal restart the clock or tell staff again | U11 and U16 |
| #103 | US-D7, 2 on bookings and attendance | Fixed here: the table's new row |
| | US-D6, 4 on templates | Already answered: templates are not part of a tenant's state |
| | US-C14's follow-up criteria on templates | The table's row is added when row 64 is answered |
| | The other rows (M2 and M3 stories) | Not M4's to settle; U20 brings the table up to date with what M4 delivered |
| #110 | US-D1, 3: from which failure the lockout counts, and whether attempts extend it | U4's note |
| | The booking and business-data boundaries | Moved to M5 |
| #114 | The booking conversation, whole | Moved to M5 |
| #115 | What the agent role may see | Already answered in the design: the API's section 5. Built by U5 |
| | The tenant's name is not in the settings table | U8 |
| | A customer's cancellation reaches staff by no notice | Moved to M5 |
| | Changes to settings and users are not audited | U8 and U10. Prices: M5 |

### From the reviews of the state machines

| Issue | Part | End |
| --- | --- | --- |
| #128 | A follow-up that is held | Moved to M5 with the follow-up (row 64) |
| #133 | The retried answer has no row in the pre-send table | Not M4's subject: M3 unit U15 built the retry. Stays open for M3's close (U18), which says whether section 7 has the row |
| #138 | The marks after a hand-back in the same session | U11 |
| #140 | The `followed-up` cells | Moved to M5 (row 64) |
| | What the customer and staff are told when a trigger is absorbed, or re-attaches a detached handover, and outside business hours | U11's note, against what M3 unit U11 built |
| #142 | (a) a staff message and the holding message while the tenant is not answering | U14 and U16 |
| | (a) reminders and the follow-up then | Moved to M5 |
| | (b) an opt-out keyword to a tenant that is not answering is not marked as received then | U13, which decides what its list shows |
| #143 | When `waiting` becomes `in-progress` | Already answered in the design: the data model's `answered_at`, "when the first staff message is accepted by the channel" |
| | A staff message that is blocked or fails | U14 |
| #148 | A reply to a follow-up while the tenant is not answering | Moved to M5 (row 64) |

### From the reviews of the design

| Issue | Part | End |
| --- | --- | --- |
| #178 | `api` calls the channel for the credential check, against "calls are made by jobs" | U9's note decides, and corrects the architecture's diagrams |
| | No component is named for email | U1's ADR; U3 |
| #180 | The hold is not in the handover's machine | U11: hold, release and take for every state; who may hand back and close |
| | A staff message from `detached` against "only the holder may send" | U14 |
| #181 | Dismissing an entry has no operation and no column | U13 |
| #182 | The follow-up's two answers, and its reason | Moved to M5 (row 64) |
| #183 | The status enum | Already answered, as the issue says (#176) |
| | `Contact.phone` may be null; one name for each field | U13 |
| #191 | The cross-tenant role is on every request's path | U2 and U4: sign-in finds a user before a tenant is known. ADR 0003 is corrected by U2 |
| | How `channel_routes` is kept in step | U9 |
| #192 | The hash of a number on deletion and retention | Moved to M5 with US-D5 |
| #193 | The reason staff give for closing is free text, kept for ever | U12: a list, or the retention of a message |
| | An address invited and never accepted; a removed user's password hash; one address, one tenant | U2 and U10 |
| | The operator's name, the audit log's details, a tenant's offboarding | Moved to M6 |
| #197 | Inviting another tenant's user | U10, with #224 |
| | A number another tenant holds | U9 |
| | `ops tenant create` with an owner's address that exists | U3 |
| #198 | The holder and the sender are given as identifiers only | U13, by a name (row 68) |
| | A booking's and a withheld message's contact | Moved to M5 |
| #201 | ADR 0011 expects the invitation in M2 | U3, which builds it and corrects the ADR |
| #204 | `handover_escalation_minutes` against `escalation_minutes` | U8 |
| | The booking settings' units | Moved to M5 |
| #220 | One signing secret or one for each tenant | U9's note states the model as an assumption and adds the threat |
| #221 | What the email to staff may hold | U15, which adds the rule to US-C14, 2; with #231's S42 |
| #224 | An owner can learn whether an address has an account elsewhere | U10: one answer for every invitation; the threat is added |
| #230 | The classification at a session's end | Moved to M5 with US-C19 |
| | An invitation, a reset or an alert whose email fails | U3 |
| #231 | S39 (b): three public routes change state without the forgery token | U4 |
| | S39 (a), (c), (d): how the OpenAPI file is described | U5, which ties the file to the routes |
| | S40: two booking replies missing from the glossary's list | Moved to M5; not checked here against the glossary |
| | S41 | `operator_log` in the diagram: U3. The rest: M5 |
| | S42: what the email holds | U15 |
| | S43: an arrow's direction; a count of findings | U6, with the diagrams |
| | S44: the shape of a time of day | U8. A 429 on a signed-in route: U5 |

### Found by the threat model

| Issue | Part | End |
| --- | --- | --- |
| #155 | Text shown as text; the content security policy | U6 |
| | Links in a message | U17 |
| | The export's content type | Moved to M5 |
| #156 | Every criterion but the last | U1 (recorded) and U4 (built) |
| | Removals in the audit log | U10 |

### Left by M2's units

| Issue | Part | End |
| --- | --- | --- |
| #282 | An operator's alert is delivered nowhere | U3: the sender delivers it |
| | The API's readiness answer for the worker; dead jobs; fairness; the other limits | Moved to M6 |
| #293 | `ops tenant create` invites no owner | U3 |
| | No command connects a number | U9: the owner enters credentials; whether a command also does is its note's |
| | `ops tenant list` shows no state | U8 |
| | The rest | Moved to M6 |

### The stories' own issues

| Issue | Open in M4 | Units |
| --- | --- | --- |
| #10 US-C1 | Criterion 6's list of what arrived while not answering | U13 |
| #15 US-C6 | 7; the second half of 8; 9 for a takeover; 10's email | U11, U12, U15 |
| #28 US-D1 | All | U4, U5, U7 |
| #30 US-D3 | All | U11, U13, U14, U17 |
| #50 US-C14 | 1 to 4, 6 to 10, 16 to 18, 20, 21. Row 64 asks to move 5, 11 to 15 and 19 | U12 to U17 |
| #52 US-D6 | All | U8, U9, U18 |
| #53 US-D7 | All but bookings and attendance in 2 | U5, U10, U11, U14, U18 |
| #69 US-D10 | All | U2, U3, U4, U7 |

## After the merge

Moved to M5: #74, #84, #114, #128, #148, #182, #192. Moved back to
M3, for its close: #133. Moved to M6: none whole. Every other issue stays in M4 for the unit named, and those with
a part moved (#95, #110, #115, #140, #142, #155, #193, #198, #204,
#230, #231, #282, #293) move when their M4 part is ticked.

## What this page did not do

- It did not check, for a part given to a unit, whether a document
  already answers it.
- It did not read the comments of any issue but the stories' (none had
  one).
- It changed no story, state machine, API or data-model text but the
  one table row above.
- No second agent has read it.
