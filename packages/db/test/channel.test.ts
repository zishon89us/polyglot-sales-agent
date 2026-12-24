// A tenant's channel credentials in the database (M4 unit U9; migration
// 0024; design note docs/design/notes/m4-u9-channel-credentials.md: the
// database's part of cases E7, E10 to E14, E17, E18, E20 and E23).

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type CredentialKeys,
  countCheck,
  type Database,
  loadMigrations,
  MIGRATE_ROLE,
  migrateDown,
  migrateUp,
  readChannelStatus,
  readCredentialKeys,
  readCredentials,
  storeCredentials,
  withTenant,
  writeCheckResult,
} from "../src/index.ts";
import {
  adopt,
  bareAccount,
  createTestDatabase,
  MIGRATIONS_DIRECTORY,
  MOCK_CHANNEL_TOKEN,
  mockCredentials,
  type SeededTenant,
  seedTenant,
  TEST_CREDENTIAL_KEYS,
  type TestDatabase,
} from "./harness.ts";

const TOKEN = `local-only-token-${"a".repeat(30)}wxyz`;
/** 39 characters: one short of a hint (K14). */
const SHORT_TOKEN = "local-only-short-token-of-39-characters!".padEnd(39, "x").slice(0, 39);
const OTHER_TOKEN = `local-only-other-${"b".repeat(30)}7890`;
const keys: CredentialKeys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "k1:local-only-credential-secret-0000000001",
});
const otherKeys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "k9:local-only-credential-secret-0000000009",
});

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let cross: pg.Client;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;
/** A tenant with no account at all. */
let bare: string;
let owner: string;

const given = (receivingNumberId: string, token = TOKEN) => ({
  channel: "mock",
  receivingNumberId,
  businessAccountId: "200000000000001",
  token,
});
const account = async (tenantId: string) =>
  (await administrator.query("SELECT * FROM channel_accounts WHERE tenant_id = $1", [tenantId]))
    .rows[0];
const audit = async (tenantId: string) =>
  (
    await administrator.query(
      `SELECT action, subject_type, subject_id, actor_user_id, details FROM audit_log
       WHERE tenant_id = $1 AND action LIKE 'channel.%' ORDER BY created_at, id`,
      [tenantId],
    )
  ).rows;
const notices = async () =>
  (
    await administrator.query(
      "SELECT type, tenant_id, payload FROM jobs WHERE type LIKE 'channel-%' AND type <> 'channel-check' ORDER BY created_at, id",
    )
  ).rows;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 8 });
  app = adopt(APP_ROLE, pool);
  cross = await database.client(CROSS_ROLE);
  administrator = await database.administrator();
  a = await seedTenant(cross, pool, "a", "+15550100");
  b = await seedTenant(cross, pool, "b", "+15550101");
  bare = (
    await administrator.query<{ id: string }>(
      `INSERT INTO tenants (name, pack, time_zone, default_language)
       VALUES ('Bare', 'booking', 'UTC', 'en') RETURNING id`,
    )
  ).rows[0]?.id as string;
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

beforeEach(async () => {
  await administrator.query("DELETE FROM jobs WHERE type LIKE 'channel-%'");
  await administrator.query("DELETE FROM audit_log WHERE action LIKE 'channel.%'");
  await administrator.query("DELETE FROM channel_check_counts");
  await administrator.query("DELETE FROM channel_accounts WHERE tenant_id = $1", [bare]);
  await administrator.query(
    `UPDATE channel_accounts
     SET business_account_id = NULL, credentials_encrypted = NULL, credentials_id = NULL,
         token_hint = NULL, verified_at = NULL, last_check_at = NULL, last_check_result = NULL,
         indeterminate_run = 0,
         receiving_number_id = CASE WHEN tenant_id = $1 THEN $2 ELSE $3 END
     WHERE tenant_id IN ($1, $4)`,
    [a.tenantId, a.receivingNumberId, b.receivingNumberId, b.tenantId],
  );
});

