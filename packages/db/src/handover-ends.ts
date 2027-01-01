// What the two timers of a handover do when they run, and the pass that
// gives a handover a timer it lacks (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, L2, L3, L9 and L10).
//
// A timer decides nothing from its payload. It finds the conversation
// from the handover's contact, locks the contact and then the
// conversation as every act on a named handover does, reads the state
// again, and does nothing if the state has moved on.

import type { Database } from "./connect.ts";
import { poolOf } from "./connect.ts";
import {
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  expireHandover,
  HANDOVER_DETACHED_DAYS,
  queueExpiry,
  queueSessionEnd,
} from "./handover-timers.ts";
import { lockContactOf, lockConversation, openSession, stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

/** The handover's conversation, locked after its contact; undefined if the tenant has no such handover. */
async function locked(tx: Tx, handoverId: string): Promise<string | undefined> {
  // A handover's contact never changes, so its conversation is read unlocked.
  const of = await tx.query<{ id: string }>(
    `SELECT c.id FROM handovers h JOIN conversations c ON c.contact_id = h.contact_id
     WHERE h.id = $1`,
    [handoverId],
  );
  const conversationId = of.rows[0]?.id;
  if (conversationId === undefined) {
    return undefined;
  }
  await lockContactOf(tx, conversationId);
  if (!(await lockConversation(tx, conversationId))) {
    return undefined;
  }
  return conversationId;
}

/**
 * L2, when its job runs. `ended`: the session's 24 hours were up and it
 * was ended here, with everything a session's end does. `again`: the
 * session is still open and the handover still attached to it, so a new
 * job waits for its new 24 hours. `nothing`: the handover is no longer
 * attached to an open session, or is not this tenant's.
 */
export function endHandedOverSession(
  app: Database,
  tenantId: string,
  handoverId: string,
  now?: Date,
): Promise<"ended" | "again" | "nothing"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const conversationId = await locked(tx, handoverId);
    if (conversationId === undefined) {
      return "nothing";
    }
    const attached = async (): Promise<string | null> =>
      (
        await tx.query<{ session_id: string | null }>(
          "SELECT session_id FROM handovers WHERE id = $1 FOR UPDATE",
          [handoverId],
        )
      ).rows[0]?.session_id ?? null;
    const before = await attached();
    if (before === null) {
      return "nothing";
    }
    // The one place that decides whether a session is open, and ends one that is not.
    const open = await openSession(tx, conversationId, await stamp(tx, now));
    if (open === undefined) {
      return "ended";
    }
    if (open.id === before && (await attached()) === before) {
      await queueSessionEnd(tx, tenantId, handoverId);
      return "again";
    }
    return "nothing";
  });
}

/**
 * L3, when its job runs. `expired`: still detached, 14 days or more
 * since it last became so: closed unanswered as expired. `again`: still
 * detached and not yet due (the job ran early, or the handover was
 * attached and detached again): a new job for the right time.
 * `nothing`: anything else.
 */
export function expireDetachedHandover(
  app: Database,
  tenantId: string,
  handoverId: string,
  now?: Date,
): Promise<"expired" | "again" | "nothing"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    if ((await locked(tx, handoverId)) === undefined) {
      return "nothing";
    }
    const at = await stamp(tx, now);
    const found = await tx.query<{ due: boolean }>(
      `SELECT detached_at + $2::integer * interval '24 hours' <= $3::timestamptz AS due
       FROM handovers WHERE id = $1 AND state = 'detached' FOR UPDATE`,
      [handoverId, HANDOVER_DETACHED_DAYS, at],
    );
    const row = found.rows[0];
    if (row === undefined) {
      return "nothing";
    }
    if (!row.due) {
      await queueExpiry(tx, tenantId, handoverId);
      return "again";
    }
    await expireHandover(tx, tenantId, handoverId, at);
    return "expired";
  });
}

/** What a pass of L9 throws when part of it failed: the rest was done all the same. */
export const HANDOVER_TIMERS_INCOMPLETE = "handover-timers-incomplete";

/**
 * L9: gives its timer to each handover that lacks one: an attached
 * handover with no job of L2 waiting or running, a detached one with
 * none of L3. The tenants are listed by the cross-tenant role; each
 * tenant's handovers are read, and their jobs queued, by the application
 * role in that tenant's scope. Each handover's row is held while its job
 * is looked for and queued, so two workers doing this at once do not both
 * queue. A handover whose row somebody else holds is passed over: whoever
 * holds it is acting on it, and the next pass looks again. A tenant or a
 * handover that fails does not stop the others; when all have been
 * tried, the pass throws an error with the code
 * `handover-timers-incomplete` and the first failure as its cause.
 * Returns how many were queued.
 */
export async function queueMissingHandoverTimers(cross: Database, app: Database): Promise<number> {
  const tenants = await poolOf(cross).query<{ id: string }>("SELECT id FROM tenants ORDER BY id");
  let queued = 0;
  const failures: unknown[] = [];
  for (const { id: tenantId } of tenants.rows) {
    let open: string[] = [];
    try {
      open = await withTenant(poolOf(app), tenantId, async (tx) =>
        (
          await tx.query<{ id: string }>(
            `SELECT h.id FROM handovers h
             WHERE h.state IN ('waiting', 'in-progress', 'detached')
               AND NOT EXISTS (
                 SELECT 1 FROM jobs j
                 WHERE j.tenant_id = h.tenant_id AND j.subject_id = h.id
                   AND j.state IN ('queued', 'running')
                   AND j.type = CASE h.state WHEN 'detached' THEN $1 ELSE $2 END)
             ORDER BY h.id`,
            [EXPIRE_HANDOVER_JOB, END_HANDED_OVER_SESSION_JOB],
          )
        ).rows.map((row) => row.id),
      );
    } catch (error) {
      failures.push(error);
    }
    for (const handoverId of open) {
      try {
        queued += await queueMissingTimer(app, tenantId, handoverId);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length > 0) {
    throw Object.assign(new Error(HANDOVER_TIMERS_INCOMPLETE, { cause: failures[0] }), {
      code: HANDOVER_TIMERS_INCOMPLETE,
      failed: failures.length,
      queued,
    });
  }
  return queued;
}

/** One handover's part of the pass, in a transaction of its own. */
function queueMissingTimer(app: Database, tenantId: string, handoverId: string): Promise<number> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const row = (
      await tx.query<{ state: string }>(
        "SELECT state FROM handovers WHERE id = $1 FOR NO KEY UPDATE SKIP LOCKED",
        [handoverId],
      )
    ).rows[0];
    if (row === undefined) {
      return 0;
    }
    const type = row.state === "detached" ? EXPIRE_HANDOVER_JOB : END_HANDED_OVER_SESSION_JOB;
    const has = await tx.query(
      `SELECT 1 FROM jobs
       WHERE tenant_id = $1 AND type = $2 AND subject_id = $3
         AND state IN ('queued', 'running') LIMIT 1`,
      [tenantId, type, handoverId],
    );
    if (has.rows.length > 0) {
      return 0;
    }
    const done =
      row.state === "detached"
        ? await queueExpiry(tx, tenantId, handoverId)
        : await queueSessionEnd(tx, tenantId, handoverId);
    return done ? 1 : 0;
  });
}
