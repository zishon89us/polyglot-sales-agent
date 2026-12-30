// Signing in over HTTP, against PostgreSQL (M4 unit U4, part two): the
// cases of the design note docs/design/notes/m4-u4-signing-in.md that the
// API decides, by their numbers. The rows' own cases are the database
// package's (`signin.test.ts` there).

import { createHash } from "node:crypto";
import {
  INVITATION_LIFETIME_MS,
  LOCKOUT,
  logTo,
  RESET_EMAIL_JOB,
  RESET_LIFETIME_MS,
  SESSION,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  changeOwnName,
  type Database,
  inviteOwner,
  issueLink,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { CSRF_HEADER, registerAuth, sourceOf } from "./auth.ts";
import { sessionOf } from "./guard.ts";
import { HASH_GATE, HashGate } from "./hash-gate.ts";
import { type Hasher, scryptHasher } from "./password.ts";
import { createApiServer } from "./server.ts";
import { SessionLimiter } from "./session-limit.ts";

const ORIGIN = "https://dashboard.example.com";
const OWNER = "owner-a@example.com";
const PASSWORD = "correct horse local-only";
const MIN = 60_000;

let database: TestDatabase;
let pool: pg.Pool;
let crossPool: pg.Pool;
let app: Database;
let cross: Database;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;
let owner: string;
let ownerHash: string;

// Cheap parameters, and a count of every hash made or checked.
const cheap = scryptHasher({ ln: 4, r: 8, p: 1 });
let hashes: string[] = [];
const hasher: Hasher = {
  hash: (password) => {
    hashes.push("hash");
    return cheap.hash(password);
  },
  verify: (password, stored) => {
    hashes.push(`verify ${stored}`);
    return cheap.verify(password, stored);
  },
  needsRehash: (stored) => cheap.needsRehash(stored),
};
const lines: Record<string, unknown>[] = [];
const log = logTo("api", (line) => lines.push(JSON.parse(line)));
/** The test's clock, in milliseconds after the database's time when the test began. */
let T0 = 0;
let moved = 0;
const clock = () => new Date(T0 + moved);
let made = 0;
/** The identifiers and tokens handed out, in order: 32 bytes of 1, of 2, and so on. */
const random = () => {
  made += 1;
  return Buffer.alloc(32, made);
};

let server: FastifyInstance;
/** Resolves when the main server's work begun after an answer is over. */
let settled: () => Promise<void> = async () => undefined;
async function serve(options: { origin?: string | undefined; gate?: HashGate } = {}) {
  const built = createApiServer({ trustedProxies: false, log });
  await registerAuth(built, {
    app,
    authCross: cross,
    origin: "origin" in options ? options.origin : ORIGIN,
    hasher,
    gate: options.gate ?? new HashGate(),
    log,
    now: clock,
    random,
  });
  await built.ready();
  return built;
}

/** A link's token as the email carries it, and the hash its row holds. */
const tokenOf = (n: number) => {
  const bytes = Buffer.alloc(32, n);
  return { text: bytes.toString("base64url"), hash: createHash("sha256").update(bytes).digest() };
};

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 8 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 4 });
  app = adopt(APP_ROLE, pool);
  cross = adopt(CROSS_ROLE, crossPool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, pool, "a", "+15550100");
  b = await seedTenant(seeding, pool, "b", "+15550101");
  ownerHash = await cheap.hash(PASSWORD);
  const read = await administrator.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    OWNER,
  ]);
  owner = read.rows[0]?.id as string;
  server = createApiServer({ trustedProxies: false, log });
  ({ settled } = await registerAuth(server, {
    app,
    authCross: cross,
    origin: ORIGIN,
    hasher,
    gate: new HashGate(),
    log,
    now: clock,
    random,
  }));
  await server.ready();
}, 30_000);

afterAll(async () => {
  await server.close();
  await pool.end();
  await crossPool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE jobs, source_limits, sign_in_state, user_sessions");
  await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query("DELETE FROM auth_tokens");
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM users WHERE email NOT LIKE 'owner-%' OR email IS NULL");
  await administrator.query("UPDATE users SET password_hash = $1 WHERE email LIKE 'owner-%'", [
    ownerHash,
  ]);
  const now = await administrator.query<{ now: Date }>("SELECT clock_timestamp() AS now");
  T0 = new Date(now.rows[0]?.now ?? Number.NaN).getTime();
  moved = 0;
  made = 0;
  hashes = [];
  lines.length = 0;
});

interface Sent {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly cookie: string | undefined;
  readonly headers: Record<string, unknown>;
}
async function send(
  method: "GET" | "POST" | "PUT",
  path: string,
  options: {
    body?: unknown;
    origin?: string | null;
    cookie?: string;
    csrf?: string;
    ip?: string;
    on?: FastifyInstance;
    raw?: string;
  } = {},
): Promise<Sent> {
  const headers: Record<string, string> = {};
  if (options.origin !== null) {
    headers["origin"] = options.origin ?? ORIGIN;
  }
  if (options.cookie !== undefined) {
    headers["cookie"] = options.cookie;
  }
  if (options.csrf !== undefined) {
    headers[CSRF_HEADER] = options.csrf;
  }
  if (options.body !== undefined || options.raw !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await (options.on ?? server).inject({
    method,
    url: `/api/v1${path}`,
    headers,
    remoteAddress: options.ip ?? "192.0.2.1",
    ...(options.raw !== undefined
      ? { payload: options.raw }
      : options.body === undefined
        ? {}
        : { payload: JSON.stringify(options.body) }),
  });
  const set = response.headers["set-cookie"];
  return {
    status: response.statusCode,
    body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>),
    cookie: Array.isArray(set) ? set.join("\n") : set,
    headers: response.headers,
  };
}
const signIn = (
  email: string,
  password: string,
  options: Parameters<typeof send>[2] = {},
): Promise<Sent> => send("POST", "/auth/sign-in", { ...options, body: { email, password } });
/** The name=value of a cookie that was set, to send back. */
const pair = (sent: Sent): string => (sent.cookie ?? "").split(";")[0] ?? "";
const FAILED = {
  type: "about:blank",
  title: "The email or password is wrong, or there were too many attempts",
  status: 401,
  code: "sign-in-failed",
};
const actions = async () =>
  (
    await administrator.query<{ action: string }>(
      "SELECT action FROM audit_log WHERE subject_type = 'user' ORDER BY action",
    )
  ).rows.map((row) => row.action);
const sessionCount = async () =>
  Number((await administrator.query("SELECT count(*) AS n FROM user_sessions")).rows[0]?.n);
const failures = async () =>
  (
    await administrator.query<{ n: number; locked: boolean }>(
      "SELECT cardinality(failures) AS n, locked_until IS NOT NULL AS locked FROM sign_in_state WHERE user_id = $1",
      [owner],
    )
  ).rows[0];

