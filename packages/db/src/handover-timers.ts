// The two timers that make a handover end when nobody acts (M4 unit U12;
// design note docs/design/notes/m4-u12-handover-ends.md, L2, L3, L9 and
// L10; invariant H2). Here: the jobs' names and how each is queued. What
// a job does when it runs is in `handover-ends.ts`.
//
// A timer's moment is computed by the database from the stored time and
// rounded up to the millisecond a job's time has, so a job is never due
// before the moment it is for. No timer is ever cancelled for a state
// that moved on: the job reads the state again when it runs.

import { SESSION_INACTIVITY_MS } from "@polyglot-sales-agent/core";
import { replaceJob } from "./jobs.ts";
import type { Tx } from "./tenant.ts";

/** Ends a handed-over session whose last message is 24 hours old. Its subject is the handover. */
export const END_HANDED_OVER_SESSION_JOB = "end-handed-over-session";
/** Closes a handover that has been detached for 14 days. Its subject is the handover. */
export const EXPIRE_HANDOVER_JOB = "expire-handover";
/** After this long with nobody acting, a detached handover is closed. */
export const HANDOVER_DETACHED_DAYS = 14;

// No time, no job: a time the database could not work out is never read as the year 1970.
const ms = (value: string | null | undefined): Date | undefined =>
  value === undefined || value === null ? undefined : new Date(Number(value));

/**
 * L2: the job that will end the session this handover is attached to,
 * due when the session's last message is 24 hours old. Replaces the
 * handover's queued job of this type. Does nothing for a handover that
 * is attached to no session. A caller that changes the handover holds
 * the conversation's lock; the hourly pass holds the handover's row
 * only, and a time it read a moment too early makes a job that runs
 * early and queues itself again.
 */
export async function queueSessionEnd(
  tx: Tx,
  tenantId: string,
  handoverId: string,
): Promise<boolean> {
  const due = await tx.query<{ ms: string | null }>(
    `SELECT ceil(extract(epoch FROM s.last_message_at
                         + ${SESSION_INACTIVITY_MS} * interval '1 millisecond') * 1000)::text AS ms
     FROM handovers h JOIN sessions s ON s.id = h.session_id
     WHERE h.id = $1 AND s.ended_at IS NULL`,
    [handoverId],
  );
  const runAt = ms(due.rows[0]?.ms);
  if (runAt === undefined) {
    return false;
  }
  await replaceJob(tx, {
    type: END_HANDED_OVER_SESSION_JOB,
    tenantId,
    subjectId: handoverId,
    payload: { handoverId },
    runAt,
  });
  return true;
}

/**
 * L3: the job that will close this handover as expired, due 14 days
 * after the moment it became detached, which may be in the past when
 * this is called: the job is then due at once. Replaces the handover's
 * queued job of this type. Does nothing for a handover that is not
 * detached.
 */
export async function queueExpiry(tx: Tx, tenantId: string, handoverId: string): Promise<boolean> {
  const due = await tx.query<{ ms: string | null }>(
    `SELECT ceil(extract(epoch FROM detached_at + $2::integer * interval '24 hours') * 1000)::text AS ms
     FROM handovers WHERE id = $1 AND state = 'detached'`,
    [handoverId, HANDOVER_DETACHED_DAYS],
  );
  const runAt = ms(due.rows[0]?.ms);
  if (runAt === undefined) {
    return false;
  }
  await replaceJob(tx, {
    type: EXPIRE_HANDOVER_JOB,
    tenantId,
    subjectId: handoverId,
    payload: { handoverId },
    runAt,
  });
  return true;
}

/**
 * Closes a detached handover as expired, at `at`, with one audit entry
 * that has no actor (L3, L8). The one place that does, whichever path
 * found it: the timer, or a trigger or a takeover that came first. The
 * caller holds the handover's row and has seen that it is due. Answers
 * whether it closed one: no row closed, no entry written.
 */
export async function expireHandover(
  tx: Tx,
  tenantId: string,
  handoverId: string,
  at: string,
): Promise<boolean> {
  const closed = await tx.query(
    `UPDATE handovers SET state = 'closed-unanswered', closed_reason = 'expired',
                          ended_at = $2::timestamptz
     WHERE id = $1 AND state = 'detached'`,
    [handoverId, at],
  );
  if (closed.rowCount !== 1) {
    return false;
  }
  await tx.query(
    `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details, created_at)
     VALUES ($1, 'handover.expired', 'handover', $2, NULL, '{}'::jsonb, $3::timestamptz)`,
    [tenantId, handoverId, at],
  );
  return true;
}
