// Signing in, as rows (M4 unit U4, part one): the cases of the design
// note docs/design/notes/m4-u4-signing-in.md that the database decides,
// by their numbers. The API's own cases (hashing, cookies, the forgery
// checks) are part two's.

import { createHash } from "node:crypto";
import {
  INVITATION_LIFETIME_MS,
  LOCKOUT,
  RESET_EMAIL_JOB,
  RESET_LIFETIME_MS,
  SESSION,
  SOURCE_LIMITS,
} from "@polyglot-sales-agent/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CROSS_ROLE,
  countSourceAttempt,
  type Database,
  endSession,
  findLink,
  findSession,
  findUserByAddress,
  finishPasswordChange,
  finishSignIn,
  inviteOwner,
  issueLink,
  readLink,
  readPasswordState,
  requestReset,
  useLink,
  useSession,
} from "../src/index.ts";
import {
  adopt,
  createTestDatabase,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let crossPool: pg.Pool;
let app: Database;
let cross: Database;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;
/** Tenant a's owner, who has a password. */
let owner: string;
let stored: string;

const MIN = 60_000;
const OWNER = "owner-a@example.com";
const NEW = "noor@example.com";
const OTHER_HASH = "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5";
const hashOf = (text: string) => createHash("sha256").update(text).digest();
let serial = 0;
/** A session's identifier hash and forgery token, new for each call. */
const fresh = () => {
  serial += 1;
  return { idHash: hashOf(`session ${serial}`), csrfToken: hashOf(`csrf ${serial}`) };
};
/** The test's clock: the database's time when the test began, moved by the test. */
let T0: number;
const at = (ms: number) => new Date(T0 + ms);

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 8 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 8 });
  app = adopt(APP_ROLE, pool);
  cross = adopt(CROSS_ROLE, crossPool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, pool, "a", "+15550100");
  b = await seedTenant(seeding, pool, "b", "+15550101");
  const read = await administrator.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE email = $1",
    [OWNER],
  );
  owner = read.rows[0]?.id as string;
  stored = read.rows[0]?.password_hash as string;
}, 30_000);

afterAll(async () => {
  await pool.end();
  await crossPool.end();
  await database.drop();
});

// Each test starts from the seed: one owner with a password in each tenant.
beforeEach(async () => {
  await administrator.query("TRUNCATE jobs, source_limits, sign_in_state, user_sessions");
  await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query("DELETE FROM auth_tokens");
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM users WHERE email NOT LIKE 'owner-%' OR email IS NULL");
  await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [owner, stored]);
  const now = await administrator.query<{ now: Date }>("SELECT clock_timestamp() AS now");
  T0 = new Date(now.rows[0]?.now ?? Number.NaN).getTime();
});

/** A second user of tenant a, an agent with the owner's password hash, whom a test may remove. */
async function second(): Promise<string> {
  const made = await administrator.query<{ id: string }>(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'second@example.com', $2, 'agent') RETURNING id",
    [a.tenantId, stored],
  );
  return made.rows[0]?.id as string;
}
const remove = (userId: string) =>
  administrator.query("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [
    userId,
  ]);
const wrong = () => ({ checked: stored, matched: false });
const right = () => ({ checked: stored, matched: true });
const fail = (ms: number) =>
  finishSignIn(app, a.tenantId, owner, wrong(), fresh(), { now: at(ms) });
const succeed = (ms: number) =>
  finishSignIn(app, a.tenantId, owner, right(), fresh(), { now: at(ms) });
const state = async () =>
  (
    await administrator.query<{ failures: Date[]; locked_until: Date | null }>(
      "SELECT failures, locked_until FROM sign_in_state WHERE user_id = $1",
      [owner],
    )
  ).rows[0];
const actions = async () =>
  (
    await administrator.query<{ action: string; actor: boolean; subject_id: string }>(
      `SELECT action, actor_user_id IS NOT NULL AS actor, subject_id FROM audit_log
       WHERE subject_type = 'user' ORDER BY created_at, id`,
    )
  ).rows
    .map((row) => `${row.action}${row.actor ? " by the user" : ""}`)
    // Entries of one transaction share a time: by name then, which puts a failure before its lock.
    .sort((x, y) =>
      x.startsWith("sign-in.") && y.startsWith("sign-in.") ? x.localeCompare(y) : 0,
    );
const sessions = async () =>
  (
    await administrator.query<{ id: string }>("SELECT id FROM user_sessions ORDER BY created_at")
  ).rows.map((row) => row.id);

