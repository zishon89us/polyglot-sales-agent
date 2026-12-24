// The daily check of a tenant's stored channel credentials (M4 unit U9,
// part two; design note m4-u9-channel-credentials, K23 to K27; cases F1
// to F6). Against PostgreSQL and the mock channel: nothing is sent.

import type { CredentialCheck } from "@polyglot-sales-agent/channel";
import { createMockChannel, type MockChannel } from "@polyglot-sales-agent/channel-mock";
import {
  CHANNEL_CHECK_AGAIN_MS,
  CHANNEL_CHECK_EVERY_MS,
  CHANNEL_CHECK_JOB,
  CHANNEL_CHECK_RUN_LIMIT,
  CHANNEL_UNVERIFIED_JOB,
  OPERATOR_ALERT_JOB,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type Database,
  type Job,
  queueMissingChecks,
  readCredentialKeys,
  runNextJob,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  MOCK_CHANNEL_TOKEN,
  mockCredentials,
  type SeededTenant,
  seedTenant,
  TEST_CREDENTIAL_KEYS,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { channelCheckHandler } from "./channel-check.ts";
import { alertEmail } from "./email.ts";

const OK: CredentialCheck = { result: "ok" };
const REJECTED: CredentialCheck = { result: "rejected", code: "token-rejected" };
const NO_ANSWER: CredentialCheck = { result: "indeterminate", code: "timeout" };
const DAY = 24 * 60 * 60 * 1000;

describe("the daily check of stored credentials (K23 to K27; F1 to F6)", () => {
  let database: TestDatabase;
  let pool: pg.Pool;
  let workerPool: pg.Pool;
  let app: Database;
  let cross: Database;
  let administrator: pg.Client;
  let seeding: pg.Client;
  let mock: MockChannel;
  let a: SeededTenant;
  let b: SeededTenant;
  let labels = 0;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
    workerPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
    app = adopt(APP_ROLE, pool);
    cross = adopt(CROSS_ROLE, workerPool);
    administrator = await database.administrator();
    seeding = await database.client(CROSS_ROLE);
  }, 30_000);
  afterAll(async () => {
    await pool.end();
    await workerPool.end();
    await database.drop();
  });
  beforeEach(async () => {
    // The tenants of the test before go too: the sweep reads every tenant.
    await administrator.query("TRUNCATE tenants, jobs, unparsed_events, audit_log CASCADE");
    mock = createMockChannel();
    // A tenant of its own for each test: an account is never shared between them.
    labels += 1;
    a = await seedTenant(seeding, pool, `a${labels}`, "+15550100");
    b = await seedTenant(seeding, pool, `b${labels}`, "+15550101");
  });

  const handlers = (keys = TEST_CREDENTIAL_KEYS, channels: Record<string, MockChannel> = {}) => ({
    [CHANNEL_CHECK_JOB]: channelCheckHandler({
      app,
      cross,
      channels: { mock, ...channels },
      keys,
    }),
  });
  /** Runs the check that waits, as if its time had come, however far off it is. */
  async function run(using = handlers()) {
    // Only the check is run here: an alert or a notice it queued waits, as it would for its own handler.
    await administrator.query(
      "UPDATE jobs SET run_at = clock_timestamp() + interval '900 days' WHERE type <> $1 AND state = 'queued'",
      [CHANNEL_CHECK_JOB],
    );
    return (await runNextJob(workerPool, using, {
      clock: () => new Date(Date.now() + 400 * DAY),
    })) as { ran: boolean; result?: string; job?: { attempts: number } };
  }
  /** The jobs of a type, with how far from now each is to run, in milliseconds. */
  const jobs = async (type = CHANNEL_CHECK_JOB) =>
    (
      await administrator.query<{
        tenant_id: string | null;
        state: string;
        payload: Record<string, string>;
        in_ms: number;
      }>(
        `SELECT tenant_id, state, payload,
                (extract(epoch FROM run_at - clock_timestamp()) * 1000)::float8 AS in_ms
         FROM jobs WHERE type = $1 ORDER BY created_at, id`,
        [type],
      )
    ).rows;
  const account = async (tenantId: string) =>
    (
      await administrator.query<{
        verified: boolean;
        last_check_result: string | null;
        indeterminate_run: number;
        last_check_at: Date | null;
      }>(
        `SELECT verified_at IS NOT NULL AS verified, last_check_result, indeterminate_run, last_check_at
         FROM channel_accounts WHERE tenant_id = $1`,
        [tenantId],
      )
    ).rows[0];
  const lastErrors = async () =>
    (
      await administrator.query<{ last_error: string | null }>(
        "SELECT last_error FROM jobs WHERE type = $1 ORDER BY created_at, id",
        [CHANNEL_CHECK_JOB],
      )
    ).rows.map((row) => row.last_error);
  const audit = async () =>
    (
      await administrator.query<{ action: string; details: unknown }>(
        "SELECT action, details FROM audit_log ORDER BY created_at, id",
      )
    ).rows;
  /** About so long from now: the job was queued a moment ago. */
  const about = (ms: number) => ({
    asymmetricMatch: (value: number) => value > ms - 60_000 && value <= ms,
    toString: () => `about ${ms} ms`,
  });

  test("K23: storing credentials queues one check of them, a day later, naming the account and the credentials and nothing else", async () => {
    const stored = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    expect(await jobs()).toEqual([
      {
        tenant_id: a.tenantId,
        state: "queued",
        payload: { accountId: stored.accountId, credentialsId: stored.credentialsId },
        in_ms: about(CHANNEL_CHECK_EVERY_MS),
      },
    ]);
    // The job is about the credentials: that is what tells it from a job of ones since replaced.
    const subject = await administrator.query("SELECT subject_id FROM jobs");
    expect(subject.rows).toEqual([{ subject_id: stored.credentialsId }]);
  });

  test("F1: ok writes the time and queues the next a day later; rejected unverifies with one audit row and one notice and queues a day later; one that cannot tell changes the time and result only and queues half an hour later", async () => {
    const stored = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query("DELETE FROM audit_log");

    mock.answerNextCheck(OK);
    expect((await run()).result).toBe("done");
    // The token that was stored, sent to the channel for the number that was stored.
    expect(mock.checks).toEqual([
      { receivingNumberId: a.receivingNumberId, accessToken: MOCK_CHANNEL_TOKEN },
    ]);
    expect(await account(a.tenantId)).toMatchObject({ verified: true, last_check_result: "ok" });
    expect(await jobs()).toMatchObject([
      { state: "queued", payload: stored, in_ms: about(CHANNEL_CHECK_EVERY_MS) },
    ]);
    expect(await audit()).toEqual([]);

    mock.answerNextCheck(NO_ANSWER);
    expect((await run()).result).toBe("done");
    expect(await account(a.tenantId)).toMatchObject({
      verified: true,
      last_check_result: "indeterminate",
      indeterminate_run: 1,
    });
    expect(await jobs()).toMatchObject([{ payload: stored, in_ms: about(CHANNEL_CHECK_AGAIN_MS) }]);
    expect(await audit()).toEqual([]);
    expect(await jobs(CHANNEL_UNVERIFIED_JOB)).toEqual([]);

    mock.answerNextCheck(REJECTED);
    expect((await run()).result).toBe("done");
    expect(await account(a.tenantId)).toMatchObject({
      verified: false,
      last_check_result: "rejected",
      indeterminate_run: 0,
    });
    expect(await audit()).toEqual([{ action: "channel.unverified", details: { found: "daily" } }]);
    expect(await jobs(CHANNEL_UNVERIFIED_JOB)).toMatchObject([
      { tenant_id: a.tenantId, payload: stored },
    ]);
    expect(await jobs()).toMatchObject([{ payload: stored, in_ms: about(CHANNEL_CHECK_EVERY_MS) }]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);

    // The chain goes on for credentials that are not verified, and an ok verifies them again.
    mock.answerNextCheck(OK);
    expect((await run()).result).toBe("done");
    expect(await account(a.tenantId)).toMatchObject({ verified: true, last_check_result: "ok" });
    expect((await audit()).map((row) => row.action)).toEqual([
      "channel.unverified",
      "channel.verified",
    ]);
  });

  test("F2: five that cannot tell wait half an hour each and alert nobody; from the sixth the wait is a day and each alerts the operator by the tenant's identifier; an ok sets the count to nothing", async () => {
    await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    for (let n = 1; n < CHANNEL_CHECK_RUN_LIMIT; n += 1) {
      mock.answerNextCheck(NO_ANSWER);
      expect((await run()).result).toBe("done");
      expect(await jobs()).toMatchObject([{ in_ms: about(CHANNEL_CHECK_AGAIN_MS) }]);
    }
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
    // A refusal that is not a 401 counts with the rest (decisions row 74 (g)).
    mock.answerNextCheck({ result: "indeterminate", code: "refused" });
    expect((await run()).result).toBe("done");
    expect(await account(a.tenantId)).toMatchObject({
      verified: true,
      indeterminate_run: CHANNEL_CHECK_RUN_LIMIT,
    });
    expect(await jobs()).toMatchObject([{ in_ms: about(CHANNEL_CHECK_EVERY_MS) }]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toMatchObject([
      { tenant_id: null, payload: { unreachableTenantId: a.tenantId } },
    ]);
    mock.answerNextCheck(NO_ANSWER);
    expect((await run()).result).toBe("done");
    expect(await jobs()).toMatchObject([{ in_ms: about(CHANNEL_CHECK_EVERY_MS) }]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(2);

    mock.answerNextCheck(OK);
    expect((await run()).result).toBe("done");
    expect(await account(a.tenantId)).toMatchObject({ indeterminate_run: 0 });
    mock.answerNextCheck(NO_ANSWER);
    expect((await run()).result).toBe("done");
    expect(await jobs()).toMatchObject([{ in_ms: about(CHANNEL_CHECK_AGAIN_MS) }]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(2);
  });

  test("F3, F6: a check of credentials that have been replaced asks nobody, writes nothing and queues nothing; after storing twice and running both, one chain is left, of the new credentials", async () => {
    const first = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    const second = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    expect((await jobs()).map((job) => job.payload)).toEqual([first, second]);
    const before = await account(a.tenantId);

    // The older job first: its credentials are not the account's.
    expect((await run()).result).toBe("done");
    expect(mock.checks).toEqual([]);
    expect(await account(a.tenantId)).toEqual(before);
    expect((await jobs()).map((job) => job.payload)).toEqual([second]);

    mock.answerNextCheck(OK);
    expect((await run()).result).toBe("done");
    expect(mock.checks).toHaveLength(1);
    expect((await jobs()).map((job) => job.payload)).toEqual([second]);
  });

  test("F4: a stored value this worker's keys cannot read changes nothing, asks nobody, alerts the operator and queues the next a day later", async () => {
    const stored = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    const before = await account(a.tenantId);
    const others = readCredentialKeys({
      [CREDENTIAL_KEYS_SETTING]: "k9:local-only-credential-secret-0000000009",
    });
    expect((await run(handlers(others))).result).toBe("done");
    expect(mock.checks).toEqual([]);
    expect(await account(a.tenantId)).toEqual(before);
    expect(await jobs()).toMatchObject([{ payload: stored, in_ms: about(CHANNEL_CHECK_EVERY_MS) }]);
    expect(await jobs(OPERATOR_ALERT_JOB)).toMatchObject([
      { tenant_id: null, payload: { unreadableTenantId: a.tenantId } },
    ]);
  });

  test("F5: the sweep gives a verified account with no check one, due now; one that has a check waiting gets no second; an unverified account, a bare one and a tenant with none get nothing; run twice it queues once", async () => {
    const stored = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    const other = await mockCredentials(pool, b.tenantId, b.receivingNumberId);
    // a: as if stored before the daily check existed. b keeps its job.
    await administrator.query("DELETE FROM jobs WHERE tenant_id = $1", [a.tenantId]);
    expect(await queueMissingChecks(cross, app)).toBe(1);
    expect(await queueMissingChecks(cross, app)).toBe(0);
    const waiting = await jobs();
    expect(waiting.map((job) => job.payload)).toEqual([other, stored]);
    expect(waiting[1]?.in_ms).toBeLessThanOrEqual(0);

    // Unverified: none. (Its check was the one that found it, and that queued the next itself.)
    await administrator.query("TRUNCATE jobs");
    await administrator.query(
      "UPDATE channel_accounts SET verified_at = NULL, last_check_result = 'rejected' WHERE tenant_id = $1",
      [a.tenantId],
    );
    await administrator.query("DELETE FROM jobs WHERE tenant_id = $1", [b.tenantId]);
    expect(await queueMissingChecks(cross, app)).toBe(1);
    expect((await jobs()).map((job) => job.tenant_id)).toEqual([b.tenantId]);
  });

  test("K27: a check that ended dead is no check: the sweep gives the account another", async () => {
    const stored = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query("UPDATE jobs SET state = 'dead', last_error = 'unknown'");
    expect(await queueMissingChecks(cross, app)).toBe(1);
    expect((await jobs()).map((job) => [job.state, job.payload])).toEqual([
      ["dead", stored],
      ["queued", stored],
    ]);
  });

  test("a run that fails after the result is written is tried again and leaves one next check, not two; the alert it could not queue is queued then", async () => {
    await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query(
      "UPDATE channel_accounts SET indeterminate_run = $2 WHERE tenant_id = $1",
      [a.tenantId, CHANNEL_CHECK_RUN_LIMIT - 1],
    );
    // The alert cannot be queued: a rule added for this test refuses it.
    await administrator.query(
      "ALTER TABLE jobs ADD CONSTRAINT no_alerts_in_a_test CHECK (type <> 'operator-alert') NOT VALID",
    );
    try {
      mock.answerNextCheck(NO_ANSWER);
      expect((await run()).result).toBe("retry");
    } finally {
      await administrator.query("ALTER TABLE jobs DROP CONSTRAINT no_alerts_in_a_test");
    }
    expect(await account(a.tenantId)).toMatchObject({ indeterminate_run: CHANNEL_CHECK_RUN_LIMIT });
    // The failed run, waiting to be tried again, and the next check it had queued before it failed.
    expect(await jobs()).toHaveLength(2);
    expect(await jobs(OPERATOR_ALERT_JOB)).toEqual([]);
    // The failed run again: it asks again, writes again, queues no second next check, and alerts.
    await administrator.query("UPDATE jobs SET run_at = clock_timestamp() WHERE attempts > 0");
    mock.answerNextCheck(NO_ANSWER);
    expect(await run()).toMatchObject({ result: "done", job: { attempts: 2 } });
    expect(mock.checks).toHaveLength(2);
    expect(await jobs()).toHaveLength(1);
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);
  });

  test("Gate 4, G1: a job of replaced credentials that still waits does not count as the next check: the current credentials' job queues its own, and the old one then ends leaving one chain", async () => {
    const first = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    const second = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    // The old job failed once for another reason and waits to be tried again: a year off, so the new one runs first.
    await administrator.query(
      "UPDATE jobs SET attempts = 1, run_at = clock_timestamp() + interval '500 days' WHERE subject_id = $1",
      [first.credentialsId],
    );
    mock.answerNextCheck(OK);
    expect((await run()).result).toBe("done");
    expect(mock.checks).toHaveLength(1);
    expect((await jobs()).map((job) => job.payload)).toEqual([first, second]);

    // The old one, when its time comes: stale, it ends and queues nothing; the new chain is whole.
    await administrator.query("UPDATE jobs SET run_at = clock_timestamp() WHERE subject_id = $1", [
      first.credentialsId,
    ]);
    await administrator.query(
      "UPDATE jobs SET run_at = clock_timestamp() + interval '500 days' WHERE subject_id = $1",
      [second.credentialsId],
    );
    expect((await run()).result).toBe("done");
    expect(mock.checks).toHaveLength(1);
    expect((await jobs()).map((job) => job.payload)).toEqual([second]);
  });

  test("Gate 4, G1 and G3: the sweep counts a check that is running, and does not count one of replaced credentials", async () => {
    const first = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query(
      "UPDATE jobs SET state = 'running', locked_until = clock_timestamp() + interval '5 minutes'",
    );
    expect(await queueMissingChecks(cross, app)).toBe(0);

    // New credentials whose own job is lost; the old credentials' job still waits.
    const second = await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query("DELETE FROM jobs WHERE subject_id = $1", [second.credentialsId]);
    await administrator.query("UPDATE jobs SET state = 'queued', locked_until = NULL");
    expect((await jobs()).map((job) => job.payload)).toEqual([first]);
    expect(await queueMissingChecks(cross, app)).toBe(1);
    expect((await jobs()).map((job) => job.payload)).toEqual([first, second]);
  });

  test("K25, the order: when the next check cannot be queued the alert has been raised already, and the run that is tried again queues one next check", async () => {
    await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    const others = readCredentialKeys({
      [CREDENTIAL_KEYS_SETTING]: "k9:local-only-credential-secret-0000000009",
    });
    // No new check can be queued: a rule added for this test refuses a second row of the type.
    await administrator.query(
      "CREATE UNIQUE INDEX one_check_in_a_test ON jobs (tenant_id) WHERE type = 'channel-check'",
    );
    try {
      expect((await run(handlers(others))).result).toBe("retry");
    } finally {
      await administrator.query("DROP INDEX one_check_in_a_test");
    }
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
    await administrator.query("UPDATE jobs SET run_at = clock_timestamp() WHERE type = $1", [
      CHANNEL_CHECK_JOB,
    ]);
    expect((await run(handlers(others))).result).toBe("done");
    expect(await jobs(OPERATOR_ALERT_JOB)).toHaveLength(2);
    expect(await jobs()).toHaveLength(1);
  });

  test("a job that names no account, or another tenant's account, ends without asking anybody: the first dead, the second as stale", async () => {
    const theirs = await mockCredentials(pool, b.tenantId, b.receivingNumberId);
    await administrator.query("TRUNCATE jobs");
    await administrator.query(
      "INSERT INTO jobs (type, tenant_id, payload, run_at) VALUES ($1, $2, '{}', clock_timestamp())",
      [CHANNEL_CHECK_JOB, a.tenantId],
    );
    expect((await run()).result).toBe("dead");
    expect(await lastErrors()).toEqual(["check-not-named"]);
    await administrator.query("TRUNCATE jobs");
    await administrator.query(
      "INSERT INTO jobs (type, tenant_id, payload, run_at) VALUES ($1, $2, $3, clock_timestamp())",
      [CHANNEL_CHECK_JOB, a.tenantId, JSON.stringify(theirs)],
    );
    expect((await run()).result).toBe("done");
    expect(mock.checks).toEqual([]);
    expect(await jobs()).toEqual([]);
    expect((await account(b.tenantId))?.indeterminate_run).toBe(0);
  });

  test("an account of a channel this worker does not have ends dead, which alerts as any dead job does", async () => {
    await mockCredentials(pool, a.tenantId, a.receivingNumberId);
    await administrator.query(
      "UPDATE channel_accounts SET channel = 'whatsapp' WHERE tenant_id = $1",
      [a.tenantId],
    );
    expect((await run()).result).toBe("dead");
    expect(await lastErrors()).toEqual(["channel-unknown"]);
    expect(mock.checks).toEqual([]);
  });

  test("K20: the two alerts are described by the tenant's identifier and nothing else of it", () => {
    const job = { id: "job" } as unknown as Job;
    const tenantId = "00000000-0000-4000-8000-000000000001";
    for (const kind of ["channel-unreachable", "credentials-unreadable"] as const) {
      const email = alertEmail({ kind, tenantId }, job);
      expect(email.subject).toMatch(/^Operator alert: /);
      expect(email.text.endsWith(`\n\nTenant: ${tenantId}`)).toBe(true);
    }
    expect(alertEmail({ kind: "channel-unreachable", tenantId }, job).subject).not.toBe(
      alertEmail({ kind: "credentials-unreadable", tenantId }, job).subject,
    );
  });
});
