// A staff user's display name at the table (design note
// docs/design/notes/m4-u11b-display-name.md, sections 6 and 7). The
// table's check refuses less than the function of the core package: every
// name that function accepts is stored, as the tenant's own role writes it.

import { DISPLAY_NAME_CHANGES_PER_DAY, displayName } from "@polyglot-sales-agent/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { DISPLAY_NAMES } from "../../core/src/display-name.cases.ts";
import { APP_ROLE, CROSS_ROLE, changeOwnName, type Database, listUsers } from "../src/index.ts";
import { adopt, createTestDatabase, type TestDatabase } from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let tenant = "";
let other = "";
let sara = "";
let omar = "";
let stranger = "";
const T0 = Math.ceil(Date.now() / 1_000) * 1_000;
const at = (ms: number): Date => new Date(T0 + ms);
const HOUR = 60 * 60_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  const tenants = await administrator.query<{ id: string }>(
    `INSERT INTO tenants (name, pack, time_zone, default_language)
     VALUES ('Tenant n', 'faq-only', 'Asia/Riyadh', 'ar'), ('Tenant m', 'faq-only', 'Asia/Riyadh', 'ar')
     RETURNING id`,
  );
  tenant = tenants.rows[0]?.id as string;
  other = tenants.rows[1]?.id as string;
  const users = await administrator.query<{ id: string }>(
    `INSERT INTO users (tenant_id, email, role)
     VALUES ($1, 'sara@example.com', 'owner'), ($1, 'omar@example.com', 'agent'),
            ($2, 'stranger@example.com', 'owner')
     RETURNING id`,
    [tenant, other],
  );
  [sara, omar, stranger] = users.rows.map((row) => row.id) as [string, string, string];
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("UPDATE users SET display_name = NULL, removed_at = NULL");
  await administrator.query("TRUNCATE audit_log");
});

const nameOf = async (user: string): Promise<string | null> =>
  (
    await administrator.query<{ display_name: string | null }>(
      "SELECT display_name FROM users WHERE id = $1",
      [user],
    )
  ).rows[0]?.display_name ?? null;

describe("what the table holds", () => {
  test("every name the rule accepts is stored as the tenant's own role writes it, the joiners among them", async () => {
    for (const [why, , stored] of DISPLAY_NAMES.accepted) {
      // Past the limit on changes, which is not what is tested here.
      await administrator.query("TRUNCATE audit_log");
      await administrator.query("UPDATE users SET display_name = NULL WHERE id = $1", [sara]);
      expect(await changeOwnName(app, tenant, sara, stored, at(0)), why).toEqual({
        kind: "changed",
      });
      expect(await nameOf(sara), why).toBe(stored);
    }
  });

  test("the table itself refuses a name that is empty, too long, has an at sign, a space at an end or two together, a control character or one that turns a line round", async () => {
    for (const name of [
      "",
      "a".repeat(61),
      "sara@example.com",
      " Sara",
      "Sara ",
      "Sara  Khan",
      "Sara\tKhan",
      "Sara\nKhan",
      "Sara\u0085Khan",
      "Sara\u2028Khan",
      "Sara\u202EKhan",
      "\u2066Sara\u2069",
    ]) {
      await expect(
        administrator.query("UPDATE users SET display_name = $2 WHERE id = $1", [sara, name]),
        JSON.stringify(name),
      ).rejects.toMatchObject({ constraint: "users_display_name_shape" });
    }
    // The rule of the core package refuses every one of them first.
    expect(displayName("Sara\u202EKhan")).toBeUndefined();
  });

  test("the role that reads across tenants cannot read a name", async () => {
    const cross = await database.client(CROSS_ROLE);
    try {
      await expect(cross.query("SELECT display_name FROM users LIMIT 1")).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await cross.end();
    }
  });
});

