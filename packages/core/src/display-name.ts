// What a staff user's display name may be (design note
// docs/design/notes/m4-u11b-display-name.md, section 3). One function,
// for the API, which decides, and for a page's own first check. A name is
// what a person says they are called; nothing checks it against anybody
// and nothing is decided by it.

/** How often a user may change their own name in 24 hours (the note's N3). */
export const DISPLAY_NAME_CHANGES_PER_DAY = 5;

/** The longest name, counted in code points, as the table's `char_length` counts. */
export const DISPLAY_NAME_MAX = 60;

/**
 * The dashboard's own words for a user with no name and for the reader.
 * A name must not read as the interface speaking. Compared without case.
 * The dashboard has one language today; a second adds its words here.
 */
export const DISPLAY_NAME_RESERVED: readonly string[] = [
  "another user",
  "you",
  "nobody",
  "a removed user",
];

// U+200C and U+200D, the joiners Urdu, Hindi and Bengali names need.
const JOINER = /[\u200C\u200D]/u;
// Control, format, line and paragraph separators, surrogates, private use,
// unassigned, and whatever is invisible by default: a name must not
// reorder, hide or blank the line it is shown in. Tab and newline are
// control characters and are refused here, not turned into spaces.
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/u;
const WHITE_SPACE = /\p{White_Space}/u;
const WHITE_SPACE_RUNS = /\p{White_Space}+/gu;
const LETTER = /\p{L}/u;

/**
 * The name to store for what was typed, or `undefined` when it cannot be
 * a name. The steps, in the note's order: fold to NFKC; refuse what must
 * not be in a line of text, but for a joiner between two characters that
 * are neither white space nor an end; make each run of white space one
 * space and drop it at the ends; 1 to 60 code points; a letter; no "@";
 * not one of the dashboard's own words.
 */
export function displayName(typed: unknown): string | undefined {
  if (typeof typed !== "string") {
    return undefined;
  }
  const points = [...typed.normalize("NFKC")];
  for (const [at, point] of points.entries()) {
    if (JOINER.test(point)) {
      const before = points[at - 1];
      const after = points[at + 1];
      if (
        before === undefined ||
        after === undefined ||
        WHITE_SPACE.test(before) ||
        WHITE_SPACE.test(after) ||
        JOINER.test(before)
      ) {
        return undefined;
      }
    } else if (FORBIDDEN.test(point)) {
      return undefined;
    }
  }
  const name = points.join("").replace(WHITE_SPACE_RUNS, " ").trim();
  const length = [...name].length;
  if (length < 1 || length > DISPLAY_NAME_MAX) {
    return undefined;
  }
  if (!LETTER.test(name) || name.includes("@")) {
    return undefined;
  }
  if (DISPLAY_NAME_RESERVED.includes(name.toLowerCase())) {
    return undefined;
  }
  return name;
}
