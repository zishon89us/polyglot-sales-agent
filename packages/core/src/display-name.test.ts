// The names of the note's section 3, one row each: what passes, what
// does not, and what is stored. The same list goes through the table in
// packages/db/test/display-name.test.ts.

import { describe, expect, test } from "vitest";
import { DISPLAY_NAMES } from "./display-name.cases.ts";
import { DISPLAY_NAME_MAX, displayName } from "./display-name.ts";

describe("what a display name may be", () => {
  test.each(DISPLAY_NAMES.accepted)("accepted: %s", (_why, typed, stored) => {
    expect(displayName(typed)).toBe(stored);
  });

  test.each(DISPLAY_NAMES.refused)("refused: %s", (_why, typed) => {
    expect(displayName(typed)).toBeUndefined();
  });

  test("what is not text is refused", () => {
    for (const value of [undefined, null, 7, {}, ["Sara"], true]) {
      expect(displayName(value)).toBeUndefined();
    }
  });

  test("the length is counted in code points, not in the units a string is held in", () => {
    // A letter outside the first plane is two units and one code point.
    const letter = "\u{1E900}";
    expect(letter.length).toBe(2);
    expect(displayName(letter.repeat(DISPLAY_NAME_MAX))).toBe(letter.repeat(DISPLAY_NAME_MAX));
    expect(displayName(letter.repeat(DISPLAY_NAME_MAX + 1))).toBeUndefined();
  });

  test("what is stored is accepted again unchanged", () => {
    for (const [, , stored] of DISPLAY_NAMES.accepted) {
      expect(displayName(stored)).toBe(stored);
    }
  });
});
