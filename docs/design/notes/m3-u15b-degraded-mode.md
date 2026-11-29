# Design note: degraded mode (M3 unit U15, second part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #314. Story: US-C15, criteria 6 to 8. State machines,
section 8 (the service-wide state); order of checks, step 14. Findings
answered here: #184 (c: what the trigger is counted from; which tenants
were told), #188 (who runs the health check), #132 and #227 in part.

The first part (`m3-u15a-provider-failure.md`) built what one session
does when its turn fails: the mark, the fallback, the two timers, the
handover at the fifteenth minute. This part adds the state of the whole
service. A **third part** adds the operator's command that holds the
service in degraded mode (ADR 0011) and closes #314; the column it sets
and the rule that honours it are built here.

## 1. What is honest to say first

- **Degraded mode saves calls; it does not help the customer more.** A
  customer in degraded mode gets what a customer of a failed turn gets:
  the fallback once in fifteen minutes, then a handover that nobody can
  answer before M4. What changes is that no call is made and none is
  waited for, so the fallback comes at once and not after 65 seconds.
- **The health check is a call to the provider.** With Bedrock it is a
  request of one token: every 30 seconds for as long as the service is
  degraded, it costs a little. Nothing has been called yet (U17).
- **A health check that succeeds while real calls fail** (a quota that
  a small request passes) keeps the service `normal`: each session then
  follows the first part's rules alone, and a check runs for every five
  failing sessions.
- **The notices to tenants are not emails.** There is no mail before
  M4: the writer is U10's, which writes one line of the log saying that
  nothing was sent. Production refuses that writer.
- **When the provider is back, every waiting session is tried at
  once.** That is the story's word; it is a burst at a provider that
  has just recovered.
- **A held degraded mode** (the third part) hands every active session
  over after fifteen minutes (#227). That is what it is for; it is said
  here so that nobody is surprised.

## 2. What is stored (migration 0020; #184)

- `service_state`, one row: `state` (`normal`, `degraded`), `since`,
  `operator_hold`, and `counted_from`, the time from which failing
  sessions are counted. The application role may read it; the
  cross-tenant role may change it.
- The trigger's count is **read, not stored**: the sessions whose
  `provider_failed_at` (first part) is within the last 2 minutes and
  after `counted_from`. The cross-tenant role gets to read five columns
  of `sessions` for it and for the notices: `id`, `tenant_id`,
  `conversation_id`, `awaiting_retry_since`, `provider_failed_at`.
  Nothing a customer wrote.
- `tenants.degraded_told_at` and `tenants.recovery_owed`: when the
  tenant was last told that the service is degraded, and whether it is
  to be told of the recovery.

## 3. The health job

One job, `provider-health`, of no tenant. The queue gives a job to one
worker at a time, so several workers do not check twice (#188). It is
queued only when none is queued or running.

| # | Case | Result |
| --- | --- | --- |
| H1 | A turn failed at the provider, the state is `normal`, and 5 or more sessions failed within 2 minutes and since `counted_from` | The health job is queued, due now |
| H2 | The job runs in `normal`; the check succeeds | `counted_from` is set to now: the count starts again. The job ends |
| H3 | The job runs in `normal`; the check fails | The state becomes `degraded`, since now. Tenants are told (section 5). The job is put back for 30 seconds |
| H4 | The job runs in `degraded`; the check fails | Tenants not yet told are told. Put back for 30 seconds |
| H5 | The job runs in `degraded`, not held; the check succeeds | The state becomes `normal`, since now, and `counted_from` now. Every session still marked gets its retry timer set to now. Tenants owed it are told of the recovery. The job ends |
| H6 | The job runs in `degraded`, held by the operator | No check is made (it would decide nothing). Put back for 30 seconds |
| H7 | The check itself faults (the adapter throws) | The job is tried again by the queue, as any job is. If it dies, the operator's alert is raised as for any dead job, and H8 queues another |
| H8 | A turn finds the state `degraded` | The health job is queued if none is queued or running: degraded mode cannot be left without its check |

The check is the client's `health` operation, with the client's own
time limit. A timeout is a failed check.

## 4. A turn in degraded mode (US-C15, 7; order of checks, step 14)

Where the model is about to be called, after the first part's check F4
and the turn cap: the state is read. In `degraded`:

| # | Case | Result |
| --- | --- | --- |
| G1 | The batch holds a tap on the person button | Handed over with `requested`, as a failed call with a tap is |
| G2 | The oldest message that waits is 15 minutes old | Handed over with `provider-failure` (first part, F5) |
| G3 | Otherwise | No call. The turn is a failed turn (first part, F1 and F2): the mark, the fallback under the fifteen-minute rule, the two timers |

Everything before that place is unchanged: the emergency phrases, the
keywords, a session already handed over, the tenant's answering, the
rate pause, a batch that cannot be read, the tap alone. None of them
needs the model.

The retry timer still runs each minute in degraded mode and fails
again without a call: it costs one transaction, and it means a session
is not lost if H5's "every session" misses it. No trace is written, so
these turns do not count toward the session's cap. No `provider-failed`
line is written for them: the state's change is logged once
(`degraded-entered`, `degraded-ended`).

**Invariant P1 in degraded mode:** the deadline's timer and F4 do not
depend on the state, so a marked session is handed over at the
fifteenth minute as in `normal`.

## 5. The notices (US-C15, 6 and 8)

| # | Case | Result |
| --- | --- | --- |
| T1 | The state becomes `degraded`, or a check fails in it | Each tenant that has a marked session, and was not told in the last hour, is told: `degraded_told_at` is set, `recovery_owed` is set, and a notice job is queued for it |
| T2 | The state becomes `normal` | Each tenant with `recovery_owed` is told of the recovery; the flag is cleared |

The story tells tenants only when degraded mode begins. T1 also tells a
tenant whose first session is marked later in the same outage, within
30 seconds, and tells again after an hour: "at most once per tenant per
hour" allows both, and a tenant affected ten minutes in should not be
the only one not told.

A notice job calls the writer with `degraded` or `recovered` and the
tenant. The address is the tenant's `notification_email`, which the
writer of M4 will read; nothing reads it now.

## 6. What is not built

- The operator's command (third part). Until it exists nothing sets
  `operator_hold`.
- Mail. A page that shows the state.
- More than one provider: the state is the service's.

## 7. Documents

State machines, section 8; the glossary; the data model; architecture
("Timers"); traceability (US-C15); STATUS; README; #184, #188.

## 8. Tests

Each row of the three tables, through the worker with a scripted
adapter whose health is scripted too: four failing sessions queue no
check and the fifth does; a check that succeeds restarts the count; a
check that fails starts degraded mode; no call in degraded mode, with
the fallback once; the handover at the deadline in degraded mode; a tap;
recovery sets every marked session's retry; held mode is not ended by
the provider; tenants told once in an hour and of the recovery; the
health job queued once; a turn in degraded mode queues it when it is
missing.
