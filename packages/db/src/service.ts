// The state of the whole service: `normal`, or `degraded` when the
// model's provider is taken to be down (US-C15, 6 to 8; state machines,
// section 8; design note M3 U15b). The cross-tenant role's work; a turn,
// as the application role, can only ask whether the service is degraded.

import {
  DEGRADED_NOTICE_HOURS,
  PROVIDER_DEGRADED_SESSIONS,
  PROVIDER_HEALTH_EVERY_MS,
} from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";
import type { Queryable } from "./jobs.ts";
import { DEGRADED_LOCK } from "./lease.ts";
import { RETRY_TURN_JOB } from "./outbound.ts";

/** The job that checks the provider every 30 seconds while the service is degraded. */
export const PROVIDER_HEALTH_JOB = "provider-health";
/** The jobs that take a notice to a tenant: the type says which. */
export const NOTIFY_TENANT_DEGRADED_JOB = "notify-tenant-degraded";
export const NOTIFY_TENANT_RECOVERED_JOB = "notify-tenant-recovered";

const NOW = (n: number) => `coalesce($${n}::timestamptz, clock_timestamp())`;

// A session that is marked and has not been ended: one whose mark was
// left behind when it ended is not counted, told of or tried again.
const MARKED = "s.awaiting_retry_since IS NOT NULL AND s.ended_at IS NULL";

// The sessions counted toward a health check: marked, and failed since
// the count last began.
const FAILING = `
  SELECT count(*)::int FROM sessions s, service_state v
  WHERE ${MARKED} AND s.provider_failed_at > v.counted_from`;

export interface ServiceState {
  readonly state: "normal" | "degraded";
  readonly held: boolean;
}

/** The state now. The cross-tenant role's to ask. */
export async function serviceState(db: Database): Promise<ServiceState> {
  const read = await poolOf(db).query<ServiceState>(
    "SELECT state, operator_hold AS held FROM service_state",
  );
  const row = read.rows[0];
  if (row === undefined) {
    throw new Error("the service has no state: the migrations have not run");
  }
  return row;
}

/** Whether the service is degraded. Either role may ask (a function answers the application role). */
export async function serviceDegraded(db: Database): Promise<boolean> {
  const read = await poolOf(db).query<{ degraded: boolean }>(
    "SELECT service_degraded() AS degraded",
  );
  return read.rows[0]?.degraded === true;
}

/** How many sessions count toward a health check now; 0 when the service is degraded already. */
export async function failingSessions(cross: Database): Promise<number> {
  const read = await poolOf(cross).query<{ n: number }>(
    `SELECT CASE WHEN (SELECT state FROM service_state) = 'normal' THEN (${FAILING}) ELSE 0 END AS n`,
  );
  return read.rows[0]?.n ?? 0;
}

// Tenants with a marked session that were not told in the last hour
// are told: the time is kept, the recovery is owed, a job is queued.
async function tellDegraded(tx: Queryable, at: string): Promise<void> {
  await tx.query(
    `WITH told AS (
       UPDATE tenants t SET degraded_told_at = $1::timestamptz, recovery_owed = true
       WHERE (t.degraded_told_at IS NULL
              OR t.degraded_told_at + $2::integer * interval '1 hour' <= $1::timestamptz)
         AND EXISTS (SELECT 1 FROM sessions s WHERE s.tenant_id = t.id AND ${MARKED})
       RETURNING t.id)
     INSERT INTO jobs (type, tenant_id, payload, run_at)
     SELECT $3, id, '{}'::jsonb, $1::timestamptz FROM told`,
    [at, DEGRADED_NOTICE_HOURS, NOTIFY_TENANT_DEGRADED_JOB],
  );
}

export type HealthChange =
  /** Nothing changed: the state was no longer what the check was made for, or the count no longer stands. */
  | "none"
  /** The check succeeded in `normal`: the count starts again. */
  | "counted-again"
  /** The service is now degraded. */
  | "entered"
  /** Still degraded: the check failed, or the operator holds the state. */
  | "still"
  /** The service is `normal` again. */
  | "left";

