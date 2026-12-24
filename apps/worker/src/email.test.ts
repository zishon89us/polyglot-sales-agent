// Email as the worker sends it (ADR 0015; M4 unit U3): the settings, the
// way one email is one run of a job, and the operator's alert. Against
// PostgreSQL and the sender that keeps messages in memory: nothing is sent.

import { createHash } from "node:crypto";
import {
  INVITATION_EMAIL_JOB,
  isStaffAddress,
  OPERATOR_ALERT_JOB,
  RESET_EMAIL_JOB,
  RESET_LIFETIME_MS,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  deadJobs,
  enqueueJob,
  inviteOwner,
  requestReset,
  runNextJob,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import { emailProblem, type MemorySender, memorySender } from "@polyglot-sales-agent/email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { readConfig } from "./config.ts";
import {
  EMAIL_ATTEMPTS,
  emailHandlers,
  invitationEmail,
  readEmailSettings,
  resetEmail,
  senderOf,
} from "./email.ts";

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
    PSA_CREDENTIAL_KEYS: "k1:abcdefghijklmnopqrstuvwxyz012345",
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
    // And a link in an email starts with an https address (ADR 0008).
    expect(reasons(SMTP)).toContain("no-dashboard-address");
    expect(reasons({ ...SMTP, PSA_DASHBOARD_URL: "http://dashboard.example.com" })).toContain(
      "no-dashboard-address",
    );
    expect(reasons({ ...SMTP, PSA_DASHBOARD_URL: "https://dashboard.example.com" })).not.toContain(
      "no-dashboard-address",
    );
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
      emailHandlers({
        app: cross,
        cross,
        sender,
        ...(operatorAddress === null ? {} : { operatorAddress }),
      }),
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

describe("the dashboard's address", () => {
  test.each([
    ["https://dashboard.example.com", "https://dashboard.example.com"],
    ["https://dashboard.example.com/", "https://dashboard.example.com"],
    [" http://127.0.0.1:3000 ", "http://127.0.0.1:3000"],
    ["https://Dashboard.Example.com", "https://dashboard.example.com"],
  ])("%j is kept as %j", (given, kept) => {
    expect(readEmailSettings({ PSA_DASHBOARD_URL: given })).toEqual({
      settings: { adapter: "log", dashboardUrl: kept },
      problems: [],
    });
  });

  test.each([
    "dashboard.example.com",
    "ftp://dashboard.example.com",
    "https://dashboard.example.com/app",
    // Each of these is read as an address only after being put right.
    "https://dashboard.example.com:443",
    "https://dashboard.example.com/..",
    "https://dashboard.example.com/%2e%2e",
    "https:dashboard.example.com",
    "https://@dashboard.example.com",
    "https://dashboard.example.com;x",
    "https://0x7f.1",
    "https://dashboard.example.com/?next=x",
    "https://dashboard.example.com?",
    "https://dashboard.example.com/#part",
    "https://dashboard.example.com#",
    "https://someone:local-only-word@dashboard.example.com",
    "javascript:alert(1)",
    "https://",
  ])("%j is refused, and not shown", (given) => {
    const read = readEmailSettings({ PSA_DASHBOARD_URL: given });
    expect(read.problems).toEqual([
      "PSA_DASHBOARD_URL must be the dashboard's address, http or https, with nothing after the host and port",
    ]);
    expect(read.settings.dashboardUrl).toBeUndefined();
  });
});

describe("an address a user may have, and an address an email may go to", () => {
  // Two packages keep one rule each and may not see each other; the worker sees both.
  test.each([
    "noor@example.com",
    "a.b+c_d-e@mail.example.co",
    "Noor@example.com",
    "noor@Example.com",
    "noor@example",
    ".noor@example.com",
    "noor.@example.com",
    "no..or@example.com",
    "noor@exa mple.com",
    "noor@example.com, other@example.com",
    "Noor <noor@example.com>",
    "noor(x)@example.com",
    `${"a".repeat(64)}@example.com`,
    `${"a".repeat(65)}@example.com`,
    `a@${"b".repeat(63)}.com`,
    `a@${"b".repeat(64)}.com`,
    `a@${"b.".repeat(124)}com`,
    `a@${"b.".repeat(125)}com`,
    "",
  ])("%j: a user's address is one in lower case that an email may go to", (address) => {
    const sendable = emailProblem({ to: address, subject: "s", text: "t" }) === undefined;
    expect(isStaffAddress(address)).toBe(sendable && address === address.toLowerCase());
  });

  test("the list above holds addresses of both kinds", () => {
    expect(isStaffAddress("noor@example.com")).toBe(true);
    expect(isStaffAddress("Noor@example.com")).toBe(false);
    expect(isStaffAddress(`${"a".repeat(65)}@example.com`)).toBe(false);
    // 253 bytes, and 255: the most is 254.
    expect(isStaffAddress(`a@${"b.".repeat(124)}com`)).toBe(true);
    expect(isStaffAddress(`a@${"b.".repeat(125)}com`)).toBe(false);
    expect(isStaffAddress(undefined)).toBe(false);
  });
});

describe("an owner's invitation, sent (US-D10, 1)", () => {
  let database: TestDatabase;
  let pool: pg.Pool;
  let workerPool: pg.Pool;
  let app: Database;
  let administrator: pg.Client;
  let sender: MemorySender;
  let a: SeededTenant;
  let clock: Date;
  let tokenId: string;
  const NEW = "noor@example.com";
  const DASHBOARD = "https://dashboard.example.com";
  /** The tokens the test hands out, in order: 32 bytes of 1, of 2, and so on. */
  let made: number;
  const token = () => {
    made += 1;
    return new Uint8Array(32).fill(made);
  };
  const linkOf = (n: number) =>
    `${DASHBOARD}/invitation#${Buffer.alloc(32, n).toString("base64url")}`;
  const hashOf = (n: number) => createHash("sha256").update(Buffer.alloc(32, n)).digest();

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
    workerPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
    app = adopt(APP_ROLE, pool);
    administrator = await database.administrator();
    const cross = await database.client(CROSS_ROLE);
    a = await seedTenant(cross, pool, "a", "+15550100");
  }, 30_000);
  afterAll(async () => {
    await pool.end();
    await workerPool.end();
    await database.drop();
  });
  beforeEach(async () => {
    await administrator.query("TRUNCATE jobs, unparsed_events");
    await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
    await administrator.query(
      "DELETE FROM auth_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE email LIKE 'owner-%')",
    );
    await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
    await administrator.query("DELETE FROM users WHERE email NOT LIKE 'owner-%' OR email IS NULL");
    sender = memorySender();
    made = 0;
    clock = new Date(Date.now() + 60_000);
    const invited = await inviteOwner(app, a.tenantId, NEW);
    tokenId = invited.kind === "invited" ? invited.tokenId : "";
  });

  /** Runs the next due job, an hour later than the last one. `null`: no dashboard's address is set. */
  async function run(dashboardUrl: string | null = DASHBOARD) {
    clock = new Date(clock.getTime() + 3_600_000);
    return (await runNextJob(
      workerPool,
      emailHandlers({
        app,
        cross: adopt(CROSS_ROLE, workerPool),
        sender,
        token,
        ...(dashboardUrl === null ? {} : { dashboardUrl }),
      }),
      { clock: () => clock },
    )) as { ran: boolean; result?: string };
  }
  const job = async () =>
    (
      await administrator.query<{ state: string; attempts: number; last_error: string | null }>(
        "SELECT state, attempts, last_error FROM jobs WHERE type = $1",
        [INVITATION_EMAIL_JOB],
      )
    ).rows[0];
  const stored = async () =>
    (
      await administrator.query<{ token_hash: Buffer | null }>(
        "SELECT token_hash FROM auth_tokens WHERE id = $1",
        [tokenId],
      )
    ).rows[0]?.token_hash;

  test("W1: the link is sent to the owner, and only the token's hash is stored", async () => {
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    const email = sender.sent[0];
    expect(email?.to).toBe(NEW);
    expect(email?.subject).toMatch(/^You are invited to .+ on Polyglot Sales Agent$/);
    expect(email?.text.split("\n")).toContain(linkOf(1));
    expect(email?.text).toContain("once, and for 7 days");
    // P19 (unit U10): an owner is invited to manage.
    expect(email?.text.split("\n")[0]).toMatch(/^You have been invited to manage .+[.]$/);
    expect(await stored()).toEqual(hashOf(1));
    // The token is 32 bytes, as 43 characters, after the mark a browser keeps to itself.
    expect(linkOf(1)).toMatch(
      /^https:\/\/dashboard[.]example[.]com\/invitation#[A-Za-z0-9_-]{43}$/,
    );
  });

  test("P19, through the job: a person who is an agent when the link is made is invited to work with the business, whatever they were invited as", async () => {
    await administrator.query("UPDATE users SET role = 'agent' WHERE email = $1", [NEW]);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.text.split("\n")[0]).toMatch(
      /^You have been invited to work with .+ on Polyglot Sales Agent[.]$/,
    );
  });

  test("W2: left out, the token is 32 random bytes, new each time", async () => {
    const handlers = emailHandlers({
      app,
      cross: adopt(CROSS_ROLE, workerPool),
      sender,
      dashboardUrl: DASHBOARD,
    });
    await runNextJob(workerPool, handlers, { clock: () => new Date(clock.getTime() + 3_600_000) });
    const first = sender.sent[0]?.text.match(/#([A-Za-z0-9_-]+)$/m)?.[1] as string;
    expect(Buffer.from(first, "base64url")).toHaveLength(32);
    expect(await stored()).toEqual(
      createHash("sha256").update(Buffer.from(first, "base64url")).digest(),
    );
    await inviteOwner(app, a.tenantId, NEW);
    await runNextJob(workerPool, handlers, { clock: () => new Date(clock.getTime() + 7_200_000) });
    const second = sender.sent[1]?.text.match(/#([A-Za-z0-9_-]+)$/m)?.[1] as string;
    expect(second).not.toBe(first);
  });

  test("W3: a send that failed is tried again with a new token, and the first one is dead", async () => {
    sender.answerNext({ kind: "failed", reason: "smtp-timeout" });
    // What the handler throws holds no token: a caller may log an error.
    const handler = emailHandlers({
      app,
      cross: adopt(CROSS_ROLE, workerPool),
      sender: {
        send: async () => ({ kind: "failed", reason: "smtp-timeout" }),
      },
      token: () => new Uint8Array(32).fill(9),
      dashboardUrl: DASHBOARD,
    })[INVITATION_EMAIL_JOB];
    const thrown = await handler?.(
      {
        id: "00000000-0000-4000-8000-000000000001",
        type: INVITATION_EMAIL_JOB,
        tenantId: a.tenantId,
        payload: { tokenId },
        attempts: 1,
      } as never,
      new AbortController().signal,
    ).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    expect(JSON.stringify([(thrown as Error).message, { ...(thrown as Error) }])).not.toContain(
      Buffer.alloc(32, 9).toString("base64url"),
    );
    expect((await run()).result).toBe("retry");
    expect(await stored()).toEqual(hashOf(1));
    expect((await run()).result).toBe("done");
    expect(sender.sent.map((email) => email.text.includes(linkOf(2)))).toEqual([true]);
    expect(await stored()).toEqual(hashOf(2));
  });

  test("W4: after the third failed send the job is dead, and its alert is raised", async () => {
    const results: (string | undefined)[] = [];
    for (let tries = 0; tries < EMAIL_ATTEMPTS; tries += 1) {
      sender.answerNext({ kind: "failed", reason: "smtp-timeout" });
      results.push((await run()).result);
    }
    expect(results).toEqual(["retry", "retry", "dead"]);
    expect(await job()).toEqual({
      state: "dead",
      attempts: 3,
      last_error: "email-failed-smtp-timeout",
    });
    expect(sender.sent).toEqual([]);
    // No token is in the job's row, which stays: only the last one's hash is anywhere.
    const row = await administrator.query<{ text: string }>(
      "SELECT row_to_json(j)::text AS text FROM jobs j WHERE type = $1",
      [INVITATION_EMAIL_JOB],
    );
    for (const n of [1, 2, 3]) {
      expect(row.rows[0]?.text).not.toContain(Buffer.alloc(32, n).toString("base64url"));
    }
    expect(await stored()).toEqual(hashOf(3));
  });

  test("W5: a job that runs after the link was used sends nothing and changes nothing", async () => {
    await run();
    await administrator.query("UPDATE auth_tokens SET used_at = now() WHERE id = $1", [tokenId]);
    // The same job, run a second time: as after a worker that stopped before it could say "done".
    await enqueueJob(workerPool, {
      type: INVITATION_EMAIL_JOB,
      tenantId: a.tenantId,
      payload: { tokenId },
    });
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    expect(await stored()).toEqual(hashOf(1));
  });

  test("W6: an invitation replaced by a newer one sends nothing; the newer one sends", async () => {
    await inviteOwner(app, a.tenantId, NEW);
    expect((await run()).result).toBe("done");
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    expect(await stored()).toBeUndefined();
  });

  test("W7: with no dashboard's address set, nothing is stored or sent, and the job is tried again", async () => {
    expect((await run(null)).result).toBe("retry");
    expect(await job()).toMatchObject({ state: "queued", last_error: "no-dashboard-address" });
    expect(await stored()).toBeNull();
    expect(sender.sent).toEqual([]);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
  });

  test.each([
    [true, {}],
    [false, { tokenId: "00000000-0000-4000-8000-000000000000" }],
  ])(
    "W8: a job that does not name an invitation in a tenant is dead at once: %j %j",
    async (inTenant, payload: Record<string, string>) => {
      await administrator.query("TRUNCATE jobs");
      await enqueueJob(workerPool, {
        type: INVITATION_EMAIL_JOB,
        tenantId: inTenant ? a.tenantId : null,
        payload,
      });
      expect((await run()).result).toBe("dead");
      expect(await job()).toMatchObject({ last_error: "invitation-not-named" });
    },
  );

  test("a reset's email (US-D10, 4): the link to the reset page, good for an hour, to the user who asked; it names no tenant", async () => {
    await administrator.query("TRUNCATE jobs");
    const owner = await administrator.query<{ id: string }>(
      "SELECT id FROM users WHERE email = 'owner-a@example.com'",
    );
    expect(await requestReset(app, a.tenantId, owner.rows[0]?.id as string)).toBe(true);
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    const email = sender.sent[0];
    expect(email?.to).toBe("owner-a@example.com");
    expect(email?.subject).toBe("Reset your Polyglot Sales Agent password");
    const link = `${DASHBOARD}/reset#${Buffer.alloc(32, 1).toString("base64url")}`;
    expect(email?.text.split("\n")).toContain(link);
    expect(email?.text).toContain("once, and for 1 hour");
    expect(emailProblem(resetEmail("owner-a@example.com", link))).toBeUndefined();
    const row = await administrator.query<{ token_hash: Buffer; life: string }>(
      `SELECT token_hash, round(extract(epoch FROM (expires_at - created_at)) / 60) AS life
       FROM auth_tokens WHERE kind = 'reset'`,
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]?.token_hash).toEqual(hashOf(1));
    // An hour from when the hash was stored, by the database's clock.
    expect(Number(row.rows[0]?.life)).toBe(RESET_LIFETIME_MS / 60_000);
    // A reset's job does not issue an invitation's row, nor the other way.
    await administrator.query("TRUNCATE jobs");
    await enqueueJob(workerPool, {
      type: RESET_EMAIL_JOB,
      tenantId: a.tenantId,
      payload: { tokenId },
    });
    expect((await run()).result).toBe("done");
    expect(sender.sent).toHaveLength(1);
    expect(await stored()).toBeNull();
  });

  test("P19 (unit U10): the invitation says to manage to an owner and to work with to an agent, and nothing else differs", () => {
    const owner = invitationEmail(NEW, "Noor Dental", linkOf(1), "owner");
    const agent = invitationEmail(NEW, "Noor Dental", linkOf(1), "agent");
    expect(owner.text.split("\n")[0]).toBe(
      "You have been invited to manage Noor Dental on Polyglot Sales Agent.",
    );
    expect(agent.text.split("\n")[0]).toBe(
      "You have been invited to work with Noor Dental on Polyglot Sales Agent.",
    );
    expect(agent.text.split("\n").slice(1)).toEqual(owner.text.split("\n").slice(1));
    expect(agent.subject).toBe(owner.subject);
  });

  test("W9: a tenant's name adds no header, no hidden mark and no encoded word to the subject", () => {
    const name = `Noor${String.fromCodePoint(0x0d, 0x0a)}Bcc: other@example.com${String.fromCodePoint(0x202e)} =?utf-8?q?x?=`;
    const email = invitationEmail(NEW, name, linkOf(1), "owner");
    expect(emailProblem(email)).toBeUndefined();
    expect(email.subject).toBe(
      "You are invited to Noor Bcc: other@example.com = ?utf-8?q?x?= on Polyglot Sales Agent",
    );
    expect(invitationEmail(NEW, " ", linkOf(1), "owner").subject).toBe(
      "You are invited to a business on Polyglot Sales Agent",
    );
    // The longest name a tenant may have, in characters of two units each: cut between characters.
    const long = invitationEmail(
      NEW,
      String.fromCodePoint(0x1f600).repeat(100),
      linkOf(1),
      "owner",
    );
    expect(emailProblem(long)).toBeUndefined();
    expect(long.subject).toContain(String.fromCodePoint(0x1f600).repeat(60));
    expect(long.subject).not.toContain(String.fromCodePoint(0x1f600).repeat(61));
  });
});