describe("signing in (A1 to A16)", () => {
  test("A1: the right password: 200, the session's body, and the cookie as ADR 0008 has it", async () => {
    const sent = await signIn(OWNER, PASSWORD);
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      user: { id: owner, email: OWNER, role: "owner", status: "active", display_name: null },
      tenant_id: a.tenantId,
      // The second 32 bytes handed out; the first are the identifier.
      csrf_token: Buffer.alloc(32, 2).toString("base64url"),
      expires_at: expect.any(String),
    });
    expect(sent.cookie).toBe(
      `__Host-session=${Buffer.alloc(32, 1).toString("base64url")}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure`,
    );
    expect(SESSION.totalMs / 1000).toBe(43_200);
    expect(sent.headers["cache-control"]).toBe("no-store");
    // P3: exactly one hash, against the user's.
    expect(hashes).toEqual([`verify ${ownerHash}`]);
    expect(await actions()).toEqual(["sign-in.succeeded"]);
    // Only the identifier's hash is stored.
    const row = await administrator.query<{ session_id_hash: Buffer }>(
      "SELECT session_id_hash FROM user_sessions",
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]?.session_id_hash.equals(Buffer.alloc(32, 1))).toBe(false);
  });

  test("A2, A5, A6, A7: a wrong password, an unknown address, a removed user's and one not yet accepted are answered alike, each after exactly one hash", async () => {
    await administrator.query(
      "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'invited@example.com', 'agent')",
      [a.tenantId],
    );
    const gone = await administrator.query<{ id: string }>(
      "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'gone@example.com', $2, 'agent') RETURNING id",
      [a.tenantId, ownerHash],
    );
    await administrator.query(
      "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1",
      [gone.rows[0]?.id],
    );
    const answers: Sent[] = [];
    const counts: number[] = [];
    for (const [email, password] of [
      [OWNER, "a wrong password local-only"],
      ["nobody@example.com", PASSWORD],
      ["gone@example.com", PASSWORD],
      ["invited@example.com", PASSWORD],
    ] as const) {
      hashes = [];
      answers.push(await signIn(email, password));
      counts.push(hashes.length);
    }
    for (const sent of answers) {
      expect(sent.status).toBe(401);
      expect(sent.body).toEqual(FAILED);
      // No cookie is set or cleared.
      expect(sent.cookie).toBeUndefined();
    }
    expect(counts).toEqual([1, 1, 1, 1]);
    // Only the wrong password of a real account is counted and written.
    expect(await actions()).toEqual(["sign-in.failed"]);
    expect(await failures()).toEqual({ n: 1, locked: false });
    expect(await sessionCount()).toBe(0);
  });

  test("A5: an unknown address leaves one line, and no line of any request holds an address or a password", async () => {
    await signIn("nobody@example.com", PASSWORD);
    await signIn(OWNER, PASSWORD);
    expect(lines.filter((line) => line["event"] === "sign-in-refused")).toEqual([
      expect.objectContaining({ level: "info", code: "unknown-address" }),
    ]);
    const all = JSON.stringify(lines);
    expect(all).not.toContain("example.com");
    expect(all).not.toContain("correct horse");
    expect(lines.filter((line) => line["event"] === "request")).toHaveLength(2);
  });

  test("A3, A4: the fifth wrong password locks; then the right one is refused too, against the dummy, and nothing more is counted", async () => {
    for (let n = 0; n < LOCKOUT.failures; n += 1) {
      moved = n * 1_000;
      expect((await signIn(OWNER, "a wrong password local-only")).body).toEqual(FAILED);
    }
    expect(await failures()).toEqual({ n: 0, locked: true });
    expect(await actions()).toEqual([
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.locked",
    ]);
    hashes = [];
    moved = 10_000;
    const locked = await signIn(OWNER, PASSWORD);
    expect(locked.status).toBe(401);
    expect(locked.body).toEqual(FAILED);
    // One hash, and not against the user's: the lock was read before it.
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).not.toBe(`verify ${ownerHash}`);
    expect(await actions()).toHaveLength(6);
    // At the lock's end the account is open.
    moved = 4_000 + LOCKOUT.lockMs;
    expect((await signIn(OWNER, PASSWORD)).status).toBe(200);
  });

  test("A8, S1: a source's twenty-first attempt in fifteen minutes is 429 with Retry-After, before any hash; another source is not held", async () => {
    for (let n = 0; n < 20; n += 1) {
      await signIn("nobody@example.com", PASSWORD);
    }
    hashes = [];
    moved = 30_000;
    const held = await signIn(OWNER, PASSWORD);
    expect(held.status).toBe(429);
    expect(held.body).toEqual({
      type: "about:blank",
      title: "Too many attempts; try again later",
      status: 429,
      code: "rate-limited",
    });
    expect(held.headers["retry-after"]).toBe("870");
    expect(hashes).toEqual([]);
    expect(await sessionCount()).toBe(0);
    expect((await signIn(OWNER, PASSWORD, { ip: "192.0.2.2" })).status).toBe(200);
    // Two addresses in one /64 are one source; a third outside it is another.
    expect((await signIn(OWNER, PASSWORD, { ip: "2001:db8:0:1::1" })).status).toBe(200);
    for (let n = 0; n < 19; n += 1) {
      await signIn("nobody@example.com", PASSWORD, { ip: `2001:db8:0:1::${n + 2}` });
    }
    expect((await signIn(OWNER, PASSWORD, { ip: "2001:db8:0:1:ffff::9" })).status).toBe(429);
    expect((await signIn(OWNER, PASSWORD, { ip: "2001:db8:0:2::1" })).status).toBe(200);
  });

  test("A9, P4: with the gate full the answer is 503 busy with Retry-After 5, nothing is counted against the account, and the source's attempt is", async () => {
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1, waiting: { "sign-in": 0, other: 0 } });
    const busy = await serve({ gate });
    // The server's own dummy hash, made as it starts, is not a request's.
    await new Promise((resolve) => setTimeout(resolve, 50));
    hashes = [];
    let free: () => void = () => undefined;
    const holding = gate.run("other", () => new Promise<void>((resolve) => (free = resolve)));
    try {
      const sent = await signIn(OWNER, "a wrong password local-only", { on: busy });
      expect(sent.status).toBe(503);
      expect(sent.body).toEqual({
        type: "about:blank",
        title: "Too much is being done at once; try again shortly",
        status: 503,
        code: "busy",
      });
      expect(sent.headers["retry-after"]).toBe("5");
      expect(hashes).toEqual([]);
      expect(await failures()).toBeUndefined();
      expect(await actions()).toEqual([]);
      const counted = await administrator.query(
        "SELECT cardinality(recent) AS n FROM source_limits",
      );
      expect(counted.rows).toEqual([{ n: 1 }]);
    } finally {
      free();
      await holding;
      await busy.close();
    }
  });

  test("A11: the stored hash changes between the check and the judgment: checked once more, against the new one", async () => {
    const other = await cheap.hash("another password local-only");
    // The hash is changed while the first check runs.
    const swapping: Hasher = {
      ...hasher,
      verify: async (password, stored) => {
        const matched = await hasher.verify(password, stored);
        if (stored === ownerHash) {
          await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
            owner,
            other,
          ]);
        }
        return matched;
      },
    };
    const built = createApiServer({ trustedProxies: false });
    await registerAuth(built, {
      app,
      authCross: cross,
      origin: ORIGIN,
      hasher: swapping,
      gate: new HashGate(),
      now: clock,
      random,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    hashes = [];
    try {
      // The old password matched the old hash, and is wrong against the new one.
      const old = await signIn(OWNER, PASSWORD, { on: built });
      expect(old.body).toEqual(FAILED);
      expect(hashes).toEqual([`verify ${ownerHash}`, `verify ${other}`]);
      expect(await failures()).toEqual({ n: 1, locked: false });
      // The new password is right against the new hash.
      await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
        owner,
        ownerHash,
      ]);
      const fresh = await signIn(OWNER, "another password local-only", { on: built });
      expect(fresh.status).toBe(200);
    } finally {
      await built.close();
    }
  });

  test("A12: signed in again with a live cookie, of this user or of another tenant's: a new cookie, and the old session is gone", async () => {
    const first = await signIn(OWNER, PASSWORD);
    const second = await signIn(OWNER, PASSWORD, { cookie: pair(first) });
    expect(second.status).toBe(200);
    expect(pair(second)).not.toBe(pair(first));
    expect(await sessionCount()).toBe(1);
    expect((await send("GET", "/session", { cookie: pair(first) })).status).toBe(401);
    // Another tenant's user signs in on the same browser.
    const third = await signIn("owner-b@example.com", PASSWORD, { cookie: pair(second) });
    expect(third.status).toBe(200);
    expect(third.body["tenant_id"]).toBe(b.tenantId);
    expect(await sessionCount()).toBe(1);
    expect((await send("GET", "/session", { cookie: pair(second) })).status).toBe(401);
    // A refused sign-in ends nothing.
    await signIn(OWNER, "a wrong password local-only", { cookie: pair(third) });
    expect((await send("GET", "/session", { cookie: pair(third) })).status).toBe(200);
  });

  test("a session identifier sent before sign-in is never the one in use after it", async () => {
    const planted = `__Host-session=${Buffer.alloc(32, 9).toString("base64url")}`;
    const sent = await signIn(OWNER, PASSWORD, { cookie: planted });
    expect(sent.status).toBe(200);
    expect(pair(sent)).not.toBe(planted);
    expect((await send("GET", "/session", { cookie: planted })).status).toBe(401);
  });

  test("A14, A15, P1, P2: an address in upper case, and a password in another normal form, are the same address and the same password", async () => {
    const composed = `caf${String.fromCodePoint(0xe9)} au lait local-only`;
    const decomposed = `cafe${String.fromCodePoint(0x301)} au lait local-only`;
    expect(composed).not.toBe(decomposed);
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      owner,
      await cheap.hash(composed),
    ]);
    expect((await signIn("Owner-A@Example.COM", decomposed)).status).toBe(200);
    expect((await signIn(OWNER, composed)).status).toBe(200);
  });

  test("P6: a weaker stored hash is replaced at a successful sign-in, and only then", async () => {
    const weak = await scryptHasher({ ln: 2, r: 8, p: 1 }).hash(PASSWORD);
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [owner, weak]);
    await signIn(OWNER, "a wrong password local-only");
    const stored = async () =>
      (await administrator.query("SELECT password_hash FROM users WHERE id = $1", [owner])).rows[0]
        ?.password_hash as string;
    expect(await stored()).toBe(weak);
    hashes = [];
    expect((await signIn(OWNER, PASSWORD)).status).toBe(200);
    expect(await stored()).toMatch(/^\$scrypt\$ln=4,r=8,p=1\$/);
    expect(hashes).toEqual([`verify ${weak}`, "hash"]);
    expect((await signIn(OWNER, PASSWORD)).status).toBe(200);
    // Only for a password that matched: a wrong one against a weak hash is one hash, and no new one.
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [owner, weak]);
    hashes = [];
    await signIn(OWNER, "a wrong password local-only");
    expect(hashes).toEqual([`verify ${weak}`]);
  });

  test.each([
    ["no body", undefined, 400],
    ["not JSON", "{", 400],
    ["an array", "[]", 400],
    ["an unknown field", JSON.stringify({ email: OWNER, password: PASSWORD, tenant: "x" }), 400],
    ["a field missing", JSON.stringify({ email: OWNER }), 400],
    ["an address that is not text", JSON.stringify({ email: 7, password: PASSWORD }), 422],
    ["what is not an address", JSON.stringify({ email: "owner", password: PASSWORD }), 422],
    [
      "an address over 254 bytes",
      JSON.stringify({ email: `${"a".repeat(250)}@example.com`, password: PASSWORD }),
      422,
    ],
    ["a password that is not text", JSON.stringify({ email: OWNER, password: null }), 422],
    [
      "a password over 1,024 bytes",
      JSON.stringify({ email: OWNER, password: "p".repeat(1025) }),
      422,
    ],
    [
      "a password of half a character",
      JSON.stringify({ email: OWNER, password: `${String.fromCharCode(0xd83d)} local-only-pw` }),
      422,
    ],
  ])(
    "a body that is %s is refused before anything is counted or hashed",
    async (_name, raw, status) => {
      const sent = await send("POST", "/auth/sign-in", raw === undefined ? {} : { raw });
      expect(sent.status).toBe(status);
      expect(sent.body["code"]).toBe(status === 400 ? "malformed" : "validation-failed");
      if (status === 422) {
        expect(sent.body["errors"]).toEqual([
          expect.objectContaining({ field: expect.stringMatching(/^(email|password)$/) }),
        ]);
      }
      expect(JSON.stringify(sent.body)).not.toContain("example.com");
      expect(hashes).toEqual([]);
      expect((await administrator.query("SELECT 1 FROM source_limits")).rows).toEqual([]);
    },
  );

  test("a body over 16 KiB is refused unread; an address with a letter of another script that folds to ours is not ours", async () => {
    const big = await send("POST", "/auth/sign-in", {
      raw: JSON.stringify({ email: OWNER, password: PASSWORD, pad: "x".repeat(17 * 1024) }),
    });
    expect(big.status).toBe(400);
    expect(big.body["code"]).toBe("malformed");
    // U+212A, the Kelvin sign, becomes "k" in lower case.
    const kelvin = await signIn(`${String.fromCodePoint(0x212a)}owner-a@example.com`, PASSWORD);
    expect(kelvin.status).toBe(422);
    expect(hashes).toEqual([]);
  });

  test("P7: a row waited for too long is 503 busy with Retry-After 1; any other fault is 503 unavailable, with one line that holds a code and no words", async () => {
    for (const [fault, code, retry] of [
      [
        Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" }),
        "busy",
        "1",
      ],
      [new Error(`could not reach ${OWNER}`), "unavailable", undefined],
    ] as const) {
      const failing = createApiServer({ trustedProxies: false, log });
      await registerAuth(failing, {
        app,
        authCross: cross,
        origin: ORIGIN,
        hasher: {
          ...hasher,
          verify: async () => {
            throw fault;
          },
        },
        gate: new HashGate(),
        log,
      });
      lines.length = 0;
      try {
        const sent = await signIn(OWNER, PASSWORD, { on: failing });
        expect(sent.status).toBe(503);
        expect(sent.body["code"]).toBe(code);
        expect(sent.headers["retry-after"]).toBe(retry);
        expect(JSON.stringify(sent.body)).not.toContain("example.com");
        expect(JSON.stringify(lines)).not.toContain("example.com");
        expect(lines.filter((line) => line["event"] === "dashboard-unavailable")).toEqual(
          code === "busy" ? [] : [expect.objectContaining({ level: "error", code: "Error" })],
        );
      } finally {
        await failing.close();
      }
    }
  });

  test("if the dummy hash cannot be made, the server does not start: an unknown address is never answered otherwise than a known one", async () => {
    const built = createApiServer({ trustedProxies: false });
    await expect(
      registerAuth(built, {
        app,
        authCross: cross,
        origin: ORIGIN,
        hasher: {
          ...hasher,
          hash: async () => {
            throw new Error("no memory for it");
          },
        },
        gate: new HashGate(),
      }),
    ).rejects.toThrow("no memory for it");
    await built.close();
  });

  test("P1: a password of exactly 1,024 bytes is hashed like any other, and a short one too", async () => {
    expect((await signIn(OWNER, "p".repeat(1024))).body).toEqual(FAILED);
    expect((await signIn(OWNER, "short")).body).toEqual(FAILED);
    expect(hashes).toHaveLength(2);
  });
});