describe("looking across tenants before a tenant is known (section 3)", () => {
  test("an address names the user who is not removed, in whichever tenant", async () => {
    expect(await findUserByAddress(cross, OWNER)).toEqual({ tenantId: a.tenantId, userId: owner });
    expect((await findUserByAddress(cross, "owner-b@example.com"))?.tenantId).toBe(b.tenantId);
    expect(await findUserByAddress(cross, "nobody@example.com")).toBeUndefined();
  });

  test("A13: a removed user's row is never the one found; the person invited again is, once they have a password", async () => {
    const first = await inviteOwner(app, a.tenantId, NEW);
    await administrator.query(
      "ALTER TABLE users DISABLE TRIGGER USER; UPDATE users SET removed_at = now() WHERE email = 'noor@example.com'; ALTER TABLE users ENABLE TRIGGER USER",
    );
    // A6: nobody present holds the address.
    expect(await findUserByAddress(cross, NEW)).toBeUndefined();
    const second = await inviteOwner(app, b.tenantId, NEW);
    expect(first.kind === "invited" && second.kind === "invited").toBe(true);
    // Invited is not yet found (migration 0026: only a user who can sign in is); with a password, found.
    expect(await findUserByAddress(cross, NEW)).toBeUndefined();
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      second.kind === "invited" ? second.userId : "",
      OTHER_HASH,
    ]);
    expect(await findUserByAddress(cross, NEW)).toEqual({
      tenantId: b.tenantId,
      userId: second.kind === "invited" ? second.userId : "",
    });
  });

  test("a session and a link are found by their hash, with their tenant and nothing more", async () => {
    const session = fresh();
    const made = await finishSignIn(app, a.tenantId, owner, right(), session);
    expect(await findSession(cross, session.idHash)).toEqual({
      tenantId: a.tenantId,
      sessionId: made.kind === "signed-in" ? made.sessionId : "",
    });
    expect(await findSession(cross, hashOf("no session"))).toBeUndefined();
    const invited = await inviteOwner(app, b.tenantId, NEW);
    const tokenId = invited.kind === "invited" ? invited.tokenId : "";
    await issueLink(app, b.tenantId, tokenId, "invitation", hashOf("token"));
    expect(await findLink(cross, hashOf("token"))).toEqual({ tenantId: b.tenantId, tokenId });
    expect(await findLink(cross, hashOf("no token"))).toBeUndefined();
  });

  test.each([
    ["users", "password_hash"],
    ["users", "role"],
    ["user_sessions", "csrf_token"],
    ["user_sessions", "user_id"],
    ["user_sessions", "last_used_at"],
    ["auth_tokens", "used_at"],
    ["auth_tokens", "user_id"],
    ["auth_tokens", "kind"],
    ["auth_tokens", "expires_at"],
  ])("the cross-tenant role cannot read %s.%s", async (table, column) => {
    await expect(crossPool.query(`SELECT ${column} FROM ${table}`)).rejects.toMatchObject({
      code: "42501",
    });
  });

  test.each([
    "UPDATE users SET removed_at = now()",
    "DELETE FROM users",
    "DELETE FROM user_sessions",
    "DELETE FROM auth_tokens",
    "INSERT INTO user_sessions (tenant_id) VALUES (gen_random_uuid())",
    "SELECT * FROM sign_in_state",
  ])("the cross-tenant role writes none of them, and reads no lockout: %s", async (sql) => {
    await expect(crossPool.query(sql)).rejects.toMatchObject({ code: "42501" });
  });

  test("the application's role has no access to the sources' table, and sees no lockout outside its tenant", async () => {
    await expect(pool.query("SELECT * FROM source_limits")).rejects.toMatchObject({
      code: "42501",
    });
    await fail(0);
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query("SELECT set_config('app.tenant_id', $1, true)", [b.tenantId]);
      expect((await other.query("SELECT * FROM sign_in_state")).rows).toEqual([]);
      await other.query("ROLLBACK");
    } finally {
      other.release();
    }
  });
});

