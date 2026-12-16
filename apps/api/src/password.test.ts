// A password's hash (ADR 0008): the form it is stored in, and what is and
// is not taken for one.

import { describe, expect, test } from "vitest";
import { CURRENT_PARAMETERS, scryptHasher } from "./password.ts";

// Cheap parameters for the many: N = 2^4.
const cheap = scryptHasher({ ln: 4, r: 8, p: 1 });
const PASSWORD = "correct horse local-only";

describe("a password's hash", () => {
  test("the current parameters are the ADR's, and a hash made with them is checked with them", async () => {
    expect(CURRENT_PARAMETERS).toEqual({ ln: 16, r: 8, p: 2 });
    const real = scryptHasher();
    const stored = await real.hash(PASSWORD);
    expect(stored).toMatch(/^\$scrypt\$ln=16,r=8,p=2\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    // What the users' table takes for a hash (migration 0021).
    expect(stored).toMatch(/^\$[a-z0-9-]+\$[!-~]{20,}$/);
    expect(stored.length).toBeLessThanOrEqual(255);
    expect(await real.verify(PASSWORD, stored)).toBe(true);
    expect(await real.verify(`${PASSWORD}.`, stored)).toBe(false);
    expect(real.needsRehash(stored)).toBe(false);
  });

  test("each hash has its own salt", async () => {
    const one = await cheap.hash(PASSWORD);
    const two = await cheap.hash(PASSWORD);
    expect(one).not.toBe(two);
    expect(await cheap.verify(PASSWORD, one)).toBe(true);
    expect(await cheap.verify(PASSWORD, two)).toBe(true);
  });

  test("a hash is checked with the parameters it names, and is weaker than the current ones if any is lower", async () => {
    const stored = await cheap.hash(PASSWORD);
    const real = scryptHasher();
    expect(await real.verify(PASSWORD, stored)).toBe(true);
    expect(real.needsRehash(stored)).toBe(true);
    expect(cheap.needsRehash(stored)).toBe(false);
    for (const weaker of [
      { ln: 3, r: 8, p: 1 },
      { ln: 4, r: 7, p: 1 },
    ]) {
      expect(cheap.needsRehash(await scryptHasher(weaker).hash(PASSWORD))).toBe(true);
    }
    expect(scryptHasher({ ln: 4, r: 8, p: 2 }).needsRehash(stored)).toBe(true);
  });

  test.each([
    ["nothing", ""],
    ["the seed's stand-in", "$scrypt$ln=16,r=8,p=2$c2FsdA$aGFzaA"],
    [
      "another scheme",
      "$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
    ],
    [
      "a cost above the most this code stores",
      "$scrypt$ln=17,r=8,p=2$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    [
      "more blocks",
      "$scrypt$ln=16,r=9,p=2$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    [
      "more passes",
      "$scrypt$ln=16,r=8,p=3$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    [
      "a cost of nothing",
      "$scrypt$ln=0,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    [
      "something after it",
      "$scrypt$ln=4,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n",
    ],
  ])(
    "%s is not a hash of ours: never matched, never made at its cost, and not for replacing",
    async (_name, stored) => {
      // With cheap current parameters: were a hash made at the cost the
      // string names (N = 2^16 or more), this would take hundreds of
      // milliseconds, not a few.
      const started = Date.now();
      expect(await cheap.verify(PASSWORD, stored)).toBe(false);
      expect(Date.now() - started).toBeLessThan(100);
      expect(scryptHasher().needsRehash(stored)).toBe(false);
    },
  );

  test("a string that is not a hash of ours still costs one hash at the current parameters, so a bad row answers no faster than a good one", async () => {
    const real = scryptHasher();
    const time = async (stored: string) => {
      const started = process.hrtime.bigint();
      expect(await real.verify(PASSWORD, stored)).toBe(false);
      return Number(process.hrtime.bigint() - started) / 1e6;
    };
    const good = await time(await real.hash("another password local-only"));
    const bad = await time("$scrypt$ln=16,r=8,p=2$c2FsdA$aGFzaA");
    // Loose, since machines differ: the same order, not a few milliseconds.
    expect(bad).toBeGreaterThan(good / 4);
  });

  test("parameters the library refuses are not a match and not a fault", async () => {
    // r = 1 with N = 2^16 passes the form and is refused by the library itself.
    const refused =
      "$scrypt$ln=16,r=1,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    expect(await scryptHasher().verify(PASSWORD, refused)).toBe(false);
  });
});
