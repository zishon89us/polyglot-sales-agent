// Names for the tests of a display name, here and at the table. Every
// character that is not plain ASCII is written by its code point, so that
// the file shows what is in it. Made-up names; nobody's.

const ZWNJ = "\u200C";
const ZWJ = "\u200D";

export const DISPLAY_NAMES: {
  /** Why, what is typed, what is stored. */
  readonly accepted: readonly (readonly [string, string, string])[];
  /** Why, what is typed. */
  readonly refused: readonly (readonly [string, string])[];
} = {
  accepted: [
    ["a plain name", "Sara Khan", "Sara Khan"],
    ["one letter", "S", "S"],
    ["an apostrophe", "O'Neil", "O'Neil"],
    ["a hyphen", "Abd al-Rahman", "Abd al-Rahman"],
    ["a dot", "Dr. Sara", "Dr. Sara"],
    ["a digit beside letters", "Sara 2", "Sara 2"],
    ["Tagalog, with a tilde letter", "Ni\u00F1a Santos", "Ni\u00F1a Santos"],
    ["Arabic", "\u0633\u0627\u0631\u0629", "\u0633\u0627\u0631\u0629"],
    [
      "Urdu, with the joiner that keeps two letters apart",
      `\u0645\u06CC${ZWNJ}\u0646\u0627`,
      `\u0645\u06CC${ZWNJ}\u0646\u0627`,
    ],
    ["Hindi", "\u0938\u093E\u0930\u093E", "\u0938\u093E\u0930\u093E"],
    [
      "Hindi, with the joiner inside a cluster",
      `\u0915\u094D${ZWJ}\u0937`,
      `\u0915\u094D${ZWJ}\u0937`,
    ],
    ["Bengali", "\u09B8\u09BE\u09B0\u09BE", "\u09B8\u09BE\u09B0\u09BE"],
    ["white space at the ends is dropped", "  Sara  ", "Sara"],
    ["a run of spaces becomes one", "Sara    Khan", "Sara Khan"],
    ["a no-break space becomes a space", "Sara\u00A0Khan", "Sara Khan"],
    ["an ideographic space becomes a space", "Sara\u3000Khan", "Sara Khan"],
    ["fullwidth letters become the plain ones", "\uFF33\uFF41\uFF52\uFF41", "Sara"],
    ["a letter and its accent typed apart become one", "Rene\u0301", "Ren\u00E9"],
    ["sixty characters", "a".repeat(60), "a".repeat(60)],
    ["the dashboard's word inside a longer name", "You Jin", "You Jin"],
  ],
  refused: [
    ["empty", ""],
    ["only spaces", "   "],
    ["sixty-one characters", "a".repeat(61)],
    ["no letter: digits", "12345"],
    ["no letter: punctuation", "---"],
    ["an at sign", "sara@example.com"],
    ["a fullwidth at sign", "sara\uFF20example"],
    ["a tab", "Sara\tKhan"],
    ["a newline", "Sara\nKhan"],
    ["a null character", "Sara\u0000"],
    ["a next-line control", "Sara\u0085Khan"],
    ["a line separator", "Sara\u2028Khan"],
    ["a right-to-left override", "Sara\u202EKhan"],
    ["a left-to-right isolate", "\u2066Sara\u2069"],
    ["a right-to-left mark", "Sara\u200F"],
    ["an Arabic letter mark", "\u061C\u0633\u0627\u0631\u0629"],
    ["a zero-width space", "Sa\u200Bra"],
    ["a word joiner", "Sa\u2060ra"],
    ["a soft hyphen", "Sa\u00ADra"],
    ["a byte-order mark", "\uFEFFSara"],
    ["a blank letter alone", "\u3164"],
    ["a blank letter beside a name", "Sara\u3164"],
    ["a variation selector", "Sara\uFE0F"],
    ["a tag character", "Sara\u{E0041}"],
    ["a private-use character", "Sara\uE000"],
    ["a joiner at the start", `${ZWNJ}Sara`],
    ["a joiner at the end", `Sara${ZWJ}`],
    ["a joiner beside a space", `Sara ${ZWJ}Khan`],
    ["two joiners together", `Sa${ZWJ}${ZWNJ}ra`],
    ["a lone surrogate", "Sara\uD800"],
    ["the dashboard's own words", "another user"],
    ["the dashboard's own words, in capitals", "ANOTHER USER"],
    ["the dashboard's own words, spaced", "  You "],
    ["the dashboard's own words", "Nobody"],
    ["the dashboard's own words", "a removed user"],
  ],
};
