// Which addresses are unique among a business's own people (M4 unit
// U10, first slice; design note docs/design/notes/m4-u10-users-of-a-tenant.md:
// P1, P2, P8 and P13; cases V2 to V5, V8, V12, V18 and V19, as far as
// the database's functions go: the routes are a later slice's).

import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  findUserByAddress,
  inviteOwner,
  inviteOwnerAsOperator,
  issueLink,
  loadMigrations,
  MIGRATE_ROLE,
  migrateDown,
  migrateUp,
  requestReset,
  useLink,
  withTenant,
} from "../src/index.ts";
import {
  adopt,
  createTestDatabase,
  MIGRATIONS_DIRECTORY,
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
let c: SeededTenant;
let seeded: string[];

const HASH = "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5";
const OWNER_A = "owner-a@example.com";
const NEW = "noor@example.com";
const hashOf = (text: string) => createHash("sha256").update(text).digest();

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
  c = await seedTenant(seeding, pool, "c", "+15550102");
  seeded = (await administrator.query<{ id: string }>("SELECT id FROM users")).rows.map(
    (row) => row.id,
  );
}, 30_000);

afterAll(async () => {
  await pool.end();
  await crossPool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE jobs");
  await administrator.query("DELETE FROM audit_log WHERE subject_type = 'user'");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query("DELETE FROM auth_tokens");
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  // Every user but the three the seed made: a test may have invited an owner's address elsewhere.
  await administrator.query("DELETE FROM users WHERE NOT (id = ANY($1::uuid[]))", [seeded]);
});

/** Invites `email` as an owner of a tenant and issues the link, as the operator's command and the worker would. */
async function invited(tenant: SeededTenant, email: string) {
  const made = await inviteOwner(app, tenant.tenantId, email);
  if (made.kind !== "invited") {
    throw new Error(`not invited: ${made.kind}`);
  }
  const token = hashOf(`token ${tenant.tenantId} ${email}`);
  expect((await issueLink(app, tenant.tenantId, made.tokenId, "invitation", token)).kind).toBe(
    "issued",
  );
  return {
    userId: made.userId,
    accept: () =>
      useLink(
        app,
        tenant.tenantId,
        made.tokenId,
        { kind: "invitation", displayName: "Sara" },
        token,
        HASH,
      ),
  };
}
const user = async (id: string) =>
  (
    await administrator.query<{
      has_password: boolean;
      removed: boolean;
      role: string;
      email: string | null;
    }>(
      "SELECT has_password, removed_at IS NOT NULL AS removed, role, email FROM users WHERE id = $1",
      [id],
    )
  ).rows[0];
const linkUsed = async (userId: string) =>
  (
    await administrator.query<{ used: boolean }>(
      "SELECT used_at IS NOT NULL AS used FROM auth_tokens WHERE user_id = $1",
      [userId],
    )
  ).rows.map((row) => row.used);
const remove = (userId: string) =>
  administrator.query("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [
    userId,
  ]);
/** As the application role inside a tenant: what the product's own code can do. */
const asTenant = <T>(tenant: SeededTenant, work: (tx: pg.PoolClient) => Promise<T>) =>
  withTenant(pool, tenant.tenantId, (tx) => work(tx as unknown as pg.PoolClient));