describe("the session on every request (N1 to N6), and signing out", () => {
  let cookie: string;
  let csrf: string;
  beforeEach(async () => {
    const sent = await signIn(OWNER, PASSWORD);
    cookie = pair(sent);
    csrf = sent.body["csrf_token"] as string;
    // The row's own times are the database's, a little after T0: the test's clock starts on them.
    const row = await administrator.query<{ at: Date }>(
      `UPDATE user_sessions SET created_at = date_trunc('milliseconds', created_at),
                                last_used_at = date_trunc('milliseconds', created_at)
       RETURNING created_at AS at`,
    );
    T0 = new Date(row.rows[0]?.at ?? Number.NaN).getTime();
    moved = 0;
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  });
  const CLEARED = "__Host-session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure";
  const UNAUTHENTICATED = {
    type: "about:blank",
    title: "Sign in to continue",
    status: 401,
    code: "unauthenticated",
  };

  test("N4: getSession answers the user, the tenant, the forgery token and when the session ends", async () => {
    moved = 1_000;
    const sent = await send("GET", "/session", { cookie, origin: null });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      user: { id: owner, email: OWNER, role: "owner", status: "active", display_name: null },
      tenant_id: a.tenantId,
      csrf_token: csrf,
      expires_at: new Date(T0 + SESSION.idleMs).toISOString(),
    });
    expect(sent.cookie).toBeUndefined();
    expect(sent.headers["cache-control"]).toBe("no-store");
  });

  describe("a user's own display name (design note M4 U11b, N1 and N3)", () => {
    beforeEach(async () => {
      await administrator.query("UPDATE users SET display_name = NULL");
      await administrator.query("DELETE FROM audit_log WHERE action = 'user.name-changed'");
    });
    const rename = (display_name: unknown, extra: Record<string, unknown> = {}) =>
      send("PUT", "/session/display-name", { cookie, csrf, body: { display_name, ...extra } });
    const nameOf = async (email = OWNER): Promise<string | null> =>
      (
        await administrator.query<{ display_name: string | null }>(
          "SELECT display_name FROM users WHERE email = $1",
          [email],
        )
      ).rows[0]?.display_name ?? null;
    const changes = async (): Promise<unknown[]> =>
      (
        await administrator.query(
          `SELECT subject_id, actor_user_id, details FROM audit_log
           WHERE action = 'user.name-changed' ORDER BY created_at`,
        )
      ).rows;

    test("the user sets their own name: the answer is their session with it, as the rule stored it, and the audit log says that it changed and not to what", async () => {
      moved = 1_000;
      const sent = await rename("  Omar   Farouk ");
      expect(sent.status).toBe(200);
      expect(sent.body).toEqual({
        user: {
          id: owner,
          email: OWNER,
          role: "owner",
          status: "active",
          display_name: "Omar Farouk",
        },
        tenant_id: a.tenantId,
        csrf_token: csrf,
        expires_at: new Date(T0 + SESSION.idleMs).toISOString(),
      });
      expect(await nameOf()).toBe("Omar Farouk");
      expect((await send("GET", "/session", { cookie })).body["user"]).toMatchObject({
        display_name: "Omar Farouk",
      });
      expect(await changes()).toEqual([{ subject_id: owner, actor_user_id: owner, details: {} }]);
    });

    test("the name they have, sent again, writes nothing", async () => {
      moved = 1_000;
      await rename("Omar");
      expect((await rename("Omar")).status).toBe(200);
      expect((await rename(" Omar ")).status).toBe(200);
      expect(await changes()).toHaveLength(1);
    });

    test("a name that cannot be one is 422 at its field and nothing changes; a body that could say whose name is malformed", async () => {
      moved = 1_000;
      await rename("Omar");
      for (const name of ["", "omar@example.com", "1234", "Omar\tFarouk", "you", 7, null]) {
        const sent = await rename(name);
        expect(sent.status, String(name)).toBe(422);
        expect(sent.body["errors"]).toEqual([
          {
            field: "display_name",
            message: "cannot be used as a name",
            allowed:
              '1 to 60 characters with at least one letter, no "@" and no hidden or control characters',
          },
        ]);
      }
      for (const extra of [{ user_id: owner }, { id: owner }, { email: OWNER }]) {
        expect((await rename("Somebody", extra)).status).toBe(400);
      }
      // Nothing that was typed is in a line the API wrote.
      expect(JSON.stringify(lines)).not.toMatch(/omar@example|Farouk|Somebody/);
      expect((await send("PUT", "/session/display-name", { cookie, csrf, body: {} })).status).toBe(
        400,
      );
      expect(await nameOf()).toBe("Omar");
      expect(await changes()).toHaveLength(1);
    });

    test("nobody else's name changes, in this tenant or another", async () => {
      moved = 1_000;
      await administrator.query("UPDATE users SET display_name = 'Before' WHERE id <> $1", [owner]);
      await rename("Omar");
      expect(
        (
          await administrator.query<{ display_name: string }>(
            "SELECT DISTINCT display_name FROM users WHERE id <> $1",
            [owner],
          )
        ).rows,
      ).toEqual([{ display_name: "Before" }]);
    });

    test("the sixth change in 24 hours is 429 with the time to wait, and nothing is written; a day after the first it is taken again", async () => {
      moved = 1_000;
      for (const name of ["One", "Two", "Three", "Four", "Five"]) {
        moved += 60_000;
        expect((await rename(name)).status).toBe(200);
      }
      moved += 60_000;
      const sixth = await rename("Six");
      expect(sixth.status).toBe(429);
      expect(Number(sixth.headers["retry-after"])).toBeGreaterThan(23 * 60 * 60);
      expect(await nameOf()).toBe("Five");
      expect(await changes()).toHaveLength(5);
      // A day after the first change. The session of this test ran out long
      // before, so the change is made by the function the route calls.
      expect(
        await changeOwnName(app, a.tenantId, owner, "Six", new Date(T0 + 61_000 + 24 * 60 * MIN)),
      ).toEqual({ kind: "changed" });
    });

    test("without the forgery token, and signed out, it is refused", async () => {
      moved = 1_000;
      expect(
        (await send("PUT", "/session/display-name", { cookie, body: { display_name: "Omar" } }))
          .status,
      ).toBe(403);
      expect(
        (await send("PUT", "/session/display-name", { body: { display_name: "Omar" } })).status,
      ).toBe(401);
      expect(await nameOf()).toBeNull();
    });
  });

  test("N1: no cookie is 401 with nothing cleared; a malformed one, or one that is no session's, is 401 and cleared", async () => {
    const none = await send("GET", "/session");
    expect(none.status).toBe(401);
    expect(none.body).toEqual(UNAUTHENTICATED);
    expect(none.cookie).toBeUndefined();
    for (const value of [
      "__Host-session=short",
      `__Host-session=${"!".repeat(43)}`,
      `__Host-session=${Buffer.alloc(32, 77).toString("base64url")}`,
      `__Host-session=${cookie.split("=")[1]}x`,
    ]) {
      const sent = await send("GET", "/session", { cookie: value });
      expect(sent.status, value).toBe(401);
      expect(sent.cookie, value).toBe(CLEARED);
    }
    // A cookie of another name is no cookie of ours.
    expect((await send("GET", "/session", { cookie: cookie.replace("__Host-", "") })).cookie).toBe(
      undefined,
    );
    // Ours among others is found.
    expect((await send("GET", "/session", { cookie: `theme=dark; ${cookie}; x=1` })).status).toBe(
      200,
    );
  });

  test("N2, N5: used every half hour the session lives on; an hour after its last use it has ended, is deleted and the cookie is cleared", async () => {
    moved = 30 * MIN;
    expect((await send("GET", "/session", { cookie })).body["expires_at"]).toBe(
      new Date(T0 + 30 * MIN + SESSION.idleMs).toISOString(),
    );
    moved = 30 * MIN + SESSION.idleMs - 1;
    expect((await send("GET", "/session", { cookie })).status).toBe(200);
    moved += SESSION.idleMs;
    const ended = await send("GET", "/session", { cookie });
    expect(ended.status).toBe(401);
    expect(ended.body).toEqual(UNAUTHENTICATED);
    expect(ended.cookie).toBe(CLEARED);
    expect(await sessionCount()).toBe(0);
  });

  test("N3: twelve hours after it was made the session has ended, however lately it was used", async () => {
    for (moved = 30 * MIN; moved < SESSION.totalMs; moved += 30 * MIN) {
      expect((await send("GET", "/session", { cookie })).status).toBe(200);
    }
    moved = SESSION.totalMs;
    expect((await send("GET", "/session", { cookie })).status).toBe(401);
  });

  test("N6: a removed user's cookie is no session", async () => {
    const agent = await administrator.query<{ id: string }>(
      "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'agent@example.com', $2, 'agent') RETURNING id",
      [a.tenantId, ownerHash],
    );
    const sent = await signIn("agent@example.com", PASSWORD);
    expect((await send("GET", "/session", { cookie: pair(sent) })).body["user"]).toMatchObject({
      role: "agent",
    });
    await administrator.query(
      "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1",
      [agent.rows[0]?.id],
    );
    expect((await send("GET", "/session", { cookie: pair(sent) })).status).toBe(401);
    expect((await send("GET", "/session", { cookie })).status).toBe(200);
  });

  test("signOut: 204, the session deleted, the cookie cleared, written by the user; a second time is 401", async () => {
    const out = await send("POST", "/auth/sign-out", { cookie, csrf });
    expect(out.status).toBe(204);
    expect(out.cookie).toBe(CLEARED);
    expect(await sessionCount()).toBe(0);
    expect(await actions()).toEqual(["sign-out"]);
    const again = await send("POST", "/auth/sign-out", { cookie, csrf });
    expect(again.status).toBe(401);
    expect((await send("GET", "/session", { cookie })).status).toBe(401);
  });

  test("F1 to F3 on signOut: the origin first, then the session, then the token; each refusal leaves the session alone", async () => {
    // F1, with a good session and token.
    for (const origin of [
      null,
      "null",
      "https://dashboard.example.com/",
      "http://dashboard.example.com",
      "https://dashboard.example.com:8443",
      "https://evil.example",
      "https://dashboard.example.com.evil.example",
      "HTTPS://DASHBOARD.EXAMPLE.COM",
    ]) {
      const sent = await send("POST", "/auth/sign-out", { cookie, csrf, origin });
      expect(sent.status, String(origin)).toBe(403);
      expect(sent.body["code"], String(origin)).toBe("csrf-failed");
    }
    // F2 before F3: no session and no token is 401, not 403.
    expect((await send("POST", "/auth/sign-out")).status).toBe(401);
    // F3.
    const other = await signIn("owner-b@example.com", PASSWORD);
    for (const token of [
      undefined,
      "",
      "short",
      Buffer.alloc(32, 0).toString("base64url"),
      other.body["csrf_token"] as string,
      `${csrf}x`,
    ]) {
      const sent = await send("POST", "/auth/sign-out", {
        cookie,
        ...(token === undefined ? {} : { csrf: token }),
      });
      expect(sent.status, String(token)).toBe(403);
      expect(sent.body).toEqual({
        type: "about:blank",
        title: "The request did not come from the dashboard",
        status: 403,
        code: "csrf-failed",
      });
    }
    expect((await send("GET", "/session", { cookie })).status).toBe(200);
    expect(await actions()).toEqual(["sign-in.succeeded"]);
  });

  test("a GET changes nothing but the session's own bookkeeping, and needs neither the origin nor the token", async () => {
    const before = await administrator.query(
      "SELECT (SELECT count(*) FROM audit_log) AS audit, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM source_limits) AS sources",
    );
    moved = 5 * MIN;
    expect((await send("GET", "/session", { cookie, origin: null })).status).toBe(200);
    expect((await send("GET", "/session", { cookie, origin: "https://evil.example" })).status).toBe(
      200,
    );
    const after = await administrator.query(
      "SELECT (SELECT count(*) FROM audit_log) AS audit, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM source_limits) AS sources",
    );
    expect(after.rows).toEqual(before.rows);
  });
});

