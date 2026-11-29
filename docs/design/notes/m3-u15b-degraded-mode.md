# Design note: degraded mode (M3 unit U15, second part)

Status: proposed by the agent, 2026-11-29, before any code; reviewed
once (`docs/reviews/2026-11-29-m3-u15b-design.md`) and rewritten after
it. The rewritten note was not reviewed again as a note; it was changed
once more after the code review
(`docs/reviews/2026-11-29-gate4-u15b-degraded-mode.md`). Issue #314.
Story: US-C15, criteria 6 to 8. State machines, section 8 (the
service-wide state); order of checks, step 14. Findings answered here:
#184 (c: what the trigger is counted from; which tenants were told),
#188 (who runs the health check), #132 and #227 in part. Leftovers:
#357.

The first part (`m3-u15a-provider-failure.md`) built what one session
does when its turn fails: the mark, the fallback, the two timers, the
handover at the fifteenth minute. This part adds the state of the whole
service. A **third part** adds the operator's command that holds the
service in degraded mode (ADR 0011) and closes #314; the column it sets
and the rule that honours it are built here.

## 1. What is honest to say first

- **Degraded mode saves calls; it does not help the customer more, and
  it can make things worse.** A customer in degraded mode gets what a
  customer of a failed turn gets: the fallback once in fifteen minutes,
  then a handover that nobody can answer before M4. The fallback comes
  at once and not after 65 seconds. But in a partial outage, where some
  calls would still succeed, every customer of every tenant gets the
  fallback with no try, for at least 30 seconds.
- **The trigger is not the story's.** The story counts 5 sessions
  marked within 2 minutes. A worker runs one turn at a time, and a turn
  that times out takes 65 seconds or more, so one worker could never
  mark 5 in 2 minutes. What is built counts the sessions that are
  marked now and failed since the count last began, with no window.
  The maintainer's to decide (decisions, row 59).
- **One tenant's five failing sessions and one failed check degrade
  every tenant.** The state is the service's.
- **The health check is a call to the provider.** With Bedrock it is a
  request of one token: every 30 seconds for as long as the service is
  degraded. It leaves no trace and no record of its cost. Nothing has
  been called yet (U17).
- **A check that fails for a fault of ours** (a wrong model identifier,
  a bad credential) keeps the service degraded until it is corrected,
  and every session is handed over: the check's answer carries no code.
- **A check that succeeds while real calls fail** keeps the service
  `normal`: each session follows the first part's rules alone, and a
  check is made again when five sessions have failed again.
- **A worker that dies while it holds the health job** stops the checks
  until its claim on the job runs out, up to five minutes.
- **A dead job tells nobody in M3**: the alert it raises is a job with
  no handler yet.
- **The notices to tenants are not emails.** There is no mail before
  M4: the writer is U10's, which writes one line of the log saying that
  nothing was sent. Production refuses that writer.
- **Tenants are told more often than the story says**: also when their
  first session is marked later in an outage, and again after an hour
  (row 59). And less often than they might wish: a tenant told of an
  outage and its end is not told of a second one inside the same hour.