describe("the limits by source (S1 to S4)", () => {
  const SOURCE = hashOf("192.0.2.1");
  const count = (ms: number, source = SOURCE) =>
    countSourceAttempt(cross, "sign-in", source, at(ms));

  test("S1: twenty are counted; the next is refused, is not counted, and says how long", async () => {
    for (let n = 0; n < 20; n += 1) {
      expect(await count(n * 1_000)).toEqual({ allowed: true });
    }
    expect(SOURCE_LIMITS["sign-in"]).toEqual({ limit: 20, windowMs: 15 * MIN });
    // S4: the oldest was at 0, so 15 minutes less 30 seconds are left.
    expect(await count(30_000)).toEqual({ allowed: false, retryAfterSeconds: 870 });
    expect(await count(30_500)).toEqual({ allowed: false, retryAfterSeconds: 870 });
    const row = await administrator.query<{ n: number }>(
      "SELECT cardinality(recent) AS n FROM source_limits",
    );
    expect(row.rows).toEqual([{ n: 20 }]);
  });

  test("S3: an attempt exactly fifteen minutes old is no longer counted; one a millisecond younger is", async () => {
    for (let n = 0; n < 20; n += 1) {
      await count(n);
    }
    expect((await count(15 * MIN - 1)).allowed).toBe(false);
    // At 15 minutes the attempt at 0 is over, and no other.
    expect(await count(15 * MIN)).toEqual({ allowed: true });
    expect(await count(15 * MIN)).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  test("the count is over any fifteen minutes, not fixed windows: no burst at a boundary", async () => {
    await count(0);
    for (let n = 0; n < 19; n += 1) {
      await count(14 * MIN + n);
    }
    // A fixed window would start afresh at 15 minutes and allow twenty more.
    expect(await count(15 * MIN)).toEqual({ allowed: true });
    expect((await count(15 * MIN + 1)).allowed).toBe(false);
  });

  test("sources and kinds are counted apart; S2: five reset requests in an hour", async () => {
    for (let n = 0; n < 20; n += 1) {
      await count(n);
    }
    expect((await count(100, hashOf("192.0.2.2"))).allowed).toBe(true);
    for (let n = 0; n < 5; n += 1) {
      expect(await countSourceAttempt(cross, "reset-request", SOURCE, at(n))).toEqual({
        allowed: true,
      });
    }
    expect(await countSourceAttempt(cross, "reset-request", SOURCE, at(59 * MIN))).toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
    expect((await countSourceAttempt(cross, "reset-request", SOURCE, at(60 * MIN))).allowed).toBe(
      true,
    );
  });

  test("twenty-five at the same moment: exactly twenty are counted", async () => {
    const all = await Promise.all(Array.from({ length: 25 }, () => count(0)));
    expect(all.filter((one) => one.allowed)).toHaveLength(20);
  });

  test("a row whose newest attempt is over is deleted by the next counted request, twenty at a time; a live one stays", async () => {
    for (let n = 0; n < 25; n += 1) {
      await count(0, hashOf(`old ${n}`));
    }
    await count(14 * MIN, hashOf("live"));
    await count(15 * MIN, hashOf("new"));
    const left = async () =>
      Number((await administrator.query("SELECT count(*) AS n FROM source_limits")).rows[0]?.n);
    // 25 old, of which 20 went; the live one and the new one.
    expect(await left()).toBe(7);
    // A refused attempt tidies nothing: a source held back costs no more than its count.
    for (let n = 0; n < 20; n += 1) {
      await count(15 * MIN, hashOf("full"));
    }
    await administrator.query("DELETE FROM source_limits WHERE source = $1", [hashOf("new")]);
    for (let n = 0; n < 25; n += 1) {
      await count(0, hashOf(`older ${n}`));
    }
    const before = await left();
    expect((await count(15 * MIN, hashOf("full"))).allowed).toBe(false);
    expect(await left()).toBe(before);
    await count(15 * MIN, hashOf("new"));
    await count(15 * MIN, hashOf("new"));
    await count(15 * MIN, hashOf("new"));
    // The live one, the full one and the new one.
    expect(await left()).toBe(3);
    // Another kind's rows are not this kind's to delete.
    await countSourceAttempt(cross, "reset-request", hashOf("old"), at(0));
    await count(60 * MIN, hashOf("new"));
    // The reset request's row and the new one: the live and the full one are over by now.
    const kinds = await administrator.query(
      "SELECT kind, newest = recent[cardinality(recent)] AS kept FROM source_limits ORDER BY kind",
    );
    expect(kinds.rows).toEqual([
      { kind: "reset-request", kept: true },
      { kind: "sign-in", kept: true },
    ]);
  });
});

describe("a password, judged (K1 to K9; step 5 of signIn)", () => {
  test("what a password is checked against: the hash, and whether the account is locked now", async () => {
    expect(await readPasswordState(app, a.tenantId, owner, at(0))).toEqual({
      passwordHash: stored,
      locked: false,
    });
    expect(await readPasswordState(app, b.tenantId, owner, at(0))).toBeUndefined();
    const invited = await inviteOwner(app, a.tenantId, NEW);
    const invitee = invited.kind === "invited" ? invited.userId : "";
    expect(await readPasswordState(app, a.tenantId, invitee, at(0))).toEqual({
      passwordHash: null,
      locked: false,
    });
  });

  test("K1 to K3, A2, A3: four failures are counted; the fifth locks for 15 minutes from itself and empties the list", async () => {
    for (let n = 0; n < 4; n += 1) {
      expect(await fail(n * MIN)).toEqual({ kind: "failed", locked: false });
    }
    expect((await state())?.failures).toEqual([0, 1, 2, 3].map((n) => at(n * MIN)));
    expect(await fail(4 * MIN)).toEqual({ kind: "failed", locked: true });
    expect(await state()).toEqual({ failures: [], locked_until: at(4 * MIN + LOCKOUT.lockMs) });
    expect(LOCKOUT).toEqual({ failures: 5, windowMs: 15 * MIN, lockMs: 15 * MIN });
    expect(await actions()).toEqual([
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.locked",
    ]);
    expect(await sessions()).toEqual([]);
  });

  test("K2: a failure exactly 15 minutes before is dropped; one a millisecond younger is kept", async () => {
    await fail(0);
    await fail(1);
    await fail(15 * MIN);
    expect((await state())?.failures).toEqual([at(1), at(15 * MIN)]);
    // Four in the window and no lock: 1 ms, 15 min, and two more.
    await fail(15 * MIN);
    await fail(15 * MIN);
    expect((await state())?.locked_until).toBeNull();
    // At 15 min + 1 ms the one at 1 ms is over: still four.
    expect(await fail(15 * MIN + 1)).toEqual({ kind: "failed", locked: false });
    expect(await fail(15 * MIN + 2)).toEqual({ kind: "failed", locked: true });
  });

  test("K4, A4: while locked the right password is refused too, nothing is counted, and the lock is not extended; at its end the account is open", async () => {
    for (let n = 0; n < 5; n += 1) {
      await fail(n);
    }
    const until = 4 + LOCKOUT.lockMs;
    expect((await readPasswordState(app, a.tenantId, owner, at(until - 1)))?.locked).toBe(true);
    // Whatever was checked: the stored hash, or the dummy as the API does while locked.
    expect(await succeed(until - 1)).toEqual({ kind: "refused" });
    expect(await fail(until - 1)).toEqual({ kind: "refused" });
    expect(await state()).toEqual({ failures: [], locked_until: at(until) });
    expect((await actions()).filter((action) => action === "sign-in.failed")).toHaveLength(5);
    expect((await readPasswordState(app, a.tenantId, owner, at(until)))?.locked).toBe(false);
    expect((await succeed(until)).kind).toBe("signed-in");
  });

  test("after a lock a new count starts: four more failures do not lock", async () => {
    for (let n = 0; n < 5; n += 1) {
      await fail(n);
    }
    const open = 4 + LOCKOUT.lockMs;
    for (let n = 0; n < 4; n += 1) {
      expect(await fail(open + n)).toEqual({ kind: "failed", locked: false });
    }
    expect(await fail(open + 4)).toEqual({ kind: "failed", locked: true });
  });

  test("A16: the dummy was what was checked: refused and not counted, though the lock has ended meanwhile", async () => {
    for (let n = 0; n < 5; n += 1) {
      await fail(n);
    }
    const open = 4 + LOCKOUT.lockMs;
    expect(
      await finishSignIn(app, a.tenantId, owner, { checked: null, matched: false }, fresh(), {
        now: at(open),
      }),
    ).toEqual({ kind: "refused" });
    expect(
      await finishSignIn(app, a.tenantId, owner, { checked: null, matched: true }, fresh(), {
        now: at(open),
      }),
    ).toEqual({ kind: "refused" });
    expect((await state())?.failures).toEqual([]);
    expect(await sessions()).toEqual([]);
  });

  test("K5, A1: a success empties the list, makes a session and is written, by the user", async () => {
    await fail(0);
    await fail(1);
    const session = fresh();
    const made = await finishSignIn(app, a.tenantId, owner, right(), session, { now: at(2) });
    expect(made).toEqual({
      kind: "signed-in",
      sessionId: expect.any(String),
      expiresAt: expect.any(Date),
    });
    expect(await state()).toBeUndefined();
    const row = await administrator.query(
      "SELECT tenant_id, user_id, session_id_hash, csrf_token FROM user_sessions",
    );
    expect(row.rows).toEqual([
      {
        tenant_id: a.tenantId,
        user_id: owner,
        session_id_hash: session.idHash,
        csrf_token: session.csrfToken,
      },
    ]);
    expect(await actions()).toEqual([
      "sign-in.failed",
      "sign-in.failed",
      "sign-in.succeeded by the user",
    ]);
    // Four more failures after it do not lock: the two before are gone.
    for (let n = 0; n < 4; n += 1) {
      expect(await fail(10 + n)).toEqual({ kind: "failed", locked: false });
    }
  });

  test("K8: five failures at the same moment lock, and none is lost", async () => {
    const all = await Promise.all([fail(0), fail(0), fail(0), fail(0), fail(0)]);
    expect(all.filter((one) => one.kind === "failed" && one.locked)).toHaveLength(1);
    expect(all.filter((one) => one.kind === "failed" && !one.locked)).toHaveLength(4);
    expect(await state()).toEqual({ failures: [], locked_until: at(LOCKOUT.lockMs) });
  });

  test("six failures at the same moment: the sixth finds the lock and is not counted", async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => fail(0)));
    expect(all.filter((one) => one.kind === "failed")).toHaveLength(5);
    expect(all.filter((one) => one.kind === "refused")).toHaveLength(1);
  });

  test("A11: another hash is stored now than the one checked: nothing is counted, and the caller is given it to check again", async () => {
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      owner,
      OTHER_HASH,
    ]);
    expect(await fail(0)).toEqual({ kind: "changed", passwordHash: OTHER_HASH });
    expect(await succeed(0)).toEqual({ kind: "changed", passwordHash: OTHER_HASH });
    expect(await state()).toBeUndefined();
    expect(await sessions()).toEqual([]);
    expect(
      (
        await finishSignIn(
          app,
          a.tenantId,
          owner,
          { checked: OTHER_HASH, matched: true },
          fresh(),
          {
            now: at(0),
          },
        )
      ).kind,
    ).toBe("signed-in");
  });

  test("P6: on a match a stronger hash replaces the stored one, and only then", async () => {
    await finishSignIn(app, a.tenantId, owner, wrong(), fresh(), {
      now: at(0),
      upgradedHash: OTHER_HASH,
    });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(stored);
    await finishSignIn(app, a.tenantId, owner, right(), fresh(), {
      now: at(1),
      upgradedHash: OTHER_HASH,
    });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(OTHER_HASH);
  });

  test("A7, A10: a user with no password, a removed one, and another tenant's are refused, with nothing counted or written", async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW);
    const invitee = invited.kind === "invited" ? invited.userId : "";
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    for (const given of [
      { checked: null, matched: false },
      { checked: stored, matched: true },
    ]) {
      expect(await finishSignIn(app, a.tenantId, invitee, given, fresh())).toEqual({
        kind: "refused",
      });
      expect(await finishSignIn(app, b.tenantId, owner, given, fresh())).toEqual({
        kind: "refused",
      });
    }
    const agent = await second();
    await remove(agent);
    expect(await finishSignIn(app, a.tenantId, agent, right(), fresh())).toEqual({
      kind: "refused",
    });
    expect(await readPasswordState(app, a.tenantId, agent)).toBeUndefined();
    expect(await actions()).toEqual([]);
    expect(await sessions()).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM sign_in_state")).rows).toEqual([]);
  });

  test("K9: removing a user deletes what was counted against them, and nobody else's", async () => {
    const agent = await second();
    await fail(0);
    expect(await finishSignIn(app, a.tenantId, agent, wrong(), fresh(), { now: at(0) })).toEqual({
      kind: "failed",
      locked: false,
    });
    await remove(agent);
    const left = await administrator.query("SELECT user_id FROM sign_in_state");
    expect(left.rows).toEqual([{ user_id: owner }]);
  });

  test("a sign-in deletes the tenant's sessions that have ended, and no other", async () => {
    const live = await succeed(0);
    const idle = await succeed(0);
    const ownerB = (await findUserByAddress(cross, "owner-b@example.com"))?.userId as string;
    const hashB = (
      await administrator.query<{ password_hash: string }>(
        "SELECT password_hash FROM users WHERE id = $1",
        [ownerB],
      )
    ).rows[0]?.password_hash as string;
    const other = await finishSignIn(
      app,
      b.tenantId,
      ownerB,
      { checked: hashB, matched: true },
      fresh(),
    );
    const idOf = (made: Awaited<typeof live>) => (made.kind === "signed-in" ? made.sessionId : "");
    // The live one was used at 30 minutes; the idle one never.
    await useSession(app, a.tenantId, idOf(live), at(30 * MIN));
    const made = await succeed(SESSION.idleMs + 1_000);
    expect(new Set(await sessions())).toEqual(new Set([idOf(live), idOf(other), idOf(made)]));
    expect(await sessions()).not.toContain(idOf(idle));
  });
});

