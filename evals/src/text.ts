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
const WORDS = /[^\p{L}\p{M}\p{Nd}]+/u;

/**
 * Of the letters and marks of a text, the share written in a script;
 * undefined when it has none. Words that are names of the business's own
 * (a service's name, the business's, the currency's code) and are not in
 * that script are left out of the share, since a reply may repeat them as
 * they are written; `own` is how much of the text's letters they were, so
 * that a reply made of little else is not passed on what is left.
 */
export function scriptShare(
  text: string,
  script: Script,
  ownWords: ReadonlySet<string>,
): { readonly share: number | undefined; readonly own: number } {
  let all = 0;
  let inScript = 0;
  let own = 0;
  for (const word of text.normalize("NFC").split(WORDS)) {
    const letters = [...word].filter((character) => LETTER.test(character));
    const native = letters.filter((character) => IN[script].test(character)).length;
    if (native === 0 && ownWords.has(fold(word))) {
      own += letters.length;
      continue;
    }
    all += letters.length;
    inScript += native;
  }
  return {
    share: all === 0 ? undefined : inScript / all,
    own: all + own === 0 ? 0 : own / (all + own),
  };
}

/** The words of a text, folded: what `scriptShare` may leave out. */
export function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .normalize("NFC")
      .split(WORDS)
      .filter((word) => word !== "")
      .map(fold),
  );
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