describe("storing credentials (K11)", () => {
  test("E7: a tenant with an account: the token is stored only encrypted, the account is verified with a new credentials id, the audit row has the number's id and no token, and what is read back is the token", async () => {
    const stored = await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    expect(stored).toEqual({
      kind: "stored",
      accountId: a.channelAccountId,
      credentialsId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      numberChanged: false,
    });
    const row = await account(a.tenantId);
    expect(row.credentials_encrypted).toMatch(/^v1\.k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(JSON.stringify(row)).not.toContain(TOKEN.slice(0, 20));
    expect(row).toMatchObject({
      business_account_id: "200000000000001",
      token_hint: "wxyz",
      last_check_result: "ok",
      indeterminate_run: 0,
    });
    expect(row.verified_at).toEqual(row.last_check_at);
    expect(await audit(a.tenantId)).toEqual([
      {
        action: "channel.credentials-set",
        subject_type: "channel_account",
        subject_id: a.channelAccountId,
        actor_user_id: owner,
        details: { numberId: a.receivingNumberId, numberChanged: false },
      },
    ]);
    expect(JSON.stringify(await audit(a.tenantId))).not.toContain("local-only");
    expect(await readCredentials(app, keys, a.tenantId)).toEqual({
      accountId: a.channelAccountId,
      credentialsId: stored.kind === "stored" ? stored.credentialsId : "",
      channel: "mock",
      receivingNumberId: a.receivingNumberId,
      verified: true,
      token: { ok: true, token: TOKEN },
    });
    expect(await notices()).toEqual([]);
  });

  test("E7: a tenant with no account gets one, with an id made here and bound to its row; a token of 39 characters has no hint; the operator's store has no actor", async () => {
    const stored = await storeCredentials(
      app,
      keys,
      bare,
      undefined,
      given("300000000000001", SHORT_TOKEN),
    );
    expect(stored.kind).toBe("stored");
    const row = await account(bare);
    expect(SHORT_TOKEN).toHaveLength(39);
    expect(row).toMatchObject({
      channel: "mock",
      receiving_number_id: "300000000000001",
      token_hint: null,
    });
    expect(stored).toMatchObject({ accountId: row.id, numberChanged: false });
    expect((await readCredentials(app, keys, bare))?.token).toEqual({
      ok: true,
      token: SHORT_TOKEN,
    });
    expect(await audit(bare)).toMatchObject([
      { actor_user_id: null, details: { numberId: "300000000000001", by: "ops" } },
    ]);
    // The route follows the new account (#191).
    expect(
      (
        await administrator.query(
          "SELECT tenant_id FROM channel_routes WHERE receiving_number_id = '300000000000001'",
        )
      ).rows,
    ).toEqual([{ tenant_id: bare }]);
  });

  test("E11: other credentials for another number: the same account, a new credentials id, the route moved, the old number nobody's, conversations still the tenant's", async () => {
    const first = await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    const second = await storeCredentials(
      app,
      keys,
      a.tenantId,
      owner,
      given("300000000000002", OTHER_TOKEN),
    );
    expect(second).toMatchObject({
      kind: "stored",
      accountId: a.channelAccountId,
      numberChanged: true,
    });
    expect(first.kind === "stored" && second.kind === "stored" && first.credentialsId).not.toBe(
      second.kind === "stored" && second.credentialsId,
    );
    const routes = await administrator.query(
      "SELECT receiving_number_id FROM channel_routes WHERE tenant_id = $1",
      [a.tenantId],
    );
    expect(routes.rows).toEqual([{ receiving_number_id: "300000000000002" }]);
    expect(
      (
        await administrator.query("SELECT 1 FROM channel_routes WHERE receiving_number_id = $1", [
          a.receivingNumberId,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await administrator.query(
          "SELECT channel_account_id FROM conversations WHERE tenant_id = $1",
          [a.tenantId],
        )
      ).rows.every((row) => row.channel_account_id === a.channelAccountId),
    ).toBe(true);
    expect((await readCredentials(app, keys, a.tenantId))?.token).toEqual({
      ok: true,
      token: OTHER_TOKEN,
    });
    expect((await audit(a.tenantId)).map((row) => row.details)).toEqual([
      { numberId: a.receivingNumberId, numberChanged: false },
      { numberId: "300000000000002", numberChanged: true },
    ]);
  });

  test("E10: a number another tenant holds: nothing is stored, the other tenant's account and this tenant's own are as they were, one notice is queued and is still there, and no audit row is written", async () => {
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    const before = [await account(a.tenantId), await account(b.tenantId)];
    await administrator.query("DELETE FROM audit_log WHERE action LIKE 'channel.%'");
    expect(
      await storeCredentials(app, keys, a.tenantId, owner, given(b.receivingNumberId, OTHER_TOKEN)),
    ).toEqual({ kind: "number-held" });
    expect([await account(a.tenantId), await account(b.tenantId)]).toEqual(before);
    expect(await notices()).toEqual([
      { type: "channel-number-held", tenant_id: a.tenantId, payload: { tenantId: a.tenantId } },
    ]);
    expect(await audit(a.tenantId)).toEqual([]);
    expect(await audit(b.tenantId)).toEqual([]);
    // A tenant with no account, the same.
    expect(await storeCredentials(app, keys, bare, undefined, given(b.receivingNumberId))).toEqual({
      kind: "number-held",
    });
    expect(await account(bare)).toBeUndefined();
    expect(await notices()).toHaveLength(2);
  });

  test("a tenant that does not exist is no tenant, and two stores at once both land, the later winning", async () => {
    expect(
      await storeCredentials(
        app,
        keys,
        "00000000-0000-4000-8000-000000000000",
        undefined,
        given("300000000000009"),
      ),
    ).toEqual({ kind: "no-tenant" });
    const [one, two] = await Promise.all([
      storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId, TOKEN)),
      storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId, OTHER_TOKEN)),
    ]);
    expect([one.kind, two.kind]).toEqual(["stored", "stored"]);
    const held = await readCredentials(app, keys, a.tenantId);
    expect(held?.token.ok).toBe(true);
    const ids = [one, two].map((stored) => (stored.kind === "stored" ? stored.credentialsId : ""));
    expect(ids).toContain(held?.credentialsId);
    expect(await audit(a.tenantId)).toHaveLength(2);
  });

  test("two stores at once for a tenant with no account: both land on one account, and nobody is told the number is held (the tenant's row lock)", async () => {
    for (let round = 0; round < 5; round += 1) {
      await administrator.query("DELETE FROM channel_accounts WHERE tenant_id = $1", [bare]);
      const results = await Promise.all([
        storeCredentials(app, keys, bare, undefined, given("300000000000005", TOKEN)),
        storeCredentials(app, keys, bare, undefined, given("300000000000005", OTHER_TOKEN)),
      ]);
      expect(results.map((result) => result.kind)).toEqual(["stored", "stored"]);
      expect(
        new Set(results.map((result) => result.kind === "stored" && result.accountId)).size,
      ).toBe(1);
    }
    expect(await notices()).toEqual([]);
    expect(
      (await administrator.query("SELECT 1 FROM channel_accounts WHERE tenant_id = $1", [bare]))
        .rowCount,
    ).toBe(1);
  });

  test("a refusal by another unique rule is an error, not a held number: an account made for the tenant meanwhile, outside the lock", async () => {
    // An insert as the application role that takes no tenant lock, as only a test makes one. Held open, it makes the store wait on the one-account rule.
    const meanwhile = await database.client(APP_ROLE);
    await meanwhile.query("BEGIN");
    await meanwhile.query("SELECT set_config('app.tenant_id', $1, true)", [bare]);
    await meanwhile.query(
      "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', '300000000000006')",
      [bare],
    );
    const storing = storeCredentials(app, keys, bare, undefined, given("300000000000007"));
    const outcome = storing.then(
      () => "stored",
      (error: { constraint?: string }) => error.constraint,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    await meanwhile.query("COMMIT");
    expect(await outcome).toBe("channel_accounts_one_for_a_tenant");
    expect(await notices()).toEqual([]);
    expect(await audit(bare)).toEqual([]);
    expect((await account(bare)).receiving_number_id).toBe("300000000000006");
  });
});

