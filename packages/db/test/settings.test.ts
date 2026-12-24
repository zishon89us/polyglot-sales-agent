// A tenant's setup in the database (M4 unit U8; migration 0023; design
// note docs/design/notes/m4-u8-tenant-setup.md, cases D1 to D6).

import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  loadMigrations,
  MIGRATE_ROLE,
  migrateDown,
  migrateUp,
  readTenantSetup,
  saveSettings,
  withTenant,
} from "../src/index.ts";
import {
  adopt,
  createTestDatabase,
  MIGRATIONS_DIRECTORY,
  mockCredentials,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let cross: pg.Client;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;
let owner: string;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
  app = adopt(APP_ROLE, pool);
  cross = await database.client(CROSS_ROLE);
  administrator = await database.administrator();
  a = await seedTenant(cross, pool, "a", "+15550100");
  b = await seedTenant(cross, pool, "b", "+15550101");
  owner = (
    await administrator.query<{ id: string }>(
      "SELECT id FROM users WHERE email = 'owner-a@example.com'",
    )
  ).rows[0]?.id as string;
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

describe("what the table holds", () => {
  test.each(["'{}'", "'{ur}'", "'{en,ar}'", "'{en,en}'", "'{ar,en,en}'", "NULL"])(
    "D1: template languages are Arabic, English or both, each once and in one order: %s is refused",
    async (value) => {
      await expect(
        administrator.query(`UPDATE tenants SET template_languages = ${value} WHERE id = $1`, [
          a.tenantId,
        ]),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^23(514|502)$/) });
    },
  );

  test("D1: a name is at most 100 characters; a tenant made without a list has English", async () => {
    await expect(
      administrator.query("UPDATE tenants SET name = repeat('x', 101) WHERE id = $1", [a.tenantId]),
    ).rejects.toMatchObject({ code: "23514" });
    await administrator.query("UPDATE tenants SET name = repeat('x', 100) WHERE id = $1", [
      b.tenantId,
    ]);
    await administrator.query("UPDATE tenants SET name = 'Tenant b' WHERE id = $1", [b.tenantId]);
    expect(
      (
        await administrator.query("SELECT template_languages FROM tenants WHERE id = $1", [
          a.tenantId,
        ])
      ).rows[0]?.template_languages,
    ).toEqual(["en"]);
  });
});

