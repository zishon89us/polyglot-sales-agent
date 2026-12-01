// No tracked text file holds a raw control or format character (#326,
// G13; promised by the M2 retro). Such a character shows as nothing, or
// as something else than it is: a byte-order mark sat unseen in a string
// of `prompts.ts`, and a zero-width space can part a word that a check
// looks for. In a source file it is written as an escape, which a
// reader can see.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Files that are not text, by their ending: not read. */
const NOT_TEXT = /\.(?:png|jpe?g|gif|ico|webp|pdf|woff2?|ttf|zip|gz)$/i;

/**
 * A control character other than a new line and a tab, a format
 * character (zero-width and directional marks, the soft hyphen, the
 * byte-order mark), a line or paragraph separator, or a private-use
 * character.
 *
 * Not looked for, though they too can go unseen: a space other than
 * the plain one (a no-break space is ordinary in text), a variation
 * selector and other marks that join to the letter before them, the
 * Hangul fillers, and unassigned code points, which differ between
 * versions of Node.
 */
const RAW = /[^\P{Cc}\n\t]|\p{Cf}|\p{Co}|\p{Zl}|\p{Zp}/gu;

const KINDS: readonly (readonly [RegExp, string])[] = [
  [/\p{Cc}/u, "control"],
  [/\p{Cf}/u, "format"],
  [/\p{Co}/u, "private-use"],
  [/[\p{Zl}\p{Zp}]/u, "separator"],
];

/**
 * The raw characters that stay, each with its reason: a file, a code
 * point, and why.
 */
export const ALLOWED_RAW: readonly (readonly [string, number, string])[] = [
  [
    "docs/reviews/2026-11-29-gate4-u16a-eval-harness.md",
    0x00ad,
    "a reviewer's own example of a soft hyphen inside a word; reports are kept as returned",
  ],
];

const name = (codePoint: number): string =>
  `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

/** The problems of one file's text. A character is named by its code point and never shown. */
export function rawCharactersIn(
  path: string,
  text: string,
  allowed: readonly (readonly [string, number, string])[] = ALLOWED_RAW,
): string[] {
  const problems: string[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(RAW)) {
      const codePoint = match[0].codePointAt(0) as number;
      if (allowed.some(([file, point]) => file === path && point === codePoint)) {
        continue;
      }
      const kind = KINDS.find(([pattern]) => pattern.test(match[0]))?.[1] ?? "unseen";
      problems.push(
        `${path}:${index + 1}: a raw ${name(codePoint)} (a ${kind} character); write it as an escape, or take it out`,
      );
    }
  });
  return problems;
}

/**
 * Every tracked file under a root that is text, **as it is in the
 * working tree**: what is staged and differs from the file on disk is
 * not what is read. A link is not followed. Where git cannot list the
 * files, that is one problem and nothing is read.
 */
export function checkRawCharacters(
  root: string,
  allowed: readonly (readonly [string, number, string])[] = ALLOWED_RAW,
): string[] {
  let listed: string;
  try {
    // Each entry: the mode, the object, the stage, a tab and the path.
    listed = execFileSync("git", ["ls-files", "-s", "-z"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return ["raw characters: git could not list the tracked files here; nothing was read"];
  }
  const tracked = [
    ...new Set(
      listed
        .split("\0")
        .filter((entry) => entry !== "" && !entry.startsWith("120000 "))
        .map((entry) => entry.slice(entry.indexOf("\t") + 1)),
    ),
  ].filter((path) => !NOT_TEXT.test(path));
  const problems: string[] = [];
  for (const path of tracked) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        readFileSync(join(root, path)),
      );
    } catch (error) {
      // Tracked and since deleted in the working tree: nothing to read.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      problems.push(`${path}: is not UTF-8 text; name its ending in NOT_TEXT if it is not text`);
      continue;
    }
    problems.push(...rawCharactersIn(path, text, allowed));
  }
  // An exception that excepts nothing is taken out, so the list stays what it says.
  for (const [file, point] of allowed) {
    let held = false;
    try {
      held = readFileSync(join(root, file), "utf8").includes(String.fromCodePoint(point));
    } catch {
      held = false;
    }
    if (!held) {
      problems.push(
        `tools/raw-characters.ts: ${file} holds no raw ${name(point)}; take the exception out`,
      );
    }
  }
  return problems;
}
