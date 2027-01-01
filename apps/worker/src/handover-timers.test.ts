// The worker's side of a handover's two timers (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, L9 and L10): a job that does
// not name a handover is refused for good, and the pass that gives a
// handover a missing timer runs at once and then at its interval, one
// pass at a time; and, against a real database, each of the two jobs
// reaches its own act when the worker claims it. Every case of what a
// job does to a handover is tested where it is written
// (`packages/db/test/handover-timers.test.ts`).

import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  type Job,
  queueMissingHandoverTimers,
  runNextJob,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { HANDOVER_TIMERS_EVERY_MS, handoverTimerHandlers, repeatedly } from "./handover-timers.ts";

afterEach(() => {
  vi.useRealTimers();
});

const TENANT = "0190c1a0-0000-7000-8000-000000000001";
const HANDOVER = "0190c1a0-0000-7000-8000-000000000002";
const job = (type: string, tenantId: string | null, payload: Record<string, string>): Job => ({
  id: "0190c1a0-0000-7000-8000-000000000003",
  type,
  tenantId,
  subjectId: payload["handoverId"] ?? null,
  payload,
  attempts: 1,
});

describe("the handlers", () => {
  /** A database that fails if it is ever asked: a job that names nothing must not reach one. */
  const never = new Proxy({}, { get: () => () => Promise.reject(new Error("asked")) }) as Database;
  const signal = new AbortController().signal;

  test("there is one for each of the two jobs, and no other", () => {
    expect(Object.keys(handoverTimerHandlers(never)).sort()).toEqual(
      [END_HANDED_OVER_SESSION_JOB, EXPIRE_HANDOVER_JOB].sort(),
    );
  });

  test.each([END_HANDED_OVER_SESSION_JOB, EXPIRE_HANDOVER_JOB])(
    "%s: a job with no tenant, no handover, or a handover that is not an identifier is failed for good, before the database is asked",
    async (type) => {
      const handler = handoverTimerHandlers(never)[type];
      for (const bad of [
        job(type, null, { handoverId: HANDOVER }),
        job(type, TENANT, {}),
        job(type, TENANT, { handoverId: "" }),
        job(type, TENANT, { handoverId: "1; DROP TABLE handovers" }),
        job(type, TENANT, { conversationId: HANDOVER }),
      ]) {
        await expect(handler?.(bad, signal)).rejects.toMatchObject({
          code: "timer-not-named",
          final: true,
        });
      }
    },
  );
});

describe("the pass that gives a handover a missing timer (L9)", () => {
  test("runs at once without being waited for, then at each interval, and stops when the worker does", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    let runs = 0;
    const settled = repeatedly(
      async () => {
        runs += 1;
      },
      () => undefined,
      stop.signal,
    );
    expect(runs).toBe(1);
    await settled();
    expect(HANDOVER_TIMERS_EVERY_MS).toBe(60 * 60_000);
    await vi.advanceTimersByTimeAsync(HANDOVER_TIMERS_EVERY_MS - 1);
    expect(runs).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toBe(2);
    await vi.advanceTimersByTimeAsync(2 * HANDOVER_TIMERS_EVERY_MS);
    expect(runs).toBe(4);
    stop.abort();
    await vi.advanceTimersByTimeAsync(5 * HANDOVER_TIMERS_EVERY_MS);
    expect(runs).toBe(4);
  });

  test("a pass that fails is reported and tried again at the next time; a reporter that throws changes nothing", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    const failures: unknown[] = [];
    let runs = 0;
    const settled = repeatedly(
      async () => {
        runs += 1;
        if (runs < 3) {
          throw new Error(`failure ${runs}`);
        }
      },
      (error) => {
        failures.push((error as Error).message);
        throw new Error("the reporter failed");
      },
      stop.signal,
      1_000,
    );
    await settled();
    expect(failures).toEqual(["failure 1"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(failures).toEqual(["failure 1", "failure 2"]);
    expect(runs).toBe(3);
    stop.abort();
  });

  test("one pass at a time: a time that comes while a pass still runs starts no second one, and a stopping worker can wait for the pass that runs", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    let running = 0;
    let most = 0;
    let runs = 0;
    const settled = repeatedly(
      async () => {
        runs += 1;
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 3_500));
        running -= 1;
      },
      () => undefined,
      stop.signal,
      1_000,
    );
    await vi.advanceTimersByTimeAsync(3_000);
    expect(runs).toBe(1);
    stop.abort();
    let waited = false;
    const waiting = settled().then(() => {
      waited = true;
    });
    await vi.advanceTimersByTimeAsync(400);
    expect(waited).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await waiting;
    expect(waited).toBe(true);
    expect(most).toBe(1);
    // With nothing running, there is nothing to wait for.
    await settled();
    expect(runs).toBe(1);
  });

  test("a worker already stopping when the first pass ends starts no interval", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    let runs = 0;
    await repeatedly(
      async () => {
        runs += 1;
        stop.abort();
      },
      () => undefined,
      stop.signal,
      1_000,
    )();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runs).toBe(1);
  });
});