describe("the forgery check on the public routes, and the dashboard's address", () => {
  test("F1: sign-in from anywhere but the dashboard's origin is refused before its body is looked at", async () => {
    for (const origin of [null, "null", "https://evil.example", "http://dashboard.example.com"]) {
      const sent = await signIn(OWNER, PASSWORD, { origin });
      expect(sent.status).toBe(403);
      expect(sent.body["code"]).toBe("csrf-failed");
    }
    // Even a body that could not be read.
    expect((await send("POST", "/auth/sign-in", { raw: "{", origin: null })).status).toBe(403);
    expect(hashes).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM source_limits")).rows).toEqual([]);
  });

  test("with no dashboard address set, every request that changes something is refused: nobody can sign in", async () => {
    const unset = await serve({ origin: undefined });
    try {
      for (const origin of [null, ORIGIN, "undefined", ""]) {
        expect((await signIn(OWNER, PASSWORD, { on: unset, origin })).status).toBe(403);
      }
      expect((await send("GET", "/session", { on: unset })).status).toBe(401);
    } finally {
      await unset.close();
    }
  });

  test("an http dashboard (development) gives the plain cookie, without Secure", async () => {
    const plain = await serve({ origin: "http://127.0.0.1:3001" });
    try {
      const sent = await signIn(OWNER, PASSWORD, { on: plain, origin: "http://127.0.0.1:3001" });
      expect(sent.status).toBe(200);
      expect(sent.cookie).toMatch(
        /^session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/,
      );
      expect((await send("GET", "/session", { on: plain, cookie: pair(sent) })).status).toBe(200);
      // The other server's cookie name is not this one's.
      expect(
        (await send("GET", "/session", { on: plain, cookie: `__Host-${pair(sent)}` })).status,
      ).toBe(401);
    } finally {
      await plain.close();
    }
  });

  test("L8, L9 on the routes as built: a session over its count is refused the session route and still signs out; another session is not touched", async () => {
    const built = createApiServer({
      trustedProxies: false,
      sessionLimiter: new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 }),
      sessionLimitNow: () => 0,
    });
    await registerAuth(built, {
      app,
      authCross: cross,
      origin: ORIGIN,
      hasher,
      gate: new HashGate(),
      now: clock,
      random,
    });
    try {
      const first = await signIn(OWNER, PASSWORD, { on: built });
      const second = await signIn(OWNER, PASSWORD, { on: built });
      const cookie = pair(first);
      expect((await send("GET", "/session", { cookie, on: built })).status).toBe(200);
      const refused = await send("GET", "/session", { cookie, on: built });
      expect(refused.status).toBe(429);
      expect(refused.headers["retry-after"]).toBe("60");
      // The same user's other session has a count of its own.
      expect((await send("GET", "/session", { cookie: pair(second), on: built })).status).toBe(200);
      const out = await send("POST", "/auth/sign-out", {
        cookie,
        csrf: first.body["csrf_token"] as string,
        on: built,
      });
      expect(out.status).toBe(204);
    } finally {
      await built.close();
    }
  });

  test("F1 and no-store are the whole server's under /api/v1: a later unit's route in a scope of its own has them, and so has a path that matches nothing", async () => {
    const built = createApiServer({ trustedProxies: false });
    await registerAuth(built, {
      app,
      authCross: cross,
      origin: ORIGIN,
      hasher,
      gate: new HashGate(),
      now: clock,
      random,
    });
    let reached = 0;
    await built.register(
      async (scope) => {
        scope.post("/things", { config: { role: "agent" } }, async (request, reply) => {
          reached += 1;
          return reply.code(200).send({ user: sessionOf(request).user.id });
        });
      },
      { prefix: "/api/v1" },
    );
    built.post("/elsewhere", async (_request, reply) => reply.code(200).send({ ok: true }));
    try {
      const signedIn = await signIn(OWNER, PASSWORD, { on: built });
      const cookie = pair(signedIn);
      const csrf = signedIn.body["csrf_token"] as string;
      for (const origin of [null, "https://evil.example"]) {
        const sent = await send("POST", "/things", { on: built, cookie, csrf, origin, body: {} });
        expect(sent.status).toBe(403);
        expect(sent.body["code"]).toBe("csrf-failed");
        expect(sent.headers["cache-control"]).toBe("no-store");
      }
      expect(reached).toBe(0);
      const good = await send("POST", "/things", { on: built, cookie, csrf, body: {} });
      expect(good.status).toBe(200);
      expect(good.headers["cache-control"]).toBe("no-store");
      expect(reached).toBe(1);
      // A path that matches no route, by every method that changes something.
      for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
        for (const url of ["/api/v1/nothing", "/api/v1/", "/api/v1/auth/sign-in/more"]) {
          const sent = await built.inject({ method, url });
          expect(sent.statusCode, `${method} ${url}`).toBe(403);
          expect(sent.headers["cache-control"], `${method} ${url}`).toBe("no-store");
        }
      }
      // A path written another way never reaches the route without the origin.
      for (const url of [
        "/api/v1/%74hings",
        "/api/v1/things?x=1",
        "/api/v1/things/",
        "/api//v1/things",
      ]) {
        await built.inject({ method: "POST", url, payload: {} });
        expect(reached, url).toBe(1);
      }
      // Outside /api/v1 neither applies.
      const outside = await built.inject({ method: "POST", url: "/elsewhere" });
      expect(outside.statusCode).toBe(200);
      expect(outside.headers["cache-control"]).toBeUndefined();
      const lookalike = await built.inject({ method: "POST", url: "/api/v10/x" });
      expect(lookalike.statusCode).toBe(404);
    } finally {
      await built.close();
    }
  });

  test("signing out with the JSON type named and no body is not a malformed request", async () => {
    const signedIn = await signIn(OWNER, PASSWORD);
    const sent = await server.inject({
      method: "POST",
      url: "/api/v1/auth/sign-out",
      headers: {
        origin: ORIGIN,
        cookie: pair(signedIn),
        [CSRF_HEADER]: signedIn.body["csrf_token"] as string,
        "content-type": "application/json",
      },
    });
    expect(sent.statusCode).toBe(204);
  });

  test("no route here takes a tenant from the request", async () => {
    const sent = await signIn(OWNER, PASSWORD);
    const spoofed = await server.inject({
      method: "GET",
      url: `/api/v1/session?tenant_id=${b.tenantId}`,
      headers: { cookie: pair(sent), "x-tenant-id": b.tenantId },
    });
    expect(JSON.parse(spoofed.body).tenant_id).toBe(a.tenantId);
  });

  test("an unknown path under /api/v1, and the unbuilt routes, are 404 without repeating anything", async () => {
    for (const path of ["/auth/passwords", "/auth/invitations", "/nothing"]) {
      const sent = await send("POST", path, { body: {} });
      expect(sent.status).toBe(404);
      expect(JSON.stringify(sent.body)).not.toContain(path);
      expect(sent.headers["cache-control"]).toBe("no-store");
    }
  });
});

