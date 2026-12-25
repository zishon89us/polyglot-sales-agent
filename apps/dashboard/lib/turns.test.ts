// P4a of design note m4-u18a: an older answer never takes a newer one's place.

import { describe, expect, test } from "vitest";
import { turns } from "./turns.ts";

describe("whose answer counts", () => {
  test("of two questions the second asked is the one whose answer is used, whichever answers first", () => {
    const asked = turns();
    const first = asked.take();
    const second = asked.take();
    // The second answers first: used. The first answers after: dropped.
    expect(asked.newest(second)).toBe(true);
    expect(asked.newest(first)).toBe(false);
    // The other way round: the first answers first, and is dropped all the same.
    const again = turns();
    const older = again.take();
    const newer = again.take();
    expect(again.newest(older)).toBe(false);
    expect(again.newest(newer)).toBe(true);
  });

  test("a turn taken for a value that was put in place makes every question before it old; one question alone is the newest; two sets of turns are apart", () => {
    const asked = turns();
    const reading = asked.take();
    expect(asked.newest(reading)).toBe(true);
    asked.take();
    expect(asked.newest(reading)).toBe(false);
    const other = turns();
    expect(other.newest(other.take())).toBe(true);
    expect(asked.newest(1)).toBe(false);
  });
});
