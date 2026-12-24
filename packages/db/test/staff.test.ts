// Inviting an owner, and giving an invitation its link (M4 unit U3, part
// three; ADR 0015; US-D10, 1): the cases of the design note
// docs/design/notes/m4-u3-owner-invitation.md, by their numbers.

import { createHash } from "node:crypto";
import { INVITATION_EMAIL_JOB, INVITATION_LIFETIME_MS } from "@polyglot-sales-agent/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  inviteOwner,
  inviteOwnerAsOperator,
  issueLink,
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
let crossPool: pg.Pool;
let cross: Database;
let a: SeededTenant;
let b: SeededTenant;

const NOW = new Date("2100-01-01T00:00:00.000Z");
const NEW = "noor@example.com";
const hashOf = (text: string) => createHash("sha256").update(text).digest();

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
  cross = adopt(CROSS_ROLE, crossPool);
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, pool, "a", "+15550100");
  b = await seedTenant(seeding, pool, "b", "+15550101");
}, 30_000);

afterAll(async () => {
  await pool.end();
  await crossPool.end();
  await database.drop();
});

// Each test starts from the seed: one owner with a password in each tenant.
beforeEach(async () => {
  await administrator.query("TRUNCATE jobs");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query(
    "DELETE FROM auth_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE email LIKE 'owner-%')",
  );
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM users WHERE email NOT LIKE 'owner-%' OR email IS NULL");
});

const users = async (email: string) =>
  (
    await administrator.query(
      "SELECT tenant_id, role, password_hash, removed_at FROM users WHERE email = $1",
      [email],
    )
  ).rows;
const tokens = async (email: string) =>
  (
    await administrator.query<{
      id: string;
      kind: string;
      token_hash: Buffer | null;
      expires_at: Date | null;
      used_at: Date | null;
    }>(
      `SELECT t.id, t.kind, t.token_hash, t.expires_at, t.used_at FROM auth_tokens t
       JOIN users u ON u.id = t.user_id WHERE u.email = $1 ORDER BY t.created_at, t.id`,
      [email],
    )
  ).rows;
const jobs = async () =>
  (await administrator.query("SELECT type, tenant_id, payload, state FROM jobs ORDER BY id")).rows;