/**
 * What a health check changes (the note, H2 to H6), in one transaction
 * that locks the state and reads it again: `from` is the state the check
 * was made for, and nothing is done if it is no longer that.
 */
export async function afterHealthCheck(
  cross: Database,
  given: { readonly from: "normal" | "degraded"; readonly ok: boolean; readonly now?: Date },
): Promise<HealthChange> {
  const client = await poolOf(cross).connect();
  try {
    await client.query("BEGIN");
    if (given.from === "degraded" && given.ok) {
      await client.query("SELECT pg_advisory_xact_lock($1)", [DEGRADED_LOCK]);
    }
    const read = await client.query<{ state: string; held: boolean; at: string }>(
      `SELECT v.state, v.operator_hold AS held, ${NOW(1)}::text AS at
       FROM service_state v FOR UPDATE OF v`,
      [given.now ?? null],
    );
    const row = read.rows[0];
    // Counted in a statement of its own, after the lock: a statement that
    // waited for the lock would still count as things stood before it.
    const failing = (await client.query<{ n: number }>(`SELECT (${FAILING}) AS n`)).rows[0]?.n ?? 0;
    let change: HealthChange = "none";
    if (row !== undefined && row.state === given.from) {
      if (given.from === "normal" && given.ok) {
        await client.query("UPDATE service_state SET counted_from = $1::timestamptz", [row.at]);
        change = "counted-again";
      } else if (given.from === "normal") {
        if (failing >= PROVIDER_DEGRADED_SESSIONS) {
          await client.query(
            "UPDATE service_state SET state = 'degraded', since = $1::timestamptz",
            [row.at],
          );
          await tellDegraded(client, row.at);
          await client.query(
            `INSERT INTO jobs (type, payload, run_at)
             VALUES ($1, '{}'::jsonb, $2::timestamptz + $3::integer * interval '1 millisecond')
             ON CONFLICT DO NOTHING`,
            [PROVIDER_HEALTH_JOB, row.at, PROVIDER_HEALTH_EVERY_MS],
          );
          change = "entered";
        }
      } else if (row.held || !given.ok) {
        await tellDegraded(client, row.at);
        change = "still";
      } else {
        await client.query(
          `UPDATE service_state
           SET state = 'normal', since = $1::timestamptz, counted_from = $1::timestamptz`,
          [row.at],
        );
        // Every session that is marked is tried now: its retry timer is
        // replaced. One past its deadline is handed over by that turn.
        await client.query(
          `DELETE FROM jobs j USING sessions s
           WHERE ${MARKED} AND j.type = $1 AND j.state = 'queued'
             AND j.tenant_id = s.tenant_id AND j.subject_id = s.conversation_id`,
          [RETRY_TURN_JOB],
        );
        await client.query(
          `INSERT INTO jobs (type, tenant_id, subject_id, payload, run_at)
           SELECT $1, s.tenant_id, s.conversation_id,
                  jsonb_build_object('conversationId', s.conversation_id), $2::timestamptz
           FROM sessions s WHERE ${MARKED}`,
          [RETRY_TURN_JOB, row.at],
        );
        await client.query(
          `WITH owed AS (
             UPDATE tenants SET recovery_owed = false WHERE recovery_owed RETURNING id)
           INSERT INTO jobs (type, tenant_id, payload, run_at)
           SELECT $1, id, '{}'::jsonb, $2::timestamptz FROM owed`,
          [NOTIFY_TENANT_RECOVERED_JOB, row.at],
        );
        change = "left";
      }
    }
    await client.query("COMMIT");
    return change;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Queues the health job if the service is degraded and none is queued
 * or running: degraded mode is never left without its check. Called
 * with the worker's heartbeat, so it needs no customer to write.
 */
export async function ensureHealthJob(db: Queryable): Promise<void> {
  await db.query(
    `INSERT INTO jobs (type, payload, run_at)
     SELECT $1, '{}'::jsonb, clock_timestamp() WHERE EXISTS (SELECT 1 FROM service_state WHERE state = 'degraded')
     ON CONFLICT DO NOTHING`,
    [PROVIDER_HEALTH_JOB],
  );
}