describe("the session on every request (N1 to N6)", () => {
  let sessionId: string;
  let session: ReturnType<typeof fresh>;
  beforeEach(async () => {
    session = fresh();
    const made = await finishSignIn(app, a.tenantId, owner, right(), session);
    sessionId = made.kind === "signed-in" ? made.sessionId : "";
    T0 = await wholeMilliseconds(sessionId);
  });
  /**
   * The row's times are the database's, to the microsecond; a test's are
   * whole milliseconds. Cuts the row's to the millisecond, so that the
   * test can stand exactly on a boundary, and returns that time.
   */
  async function wholeMilliseconds(id: string): Promise<number> {
    const row = await administrator.query<{ created_at: Date }>(
      `UPDATE user_sessions SET created_at = date_trunc('milliseconds', created_at),
                                last_used_at = date_trunc('milliseconds', created_at)
       WHERE id = $1 RETURNING created_at`,
      [id],
    );
    return new Date(row.rows[0]?.created_at ?? Number.NaN).getTime();
  }
  const use = (ms: number) => useSession(app, a.tenantId, sessionId, at(ms));
  const lastUsed = async () =>
    (
      await administrator.query<{ last_used_at: Date }>(
        "SELECT last_used_at FROM user_sessions WHERE id = $1",
        [sessionId],
      )
    ).rows[0]?.last_used_at.getTime();

  test("N4: a live session is the user's, in its tenant, with the role as it is now", async () => {
    expect(await use(1_000)).toEqual({
      kind: "live",
      sessionId,
      tenantId: a.tenantId,
      user: { id: owner, email: OWNER, role: "owner", displayName: null },
      csrfToken: new Uint8Array(session.csrfToken),
      expiresAt: at(SESSION.idleMs),
    });
    // The role is read at each request: an agent made an owner is one from the next.
    const agent = await second();
    const made = await finishSignIn(app, a.tenantId, agent, right(), fresh());
    const id = made.kind === "signed-in" ? made.sessionId : "";
    expect(await useSession(app, a.tenantId, id, at(2_000))).toMatchObject({
      user: { id: agent, email: "second@example.com", role: "agent", displayName: null },
    });
    await administrator.query("UPDATE users SET role = 'owner' WHERE id = $1", [agent]);
    expect(await useSession(app, a.tenantId, id, at(3_000))).toMatchObject({
      user: { role: "owner" },
    });
  });

  test("N1, N4: no such session; and a session is not seen from another tenant", async () => {
    expect(
      await useSession(app, a.tenantId, "00000000-0000-4000-8000-000000000000", at(0)),
    ).toEqual({ kind: "ended" });
    expect(await useSession(app, b.tenantId, sessionId, at(0))).toEqual({ kind: "ended" });
    expect(await sessions()).toEqual([sessionId]);
  });

  test("N5: the last use is written when the one written is a minute old or more, and not before", async () => {
    await use(SESSION.touchMs - 1);
    expect(await lastUsed()).toBe(T0);
    expect(await use(SESSION.touchMs)).toMatchObject({
      expiresAt: at(SESSION.touchMs + SESSION.idleMs),
    });
    expect(await lastUsed()).toBe(T0 + SESSION.touchMs);
  });

  test("N2: sixty minutes after its last use the session has ended and its row is deleted; a millisecond before, it is live", async () => {
    expect((await use(SESSION.idleMs - 1)).kind).toBe("live");
    // That use was written, so the hour runs from it.
    const from = SESSION.idleMs - 1;
    expect((await use(from + SESSION.idleMs - 1)).kind).toBe("live");
    expect(SESSION).toEqual({ idleMs: 60 * MIN, totalMs: 720 * MIN, touchMs: MIN });
    await administrator.query("TRUNCATE user_sessions");
    const again = await finishSignIn(app, a.tenantId, owner, right(), fresh());
    sessionId = again.kind === "signed-in" ? again.sessionId : "";
    T0 = await wholeMilliseconds(sessionId);
    expect(await use(SESSION.idleMs)).toEqual({ kind: "ended" });
    expect(await sessions()).toEqual([]);
  });

  test("N3: twelve hours after it was made the session has ended, however lately it was used", async () => {
    for (let ms = 30 * MIN; ms < SESSION.totalMs; ms += 30 * MIN) {
      expect((await use(ms)).kind).toBe("live");
    }
    // Used at 11 h 30; the total time is nearer than the idle time.
    expect(await use(SESSION.totalMs - 1)).toMatchObject({
      kind: "live",
      expiresAt: at(SESSION.totalMs),
    });
    expect(await use(SESSION.totalMs)).toEqual({ kind: "ended" });
    expect(await sessions()).toEqual([]);
  });

  test("signOut ends the session and is written, by the user; a second time there is none", async () => {
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    expect(await endSession(app, b.tenantId, sessionId, { signOut: true })).toBe(false);
    expect(await endSession(app, a.tenantId, sessionId, { signOut: true })).toBe(true);
    expect(await endSession(app, a.tenantId, sessionId, { signOut: true })).toBe(false);
    expect(await sessions()).toEqual([]);
    expect(await actions()).toEqual(["sign-out by the user"]);
    expect(await use(0)).toEqual({ kind: "ended" });
  });

  test("A12: a session that a new sign-in replaces is ended without an entry of its own", async () => {
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    expect(await endSession(app, a.tenantId, sessionId, { signOut: false })).toBe(true);
    expect(await actions()).toEqual([]);
  });

  test("N6: a removed user's session is gone", async () => {
    const agent = await second();
    const made = await finishSignIn(app, a.tenantId, agent, right(), fresh());
    const id = made.kind === "signed-in" ? made.sessionId : "";
    expect((await useSession(app, a.tenantId, id, at(0))).kind).toBe("live");
    await remove(agent);
    expect(await useSession(app, a.tenantId, id, at(0))).toEqual({ kind: "ended" });
    expect((await use(0)).kind).toBe("live");
  });
});

