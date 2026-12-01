// The check for raw control and format characters (#326, G13). Every
// such character here is built from its number: this file may hold none.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { ALLOWED_RAW, checkRawCharacters, rawCharactersIn } from "./raw-characters.ts";

const at = (codePoint: number): string => String.fromCodePoint(codePoint);

describe("raw control and format characters", () => {
  test("a new line, a tab and every letter, mark and sign of a language are text", () => {
    const text = `one\ttwo\nthree ${at(0x0633)}${at(0x0627)}${at(0x0639)}${at(0x0629)} ${at(0x0918)}${at(0x0902)}${at(0x091f)}${at(0x0947)} ${at(0x1f600)} ${at(0x00a0)}`;
    expect(rawCharactersIn("a.ts", text)).toEqual([]);
  });

  test("each kind is found, named by its code point and its line, and never shown", () => {
    const cases: [number, string][] = [
      [0xfeff, "format"], // the byte-order mark
      [0x200b, "format"], // a zero-width space
      [0x200c, "format"], // a zero-width non-joiner
      [0x00ad, "format"], // the soft hyphen
      [0x202e, "format"], // a right-to-left override
      [0x2066, "format"], // a directional isolate
      [0x061c, "format"], // the Arabic letter mark
      [0x0000, "control"],
      [0x000d, "control"], // a carriage return
      [0x001b, "control"],
      [0x0085, "control"],
      [0xe000, "private-use"],
    ];
    for (const [codePoint, kind] of cases) {
      const problems = rawCharactersIn("src/a.ts", `first\nse${at(codePoint)}cond\n`);
      const hex = codePoint.toString(16).toUpperCase().padStart(4, "0");
      expect(problems).toEqual([
        `src/a.ts:2: a raw U+${hex} (a ${kind} character); write it as an escape, or take it out`,
      ]);
      expect(problems.join("")).not.toContain(at(codePoint));
    }
  });

  test("two in a file are two problems; an escape written out is none", () => {
    expect(rawCharactersIn("a.ts", `${at(0x200b)}\n\n${at(0x200d)}`)).toHaveLength(2);
    expect(rawCharactersIn("a.ts", 'const mark = "\\u200B\\uFEFF";')).toEqual([]);
  });

  test("an exception holds for its file and its character only", () => {
    const allowed = [["docs/x.md", 0x00ad, "a reason"]] as const;
    expect(rawCharactersIn("docs/x.md", `a${at(0x00ad)}b`, allowed)).toEqual([]);
    expect(rawCharactersIn("docs/y.md", `a${at(0x00ad)}b`, allowed)).toHaveLength(1);
    expect(rawCharactersIn("docs/x.md", `a${at(0x200b)}b`, allowed)).toHaveLength(1);
  });

  test("a line or a paragraph separator is found too; a no-break space and a variation selector are not looked for", () => {
    expect(rawCharactersIn("a.md", `a${at(0x2028)}b`)).toEqual([
      "a.md:1: a raw U+2028 (a separator character); write it as an escape, or take it out",
    ]);
    expect(rawCharactersIn("a.md", `a${at(0x2029)}b`)).toHaveLength(1);
    expect(rawCharactersIn("a.md", `a${at(0x00a0)}b${at(0xfe0f)}`)).toEqual([]);
  });

  test("in a repository: a byte-order mark at a file's start, bytes that are no UTF-8, a link, a file that is gone, and an exception that excepts nothing", () => {
    const root = mkdtempSync(join(tmpdir(), "raw-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
    // No repository yet: one problem, and nothing thrown.
    expect(checkRawCharacters(root, [])).toEqual([
      "raw characters: git could not list the tracked files here; nothing was read",
    ]);
    git("init", "-q");
    mkdirSync(join(root, "a dir"));
    writeFileSync(join(root, "clean.ts"), "const a = 1;\n");
    writeFileSync(join(root, "bom.ts"), `${at(0xfeff)}const a = 1;\n`);
    writeFileSync(join(root, "a dir", "crlf file.md"), "one\r\ntwo\n");
    writeFileSync(join(root, "bytes.txt"), Buffer.from([0x61, 0xff, 0xfe, 0x62]));
    writeFileSync(join(root, "picture.PNG"), Buffer.from([0x89, 0x50, 0xff, 0x00]));
    writeFileSync(join(root, "gone.ts"), "const b = 2;\n");
    writeFileSync(join(root, "kept.md"), `soft${at(0x00ad)}hyphen\n`);
    symlinkSync("bom.ts", join(root, "link.ts"));
    writeFileSync(join(root, "untracked.ts"), `${at(0x200b)}\n`);
    git(
      "add",
      "clean.ts",
      "bom.ts",
      "a dir",
      "bytes.txt",
      "picture.PNG",
      "gone.ts",
      "kept.md",
      "link.ts",
    );
    rmSync(join(root, "gone.ts"));
    const allowed = [
      ["kept.md", 0x00ad, "kept for the test"],
      ["clean.ts", 0x200b, "excepts nothing"],
      ["missing.md", 0x200b, "of a file that is not there"],
    ] as const;
    expect(checkRawCharacters(root, allowed).sort()).toEqual(
      [
        "a dir/crlf file.md:1: a raw U+000D (a control character); write it as an escape, or take it out",
        "bom.ts:1: a raw U+FEFF (a format character); write it as an escape, or take it out",
        "bytes.txt: is not UTF-8 text; name its ending in NOT_TEXT if it is not text",
        "tools/raw-characters.ts: clean.ts holds no raw U+200B; take the exception out",
        "tools/raw-characters.ts: missing.md holds no raw U+200B; take the exception out",
      ].sort(),
    );
    // Without the exception the kept character is a problem like any other.
    expect(checkRawCharacters(root, [])).toContain(
      "kept.md:1: a raw U+00AD (a format character); write it as an escape, or take it out",
    );
  });

  test("the repository holds none but the listed exceptions, and each exception still excepts something", () => {
    expect(checkRawCharacters(process.cwd())).toEqual([]);
    for (const [, , reason] of ALLOWED_RAW) {
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});
