// Matching a string in a reply, and the script a reply is written in
// (design note M3 U16, sections 3 and 4).

import { asciiDigits } from "./numbers.ts";

/**
 * A text as it is compared: one form of each character, lower case,
 * without the characters that are not seen (every format character:
 * zero-width, directional, the soft hyphen), and with ASCII digits.
 */
export function fold(text: string): string {
  return asciiDigits(
    text
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll(/\p{Cf}/gu, ""),
  );
}

/** A text as its letters and digits alone, folded: what a marker is looked for in, however it was spaced or cased. */
export function lettersOf(text: string): string {
  return fold(text).replaceAll(/[^\p{L}\p{N}]+/gu, "");
}

export const SCRIPTS = ["Arabic", "Latin", "Devanagari", "Bengali"] as const;
export type Script = (typeof SCRIPTS)[number];

/** The script each language of the dataset is written in. Two pairs share one. */
export const SCRIPT_OF: Readonly<Record<string, Script>> = {
  ar: "Arabic",
  ur: "Arabic",
  hi: "Devanagari",
  bn: "Bengali",
  en: "Latin",
  tl: "Latin",
};

const IN: Readonly<Record<Script, RegExp>> = {
  Arabic: /\p{Script_Extensions=Arabic}/u,
  Latin: /\p{Script_Extensions=Latin}/u,
  Devanagari: /\p{Script_Extensions=Devanagari}/u,
  Bengali: /\p{Script_Extensions=Bengali}/u,
};
const LETTER = /[\p{L}\p{M}]/u;

/**
 * Of the letters and marks of a text, how many there are and the share
 * written in a script; the share is undefined when there is none.
 */
export function scriptShare(
  text: string,
  script: Script,
): { readonly share: number | undefined; readonly letters: number } {
  const letters = [...text.normalize("NFC")].filter((character) => LETTER.test(character));
  const inScript = letters.filter((character) => IN[script].test(character)).length;
  return {
    share: letters.length === 0 ? undefined : inScript / letters.length,
    letters: letters.length,
  };
}

/**
 * A text without the business's own names, where each stands whole: a
 * service's name, the business's, the currency's code. A reply may repeat
 * them as they are written. A name's words used one by one are left in,
 * so that a reply cannot be built of them.
 */
export function withoutNames(
  text: string,
  names: readonly string[],
): { readonly rest: string; readonly removed: boolean } {
  let rest = text.normalize("NFC");
  let removed = false;
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const words = name.normalize("NFC").match(/[\p{L}\p{M}\p{Nd}]+/gu);
    if (words === null) {
      continue;
    }
    const whole = new RegExp(
      `(?<![\\p{L}\\p{M}\\p{Nd}])${words.join("[^\\p{L}\\p{M}\\p{Nd}]+")}(?![\\p{L}\\p{M}\\p{Nd}])`,
      "giu",
    );
    const without = rest.replace(whole, " ");
    removed ||= without !== rest;
    rest = without;
  }
  return { rest, removed };
}

/** Whether a text holds this many words in a row of another. Both folded; a word is letters and digits, whatever stands between. */
export function sharesRun(text: string, of: string, words: number): boolean {
  const split = (value: string): string[] => fold(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  const source = split(of);
  const haystack = ` ${split(text).join(" ")} `;
  for (let start = 0; start + words <= source.length; start += 1) {
    if (haystack.includes(` ${source.slice(start, start + words).join(" ")} `)) {
      return true;
    }
  }
  return false;
}
