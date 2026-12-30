// The users of a tenant, as an owner manages them (M4 unit U10; design
// note docs/design/notes/m4-u10-users-of-a-tenant.md: P3 to P17; cases
// V1, V6, V7, V9 to V13, V15 and V17 as far as the database's functions
// go: the routes are the next slice's).

import { createHash } from "node:crypto";
import {
  INVITATION_EMAIL_JOB,
  USER_INVITES_PER_HOUR,
  USER_INVITES_TO_ONE_PER_HOUR,
} from "@polyglot-sales-agent/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CROSS_ROLE,
  changeUserRole,
  type Database,
  finishSignIn,
  inviteOwner,
  inviteUser,
  issueLink,
  listUsers,
  removeUser,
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
let app: Database;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;
let seeded: string[];
/** Tenant a's owner, who can sign in. */
let owner: string;
let ownerOfB: string;

const HASH = "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5";
const NEW = "noor@example.com";
const hashOf = (text: string) => createHash("sha256").update(text).digest();
let T0: number;
const at = (ms: number) => new Date(T0 + ms);
const MIN = 60_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 8 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, pool, "a", "+15550100");
  b = await seedTenant(seeding, pool, "b", "+15550101");
  const users = await administrator.query<{ id: string; email: string }>(
    "SELECT id, email FROM users",
  );
  seeded = users.rows.map((row) => row.id);
  owner = users.rows.find((row) => row.email === "owner-a@example.com")?.id as string;
  ownerOfB = users.rows.find((row) => row.email === "owner-b@example.com")?.id as string;
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE jobs, user_sessions, sign_in_state");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query("DELETE FROM auth_tokens");
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  await administrator.query("DELETE FROM users WHERE NOT (id = ANY($1::uuid[]))", [seeded]);
  await administrator.query("UPDATE users SET role = 'owner' WHERE id = ANY($1::uuid[])", [seeded]);
  const now = await administrator.query<{ now: Date }>("SELECT clock_timestamp() AS now");
  T0 = new Date(now.rows[0]?.now ?? Number.NaN).getTime() + 1000;
});

const invite = (email = NEW, role: "owner" | "agent" = "agent", ms = 0, tenant = a, by = owner) =>
  inviteUser(app, tenant.tenantId, by, email, role, at(ms));
/** Invites, and returns the user's identifier. */
async function invited(email = NEW, role: "owner" | "agent" = "agent", ms = 0): Promise<string> {
  const made = await invite(email, role, ms);
  if (made.kind !== "invited") {
    throw new Error(`not invited: ${made.kind}`);
  }
  return made.user.id;
}
/** The link of a user's newest invitation is made and used: the user is active. */
async function accept(userId: string, ms = 0): Promise<boolean> {
  const token = await administrator.query<{ id: string }>(
    "SELECT id FROM auth_tokens WHERE user_id = $1 AND kind = 'invitation' ORDER BY created_at DESC LIMIT 1",
    [userId],
  );
  const tokenId = token.rows[0]?.id as string;
  const hash = hashOf(`token ${tokenId}`);
  await issueLink(app, a.tenantId, tokenId, "invitation", hash, at(ms));
  return useLink(
    app,
    a.tenantId,
    tokenId,
    { kind: "invitation", displayName: "Sara" },
    hash,
    HASH,
    at(ms + 1),
  );
}
const audit = async () =>
  (
    await administrator.query<{
      action: string;
      subject_id: string;
      actor_user_id: string | null;
      details: unknown;
    }>(
      `SELECT action, subject_id, actor_user_id, details FROM audit_log
       WHERE subject_type = 'user' AND action LIKE 'user.%' AND action <> 'user.invitation-accepted'
       ORDER BY created_at, id`,
    )
  ).rows;
const row = async (id: string) =>
  (
    await administrator.query<{
      email: string | null;
      role: string;
      removed: boolean;
      has_password: boolean;
    }>(
      "SELECT email, role, removed_at IS NOT NULL AS removed, has_password FROM users WHERE id = $1",
      [id],
    )
  ).rows[0];
