// The two notices about a tenant's channel credentials, as the worker
// handles them (M4 unit U9; design note m4-u9-channel-credentials, K19,
// K20, D9; case E19). Against PostgreSQL and the sender that keeps
// messages in memory: nothing is sent.

import { MOCK_ACCESS_TOKEN } from "@polyglot-sales-agent/channel-mock";
import {
  CHANNEL_NUMBER_HELD_JOB,
  CHANNEL_UNVERIFIED_JOB,
  OPERATOR_ALERT_JOB,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type Database,
  raiseChannelAlert,
  readCredentialKeys,
  readTenantSetup,
  runNextJob,
  storeCredentials,
  writeCheckResult,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  MOCK_CHANNEL_TOKEN,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import { emailProblem, type MemorySender, memorySender } from "@polyglot-sales-agent/email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { alertEmail, channelUnverifiedEmail, emailHandlers } from "./email.ts";

const TOKEN = `local-only-token-${"a".repeat(30)}wxyz`;
const OTHER_TOKEN = `local-only-other-${"b".repeat(30)}7890`;
const keys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "k1:local-only-credential-secret-0000000001",
});
const OPERATOR = "operator@example.com";
const OWNER = "notices-a@example.com";
const DASHBOARD = "https://dashboard.example.com";

describe("a tenant's channel notices, handled (K19, K20; E19)", () => {
  let database: TestDatabase;
  let pool: pg.Pool;
  let workerPool: pg.Pool;
  let app: Database;
  let cross: Database;
  let administrator: pg.Client;
  let sender: MemorySender;
  let a: SeededTenant;
  let b: SeededTenant;
  let clock: Date;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
    workerPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
    app = adopt(APP_ROLE, pool);
    cross = adopt(CROSS_ROLE, workerPool);
    administrator = await database.administrator();
    const seeding = await database.client(CROSS_ROLE);
    a = await seedTenant(seeding, pool, "a", "+15550100");
    b = await seedTenant(seeding, pool, "b", "+15550101");
  }, 30_000);
  afterAll(async () => {
    await pool.end();
    await workerPool.end();
    await database.drop();
  });
  beforeEach(async () => {
    await administrator.query("TRUNCATE jobs, unparsed_events");
    await administrator.query("UPDATE tenants SET notification_email = $2 WHERE id = $1", [
      a.tenantId,
      OWNER,
    ]);
    sender = memorySender();
    clock = new Date(Date.now() + 60_000);
  });

  /** Runs the next due job, an hour later than the last one. */
  async function run() {
    clock = new Date(clock.getTime() + 3_600_000);
    return (await runNextJob(
      workerPool,
      emailHandlers({ app, cross, sender, operatorAddress: OPERATOR, dashboardUrl: DASHBOARD }),
      { clock: () => clock },
    )) as { ran: boolean; result?: string };
  }
  const jobs = async (type: string) =>
    (
      await administrator.query<{
        tenant_id: string | null;
        state: string;
        attempts: number;
        last_error: string | null;
        payload: unknown;
      }>(
        "SELECT tenant_id, state, attempts, last_error, payload FROM jobs WHERE type = $1 ORDER BY created_at, id",
        [type],
      )
    ).rows;
  /** Stores credentials for tenant a and has the channel refuse them: the notice is queued. */
  async function refused() {
    const stored = await storeCredentials(app, keys, a.tenantId, undefined, {
      channel: "mock",
      receivingNumberId: a.receivingNumberId,
      businessAccountId: "200000000000001",
      token: TOKEN,
    });
    if (stored.kind !== "stored") {
      throw new Error("not stored");
    }
    const checked = { accountId: stored.accountId, credentialsId: stored.credentialsId };
    expect(await writeCheckResult(app, a.tenantId, checked, "rejected", "send")).toMatchObject({
      applied: true,
      changed: "unverified",
    });
    return checked;
  }
  const UNVERIFIED_ALERT = {
    to: OPERATOR,
    subject: "Operator alert: the channel refused a tenant's credentials",
    text: "",
  };

  test("refused credentials: the tenant's email, then the alert, each with its own words; nothing of a token, a number or a customer in either; a tenant that lacked a setting already is told the same (D9)", async () => {
    await refused();
    // D9: this tenant was not answering before either, and is told all the same.
    expect((await readTenantSetup(app, a.tenantId)).missing.length).toBeGreaterThan(0);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([
      {
        to: OWNER,
        subject: "The assistant cannot send or receive for Tenant a",
        text: [
          "The messaging channel refused the credentials stored for Tenant a on Polyglot Sales Agent.",
          "",
          "The assistant cannot send or receive for it until its channel credentials are entered again.",
          "An owner of the business can enter them again: the access token, the number's identifier and the business account's identifier. Whoever runs this deployment can do it too.",
          "",
          `Dashboard: ${DASHBOARD}`,
        ].join("\n"),
      },
    ]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toMatchObject([
      { tenant_id: null, state: "queued", payload: { unverifiedTenantId: a.tenantId } },
    ]);
    expect((await run()).result).toBe("done");
    expect(sender.sent[1]).toEqual({
      ...UNVERIFIED_ALERT,
      text: [
        "The channel refused this tenant's credentials. The assistant cannot send or receive for it until credentials are entered again.",
        "",
        `Tenant: ${a.tenantId}`,
      ].join("\n"),
    });
    const all = JSON.stringify([sender.sent, await jobs(OPERATOR_ALERT_JOB)]);
    for (const secret of ["local-only", TOKEN.slice(-4), a.receivingNumberId, "+1555", "v1.k1"]) {
      expect(all, secret).not.toContain(secret);
    }
    // The alert names no tenant by name.
    expect(sender.sent[1]?.text).not.toContain("Tenant a");
    expect((await run()).ran).toBe(false);
  });

  test('a name that is blank is "your business", and an email without a dashboard\'s address has no such line', () => {
    expect(channelUnverifiedEmail(OWNER, "  ", undefined)).toEqual({
      to: OWNER,
      subject: "The assistant cannot send or receive for your business",
      text: [
        "The messaging channel refused the credentials stored for your business on Polyglot Sales Agent.",
        "",
        "The assistant cannot send or receive for it until its channel credentials are entered again.",
        "An owner of the business can enter them again: the access token, the number's identifier and the business account's identifier. Whoever runs this deployment can do it too.",
      ].join("\n"),
    });
  });

  test("a tenant with no notification address, or one the sender would not take: the alert alone", async () => {
    await administrator.query("UPDATE tenants SET notification_email = NULL WHERE id = $1", [
      a.tenantId,
    ]);
    await refused();
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);

    await administrator.query("TRUNCATE jobs");
    await administrator.query("UPDATE tenants SET notification_email = $2 WHERE id = $1", [
      a.tenantId,
      "owner@@example.com",
    ]);
    await refused();
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);
    expect(await jobs(CHANNEL_UNVERIFIED_JOB)).toEqual([]);
  });

  test("a notice handled after new credentials were stored, or after the same were verified again, says nothing to anybody", async () => {
    await refused();
    await storeCredentials(app, keys, a.tenantId, undefined, {
      channel: "mock",
      receivingNumberId: a.receivingNumberId,
      businessAccountId: "200000000000001",
      token: OTHER_TOKEN,
    });
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);

    const checked = await refused();
    await writeCheckResult(app, a.tenantId, checked, "ok", "asked");
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);

    // A notice that names another tenant's account finds nothing either.
    const theirs = await refused();
    await administrator.query("UPDATE jobs SET tenant_id = $1 WHERE type = $2", [
      b.tenantId,
      CHANNEL_UNVERIFIED_JOB,
    ]);
    expect(theirs.accountId).toBe(a.channelAccountId);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
  });

  test("an email that fails for now is tried again, and the alert is raised once, after it went; the same notice queued twice is two emails and two alerts", async () => {
    await refused();
    sender.answerNext({ kind: "failed", reason: "smtp-timeout" });
    expect((await run()).result).toBe("retry");
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.to)).toEqual([OWNER]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);

    // The same notice a second time, as a run that stopped before it was marked done would leave it.
    await administrator.query("TRUNCATE jobs");
    const again = await refused();
    await administrator.query(
      "INSERT INTO jobs (type, tenant_id, payload, run_at) SELECT type, tenant_id, payload, run_at FROM jobs WHERE type = $1",
      [CHANNEL_UNVERIFIED_JOB],
    );
    expect(again.accountId).toBe(a.channelAccountId);
    expect((await run()).result).toBe("done");
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.to)).toEqual([OWNER, OWNER, OWNER]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(2);
  });

  test("an email refused for good, or failed three times: the notice ends dead, and the alert about the tenant was raised first, once", async () => {
    await refused();
    sender.answerNext({ kind: "refused", reason: "smtp-550" });
    expect((await run()).result).toBe("dead");
    const alerts = await jobs(OPERATOR_ALERT_JOB);
    expect(alerts.flatMap((alert) => Object.keys(alert.payload as object)).sort()).toEqual([
      "jobId",
      "unverifiedTenantId",
    ]);

    await administrator.query("TRUNCATE jobs");
    await refused();
    sender.answerNext(
      { kind: "failed", reason: "smtp-timeout" },
      { kind: "failed", reason: "smtp-timeout" },
      { kind: "failed", reason: "smtp-timeout" },
    );
    expect((await run()).result).toBe("retry");
    expect((await run()).result).toBe("retry");
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
    expect((await run()).result).toBe("dead");
    expect(
      (await jobs(OPERATOR_ALERT_JOB)).filter(
        (alert) =>
          (alert.payload as { unverifiedTenantId?: string }).unverifiedTenantId === a.tenantId,
      ),
    ).toHaveLength(1);
    expect(sender.sent).toEqual([]);
  });

  test("a number another tenant holds: no email to the tenant, one alert with its own subject and the tenant's identifier", async () => {
    expect(
      await storeCredentials(app, keys, a.tenantId, undefined, {
        channel: "mock",
        receivingNumberId: b.receivingNumberId,
        businessAccountId: "200000000000001",
        token: TOKEN,
      }),
    ).toEqual({ kind: "number-held" });
    expect(await jobs(CHANNEL_NUMBER_HELD_JOB)).toHaveLength(1);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toMatchObject([
      { tenant_id: null, payload: { numberHeldTenantId: a.tenantId } },
    ]);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([
      {
        to: OPERATOR,
        subject: "Operator alert: a tenant entered a number another tenant holds",
        text: [
          "This tenant entered working credentials for a number another tenant holds. Nothing was stored.",
          "",
          `Tenant: ${a.tenantId}`,
        ].join("\n"),
      },
    ]);
    const all = JSON.stringify(sender.sent);
    for (const secret of ["local-only", b.receivingNumberId, b.tenantId, "Tenant b"]) {
      expect(all, secret).not.toContain(secret);
    }
  });

  test("a notice about credentials that were replaced by others, themselves refused: the old notice says nothing, the new one tells once (the credentials' identifier)", async () => {
    await refused();
    await storeCredentials(app, keys, a.tenantId, undefined, {
      channel: "mock",
      receivingNumberId: a.receivingNumberId,
      businessAccountId: "200000000000001",
      token: OTHER_TOKEN,
    });
    const account = await administrator.query<{ id: string; credentials_id: string }>(
      "SELECT id, credentials_id FROM channel_accounts WHERE tenant_id = $1",
      [a.tenantId],
    );
    await writeCheckResult(
      app,
      a.tenantId,
      {
        accountId: account.rows[0]?.id as string,
        credentialsId: account.rows[0]?.credentials_id as string,
      },
      "rejected",
      "send",
    );
    expect(await jobs(CHANNEL_UNVERIFIED_JOB)).toHaveLength(2);
    expect((await run()).result).toBe("done");
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.to)).toEqual([OWNER]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);
  });

  test("a held number's notice whose payload names another tenant alerts about the job's own tenant; one with no tenant ends dead", async () => {
    await administrator.query(
      "INSERT INTO jobs (type, tenant_id, payload, run_at) VALUES ($1, $2, $3::jsonb, $4)",
      [CHANNEL_NUMBER_HELD_JOB, a.tenantId, JSON.stringify({ tenantId: b.tenantId }), clock],
    );
    expect((await run()).result).toBe("done");
    expect((await jobs(OPERATOR_ALERT_JOB)).map((alert) => alert.payload)).toEqual([
      { numberHeldTenantId: a.tenantId },
    ]);
    await administrator.query("TRUNCATE jobs");
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ($1, $2::jsonb, $3)",
      [CHANNEL_NUMBER_HELD_JOB, JSON.stringify({ tenantId: b.tenantId }), clock],
    );
    expect((await run()).result).toBe("dead");
    expect((await jobs(CHANNEL_NUMBER_HELD_JOB))[0]?.last_error).toBe("notice-not-named");
    expect(
      (await jobs(OPERATOR_ALERT_JOB)).filter(
        (alert) => "numberHeldTenantId" in (alert.payload as object),
      ),
    ).toEqual([]);
  });

  test("a name that tries to add a header, hide a mark or run on is one plain line of 60 characters at most, in the subject and in the text alike", () => {
    const cr = String.fromCodePoint(13);
    const override = String.fromCodePoint(0x202e);
    const zero = String.fromCodePoint(0x200b);
    for (const name of [
      `Clinic${cr}\nBcc: other@example.com`,
      `=?utf-8?B?eA==?= ${override}evil${zero}`,
      "x".repeat(500),
    ]) {
      const email = channelUnverifiedEmail(OWNER, name, DASHBOARD);
      expect(emailProblem(email), name.slice(0, 12)).toBeUndefined();
      const shown = email.subject.slice("The assistant cannot send or receive for ".length);
      expect([...shown].length).toBeLessThanOrEqual(60);
      expect(email.subject).not.toMatch(/[\r\n]|=\?/);
      expect(email.subject + email.text).not.toContain(override);
      expect(email.subject + email.text).not.toContain(zero);
      expect(email.text.split("\n")[0]).toBe(
        `The messaging channel refused the credentials stored for ${shown} on Polyglot Sales Agent.`,
      );
    }
  });

  test("when the alert cannot be queued: after an email refused for good the notice still ends dead with the email's code; after an email that went, the run fails and is tried again", async () => {
    const broken = {
      ...emailHandlers({
        app,
        cross: app,
        sender,
        operatorAddress: OPERATOR,
        dashboardUrl: DASHBOARD,
      }),
    };
    const runBroken = async () => {
      clock = new Date(clock.getTime() + 3_600_000);
      return (await runNextJob(workerPool, broken, { clock: () => clock })) as { result?: string };
    };
    // `cross: app`: the application role may not queue an alert, so every attempt to is refused.
    await refused();
    sender.answerNext({ kind: "refused", reason: "smtp-550" });
    expect((await runBroken()).result).toBe("dead");
    expect((await jobs(CHANNEL_UNVERIFIED_JOB))[0]).toMatchObject({
      attempts: 1,
      last_error: "email-refused-smtp",
    });

    await administrator.query("TRUNCATE jobs");
    await refused();
    expect((await runBroken()).result).toBe("retry");
    expect((await jobs(CHANNEL_UNVERIFIED_JOB))[0]).toMatchObject({ last_error: "42501" });
    expect(sender.sent.map((email) => email.to)).toEqual([OWNER]);
    // With the alert possible again, the next run sends the email a second time and tells the operator.
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.to)).toEqual([OWNER, OWNER]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);
  });

  test("a notice that does not name its credentials ends dead at once and tells nobody of a tenant", async () => {
    await administrator.query(
      "INSERT INTO jobs (type, tenant_id, payload, run_at) VALUES ($1, $2, $3::jsonb, $4)",
      [
        CHANNEL_UNVERIFIED_JOB,
        a.tenantId,
        JSON.stringify({ accountId: a.channelAccountId }),
        clock,
      ],
    );
    expect((await run()).result).toBe("dead");
    expect((await jobs(CHANNEL_UNVERIFIED_JOB))[0]).toMatchObject({
      attempts: 1,
      last_error: "notice-not-named",
    });
    expect(sender.sent).toEqual([]);
  });

  test("only the cross-tenant role queues an alert, and only about a tenant named by an identifier", async () => {
    await expect(raiseChannelAlert(app, "number-held", a.tenantId)).rejects.toMatchObject({
      code: "42501",
    });
    await expect(raiseChannelAlert(cross, "number-held", "Tenant a")).rejects.toThrow(
      /not named by an identifier/,
    );
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
  });

  test("the token the harness stores for the mock channel is the one that channel accepts", () => {
    expect(MOCK_CHANNEL_TOKEN).toBe(MOCK_ACCESS_TOKEN);
  });

  test("an alert whose payload this version does not know is still the alert it was", () => {
    const job = { id: "j-1", type: OPERATOR_ALERT_JOB, tenantId: null, payload: {}, attempts: 1 };
    expect(alertEmail({ kind: "unknown" }, job as never).subject).toBe("Operator alert");
  });
});
