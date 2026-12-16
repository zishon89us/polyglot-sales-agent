// A password's hash (ADR 0008, "Password hashing"): scrypt from Node's
// own `crypto`, stored as a PHC string with its parameters, so that the
// parameters can be raised later and an old hash told from a new one.
//
// Nothing here limits how many hashes run at once: each takes 64 MiB at
// the current parameters, and `hash-gate.ts` is what holds them to two.

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export interface ScryptParameters {
  /** log2 of the cost N. */
  readonly ln: number;
  readonly r: number;
  readonly p: number;
}

/** N = 2^16, r = 8, p = 2: 64 MiB and about 220 ms on the reference machine (ADR 0008). */
export const CURRENT_PARAMETERS: ScryptParameters = { ln: 16, r: 8, p: 2 };

/**
 * The most a stored hash may ask for. A row that says more is not
 * checked at all: a hash is never made at a cost a stored string names
 * beyond what this code would itself store.
 */
const MOST: ScryptParameters = { ln: 16, r: 8, p: 2 };
/** In the call, since Node's default of 32 MiB refuses N = 2^16 with r = 8 (ADR 0008). */
const MAXMEM = 128 * 1024 * 1024;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

const PHC =
  /^\$scrypt\$ln=([0-9]{1,2}),r=([0-9]{1,2}),p=([0-9]{1,2})\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

/** What `apps/api` needs of a hash. A test passes a cheap one that counts its calls. */
export interface Hasher {
  /** A new hash of the password, with a new salt and the current parameters. */
  hash(password: string): Promise<string>;
  /**
   * Whether the password is the one the stored string was made from.
   * Never rejects. For a string that is not a hash of ours it is false
   * **after one hash at the current cost**, so that a bad row answers as
   * slowly as a good one and is not told apart by its speed.
   */
  verify(password: string, stored: string): Promise<boolean>;
  /** Whether the stored string was made with weaker parameters than the current ones (P6). */
  needsRehash(stored: string): boolean;
}

function derive(password: string, salt: Buffer, parameters: ScryptParameters): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      KEY_BYTES,
      { N: 2 ** parameters.ln, r: parameters.r, p: parameters.p, maxmem: MAXMEM },
      (error, key) => (error === null ? resolve(key) : reject(error)),
    );
  });
}

/** The parts of a stored string, or `undefined` if it is not one of ours or asks for more than `MOST`. */
function parse(
  stored: string,
): { parameters: ScryptParameters; salt: Buffer; key: Buffer } | undefined {
  const found = PHC.exec(stored);
  if (found === null) {
    return undefined;
  }
  const parameters = { ln: Number(found[1]), r: Number(found[2]), p: Number(found[3]) };
  if (
    parameters.ln < 1 ||
    parameters.r < 1 ||
    parameters.p < 1 ||
    parameters.ln > MOST.ln ||
    parameters.r > MOST.r ||
    parameters.p > MOST.p
  ) {
    return undefined;
  }
  return {
    parameters,
    salt: Buffer.from(found[4] as string, "base64"),
    key: Buffer.from(found[5] as string, "base64"),
  };
}

/** For the hash that is run and thrown away when a stored string is not one of ours. */
const NO_SALT = Buffer.alloc(SALT_BYTES);

const unpadded = (bytes: Buffer): string => bytes.toString("base64").replace(/=+$/, "");

/** The hasher the API runs with. `parameters` is for tests, which cannot spend 64 MiB a hash. */
export function scryptHasher(parameters: ScryptParameters = CURRENT_PARAMETERS): Hasher {
  return {
    async hash(password) {
      const salt = randomBytes(SALT_BYTES);
      const key = await derive(password, salt, parameters);
      return `$scrypt$ln=${parameters.ln},r=${parameters.r},p=${parameters.p}$${unpadded(salt)}$${unpadded(key)}`;
    },
    async verify(password, stored) {
      const parts = parse(stored);
      try {
        if (parts === undefined) {
          await derive(password, NO_SALT, parameters);
          return false;
        }
        const key = await derive(password, parts.salt, parts.parameters);
        return key.length === parts.key.length && timingSafeEqual(key, parts.key);
      } catch {
        // Parameters this build of OpenSSL refuses, or no memory for them:
        // not a match, and not a fault of the request's.
        return false;
      }
    },
    needsRehash(stored) {
      const parts = parse(stored);
      return (
        parts !== undefined &&
        (parts.parameters.ln < parameters.ln ||
          parts.parameters.r < parameters.r ||
          parts.parameters.p < parameters.p)
      );
    },
  };
}