describe("the source a limit counts (section 4)", () => {
  test.each([
    ["192.0.2.1", "4:192.0.2.1"],
    ["::ffff:192.0.2.1", "4:192.0.2.1"],
    ["::ffff:c000:201", "4:192.0.2.1"],
    ["0:0:0:0:0:ffff:192.0.2.1", "4:192.0.2.1"],
    ["2001:db8:0:1::1", "6:2001:db8:0:1"],
    ["2001:DB8:0:1:ffff:ffff:ffff:ffff", "6:2001:db8:0:1"],
    ["2001:db8:0:2::1", "6:2001:db8:0:2"],
    ["2001:db8::", "6:2001:db8:0:0"],
    ["::1", "6:0:0:0:0"],
    ["::", "6:0:0:0:0"],
    ["fe80::1%eth0", "6:fe80:0:0:0"],
    // Not IPv4 written as IPv6: the 96 bits before are not the mark.
    ["64:ff9b::192.0.2.1", "6:64:ff9b:0:0"],
    ["", "unknown"],
    ["not an address", "unknown"],
    ["192.0.2.1:8080", "unknown"],
    ["1.2.3", "unknown"],
  ])("%j is counted as %j", (address, source) => {
    expect(sourceOf(address)).toBe(source);
  });
});

describe("accepting an invitation; confirming a reset (T1 to T11)", () => {
  const NEW = "noor@example.com";
  const CHOSEN = "a chosen password local-only";
  let tokenId: string;
  const link = tokenOf(41);
  beforeEach(async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW);
    tokenId = invited.kind === "invited" ? invited.tokenId : "";
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    // The row's own time is the database's, a little after T0: the test's clock starts after it.
    const row = await administrator.query<{ at: Date }>(
      "SELECT created_at AS at FROM auth_tokens WHERE id = $1",
      [tokenId],
    );
    T0 = new Date(row.rows[0]?.at ?? Number.NaN).getTime() + 1;
    await issueLink(app, a.tenantId, tokenId, "invitation", link.hash, clock());
    hashes = [];
  });
  const NAME = "Sara Khan";
  const accept = (
    token: string,
    password: string,
    options: Parameters<typeof send>[2] = {},
    display_name: unknown = NAME,
  ) =>
    send("POST", "/auth/invitations/accept", {
      ...options,
      body: { token, password, display_name },
    });
  const confirm = (token: string, password: string) =>
    send("POST", "/auth/password-reset/confirm", { body: { token, password } });
  const INVALID = {
    type: "about:blank",
    title: "This link has been used, has expired or is not a link of ours",
    status: 410,
    code: "link-invalid",
  };
  /** A reset for tenant a's owner, asked for over HTTP, with its link issued as the worker would. */
  async function reset(n: number) {
    const asked = await send("POST", "/auth/password-reset/request", { body: { email: OWNER } });
    expect(asked.status).toBe(202);
    await settled();
    const row = await administrator.query<{ id: string }>(
      "SELECT id FROM auth_tokens WHERE kind = 'reset' AND token_hash IS NULL ORDER BY created_at DESC LIMIT 1",
    );
    const id = row.rows[0]?.id as string;
    const made = tokenOf(n);
    expect((await issueLink(app, a.tenantId, id, "reset", made.hash, clock())).kind).toBe("issued");
    return made;
  }

  test("T1: a valid invitation and a password of twelve characters: 204, the account has its password, nobody is signed in, and the person can then sign in", async () => {
    moved = 1_000;
    const sent = await accept(link.text, "twelve chars");
    expect(sent.status).toBe(204);
    expect(sent.cookie).toBeUndefined();
    expect(sent.headers["cache-control"]).toBe("no-store");
    // One hash, of the new password.
    expect(hashes).toEqual(["hash"]);
    expect(await sessionCount()).toBe(0);
    expect(await actions()).toEqual(["user.invitation-accepted"]);
    const signedIn = await signIn(NEW, "twelve chars");
    expect(signedIn.status).toBe(200);
    expect(signedIn.body["user"]).toMatchObject({ email: NEW, role: "owner" });
    expect(signedIn.body["tenant_id"]).toBe(a.tenantId);
  });

  test("T2: a password of eleven characters, or over 1,024 bytes, is 422 and the link is not used", async () => {
    moved = 1_000;
    for (const password of ["eleven char", "p".repeat(1025), 7, null]) {
      const sent = await send("POST", "/auth/invitations/accept", {
        body: { token: link.text, password, display_name: NAME },
      });
      expect(sent.status).toBe(422);
      expect(sent.body["errors"]).toEqual([
        {
          field: "password",
          message: "cannot be used as a password",
          allowed: "12 characters or more, and at most 1,024 bytes",
        },
      ]);
    }
    expect(hashes).toEqual([]);
    expect((await accept(link.text, CHOSEN)).status).toBe(204);
  });

  test("T3: an unknown token, a used link, a reset's token at the invitation's route and the other way: one answer, and no hash is made", async () => {
    moved = 1_000;
    const other = await reset(42);
    hashes = [];
    expect((await accept(tokenOf(99).text, CHOSEN)).body).toEqual(INVALID);
    expect((await accept(other.text, CHOSEN)).body).toEqual(INVALID);
    expect((await confirm(link.text, CHOSEN)).body).toEqual(INVALID);
    expect(hashes).toEqual([]);
    expect((await accept(link.text, CHOSEN)).status).toBe(204);
    hashes = [];
    const again = await accept(link.text, CHOSEN);
    expect(again.status).toBe(410);
    expect(again.body).toEqual(INVALID);
    expect(hashes).toEqual([]);
  });

  test("a token that is not a link's token in form is 422; a body with another field is 400", async () => {
    for (const token of ["short", `${link.text}x`, "!".repeat(43), 7]) {
      const sent = await send("POST", "/auth/invitations/accept", {
        body: { token, password: CHOSEN, display_name: NAME },
      });
      expect(sent.status).toBe(422);
      expect(sent.body["errors"]).toEqual([{ field: "token", message: "is not a link's token" }]);
    }
    const extra = await send("POST", "/auth/invitations/accept", {
      body: { token: link.text, password: CHOSEN, display_name: NAME, tenant_id: b.tenantId },
    });
    expect(extra.status).toBe(400);
    expect(hashes).toEqual([]);
  });

  describe("the name given with an invitation (design note M4 U11b, N2)", () => {
    const nameOf = async (): Promise<string | null> =>
      (
        await administrator.query<{ display_name: string | null }>(
          "SELECT display_name FROM users WHERE email = $1",
          [NEW],
        )
      ).rows[0]?.display_name ?? null;
    const REFUSED = [
      {
        field: "display_name",
        message: "cannot be used as a name",
        allowed:
          '1 to 60 characters with at least one letter, no "@" and no hidden or control characters',
      },
    ];

    test("with no name the request is malformed; the link is not used and no password is hashed", async () => {
      moved = 1_000;
      const sent = await send("POST", "/auth/invitations/accept", {
        body: { token: link.text, password: CHOSEN },
      });
      expect(sent.status).toBe(400);
      expect(hashes).toEqual([]);
      expect(await nameOf()).toBeNull();
      expect((await accept(link.text, CHOSEN)).status).toBe(204);
    });

    test("a name that cannot be one is 422 at its field, which never repeats it; the link is not used and no password is hashed", async () => {
      moved = 1_000;
      for (const name of [
        "",
        "   ",
        "sara@example.com",
        "12345",
        "a".repeat(61),
        "Sara\nKhan",
        "another user",
        7,
        null,
      ]) {
        const sent = await accept(link.text, CHOSEN, {}, name);
        expect(sent.status, String(name)).toBe(422);
        expect(sent.body["errors"]).toEqual(REFUSED);
      }
      expect(hashes).toEqual([]);
      expect(await nameOf()).toBeNull();
      // Nothing that was typed is in a line the API wrote.
      expect(JSON.stringify(lines)).not.toMatch(/sara@example|12345|another user/);
      expect((await accept(link.text, CHOSEN)).status).toBe(204);
    });

    test("the name is stored as the rule makes it, with the password, and the session answers it", async () => {
      moved = 1_000;
      expect((await accept(link.text, CHOSEN, {}, "  Sara   Khan ")).status).toBe(204);
      expect(await nameOf()).toBe("Sara Khan");
      const signedIn = await signIn(NEW, CHOSEN);
      expect(signedIn.status).toBe(200);
      expect(signedIn.body["user"]).toMatchObject({ email: NEW, display_name: "Sara Khan" });
    });

    test("a reset has no field for a name: with one it is malformed, and with none it changes no name", async () => {
      moved = 1_000;
      await administrator.query("UPDATE users SET display_name = 'Omar' WHERE email = $1", [OWNER]);
      const other = await reset(42);
      hashes = [];
      const named = await send("POST", "/auth/password-reset/confirm", {
        body: { token: other.text, password: CHOSEN, display_name: "Somebody Else" },
      });
      expect(named.status).toBe(400);
      expect(hashes).toEqual([]);
      expect((await confirm(other.text, CHOSEN)).status).toBe(204);
      expect(
        (
          await administrator.query<{ display_name: string | null }>(
            "SELECT display_name FROM users WHERE email = $1",
            [OWNER],
          )
        ).rows[0]?.display_name,
      ).toBe("Omar");
    });
  });

  test("T4: a link used twice at the same moment: one 204, one 410", async () => {
    moved = 1_000;
    const both = await Promise.all([accept(link.text, CHOSEN), accept(link.text, CHOSEN)]);
    expect(both.map((sent) => sent.status).sort()).toEqual([204, 410]);
    expect(await actions()).toEqual(["user.invitation-accepted"]);
  });

  test("T5: a link works until the last millisecond before its time, and not at it", async () => {
    moved = INVITATION_LIFETIME_MS;
    expect((await accept(link.text, CHOSEN)).body).toEqual(INVALID);
    moved = INVITATION_LIFETIME_MS - 1;
    expect((await accept(link.text, CHOSEN)).status).toBe(204);
  });

  test("T6, T8, T9: a removed user's link, a replaced invitation, and a link whose job ran again", async () => {
    moved = 1_000;
    // T9: the job ran again and stored another hash; the first token is dead, the second works.
    const second = tokenOf(43);
    await issueLink(app, a.tenantId, tokenId, "invitation", second.hash, clock());
    expect((await accept(link.text, CHOSEN)).body).toEqual(INVALID);
    // T8: a newer invitation replaced the row.
    const newer = await inviteOwner(app, a.tenantId, NEW);
    expect((await accept(second.text, CHOSEN)).body).toEqual(INVALID);
    // T6: the user is removed.
    const third = tokenOf(44);
    await issueLink(
      app,
      a.tenantId,
      newer.kind === "invited" ? newer.tokenId : "",
      "invitation",
      third.hash,
      clock(),
    );
    await administrator.query("UPDATE users SET removed_at = now() WHERE email = $1", [NEW]);
    expect((await accept(third.text, CHOSEN)).body).toEqual(INVALID);
  });

  test("T7: a reset confirmed: 204, the new password signs in and the old does not, every session is ended, the other reset is dead and the lock is lifted", async () => {
    const before = await signIn(OWNER, PASSWORD);
    for (let n = 0; n < LOCKOUT.failures; n += 1) {
      await signIn(OWNER, "a wrong password local-only");
    }
    expect((await failures())?.locked).toBe(true);
    moved = 10_000;
    const one = await reset(45);
    const two = await reset(46);
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    moved = 12_000;
    const sent = await confirm(one.text, CHOSEN);
    expect(sent.status).toBe(204);
    expect(sent.cookie).toBeUndefined();
    expect(await actions()).toEqual(["password.reset-completed"]);
    expect(await sessionCount()).toBe(0);
    expect((await send("GET", "/session", { cookie: pair(before) })).status).toBe(401);
    expect((await confirm(two.text, CHOSEN)).body).toEqual(INVALID);
    expect((await confirm(one.text, CHOSEN)).body).toEqual(INVALID);
    // The lock is lifted: the new password signs in at once, the old one does not.
    expect((await signIn(OWNER, PASSWORD)).status).toBe(401);
    expect((await signIn(OWNER, CHOSEN)).status).toBe(200);
  });

  test("a reset's link lasts one hour", async () => {
    const made = await reset(47);
    const issuedAt = moved;
    moved = issuedAt + RESET_LIFETIME_MS;
    expect((await confirm(made.text, CHOSEN)).body).toEqual(INVALID);
    moved = issuedAt + RESET_LIFETIME_MS - 1;
    expect((await confirm(made.text, CHOSEN)).status).toBe(204);
  });

  test("T11, P1: a password given in another normal form is the same password afterwards", async () => {
    moved = 1_000;
    const apart = `cafe${String.fromCodePoint(0x301)} au lait local-only`;
    const together = `caf${String.fromCodePoint(0xe9)} au lait local-only`;
    expect((await accept(link.text, apart)).status).toBe(204);
    expect((await signIn(NEW, together)).status).toBe(200);
  });

  test("F1, P4: the confirmations are held to the dashboard's origin; with the others' line full they are 503 busy and the link is not used", async () => {
    moved = 1_000;
    for (const origin of [null, "https://evil.example"]) {
      expect((await accept(link.text, CHOSEN, { origin })).status).toBe(403);
    }
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1, waiting: { "sign-in": 8, other: 0 } });
    const busy = await serve({ gate });
    let free: () => void = () => undefined;
    const holding = gate.run("sign-in", () => new Promise<void>((resolve) => (free = resolve)));
    try {
      const sent = await accept(link.text, CHOSEN, { on: busy });
      expect(sent.status).toBe(503);
      expect(sent.body["code"]).toBe("busy");
      expect(sent.headers["retry-after"]).toBe("5");
    } finally {
      free();
      await holding;
      await busy.close();
    }
    expect((await accept(link.text, CHOSEN)).status).toBe(204);
  });
});