describe("a link, confirmed (T1 to T11)", () => {
  let invitee: string;
  let tokenId: string;
  const TOKEN = hashOf("the token");
  beforeEach(async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW);
    invitee = invited.kind === "invited" ? invited.userId : "";
    tokenId = invited.kind === "invited" ? invited.tokenId : "";
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    // The row's own time is the database's, a little after T0: the test's clock starts after it.
    const made = await administrator.query<{ at: Date }>(
      "SELECT created_at AS at FROM auth_tokens WHERE id = $1",
      [tokenId],
    );
    T0 = new Date(made.rows[0]?.at ?? Number.NaN).getTime() + 1;
    await issueLink(app, a.tenantId, tokenId, "invitation", TOKEN, at(0));
  });
  const accept = (ms: number, hash = TOKEN) =>
    useLink(
      app,
      a.tenantId,
      tokenId,
      { kind: "invitation", displayName: "Sara" },
      hash,
      OTHER_HASH,
      at(ms),
    );
  /** A reset for tenant a's owner, with its link issued at `ms`. */
  async function reset(ms: number, token: Buffer) {
    expect(await requestReset(app, a.tenantId, owner, at(ms))).toBe(true);
    const row = await administrator.query<{ id: string }>(
      "SELECT id FROM auth_tokens WHERE kind = 'reset' AND token_hash IS NULL ORDER BY created_at DESC LIMIT 1",
    );
    const id = row.rows[0]?.id as string;
    expect((await issueLink(app, a.tenantId, id, "reset", token, at(ms))).kind).toBe("issued");
    return id;
  }

  test("T1: a valid invitation gives the account its password, marks the link used and signs nobody in", async () => {
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(1))).toBe(true);
    expect(await accept(1)).toBe(true);
    expect((await readPasswordState(app, a.tenantId, invitee))?.passwordHash).toBe(OTHER_HASH);
    const row = await administrator.query("SELECT used_at FROM auth_tokens WHERE id = $1", [
      tokenId,
    ]);
    expect(row.rows).toEqual([{ used_at: at(1) }]);
    expect(await sessions()).toEqual([]);
    expect(await actions()).toEqual(["user.invitation-accepted"]);
  });

  test("T3, T4, T10: a used link, and an invitation whose user has a password, cannot be used", async () => {
    await accept(1);
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(2))).toBe(false);
    expect(await accept(2)).toBe(false);
    // T10 by itself: the link unused, the password there.
    const invited = await inviteOwner(app, b.tenantId, "sara@example.com");
    const id = invited.kind === "invited" ? invited.tokenId : "";
    await issueLink(app, b.tenantId, id, "invitation", hashOf("sara"), at(0));
    await administrator.query(
      "UPDATE users SET password_hash = $1 WHERE email = 'sara@example.com'",
      [stored],
    );
    expect(await readLink(app, b.tenantId, id, "invitation", at(1))).toBe(false);
    expect(
      await useLink(
        app,
        b.tenantId,
        id,
        { kind: "invitation", displayName: "Sara" },
        hashOf("sara"),
        OTHER_HASH,
        at(1),
      ),
    ).toBe(false);
  });

  test("T4: a link used twice at the same moment is used once", async () => {
    const both = await Promise.all([accept(1), accept(1)]);
    expect(both.sort()).toEqual([false, true]);
    expect(await actions()).toEqual(["user.invitation-accepted"]);
  });

  test("T5: a link works until the last millisecond before its time, and not at it", async () => {
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(INVITATION_LIFETIME_MS))).toBe(
      false,
    );
    expect(await accept(INVITATION_LIFETIME_MS)).toBe(false);
    expect(
      await readLink(app, a.tenantId, tokenId, "invitation", at(INVITATION_LIFETIME_MS - 1)),
    ).toBe(true);
    expect(await accept(INVITATION_LIFETIME_MS - 1)).toBe(true);
  });

  test("T3: the other kind's route, another tenant, an unknown row, and a row that has no token yet", async () => {
    expect(await readLink(app, a.tenantId, tokenId, "reset", at(1))).toBe(false);
    expect(
      await useLink(app, a.tenantId, tokenId, { kind: "reset" }, TOKEN, OTHER_HASH, at(1)),
    ).toBe(false);
    expect(await readLink(app, b.tenantId, tokenId, "invitation", at(1))).toBe(false);
    expect(
      await useLink(
        app,
        b.tenantId,
        tokenId,
        { kind: "invitation", displayName: "Sara" },
        TOKEN,
        OTHER_HASH,
        at(1),
      ),
    ).toBe(false);
    const none = "00000000-0000-4000-8000-000000000000";
    expect(await readLink(app, a.tenantId, none, "invitation", at(1))).toBe(false);
    expect(
      await useLink(
        app,
        a.tenantId,
        none,
        { kind: "invitation", displayName: "Sara" },
        TOKEN,
        OTHER_HASH,
        at(1),
      ),
    ).toBe(false);
    const invited = await inviteOwner(app, b.tenantId, "sara@example.com");
    const bare = invited.kind === "invited" ? invited.tokenId : "";
    expect(await readLink(app, b.tenantId, bare, "invitation", at(1))).toBe(false);
    expect((await readPasswordState(app, a.tenantId, invitee))?.passwordHash).toBeNull();
  });

  test("T6: a removed user's link cannot be used", async () => {
    await administrator.query("UPDATE users SET removed_at = now() WHERE id = $1", [invitee]);
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(1))).toBe(false);
    expect(await accept(1)).toBe(false);
  });

  test("T8, T9: a replaced invitation, and a link whose job ran again and stored another hash", async () => {
    await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("the second token"), at(1));
    // The row can still be used, by the new token only.
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(2))).toBe(true);
    expect(await accept(2)).toBe(false);
    expect((await readPasswordState(app, a.tenantId, invitee))?.passwordHash).toBeNull();
    await inviteOwner(app, a.tenantId, NEW);
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(2))).toBe(false);
    expect(await accept(2, hashOf("the second token"))).toBe(false);
  });

  test("T7, K6: a reset stores the password, ends every session of the user, deletes their other unused resets and lifts the lock", async () => {
    const mine = await succeed(0);
    for (let n = 0; n < 5; n += 1) {
      await fail(1 + n);
    }
    const first = await reset(10_000, hashOf("reset one"));
    await reset(11_000, hashOf("reset two"));
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    expect(await readLink(app, a.tenantId, first, "reset", at(12_000))).toBe(true);
    expect(
      await useLink(
        app,
        a.tenantId,
        first,
        { kind: "reset" },
        hashOf("reset one"),
        OTHER_HASH,
        at(12_000),
      ),
    ).toBe(true);
    expect(await readPasswordState(app, a.tenantId, owner, at(12_000))).toEqual({
      passwordHash: OTHER_HASH,
      locked: false,
    });
    expect(await state()).toBeUndefined();
    expect(mine.kind).toBe("signed-in");
    expect(await sessions()).toEqual([]);
    const left = await administrator.query(
      "SELECT id, used_at IS NOT NULL AS used FROM auth_tokens WHERE kind = 'reset'",
    );
    expect(left.rows).toEqual([{ id: first, used: true }]);
    expect(await actions()).toEqual(["password.reset-completed"]);
    // The invitation of another user of the tenant is not a reset of this one.
    expect(await readLink(app, a.tenantId, tokenId, "invitation", at(12_000))).toBe(true);
  });

  test("T4: a reset used a second time, one after the other and at the same moment, is used once", async () => {
    const id = await reset(10_000, hashOf("reset one"));
    const use = (ms: number) =>
      useLink(app, a.tenantId, id, { kind: "reset" }, hashOf("reset one"), OTHER_HASH, at(ms));
    expect(await use(11_000)).toBe(true);
    expect(await readLink(app, a.tenantId, id, "reset", at(12_000))).toBe(false);
    expect(await use(12_000)).toBe(false);
    const again = await reset(13_000, hashOf("reset two"));
    const both = await Promise.all([
      useLink(
        app,
        a.tenantId,
        again,
        { kind: "reset" },
        hashOf("reset two"),
        OTHER_HASH,
        at(14_000),
      ),
      useLink(
        app,
        a.tenantId,
        again,
        { kind: "reset" },
        hashOf("reset two"),
        OTHER_HASH,
        at(14_000),
      ),
    ]);
    expect(both.sort()).toEqual([false, true]);
  });

  test("a reset's link lasts one hour; the two resets of one user both work until one is used", async () => {
    const first = await reset(0, hashOf("reset one"));
    const second = await reset(1, hashOf("reset two"));
    expect(RESET_LIFETIME_MS).toBe(60 * MIN);
    expect(await readLink(app, a.tenantId, first, "reset", at(RESET_LIFETIME_MS - 1))).toBe(true);
    expect(await readLink(app, a.tenantId, first, "reset", at(RESET_LIFETIME_MS))).toBe(false);
    expect(await readLink(app, a.tenantId, second, "reset", at(RESET_LIFETIME_MS))).toBe(true);
    // The invitation's function does not issue a reset's row, nor the other way.
    expect(await issueLink(app, a.tenantId, first, "invitation", hashOf("x"), at(2))).toEqual({
      kind: "nothing",
    });
    expect(await issueLink(app, a.tenantId, tokenId, "reset", hashOf("y"), at(2))).toEqual({
      kind: "nothing",
    });
  });
});