describe("P1: an invitation is always written; the second account is refused when it is accepted", () => {
  test("V2: tenant b invites an address that is a's active user, one that a has only invited, one that is nobody's and one that a removed: each is written, alike", async () => {
    await invited(a, "only-invited@example.com");
    const gone = await invited(a, "removed@example.com");
    expect(await gone.accept()).toBe(true);
    await remove(gone.userId);

    const results = [];
    for (const email of [OWNER_A, "only-invited@example.com", NEW, "removed@example.com"]) {
      const made = await inviteOwner(app, b.tenantId, email);
      results.push({ kind: made.kind, again: made.kind === "invited" ? made.again : undefined });
      const row = made.kind === "invited" ? await user(made.userId) : undefined;
      expect(row, email).toMatchObject({ has_password: false, removed: false, email });
    }
    expect(results).toEqual(Array(4).fill({ kind: "invited", again: false }));
    // One email job each, and nothing in any of them but the link's row.
    const jobs = await administrator.query<{ tenant_id: string; keys: string[] }>(
      "SELECT tenant_id, ARRAY(SELECT jsonb_object_keys(payload)) AS keys FROM jobs WHERE tenant_id = $1",
      [b.tenantId],
    );
    expect(jobs.rows).toEqual(Array(4).fill({ tenant_id: b.tenantId, keys: ["tokenId"] }));
  });

  test("V3: a's active user opens b's link: refused, no password set, the link not spent, still a's user; after a removes the person the same link sets a password", async () => {
    const mine = await invited(a, NEW);
    expect(await mine.accept()).toBe(true);
    const theirs = await invited(b, NEW);

    expect(await theirs.accept()).toBe(false);
    expect(await user(theirs.userId)).toMatchObject({ has_password: false, removed: false });
    expect(await linkUsed(theirs.userId)).toEqual([false]);
    expect(await user(mine.userId)).toMatchObject({ has_password: true, removed: false });
    expect(await findUserByAddress(cross, NEW)).toEqual({
      tenantId: a.tenantId,
      userId: mine.userId,
    });
    // Nothing was written for the refusal: no audit row says the invitation was accepted.
    const accepted = await administrator.query(
      "SELECT 1 FROM audit_log WHERE action = 'user.invitation-accepted' AND tenant_id = $1",
      [b.tenantId],
    );
    expect(accepted.rowCount).toBe(0);

    await remove(mine.userId);
    expect(await theirs.accept()).toBe(true);
    expect(await findUserByAddress(cross, NEW)).toEqual({
      tenantId: b.tenantId,
      userId: theirs.userId,
    });
  });

  test("V4: two tenants invite one new address: the first acceptance works and the second is refused; at one moment, exactly one works", async () => {
    const first = await invited(a, NEW);
    const second = await invited(b, NEW);
    expect(await second.accept()).toBe(true);
    expect(await first.accept()).toBe(false);
    expect(await user(first.userId)).toMatchObject({ has_password: false });

    const one = await invited(a, "race@example.com");
    const other = await invited(b, "race@example.com");
    const both = await Promise.all([one.accept(), other.accept()]);
    expect(both.filter(Boolean)).toHaveLength(1);
    const withPassword = await administrator.query(
      "SELECT 1 FROM users WHERE email = 'race@example.com' AND has_password",
    );
    expect(withPassword.rowCount).toBe(1);
  });

  test("V5: finding a user by address meets only one who can sign in: the active one whichever row is older, nobody for an address that is only invited however many tenants invited it, nobody for a removed one", async () => {
    // Invited by b first, then active in a: the older row is b's, and a's is found.
    const older = await invited(b, NEW);
    const mine = await invited(a, NEW);
    expect(await mine.accept()).toBe(true);
    expect(await findUserByAddress(cross, NEW)).toEqual({
      tenantId: a.tenantId,
      userId: mine.userId,
    });
    expect((await user(older.userId))?.has_password).toBe(false);

    await invited(a, "twice@example.com");
    await invited(b, "twice@example.com");
    expect(await findUserByAddress(cross, "twice@example.com")).toBeUndefined();

    await remove(mine.userId);
    expect(await findUserByAddress(cross, NEW)).toBeUndefined();
    // A reset asked for a user who is only invited queues nothing, as before.
    expect(await requestReset(app, b.tenantId, older.userId)).toBe(false);
  });

  test("within a tenant an address is one user among those not removed, and the cross-tenant role reads `has_password` and still not `password_hash`", async () => {
    await invited(a, NEW);
    await expect(
      asTenant(a, (tx) =>
        tx.query("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'agent')", [
          a.tenantId,
          NEW,
        ]),
      ),
    ).rejects.toMatchObject({ code: "23505", constraint: "users_one_address_in_a_tenant" });
    // Nor can a row be written for another tenant from inside this one, whatever the address.
    await expect(
      asTenant(a, (tx) =>
        tx.query("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'agent')", [
          b.tenantId,
          "elsewhere@example.com",
        ]),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Inviting again is the same user, not a second row.
    expect(await inviteOwner(app, a.tenantId, NEW)).toMatchObject({ kind: "invited", again: true });

    const other = await database.client(CROSS_ROLE);
    expect(
      (await other.query("SELECT has_password FROM users WHERE email = $1", [OWNER_A])).rows,
    ).toEqual([{ has_password: true }]);
    await expect(other.query("SELECT password_hash FROM users")).rejects.toMatchObject({
      code: "42501",
    });
  });
});

describe("V19: the operator is still told (ADR 0008)", () => {
  test("an address that is another tenant's active user is refused and nothing is written; one another tenant has only invited is invited; this tenant's own active user is said to have an account here", async () => {
    const before = await administrator.query("SELECT count(*)::int AS n FROM users");
    expect(await inviteOwnerAsOperator(cross, app, b.tenantId, OWNER_A)).toEqual({
      kind: "address-taken",
    });
    expect((await administrator.query("SELECT count(*)::int AS n FROM users")).rows).toEqual(
      before.rows,
    );
    expect((await administrator.query("SELECT 1 FROM jobs")).rowCount).toBe(0);

    await invited(a, NEW);
    expect(await inviteOwnerAsOperator(cross, app, b.tenantId, NEW)).toMatchObject({
      kind: "invited",
      again: false,
    });
    expect(await inviteOwnerAsOperator(cross, app, a.tenantId, OWNER_A)).toEqual({
      kind: "has-account",
    });
  });
});

describe("P2, V8: the table itself refuses an address the code would not write to", () => {
  const insert = (email: string) =>
    asTenant(a, (tx) =>
      tx.query("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'agent')", [
        a.tenantId,
        email,
      ]),
    );
  test.each([
    ["a space", "no or@example.com", "users_address_shape"],
    ["a comma", "no,r@example.com", "users_address_shape"],
    ["a parenthesis", "no(r)@example.com", "users_address_shape"],
    ["no dot after the @", "noor@example", "users_address_shape"],
    ["a dot first", ".noor@example.com", "users_address_shape"],
    ["a dot before the @", "noor.@example.com", "users_address_shape"],
    ["two dots together", "no..or@example.com", "users_address_no_two_dots"],
    ["65 characters before the @", `${"a".repeat(65)}@example.com`, "users_address_local_part"],
    ["a part of the host of 64", `noor@${"a".repeat(64)}.com`, "users_address_host_parts"],
  ])("%s", async (_what, email, constraint) => {
    await expect(insert(email)).rejects.toMatchObject({ code: "23514", constraint });
  });

  test("the longest of each that is allowed is stored: 64 before the @, a part of the host of 63, 254 bytes in all; 255 is refused", async () => {
    await insert(`${"a".repeat(64)}@example.com`);
    await insert(`noor@${"a".repeat(63)}.com`);
    const host = `${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`;
    const longest = `${"e".repeat(64)}@${host}`;
    expect(Buffer.byteLength(longest)).toBe(254);
    await insert(longest);
    await expect(insert(`${"e".repeat(64)}@${host}m`)).rejects.toMatchObject({ code: "23514" });
  });
});

describe("P13, V12: a tenant keeps an owner who can sign in", () => {
  const demote = (tenant: SeededTenant, userId: string) =>
    asTenant(tenant, (tx) => tx.query("UPDATE users SET role = 'agent' WHERE id = $1", [userId]));
  const removeAs = (tenant: SeededTenant, userId: string) =>
    asTenant(tenant, (tx) =>
      tx.query("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [userId]),
    );
  const ownerOf = async (tenant: SeededTenant, label: string) =>
    (
      await administrator.query<{ id: string }>(
        "SELECT id FROM users WHERE tenant_id = $1 AND email = $2",
        [tenant.tenantId, `owner-${label}@example.com`],
      )
    ).rows[0]?.id as string;
  const LAST = { code: "23514", constraint: "users_keep_an_owner" };

  test("the only owner can be neither removed nor made an agent; nor when the only other owner is invited and has not accepted; once that one accepts, both are allowed", async () => {
    const only = await ownerOf(c, "c");
    await expect(demote(c, only)).rejects.toMatchObject(LAST);
    await expect(removeAs(c, only)).rejects.toMatchObject(LAST);

    const second = await invited(c, NEW);
    await expect(demote(c, only)).rejects.toMatchObject(LAST);
    await expect(removeAs(c, only)).rejects.toMatchObject(LAST);

    expect(await second.accept()).toBe(true);
    await demote(c, only);
    expect((await user(only))?.role).toBe("agent");
    // Back, for the tests after this one.
    await asTenant(c, (tx) => tx.query("UPDATE users SET role = 'owner' WHERE id = $1", [only]));
  });

  test("an invited owner can be taken back or made an agent whoever else there is, also where nobody can sign in", async () => {
    const tenant = (
      await administrator.query<{ id: string }>(
        `INSERT INTO tenants (name, pack, time_zone, default_language)
         VALUES ('Nobody yet', 'faq-only', 'UTC', 'en') RETURNING id`,
      )
    ).rows[0]?.id as string;
    const empty = { ...c, tenantId: tenant };
    const first = await inviteOwner(app, tenant, "first@example.com");
    const second = await inviteOwner(app, tenant, "second@example.com");
    if (first.kind !== "invited" || second.kind !== "invited") {
      throw new Error("not invited");
    }
    await demote(empty, first.userId);
    await removeAs(empty, second.userId);
    expect(await user(first.userId)).toMatchObject({ role: "agent", removed: false });
    expect(await user(second.userId)).toMatchObject({ removed: true });
  });

  test("two owners who can sign in, each removing the other at one moment, leave one", async () => {
    const one = await ownerOf(b, "b");
    const other = await invited(b, NEW);
    expect(await other.accept()).toBe(true);
    const done = await Promise.allSettled([removeAs(b, one), removeAs(b, other.userId)]);
    expect(done.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(done.find((result) => result.status === "rejected")).toMatchObject({ reason: LAST });
    const left = await administrator.query(
      "SELECT 1 FROM users WHERE tenant_id = $1 AND role = 'owner' AND removed_at IS NULL AND has_password",
      [b.tenantId],
    );
    expect(left.rowCount).toBe(1);
  });
});

describe("V18: migration 0026, with rows", () => {
  async function scratchAt() {
    const scratch = await createTestDatabase({ migrate: true });
    const admin = await scratch.administrator();
    const client = await scratch.client(MIGRATE_ROLE);
    const all = loadMigrations(MIGRATIONS_DIRECTORY);
    const at = all.findIndex((migration) => migration.name === "users_address_rule");
    expect(at).toBe(25);
    const tenant = async (name: string) =>
      (
        await admin.query<{ id: string }>(
          `INSERT INTO tenants (name, pack, time_zone, default_language)
           VALUES ($1, 'booking', 'UTC', 'en') RETURNING id`,
          [name],
        )
      ).rows[0]?.id as string;
    const down = async () => {
      for (let step = all.length; step > at; step -= 1) {
        await migrateDown(client, all);
      }
    };
    return { scratch, admin, client, all, at, tenant, down };
  }
  const indexes = async (admin: pg.Client) =>
    (
      await admin.query<{ indexname: string; indexdef: string }>(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'users' AND indexname LIKE 'users_one_address%' ORDER BY 1",
      )
    ).rows;

  test("its way back restores the old index and rule and takes the column away, and forward again brings the new ones, with rows kept; the way back stops, naming the users and no address, once two tenants hold one address", async () => {
    const { scratch, admin, client, all, at, tenant, down } = await scratchAt();
    try {
      const t1 = await tenant("One");
      const t2 = await tenant("Two");
      const owner = (
        await admin.query<{ id: string }>(
          "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'kept@example.com', $2, 'owner') RETURNING id",
          [t1, HASH],
        )
      ).rows[0]?.id as string;
      await down();
      expect(await indexes(admin)).toEqual([
        {
          indexname: "users_one_address",
          indexdef: expect.stringMatching(/\(email\) WHERE \(removed_at IS NULL\)$/),
        },
      ]);
      const columns = await admin.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'has_password'",
      );
      expect(columns.rowCount).toBe(0);
      // The old rule: an owner with no password counts as the tenant's other owner.
      await admin.query(
        "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'invited@example.com', 'owner')",
        [t1],
      );
      await admin.query("UPDATE users SET role = 'agent' WHERE id = $1", [owner]);
      await admin.query("UPDATE users SET role = 'owner' WHERE id = $1", [owner]);

      await migrateUp(client, all);
      expect((await indexes(admin)).map((row) => row.indexname)).toEqual([
        "users_one_address",
        "users_one_address_in_a_tenant",
      ]);
      expect((await indexes(admin))[0]?.indexdef).toMatch(
        /\(email\) WHERE \(\(removed_at IS NULL\) AND has_password\)$/,
      );
      expect(
        (await admin.query("SELECT has_password FROM users WHERE id = $1", [owner])).rows,
      ).toEqual([{ has_password: true }]);
      await expect(
        admin.query("UPDATE users SET role = 'agent' WHERE id = $1", [owner]),
      ).rejects.toMatchObject({ constraint: "users_keep_an_owner" });

      // Two tenants now hold one address among users not removed: the way back cannot make the old index.
      const twice = (
        await admin.query<{ id: string }>(
          "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'kept@example.com', 'owner') RETURNING id",
          [t2],
        )
      ).rows[0]?.id as string;
      // Down to just above it first: later migrations go back whatever the users hold.
      for (let step = all.length; step > at + 1; step -= 1) {
        await migrateDown(client, all);
      }
      const refused = await migrateDown(client, all).then(
        () => undefined,
        (error: Error) => error,
      );
      expect(refused?.message).toContain("cannot be reversed");
      expect(refused?.message).toContain(owner);
      expect(refused?.message).toContain(twice);
      expect(refused?.message).not.toContain("kept@");
      expect((await indexes(admin)).map((row) => row.indexname)).toHaveLength(2);
    } finally {
      await scratch.drop();
    }
  }, 60_000);

  test("forward it stops on a stored address the narrower rule would refuse, naming the user and no address, and changes nothing", async () => {
    const { scratch, admin, client, all, tenant, down } = await scratchAt();
    try {
      const t1 = await tenant("One");
      await down();
      const bad = (
        await admin.query<{ id: string }>(
          "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'no..dots@example.com', 'owner') RETURNING id",
          [t1],
        )
      ).rows[0]?.id as string;
      const refused = await migrateUp(client, all).then(
        () => undefined,
        (error: Error) => error,
      );
      expect(refused?.message).toContain(bad);
      expect(refused?.message).not.toContain("dots@");
      expect((await indexes(admin)).map((row) => row.indexname)).toEqual(["users_one_address"]);
    } finally {
      await scratch.drop();
    }
  }, 60_000);
});