describe("asking for a reset (Q1 to Q7)", () => {
  const ask = (email: unknown, options: Parameters<typeof send>[2] = {}) =>
    send("POST", "/auth/password-reset/request", { ...options, body: { email } });
  const resets = async () =>
    Number(
      (await administrator.query("SELECT count(*) AS n FROM auth_tokens WHERE kind = 'reset'"))
        .rows[0]?.n,
    );
  const jobs = async () =>
    (await administrator.query("SELECT type, tenant_id FROM jobs ORDER BY id")).rows;

  test("Q1, Q2, Q3: a user with a password, an unknown address, a removed user's and one not yet accepted are answered alike; only the first is written", async () => {
    await administrator.query(
      "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'invited@example.com', 'agent')",
      [a.tenantId],
    );
    const answers: Sent[] = [];
    for (const email of [
      OWNER,
      "nobody@example.com",
      "invited@example.com",
      "Owner-B@Example.com",
    ]) {
      answers.push(await ask(email));
    }
    for (const sent of answers) {
      expect(sent.status).toBe(202);
      expect(sent.body).toEqual({ status: "accepted" });
      expect(sent.cookie).toBeUndefined();
    }
    await settled();
    const queued = await jobs();
    expect(queued.map((job) => job.type)).toEqual([RESET_EMAIL_JOB, RESET_EMAIL_JOB]);
    expect(queued.map((job) => job.tenant_id).sort()).toEqual([a.tenantId, b.tenantId].sort());
    expect(await actions()).toEqual(["password.reset-requested", "password.reset-requested"]);
    // No hash is made, and no line holds an address.
    expect(hashes).toEqual([]);
    expect(JSON.stringify(lines)).not.toContain("example.com");
  });

  test("the answer does not wait for the lookup: nothing is written when it is sent", async () => {
    const sent = await ask(OWNER);
    expect(sent.status).toBe(202);
    expect(await resets()).toBe(0);
    await settled();
    expect(await resets()).toBe(1);
  });

  test("the lookup begins only when the answer has left", async () => {
    const events: string[] = [];
    const spied = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
    const query = spied.query.bind(spied) as (...given: unknown[]) => unknown;
    (spied as unknown as { query: (...given: unknown[]) => unknown }).query = (...given) => {
      if (String(given[0]).includes("FROM users")) {
        events.push("lookup");
      }
      return query(...given);
    };
    const built = createApiServer({ trustedProxies: false });
    // Registered first, so it runs before the route's own hook begins the work.
    built.addHook("onResponse", async () => {
      events.push("answered");
    });
    const auth = await registerAuth(built, {
      app,
      authCross: adopt(CROSS_ROLE, spied),
      origin: ORIGIN,
      hasher,
      gate: new HashGate(),
    });
    try {
      expect((await ask(OWNER, { on: built })).status).toBe(202);
      await auth.settled();
      expect(events).toEqual(["answered", "lookup"]);
      expect(await resets()).toBe(1);
    } finally {
      await built.close();
      await spied.end();
    }
  });

  test("a server that is stopping waits for the work begun after an answer, before its pools are closed", async () => {
    const built = createApiServer({ trustedProxies: false });
    await registerAuth(built, {
      app,
      authCross: cross,
      origin: ORIGIN,
      hasher,
      gate: new HashGate(),
    });
    // The user's row is held, so the work cannot finish until it is let go.
    const holder = await database.administrator();
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [owner]);
    try {
      expect((await ask(OWNER, { on: built })).status).toBe(202);
      expect(await resets()).toBe(0);
      let closed = false;
      const closing = built.close().then(() => {
        closed = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(closed).toBe(false);
      await holder.query("ROLLBACK");
      await closing;
      expect(await resets()).toBe(1);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
    }
  });

  test("a body of another type is refused unread, whatever its size", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded"]) {
      const sent = await server.inject({
        method: "POST",
        url: "/api/v1/auth/password-reset/request",
        headers: { origin: ORIGIN, "content-type": type },
        payload: `email=${OWNER}&pad=${"x".repeat(500_000)}`,
      });
      expect(sent.statusCode).toBe(400);
      expect(JSON.parse(sent.body).code).toBe("malformed");
    }
    await settled();
    expect(await resets()).toBe(0);
  });

  test("Q4, S5: the fourth request for one user within an hour writes nothing, and is answered as the others", async () => {
    for (let n = 0; n < 4; n += 1) {
      expect((await ask(OWNER, { ip: `192.0.2.${n + 10}` })).status).toBe(202);
      await settled();
    }
    expect(await resets()).toBe(3);
  });

  test("Q5, S2: a source's sixth request in an hour is 429 with Retry-After, and writes nothing", async () => {
    for (let n = 0; n < 5; n += 1) {
      expect((await ask("nobody@example.com")).status).toBe(202);
    }
    moved = 60_000;
    const held = await ask(OWNER);
    expect(held.status).toBe(429);
    expect(held.body["code"]).toBe("rate-limited");
    expect(held.headers["retry-after"]).toBe("3540");
    await settled();
    expect(await resets()).toBe(0);
    // Sign-in is counted apart.
    expect((await signIn(OWNER, PASSWORD)).status).toBe(200);
  });

  test("Q7: a locked account can ask", async () => {
    for (let n = 0; n < LOCKOUT.failures; n += 1) {
      await signIn(OWNER, "a wrong password local-only");
    }
    expect((await ask(OWNER)).status).toBe(202);
    await settled();
    expect(await resets()).toBe(1);
  });

  test("a failure after the answer leaves one line with a code, and the answer was the same", async () => {
    const failing = createApiServer({ trustedProxies: false });
    const broken = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 1 });
    await broken.end();
    const built = await registerAuth(failing, {
      app: adopt(APP_ROLE, broken),
      authCross: cross,
      origin: ORIGIN,
      hasher,
      gate: new HashGate(),
      log,
    });
    lines.length = 0;
    try {
      const sent = await ask(OWNER, { on: failing });
      expect(sent.status).toBe(202);
      expect(sent.body).toEqual({ status: "accepted" });
      await built.settled();
      expect(lines.filter((line) => line["event"] === "dashboard-unavailable")).toEqual([
        expect.objectContaining({ level: "error", code: expect.any(String) }),
      ]);
      expect(JSON.stringify(lines)).not.toContain("example.com");
    } finally {
      await failing.close();
    }
  });

  test.each([
    ["no body", undefined, 400],
    ["another field", { email: OWNER, tenant_id: "x" }, 400],
    ["not text", { email: 7 }, 422],
    ["not an address", { email: "owner" }, 422],
  ])("a body that is %s is refused, uncounted", async (_name, body, status) => {
    const sent = await send(
      "POST",
      "/auth/password-reset/request",
      body === undefined ? {} : { body },
    );
    expect(sent.status).toBe(status);
    expect((await administrator.query("SELECT 1 FROM source_limits")).rows).toEqual([]);
  });

  test("F1: asking is held to the dashboard's origin", async () => {
    expect((await ask(OWNER, { origin: null })).status).toBe(403);
    expect((await ask(OWNER, { origin: "https://evil.example" })).status).toBe(403);
    await settled();
    expect(await resets()).toBe(0);
  });
});