describe("asking for a reset (Q1 to Q7, S5)", () => {
  const resets = async () =>
    (
      await administrator.query<{ id: string; token_hash: Buffer | null }>(
        "SELECT id, token_hash FROM auth_tokens WHERE kind = 'reset' ORDER BY created_at, id",
      )
    ).rows;
  const jobs = async () =>
    (await administrator.query("SELECT type, tenant_id, payload FROM jobs ORDER BY id")).rows;

  test("Q1: a user with a password gets a reset with no token, its job and the entry", async () => {
    expect(await requestReset(app, a.tenantId, owner, at(0))).toBe(true);
    const made = await resets();
    expect(made).toEqual([{ id: expect.any(String), token_hash: null }]);
    expect(await jobs()).toEqual([
      { type: RESET_EMAIL_JOB, tenant_id: a.tenantId, payload: { tokenId: made[0]?.id } },
    ]);
    expect(RESET_EMAIL_JOB).toBe("reset-email");
    expect(await actions()).toEqual(["password.reset-requested"]);
  });

  test("Q2, Q3: nothing for a user with no password, a removed one, or another tenant's", async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW);
    const invitee = invited.kind === "invited" ? invited.userId : "";
    await administrator.query("TRUNCATE jobs");
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    expect(await requestReset(app, a.tenantId, invitee, at(0))).toBe(false);
    expect(await requestReset(app, b.tenantId, owner, at(0))).toBe(false);
    await administrator.query("UPDATE users SET removed_at = now() WHERE id = $1", [invitee]);
    expect(await requestReset(app, a.tenantId, invitee, at(0))).toBe(false);
    expect(await resets()).toEqual([]);
    expect(await jobs()).toEqual([]);
    expect(await actions()).toEqual([]);
  });

  test("S5, Q4: three in an hour, and the fourth writes nothing; one exactly an hour old does not count", async () => {
    // The rows' own times are the database's: all three are written at T0, to within the test's run.
    for (let n = 0; n < 3; n += 1) {
      expect(await requestReset(app, a.tenantId, owner, at(0))).toBe(true);
    }
    // The rows' times are the database's, to the microsecond and a little apart: put all three on one millisecond.
    const newest = await administrator.query<{ at: Date }>(
      `UPDATE auth_tokens SET created_at = (SELECT date_trunc('milliseconds', max(created_at)) FROM auth_tokens)
       RETURNING created_at AS at`,
    );
    const last = new Date(newest.rows[0]?.at ?? Number.NaN).getTime();
    expect(await requestReset(app, a.tenantId, owner, new Date(last + 60 * MIN - 1))).toBe(false);
    expect(await resets()).toHaveLength(3);
    expect(await jobs()).toHaveLength(3);
    // An hour after the newest, none of the three counts, and none has a token to keep it.
    expect(await requestReset(app, a.tenantId, owner, new Date(last + 60 * MIN))).toBe(true);
  });

  test("S5: four requests at the same moment write three", async () => {
    const all = await Promise.all(
      Array.from({ length: 4 }, () => requestReset(app, a.tenantId, owner, at(0))),
    );
    expect(all.filter(Boolean)).toHaveLength(3);
    expect(await resets()).toHaveLength(3);
  });

  test("Q7: a locked account can ask", async () => {
    for (let n = 0; n < 5; n += 1) {
      await fail(n);
    }
    expect(await requestReset(app, a.tenantId, owner, at(10))).toBe(true);
  });

  test("a request deletes the user's resets that can never be used: past their time, or a day old with no token; a live one and a used one stay", async () => {
    const id = async (ms: number, token: string | null) => {
      await requestReset(app, a.tenantId, owner, at(ms));
      const made = (await resets()).at(-1)?.id as string;
      if (token !== null) {
        await issueLink(app, a.tenantId, made, "reset", hashOf(token), at(ms));
      }
      return made;
    };
    // The used one first: using it deletes the user's other unused resets.
    const used = await id(0, "used");
    await useLink(app, a.tenantId, used, { kind: "reset" }, hashOf("used"), OTHER_HASH, at(1_000));
    const expired = await id(0, "expired");
    const dead = await id(0, null);
    const day = 24 * 60 * MIN;
    // The rows' own times are the database's, to the microsecond: put on whole
    // milliseconds, so that the test can stand on a boundary. Made at 1 ms; expiring at an hour.
    await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
    await administrator.query(
      "UPDATE auth_tokens SET created_at = $1, expires_at = CASE WHEN expires_at IS NULL THEN NULL ELSE $2::timestamptz END",
      [at(1), at(60 * MIN)],
    );
    await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
    // A millisecond before its time the expired one stays; at its time it goes.
    await requestReset(app, a.tenantId, owner, at(60 * MIN - 1));
    expect((await resets()).map((row) => row.id)).toContain(expired);
    await requestReset(app, a.tenantId, owner, at(60 * MIN));
    expect((await resets()).map((row) => row.id)).not.toContain(expired);
    // The first wrote nothing: three rows less than an hour old were there. The second
    // found two, and wrote one more, which has no token and is not a day old below.
    const extra = (await resets()).find((row) => row.id !== used && row.id !== dead)?.id;
    expect(await resets()).toHaveLength(3);
    // A day after T0 the one with no token, made at 1 ms, is a millisecond short of a day old.
    const live = await id(day, "live");
    expect((await resets()).map((row) => row.id).sort()).toEqual([dead, extra, live, used].sort());
    // A millisecond later it goes. The live one has nearly an hour left.
    await requestReset(app, a.tenantId, owner, at(day + 1));
    const left = (await resets()).map((row) => row.id);
    expect(left).toContain(used);
    expect(left).toContain(live);
    expect(left).not.toContain(dead);
    expect(left).not.toContain(expired);
  });
});

