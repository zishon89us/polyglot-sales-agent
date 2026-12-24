// The tenant's setup at the API (M4 unit U8; design note
// docs/design/notes/m4-u8-tenant-setup.md, cases A1 to A12), against a
// real database, through the server as `main.ts` builds it.

import {
  createWhatsAppChannel,
  registrationChallenge,
} from "@polyglot-sales-agent/channel-whatsapp";
import {
  type ProfileFile,
  SETUP_SETTINGS,
  WARNING_DEFAULT_LANGUAGE,
} from "@polyglot-sales-agent/core";
import { APP_ROLE, CROSS_ROLE, type Database, replaceProfile } from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  mockCredentials,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { buildApi } from "./app.ts";
import { CSRF_HEADER } from "./guard.ts";
import { scryptHasher } from "./password.ts";

const ORIGIN = "https://dashboard.example.com";
const PASSWORD = "correct horse local-only";
const HOURS = [{ weekday: 1, opens: "09:00", closes: "17:00" }];
const FOUR = {
  currency: "SAR",
  support_contact: "+15550123",
  notification_email: "front-desk@example.com",
  business_hours: HOURS,
};

let database: TestDatabase;
let appPool: pg.Pool;
let crossPool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let api: FastifyInstance;
let a: SeededTenant;
let b: SeededTenant;
/** A tenant with no number connected. */
let bare: string;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 6 });
  app = adopt(APP_ROLE, appPool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, appPool, "a", "+15550100");
  b = await seedTenant(seeding, appPool, "b", "+15550101");
  // Verified credentials for both: without them a tenant is not answering, whatever its settings (M4 unit U9).
  await mockCredentials(appPool, a.tenantId, a.receivingNumberId);
  await mockCredentials(appPool, b.tenantId, b.receivingNumberId);
  const hasher = scryptHasher({ ln: 4, r: 8, p: 1 });
  const hash = await hasher.hash(PASSWORD);
  await administrator.query("UPDATE users SET password_hash = $1", [hash]);
  await administrator.query(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'agent-a@example.com', $2, 'agent')",
    [a.tenantId, hash],
  );
  const made = await administrator.query<{ id: string }>(
    `INSERT INTO tenants (name, pack, time_zone, default_language)
     VALUES ('Bare', 'booking', 'Asia/Karachi', 'ur') RETURNING id`,
  );
  bare = made.rows[0]?.id as string;
  await administrator.query(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'owner-bare@example.com', $2, 'owner')",
    [bare, hash],
  );
  const cross = adopt(CROSS_ROLE, crossPool);
  api = await buildApi({
    channel: createWhatsAppChannel({
      appSecrets: ["synthetic-app-secret"],
      baseUrl: "https://channel.invalid",
      apiVersion: "v27.0",
      timeoutMs: 1_000,
    }),
    registration: (query) => registrationChallenge(query, "synthetic-verify-token"),
    app,
    cross,
    authCross: cross,
    sessionCross: cross,
    dashboardOrigin: ORIGIN,
    hasher,
    trustedProxies: false,
  });
  await api.ready();
}, 30_000);

afterAll(async () => {
  await api.close();
  await appPool.end();
  await crossPool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE source_limits, sign_in_state, user_sessions");
  await administrator.query("DELETE FROM audit_log");
  await administrator.query(
    `UPDATE tenants SET currency = NULL, support_contact = NULL, notification_email = NULL,
                        business_hours = NULL, time_zone = 'Asia/Riyadh', default_language = 'ar',
                        template_languages = '{ar}',
                        name = CASE WHEN id = $1 THEN 'Tenant a' ELSE 'Tenant b' END
     WHERE id IN ($1, $2)`,
    [a.tenantId, b.tenantId],
  );
});