describe("the tests' own helpers (the note's section 6)", () => {
  test("`bareAccount` makes an account with no credentials, as the application role; `mockCredentials` gives the tenant verified ones for the mock channel's token, by the product's own function", async () => {
    const id = await bareAccount(pool, bare, "mock", "300000000000010");
    expect(await account(bare)).toMatchObject({
      id,
      credentials_encrypted: null,
      credentials_id: null,
      verified_at: null,
    });
    const given = await mockCredentials(pool, bare, "300000000000010");
    expect(given.accountId).toBe(id);
    expect(await readCredentials(app, TEST_CREDENTIAL_KEYS, bare)).toMatchObject({
      accountId: id,
      credentialsId: given.credentialsId,
      channel: "mock",
      verified: true,
      token: { ok: true, token: MOCK_CHANNEL_TOKEN },
    });
    // A number another tenant holds is the helper's error, not a silent nothing.
    await expect(mockCredentials(pool, bare, a.receivingNumberId)).rejects.toThrow(
      "mockCredentials: number-held",
    );
  });
});

describe("reading", () => {
  test("K14: the status of a tenant with no account, with a bare one, and with credentials; never the token or its encrypted form", async () => {
    expect(await readChannelStatus(app, bare)).toEqual({ connected: false });
    expect(await readChannelStatus(app, a.tenantId)).toEqual({
      connected: true,
      channel: "mock",
      receivingNumberId: a.receivingNumberId,
      businessAccountId: null,
      verified: false,
      tokenHint: null,
      lastCheckedAt: null,
      lastCheckResult: null,
    });
    expect(await readCredentials(app, keys, a.tenantId)).toBeUndefined();
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    const status = await readChannelStatus(app, a.tenantId);
    expect(status).toMatchObject({
      connected: true,
      verified: true,
      tokenHint: "wxyz",
      businessAccountId: "200000000000001",
      lastCheckResult: "ok",
    });
    expect(JSON.stringify(status)).not.toMatch(/local-only|v1\.k1/);
    // Another tenant's is its own.
    expect(await readChannelStatus(app, b.tenantId)).toMatchObject({ verified: false });
    // A token of exactly 40 characters has a hint.
    const forty = `local-only-${"c".repeat(25)}4040`;
    expect(forty).toHaveLength(40);
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId, forty));
    expect(await readChannelStatus(app, a.tenantId)).toMatchObject({ tokenHint: "4040" });
  });

  test("E17: a value under a key this process was not given, and one copied from another tenant's row, are unreadable, and say which kind", async () => {
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    expect((await readCredentials(app, otherKeys, a.tenantId))?.token).toEqual({
      ok: false,
      why: "unknown-key",
    });
    await storeCredentials(app, keys, b.tenantId, undefined, given(b.receivingNumberId));
    await administrator.query(
      `UPDATE channel_accounts SET credentials_encrypted =
         (SELECT credentials_encrypted FROM channel_accounts WHERE tenant_id = $1)
       WHERE tenant_id = $2`,
      [a.tenantId, b.tenantId],
    );
    expect((await readCredentials(app, keys, b.tenantId))?.token).toEqual({
      ok: false,
      why: "not-authentic",
    });
  });
});

