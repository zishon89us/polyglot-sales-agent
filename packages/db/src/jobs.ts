// The job queue (ADR 0004): jobs are rows, claimed with row locks that skip
// what another worker holds.
//
// Time: the database's clock is the only clock, read at each statement
// (not at the start of its transaction, which may be seconds old). Workers on different
// machines must agree on when a claim or a lease has run out, and they
// cannot if each compares against its own clock. Every function takes an
// optional `now`; leave it out in running code. Tests pass it, to step time
// without sleeping.
//
// A job is run at least once, not exactly once: a worker that is slow, not
// dead, may still be running a job when another worker takes it. What a job
// changes must therefore be safe to do twice.

import {
  errorCode,
  JOB_CLAIM_MS,
  JOB_HANDLER_TIMEOUT_MS,
  JOB_MAX_ATTEMPTS,
  JOB_MAX_DEFER_MS,
  JOB_TYPE,
  OPERATOR_ALERT_JOB,
  payloadProblems,
  retryDelayMs,
} from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";

/** Anything that runs a query: a `Tx` from `withTenant`, a client or a pool. */
export interface Queryable {
  // biome-ignore lint/suspicious/noExplicitAny: rows are narrowed where they are read
  query(text: string, values?: any[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

export interface NewJob {
  readonly type: string;
  /** Null for work that belongs to no tenant. The application role can only queue for its own tenant. */
  readonly tenantId: string | null;
  /** What the job is about, if it may have to be found again and cancelled. */
  readonly subjectId?: string;
  /** Identifiers only. */
  readonly payload?: Readonly<Record<string, string>>;
  /** When it is due. Left out: now, by the database's clock. */
  readonly runAt?: Date;
  /** Or: this long from now, by the database's clock. */
  readonly runInMs?: number;
}

export interface Job {
  readonly id: string;
  readonly type: string;
  readonly tenantId: string | null;
  readonly subjectId: string | null;
  readonly payload: Readonly<Record<string, string>>;
  /** How many times it has been claimed, this time included. */
  readonly attempts: number;
}

// `$n::timestamptz` is the caller's time in tests and null in running code.
const NOW = (n: number): string => `coalesce($${n}::timestamptz, clock_timestamp())`;
const MS = (n: number): string => `$${n}::double precision * interval '1 millisecond'`;

/**
 * Queues a job. Call it in the transaction that makes the job necessary, so
 * that both happen or neither (ADR 0004). A type that is not a plain name,
 * or a payload that holds anything but identifiers, is refused; the
 * database refuses the same, for a caller that does not come through here.
 */
export async function enqueueJob(db: Queryable, job: NewJob): Promise<void> {
  // One plain copy is checked and stored, so what is checked is what is stored.
  const payload: unknown = JSON.parse(JSON.stringify(job.payload ?? {}));
  const problems = payloadProblems(payload);
  if (!JOB_TYPE.test(job.type)) {
    problems.unshift("the type is not a plain lower-case name");
  }
  if (problems.length > 0) {
    throw new Error(`enqueueJob: ${problems.join("; ")}`);
  }
  await db.query(
    `INSERT INTO jobs (type, tenant_id, subject_id, payload, run_at)
     VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, clock_timestamp()) + ${MS(6)})`,
    [
      job.type,
      job.tenantId,
      job.subjectId ?? null,
      JSON.stringify(payload),
      job.runAt ?? null,
      job.runInMs ?? 0,
    ],
  );
}

/**
 * Cancels the queued jobs of one type about one subject, for a timer whose
 * state has moved on. A job that is already running is not stopped; a timer
 * job re-reads the state when it runs (architecture, "Timers"). Returns how
 * many were cancelled.
 */
export async function cancelJobs(
  db: Queryable,
  job: { readonly type: string; readonly tenantId: string; readonly subjectId: string },
): Promise<number> {
  const result = await db.query(
    `DELETE FROM jobs
     WHERE tenant_id = $1 AND type = $2 AND subject_id = $3 AND state = 'queued'`,
    [job.tenantId, job.type, job.subjectId],
  );
  return result.rowCount ?? 0;
}

/**
 * Replaces a timer: cancels the queued jobs of this type about this subject
 * and queues the new one. In one transaction with the change that moves the
 * timer. Two replacements at the same moment can leave two jobs, which is
 * harmless for a timer, since it re-reads the state when it runs.
 */
export async function replaceJob(
  db: Queryable,
  job: NewJob & { readonly tenantId: string; readonly subjectId: string },
): Promise<void> {
  await cancelJobs(db, job);
  await enqueueJob(db, job);
}

// A job whose worker died is still `running` when its claim runs out. If it
// has run as often as it may, it is dead and an alert is queued; otherwise
// it can be claimed again. A dead alert raises no alert of its own.
const CLAIM = `
  WITH lost AS (
    UPDATE jobs SET state = 'dead', locked_until = NULL, last_error = 'worker-lost'
    WHERE state = 'running' AND locked_until <= ${NOW(1)} AND attempts >= $2
    RETURNING id, type
  ), alerts AS (
    INSERT INTO jobs (type, payload, run_at)
    SELECT $4, jsonb_build_object('jobId', id), ${NOW(1)} FROM lost WHERE type <> $4
  ), next AS (
    SELECT id FROM jobs
    WHERE (state = 'queued' AND run_at <= ${NOW(1)})
       OR (state = 'running' AND locked_until <= ${NOW(1)} AND attempts < $2)
    ORDER BY run_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE jobs SET state = 'running', locked_until = ${NOW(1)} + ${MS(3)}, attempts = attempts + 1
  FROM next WHERE jobs.id = next.id
  RETURNING jobs.id, jobs.type, jobs.tenant_id, jobs.subject_id, jobs.payload, jobs.attempts`;

/**
 * Claims the due job that has waited longest, or returns undefined when
 * none is due. Two workers never get the same job at the same time. Run as
 * the cross-tenant role.
 */
export async function claimJob(db: Queryable, now?: Date): Promise<Job | undefined> {
  const result = await db.query(CLAIM, [
    now ?? null,
    JOB_MAX_ATTEMPTS,
    JOB_CLAIM_MS,
    OPERATOR_ALERT_JOB,
  ]);
  const row = result.rows[0];
  return row === undefined
    ? undefined
    : {
        id: row.id,
        type: row.type,
        tenantId: row.tenant_id,
        subjectId: row.subject_id,
        payload: row.payload,
        attempts: row.attempts,
      };
}

/**
 * Removes a finished job. Returns false, and removes nothing, if the job is
 * no longer this worker's: its claim ran out and another worker took it.
 */
export async function completeJob(db: Queryable, job: Job): Promise<boolean> {
  const result = await db.query(
    "DELETE FROM jobs WHERE id = $1 AND state = 'running' AND attempts = $2",
    [job.id, job.attempts],
  );
  return result.rowCount === 1;
}

/**
 * Puts a claimed job back without counting the run, to be tried again after
 * a wait: for a job that found its conversation held by another worker
 * (ADR 0004: "leaves the job for later"). Returns false if the job is no
 * longer this worker's.
 */
export async function deferJob(
  db: Queryable,
  job: Job,
  waitMs: number,
  now?: Date,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE jobs SET state = 'queued', locked_until = NULL, attempts = attempts - 1,
            run_at = ${NOW(3)} + ${MS(4)}
     WHERE id = $1 AND state = 'running' AND attempts = $2`,
    [job.id, job.attempts, now ?? null, waitMs],
  );
  return result.rowCount === 1;
}

/**
 * Records a failed run. The job is queued again after the wait of NFR-R5,
 * or, after its last run or a failure the handler marked `final`, becomes
 * dead and an operator alert is queued in the same statement. Only a short code of the error is stored. Returns
 * what happened, or "not-held" if the job is no longer this worker's.
 */
export async function failJob(
  db: Queryable,
  job: Job,
  error: unknown,
  now?: Date,
): Promise<"retry" | "dead" | "not-held"> {
  // A handler that knows another run cannot help says so, and the job is
  // dead now, with its alert, not after the runs it has left.
  // Read as carefully as the error's code is: an error may be anything.
  let final = false;
  try {
    final = (error as { final?: unknown } | null)?.final === true;
  } catch {
    // A getter or a proxy that throws: an ordinary failure.
  }
  const wait = final ? undefined : retryDelayMs(job.attempts);
  const result = await db.query(
    `WITH failed AS (
       UPDATE jobs SET state = $3, locked_until = NULL, last_error = $4,
              run_at = CASE WHEN $3 = 'dead' THEN run_at ELSE ${NOW(5)} + ${MS(6)} END
       WHERE id = $1 AND state = 'running' AND attempts = $2
       RETURNING id, type, state
     ), alerts AS (
       INSERT INTO jobs (type, payload, run_at)
       SELECT $7, jsonb_build_object('jobId', id), ${NOW(5)} FROM failed
       WHERE state = 'dead' AND type <> $7
     )
     SELECT state FROM failed`,
    [
      job.id,
      job.attempts,
      wait === undefined ? "dead" : "queued",
      errorCode(error),
      now ?? null,
      wait ?? 0,
      OPERATOR_ALERT_JOB,
    ],
  );
  const state = result.rows[0]?.state;
  return state === undefined ? "not-held" : state === "dead" ? "dead" : "retry";
}

/**
 * What a worker does with a job of one type. Throwing means the run failed.
 * Returning `{ deferMs }`, from 0 to an hour, puts the job back without
 * counting the run; nothing limits how often, so a handler that defers for
 * ever is never dead. Any other result fails the run. The
 * signal aborts when the run has taken too long; a handler should pass it
 * to whatever it waits on.
 */
export type JobHandler = (
  job: Job,
  signal: AbortSignal,
  // biome-ignore lint/suspicious/noConfusingVoidType: a handler that returns nothing is the usual case
) => Promise<void | { deferMs: number }>;

export type RunOutcome =
  | { readonly ran: false }
  | {
      readonly ran: true;
      readonly job: Job;
      readonly result: "done" | "deferred" | "retry" | "dead" | "not-held";
    };

export interface RunOptions {
  /** For tests: the time to use in place of the database's clock. Read again after the handler. */
  readonly clock?: () => Date;
  /** How long a handler may run. Default: a minute less than the claim. */
  readonly timeoutMs?: number;
}

/**
 * Claims one due job, runs its handler and records the result. A job of a
 * type with no handler is failed like any other, so it ends dead with an
 * alert and is not lost. A handler that takes too long is failed with the
 * code `handler-timeout`; it may still be running, which is one more reason
 * a job must be safe to run twice.
 */
export async function runNextJob(
  db: Queryable,
  handlers: Readonly<Record<string, JobHandler>>,
  options: RunOptions = {},
): Promise<RunOutcome> {
  const job = await claimJob(db, options.clock?.());
  if (job === undefined) {
    return { ran: false };
  }
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Not `handlers[type]`: that would find what the object inherits.
    const handler = Object.hasOwn(handlers, job.type) ? handlers[job.type] : undefined;
    if (handler === undefined) {
      throw Object.assign(new Error("no handler"), { code: "no-handler" });
    }
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(Object.assign(new Error("timeout"), { code: "handler-timeout" }));
      }, options.timeoutMs ?? JOB_HANDLER_TIMEOUT_MS);
    });
    const wish: unknown = await Promise.race([handler(job, abort.signal), late]);
    if (wish === undefined) {
      return { ran: true, job, result: (await completeJob(db, job)) ? "done" : "not-held" };
    }
    // Anything else must be a wait the queue can keep: a whole run is not
    // lost to a handler that returned the wrong thing.
    const wait = (wish as { deferMs?: unknown } | null)?.deferMs;
    if (typeof wait !== "number" || !(wait >= 0 && wait <= JOB_MAX_DEFER_MS)) {
      throw Object.assign(new Error("bad result"), { code: "bad-handler-result" });
    }
    const deferred = await deferJob(db, job, wait, options.clock?.());
    return { ran: true, job, result: deferred ? "deferred" : "not-held" };
  } catch (error) {
    return { ran: true, job, result: await failJob(db, job, error, options.clock?.()) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What an alert to the operator is about, for whoever tells them: the
 * identifiers and codes to look it up by. The rows an alert points at
 * hold no tenant's name, no message and no number, and neither does this.
 */
export type AlertSubject =
  | {
      readonly kind: "dead-job";
      readonly jobId: string;
      readonly type?: string;
      readonly lastError?: string;
    }
  | {
      readonly kind: "unparsed-event";
      readonly eventId: string;
      readonly channel?: string;
      readonly errorCode?: string;
    }
  /** The channel refused a tenant's credentials (design note m4-u9, K20). */
  | { readonly kind: "channel-unverified"; readonly tenantId: string }
  /** A tenant entered working credentials for a number another tenant holds. */
  | { readonly kind: "number-held"; readonly tenantId: string }
  /** The daily check could not tell for six checks in a row or more (K24). */
  | { readonly kind: "channel-unreachable"; readonly tenantId: string }
  /** The daily check met a stored value this deployment cannot read (K25). */
  | { readonly kind: "credentials-unreadable"; readonly tenantId: string }
  | { readonly kind: "unknown" };

const ALERT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads what an alert's job points at. Run as the cross-tenant role: an alert belongs to no tenant. */
export async function alertSubject(db: Database, job: Job): Promise<AlertSubject> {
  const payload = (job.payload ?? {}) as {
    jobId?: unknown;
    unparsedEventId?: unknown;
    unverifiedTenantId?: unknown;
    numberHeldTenantId?: unknown;
    unreachableTenantId?: unknown;
    unreadableTenantId?: unknown;
  };
  if (typeof payload.jobId === "string" && ALERT_ID.test(payload.jobId)) {
    const found = await poolOf(db).query<{ type: string; last_error: string | null }>(
      "SELECT type, last_error FROM jobs WHERE id = $1",
      [payload.jobId],
    );
    const row = found.rows[0];
    return {
      kind: "dead-job",
      jobId: payload.jobId,
      ...(row === undefined ? {} : { type: row.type }),
      ...(row?.last_error == null ? {} : { lastError: row.last_error }),
    };
  }
  if (typeof payload.unparsedEventId === "string" && ALERT_ID.test(payload.unparsedEventId)) {
    const found = await poolOf(db).query<{ channel: string; error_code: string }>(
      "SELECT channel, error_code FROM unparsed_events WHERE id = $1",
      [payload.unparsedEventId],
    );
    const row = found.rows[0];
    return {
      kind: "unparsed-event",
      eventId: payload.unparsedEventId,
      ...(row === undefined ? {} : { channel: row.channel, errorCode: row.error_code }),
    };
  }
  // The two about a tenant's channel are described from the payload alone:
  // nothing of an account is read here, and this role could read no credentials.
  if (typeof payload.unverifiedTenantId === "string" && ALERT_ID.test(payload.unverifiedTenantId)) {
    return { kind: "channel-unverified", tenantId: payload.unverifiedTenantId };
  }
  if (typeof payload.numberHeldTenantId === "string" && ALERT_ID.test(payload.numberHeldTenantId)) {
    return { kind: "number-held", tenantId: payload.numberHeldTenantId };
  }
  if (
    typeof payload.unreachableTenantId === "string" &&
    ALERT_ID.test(payload.unreachableTenantId)
  ) {
    return { kind: "channel-unreachable", tenantId: payload.unreachableTenantId };
  }
  if (typeof payload.unreadableTenantId === "string" && ALERT_ID.test(payload.unreadableTenantId)) {
    return { kind: "credentials-unreadable", tenantId: payload.unreadableTenantId };
  }
  return { kind: "unknown" };
}

/** The key of an alert's payload for each thing about a tenant's channel an alert is raised for. */
const CHANNEL_ALERT_KEY = {
  "channel-unverified": "unverifiedTenantId",
  "number-held": "numberHeldTenantId",
  "channel-unreachable": "unreachableTenantId",
  "credentials-unreadable": "unreadableTenantId",
} as const;

/**
 * Queues an alert about a tenant's channel (design note m4-u9, K19 and
 * K20). Run as the cross-tenant role, which alone may queue an alert:
 * the handler of the tenant's own notice calls it. The alert names the
 * tenant by its identifier and holds nothing else.
 */
export async function raiseChannelAlert(
  db: Database,
  kind: keyof typeof CHANNEL_ALERT_KEY,
  tenantId: string,
): Promise<void> {
  if (!ALERT_ID.test(tenantId)) {
    throw new Error("raiseChannelAlert: the tenant is not named by an identifier");
  }
  await poolOf(db).query(
    `INSERT INTO jobs (type, payload, run_at)
     VALUES ($1, jsonb_build_object($2::text, $3::text), clock_timestamp())`,
    [OPERATOR_ALERT_JOB, CHANNEL_ALERT_KEY[kind], tenantId],
  );
}

/** How many jobs are dead, and how many of those are alerts nobody received. */
export async function deadJobs(db: Queryable): Promise<{ dead: number; deadAlerts: number }> {
  const result = await db.query(
    `SELECT count(*)::int AS dead, count(*) FILTER (WHERE type = $1)::int AS alerts
     FROM jobs WHERE state = 'dead'`,
    [OPERATOR_ALERT_JOB],
  );
  return { dead: result.rows[0]?.dead ?? 0, deadAlerts: result.rows[0]?.alerts ?? 0 };
}
