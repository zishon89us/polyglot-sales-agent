// A channel's access token, as it is stored (M4 unit U9; design note
// docs/design/notes/m4-u9-channel-credentials.md, rules K1 to K3). The
// token is encrypted with a key that is never in the database: one of a
// list the process is given at start. The first key encrypts; any of them
// decrypts, so that a key can be replaced (section 7 of the note).
//
// Nothing here writes a log line, and no error made here holds a secret,
// a token or any part of a stored value.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/** The setting that holds the keys: `id:secret` pairs, separated by commas. */
export const CREDENTIAL_KEYS_SETTING = "PSA_CREDENTIAL_KEYS";
/** A secret is at least this many bytes. Its length can be checked; its randomness cannot. */
export const CREDENTIAL_SECRET_MIN_BYTES = 32;
/** The longest token that is stored, in bytes (K5 takes 4,096 characters of ASCII). */
export const TOKEN_MAX_BYTES = 4096;

const KEY_ID = /^[a-z0-9]{1,16}$/;
/** A secret is printable ASCII with no space and no comma: what base64 is written with, and nothing that cannot be seen. */
const SECRET = /^[\x21-\x2b\x2d-\x7e]+$/;
const VERSION = "v1";
/** Fixed for this version of the stored form: changing it makes every stored value unreadable. */
const HKDF_INFO = "psa channel credentials v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The row a token belongs to. Both are authenticated with it, so a value copied to another row does not decrypt. */
export interface CredentialOwner {
  readonly tenantId: string;
  readonly accountId: string;
}

/**
 * The keys a process holds. It can be asked which ids it has, and nothing
 * else: the secrets and the keys derived from them are not properties of
 * it, so that printing it, or turning it into JSON, shows ids only.
 */
export class CredentialKeys {
  /** The ids, in the order given. The first is the one that encrypts. */
  readonly ids: readonly string[];

  /**
   * Use `readCredentialKeys`, which says what is wrong and where. This
   * holds the same rule (K3) for whoever calls it directly: a list that
   * breaks it is refused here too, in one sentence that names no pair.
   */
  constructor(pairs: readonly (readonly [id: string, secret: string])[]) {
    const derived = new Map<string, Buffer>();
    if (pairs.length === 0) {
      throw new Error("credential keys: the list is empty");
    }
    for (const [id, secret] of pairs) {
      if (
        typeof id !== "string" ||
        typeof secret !== "string" ||
        !KEY_ID.test(id) ||
        derived.has(id) ||
        !SECRET.test(secret) ||
        Buffer.byteLength(secret, "utf8") < CREDENTIAL_SECRET_MIN_BYTES
      ) {
        throw new Error("credential keys: a pair is not an id and a secret as the rule has them");
      }
      // One derivation for a key, kept for the process's life. HKDF takes a
      // secret that is not uniformly random; the id is its salt, so the same
      // secret under two ids gives two keys.
      derived.set(
        id,
        Buffer.from(
          hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from(id), HKDF_INFO, 32),
        ),
      );
    }
    DERIVED.set(this, derived);
    this.ids = Object.freeze(pairs.map(([id]) => id));
    // Which key encrypts cannot be changed after the list is read.
    Object.freeze(this);
  }
}

/** The derived keys of each list, reachable from this module alone. */
const DERIVED = new WeakMap<CredentialKeys, ReadonlyMap<string, Buffer>>();
const keyOf = (keys: CredentialKeys, id: string): Buffer | undefined => DERIVED.get(keys)?.get(id);

/**
 * Reads the keys from the environment (K3). Throws, naming the setting
 * and what is wrong and never a secret or an id's secret, when the list
 * is empty or any pair is not `id:secret` with an id of 1 to 16 lower-case
 * letters and digits and a secret of at least 32 characters of printable
 * ASCII, with no space and no comma.
 *
 * **Not here, and owed by the first process that calls this** (K3): the
 * refusal of a placeholder secret in production, which is to be asked
 * where every other secret's is (`productionProblems`, given the whole
 * setting), and the line at start that says which key ids are held.
 */
export function readCredentialKeys(
  env: Readonly<Record<string, string | undefined>>,
): CredentialKeys {
  const fail = (what: string): never => {
    throw new Error(`${CREDENTIAL_KEYS_SETTING} ${what}`);
  };
  const value = env[CREDENTIAL_KEYS_SETTING];
  if (value === undefined || value === "") {
    return fail("is not set");
  }
  const pairs: [string, string][] = [];
  for (const [index, pair] of value.split(",").entries()) {
    const at = pair.indexOf(":");
    const id = at < 0 ? "" : pair.slice(0, at);
    const secret = at < 0 ? "" : pair.slice(at + 1);
    // Said by position: an id that is not of the form could be a secret pasted in its place.
    const which = `has a pair, number ${index + 1},`;
    if (at < 0) {
      fail(`${which} that is not written id:secret`);
    }
    if (!KEY_ID.test(id)) {
      fail(`${which} whose id is not 1 to 16 lower-case letters and digits`);
    }
    if (pairs.some(([known]) => known === id)) {
      fail(`${which} whose id is used twice`);
    }
    if (!SECRET.test(secret)) {
      fail(`${which} whose secret holds a space or a character that is not printable ASCII`);
    }
    if (Buffer.byteLength(secret, "utf8") < CREDENTIAL_SECRET_MIN_BYTES) {
      fail(`${which} whose secret is shorter than ${CREDENTIAL_SECRET_MIN_BYTES} bytes`);
    }
    pairs.push([id, secret]);
  }
  return new CredentialKeys(pairs);
}