describe("writing what a check found (K15)", () => {
  const stored = async () => {
    const result = await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    if (result.kind !== "stored") {
      throw new Error("not stored");
    }
    await administrator.query("DELETE FROM audit_log WHERE action LIKE 'channel.%'");
    return { accountId: result.accountId, credentialsId: result.credentialsId };
  };

  test("E12: rejected empties verified, with one audit row and one notice; ok sets it again with one audit row and no notice; ok twice writes nothing more; indeterminate writes the time and the result and counts, and nothing else", async () => {
    const checked = await stored();
    expect(await writeCheckResult(app, a.tenantId, checked, "ok", "asked", owner)).toMatchObject({
      applied: true,
    });
    expect(await audit(a.tenantId)).toEqual([]);

    expect(await writeCheckResult(app, a.tenantId, checked, "rejected", "daily")).toMatchObject({
      applied: true,
      changed: "unverified",
    });
    expect(await account(a.tenantId)).toMatchObject({
      verified_at: null,
      last_check_result: "rejected",
    });
    expect(await audit(a.tenantId)).toEqual([
      {
        action: "channel.unverified",
        subject_type: "channel_account",
        subject_id: a.channelAccountId,
        actor_user_id: null,
        details: { found: "daily" },
      },
    ]);
    expect(await notices()).toEqual([
      { type: "channel-unverified", tenant_id: a.tenantId, payload: checked },
    ]);
    // Rejected again: already unverified, so no second row and no second notice.
    expect(await writeCheckResult(app, a.tenantId, checked, "rejected", "send")).toMatchObject({
      applied: true,
    });
    expect(await notices()).toHaveLength(1);

    expect(await writeCheckResult(app, a.tenantId, checked, "ok", "asked", owner)).toMatchObject({
      applied: true,
      changed: "verified",
    });
    expect((await account(a.tenantId)).verified_at).not.toBeNull();
    expect((await audit(a.tenantId)).map((row) => [row.action, row.actor_user_id])).toEqual([
      ["channel.unverified", null],
      ["channel.verified", owner],
    ]);
    expect(await notices()).toHaveLength(1);

    const verifiedAt = (await account(a.tenantId)).verified_at;
    for (const run of [1, 2]) {
      const at = new Date(`2027-01-0${run}T08:00:00Z`);
      expect(
        await writeCheckResult(app, a.tenantId, checked, "indeterminate", "daily", undefined, at),
      ).toMatchObject({ applied: true });
      expect(await account(a.tenantId)).toMatchObject({
        verified_at: verifiedAt,
        last_check_at: at,
        last_check_result: "indeterminate",
        indeterminate_run: run,
      });
    }
    const okAt = new Date("2027-01-03T08:00:00Z");
    await writeCheckResult(app, a.tenantId, checked, "ok", "daily", undefined, okAt);
    expect(await account(a.tenantId)).toMatchObject({
      verified_at: verifiedAt,
      last_check_at: okAt,
      indeterminate_run: 0,
    });
    expect(await audit(a.tenantId)).toHaveLength(2);
  });

  test("E12: on an account that is not verified, indeterminate writes its time, its result and its count, and leaves it unverified with no audit row and no notice; rejected then sets the count back; ok verifies as of its own time", async () => {
    const checked = await stored();
    const times = [1, 2, 3, 4].map((day) => new Date(`2027-02-0${day}T08:00:00Z`));
    await writeCheckResult(app, a.tenantId, checked, "rejected", "daily", undefined, times[0]);
    expect(await account(a.tenantId)).toMatchObject({ verified_at: null, last_check_at: times[0] });
    await administrator.query("DELETE FROM audit_log WHERE action LIKE 'channel.%'");
    await administrator.query("DELETE FROM jobs WHERE type LIKE 'channel-%'");

    expect(
      await writeCheckResult(
        app,
        a.tenantId,
        checked,
        "indeterminate",
        "daily",
        undefined,
        times[1],
      ),
    ).toMatchObject({ applied: true });
    expect(await account(a.tenantId)).toMatchObject({
      verified_at: null,
      last_check_at: times[1],
      last_check_result: "indeterminate",
      indeterminate_run: 1,
    });
    expect(
      await writeCheckResult(app, a.tenantId, checked, "rejected", "daily", undefined, times[2]),
    ).toMatchObject({ applied: true });
    expect(await account(a.tenantId)).toMatchObject({
      verified_at: null,
      last_check_at: times[2],
      last_check_result: "rejected",
      indeterminate_run: 0,
    });
    expect(await audit(a.tenantId)).toEqual([]);
    expect(await notices()).toEqual([]);

    expect(
      await writeCheckResult(app, a.tenantId, checked, "ok", "asked", owner, times[3]),
    ).toMatchObject({ applied: true, changed: "verified" });
    expect(await account(a.tenantId)).toMatchObject({
      verified_at: times[3],
      last_check_at: times[3],
      last_check_result: "ok",
    });
  });

  test("a store over an account whose checks could not tell starts the count again", async () => {
    const checked = await stored();
    await writeCheckResult(app, a.tenantId, checked, "indeterminate", "daily");
    expect((await account(a.tenantId)).indeterminate_run).toBe(1);
    const at = new Date("2027-03-01T08:00:00Z");
    await storeCredentials(
      app,
      keys,
      a.tenantId,
      owner,
      given(a.receivingNumberId, OTHER_TOKEN),
      at,
    );
    expect(await account(a.tenantId)).toMatchObject({
      indeterminate_run: 0,
      verified_at: at,
      last_check_at: at,
    });
  });

  test("E13: a result for credentials that have since been replaced writes nothing and tells nobody (D10)", async () => {
    const old = await stored();
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId, OTHER_TOKEN));
    await administrator.query("DELETE FROM audit_log WHERE action LIKE 'channel.%'");
    const before = await account(a.tenantId);
    for (const result of ["rejected", "ok", "indeterminate"] as const) {
      expect(await writeCheckResult(app, a.tenantId, old, result, "send")).toEqual({
        applied: false,
      });
    }
    expect(await account(a.tenantId)).toEqual(before);
    expect(await audit(a.tenantId)).toEqual([]);
    expect(await notices()).toEqual([]);
    // Nor for another tenant's account, or an account that is nobody's.
    expect(await writeCheckResult(app, b.tenantId, old, "rejected", "send")).toEqual({
      applied: false,
    });
    expect((await account(a.tenantId)).verified_at).not.toBeNull();
  });

  test("E18: five refusals racing in five transactions empty verified once: one audit row, one notice", async () => {
    const checked = await stored();
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => writeCheckResult(app, a.tenantId, checked, "rejected", "send")),
    );
    expect(results.filter((result) => result.changed === "unverified")).toHaveLength(1);
    expect(results.every((result) => result.applied)).toBe(true);
    expect(await audit(a.tenantId)).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
  });
});