describe("inviting an owner", () => {
  test("I1: a new address becomes an owner with no password, an invitation with no token, and one job", async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW, NOW);
    expect(invited).toEqual({
      kind: "invited",
      userId: expect.any(String),
      tokenId: expect.any(String),
      again: false,
    });
    expect(await users(NEW)).toEqual([
      { tenant_id: a.tenantId, role: "owner", password_hash: null, removed_at: null },
    ]);
    const tokenId = invited.kind === "invited" ? invited.tokenId : "";
    expect(await tokens(NEW)).toEqual([
      { id: tokenId, kind: "invitation", token_hash: null, expires_at: null, used_at: null },
    ]);
    expect(await jobs()).toEqual([
      {
        type: INVITATION_EMAIL_JOB,
        tenant_id: a.tenantId,
        payload: { tokenId },
        state: "queued",
      },
    ]);
    // The tenant's audit log names the user, never the address (ADR 0008).
    const audit = await administrator.query(
      "SELECT tenant_id, action, subject_type, subject_id, actor_user_id, details FROM audit_log WHERE action = 'user.invited'",
    );
    expect(audit.rows).toEqual([
      {
        tenant_id: a.tenantId,
        action: "user.invited",
        subject_type: "user",
        subject_id: invited.kind === "invited" ? invited.userId : "",
        actor_user_id: null,
        details: { role: "owner", by: "ops", again: false },
      },
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain("noor");
  });

  test("I2: invited again before the link is used, the earlier invitation is gone and only the new one is left", async () => {
    const first = await inviteOwner(app, a.tenantId, NEW, NOW);
    const firstId = first.kind === "invited" ? first.tokenId : "";
    expect((await issueLink(app, a.tenantId, firstId, "invitation", hashOf("one"), NOW)).kind).toBe(
      "issued",
    );
    // A reset of the same person is not an invitation, and stays.
    await administrator.query(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) SELECT tenant_id, id, 'reset' FROM users WHERE email = $1",
      [NEW],
    );
    const second = await inviteOwner(app, a.tenantId, NEW, NOW);
    expect(second).toMatchObject({ kind: "invited", again: true });
    expect((await tokens(NEW)).filter((row) => row.kind === "reset")).toHaveLength(1);
    await administrator.query("DELETE FROM auth_tokens WHERE kind = 'reset' AND used_at IS NULL");
    const left = await tokens(NEW);
    expect(left.map((row) => row.id)).toEqual([second.kind === "invited" ? second.tokenId : ""]);
    expect(left[0]?.token_hash).toBeNull();
    expect((await users(NEW)).length).toBe(1);
    // The first job is still there: it finds no row and sends nothing (L4).
    expect((await jobs()).length).toBe(2);
    expect(await issueLink(app, a.tenantId, firstId, "invitation", hashOf("late"), NOW)).toEqual({
      kind: "nothing",
    });
  });

  test("I3: an address with a password in this tenant is told so, and nothing is written", async () => {
    expect(await inviteOwner(app, a.tenantId, "owner-a@example.com", NOW)).toEqual({
      kind: "has-account",
    });
    expect(await jobs()).toEqual([]);
  });

  test("I4: a user of this tenant who is not an owner is not made one", async () => {
    await administrator.query(
      "INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'agent')",
      [a.tenantId, NEW],
    );
    expect(await inviteOwner(app, a.tenantId, NEW, NOW)).toEqual({ kind: "not-an-owner" });
    expect(await users(NEW)).toMatchObject([{ role: "agent" }]);
    expect(await tokens(NEW)).toEqual([]);
    expect(await jobs()).toEqual([]);
  });

  test("I5 (since migration 0026): the command of ops is told that an address has an account with another tenant, and nothing of the try is kept; an address another tenant has only invited is invited here too", async () => {
    expect(await inviteOwnerAsOperator(cross, app, a.tenantId, "owner-b@example.com", NOW)).toEqual(
      { kind: "address-taken" },
    );
    expect(await users("owner-b@example.com")).toMatchObject([{ tenant_id: b.tenantId }]);
    expect(await jobs()).toEqual([]);

    await inviteOwner(app, b.tenantId, NEW, NOW);
    expect(await inviteOwnerAsOperator(cross, app, a.tenantId, NEW, NOW)).toMatchObject({
      kind: "invited",
      again: false,
    });
    expect((await users(NEW)).map((row) => row.tenant_id).sort()).toEqual(
      [a.tenantId, b.tenantId].sort(),
    );
    expect((await jobs()).map((job) => job.tenant_id).sort()).toEqual(
      [a.tenantId, b.tenantId].sort(),
    );
  });

  test("I6: a tenant that does not exist", async () => {
    expect(await inviteOwner(app, "00000000-0000-4000-8000-000000000000", NEW, NOW)).toEqual({
      kind: "no-tenant",
    });
    expect(await users(NEW)).toEqual([]);
  });

  test.each([
    ["this tenant's", true],
    ["another tenant's", false],
  ])(
    "I7: an invitation that meets %s user of the address, written a moment before and not yet kept",
    async (_whose, same) => {
      // A second connection writes the user and holds it; the invitation
      // waits at the index, and goes on when the other is kept.
      const other = await database.administrator();
      try {
        await other.query("BEGIN");
        await other.query("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'owner')", [
          same ? a.tenantId : b.tenantId,
          NEW,
        ]);
        const waiting = inviteOwner(app, a.tenantId, NEW);
        // Long enough for the invitation to reach the index and wait there.
        for (let tries = 0; tries < 50; tries += 1) {
          const held = await administrator.query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'INSERT INTO users%'",
          );
          if (held.rowCount === 1) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        await other.query("COMMIT");
        const result = await waiting;
        if (same) {
          expect(result).toMatchObject({ kind: "invited", again: true });
          expect((await tokens(NEW)).length).toBe(1);
          expect((await users(NEW)).length).toBe(1);
        } else {
          // Since migration 0026 another tenant's invitation of the address is nothing to wait for or meet.
          expect(result).toMatchObject({ kind: "invited", again: false });
          expect((await tokens(NEW)).length).toBe(1);
          expect((await users(NEW)).length).toBe(2);
        }
      } finally {
        await other.query("ROLLBACK").catch(() => undefined);
        await other.end();
      }
    },
  );

  test("I8: a removed user's address is free: a new user is made, and the old one stays removed", async () => {
    const first = await inviteOwner(app, a.tenantId, NEW, NOW);
    const firstToken = first.kind === "invited" ? first.tokenId : "";
    await administrator.query(
      "ALTER TABLE users DISABLE TRIGGER USER; UPDATE users SET removed_at = now() WHERE email = 'noor@example.com'; ALTER TABLE users ENABLE TRIGGER USER",
    );
    const second = await inviteOwner(app, a.tenantId, NEW, NOW);
    expect(second).toMatchObject({ kind: "invited", again: false });
    expect((await users(NEW)).map((user) => user.removed_at === null).sort()).toEqual([
      false,
      true,
    ]);
    // The removed user's invitation gets no link (L6).
    expect(await issueLink(app, a.tenantId, firstToken, "invitation", hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
  });
});

describe("giving an invitation its link", () => {
  let tokenId: string;
  beforeEach(async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW, NOW);
    tokenId = invited.kind === "invited" ? invited.tokenId : "";
  });

  test("L1: stores the hash with seven days from now, and names whom to write to", async () => {
    const issued = await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW);
    expect(issued).toEqual({
      kind: "issued",
      email: NEW,
      tenantName: expect.any(String),
      role: "owner",
      expiresAt: new Date(NOW.getTime() + INVITATION_LIFETIME_MS),
    });
    expect(INVITATION_LIFETIME_MS).toBe(604_800_000);
    expect(await tokens(NEW)).toMatchObject([
      { token_hash: hashOf("one"), expires_at: new Date(NOW.getTime() + INVITATION_LIFETIME_MS) },
    ]);
  });

  test("L1, for an agent (unit U10's P19): the link's row is read with the role the user has when the link is made", async () => {
    await administrator.query("UPDATE users SET role = 'agent' WHERE email = $1", [NEW]);
    expect(
      await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW),
    ).toMatchObject({ kind: "issued", email: NEW, role: "agent" });
  });

  test("L2: a second run replaces the hash, so the first link is dead", async () => {
    await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW);
    const later = new Date(NOW.getTime() + 60_000);
    expect(
      (await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("two"), later)).kind,
    ).toBe("issued");
    expect(await tokens(NEW)).toMatchObject([
      { token_hash: hashOf("two"), expires_at: new Date(later.getTime() + INVITATION_LIFETIME_MS) },
    ]);
  });

  test("L3: a used invitation gets no new link", async () => {
    await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW);
    await administrator.query("UPDATE auth_tokens SET used_at = $2 WHERE id = $1", [
      tokenId,
      new Date(NOW.getTime() + 1_000),
    ]);
    expect(
      await issueLink(
        app,
        a.tenantId,
        tokenId,
        "invitation",
        hashOf("two"),
        new Date(NOW.getTime() + 2_000),
      ),
    ).toEqual({ kind: "nothing" });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: hashOf("one") }]);
  });

  test("L4: an identifier that names nothing, or a reset", async () => {
    expect(
      await issueLink(
        app,
        a.tenantId,
        "00000000-0000-4000-8000-000000000000",
        "invitation",
        hashOf("one"),
        NOW,
      ),
    ).toEqual({ kind: "nothing" });
    await administrator.query("UPDATE auth_tokens SET kind = 'reset' WHERE id = $1", [tokenId]);
    expect(await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: null }]);
  });

  test("L5: an invitation whose time has passed gets no new link; the last moment before does", async () => {
    await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW);
    const end = NOW.getTime() + INVITATION_LIFETIME_MS;
    expect(
      await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("two"), new Date(end)),
    ).toEqual({ kind: "nothing" });
    expect(
      (await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("two"), new Date(end - 1)))
        .kind,
    ).toBe("issued");
  });

  test("L6: a removed user's invitation gets no link", async () => {
    await administrator.query(
      "UPDATE users SET removed_at = now(), email = NULL WHERE email = $1",
      [NEW],
    );
    expect(await issueLink(app, a.tenantId, tokenId, "invitation", hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
  });

  test("L7: another tenant's scope does not see the invitation", async () => {
    expect(await issueLink(app, b.tenantId, tokenId, "invitation", hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: null }]);
  });
});