interface Signed {
  readonly cookie: string;
  readonly csrf: string;
}
async function signIn(email: string): Promise<Signed> {
  const sent = await api.inject({
    method: "POST",
    url: "/api/v1/auth/sign-in",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    payload: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(sent.statusCode).toBe(200);
  const set = sent.headers["set-cookie"];
  return {
    cookie: (Array.isArray(set) ? set[0] : set)?.split(";")[0] as string,
    csrf: JSON.parse(sent.body).csrf_token as string,
  };
}
const read = (as: Signed) =>
  api.inject({ method: "GET", url: "/api/v1/tenant", headers: { cookie: as.cookie } });
const save = (as: Signed, body: unknown) =>
  api.inject({
    method: "PATCH",
    url: "/api/v1/tenant/settings",
    headers: {
      cookie: as.cookie,
      origin: ORIGIN,
      [CSRF_HEADER]: as.csrf,
      "content-type": "application/json",
    },
    payload: JSON.stringify(body),
  });
const row = async (tenantId: string) =>
  (
    await administrator.query(
      `SELECT ${SETUP_SETTINGS.join(", ")}, opening_hours FROM tenants WHERE id = $1`,
      [tenantId],
    )
  ).rows[0];
const audit = async () =>
  (
    await administrator.query(
      `SELECT tenant_id, action, subject_type, subject_id, actor_user_id, details
       FROM audit_log WHERE action = 'settings.changed' OR action = 'profile.loaded' ORDER BY created_at, id`,
    )
  ).rows;

describe("reading the tenant", () => {
  test("A1: an agent reads the tenant, its settings and what it lacks; a setting that is not set is left out", async () => {
    const got = await read(await signIn("agent-a@example.com"));
    expect(got.statusCode).toBe(200);
    expect(JSON.parse(got.body)).toEqual({
      id: a.tenantId,
      name: "Tenant a",
      pack: "faq-only",
      answering: false,
      missing: ["currency", "support_contact", "notification_email", "business_hours"],
      settings: {
        name: "Tenant a",
        time_zone: "Asia/Riyadh",
        default_language: "ar",
        template_languages: ["ar"],
      },
    });
  });

  test("E15: a tenant whose number is connected and whose credentials are not verified lacks `channel-credentials`, in what is read and in a save's answer, until they are verified (design note m4-u9, K16)", async () => {
    await administrator.query(
      "UPDATE channel_accounts SET verified_at = NULL, last_check_result = 'rejected' WHERE tenant_id = $1",
      [a.tenantId],
    );
    try {
      const owner = await signIn("owner-a@example.com");
      expect(JSON.parse((await read(owner)).body)).toMatchObject({
        answering: false,
        missing: [
          "currency",
          "support_contact",
          "notification_email",
          "business_hours",
          "channel-credentials",
        ],
      });
      expect(JSON.parse((await save(owner, FOUR)).body)).toMatchObject({
        answering: false,
        missing: ["channel-credentials"],
      });
      // Another tenant's credentials are its own matter.
      expect(
        JSON.parse((await read(await signIn("owner-b@example.com"))).body).missing,
      ).not.toContain("channel-credentials");
      await mockCredentials(appPool, a.tenantId, a.receivingNumberId);
      expect(JSON.parse((await read(owner)).body)).toMatchObject({ answering: true, missing: [] });
    } finally {
      await mockCredentials(appPool, a.tenantId, a.receivingNumberId);
    }
  });

  test("A2: a tenant with no number connected lacks `channel` after its settings, and is another tenant's to nobody", async () => {
    const owner = await signIn("owner-bare@example.com");
    expect(JSON.parse((await read(owner)).body)).toMatchObject({
      id: bare,
      name: "Bare",
      pack: "booking",
      answering: false,
      missing: ["currency", "support_contact", "notification_email", "business_hours", "channel"],
    });
    const saved = await save(owner, FOUR);
    expect(JSON.parse(saved.body)).toMatchObject({ answering: false, missing: ["channel"] });
    // Nothing of tenant a's or b's moved.
    expect((await row(a.tenantId))?.currency).toBeNull();
    expect((await row(b.tenantId))?.currency).toBeNull();
  });
});

describe("changing settings", () => {
  test("A3: an owner fills in every required setting, and the tenant is answering; the answer and a later read agree", async () => {
    const owner = await signIn("owner-a@example.com");
    const first = await save(owner, { currency: "SAR", support_contact: "+15550123" });
    expect(first.statusCode).toBe(200);
    expect(JSON.parse(first.body)).toEqual({
      settings: {
        name: "Tenant a",
        time_zone: "Asia/Riyadh",
        default_language: "ar",
        template_languages: ["ar"],
        currency: "SAR",
        support_contact: "+15550123",
      },
      warnings: [],
      answering: false,
      missing: ["notification_email", "business_hours"],
    });
    const second = await save(owner, {
      notification_email: "front-desk@example.com",
      business_hours: HOURS,
    });
    expect(JSON.parse(second.body)).toMatchObject({ answering: true, missing: [] });
    const got = JSON.parse((await read(owner)).body);
    expect(got).toMatchObject({ answering: true, missing: [] });
    expect(got.settings).toEqual(JSON.parse(second.body).settings);
  });

  test("A4: all eight at once are stored as given, and each change is one row of the audit log that names the user and the settings and holds no value", async () => {
    const owner = await signIn("owner-a@example.com");
    const all = {
      name: "Example Clinic",
      time_zone: "Asia/Karachi",
      default_language: "en",
      template_languages: ["ar", "en"],
      ...FOUR,
    };
    expect((await save(owner, all)).statusCode).toBe(200);
    expect(await row(a.tenantId)).toEqual({ ...all, opening_hours: null });
    const user = (
      await administrator.query("SELECT id FROM users WHERE email = 'owner-a@example.com'")
    ).rows[0].id;
    const rows = await audit();
    expect(rows).toEqual([
      {
        tenant_id: a.tenantId,
        action: "settings.changed",
        subject_type: "tenant",
        subject_id: a.tenantId,
        actor_user_id: user,
        details: { settings: [...SETUP_SETTINGS] },
      },
    ]);
    const text = JSON.stringify(rows);
    for (const value of ["Example Clinic", "+15550123", "front-desk", "Karachi", "SAR"]) {
      expect(text).not.toContain(value);
    }
    // Tenant b is as it was.
    expect((await row(b.tenantId))?.name).toBe("Tenant b");
  });

  test("A5: a setting given with the value it has is not a change: nothing is written, and no row is added", async () => {
    const owner = await signIn("owner-a@example.com");
    await save(owner, FOUR);
    await administrator.query("DELETE FROM audit_log");
    const again = await save(owner, { ...FOUR, name: "Tenant a", template_languages: ["ar"] });
    expect(again.statusCode).toBe(200);
    expect(await audit()).toEqual([]);
    expect((await save(owner, {})).statusCode).toBe(200);
    expect(await audit()).toEqual([]);
    // One of several changed: the row names that one alone.
    await save(owner, { ...FOUR, currency: "PKR" });
    expect((await audit()).map((one) => one.details)).toEqual([{ settings: ["currency"] }]);
  });

  test("A6: with any problem nothing is saved, every problem is named by its field, and what was sent is not repeated", async () => {
    const owner = await signIn("owner-a@example.com");
    const sent = await save(owner, {
      ...FOUR,
      name: "A good name",
      currency: "not-a-currency",
      time_zone: "Mars/Olympus",
    });
    expect(sent.statusCode).toBe(422);
    expect(sent.headers["content-type"]).toContain("application/problem+json");
    const body = JSON.parse(sent.body);
    expect(body.code).toBe("validation-failed");
    expect(body.errors.map((one: { field: string }) => one.field)).toEqual([
      "time_zone",
      "currency",
    ]);
    expect(sent.body).not.toContain("Mars");
    expect(sent.body).not.toContain("not-a-currency");
    expect(await row(a.tenantId)).toMatchObject({ name: "Tenant a", currency: null });
    expect(await audit()).toEqual([]);
  });

  test("A7: a key that is not a setting, a setting of a later unit, and a body that is no object", async () => {
    const owner = await signIn("owner-a@example.com");
    const unknown = await save(owner, { currency: "SAR", role: "owner" });
    expect(unknown.statusCode).toBe(422);
    expect(JSON.parse(unknown.body).errors[0].field).toBe("settings");
    const later = await save(owner, { handover_escalation_minutes: 15 });
    expect(later.statusCode).toBe(422);
    expect(JSON.parse(later.body).errors).toEqual([
      { field: "handover_escalation_minutes", message: "cannot be changed yet" },
    ]);
    for (const body of [[], "x", null]) {
      const sent = await save(owner, body);
      expect(sent.statusCode, JSON.stringify(body)).toBe(400);
      expect(JSON.parse(sent.body).code).toBe("malformed");
    }
    expect((await row(a.tenantId))?.currency).toBeNull();
  });

  test("A8: a default language with no enabled template language is saved with a warning, and the warning stands until it is put right (US-D6.7)", async () => {
    const owner = await signIn("owner-a@example.com");
    const sent = await save(owner, { default_language: "ur" });
    expect(sent.statusCode).toBe(200);
    expect(JSON.parse(sent.body).warnings).toEqual([WARNING_DEFAULT_LANGUAGE]);
    expect((await row(a.tenantId))?.default_language).toBe("ur");
    // Another setting saved later: the warning is of the settings as they stand.
    expect(JSON.parse((await save(owner, { currency: "PKR" })).body).warnings).toEqual([
      WARNING_DEFAULT_LANGUAGE,
    ]);
    expect(JSON.parse((await save(owner, { default_language: "ar" })).body).warnings).toEqual([]);
  });

  test("A9: an agent may not change a setting; nobody may without a session or without the forgery token", async () => {
    const agent = await signIn("agent-a@example.com");
    const asAgent = await save(agent, FOUR);
    expect(asAgent.statusCode).toBe(403);
    expect(JSON.parse(asAgent.body).code).toBe("forbidden-role");
    const none = await api.inject({
      method: "PATCH",
      url: "/api/v1/tenant/settings",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: JSON.stringify(FOUR),
    });
    expect(none.statusCode).toBe(401);
    const owner = await signIn("owner-a@example.com");
    const forged = await save({ cookie: owner.cookie, csrf: "x".repeat(43) }, FOUR);
    expect(forged.statusCode).toBe(403);
    expect((await api.inject({ method: "GET", url: "/api/v1/tenant" })).statusCode).toBe(401);
    expect((await row(a.tenantId))?.currency).toBeNull();
    expect(await audit()).toEqual([]);
  });

  test("A10: the operator's command and the API write the same rows: a profile loaded and the same four settings saved leave the same values", async () => {
    const file: ProfileFile = {
      settings: {
        currency: FOUR.currency,
        supportContact: FOUR.support_contact,
        notificationEmail: FOUR.notification_email,
        businessHours: FOUR.business_hours,
        openingHours: null,
      },
      services: [],
      policies: [],
    };
    await replaceProfile(app, b.tenantId, file, {});
    const owner = await signIn("owner-a@example.com");
    await save(owner, FOUR);
    const [mine, theirs] = [await row(a.tenantId), await row(b.tenantId)];
    for (const name of Object.keys(FOUR)) {
      expect(mine?.[name], name).toEqual(theirs?.[name]);
    }
    // And each reads the other's: a load after a save changes nothing of these four.
    await replaceProfile(app, a.tenantId, file, {});
    expect(await row(a.tenantId)).toEqual(mine);
  });

  test("A11: two saves at once both land, one after the other: each setting has one of the two values, and both rows are in the log", async () => {
    const owner = await signIn("owner-a@example.com");
    const [one, two] = await Promise.all([
      save(owner, { ...FOUR, currency: "SAR" }),
      save(owner, { ...FOUR, currency: "PKR", name: "Second" }),
    ]);
    expect([one.statusCode, two.statusCode]).toEqual([200, 200]);
    const stored = await row(a.tenantId);
    expect(["SAR", "PKR"]).toContain(stored?.currency);
    expect(stored?.name).toBe("Second");
    expect(await audit()).toHaveLength(2);
  });

  test("A12: a body larger than the dashboard's limit is refused unread", async () => {
    const owner = await signIn("owner-a@example.com");
    const sent = await save(owner, { name: "x".repeat(20_000) });
    expect(sent.statusCode).toBe(400);
    expect(JSON.parse(sent.body).code).toBe("malformed");
    expect((await row(a.tenantId))?.name).toBe("Tenant a");
  });
});