describe("the limit (K12)", () => {
  test("E14: ten in an hour, the eleventh refused with the seconds until the hour ends, another tenant's count its own, and a new hour starts the count again", async () => {
    const start = new Date("2026-12-22T10:00:00Z");
    for (let call = 1; call <= 10; call += 1) {
      const at = new Date(start.getTime() + call * 1000);
      expect(await countCheck(app, a.tenantId, at), `call ${call}`).toEqual({ allowed: true });
    }
    // The hour started at the first call, one second after `start`.
    expect(await countCheck(app, a.tenantId, new Date(start.getTime() + 601_000))).toEqual({
      allowed: false,
      retryAfterSeconds: 3000,
    });
    expect(await countCheck(app, b.tenantId, new Date(start.getTime() + 601_000))).toEqual({
      allowed: true,
    });
    expect(await countCheck(app, a.tenantId, new Date(start.getTime() + 3_600_999))).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
    });
    expect(await countCheck(app, a.tenantId, new Date(start.getTime() + 3_601_000))).toEqual({
      allowed: true,
    });
    expect(
      (
        await administrator.query("SELECT calls FROM channel_check_counts WHERE tenant_id = $1", [
          a.tenantId,
        ])
      ).rows,
    ).toEqual([{ calls: 1 }]);
  });

  test("a tenant that does not exist is the caller's fault, said plainly", async () => {
    await expect(countCheck(app, "00000000-0000-4000-8000-000000000000")).rejects.toThrow(
      "countCheck: no such tenant",
    );
  });

  test("E14: twelve at once, as two processes would send them: ten are allowed", async () => {
    const second = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
    try {
      const other = adopt(APP_ROLE, second);
      const all = await Promise.all(
        Array.from({ length: 12 }, (_unused, index) =>
          countCheck(index % 2 === 0 ? app : other, a.tenantId),
        ),
      );
      expect(all.filter((one) => one.allowed)).toHaveLength(10);
    } finally {
      await second.end();
    }
  });
});

