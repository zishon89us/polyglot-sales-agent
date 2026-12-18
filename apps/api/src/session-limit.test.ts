// The count of a signed-in session's requests (the design note for
// roles, section 6): rules L1 to L6 and L8, by their numbers. L7 and L9
// are the guard's, in guard.test.ts.

import { describe, expect, test } from "vitest";
import { SESSION_LIMIT, SessionLimiter } from "./session-limit.ts";

describe("the limit for one session", () => {
  test("the figures are ADR 0008's: 300 in a minute, for at most 10,000 sessions", () => {
    expect(SESSION_LIMIT).toEqual({ limit: 300, windowMs: 60_000, sessions: 10_000 });
  });

  test("L1, L2, L4: three hundred are counted; the next is refused, is not counted, and says how long", () => {
    const limiter = new SessionLimiter();
    for (let n = 0; n < 300; n += 1) {
      expect(limiter.count("s", n * 100)).toEqual({ allowed: true });
    }
    // The oldest was at 0, so 60 seconds less 30 are left.
    expect(limiter.count("s", 30_000)).toEqual({ allowed: false, retryAfterSeconds: 30 });
    expect(limiter.count("s", 30_001)).toEqual({ allowed: false, retryAfterSeconds: 30 });
    // Refused ones were not counted: when the first is over, exactly one more is taken.
    expect(limiter.count("s", 60_000)).toEqual({ allowed: true });
    expect(limiter.count("s", 60_000)).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  test("L3: a request exactly sixty seconds old is no longer counted; one a millisecond younger is", () => {
    const limiter = new SessionLimiter({ limit: 2, windowMs: 60_000, sessions: 10 });
    limiter.count("s", 0);
    limiter.count("s", 1);
    expect(limiter.count("s", 59_999).allowed).toBe(false);
    expect(limiter.count("s", 60_000).allowed).toBe(true);
    expect(limiter.count("s", 60_000).allowed).toBe(false);
    expect(limiter.count("s", 60_001).allowed).toBe(true);
  });

  test("L4: the wait is whole seconds, rounded up, and never less than one", () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 });
    limiter.count("s", 0);
    expect(limiter.count("s", 1)).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(limiter.count("s", 59_000)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.count("s", 59_999)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.count("s", 58_999)).toEqual({ allowed: false, retryAfterSeconds: 2 });
  });

  test("the count is over any minute, not fixed ones: no burst at a boundary", () => {
    const limiter = new SessionLimiter({ limit: 3, windowMs: 60_000, sessions: 10 });
    limiter.count("s", 0);
    limiter.count("s", 59_000);
    limiter.count("s", 59_001);
    // A fixed minute would start afresh at 60 seconds and take three more.
    expect(limiter.count("s", 60_000).allowed).toBe(true);
    expect(limiter.count("s", 60_001).allowed).toBe(false);
  });

  test("L5: sessions are counted apart", () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 });
    expect(limiter.count("one", 0).allowed).toBe(true);
    expect(limiter.count("two", 0).allowed).toBe(true);
    expect(limiter.count("one", 1).allowed).toBe(false);
    expect(limiter.count("two", 1).allowed).toBe(false);
  });

  test("L6: with the table full, sessions whose newest request is over are dropped; the others keep their counts", () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 3 });
    limiter.count("old-1", 0);
    limiter.count("old-2", 1);
    limiter.count("live", 30_000);
    expect(limiter.size).toBe(3);
    // A fourth, a minute after the first two: they go, the live one stays.
    limiter.count("new", 60_001);
    expect(limiter.size).toBe(2);
    expect(limiter.count("live", 60_002).allowed).toBe(false);
  });

  test("L6: with the table full of live sessions, the one counted longest ago is forgotten, and only its count starts again", () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 3 });
    limiter.count("a", 0);
    limiter.count("b", 1);
    limiter.count("c", 2);
    // b is counted again, refused, and is now the latest counted.
    expect(limiter.count("a", 3).allowed).toBe(false);
    limiter.count("d", 4);
    expect(limiter.size).toBe(3);
    // b was the one counted longest ago: its count starts again. a and c keep theirs.
    expect(limiter.count("c", 5).allowed).toBe(false);
    expect(limiter.count("a", 6).allowed).toBe(false);
    expect(limiter.count("b", 7).allowed).toBe(true);
  });

  test("L6: a session already in a full table is counted again and nobody's count is forgotten", () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 3 });
    limiter.count("a", 0);
    limiter.count("b", 1);
    limiter.count("c", 2);
    expect(limiter.count("c", 3).allowed).toBe(false);
    expect(limiter.size).toBe(3);
    expect(limiter.count("a", 4).allowed).toBe(false);
    expect(limiter.count("b", 5).allowed).toBe(false);
  });

  test("the table never holds more than its most, however many sessions come", () => {
    const limiter = new SessionLimiter({ limit: 300, windowMs: 60_000, sessions: 50 });
    for (let n = 0; n < 1_000; n += 1) {
      limiter.count(`session ${n}`, n);
      expect(limiter.size).toBeLessThanOrEqual(50);
    }
  });
});
