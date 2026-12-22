// A channel's access token as it is stored (M4 unit U9; design note
// docs/design/notes/m4-u9-channel-credentials.md, cases E1 to E4).

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import {
  CREDENTIAL_KEYS_SETTING,
  CredentialKeys,
  type CredentialOwner,
  openToken,
  readCredentialKeys,
  sealToken,
  sealTokenWithNonce,
  TOKEN_MAX_BYTES,
} from "./credentials.ts";

const SECRET_ONE = "local-only-credential-secret-0000000001";
const SECRET_TWO = "local-only-credential-secret-0000000002";
const TOKEN = "local-only-mock-token";
const OWNER: CredentialOwner = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  accountId: "22222222-2222-4222-8222-222222222222",
};
const OTHER_TENANT = { ...OWNER, tenantId: "33333333-3333-4333-8333-333333333333" };
const OTHER_ACCOUNT = { ...OWNER, accountId: "44444444-4444-4444-8444-444444444444" };
const keysOf = (value: string) => readCredentialKeys({ [CREDENTIAL_KEYS_SETTING]: value });
const one = keysOf(`k1:${SECRET_ONE}`);

describe("the stored form", () => {
  test("E1: a fixed vector, worked out apart from this code (HKDF-SHA-256 and AES-256-GCM in another language): a changed label, salt, or order of what is authenticated changes it", () => {
    const stored = sealTokenWithNonce(one, OWNER, TOKEN, Buffer.from([...Array(12).keys()]));
    expect(stored).toBe(
      "v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
    );
    expect(openToken(one, OWNER, stored)).toEqual({ ok: true, token: TOKEN });
  });

  test("E2: a value decrypts for its own row and for no other tenant or account", () => {
    const stored = sealToken(one, OWNER, TOKEN);
    expect(stored).toMatch(/^v1\.k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain(TOKEN);
    expect(openToken(one, OWNER, stored)).toEqual({ ok: true, token: TOKEN });
    expect(openToken(one, OTHER_TENANT, stored)).toEqual({ ok: false, why: "not-authentic" });
    expect(openToken(one, OTHER_ACCOUNT, stored)).toEqual({ ok: false, why: "not-authentic" });
    // The same secret under another id is another key, and the id is authenticated too.
    const renamed = keysOf(`k2:${SECRET_ONE}`);
    expect(openToken(renamed, OWNER, stored)).toEqual({ ok: false, why: "unknown-key" });
    expect(openToken(renamed, OWNER, stored.replace(".k1.", ".k2."))).toEqual({
      ok: false,
      why: "not-authentic",
    });
    // Another secret under the same id.
    expect(openToken(keysOf(`k1:${SECRET_TWO}`), OWNER, stored)).toEqual({
      ok: false,
      why: "not-authentic",
    });
  });

  test("E2: a changed character anywhere is unreadable, and what is answered holds no part of the value", () => {
    const stored = sealToken(one, OWNER, TOKEN);
    const [, , nonce, sealed] = stored.split(".") as [string, string, string, string];
    const flip = (text: string, at: number) =>
      text.slice(0, at) + (text[at] === "A" ? "B" : "A") + text.slice(at + 1);
    for (let at = 0; at < sealed.length - 1; at += 1) {
      const changed = `v1.k1.${nonce}.${flip(sealed, at)}`;
      const opened = openToken(one, OWNER, changed);
      expect(opened.ok, `sealed, character ${at}`).toBe(false);
      expect(JSON.stringify(opened)).not.toContain(sealed.slice(0, 8));
    }
    for (let at = 0; at < nonce.length; at += 1) {
      expect(openToken(one, OWNER, `v1.k1.${flip(nonce, at)}.${sealed}`).ok, `nonce ${at}`).toBe(
        false,
      );
    }
  });

  test.each([
    ["", "empty"],
    ["v1.k1.AAECAwQFBgcICQoL", "three parts"],
    ["v1.k1.AAECAwQFBgcICQoL.abc.def", "five parts"],
    [
      "v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ.abc",
      "a whole value with a fifth part after it",
    ],
    [
      "v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ.",
      "a whole value with a dot after it",
    ],
    [
      "v2.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
      "another version",
    ],
    [
      "v1.K1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
      "a key id in capitals",
    ],
    ["v1..AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ", "no key id"],
    [
      "v1.k1.AAECAwQFBgcICQo.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
      "a nonce of 11 bytes",
    ],
    [
      "v1.k1.AAECAwQFBgcICQoLDA.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
      "a nonce of 13 bytes",
    ],
    ["v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ==", "padding"],
    [
      "v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38B+",
      "the other base64 alphabet",
    ],
    [
      "v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BR",
      "another spelling of the last byte",
    ],
    ["v1.k1.AAECAwQFBgcICQoL.AAAAAAAAAAAAAAAAAAAAAA", "a tag and no ciphertext"],
    ["v1.k1.AAECAwQFBgcICQoL.", "an empty last part"],
    [
      `v1.k1.AAECAwQFBgcICQoL.${"A".repeat(Math.ceil(((TOKEN_MAX_BYTES + 17) * 4) / 3))}`,
      "too long",
    ],
    [
      " v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ",
      "a space before",
    ],
  ])("E2: what does not parse is malformed: %#, %s", (stored, _what) => {
    expect(openToken(one, OWNER, stored)).toEqual({ ok: false, why: "malformed" });
  });

  test("E2: a value that is not text does not throw", () => {
    for (const value of [undefined, null, 7, {}, ["v1", "k1"]]) {
      expect(openToken(one, OWNER, value as unknown as string)).toEqual({
        ok: false,
        why: "malformed",
      });
    }
  });

  test("E3: two encryptions of one token differ; the second key in the list decrypts what it encrypted when it was first", () => {
    expect(sealToken(one, OWNER, TOKEN)).not.toBe(sealToken(one, OWNER, TOKEN));
    const old = sealToken(one, OWNER, TOKEN);
    const both = keysOf(`k2:${SECRET_TWO},k1:${SECRET_ONE}`);
    expect(both.ids).toEqual(["k2", "k1"]);
    expect(openToken(both, OWNER, old)).toEqual({ ok: true, token: TOKEN });
    const fresh = sealToken(both, OWNER, TOKEN);
    expect(fresh.startsWith("v1.k2.")).toBe(true);
    // A process that was not given the new key cannot read it, and says which kind of unreadable.
    expect(openToken(one, OWNER, fresh)).toEqual({ ok: false, why: "unknown-key" });
  });

  test("a token of the longest length is stored and read; an empty one, a longer one and an id that is no UUID are the caller's fault", () => {
    const long = "x".repeat(TOKEN_MAX_BYTES);
    expect(openToken(one, OWNER, sealToken(one, OWNER, long))).toEqual({ ok: true, token: long });
    expect(() => sealToken(one, OWNER, "")).toThrow(/length/);
    expect(() => sealToken(one, OWNER, `${long}x`)).toThrow(/length/);
    expect(() => sealTokenWithNonce(one, OWNER, TOKEN, Buffer.alloc(11))).toThrow(/length/);
  });

  test("an owner whose ids are not UUIDs in lower case is the caller's fault, when sealing and when reading alike, and the fault's message holds no token", () => {
    const stored = sealToken(one, OWNER, TOKEN);
    const UPPER = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    for (const bad of ["not-a-uuid", "X", UPPER, OWNER.tenantId.replaceAll("-", ""), ""]) {
      for (const owner of [
        { ...OWNER, tenantId: bad },
        { ...OWNER, accountId: bad },
      ]) {
        let said = "";
        try {
          sealToken(one, owner, TOKEN);
        } catch (error) {
          said = String(error);
        }
        expect(said, bad).toMatch(/UUID/);
        expect(said).not.toContain(TOKEN);
        // Not "not authentic": that would hide a fault of the caller's as a damaged value.
        expect(() => openToken(one, owner, stored), bad).toThrow(/UUID/);
      }
    }
    // The same id in lower case is a row like any other.
    expect(openToken(one, { ...OWNER, tenantId: UPPER.toLowerCase() }, stored)).toEqual({
      ok: false,
      why: "not-authentic",
    });
  });

  test("the nonce can be given by one function only, and nothing but this file and its module names it", () => {
    const root = fileURLToPath(new URL("../../..", import.meta.url));
    const named: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (["node_modules", ".git", ".next", "dist", "coverage"].includes(entry.name)) {
          continue;
        }
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(path);
        } else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry.name)) {
          if (readFileSync(path, "utf8").includes("sealTokenWith" + "Nonce")) {
            named.push(relative(root, path));
          }
        }
      }
    };
    for (const top of ["apps", "packages", "evals", "tools"]) {
      walk(join(root, top));
    }
    expect(named.sort()).toEqual([
      "packages/db/src/credentials.test.ts",
      "packages/db/src/credentials.ts",
    ]);
  });
});

