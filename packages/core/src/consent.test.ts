import { describe, expect, it } from "vitest";
import { CONSENT_KEYWORDS, consentKeyword } from "./consent.ts";
import { emergencyFolded, findEmergency } from "./emergency.ts";

const every = Object.entries(CONSENT_KEYWORDS).flatMap(([list, lists]) =>
  (["stop", "start"] as const).flatMap((kind) =>
    lists[kind].map((entry) => ({ list, kind, entry })),
  ),
);

describe("the stop and start keywords (design note M3 U10b, section 2)", () => {
  it("has both lists for each supported language, and for Latin letters", () => {
    expect(Object.keys(CONSENT_KEYWORDS).sort()).toEqual([
      "ar",
      "bn",
      "en",
      "hi",
      "latin",
      "tl",
      "ur",
    ]);
    for (const lists of Object.values(CONSENT_KEYWORDS)) {
      expect(lists.stop.length).toBeGreaterThan(0);
      expect(lists.start.length).toBeGreaterThan(0);
    }
  });

  it.each(every)(
    "$list $kind: $entry is read, whatever its case and the marks around it",
    (row) => {
      expect(consentKeyword(row.entry)).toBe(row.kind);
      expect(consentKeyword(`  ${row.entry.toUpperCase()}!! `)).toBe(row.kind);
      expect(consentKeyword(`"${row.entry}."`)).toBe(row.kind);
    },
  );

  it.each(every)("$list $kind: $entry is a keyword only as the whole message", (row) => {
    expect(consentKeyword(`${row.entry} ok`)).toBeUndefined();
    expect(consentKeyword(`ok ${row.entry}`)).toBeUndefined();
    expect(consentKeyword(`${row.entry}\n${row.entry}`)).toBeUndefined();
  });

  it("no entry is on both lists, or twice on one, once folded", () => {
    const folded = every.map((row) => emergencyFolded(row.entry));
    expect(new Set(folded).size).toBe(folded.length);
  });

  it("no keyword is an emergency phrase", () => {
    for (const row of every) {
      expect(findEmergency([row.entry])).toBeUndefined();
    }
  });

  it("reads the English as people send it", () => {
    for (const text of ["STOP", "Stop.", " stop!! ", "stop\n", "OPT-OUT", "Please, stop."]) {
      expect(consentKeyword(text)).toBe("stop");
    }
    for (const text of ["START", "Start.", "opt in", "Subscribe!"]) {
      expect(consentKeyword(text)).toBe("start");
    }
  });

  it("leaves a sentence for the model", () => {
    for (const text of [
      "stop by tomorrow?",
      "can you stop",
      "please stop sending me things, I have asked twice",
      "when does it start",
      "start time?",
      "stop stop",
      "",
      "   ",
      "...",
    ]) {
      expect(consentKeyword(text)).toBeUndefined();
    }
  });

  it("holds everyday words off the lists: cancelling, no, enough, wait, yes", () => {
    for (const text of [
      "cancel",
      "cancel it",
      "no",
      "nope",
      "enough",
      "wait",
      "yes",
      "ok",
      "end",
      "quit",
      "go",
      "para",
      "bas",
      "nahi",
      "tama na",
      "hindi",
      "لا",
      "كفى",
      "إلغاء",
      // A word for cancelling a membership, and the word for one: off the lists (code review, R6).
      "إلغاء الاشتراك",
      "اشتراك",
      "نہیں",
      "बस",
      "नहीं",
      "रद्द",
      "না",
      "বাতিল",
    ]) {
      expect(consentKeyword(text)).toBeUndefined();
    }
  });

  it("is not put off by what is trimmed away", () => {
    expect(consentKeyword(`stop${"\n".repeat(500)}`)).toBe("stop");
    expect(consentKeyword(`${" ".repeat(500)}stop`)).toBe("stop");
  });

  it("does not fold a very long message at all", () => {
    expect(consentKeyword(`stop${"!".repeat(100_000)}`)).toBeUndefined();
  });
});