describe("a user's own name (N1, N3, N8)", () => {
  test("is theirs alone: no other user's changes, and another tenant's user is not found through this tenant", async () => {
    await changeOwnName(app, tenant, sara, "Sara", at(0));
    expect([await nameOf(sara), await nameOf(omar), await nameOf(stranger)]).toEqual([
      "Sara",
      null,
      null,
    ]);
    expect(await changeOwnName(app, tenant, stranger, "Sara", at(0))).toEqual({
      kind: "no-such-user",
    });
    expect(await nameOf(stranger)).toBeNull();
  });

  test("two users of a tenant may have one name, and the owners' list shows each", async () => {
    await changeOwnName(app, tenant, sara, "Sara", at(0));
    expect(await changeOwnName(app, tenant, omar, "Sara", at(0))).toEqual({ kind: "changed" });
    // Both rows were made in one statement, so the list's order between them is by identifier.
    expect(
      (await listUsers(app, tenant)).map((user) => [user.email, user.displayName]).sort(),
    ).toEqual([
      ["omar@example.com", "Sara"],
      ["sara@example.com", "Sara"],
    ]);
  });

  test("the name they have writes nothing; the audit log has each change, with no name in it", async () => {
    await changeOwnName(app, tenant, sara, "Sara", at(0));
    expect(await changeOwnName(app, tenant, sara, "Sara", at(1_000))).toEqual({
      kind: "unchanged",
    });
    await changeOwnName(app, tenant, sara, "Sara Khan", at(2_000));
    const log = await administrator.query(
      "SELECT action, subject_id, actor_user_id, details FROM audit_log ORDER BY created_at",
    );
    expect(log.rows).toEqual([
      { action: "user.name-changed", subject_id: sara, actor_user_id: sara, details: {} },
      { action: "user.name-changed", subject_id: sara, actor_user_id: sara, details: {} },
    ]);
    expect(JSON.stringify(log.rows)).not.toContain("Khan");
  });

  test("five changes in 24 hours and no more, for that user alone; 24 hours after the first, one more", async () => {
    for (let change = 0; change < DISPLAY_NAME_CHANGES_PER_DAY; change += 1) {
      expect(await changeOwnName(app, tenant, sara, `Sara ${change}`, at(change * HOUR))).toEqual({
        kind: "changed",
      });
    }
    const sixth = await changeOwnName(app, tenant, sara, "Sara again", at(5 * HOUR));
    expect(sixth).toEqual({ kind: "limited", retryAfterSeconds: 19 * 60 * 60 });
    expect(await nameOf(sara)).toBe("Sara 4");
    // The name they have is no change, and is not refused for the limit.
    expect(await changeOwnName(app, tenant, sara, "Sara 4", at(5 * HOUR))).toEqual({
      kind: "unchanged",
    });
    expect(await changeOwnName(app, tenant, omar, "Omar", at(5 * HOUR))).toEqual({
      kind: "changed",
    });
    expect(await changeOwnName(app, tenant, sara, "Sara again", at(24 * HOUR))).toEqual({
      kind: "changed",
    });
  });

  test("two changes at once by one user at the limit's edge: one is taken", async () => {
    for (let change = 0; change < DISPLAY_NAME_CHANGES_PER_DAY - 1; change += 1) {
      await changeOwnName(app, tenant, sara, `Sara ${change}`, at(change * 1_000));
    }
    const both = await Promise.all([
      changeOwnName(app, tenant, sara, "One", at(HOUR)),
      changeOwnName(app, tenant, sara, "Two", at(HOUR)),
    ]);
    expect(both.map((result) => result.kind).sort()).toEqual(["changed", "limited"]);
  });

  test("a removed user changes nothing, and their name stays on their row (N7)", async () => {
    await changeOwnName(app, tenant, omar, "Omar", at(0));
    await administrator.query("UPDATE users SET removed_at = now() WHERE id = $1", [omar]);
    expect(await changeOwnName(app, tenant, omar, "Somebody", at(1_000))).toEqual({
      kind: "no-such-user",
    });
    expect(await nameOf(omar)).toBe("Omar");
  });
});