describe("a claimed job reaches its own act (L2, L3), against a database", () => {
  let database: TestDatabase;
  let pool: pg.Pool;
  let workerPool: pg.Pool;
  let app: Database;
  let cross: Database;
  let administrator: pg.Client;
  let seeded: SeededTenant;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
    workerPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
    app = adopt(APP_ROLE, pool);
    cross = adopt(CROSS_ROLE, workerPool);
    administrator = await database.administrator();
    const seeding = await database.client(CROSS_ROLE);
    seeded = await seedTenant(seeding, pool, "timers", "+15550134");
    await seeding.end();
  }, 30_000);
  afterAll(async () => {
    await pool.end();
    await workerPool.end();
    await database.drop();
  });

  const handover = async () =>
    (
      await administrator.query<{ state: string; reason: string | null; attached: boolean }>(
        "SELECT state, closed_reason AS reason, session_id IS NOT NULL AS attached FROM handovers",
      )
    ).rows[0];
  const queued = async () =>
    (
      await administrator.query<{ type: string }>(
        "SELECT type FROM jobs WHERE state = 'queued' ORDER BY type",
      )
    ).rows.map((row) => row.type);
  /** Runs the one job of the type, as if its time had come. */
  async function run(type: string, using: Database = app): Promise<string | undefined> {
    await administrator.query(
      `UPDATE jobs SET run_at = CASE WHEN type = $1 THEN clock_timestamp()
                                     ELSE clock_timestamp() + interval '900 days' END
       WHERE state = 'queued'`,
      [type],
    );
    const ran = (await runNextJob(workerPool, handoverTimerHandlers(using))) as {
      ran: boolean;
      result?: string;
      job?: { type: string };
    };
    // The job that ran is the one asked for.
    expect(ran.ran ? ran.job?.type : type).toBe(type);
    return ran.ran ? ran.result : "none";
  }

  test("waiting, then detached by the first job at the session's 24 hours, then closed as expired by the second at 14 days; and neither job does the other's work", async () => {
    // The seeded tenant has a handover attached to its open session, with no timer: the pass gives it one.
    expect(await queueMissingHandoverTimers(cross, app)).toBe(1);
    expect(await queued()).toEqual([END_HANDED_OVER_SESSION_JOB]);

    const id = (await administrator.query<{ id: string }>("SELECT id FROM handovers")).rows[0]?.id;

    // The session's end, run before its time: nothing ends, and it waits again.
    expect(await run(END_HANDED_OVER_SESSION_JOB)).toBe("done");
    expect(await handover()).toEqual({ state: "waiting", reason: null, attached: true });
    expect(await queued()).toEqual([END_HANDED_OVER_SESSION_JOB]);

    // 25 hours of silence: the first job ends the session, and the handover has its expiry.
    await administrator.query(
      `UPDATE sessions SET started_at = started_at - interval '25 hours',
                           last_message_at = last_message_at - interval '25 hours'`,
    );
    // An expiry for a handover that is attached changes nothing, though its session is due to
    // end: that is the other job's to do.
    await administrator.query(
      `INSERT INTO jobs (type, tenant_id, subject_id, payload, run_at)
       VALUES ($1, $2, $3::uuid, jsonb_build_object('handoverId', $3::text), clock_timestamp())`,
      [EXPIRE_HANDOVER_JOB, seeded.tenantId, id],
    );
    expect(await run(EXPIRE_HANDOVER_JOB)).toBe("done");
    expect(await handover()).toEqual({ state: "waiting", reason: null, attached: true });
    expect(await queued()).toEqual([END_HANDED_OVER_SESSION_JOB]);
    expect(await run(END_HANDED_OVER_SESSION_JOB)).toBe("done");
    expect(await handover()).toEqual({ state: "detached", reason: null, attached: false });
    expect(await queued()).toEqual([EXPIRE_HANDOVER_JOB]);

    // 15 days detached: the second job closes it.
    await administrator.query(
      "UPDATE handovers SET detached_at = detached_at - interval '15 days'",
    );
    // A session's end for a handover that is detached changes nothing, though it is due to expire:
    // that is the other job's to do.
    await administrator.query(
      `INSERT INTO jobs (type, tenant_id, subject_id, payload, run_at)
       VALUES ($1, $2, $3::uuid, jsonb_build_object('handoverId', $3::text), clock_timestamp())`,
      [END_HANDED_OVER_SESSION_JOB, seeded.tenantId, id],
    );
    expect(await run(END_HANDED_OVER_SESSION_JOB)).toBe("done");
    expect(await handover()).toEqual({ state: "detached", reason: null, attached: false });
    expect(
      (await administrator.query("SELECT 1 FROM audit_log WHERE action = 'handover.expired'"))
        .rowCount,
    ).toBe(0);
    expect(await run(EXPIRE_HANDOVER_JOB)).toBe("done");
    expect(await handover()).toEqual({
      state: "closed-unanswered",
      reason: "expired",
      attached: false,
    });
    expect(await queued()).toEqual([]);
    expect(
      (
        await administrator.query(
          "SELECT 1 FROM audit_log WHERE action = 'handover.expired' AND actor_user_id IS NULL",
        )
      ).rowCount,
    ).toBe(1);
  });

  test.each([END_HANDED_OVER_SESSION_JOB, EXPIRE_HANDOVER_JOB])(
    "%s: an act that fails fails its job, which is kept to be tried again and not counted as done",
    async (type) => {
      // A database that cannot be reached: its pool is closed.
      const closed = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 1 });
      await closed.end();
      await administrator.query("DELETE FROM jobs");
      const id = (await administrator.query<{ id: string }>("SELECT id FROM handovers")).rows[0]
        ?.id;
      await administrator.query(
        `INSERT INTO jobs (type, tenant_id, subject_id, payload, run_at)
         VALUES ($1, $2, $3::uuid, jsonb_build_object('handoverId', $3::text), clock_timestamp())`,
        [type, seeded.tenantId, id],
      );
      expect(await run(type, adopt(APP_ROLE, closed))).toBe("retry");
      expect(
        (
          await administrator.query<{ type: string; attempts: number; failed: boolean }>(
            "SELECT type, attempts, last_error IS NOT NULL AS failed FROM jobs",
          )
        ).rows,
      ).toEqual([{ type, attempts: 1, failed: true }]);
    },
  );
});