const jobs = async () =>
  (
    await administrator.query<{ type: string; tenant_id: string; keys: string[] }>(
      "SELECT type, tenant_id, ARRAY(SELECT jsonb_object_keys(payload)) AS keys FROM jobs ORDER BY created_at, id",
    )
  ).rows;

describe("inviting (P3 to P7)", () => {
  test("V1: an owner invites an agent: the user with no password, the invitation with no token, one email job, one audit row with the actor and no address; listed as invited with no expiry, then with one once the link is made, then active", async () => {
    const made = await invite(NEW, "agent");
    expect(made).toMatchObject({
      kind: "invited",
      again: false,
      user: { email: NEW, role: "agent", status: "invited", invitationExpiresAt: null },
    });
    const id = made.kind === "invited" ? made.user.id : "";
    expect(await row(id)).toEqual({
      email: NEW,
      role: "agent",
      removed: false,
      has_password: false,
    });
    expect(await jobs()).toEqual([
      { type: INVITATION_EMAIL_JOB, tenant_id: a.tenantId, keys: ["tokenId"] },
    ]);
    expect(await audit()).toEqual([
      {
        action: "user.invited",
        subject_id: id,
        actor_user_id: owner,
        details: { role: "agent", again: false },
      },
    ]);
    expect(JSON.stringify(await audit())).not.toContain("@");

    const token = await administrator.query<{ id: string }>("SELECT id FROM auth_tokens");
    // P19: the link's row is read with the role, for the email's wording.
    expect(
      await issueLink(
        app,
        a.tenantId,
        token.rows[0]?.id as string,
        "invitation",
        hashOf("t"),
        at(0),
      ),
    ).toMatchObject({ kind: "issued", email: NEW, role: "agent" });
    const listed = (await listUsers(app, a.tenantId)).find((user) => user.id === id);
    expect(listed?.status).toBe("invited");
    expect(listed?.invitationExpiresAt?.getTime()).toBe(at(0).getTime() + 7 * 24 * 60 * MIN);

    expect(
      await useLink(
        app,
        a.tenantId,
        token.rows[0]?.id as string,
        { kind: "invitation", displayName: "Sara" },
        hashOf("t"),
        HASH,
        at(1),
      ),
    ).toBe(true);
    expect((await listUsers(app, a.tenantId)).find((user) => user.id === id)).toEqual({
      id,
      email: NEW,
      role: "agent",
      status: "active",
      // The name given when the invitation was accepted.
      displayName: "Sara",
    });
  });

  test("V6: inviting again: the same user, the first link dead and a second written, the role the second one asked for, the audit row says again", async () => {
    const id = await invited(NEW, "agent");
    const first = await administrator.query<{ id: string }>("SELECT id FROM auth_tokens");
    await issueLink(app, a.tenantId, first.rows[0]?.id as string, "invitation", hashOf("1"), at(0));

    const again = await invite(NEW, "owner", MIN);
    expect(again).toMatchObject({
      kind: "invited",
      again: true,
      user: { id, role: "owner", status: "invited", invitationExpiresAt: null },
    });
    const tokens = await administrator.query<{ id: string }>("SELECT id FROM auth_tokens");
    expect(tokens.rows).toHaveLength(1);
    expect(tokens.rows[0]?.id).not.toBe(first.rows[0]?.id);
    expect(
      await useLink(
        app,
        a.tenantId,
        first.rows[0]?.id as string,
        { kind: "invitation", displayName: "Sara" },
        hashOf("1"),
        HASH,
        at(2 * MIN),
      ),
    ).toBe(false);
    expect((await audit()).map((entry) => entry.details)).toEqual([
      { role: "agent", again: false },
      { role: "owner", again: true },
    ]);
    expect(await jobs()).toHaveLength(2);
  });

  test("V7: inviting an active user of the same tenant: already-user, nothing written, no job; a removed person's address is a new user (P6)", async () => {
    const id = await invited();
    expect(await accept(id)).toBe(true);
    await administrator.query("TRUNCATE jobs");
    const before = await audit();
    expect(await invite(NEW, "owner", MIN)).toEqual({ kind: "already-user" });
    expect(await audit()).toEqual(before);
    expect(await jobs()).toEqual([]);
    expect((await row(id))?.role).toBe("agent");

    expect(await removeUser(app, a.tenantId, owner, id, at(2 * MIN))).toEqual({
      kind: "removed",
      invitation: false,
    });
    const second = await invited(NEW, "agent", 3 * MIN);
    expect(second).not.toBe(id);
    expect(await row(id)).toMatchObject({ removed: true, email: NEW });
  });

  test("P7: another tenant's active user's address is invited like any other, and the answer is the same but for the address and the identifier", async () => {
    const taken = await invite("owner-b@example.com", "agent");
    const free = await invite(NEW, "agent");
    const plain = (result: typeof taken) =>
      result.kind === "invited"
        ? { ...result, user: { ...result.user, id: "", email: "" } }
        : result;
    expect(plain(taken)).toEqual(plain(free));
    expect(taken.kind).toBe("invited");
    expect((await row(ownerOfB))?.has_password).toBe(true);
  });

  test("an invitation written by a command of ops at the same moment is met and becomes this one: one user, invited again", async () => {
    const other = await database.administrator();
    try {
      await other.query("BEGIN");
      await other.query("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'owner')", [
        a.tenantId,
        NEW,
      ]);
      const waiting = invite(NEW, "agent");
      for (let tries = 0; tries < 100; tries += 1) {
        const held = await administrator.query(
          "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO users%'",
        );
        if (held.rowCount === 1) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await other.query("COMMIT");
      expect(await waiting).toMatchObject({
        kind: "invited",
        again: true,
        user: { role: "agent" },
      });
      expect(
        (await administrator.query("SELECT 1 FROM users WHERE email = $1", [NEW])).rowCount,
      ).toBe(1);
    } finally {
      await other.query("ROLLBACK").catch(() => undefined);
      await other.end();
    }
  });
});

describe("an invitation met at the index (Gate 4, G3)", () => {
  test("a user of the address with a password, written by another at the same moment, is already-user and nothing more is written", async () => {
    const other = await database.administrator();
    try {
      await other.query("BEGIN");
      await other.query(
        "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, 'agent')",
        [a.tenantId, NEW, HASH],
      );
      const waiting = invite(NEW, "owner");
      for (let tries = 0; tries < 100; tries += 1) {
        const held = await administrator.query(
          "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO users%'",
        );
        if (held.rowCount === 1) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await other.query("COMMIT");
      expect(await waiting).toEqual({ kind: "already-user" });
      expect(await audit()).toEqual([]);
      expect(await jobs()).toEqual([]);
    } finally {
      await other.query("ROLLBACK").catch(() => undefined);
      await other.end();
    }
  });
});

describe("V9: the limits (P9)", () => {
  test("the twenty-first invitation in an hour is refused with the seconds until the oldest is an hour old, and writes nothing; an hour after the first, one more is allowed; an already-user did not count; the invitation of ops is not counted", async () => {
    // Not counted: no actor.
    await inviteOwner(app, a.tenantId, "by-ops@example.com", at(0));
    for (let n = 0; n < USER_INVITES_PER_HOUR; n += 1) {
      expect((await invite(`p${n}@example.com`, "agent", n * MIN)).kind, `${n}`).toBe("invited");
    }
    // Refused for another reason: not counted, whatever the hour holds.
    await administrator.query(
      "UPDATE users SET password_hash = $1 WHERE email = 'p0@example.com'",
      [HASH],
    );
    expect(await invite("p0@example.com", "agent", 30 * MIN)).toEqual({ kind: "already-user" });

    const before = await audit();
    expect(await invite("late@example.com", "agent", 30 * MIN)).toEqual({
      kind: "limited",
      retryAfterSeconds: 30 * 60,
    });
    expect(await audit()).toEqual(before);
    expect(
      (await administrator.query("SELECT 1 FROM users WHERE email = 'late@example.com'")).rowCount,
    ).toBe(0);
    // Tenant b's hour is its own.
    expect((await invite(NEW, "agent", 30 * MIN, b, ownerOfB)).kind).toBe("invited");
    // An hour after the first, and a second more.
    expect((await invite("late@example.com", "agent", 60 * MIN + 1000)).kind).toBe("invited");
  });

  test("the fourth invitation of one user in an hour is refused and writes nothing, the earlier link still the newest; another user is not held by it", async () => {
    const id = await invited(NEW, "agent", 0);
    for (let n = 1; n < USER_INVITES_TO_ONE_PER_HOUR; n += 1) {
      expect((await invite(NEW, "agent", n * MIN)).kind).toBe("invited");
    }
    const token = await administrator.query<{ id: string }>("SELECT id FROM auth_tokens");
    const refused = await invite(NEW, "owner", 10 * MIN);
    expect(refused).toEqual({ kind: "limited", retryAfterSeconds: 50 * 60 });
    expect((await administrator.query("SELECT id FROM auth_tokens")).rows).toEqual(token.rows);
    expect((await row(id))?.role).toBe("agent");
    expect((await invite("other@example.com", "agent", 10 * MIN)).kind).toBe("invited");
  });

  test("two owners at once for the twentieth: both wait for the tenant's row, then one is written and one is refused", async () => {
    for (let n = 0; n < USER_INVITES_PER_HOUR - 1; n += 1) {
      await invite(`p${n}@example.com`, "agent", 0);
    }
    // The tenant's row is held by another, so that both invitations are in flight at one moment
    // (Gate 4, G1: started one after the other they would pass without the lock too).
    const holder = await database.administrator();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM tenants WHERE id = $1 FOR UPDATE", [a.tenantId]);
      const both = [invite("x@example.com", "agent", MIN), invite("y@example.com", "agent", MIN)];
      let waiting = 0;
      for (let tries = 0; tries < 150 && waiting < 2; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        waiting =
          (
            await administrator.query(
              `SELECT 1 FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock'
                 AND query LIKE 'SELECT 1 FROM tenants%'`,
            )
          ).rowCount ?? 0;
      }
      expect(waiting).toBe(2);
      await holder.query("COMMIT");
      expect((await Promise.all(both)).map((result) => result.kind).sort()).toEqual([
        "invited",
        "limited",
      ]);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
    }
  });

  test("the hour's edge: a second before the oldest is an hour old the wait is one second; at the hour exactly it no longer counts", async () => {
    for (let n = 0; n < USER_INVITES_PER_HOUR; n += 1) {
      await invite(`p${n}@example.com`, "agent", 0);
    }
    expect(await invite("late@example.com", "agent", 60 * MIN - 1000)).toEqual({
      kind: "limited",
      retryAfterSeconds: 1,
    });
    // All twenty are an hour old at once, and none is counted.
    expect((await invite("late@example.com", "agent", 60 * MIN)).kind).toBe("invited");
  });
});

describe("removing (P10, P11, P14, P15)", () => {
  test("V10: an active user is removed: their session ends, the row stays with its address and no password, one audit row with no address; removing again, or another tenant's user, or nobody, is not-found", async () => {
    const id = await invited();
    expect(await accept(id)).toBe(true);
    const session = { idHash: hashOf("s"), csrfToken: hashOf("c") };
    const signed = await finishSignIn(
      app,
      a.tenantId,
      id,
      { checked: HASH, matched: true },
      session,
      {
        now: at(MIN),
      },
    );
    const sessionId = signed.kind === "signed-in" ? signed.sessionId : "";
    expect((await useSession(app, a.tenantId, sessionId, at(MIN))).kind).toBe("live");

    expect(await removeUser(app, a.tenantId, owner, id, at(2 * MIN))).toEqual({
      kind: "removed",
      invitation: false,
    });
    expect(await useSession(app, a.tenantId, sessionId, at(2 * MIN))).toEqual({ kind: "ended" });
    expect(await row(id)).toEqual({
      email: NEW,
      role: "agent",
      removed: true,
      has_password: false,
    });
    expect((await audit()).at(-1)).toEqual({
      action: "user.removed",
      subject_id: id,
      actor_user_id: owner,
      details: { invitation: false },
    });
    expect(JSON.stringify(await audit())).not.toContain("@");
    expect((await listUsers(app, a.tenantId)).map((user) => user.id)).toEqual([owner]);

    // V15: alike.
    const gone = await removeUser(app, a.tenantId, owner, id, at(3 * MIN));
    expect(gone).toEqual({ kind: "not-found" });
    expect(await removeUser(app, a.tenantId, owner, ownerOfB)).toEqual(gone);
    expect(
      await removeUser(app, a.tenantId, owner, "00000000-0000-4000-8000-000000000009"),
    ).toEqual(gone);
    expect((await row(ownerOfB))?.removed).toBe(false);
  });

  test("V11: taking back an invitation: the link is dead, the address is emptied at once, the audit row says it was an invitation, and the address can be invited again as a new user", async () => {
    const id = await invited(NEW, "owner");
    const token = await administrator.query<{ id: string }>("SELECT id FROM auth_tokens");
    await issueLink(app, a.tenantId, token.rows[0]?.id as string, "invitation", hashOf("t"), at(0));
    expect(await removeUser(app, a.tenantId, owner, id, at(MIN))).toEqual({
      kind: "removed",
      invitation: true,
    });
    expect(await row(id)).toEqual({
      email: null,
      role: "owner",
      removed: true,
      has_password: false,
    });
    expect((await administrator.query("SELECT 1 FROM auth_tokens")).rowCount).toBe(0);
    expect((await audit()).at(-1)?.details).toEqual({ invitation: true });
    expect(await invited(NEW, "agent", 2 * MIN)).not.toBe(id);
  });

  test("V12, V14: the last owner who can sign in cannot remove or demote themselves, nor while the only other owner is invited; with a second active owner they can do either, themselves included", async () => {
    expect(await removeUser(app, a.tenantId, owner, owner)).toEqual({ kind: "last-owner" });
    expect(await changeUserRole(app, a.tenantId, owner, owner, "agent")).toEqual({
      kind: "last-owner",
    });
    const second = await invited(NEW, "owner");
    expect(await removeUser(app, a.tenantId, owner, owner)).toEqual({ kind: "last-owner" });
    expect(await changeUserRole(app, a.tenantId, owner, owner, "agent")).toEqual({
      kind: "last-owner",
    });
    expect(await row(owner)).toMatchObject({ role: "owner", removed: false, has_password: true });
    expect((await audit()).map((entry) => entry.action)).toEqual(["user.invited"]);

    expect(await accept(second)).toBe(true);
    expect(await changeUserRole(app, a.tenantId, owner, owner, "agent")).toMatchObject({
      kind: "done",
      changed: true,
      user: { id: owner, role: "agent" },
    });
    // The second owner removes themselves: the entry keeps them as its actor.
    await administrator.query("UPDATE users SET role = 'owner' WHERE id = $1", [owner]);
    expect(await removeUser(app, a.tenantId, second, second, at(MIN))).toEqual({
      kind: "removed",
      invitation: false,
    });
    expect((await audit()).at(-1)).toMatchObject({
      action: "user.removed",
      subject_id: second,
      actor_user_id: second,
    });
  });

  test("V12: two owners each removing the other at once leave one", async () => {
    const second = await invited(NEW, "owner");
    expect(await accept(second)).toBe(true);
    const both = await Promise.all([
      removeUser(app, a.tenantId, owner, second, at(MIN)),
      removeUser(app, a.tenantId, second, owner, at(MIN)),
    ]);
    expect(both.map((result) => result.kind).sort()).toEqual(["last-owner", "removed"]);
    // Put back for the tests after this one: whichever was removed is not a seeded row any more.
    const left = await administrator.query<{ id: string }>(
      "SELECT id FROM users WHERE tenant_id = $1 AND removed_at IS NULL",
      [a.tenantId],
    );
    expect(left.rows).toHaveLength(1);
    if (left.rows[0]?.id !== owner) {
      await administrator.query("ALTER TABLE users DISABLE TRIGGER USER");
      await administrator.query(
        "UPDATE users SET removed_at = NULL, password_hash = $2 WHERE id = $1",
        [owner, HASH],
      );
      await administrator.query("ALTER TABLE users ENABLE TRIGGER USER");
    }
  });
});

describe("a role change (P12, P15)", () => {
  test("V13: the user is answered with the new role and one audit row says from and to; the same role again writes nothing; it works on an invited user; nobody of this tenant is not-found", async () => {
    // The owner has a session: a change of somebody's role ends nobody's.
    const session = { idHash: hashOf("role"), csrfToken: hashOf("role c") };
    const stored = await administrator.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id = $1",
      [owner],
    );
    const signed = await finishSignIn(
      app,
      a.tenantId,
      owner,
      { checked: stored.rows[0]?.password_hash as string, matched: true },
      session,
      { now: at(0) },
    );
    expect(signed.kind).toBe("signed-in");
    const sessionId = signed.kind === "signed-in" ? signed.sessionId : "";
    const id = await invited(NEW, "agent");
    expect(await changeUserRole(app, a.tenantId, owner, id, "owner", at(MIN))).toEqual({
      kind: "done",
      changed: true,
      user: {
        id,
        email: NEW,
        role: "owner",
        status: "invited",
        displayName: null,
        invitationExpiresAt: null,
      },
    });
    expect((await audit()).at(-1)).toEqual({
      action: "user.role-changed",
      subject_id: id,
      actor_user_id: owner,
      details: { from: "agent", to: "owner" },
    });
    const before = await audit();
    expect(await changeUserRole(app, a.tenantId, owner, id, "owner")).toMatchObject({
      kind: "done",
      changed: false,
    });
    expect(await audit()).toEqual(before);

    expect(await changeUserRole(app, a.tenantId, owner, ownerOfB, "agent")).toEqual({
      kind: "not-found",
    });
    expect((await row(ownerOfB))?.role).toBe("owner");
    expect(
      await changeUserRole(app, a.tenantId, owner, "00000000-0000-4000-8000-000000000009", "agent"),
    ).toEqual({ kind: "not-found" });
    expect((await useSession(app, a.tenantId, sessionId, at(2 * MIN))).kind).toBe("live");
    await removeUser(app, a.tenantId, owner, id);
    expect(await changeUserRole(app, a.tenantId, owner, id, "agent")).toEqual({
      kind: "not-found",
    });
  });
});

describe("V17: the list (P16)", () => {
  test("the tenant's users who are not removed, oldest first, with the fields of P16 and no other; nothing of another tenant", async () => {
    const first = await invited("one@example.com", "agent", 0);
    const second = await invited("two@example.com", "owner", MIN);
    const third = await invited("three@example.com", "agent", 2 * MIN);
    await removeUser(app, a.tenantId, owner, second);
    expect(await listUsers(app, a.tenantId)).toEqual([
      {
        id: owner,
        email: "owner-a@example.com",
        role: "owner",
        status: "active",
        displayName: null,
      },
      {
        id: first,
        email: "one@example.com",
        role: "agent",
        status: "invited",
        displayName: null,
        invitationExpiresAt: null,
      },
      {
        id: third,
        email: "three@example.com",
        role: "agent",
        status: "invited",
        displayName: null,
        invitationExpiresAt: null,
      },
    ]);
    expect((await listUsers(app, b.tenantId)).map((user) => user.id)).toEqual([ownerOfB]);
  });
});