describe("who may read and change what", () => {
  test("D2: inside its tenant the application role changes the eight settings, and no other column; another tenant's row is not there to change", async () => {
    await withTenant(pool, a.tenantId, async (tx) => {
      const mine = await tx.query(
        `UPDATE tenants SET name = name, time_zone = time_zone, default_language = default_language,
                            template_languages = template_languages WHERE id = $1`,
        [a.tenantId],
      );
      expect(mine.rowCount).toBe(1);
      const theirs = await tx.query("UPDATE tenants SET name = 'taken' WHERE id = $1", [
        b.tenantId,
      ]);
      expect(theirs.rowCount).toBe(0);
    });
    for (const column of ["pack = 'booking'", "id = gen_random_uuid()", "created_at = now()"]) {
      await expect(
        withTenant(pool, a.tenantId, (tx) => tx.query(`UPDATE tenants SET ${column}`)),
        column,
      ).rejects.toMatchObject({ code: "42501" });
    }
    expect(
      (await administrator.query("SELECT name FROM tenants WHERE id = $1", [b.tenantId])).rows,
    ).toEqual([{ name: "Tenant b" }]);
  });

  test("D2: the cross-tenant role reads a tenant's template languages and still no setting of the business's own; it changes neither", async () => {
    expect(
      (await cross.query("SELECT template_languages FROM tenants WHERE id = $1", [a.tenantId]))
        .rowCount,
    ).toBe(1);
    for (const statement of [
      "SELECT currency FROM tenants",
      "SELECT business_hours FROM tenants",
      "UPDATE tenants SET template_languages = '{ar}'",
      "UPDATE tenants SET name = 'x'",
    ]) {
      await expect(cross.query(statement), statement).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("reading and saving", () => {
  test("D3: a tenant that does not exist, or is not this scope's, is no tenant", async () => {
    const nobody = "00000000-0000-4000-8000-000000000000";
    await expect(readTenantSetup(app, nobody)).rejects.toMatchObject({ code: "tenant-not-found" });
    await expect(saveSettings(app, nobody, owner, { currency: "SAR" })).rejects.toMatchObject({
      code: "tenant-not-found",
    });
  });

  test("D4: a save writes what changed and names it; the tenant returned is the one after the save; another tenant is untouched", async () => {
    const hours = [{ weekday: 5, opens: "10:00", closes: "12:00" }];
    const saved = await saveSettings(app, a.tenantId, owner, {
      currency: "PKR",
      business_hours: hours,
      time_zone: "Asia/Riyadh",
    });
    // The time zone was Asia/Riyadh already.
    expect(saved.changed).toEqual(["currency", "business_hours"]);
    // A tenant with no account lacks `channel`, last, and not the credentials of an account it does not have.
    const none = (
      await administrator.query<{ id: string }>(
        `INSERT INTO tenants (name, pack, time_zone, default_language)
         VALUES ('No number', 'booking', 'UTC', 'en') RETURNING id`,
      )
    ).rows[0]?.id as string;
    expect((await readTenantSetup(app, none)).missing).toEqual([
      "currency",
      "support_contact",
      "notification_email",
      "business_hours",
      "channel",
    ]);
    // The seeded account has no credentials: connected, and not verified (M4 unit U9, K16).
    expect(saved.missing).toEqual(["support_contact", "notification_email", "channel-credentials"]);
    await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    expect((await readTenantSetup(app, a.tenantId)).missing).toEqual([
      "support_contact",
      "notification_email",
    ]);
    await administrator.query(
      "UPDATE channel_accounts SET verified_at = NULL, last_check_result = 'rejected' WHERE tenant_id = $1",
      [a.tenantId],
    );
    expect(saved.settings).toMatchObject({ currency: "PKR", business_hours: hours });
    expect(await readTenantSetup(app, a.tenantId)).toEqual({
      id: saved.id,
      pack: saved.pack,
      settings: saved.settings,
      missing: saved.missing,
    });
    expect((await readTenantSetup(app, b.tenantId)).settings.currency).toBeNull();
    // The same hours again, with their keys in another order, are no change.
    const again = await saveSettings(app, a.tenantId, owner, {
      business_hours: [{ closes: "12:00", opens: "10:00", weekday: 5 }],
    });
    expect(again.changed).toEqual([]);
  });

  test("D4: a save waits for the tenant's row, even one that changes nothing, and does not make a row that refers to the tenant wait (S10)", async () => {
    const holder = await database.administrator();
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [a.tenantId]);
    let landed = false;
    const current = (await readTenantSetup(app, a.tenantId)).settings.default_language;
    const save = saveSettings(app, a.tenantId, owner, { default_language: current }).then(
      (saved) => {
        landed = true;
        return saved;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(landed).toBe(false);
    await holder.query("COMMIT");
    expect((await save).changed).toEqual([]);
    expect(landed).toBe(true);
    // While a save's own kind of lock is held, an audit entry for the tenant still goes in.
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [a.tenantId]);
    await withTenant(pool, a.tenantId, (tx) =>
      tx.query(
        "INSERT INTO audit_log (tenant_id, action, subject_type) VALUES ($1, 'test.entry', 'tenant')",
        [a.tenantId],
      ),
    );
    await holder.query("ROLLBACK");
    await administrator.query("DELETE FROM audit_log WHERE action = 'test.entry'");
  });

  test("D5: a save that fails part-way leaves nothing: no setting and no row of the log", async () => {
    const before = await readTenantSetup(app, a.tenantId);
    const rows = async () =>
      (await administrator.query("SELECT count(*)::int AS n FROM audit_log")).rows[0]?.n;
    const count = await rows();
    // A user of another tenant cannot be the actor of this tenant's row: the insert is refused.
    const other = (
      await administrator.query<{ id: string }>(
        "SELECT id FROM users WHERE email = 'owner-b@example.com'",
      )
    ).rows[0]?.id as string;
    await expect(
      saveSettings(app, a.tenantId, other, { name: "Changed", currency: "SAR" }),
    ).rejects.toThrow();
    expect(await readTenantSetup(app, a.tenantId)).toEqual(before);
    expect(await rows()).toBe(count);
  });
});

describe("migration 0023, with rows", () => {
  test("D6: a tenant that exists starts with its default language if messages can be sent first in it, else English; the way back drops the list and the way forward gives it again", async () => {
    const scratch = await createTestDatabase({ migrate: true });
    try {
      const admin = await scratch.administrator();
      const client = await scratch.client(MIGRATE_ROLE);
      const all = loadMigrations(MIGRATIONS_DIRECTORY);
      const at = all.findIndex((migration) => migration.name === "tenant_setup");
      expect(at).toBe(22);
      for (let step = all.length; step > at; step -= 1) {
        await migrateDown(client, all);
      }
      expect(
        (
          await admin.query(
            "SELECT 1 FROM information_schema.columns WHERE table_name = 'tenants' AND column_name = 'template_languages'",
          )
        ).rowCount,
      ).toBe(0);
      await admin.query(
        `INSERT INTO tenants (name, pack, time_zone, default_language)
         VALUES ('A', 'booking', 'UTC', 'ar'), ('E', 'booking', 'UTC', 'en'),
                ('U', 'booking', 'UTC', 'ur'), ('G', 'booking', 'UTC', 'en-GB')`,
      );
      await migrateUp(client, all);
      expect(
        (await admin.query("SELECT name, template_languages FROM tenants ORDER BY name")).rows,
      ).toEqual([
        { name: "A", template_languages: ["ar"] },
        { name: "E", template_languages: ["en"] },
        { name: "G", template_languages: ["en"] },
        { name: "U", template_languages: ["en"] },
      ]);
      // Row-level security is forced again: the table's owner reads no row.
      expect((await client.query("SELECT 1 FROM tenants")).rowCount).toBe(0);
    } finally {
      await scratch.drop();
    }
  }, 60_000);
});
