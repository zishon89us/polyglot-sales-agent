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
  issueInvitationLink,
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

const NOW = new Date("2100-01-01T00:00:00.000Z");
const NEW = "noor@example.com";
const hashOf = (text: string) => createHash("sha256").update(text).digest();

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  const cross = await database.client(CROSS_ROLE);
  a = await seedTenant(cross, pool, "a", "+15550100");
  b = await seedTenant(cross, pool, "b", "+15550101");
}, 30_000);

afterAll(async () => {
  await pool.end();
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
  });

  test("I2: invited again before the link is used, the earlier invitation is gone and only the new one is left", async () => {
    const first = await inviteOwner(app, a.tenantId, NEW, NOW);
    const firstId = first.kind === "invited" ? first.tokenId : "";
    expect((await issueInvitationLink(app, a.tenantId, firstId, hashOf("one"), NOW)).kind).toBe(
      "issued",
    );
    const second = await inviteOwner(app, a.tenantId, NEW, NOW);
    expect(second).toMatchObject({ kind: "invited", again: true });
    const left = await tokens(NEW);
    expect(left.map((row) => row.id)).toEqual([second.kind === "invited" ? second.tokenId : ""]);
    expect(left[0]?.token_hash).toBeNull();
    expect((await users(NEW)).length).toBe(1);
    // The first job is still there: it finds no row and sends nothing (L4).
    expect((await jobs()).length).toBe(2);
    expect(await issueInvitationLink(app, a.tenantId, firstId, hashOf("late"), NOW)).toEqual({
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

  test("I5: another tenant's address is refused by name, and nothing of the try is kept", async () => {
    expect(await inviteOwner(app, a.tenantId, "owner-b@example.com", NOW)).toEqual({
      kind: "address-taken",
    });
    await inviteOwner(app, b.tenantId, NEW, NOW);
    expect(await inviteOwner(app, a.tenantId, NEW, NOW)).toEqual({ kind: "address-taken" });
    expect(await users(NEW)).toMatchObject([{ tenant_id: b.tenantId }]);
    expect((await jobs()).map((job) => job.tenant_id)).toEqual([b.tenantId]);
  });

  test("I6: a tenant that does not exist", async () => {
    expect(await inviteOwner(app, "00000000-0000-4000-8000-000000000000", NEW, NOW)).toEqual({
      kind: "no-tenant",
    });
    expect(await users(NEW)).toEqual([]);
  });

  test("I7: two invitations of one new address at once leave one user and one invitation that works", async () => {
    const both = await Promise.all([
      inviteOwner(app, a.tenantId, NEW),
      inviteOwner(app, a.tenantId, NEW),
    ]);
    expect(both.map((one) => one.kind).sort()).toEqual(["invited", "invited"]);
    expect((await users(NEW)).length).toBe(1);
    expect((await tokens(NEW)).length).toBe(1);
  });
});

describe("giving an invitation its link", () => {
  let tokenId: string;
  beforeEach(async () => {
    const invited = await inviteOwner(app, a.tenantId, NEW, NOW);
    tokenId = invited.kind === "invited" ? invited.tokenId : "";
  });

  test("L1: stores the hash with seven days from now, and names whom to write to", async () => {
    const issued = await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW);
    expect(issued).toEqual({
      kind: "issued",
      email: NEW,
      tenantName: expect.any(String),
      expiresAt: new Date(NOW.getTime() + INVITATION_LIFETIME_MS),
    });
    expect(INVITATION_LIFETIME_MS).toBe(604_800_000);
    expect(await tokens(NEW)).toMatchObject([
      { token_hash: hashOf("one"), expires_at: new Date(NOW.getTime() + INVITATION_LIFETIME_MS) },
    ]);
  });

  test("L2: a second run replaces the hash, so the first link is dead", async () => {
    await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW);
    const later = new Date(NOW.getTime() + 60_000);
    expect((await issueInvitationLink(app, a.tenantId, tokenId, hashOf("two"), later)).kind).toBe(
      "issued",
    );
    expect(await tokens(NEW)).toMatchObject([
      { token_hash: hashOf("two"), expires_at: new Date(later.getTime() + INVITATION_LIFETIME_MS) },
    ]);
  });

  test("L3: a used invitation gets no new link", async () => {
    await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW);
    await administrator.query("UPDATE auth_tokens SET used_at = $2 WHERE id = $1", [
      tokenId,
      new Date(NOW.getTime() + 1_000),
    ]);
    expect(
      await issueInvitationLink(
        app,
        a.tenantId,
        tokenId,
        hashOf("two"),
        new Date(NOW.getTime() + 2_000),
      ),
    ).toEqual({ kind: "nothing" });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: hashOf("one") }]);
  });

  test("L4: an identifier that names nothing, or a reset", async () => {
    expect(
      await issueInvitationLink(
        app,
        a.tenantId,
        "00000000-0000-4000-8000-000000000000",
        hashOf("one"),
        NOW,
      ),
    ).toEqual({ kind: "nothing" });
    await administrator.query("UPDATE auth_tokens SET kind = 'reset' WHERE id = $1", [tokenId]);
    expect(await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: null }]);
  });

  test("L5: an invitation whose time has passed gets no new link; the last moment before does", async () => {
    await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW);
    const end = NOW.getTime() + INVITATION_LIFETIME_MS;
    expect(
      await issueInvitationLink(app, a.tenantId, tokenId, hashOf("two"), new Date(end)),
    ).toEqual({ kind: "nothing" });
    expect(
      (await issueInvitationLink(app, a.tenantId, tokenId, hashOf("two"), new Date(end - 1))).kind,
    ).toBe("issued");
  });

  test("L6: a removed user's invitation gets no link", async () => {
    await administrator.query(
      "UPDATE users SET removed_at = now(), email = NULL WHERE email = $1",
      [NEW],
    );
    expect(await issueInvitationLink(app, a.tenantId, tokenId, hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
  });

  test("L7: another tenant's scope does not see the invitation", async () => {
    expect(await issueInvitationLink(app, b.tenantId, tokenId, hashOf("one"), NOW)).toEqual({
      kind: "nothing",
    });
    expect(await tokens(NEW)).toMatchObject([{ token_hash: null }]);
  });
});