describe("a changed password (section 8; K7)", () => {
  const CHOSEN = "a chosen password local-only";
  let cookie: string;
  let csrf: string;
  let other: Sent;
  beforeEach(async () => {
    other = await signIn(OWNER, PASSWORD);
    const sent = await signIn(OWNER, PASSWORD);
    cookie = pair(sent);
    csrf = sent.body["csrf_token"] as string;
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    hashes = [];
  });
  const change = (
    current_password: unknown,
    new_password: unknown,
    options: Parameters<typeof send>[2] = {},
  ) =>
    send("POST", "/auth/password", {
      cookie,
      csrf,
      ...options,
      body: { current_password, new_password },
    });
  const WRONG = [
    { field: "current_password", message: "is wrong, or there were too many attempts" },
  ];

  test("the right current password: 204; the new one signs in and the old does not; the other sessions end and this one stays; a pending reset is dead", async () => {
    await send("POST", "/auth/password-reset/request", { body: { email: OWNER } });
    await settled();
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    const sent = await change(PASSWORD, CHOSEN);
    expect(sent.status).toBe(204);
    // One hash to check the current password, one to make the new.
    expect(hashes).toEqual([`verify ${ownerHash}`, "hash"]);
    expect(await actions()).toEqual(["password.changed"]);
    expect((await send("GET", "/session", { cookie })).status).toBe(200);
    expect((await send("GET", "/session", { cookie: pair(other) })).status).toBe(401);
    expect((await administrator.query("SELECT 1 FROM auth_tokens")).rows).toEqual([]);
    expect((await signIn(OWNER, PASSWORD, { ip: "192.0.2.9" })).status).toBe(401);
    expect((await signIn(OWNER, CHOSEN, { ip: "192.0.2.9" })).status).toBe(200);
  });

  test("K7: a wrong current password is 422 naming the field, after one hash, and is counted; the fifth locks, and then the right one is refused the same way, against the dummy", async () => {
    for (let n = 0; n < LOCKOUT.failures; n += 1) {
      moved = n * 1_000;
      const sent = await change("a wrong password local-only", CHOSEN);
      expect(sent.status).toBe(422);
      expect(sent.body["errors"]).toEqual(WRONG);
    }
    expect(hashes).toHaveLength(LOCKOUT.failures);
    expect(await failures()).toEqual({ n: 0, locked: true });
    hashes = [];
    moved = 10_000;
    const locked = await change(PASSWORD, CHOSEN);
    expect(locked.status).toBe(422);
    expect(locked.body["errors"]).toEqual(WRONG);
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).not.toBe(`verify ${ownerHash}`);
    // The session it came with is not ended, and the password is as it was.
    expect((await send("GET", "/session", { cookie })).status).toBe(200);
    moved = 4_000 + LOCKOUT.lockMs;
    expect((await change(PASSWORD, CHOSEN)).status).toBe(204);
  });

  test("P1: a new password under twelve characters or over 1,024 bytes is 422 before any hash, and nothing is counted", async () => {
    for (const next of ["eleven char", "p".repeat(1025), 7]) {
      const sent = await change(PASSWORD, next);
      expect(sent.status).toBe(422);
      expect(sent.body["errors"]).toEqual([
        {
          field: "new_password",
          message: "cannot be used as a password",
          allowed: "12 characters or more, and at most 1,024 bytes",
        },
      ]);
    }
    expect((await change(7, CHOSEN)).body["errors"]).toEqual([
      { field: "current_password", message: "is not a password" },
    ]);
    expect(
      (await send("POST", "/auth/password", { cookie, csrf, body: { new_password: CHOSEN } }))
        .status,
    ).toBe(400);
    expect(hashes).toEqual([]);
    expect(await failures()).toBeUndefined();
  });

  test("F1 to F3: without the origin 403, without a session 401, without the token 403; nothing is hashed or changed", async () => {
    expect((await change(PASSWORD, CHOSEN, { origin: null })).status).toBe(403);
    expect(
      (
        await send("POST", "/auth/password", {
          body: { current_password: PASSWORD, new_password: CHOSEN },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await send("POST", "/auth/password", {
          cookie,
          body: { current_password: PASSWORD, new_password: CHOSEN },
        })
      ).status,
    ).toBe(403);
    // Another user's token with this user's cookie.
    const stranger = await signIn("owner-b@example.com", PASSWORD);
    hashes = [];
    expect(
      (await change(PASSWORD, CHOSEN, { csrf: stranger.body["csrf_token"] as string })).status,
    ).toBe(403);
    expect(hashes).toEqual([]);
    expect((await signIn(OWNER, PASSWORD)).status).toBe(200);
  });

  test("P4: a changed password waits in the others' line, not the sign-ins': with that line full it is 503 busy, and nothing is counted", async () => {
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1, waiting: { "sign-in": 8, other: 0 } });
    const busy = await serve({ gate });
    let free: () => void = () => undefined;
    const holding = gate.run("sign-in", () => new Promise<void>((resolve) => (free = resolve)));
    try {
      const sent = await change("a wrong password local-only", CHOSEN, { on: busy });
      expect(sent.status).toBe(503);
      expect(sent.body["code"]).toBe("busy");
      expect(await failures()).toBeUndefined();
    } finally {
      free();
      await holding;
      await busy.close();
    }
  });

  test("a new password that is the current one is taken like any other: the other sessions end", async () => {
    expect((await change(PASSWORD, PASSWORD)).status).toBe(204);
    expect((await send("GET", "/session", { cookie: pair(other) })).status).toBe(401);
    expect((await signIn(OWNER, PASSWORD, { ip: "192.0.2.9" })).status).toBe(200);
  });

  test("the password changed is the session's user's and nobody else's", async () => {
    expect((await change(PASSWORD, CHOSEN)).status).toBe(204);
    expect((await signIn("owner-b@example.com", PASSWORD)).status).toBe(200);
    expect((await signIn("owner-b@example.com", CHOSEN)).status).toBe(401);
  });
});
