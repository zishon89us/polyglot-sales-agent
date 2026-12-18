// How many requests one signed-in session may make (ADR 0008, "Limits";
// the design note for roles, section 6): 300 in any minute. Counted in
// the memory of this process, not in the database, where it would be a
// write on every request: with N API processes a session can make up to
// N times the figure, and a restart forgets the count.

export interface SessionLimitOptions {
  /** Requests in any window. */
  readonly limit: number;
  readonly windowMs: number;
  /** The most sessions counted at once. */
  readonly sessions: number;
}

export const SESSION_LIMIT: SessionLimitOptions = {
  limit: 300,
  windowMs: 60_000,
  sessions: 10_000,
};

export type SessionCount =
  | { readonly allowed: true }
  /** Not counted. `retryAfterSeconds`: until the oldest counted request is no longer counted, rounded up. */
  | { readonly allowed: false; readonly retryAfterSeconds: number };

export class SessionLimiter {
  readonly #options: SessionLimitOptions;
  /** The times of the requests counted for each session, oldest first. Kept in the order sessions were last counted. */
  readonly #counted = new Map<string, number[]>();

  constructor(options: SessionLimitOptions = SESSION_LIMIT) {
    this.#options = options;
  }

  /**
   * Counts one request of a session at `now` (L1 to L4): allowed if
   * fewer than the limit were counted in the window before it. A refused
   * request is not counted. The key is the session row's identifier.
   */
  count(sessionId: string, now: number): SessionCount {
    const { limit, windowMs } = this.#options;
    const kept = (this.#counted.get(sessionId) ?? []).filter((at) => at > now - windowMs);
    const oldest = kept[0];
    const allowed = kept.length < limit;
    if (allowed) {
      kept.push(now);
    }
    // Put last: the table is in the order of each session's latest count.
    this.#counted.delete(sessionId);
    this.#make(now);
    this.#counted.set(sessionId, kept);
    return allowed || oldest === undefined
      ? { allowed: true }
      : {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
        };
  }

  /** How many sessions are counted. For tests. */
  get size(): number {
    return this.#counted.size;
  }

  /**
   * Room for one more (L6): when the table is full, the sessions whose
   * newest counted request is over are dropped; if none is, the one
   * counted longest ago, whose count then starts again.
   */
  #make(now: number): void {
    if (this.#counted.size < this.#options.sessions) {
      return;
    }
    for (const [id, times] of this.#counted) {
      const newest = times.at(-1);
      if (newest === undefined || newest <= now - this.#options.windowMs) {
        this.#counted.delete(id);
      }
    }
    if (this.#counted.size >= this.#options.sessions) {
      const first = this.#counted.keys().next();
      if (first.done !== true) {
        this.#counted.delete(first.value);
      }
    }
  }
}