describe("a changed password (section 8; K7)", () => {
  let sessionId: string;
  let otherSession: string;
  beforeEach(async () => {
    const one = await succeed(0);
    const two = await succeed(0);
    sessionId = one.kind === "signed-in" ? one.sessionId : "";
    otherSession = two.kind === "signed-in" ? two.sessionId : "";
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  });
  const change = (given: { checked: string | null; matched: boolean }, ms: number) =>
    finishPasswordChange(app, a.tenantId, owner, sessionId, given, OTHER_HASH, at(ms));

  test("the right current password: the new hash is stored, the other sessions end and this one stays, unused resets go, and it is written by the user", async () => {
    await fail(1);
    await requestReset(app, a.tenantId, owner, at(1));
    await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
    expect(await change(right(), 2)).toEqual({ kind: "stored" });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(OTHER_HASH);
    expect(await sessions()).toEqual([sessionId]);
    expect(otherSession).not.toBe(sessionId);
    expect((await administrator.query("SELECT 1 FROM auth_tokens")).rows).toEqual([]);
    expect(await state()).toBeUndefined();
    expect(await actions()).toEqual(["password.changed by the user"]);
  });

  test("K7: a wrong current password is a failure like any other; the fifth locks, and then the right one is refused; the session stays", async () => {
    for (let n = 0; n < 4; n += 1) {
      expect(await change(wrong(), n)).toEqual({ kind: "failed", locked: false });
    }
    expect(await change(wrong(), 4)).toEqual({ kind: "failed", locked: true });
    expect(await change(right(), 5)).toEqual({ kind: "refused" });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(stored);
    expect(await sessions()).toHaveLength(2);
    expect((await useSession(app, a.tenantId, sessionId, at(6))).kind).toBe("live");
  });

  test("another hash is stored now than the one checked: nothing is changed or counted", async () => {
    expect(
      await change(
        { checked: "$scrypt$ln=16,r=8,p=2$b2xk$b2xkLWhhc2gtbG9jYWwtb25seQ", matched: true },
        0,
      ),
    ).toEqual({
      kind: "changed",
      passwordHash: stored,
    });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(stored);
    expect(await state()).toBeUndefined();
  });

  test("a session that is not the user's own (ended a moment ago, or never theirs): nothing is changed and no session ends", async () => {
    expect(
      await finishPasswordChange(
        app,
        a.tenantId,
        owner,
        "00000000-0000-4000-8000-000000000000",
        right(),
        OTHER_HASH,
        at(0),
      ),
    ).toEqual({ kind: "no-session" });
    expect((await readPasswordState(app, a.tenantId, owner))?.passwordHash).toBe(stored);
    expect(await sessions()).toHaveLength(2);
    expect(await actions()).toEqual([]);
  });

  test("a match with no new hash is the caller's mistake, and changes nothing", async () => {
    await expect(
      finishPasswordChange(app, a.tenantId, owner, sessionId, right(), undefined, at(0)),
    ).rejects.toThrow("needs the new password's hash");
    expect(await sessions()).toHaveLength(2);
  });
});

describe("no entry in the audit log holds an address", () => {
  test("after one of each kind of entry", async () => {
    await fail(0);
    const made = await succeed(1);
    await requestReset(app, a.tenantId, owner, at(2));
    await endSession(app, a.tenantId, made.kind === "signed-in" ? made.sessionId : "", {
      signOut: true,
    });
    const all = await administrator.query(
      "SELECT row_to_json(l)::text AS text FROM audit_log l WHERE subject_type = 'user'",
    );
    expect(all.rows.length).toBeGreaterThanOrEqual(4);
    for (const row of all.rows) {
      expect(row.text).not.toContain("example.com");
    }
  });
});