describe("the list of keys", () => {
  test.each([
    [undefined, "is not set"],
    ["", "is not set"],
    [SECRET_ONE, "not written id:secret"],
    [`:${SECRET_ONE}`, "id is not"],
    [`K1:${SECRET_ONE}`, "id is not"],
    [`key-one:${SECRET_ONE}`, "id is not"],
    [`${"k".repeat(17)}:${SECRET_ONE}`, "id is not"],
    ["k1:short-local-only", "shorter than 32 bytes"],
    [`k1:${"x".repeat(31)}`, "shorter than 32 bytes"],
    [`k1:${SECRET_ONE} `, "not printable ASCII"],
    [`k1:local-only secret with spaces in it 000000`, "not printable ASCII"],
    [`k1:${SECRET_ONE}${String.fromCodePoint(0x200b)}`, "not printable ASCII"],
    [`k1:${SECRET_ONE}${String.fromCodePoint(0)}`, "not printable ASCII"],
    [`k1:${String.fromCodePoint(0xe9).repeat(40)}`, "not printable ASCII"],
    // A secret pasted where an id belongs is said by its place, never shown.
    [`${SECRET_ONE}:${SECRET_TWO}`, "id is not"],
    [`localonlysecret1:short-local-only`, "shorter than 32 bytes"],
    [`localonlysecret1:${SECRET_ONE} x`, "not printable ASCII"],
    [`localonlysecret1:${SECRET_ONE},localonlysecret1:${SECRET_TWO}`, "used twice"],
    [`k1:${SECRET_ONE},k1:${SECRET_TWO}`, "used twice"],
    [`k1:${SECRET_ONE},`, "number 2"],
    [`k1:${SECRET_ONE}, k2:${SECRET_TWO}`, "number 2"],
  ])("E4: %j stops the start, saying %j and holding no secret", (value, words) => {
    let message = "";
    try {
      readCredentialKeys(value === undefined ? {} : { [CREDENTIAL_KEYS_SETTING]: value });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain(CREDENTIAL_KEYS_SETTING);
    expect(message).toContain(words);
    for (const secret of [
      SECRET_ONE,
      SECRET_TWO,
      "short-local-only",
      "x".repeat(31),
      "localonlysecret1",
    ]) {
      expect(message).not.toContain(secret);
    }
  });

  test("E4: a secret of exactly 32 characters is taken, and one with a colon or an equals sign in it, as base64 has", () => {
    expect(keysOf(`k1:${"x".repeat(32)}`).ids).toEqual(["k1"]);
    expect(keysOf(`k1:${"x".repeat(20)}:${"y".repeat(20)}`).ids).toEqual(["k1"]);
    expect(keysOf(`k1:${"x".repeat(43)}=`).ids).toEqual(["k1"]);
    // Every character base64 and base64url are written with.
    expect(keysOf(`k1:${"aZ09+/-_".repeat(5)}==`).ids).toEqual(["k1"]);
  });

  test("the class itself holds the rule for whoever does not come through the reader, names no pair, and cannot be changed afterwards", () => {
    for (const pairs of [
      [],
      [["BAD ID", SECRET_ONE]],
      [["k.1", SECRET_ONE]],
      [["k".repeat(300), SECRET_ONE]],
      [["k1", "short-local-only"]],
      [["k1", `${SECRET_ONE} `]],
      [["k1", `${SECRET_ONE},x`]],
      [
        ["k1", SECRET_ONE],
        ["k1", SECRET_TWO],
      ],
      [[7, SECRET_ONE]],
    ] as unknown as [string, string][][]) {
      let said = "";
      try {
        new CredentialKeys(pairs);
      } catch (error) {
        said = String(error);
      }
      expect(said, JSON.stringify(pairs)).toMatch(/credential keys/);
      expect(said).not.toContain("local-only");
      expect(said).not.toContain("BAD");
    }
    const both = keysOf(`k2:${SECRET_TWO},k1:${SECRET_ONE}`);
    expect(Object.isFrozen(both)).toBe(true);
    expect(() => {
      (both as { ids: readonly string[] }).ids = ["k1"];
    }).toThrow(TypeError);
    expect(sealToken(both, OWNER, TOKEN).startsWith("v1.k2.")).toBe(true);
  });

  test("printed, or made into JSON, the keys show their ids and nothing of a secret or a derived key", () => {
    const both = keysOf(`k2:${SECRET_TWO},k1:${SECRET_ONE}`);
    for (const shown of [JSON.stringify(both), inspect(both, { depth: 5, showHidden: true })]) {
      expect(shown).toContain("k2");
      expect(shown).not.toContain("local-only");
      expect(shown).not.toMatch(/Buffer|[0-9a-f]{32}/);
    }
    expect(Object.keys(both)).toEqual(["ids"]);
  });
});