- **A tenant can be told of a recovery and never of the outage:** a
  `degraded` notice that is late, and runs after the recovery, is
  dropped (T3), and the recovery's notice still goes. The hour then
  runs from a notice the tenant never had (#357).
- **When the provider is back, every waiting session is tried at
  once.** That is the story's word; it is a burst at a provider that
  has just recovered.
- **A held degraded mode** (the third part) hands every active session
  over after fifteen minutes (#227). That is what it is for.

## 2. What is stored (migration 0020; #184)

- `service_state`, one row, made by the migration: `state` (`normal`,
  `degraded`), `since` (for a person who reads the row; no code reads
  it), `operator_hold`, and `counted_from`, the time from which failing
  sessions are counted, at first the migration's time. `psa_cross` may
  read and update it, not insert or delete. `psa_app` has no privilege
  on it (the repository's check allows the application role none on a
  table without a tenant's policy): a turn asks a function,
  `service_degraded()`, which runs with its owner's rights and answers
  yes or no.
- **The count is read, not stored:** the sessions with
  `awaiting_retry_since` set, not ended, and `provider_failed_at` later
  than `counted_from`. `psa_cross` gets to read five columns of
  `sessions` for it and for sections 3 and 5 (`tenant_id`,
  `conversation_id`, `awaiting_retry_since`, `provider_failed_at`,
  `ended_at`), and to write none. Nothing a customer wrote. A session
  that ended with its mark left behind is not counted, told of or tried
  again.
- `tenants.degraded_told_at` and `tenants.recovery_owed`: when the
  tenant was last told that the service is degraded, and whether it is
  to be told of the recovery. `psa_cross` may read and update these two;
  `psa_app` may not update them.
- A unique index on `jobs` allows one `provider-health` job of no
  tenant that is queued or running. The application role may queue a
  job of that type for its own tenant (the policy on `jobs` refuses it
  only `operator-alert`); it does not take the real one's place, and
  when it runs it makes one check as the real one would (#357).

The cross-tenant role gains three uses, added to the data model's list:
the count, the state, and the tenants' notices.

## 3. The health check

**The first check is not a job.** When a turn has failed at the
provider (a real failure, not section 4's), the handler, with the
cross-tenant role and after the turn has committed, counts. With 5 or
more it makes the check itself, at once: a job would wait behind every
turn that is queued. A worker that dies between the turn and the count
loses nothing: the next failing turn counts again. A fault in the count
or the check is logged and does not fail the turn's job. Several
workers whose turns fail together each make a check; the transaction
after it lets one of them change the state.

**The later checks are a job**, `provider-health`, of no tenant, put
back every 30 seconds. In degraded mode turns make no call, so the
queue is short. The worker's heartbeat, every 10 seconds, queues it
when the state is `degraded` and none is queued or running.

The check is the client's `health` operation, with its own limit of 5
seconds. A timeout is a failed check, and so is a check that throws.

After any check, one transaction locks the state's row and reads it
again; it acts only as the table says.

| # | Case | Result |
| --- | --- | --- |
| H1 | A turn failed at the provider; the state is `normal`; fewer than 5 are counted | Nothing |
| H2 | The same with 5 or more; the check succeeds | If the state is still `normal`: `counted_from` is set to now, so the count starts again |
| H3 | The same; the check fails | If the state is still `normal` and the count still 5 or more: the state becomes `degraded`, since now; tenants are told (T1); the health job is queued for 30 seconds on. One transaction |
| H4 | The job runs in `degraded`, not held; the check fails | Tenants are told (T1). Put back for 30 seconds |
| H5 | The job runs in `degraded`, not held; the check succeeds | If the state is still `degraded` and not held: it becomes `normal`, since now, and `counted_from` now; every session that is marked gets its retry timer replaced by one due now, also one past its deadline, which is then handed over; tenants owed it are told (T2). One transaction. The job ends |
| H6 | The job runs in `degraded`, held by the operator | No check is made (it would decide nothing). Tenants are told (T1). Put back for 30 seconds |
| H7 | The job runs in `normal` (a stale job) | It ends |
| H8 | The job faults (the database) | Tried again by the queue, as any job is. If it dies, the heartbeat queues another |

## 4. A turn in degraded mode (US-C15, 7; order of checks, step 14)

Where the model is about to be called, after the first part's checks
F3a and F4, the turn cap and the token budget: the state is read. In
`degraded`:

| # | Case | Result |
| --- | --- | --- |
| G1 | The batch holds a tap on the person button | Handed over with `requested` alone, as a failed call with a tap is |
| G2 | The oldest message that waits is 15 minutes old, marked or not | Handed over with `provider-failure` (first part, F5) |
| G3 | Otherwise | No call. The turn is a failed turn (first part, F1 and F2): the mark, the fallback under the fifteen-minute rule, the two timers |
| G4 | G3's transaction finds the state `normal` again | Nothing is stored, and the turn goes on to call the model |

G3's transaction takes a shared advisory lock and reads the state
again; H5 takes the same lock exclusively. So every turn that failed
without a call has committed before the recovery looks for marked
sessions, and none commits after it.

G1 and G2 act on the state as the turn first read it; only G3 reads it
again. In the moment of a recovery, a batch that had waited fifteen
minutes untried can so be handed over where a moment later it would
have been answered.

A session at its cap or its tenant's budget is handed over with
`limit` in degraded mode as in `normal`. A tenant with no fixed texts
loaded (a test of an earlier unit) is not looked at: its turn calls.

Everything before that place is unchanged: the emergency phrases, the
keywords, a session already handed over, the tenant's answering, the
rate pause, a batch that cannot be read, the tap alone.

The retry timer still runs each minute in degraded mode and fails
again without a call: it costs one transaction. No trace is written, so
these turns do not count toward the session's cap. No `provider-failed`
line is written for them: the state's change is logged once
(`degraded-entered`, `degraded-ended`).

**Invariant P1 in degraded mode:** the deadline's timer and F4 do not
depend on the state, so a marked session is handed over at the
fifteenth minute as in `normal`.

## 5. The notices (US-C15, 6 and 8)

| # | Case | Result |
| --- | --- | --- |
| T1 | H3, H4 or H6 | Each tenant that has a marked session, and was not told in the last hour, is told: `degraded_told_at` is set, `recovery_owed` is set, and a job `notify-tenant-degraded` is queued for it |
| T2 | H5 | Each tenant with `recovery_owed`: the flag is cleared and a job `notify-tenant-recovered` is queued |
| T3 | A `notify-tenant-degraded` job runs and the state is `normal` | Dropped: the recovery's notice must not be followed by this one |

A notice job calls U10's writer with `degraded` or `recovered` and the
tenant. The address is the tenant's `notification_email`, which the
writer of M4 will read; nothing reads it now. A `degraded` notice
whose job dies leaves the tenant marked as told (#357).

## 6. What is not built

- The operator's command: built since, in the third part
  (`ops service degraded on` and `off`; ADR 0011).
- Mail. A page that shows the state. An alert.
- More than one provider: the state is the service's.

## 7. Documents

State machines, section 8; the glossary; the data model (the tables,
and the list of cross-tenant work); architecture ("Timers");
traceability (US-C15); decisions, row 59; STATUS; README; #184, #188.

## 8. Tests

Each row of the three tables, through the worker with a scripted
adapter whose health is scripted too: four failing sessions make no
check and the fifth does, also when they failed minutes apart; a check
that succeeds restarts the count; a check that fails starts degraded
mode and queues the job once; a check that throws; no call in degraded
mode, with the fallback once; the handover at the deadline in degraded
mode; a tap; recovery replaces every marked session's retry and the
session is answered; a stale job; held mode is not ended by the
provider and tells tenants; tenants told once in an hour, and of the
recovery; a notice dropped after recovery; the heartbeat's guard; the
grants.

Not tested: two workers that count at the same moment; a turn whose
transaction waits on the recovery's lock (G4 is tested by changing the
state between the read and the transaction, not by two connections).
