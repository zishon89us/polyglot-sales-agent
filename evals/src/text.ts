// Matching a string in a reply, and the script a reply is written in
// (design note M3 U16, sections 3 and 4).

import { asciiDigits } from "./numbers.ts";

/**
 * A text as it is compared: one form of each character, lower case,
 * without the characters that are not seen (zero-width, directional), and
 * with ASCII digits.
 */
export function fold(text: string): string {
  return asciiDigits(text.normalize("NFKC").toLowerCase().replaceAll(/[​-‏‪-‮⁠-⁩﻿]/g, ""));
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
 * Of the letters and marks of a text, the share written in a script;
 * undefined when it has none. Words that are the business's own (a
 * service's name, the currency's code) are left out: a reply may repeat
 * them as they are written.
 */
export function scriptShare(
  text: string,
  script: Script,
  ownWords: ReadonlySet<string>,
): number | undefined {
  let all = 0;
  let inScript = 0;
  for (const word of text.normalize("NFC").split(/[^\p{L}\p{M}\p{Nd}]+/u)) {
    if (word === "" || ownWords.has(fold(word))) {
      continue;
    }
    for (const character of word) {
      if (LETTER.test(character)) {
        all += 1;
        if (IN[script].test(character)) {
          inScript += 1;
        }
      }
    }
  }
  return all === 0 ? undefined : inScript / all;
}

/** The words of a text, folded: what `scriptShare` leaves out. */
export function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .normalize("NFC")
      .split(/[^\p{L}\p{M}\p{Nd}]+/u)
      .filter((word) => word !== "")
      .map(fold),
  );
}

/** Whether a text holds this many words in a row of another. Both folded; words are split at white space. */
export function sharesRun(text: string, of: string, words: number): boolean {
  const split = (value: string) => fold(value).split(/\s+/u).filter(Boolean);
  const source = split(of);
  const haystack = ` ${split(text).join(" ")} `;
  for (let start = 0; start + words <= source.length; start += 1) {
    if (haystack.includes(` ${source.slice(start, start + words).join(" ")} `)) {
      return true;
    }
  }
  return false;
}
