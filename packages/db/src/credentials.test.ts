// A channel's access token as it is stored (M4 unit U9; design note
// docs/design/notes/m4-u9-channel-credentials.md, cases E1 to E4).

import { inspect } from "node:util";
import { describe, expect, test } from "vitest";
import {
  CREDENTIAL_KEYS_SETTING,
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
    expect(() => sealToken(one, { ...OWNER, tenantId: "not-a-uuid" }, TOKEN)).toThrow(/UUID/);
    expect(() => sealTokenWithNonce(one, OWNER, TOKEN, Buffer.alloc(11))).toThrow(/length/);
    // The fault's message holds no token.
    try {
      sealToken(one, { ...OWNER, accountId: "X" }, TOKEN);
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
    }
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
    [`k1:${SECRET_ONE} `, "white space"],
    [`k1:local-only secret with spaces in it 000000`, "white space"],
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
    for (const secret of [SECRET_ONE, SECRET_TWO, "short-local-only", "x".repeat(31)]) {
      expect(message).not.toContain(secret);
    }
  });

  test("E4: a secret of exactly 32 bytes is taken, and one with a colon in it; bytes are counted, not characters", () => {
    expect(keysOf(`k1:${"x".repeat(32)}`).ids).toEqual(["k1"]);
    expect(keysOf(`k1:${"x".repeat(20)}:${"y".repeat(20)}`).ids).toEqual(["k1"]);
    // Sixteen letters of two bytes each.
    expect(keysOf(`k1:${String.fromCodePoint(0xe9).repeat(16)}`).ids).toEqual(["k1"]);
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