describe("who may read and change what (section 5; E20)", () => {
  test("the cross-tenant role reads what routing needs and nothing of the credentials; it changes nothing of an account", async () => {
    await storeCredentials(app, keys, a.tenantId, owner, given(a.receivingNumberId));
    expect(
      (
        await cross.query(
          "SELECT id, tenant_id, created_at, channel, receiving_number_id FROM channel_accounts",
        )
      ).rowCount,
    ).toBeGreaterThan(1);
    for (const statement of [
      "SELECT * FROM channel_accounts",
      "SELECT credentials_encrypted FROM channel_accounts",
      "SELECT credentials_id FROM channel_accounts",
      "SELECT token_hint FROM channel_accounts",
      "SELECT verified_at FROM channel_accounts",
      "SELECT business_account_id FROM channel_accounts",
      "UPDATE channel_accounts SET verified_at = now()",
      "UPDATE channel_accounts SET receiving_number_id = 'x'",
      "DELETE FROM channel_accounts",
      "SELECT 1 FROM channel_check_counts",
    ]) {
      await expect(cross.query(statement), statement).rejects.toMatchObject({ code: "42501" });
    }
  });

  test("the application role cannot change an account's identity, tenant or channel, cannot delete one, and cannot reach another tenant's", async () => {
    for (const statement of [
      "UPDATE channel_accounts SET channel = 'whatsapp'",
      "UPDATE channel_accounts SET id = gen_random_uuid()",
      "UPDATE channel_accounts SET tenant_id = tenant_id",
      "UPDATE channel_accounts SET created_at = now()",
      "DELETE FROM channel_accounts",
      "DELETE FROM channel_check_counts",
    ]) {
      await expect(
        withTenant(pool, a.tenantId, (tx) => tx.query(statement)),
        statement,
      ).rejects.toMatchObject({ code: "42501" });
    }
    await withTenant(pool, a.tenantId, async (tx) => {
      const theirs = await tx.query(
        "UPDATE channel_accounts SET verified_at = NULL WHERE tenant_id = $1",
        [b.tenantId],
      );
      expect(theirs.rowCount).toBe(0);
      expect((await tx.query("SELECT 1 FROM channel_accounts")).rowCount).toBe(1);
    });
    // An account for another tenant cannot be made from inside this one.
    await expect(
      withTenant(pool, a.tenantId, (tx) =>
        tx.query(
          "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', 'x')",
          [bare],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  test.each([
    [
      "a second account for a tenant",
      "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', 'second')",
      "23505",
    ],
    [
      "verified without credentials",
      "UPDATE channel_accounts SET verified_at = now() WHERE tenant_id = $1",
      "23514",
    ],
    [
      "credentials without their id",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40) WHERE tenant_id = $1",
      "23514",
    ],
    [
      "an id without credentials",
      "UPDATE channel_accounts SET credentials_id = gen_random_uuid() WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a hint without credentials",
      "UPDATE channel_accounts SET token_hint = 'abcd' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a result without its time",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40), credentials_id = gen_random_uuid(), last_check_result = 'ok' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a result that is no result",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40), credentials_id = gen_random_uuid(), last_check_at = now(), last_check_result = 'unreadable' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a business account that is not digits",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40), credentials_id = gen_random_uuid(), business_account_id = '12ab5' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a hint of five characters",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40), credentials_id = gen_random_uuid(), token_hint = 'abcde' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "verified credentials last found rejected",
      "UPDATE channel_accounts SET credentials_encrypted = repeat('x', 40), credentials_id = gen_random_uuid(), verified_at = now(), last_check_at = now(), last_check_result = 'rejected' WHERE tenant_id = $1",
      "23514",
    ],
    [
      "a count of checks without credentials",
      "UPDATE channel_accounts SET indeterminate_run = 1 WHERE tenant_id = $1",
      "23514",
    ],
    [
      "an eleventh call in a count",
      "INSERT INTO channel_check_counts (tenant_id, window_started_at, calls) VALUES ($1, now(), 11)",
      "23514",
    ],
  ])("the table refuses %s", async (_what, statement, code) => {
    await expect(administrator.query(statement, [a.tenantId])).rejects.toMatchObject({ code });
  });
});

describe("migration 0025: the cross-tenant role makes no account", () => {
  const MAY =
    "SELECT has_column_privilege('psa_cross', 'channel_accounts', 'tenant_id', 'INSERT') AS may";

  test("forward it takes the right away, the way back gives it back as migration 0024 left it, and forward again takes it away", async () => {
    const scratch = await createTestDatabase({ migrate: true });
    try {
      const admin = await scratch.administrator();
      const client = await scratch.client(MIGRATE_ROLE);
      const other = await scratch.client(CROSS_ROLE);
      const all = loadMigrations(MIGRATIONS_DIRECTORY);
      const at = all.findIndex((migration) => migration.name === "account_by_application_role");
      expect(at).toBe(24);
      // Down to just above it: later migrations do not touch this right.
      for (let step = all.length; step > at + 1; step -= 1) {
        await migrateDown(client, all);
      }
      const tenant = (
        await admin.query<{ id: string }>(
          `INSERT INTO tenants (name, pack, time_zone, default_language)
           VALUES ('T', 'booking', 'UTC', 'en') RETURNING id`,
        )
      ).rows[0]?.id as string;
      const insert = () =>
        other.query(
          "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', 'n-25')",
          [tenant],
        );
      expect((await admin.query(MAY)).rows).toEqual([{ may: false }]);
      await expect(insert()).rejects.toMatchObject({ code: "42501" });
      await migrateDown(client, all);
      expect((await admin.query(MAY)).rows).toEqual([{ may: true }]);
      await migrateUp(client, all);
      expect((await admin.query(MAY)).rows).toEqual([{ may: false }]);
      await expect(insert()).rejects.toMatchObject({ code: "42501" });
      expect((await admin.query("SELECT 1 FROM channel_accounts")).rowCount).toBe(0);
    } finally {
      await scratch.drop();
    }
  }, 60_000);

  test("in the product's own source one statement makes an account, and it is the store's: the database would let the application role make another, outside the tenant's lock", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const found: string[] = [];
    for (const top of ["apps", "packages"]) {
      for (const name of readdirSync(`${root}${top}`, { recursive: true, encoding: "utf8" })) {
        const path = `${top}/${name}`;
        if (
          /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(name) &&
          !/\.test\.[a-z]+$/.test(name) &&
          !/(^|\/)(node_modules|test|\.next|dist)\//.test(path) &&
          /INSERT\s+INTO\s+channel_accounts/i.test(readFileSync(`${root}${path}`, "utf8"))
        ) {
          found.push(path);
        }
      }
    }
    expect(found).toEqual(["packages/db/src/channel.ts"]);
    const store = readFileSync(`${root}packages/db/src/channel.ts`, "utf8");
    expect(store.match(/INSERT\s+INTO\s+channel_accounts/gi)).toHaveLength(1);
  });
});

describe("migration 0024, with rows (E23)", () => {
  test("an account that existed is not verified afterwards; the way back destroys every stored token and gives the cross-tenant role its old right; the way forward takes it away again", async () => {
    const scratch = await createTestDatabase({ migrate: true });
    try {
      const admin = await scratch.administrator();
      const client = await scratch.client(MIGRATE_ROLE);
      const other = await scratch.client(CROSS_ROLE);
      const all = loadMigrations(MIGRATIONS_DIRECTORY);
      const at = all.findIndex((migration) => migration.name === "channel_credentials");
      expect(at).toBe(23);
      const tenant = (
        await admin.query<{ id: string }>(
          `INSERT INTO tenants (name, pack, time_zone, default_language)
           VALUES ('T', 'booking', 'UTC', 'en') RETURNING id`,
        )
      ).rows[0]?.id as string;
      await admin.query(
        `INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id, credentials_encrypted,
                                       credentials_id, verified_at, last_check_at, last_check_result)
         VALUES ($1, 'mock', 'n-1', repeat('x', 40), gen_random_uuid(), now(), now(), 'ok')`,
        [tenant],
      );
      for (let step = all.length; step > at; step -= 1) {
        await migrateDown(client, all);
      }
      const columns = await admin.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'channel_accounts' ORDER BY 1`,
      );
      expect(columns.rows.map((row) => row.column_name)).toEqual([
        "channel",
        "created_at",
        "id",
        "receiving_number_id",
        "tenant_id",
      ]);
      expect((await other.query("SELECT * FROM channel_accounts")).rowCount).toBe(1);
      // Every right is as migration 0001 left it: none by column, and by table these.
      const byColumn = await admin.query(
        `SELECT 1 FROM pg_attribute WHERE attrelid = 'channel_accounts'::regclass AND attacl IS NOT NULL`,
      );
      expect(byColumn.rowCount).toBe(0);
      const byTable = await admin.query(
        `SELECT grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS held
         FROM information_schema.role_table_grants
         WHERE table_name = 'channel_accounts' AND grantee IN ($1, $2) GROUP BY 1 ORDER BY 1`,
        [APP_ROLE, CROSS_ROLE],
      );
      expect(byTable.rows).toEqual([
        { grantee: APP_ROLE, held: "SELECT" },
        { grantee: CROSS_ROLE, held: "INSERT,SELECT" },
      ]);
      expect(
        (await admin.query("SELECT to_regclass('channel_check_counts') AS t")).rows[0]?.t,
      ).toBeNull();
      await migrateUp(client, all);
      expect(
        (
          await admin.query(
            "SELECT credentials_encrypted, credentials_id, verified_at, indeterminate_run FROM channel_accounts",
          )
        ).rows,
      ).toEqual([
        {
          credentials_encrypted: null,
          credentials_id: null,
          verified_at: null,
          indeterminate_run: 0,
        },
      ]);
      await expect(other.query("SELECT * FROM channel_accounts")).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await scratch.drop();
    }
  }, 60_000);
});
