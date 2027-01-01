// The worker's side of a handover's two timers (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, L9 and L10): a job that does
// not name a handover is refused for good, and the pass that gives a
// handover a missing timer runs at once and then at its interval. What a
// job does to a handover is tested where it is written
// (`packages/db/test/handover-timers.test.ts`).

import {
  type Database,
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  type Job,
} from "@polyglot-sales-agent/db";
import { afterEach, describe, expect, test, vi } from "vitest";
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
  test("runs at once, then at each interval, and stops when the worker does", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    let runs = 0;
    await repeatedly(
      async () => {
        runs += 1;
      },
      () => undefined,
      stop.signal,
    );
    expect(runs).toBe(1);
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

  test("a pass that fails is reported and tried again at the next time: the worker starts all the same", async () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    const failures: unknown[] = [];
    let runs = 0;
    await repeatedly(
      async () => {
        runs += 1;
        if (runs < 3) {
          throw new Error(`failure ${runs}`);
        }
      },
      (error) => failures.push((error as Error).message),
      stop.signal,
      1_000,
    );
    expect(failures).toEqual(["failure 1"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(failures).toEqual(["failure 1", "failure 2"]);
    expect(runs).toBe(3);
    stop.abort();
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
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runs).toBe(1);
  });
});