function uuidBytes(id: string, what: string): Buffer {
  if (!UUID.test(id)) {
    // A fault of the caller's, never of a request: the ids are the database's.
    throw new Error(`a token's row: ${what} is not a UUID in lower case`);
  }
  return Buffer.from(id.replaceAll("-", ""), "hex");
}

/**
 * What is authenticated with the token and not stored beside it (K1): the
 * version and the key's id, each after its length in one byte, then the
 * tenant's id and the account's id as their 16 bytes each.
 */
function authenticated(keyId: string, owner: CredentialOwner): Buffer {
  return Buffer.concat([
    Buffer.from([VERSION.length]),
    Buffer.from(VERSION),
    Buffer.from([keyId.length]),
    Buffer.from(keyId),
    uuidBytes(owner.tenantId, "the tenant's id"),
    uuidBytes(owner.accountId, "the account's id"),
  ]);
}

/**
 * @internal `sealToken` with the nonce given, for the one test that holds
 * the stored form to a fixed vector. A nonce must never be used twice
 * with one key: nothing else may call this.
 */
export function sealTokenWithNonce(
  keys: CredentialKeys,
  owner: CredentialOwner,
  token: string,
  nonce: Buffer,
): string {
  const keyId = keys.ids[0];
  const key = keyId === undefined ? undefined : keyOf(keys, keyId);
  if (keyId === undefined || key === undefined) {
    throw new Error("sealing a token: no key");
  }
  const plain = Buffer.from(token, "utf8");
  if (plain.length < 1 || plain.length > TOKEN_MAX_BYTES || nonce.length !== NONCE_BYTES) {
    throw new Error("sealing a token: the token or the nonce is not of a length that is stored");
  }
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(authenticated(keyId, owner));
  const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return [VERSION, keyId, nonce.toString("base64url"), sealed.toString("base64url")].join(".");
}

/**
 * Encrypts a token for one account's row with the first key, under a
 * nonce that is new each time (K1). What it returns is what is stored
 * (K2): `v1.<key id>.<nonce>.<ciphertext and tag>`.
 */
export function sealToken(keys: CredentialKeys, owner: CredentialOwner, token: string): string {
  return sealTokenWithNonce(keys, owner, token, randomBytes(NONCE_BYTES));
}

export type OpenedToken =
  | { readonly ok: true; readonly token: string }
  /**
   * Unreadable (K2), and which of the three: not of the stored form; under
   * a key this process was not given; or not what was stored for this row
   * under that key. Nothing of the value is given back.
   */
  | { readonly ok: false; readonly why: "malformed" | "unknown-key" | "not-authentic" };

/** The bytes of one part, if it is base64url as this module writes it: no padding, no other spelling of the same bytes. */
function part(text: string): Buffer | undefined {
  if (!BASE64URL.test(text)) {
    return undefined;
  }
  const bytes = Buffer.from(text, "base64url");
  return bytes.toString("base64url") === text ? bytes : undefined;
}

/**
 * Decrypts what `sealToken` returned for the same row, read strictly
 * (K2). It never throws for a stored value, whatever it holds; it throws,
 * as sealing does, for an owner whose ids are not UUIDs.
 */
export function openToken(
  keys: CredentialKeys,
  owner: CredentialOwner,
  stored: string,
): OpenedToken {
  const parts = typeof stored === "string" ? stored.split(".") : [];
  const [version, keyId, nonceText, sealedText] = parts;
  if (
    parts.length !== 4 ||
    version !== VERSION ||
    keyId === undefined ||
    !KEY_ID.test(keyId) ||
    nonceText === undefined ||
    sealedText === undefined
  ) {
    return { ok: false, why: "malformed" };
  }
  const nonce = part(nonceText);
  const sealed = part(sealedText);
  if (
    nonce === undefined ||
    sealed === undefined ||
    nonce.length !== NONCE_BYTES ||
    sealed.length < TAG_BYTES + 1 ||
    sealed.length > TOKEN_MAX_BYTES + TAG_BYTES
  ) {
    return { ok: false, why: "malformed" };
  }
  const key = keyOf(keys, keyId);
  if (key === undefined) {
    return { ok: false, why: "unknown-key" };
  }
  // Outside the try: an owner that is not two UUIDs is the caller's fault,
  // as it is when sealing, and must not pass for a value that is not authentic.
  const bound = authenticated(keyId, owner);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(bound);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]);
    return { ok: true, token: plain.toString("utf8") };
  } catch {
    // The tag did not hold: another row's value, another key's, or a changed byte.
    return { ok: false, why: "not-authentic" };
  }
}
