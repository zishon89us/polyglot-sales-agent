// Email as the worker sends it (ADR 0015; M4 unit U3): the settings, the
// way one email is one run of a job, and the operator's alert. Against
// PostgreSQL and the sender that keeps messages in memory: nothing is sent.

import { OPERATOR_ALERT_JOB } from "@polyglot-sales-agent/core";
import {
  CROSS_ROLE,
  type Database,
  deadJobs,
  enqueueJob,
  runNextJob,
} from "@polyglot-sales-agent/db";
import { adopt, createTestDatabase, type TestDatabase } from "@polyglot-sales-agent/db/testing";
import { type MemorySender, memorySender } from "@polyglot-sales-agent/email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { readConfig } from "./config.ts";
import { EMAIL_ATTEMPTS, emailHandlers, readEmailSettings, senderOf } from "./email.ts";

describe("the email settings", () => {
  const SMTP = {
    PSA_EMAIL_ADAPTER: "smtp",
    PSA_SMTP_HOST: "smtp.example.com",
    PSA_SMTP_PORT: "587",
    PSA_SMTP_TLS: "starttls",
    PSA_EMAIL_FROM: "no-reply@example.com",
  };

  test("not set at all is the log writer, with no operator's address", () => {
    expect(readEmailSettings({})).toEqual({ settings: { adapter: "log" }, problems: [] });
    expect(readEmailSettings({ PSA_EMAIL_ADAPTER: " log " }).settings).toEqual({ adapter: "log" });
  });

  test("smtp is read whole", () => {
    expect(
      readEmailSettings({
        ...SMTP,
        PSA_SMTP_TLS: "implicit",
        PSA_SMTP_PORT: "465",
        PSA_SMTP_USER: " mailer ",
        PSA_SMTP_PASSWORD: " local-only with a space ",
        PSA_OPERATOR_EMAIL: "operator@example.com",
      }),
    ).toEqual({
      settings: {
        adapter: "smtp",
        smtp: {
          host: "smtp.example.com",
          port: 465,
          implicitTls: true,
          from: "no-reply@example.com",
          user: "mailer",
          // Not trimmed: a space may be part of a password.
          password: " local-only with a space ",
        },
        operatorAddress: "operator@example.com",
      },
      problems: [],
    });
    expect(readEmailSettings(SMTP).settings.smtp).toEqual({
      host: "smtp.example.com",
      port: 587,
      implicitTls: false,
      from: "no-reply@example.com",
    });
  });

  test.each([
    [{ PSA_EMAIL_ADAPTER: "sendmail" }, ["PSA_EMAIL_ADAPTER must be log or smtp"]],
    [{ ...SMTP, PSA_SMTP_HOST: "" }, ["PSA_SMTP_HOST must be a host name or an address"]],
    [
      { ...SMTP, PSA_SMTP_HOST: "smtp.example.com/x" },
      ["PSA_SMTP_HOST must be a host name or an address"],
    ],
    [
      { ...SMTP, PSA_SMTP_HOST: "smtp.example.com:25" },
      ["PSA_SMTP_HOST must be a host name or an address"],
    ],
    [
      { ...SMTP, PSA_SMTP_HOST: "-smtp.example.com" },
      ["PSA_SMTP_HOST must be a host name or an address"],
    ],
    [
      { ...SMTP, PSA_SMTP_HOST: "smtp..example.com" },
      ["PSA_SMTP_HOST must be a host name or an address"],
    ],
    [{ ...SMTP, PSA_SMTP_PORT: "0" }, ["PSA_SMTP_PORT must be a port number"]],
    [{ ...SMTP, PSA_SMTP_PORT: "70000" }, ["PSA_SMTP_PORT must be a port number"]],
    [{ ...SMTP, PSA_SMTP_PORT: "5x7" }, ["PSA_SMTP_PORT must be a port number"]],
    [{ ...SMTP, PSA_SMTP_TLS: "none" }, ["PSA_SMTP_TLS must be starttls or implicit"]],
    [{ ...SMTP, PSA_SMTP_TLS: "" }, ["PSA_SMTP_TLS must be starttls or implicit"]],
    [
      { ...SMTP, PSA_EMAIL_FROM: "Polyglot <no-reply@example.com>" },
      ["PSA_EMAIL_FROM must be one email address"],
    ],
    [
      { ...SMTP, PSA_SMTP_USER: "mailer" },
      ["PSA_SMTP_USER and PSA_SMTP_PASSWORD are set together, or neither"],
    ],
    [
      { ...SMTP, PSA_SMTP_PASSWORD: "local-only-x" },
      ["PSA_SMTP_USER and PSA_SMTP_PASSWORD are set together, or neither"],
    ],
    [
      { PSA_OPERATOR_EMAIL: "a@example.com, b@example.com" },
      ["PSA_OPERATOR_EMAIL must be one email address, or not set"],
    ],
  ])("a wrong setting is named, and its value is not shown: %j", (env, problems) => {
    const read = readEmailSettings(env);
    expect(read.problems).toEqual(problems);
    for (const value of Object.values(env)) {
      if (value.length > 3) {
        expect(read.problems.join(" ")).not.toContain(value);
      }
    }
  });

  test("a host may be a name or an address of either kind", () => {
    for (const host of ["smtp.example.com", "mail", "192.0.2.10", "2001:db8::25"]) {
      expect(readEmailSettings({ ...SMTP, PSA_SMTP_HOST: host }).problems, host).toEqual([]);
    }
  });

  test("there is no setting that turns TLS off", () => {
    // The one way round TLS is a parameter of the package's own test.
    const read = readEmailSettings({ ...SMTP, PSA_SMTP_TLS: "plain" });
    expect(read.problems).toEqual(["PSA_SMTP_TLS must be starttls or implicit"]);
  });

  const COMPLETE = {
    PSA_ENV: "development",
    PSA_DB_APP_URL: "postgres://a",
    PSA_DB_CROSS_URL: "postgres://c",
    PSA_WHATSAPP_APP_SECRET: "secret",
    PSA_WHATSAPP_BASE_URL: "http://127.0.0.1:4010",
    PSA_WHATSAPP_API_VERSION: "v27.0",
    PSA_WHATSAPP_ACCESS_TOKEN: "token",
    PSA_MODEL_ADAPTER: "stand-in-echo",
    PSA_PROMPT_CANARY: "canary0123456789",
  };

  test("the worker does not start with a wrong email setting", () => {
    expect(() => readConfig({ ...COMPLETE, PSA_EMAIL_ADAPTER: "sendmail" })).toThrow(
      "PSA_EMAIL_ADAPTER must be log or smtp",
    );
    expect(readConfig({ ...COMPLETE, ...SMTP }).email.adapter).toBe("smtp");
  });

  test("production refuses the log writer by name, and smtp takes that reason away", () => {
    const reasons = (env: Record<string, string>): string[] => {
      try {
        readConfig({ ...COMPLETE, PSA_ENV: "production", ...env });
        return [];
      } catch (error) {
        return (error as { reasons?: string[] }).reasons ?? [];
      }
    };
    expect(reasons({})).toContain("logging-email-sender");
    expect(reasons(SMTP)).not.toContain("logging-email-sender");
    // And a production worker has somewhere to send an alert (NFR-R5).
    expect(reasons(SMTP)).toContain("no-operator-address");
    expect(reasons({ ...SMTP, PSA_OPERATOR_EMAIL: "operator@example.com" })).not.toContain(
      "no-operator-address",
    );
    // The example file's password is refused like its other placeholders.
    const withPlaceholder = (() => {
      try {
        readConfig({
          ...COMPLETE,
          PSA_ENV: "production",
          ...SMTP,
          PSA_SMTP_USER: "mailer",
          PSA_SMTP_PASSWORD: "local-only-smtp-password",
        });
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(withPlaceholder).toContain("PSA_SMTP_PASSWORD");
    expect(withPlaceholder).not.toContain("local-only-smtp-password");
  });

  test("the sender is the one the settings name", async () => {
    const lines: string[] = [];
    const sender = senderOf({ adapter: "log" }, (line) => lines.push(line));
    await sender.send({ to: "operator@example.com", subject: "Hello", text: "There" });
    expect(lines).toHaveLength(1);
    // The SMTP sender is made, not used: nothing here opens a connection.
    expect(typeof senderOf(readEmailSettings(SMTP).settings, () => undefined).send).toBe(
      "function",
    );
  });
});

describe("an operator's alert, sent (#282)", () => {
  let database: TestDatabase;
  let pool: pg.Pool;
  let cross: Database;
  let administrator: pg.Client;
  let sender: MemorySender;
  const OPERATOR = "operator@example.com";
  // A fixed time in the future, moved on by each run's wait.
  let clock: Date;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 4 });
    cross = adopt(CROSS_ROLE, pool);
    administrator = await database.administrator();
  }, 30_000);
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });
  beforeEach(async () => {
    await administrator.query("TRUNCATE jobs, unparsed_events");
    sender = memorySender();
    clock = new Date("2100-01-01T00:00:00.000Z");
  });

  /** Runs the next due job, an hour later than the last one. `null`: no operator's address is set. */
  async function run(operatorAddress: string | null = OPERATOR) {
    clock = new Date(clock.getTime() + 3_600_000);
    return (await runNextJob(
      pool,
      emailHandlers({ cross, sender, ...(operatorAddress === null ? {} : { operatorAddress }) }),
      { clock: () => clock },
    )) as { ran: boolean; result?: string };
  }
  const jobs = async () =>
    (
      await administrator.query<{
        type: string;
        state: string;
        attempts: number;
        last_error: string | null;
      }>("SELECT type, state, attempts, last_error FROM jobs ORDER BY type")
    ).rows;
  /** A job of another type that has died, and so raised its alert. */
  async function deadJob(): Promise<string> {
    const made = await administrator.query<{ id: string }>(
      `INSERT INTO jobs (type, state, attempts, last_error, run_at)
       VALUES ('send-messages', 'dead', 5, 'channel-timeout', $1) RETURNING id`,
      [clock],
    );
    const id = made.rows[0]?.id as string;
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ($1, jsonb_build_object('jobId', $2::uuid), $3)",
      [OPERATOR_ALERT_JOB, id, clock],
    );
    return id;
  }

  test("a dead job's alert is one email to the operator, with what to look it up by", async () => {
    const id = await deadJob();
    expect((await run()).result).toBe("done");
    expect(sender.sent).toEqual([
      {
        to: OPERATOR,
        subject: "Operator alert: a job stopped after its last run",
        text: [
          "A job failed and will not run again by itself.",
          "",
          `Job: ${id}`,
          "Type: send-messages",
          "Last error: channel-timeout",
        ].join("\n"),
      },
    ]);
    // Done, not dead: the probe counts no alert that nobody received.
    expect(await deadJobs(pool)).toEqual({ dead: 1, deadAlerts: 0 });
  });

  test("an event that could not be read: its identifier, its channel and its code", async () => {
    const made = await administrator.query<{ id: string }>(
      `INSERT INTO unparsed_events (channel, payload_hash, size_bytes, error_code, items_left_out)
       VALUES ('mock', encode(sha256('x'), 'hex'), 10, 'not-an-object', NULL) RETURNING id`,
    );
    const id = made.rows[0]?.id as string;
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ($1, jsonb_build_object('unparsedEventId', $2::uuid), $3)",
      [OPERATOR_ALERT_JOB, id, clock],
    );
    expect((await run()).result).toBe("done");
    expect(sender.sent[0]).toMatchObject({
      subject: "Operator alert: an event from the channel could not be read",
    });
    expect(sender.sent[0]?.text).toContain(`Event: ${id}`);
    expect(sender.sent[0]?.text).toContain("Channel: mock");
    expect(sender.sent[0]?.text).toContain("Error: not-an-object");
    // A second event is told by its own row, not by the first one's.
    const other = await administrator.query<{ id: string }>(
      `INSERT INTO unparsed_events (channel, payload_hash, size_bytes, error_code, items_left_out)
       VALUES ('other', encode(sha256('y'), 'hex'), 10, 'too-deep', NULL) RETURNING id`,
    );
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ($1, jsonb_build_object('unparsedEventId', $2::uuid), $3)",
      [OPERATOR_ALERT_JOB, other.rows[0]?.id, clock],
    );
    expect((await run()).result).toBe("done");
    expect(sender.sent[1]?.text).toContain("Channel: other");
    expect(sender.sent[1]?.text).toContain("Error: too-deep");
  });

  test("an alert about a row that is gone, or of a kind this version does not know, is still sent", async () => {
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ($1, jsonb_build_object('jobId', gen_random_uuid()), $2)",
      [OPERATOR_ALERT_JOB, clock],
    );
    await enqueueJob(pool, { type: OPERATOR_ALERT_JOB, tenantId: null, runAt: clock });
    expect((await run()).result).toBe("done");
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.subject).sort()).toEqual([
      "Operator alert",
      "Operator alert: a job stopped after its last run",
    ]);
    expect(sender.sent.map((email) => email.text).join("\n")).toContain("Type: not known");
  });

  test(`an email that fails is tried ${EMAIL_ATTEMPTS} times, then its job is dead and counted; a dead alert raises no alert`, async () => {
    await deadJob();
    sender.answerNext(
      { kind: "failed", reason: "smtp-451" },
      { kind: "failed", reason: "smtp-etimedout" },
      { kind: "failed", reason: "smtp-451" },
    );
    expect((await run()).result).toBe("retry");
    expect((await run()).result).toBe("retry");
    expect((await run()).result).toBe("dead");
    expect(sender.sent).toEqual([]);
    expect(await jobs()).toEqual([
      { type: OPERATOR_ALERT_JOB, state: "dead", attempts: 3, last_error: "email-failed-smtp" },
      { type: "send-messages", state: "dead", attempts: 5, last_error: "channel-timeout" },
    ]);
    expect(await deadJobs(pool)).toEqual({ dead: 2, deadAlerts: 1 });
    expect((await run()).ran).toBe(false);
  });

  test("an email that fails twice and is then taken is sent once", async () => {
    await deadJob();
    sender.answerNext(
      { kind: "failed", reason: "smtp-etimedout" },
      { kind: "failed", reason: "smtp-451" },
    );
    expect((await run()).result).toBe("retry");
    // A reply's number is left out of what is recorded; a name is kept.
    expect((await jobs())[0]?.last_error).toBe("email-failed-smtp-etimedout");
    expect((await run()).result).toBe("retry");
    expect((await jobs())[0]?.last_error).toBe("email-failed-smtp");
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
  });

  test("what is recorded of a failure is a name of at most forty letters, whatever the sender said", async () => {
    await deadJob();
    sender.answerNext({ kind: "failed", reason: `smtp-451 ${"x".repeat(80)} +15550100` });
    expect((await run()).result).toBe("retry");
    const recorded = (await jobs())[0]?.last_error as string;
    expect(recorded).toMatch(/^email-failed-smtp-x+$/);
    expect(recorded).toHaveLength(40);
  });

  test("an email refused for good is not tried again", async () => {
    await deadJob();
    sender.answerNext({ kind: "refused", reason: "smtp-550" });
    expect((await run()).result).toBe("dead");
    expect((await jobs())[0]).toEqual({
      type: OPERATOR_ALERT_JOB,
      state: "dead",
      attempts: 1,
      last_error: "email-refused-smtp",
    });
  });

  test("with no operator's address set, an alert ends as it did before there was email: dead, and counted", async () => {
    await deadJob();
    const results: (string | undefined)[] = [];
    for (let tries = 0; tries < 6; tries += 1) {
      results.push((await run(null)).result);
    }
    expect(results).toEqual(["retry", "retry", "retry", "retry", "retry", "dead"]);
    expect(sender.sent).toEqual([]);
    expect((await jobs())[0]).toMatchObject({ state: "dead", last_error: "no-operator-address" });
    expect(await deadJobs(pool)).toEqual({ dead: 2, deadAlerts: 1 });
  });
});
