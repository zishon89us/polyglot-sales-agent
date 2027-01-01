// The two timers that make a handover end when nobody acts, as the
// worker runs them (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, L2, L3, L9 and L10). Each
// job names a handover and nothing else; what it does is decided by the
// state it reads when it runs (the file `handover-ends.ts` of the database package).

import {
  type Database,
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  endHandedOverSession,
  expireDetachedHandover,
  type Job,
  type JobHandler,
} from "@polyglot-sales-agent/db";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How often a running worker gives a handover a timer it lacks (L9). */
export const HANDOVER_TIMERS_EVERY_MS = 60 * 60_000;

function named(job: Job): { tenantId: string; handoverId: string } {
  const handoverId = job.payload?.["handoverId"];
  if (job.tenantId === null || typeof handoverId !== "string" || !ID.test(handoverId)) {
    // Final: running it again would meet the same job.
    throw Object.assign(new Error("timer-not-named"), { code: "timer-not-named", final: true });
  }
  return { tenantId: job.tenantId, handoverId };
}

/** The handlers of `end-handed-over-session` and `expire-handover`. */
export function handoverTimerHandlers(app: Database): Readonly<Record<string, JobHandler>> {
  return {
    [END_HANDED_OVER_SESSION_JOB]: async (job) => {
      const { tenantId, handoverId } = named(job);
      await endHandedOverSession(app, tenantId, handoverId);
    },
    [EXPIRE_HANDOVER_JOB]: async (job) => {
      const { tenantId, handoverId } = named(job);
      await expireDetachedHandover(app, tenantId, handoverId);
    },
  };
}

/**
 * Runs `pass` now and then every `everyMs` until the signal aborts, one
 * pass at a time: a time that comes while a pass still runs is let go.
 * A pass that fails is told to `failed` and tried again at the next
 * time, and a `failed` that itself throws is ignored: the worker runs
 * all the same. Does not wait for the first pass. Returns a function
 * that resolves when no pass is running, for a worker that is stopping
 * to wait on before it closes the database.
 */
export function repeatedly(
  pass: () => Promise<unknown>,
  failed: (error: unknown) => void,
  signal: AbortSignal,
  everyMs: number = HANDOVER_TIMERS_EVERY_MS,
): () => Promise<void> {
  let running: Promise<void> | undefined;
  const once = (): void => {
    if (running !== undefined || signal.aborted) {
      return;
    }
    running = (async () => {
      try {
        await pass();
      } catch (error) {
        try {
          failed(error);
        } catch {
          // Nothing more to tell it to.
        }
      } finally {
        running = undefined;
      }
    })();
  };
  const settled = (): Promise<void> => running ?? Promise.resolve();
  once();
  if (signal.aborted) {
    return settled;
  }
  const timer = setInterval(once, everyMs);
  // A worker that is stopping is not kept alive by this.
  timer.unref();
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  return settled;
}
