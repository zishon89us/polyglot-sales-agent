// The operator's commands against PostgreSQL (ADR 0011, "Confirmation").

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CredentialCheck, SendFrom } from "@polyglot-sales-agent/channel";
import { PROFILE_FILE_MAX_BYTES } from "@polyglot-sales-agent/core";
import * as dbMain from "@polyglot-sales-agent/db";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type Database,
  MIGRATE_ROLE,
  PROVIDER_HEALTH_JOB,
  readCredentialKeys,
  readCredentials,
} from "@polyglot-sales-agent/db";
import * as dbOperator from "@polyglot-sales-agent/db/operator";
import { recorded } from "@polyglot-sales-agent/db/operator";
import {
  adopt,
  createTestDatabase,
  sqlState,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import { PACKS as REGISTRY } from "@polyglot-sales-agent/packs-registry";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import * as opsCommands from "./commands.ts";
import {
  CHANNELS,
  type ConnectingHandle,
  connectingFrom,
  PACKS,
  parse,
  RecordIncomplete,
  run,
  shown,
  USAGE,
  UsageError,
} from "./commands.ts";

let database: TestDatabase;
let crossPool: pg.Pool;
let cross: Database;
let appPool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let lines: string[];
const output = { out: (line: string) => lines.push(line) };
const REFUSED = "42501";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 4 });
  cross = adopt(CROSS_ROLE, crossPool);
  appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
  app = adopt(APP_ROLE, appPool);
  administrator = await database.administrator();
}, 30_000);

afterAll(async () => {
  await crossPool.end();
  await appPool.end();
  await database.drop();
});

beforeEach(async () => {
  // The record cannot be emptied, by design; each test reads what it added.
  await administrator.query(
    "TRUNCATE jobs, messages, conversations, contacts, channel_accounts, tenants CASCADE",
  );
  await administrator.query("UPDATE service_state SET state = 'normal', operator_hold = false");
  lines = [];
  nextCheck = { result: "ok" };
  checks = [];
  askedFor = [];
});

interface Row {
  invocation_id: string;
  phase: string;
  command: string;
  operator_name: string;
  arguments: Record<string, string>;
  outcome: string | null;
  subject_id: string | null;
}
let seen = 0;
/** The rows added to the record since the last call, oldest first. */
async function added(): Promise<Row[]> {
  const all = await administrator.query<Row>(
    `SELECT invocation_id, phase, command, operator_name, arguments, outcome, subject_id
     FROM operator_log ORDER BY at, phase DESC`,
  );
  const fresh = all.rows.slice(seen);
  seen = all.rows.length;
  return fresh;
}
/** The files a test has put on the command line, by the name it gave them. */
const files = new Map<string, Uint8Array>();
const readFile = (path: string): Uint8Array => {
  const found = files.get(path);
  if (found === undefined) {
    throw new Error("no such file");
  }
  return found;
};
/** What `channel connect` is given in these tests: a key, the token of a named variable, and a check that answers as told. */
const CONNECT_KEYS = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "k1:local-only-credential-secret-0000000001",
});
const CONNECT_TOKEN = `local-only-token-${"a".repeat(30)}wxyz`;
let nextCheck: CredentialCheck;
let checks: SendFrom[];
let askedFor: string[];
const connecting: ConnectingHandle = (tokenVariable) => {
  askedFor.push(tokenVariable);
  if (tokenVariable !== "PSA_TEST_TOKEN") {
    throw new Error(
      "ops: the variable named by --token-env is not set, or does not hold an access token",
    );
  }
  return {
    keys: CONNECT_KEYS,
    token: CONNECT_TOKEN,
    check: async (from) => {
      checks.push(from);
      return nextCheck;
    },
  };
};
const ops = (...argv: string[]) => run(cross, argv, output, () => app, readFile, connecting);
/** `channel connect` for a tenant and a number, with the test's credentials. */
const connect = (tenantId: string, numberId: string, ...more: string[]) =>
  ops(
    "channel",
    "connect",
    "--tenant",
    tenantId,
    "--channel",
    "whatsapp",
    "--number-id",
    numberId,
    "--business-account-id",
    "200000000000001",
    "--token-env",
    "PSA_TEST_TOKEN",
    "--as",
    "Zeeshan",
    ...more,
  );
const CREATE = [
  "tenant",
  "create",
  "--name",
  "Noor Dental",
  "--pack",
  "booking",
  "--time-zone",
  "Asia/Riyadh",
  "--language",
  "ar",
];

async function deadJob(type = "send-messages"): Promise<string> {
  const made = await administrator.query<{ id: string }>(
    `INSERT INTO jobs (type, payload, run_at, attempts, state, last_error)
     VALUES ($1, '{}', clock_timestamp() + interval '1 hour', 6, 'dead', 'ECONNREFUSED') RETURNING id`,
    [type],
  );
  return made.rows[0]?.id as string;
}

describe("each command writes its two rows", () => {
  beforeEach(async () => {
    await added();
  });

  test("tenant create: makes the tenant, and records it by its identifier and never by its name", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const tenants = await administrator.query(
      "SELECT id, name, pack, time_zone, default_language, template_languages FROM tenants",
    );
    expect(tenants.rows).toEqual([
      {
        id: expect.stringMatching(UUID),
        name: "Noor Dental",
        pack: "booking",
        time_zone: "Asia/Riyadh",
        default_language: "ar",
        // M4 unit U8, S5: its default language, since messages can be sent first in it.
        template_languages: ["ar"],
      },
    ]);
    const id = tenants.rows[0]?.id as string;
    expect(lines).toEqual([`tenant created: ${id}`]);
    const rows = await added();
    const settings = { pack: "booking", timeZone: "Asia/Riyadh", language: "ar" };
    expect(rows).toEqual([
      {
        invocation_id: expect.stringMatching(UUID),
        phase: "started",
        command: "tenant create",
        operator_name: "Zeeshan",
        arguments: settings,
        outcome: null,
        subject_id: null,
      },
      {
        invocation_id: rows[0]?.invocation_id,
        phase: "finished",
        command: "tenant create",
        operator_name: "Zeeshan",
        arguments: settings,
        outcome: "ok",
        subject_id: id,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("Noor");
  });

  test("tenant list: shows every tenant, oldest first, and nothing of any customer", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    await ops(
      "tenant",
      "create",
      "--name",
      'Second "Clinic"',
      "--pack",
      "faq-only",
      "--time-zone",
      "asia/karachi",
      "--language",
      "en-GB",
      "--as",
      "Zeeshan",
    );
    // Oldest first, whatever order their identifiers happen to have.
    await administrator.query(
      `UPDATE tenants SET created_at = CASE WHEN id = (SELECT max(id::text)::uuid FROM tenants)
         THEN timestamptz '2026-01-01' ELSE timestamptz '2026-02-01' END`,
    );
    const first = (
      await administrator.query<{ name: string }>("SELECT name FROM tenants ORDER BY created_at")
    ).rows[0]?.name as string;
    // M4 unit U8: the first has everything it needs to answer; the second has nothing yet.
    await administrator.query(
      `UPDATE tenants SET currency = 'SAR', support_contact = '+15550123',
                          notification_email = 'front-desk@example.com', business_hours = '[]'
       WHERE name = 'Noor Dental'`,
    );
    // Its number is connected with credentials the channel accepted (M4 unit U9, K16).
    const noorId = (await administrator.query("SELECT id FROM tenants WHERE name = 'Noor Dental'"))
      .rows[0]?.id as string;
    await connect(noorId, "100000000000021");
    await added();
    lines = [];
    await ops("tenant", "list", "--as", "Zeeshan");
    expect(lines[0]).toBe("2 tenants");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(shown(first));
    const noor = lines.find((line) => line.includes("Noor")) as string;
    expect(noor).toMatch(
      /^[0-9a-f-]{36} {2}\S+Z {2}booking {2}Asia\/Riyadh {2}ar {2}answering {2}"Noor Dental"$/,
    );
    // A name is printed in quotes; the zone is stored as the platform writes it, not as it was typed.
    // S5: a default language no message can be sent first in starts with English.
    expect(
      (
        await administrator.query(
          "SELECT template_languages AS l FROM tenants WHERE name LIKE 'Second%'",
        )
      ).rows,
    ).toEqual([{ l: ["en"] }]);
    const second = lines.find((line) => line.includes("Second")) as string;
    expect(second).toMatch(
      /faq-only {2}Asia\/Karachi {2}en-GB {2}not-answering\(currency,support_contact,notification_email,business_hours,channel\) {2}"Second \\"Clinic\\""$/,
    );
    expect(
      (await added()).map((row) => [
        row.phase,
        row.command,
        row.arguments,
        row.outcome,
        row.subject_id,
      ]),
    ).toEqual([
      ["started", "tenant list", {}, null, null],
      ["finished", "tenant list", {}, "ok", null],
    ]);
    // E15: once the channel has refused its credentials, the first is not answering, and the list says for what.
    await administrator.query(
      "UPDATE channel_accounts SET verified_at = NULL, last_check_result = 'rejected' WHERE tenant_id = $1",
      [noorId],
    );
    lines = [];
    await ops("tenant", "list", "--as", "Zeeshan");
    expect(lines.find((line) => line.includes("Noor"))).toMatch(
      / {2}not-answering\(channel-credentials\) {2}"Noor Dental"$/,
    );
    lines = [];
    await ops("profile", "show", "--tenant", noorId, "--as", "Zeeshan");
    expect(lines).toContain("channel: connected, credentials not verified: not answering");
  });

  test("a name from the database is printed so that no character in it can move the cursor or reorder the line", async () => {
    await administrator.query(
      "INSERT INTO tenants (name, pack, time_zone, default_language) VALUES ($1, 'booking', 'UTC', 'en')",
      ["a\u001b[2Jb\u009bc\u202ed\ne\u0007\u2028f\u2029"],
    );
    await ops("tenant", "list", "--as", "Zeeshan");
    expect(
      lines[1]?.endsWith('"a\\u001b[2Jb\\u{9b}c\\u{202e}d\\ne\\u0007\\u{2028}f\\u{2029}"'),
    ).toBe(true);
    expect(/[\p{C}\p{Zl}\p{Zp}]/u.test(lines.join(""))).toBe(false);
    expect(shown("Noor نور")).toBe('"Noor نور"');
  });

  test("E21: channel connect checks the credentials with the channel, stores them encrypted and verified, and a message to that number now reaches that tenant; the record and the output hold the variable's name and no token", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const tenantId = lines[0]?.replace("tenant created: ", "") as string;
    await added();
    lines = [];
    await connect(tenantId, "100000000000002");
    expect(checks).toEqual([{ receivingNumberId: "100000000000002", accessToken: CONNECT_TOKEN }]);
    const routes = await administrator.query(
      "SELECT tenant_id, receiving_number_id FROM channel_routes",
    );
    expect(routes.rows).toEqual([{ tenant_id: tenantId, receiving_number_id: "100000000000002" }]);
    const account = (await administrator.query("SELECT * FROM channel_accounts")).rows[0];
    expect(account).toMatchObject({
      channel: "whatsapp",
      business_account_id: "200000000000001",
      token_hint: "wxyz",
      last_check_result: "ok",
    });
    expect(account.verified_at).not.toBeNull();
    expect((await readCredentials(app, CONNECT_KEYS, tenantId))?.token).toEqual({
      ok: true,
      token: CONNECT_TOKEN,
    });
    expect(lines).toEqual([`channel connected and verified: ${account.id}`]);
    const settings = {
      tenantId,
      channel: "whatsapp",
      receivingNumberId: "100000000000002",
      businessAccountId: "200000000000001",
      tokenVariable: "PSA_TEST_TOKEN",
    };
    const rows = await added();
    expect(
      rows.map((row) => [row.phase, row.command, row.arguments, row.outcome, row.subject_id]),
    ).toEqual([
      ["started", "channel connect", settings, null, null],
      ["finished", "channel connect", settings, "ok", account.id],
    ]);
    // The audit row is the operator's: no user, and no token.
    const audit = await administrator.query(
      "SELECT actor_user_id, details FROM audit_log WHERE action = 'channel.credentials-set'",
    );
    expect(audit.rows).toEqual([
      {
        actor_user_id: null,
        details: { numberId: "100000000000002", numberChanged: false, by: "ops" },
      },
    ]);
    const everything = JSON.stringify([rows, lines, audit.rows, account]);
    expect(everything).not.toContain(CONNECT_TOKEN.slice(0, 16));
    expect(everything).not.toContain("local-only-token");

    // Run again for the same tenant with another number, it moves the tenant to it: one account still.
    lines = [];
    await connect(tenantId, "100000000000005");
    const moved = (await administrator.query("SELECT * FROM channel_accounts")).rows;
    expect(moved).toMatchObject([{ id: account.id, receiving_number_id: "100000000000005" }]);
    expect(moved[0].credentials_id).not.toBe(account.credentials_id);
    // The operator is told that the number changed; told nothing more when it did not.
    expect(lines).toEqual([
      `channel connected and verified: ${account.id}`,
      "the tenant had another number: it was replaced by this one",
    ]);
    expect(
      (await administrator.query("SELECT receiving_number_id FROM channel_routes")).rows,
    ).toEqual([{ receiving_number_id: "100000000000005" }]);
    lines = [];
    await connect(tenantId, "100000000000005");
    expect(lines).toEqual([`channel connected and verified: ${account.id}`]);
  });

  test("channel connect asks for the application role before anything is recorded or asked of the channel", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const tenantId = lines[0]?.replace("tenant created: ", "") as string;
    await added();
    const noApp = () => {
      throw new Error("ops: PSA_DB_APP_URL is not set, and this command needs it");
    };
    await expect(
      run(
        cross,
        [
          "channel",
          "connect",
          "--tenant",
          tenantId,
          "--channel",
          "whatsapp",
          "--number-id",
          "100000000000002",
          "--business-account-id",
          "200000000000001",
          "--token-env",
          "PSA_TEST_TOKEN",
          "--as",
          "Zeeshan",
        ],
        output,
        noApp,
        readFile,
        connecting,
      ),
    ).rejects.toThrow("ops: PSA_DB_APP_URL is not set");
    expect(await added()).toEqual([]);
    expect(checks).toEqual([]);
    expect(askedFor).toEqual([]);
  });

  test("E21: rejected, unavailable, a number another tenant holds and a tenant that does not exist are each said, recorded by code, and store nothing", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const first = lines[0]?.replace("tenant created: ", "") as string;
    await ops(...CREATE, "--as", "Zeeshan");
    const second = lines[1]?.replace("tenant created: ", "") as string;
    await connect(first, "100000000000002");
    await added();

    nextCheck = { result: "rejected", code: "token-rejected" };
    await expect(connect(second, "100000000000003")).rejects.toMatchObject({
      code: "credentials-rejected",
      message: "ops: the channel rejected these credentials; nothing was stored",
    });
    nextCheck = { result: "indeterminate", code: "timeout" };
    await expect(connect(second, "100000000000003")).rejects.toMatchObject({
      code: "channel-unavailable",
      message: "ops: the channel could not be asked; nothing was stored",
    });
    // A refusal that is not a 401 is not stored either, and is said as a refusal (decisions row 74 (g)).
    nextCheck = { result: "indeterminate", code: "refused" };
    await expect(connect(second, "100000000000003")).rejects.toMatchObject({
      code: "credentials-rejected",
      message: "ops: the channel rejected these credentials; nothing was stored",
    });
    nextCheck = { result: "ok" };
    await expect(connect(second, "100000000000002")).rejects.toMatchObject({
      code: "number-held",
      message: "ops: another tenant holds this number; nothing was stored",
    });
    await expect(
      connect("00000000-0000-4000-8000-000000000009", "100000000000004"),
    ).rejects.toMatchObject({ code: "no-tenant" });
    expect((await added()).map((row) => row.outcome)).toEqual([
      null,
      "credentials-rejected",
      null,
      "channel-unavailable",
      null,
      "credentials-rejected",
      null,
      "number-held",
      null,
      "no-tenant",
    ]);
    expect((await administrator.query("SELECT tenant_id FROM channel_accounts")).rows).toEqual([
      { tenant_id: first },
    ]);
    // The held number's notice for the operator is queued, as from the API.
    expect(
      (await administrator.query("SELECT tenant_id FROM jobs WHERE type = 'channel-number-held'"))
        .rows,
    ).toEqual([{ tenant_id: second }]);
  });

  test("E21: a variable that holds no token, or settings that are missing, stop the command before anything is recorded or asked", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const tenantId = lines[0]?.replace("tenant created: ", "") as string;
    await added();
    const argv = [
      "channel",
      "connect",
      "--tenant",
      tenantId,
      "--channel",
      "whatsapp",
      "--number-id",
      "100000000000002",
      "--business-account-id",
      "200000000000001",
      "--as",
      "Zeeshan",
    ];
    await expect(ops(...argv, "--token-env", "PSA_OTHER")).rejects.toThrow(
      "ops: the variable named by --token-env is not set, or does not hold an access token",
    );
    expect(askedFor).toEqual(["PSA_OTHER"]);
    // Run where the channel's settings were not given at all.
    await expect(
      run(cross, [...argv, "--token-env", "PSA_TEST_TOKEN"], output, () => app, readFile),
    ).rejects.toThrow("ops: this command cannot be run here");
    expect(await added()).toEqual([]);
    expect(checks).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM channel_accounts")).rowCount).toBe(0);
  });

  test("E21, K3: what channel connect reads from the settings: each thing missing or wrong is named and no value is shown; a placeholder key is refused in production; the key ids held are said", async () => {
    const secret = "abcdefghijklmnopqrstuvwxyz012345";
    const good = {
      PSA_ENV: "production",
      PSA_CREDENTIAL_KEYS: `k2:${secret},k1:${secret}x`,
      PSA_WHATSAPP_BASE_URL: "https://graph.facebook.com",
      PSA_WHATSAPP_API_VERSION: "v27.0",
      PSA_TENANT_TOKEN: CONNECT_TOKEN,
    };
    const said: string[] = [];
    const asked: unknown[] = [];
    const from = (env: Record<string, string | undefined>) =>
      connectingFrom(
        env,
        async (options, sender) => {
          asked.push([options, sender]);
          return { result: "ok" };
        },
        (line) => said.push(line),
      );
    for (const [change, problem] of [
      [{ PSA_CREDENTIAL_KEYS: undefined }, "ops: PSA_CREDENTIAL_KEYS is not set"],
      [{ PSA_CREDENTIAL_KEYS: `k1:${secret.slice(1)}` }, "ops: PSA_CREDENTIAL_KEYS has a pair"],
      [{ PSA_ENV: undefined }, "ops: PSA_ENV must be set to development or production"],
      [
        { PSA_CREDENTIAL_KEYS: `k1:${secret},k2:local-only-credential-key-0000000000000000` },
        "ops: will not store credentials in production: PSA_CREDENTIAL_KEYS holds a placeholder from the example file",
      ],
      // In production the token goes to the channel's own address, as from the API and the worker.
      [
        { PSA_WHATSAPP_BASE_URL: "http://mock:4010" },
        "ops: will not store credentials in production: PSA_WHATSAPP_BASE_URL is not https://graph.facebook.com, so the channel is a stand-in",
      ],
      [
        { PSA_WHATSAPP_BASE_URL: "https://graph.facebook.com.example.net" },
        "ops: will not store credentials in production: PSA_WHATSAPP_BASE_URL is not https://graph.facebook.com",
      ],
      [
        { PSA_WHATSAPP_BASE_URL: " " },
        "ops: PSA_WHATSAPP_BASE_URL and PSA_WHATSAPP_API_VERSION must be set",
      ],
      [
        { PSA_WHATSAPP_API_VERSION: undefined },
        "ops: PSA_WHATSAPP_BASE_URL and PSA_WHATSAPP_API_VERSION must be set",
      ],
      [
        { PSA_TENANT_TOKEN: undefined },
        "ops: the variable named by --token-env is not set, or does not hold an access token",
      ],
      [
        { PSA_TENANT_TOKEN: "local-only-short" },
        "ops: the variable named by --token-env is not set, or does not hold an access token",
      ],
      [
        { PSA_TENANT_TOKEN: `${CONNECT_TOKEN} x` },
        "ops: the variable named by --token-env is not set, or does not hold an access token",
      ],
    ] as const) {
      const attempt = () => from({ ...good, ...change })("PSA_TENANT_TOKEN");
      expect(attempt, problem).toThrow(problem);
      // No value is shown: not the good key's secret, and not whatever this row changed.
      const changed = Object.entries(change)
        .filter(([name]) => name === "PSA_CREDENTIAL_KEYS" || name === "PSA_TENANT_TOKEN")
        .flatMap(([, value]) => (value === undefined ? [] : [value.slice(0, 16)]));
      for (const value of [secret.slice(0, 20), "local-only-token", ...changed]) {
        expect(attempt, value).not.toThrow(value);
      }
      // Nor the variable's name, which could be a token written in its place.
      expect(attempt).not.toThrow("PSA_TENANT_TOKEN");
    }
    expect(said).toEqual([]);
    // The same placeholder key in development is taken.
    expect(
      from({
        ...good,
        PSA_ENV: "development",
        PSA_CREDENTIAL_KEYS: "dev:local-only-credential-key-0000000000000000",
      })("PSA_TENANT_TOKEN").keys.ids,
    ).toEqual(["dev"]);
    said.length = 0;
    const held = from(good)("PSA_TENANT_TOKEN");
    expect(said).toEqual(["ops: credential keys held: k2, k1"]);
    expect(held.token).toBe(CONNECT_TOKEN);
    expect(await held.check({ receivingNumberId: "12345", accessToken: held.token })).toEqual({
      result: "ok",
    });
    expect(asked).toEqual([
      [
        { baseUrl: "https://graph.facebook.com", apiVersion: "v27.0" },
        { receivingNumberId: "12345", accessToken: CONNECT_TOKEN },
      ],
    ]);
  });

  test("jobs list-dead: shows the jobs that were given up, without what they hold", async () => {
    const id = await deadJob();
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ('send-messages', '{}', clock_timestamp())",
    );
    await ops("jobs", "list-dead", "--as", "Zeeshan");
    expect(lines[0]).toBe("1 dead job (the oldest 100 at most)");
    expect(lines[1]).toMatch(
      new RegExp(`^${id} {2}\\S+Z {2}send-messages {2}tenant - {2}runs 6 {2}ECONNREFUSED$`),
    );
    expect(lines).toHaveLength(2);
    expect((await added()).map((row) => [row.phase, row.command, row.outcome])).toEqual([
      ["started", "jobs list-dead", null],
      ["finished", "jobs list-dead", "ok"],
    ]);
  });

  test("jobs retry: puts a dead job back, due now, with its retries again", async () => {
    const id = await deadJob();
    await ops("jobs", "retry", id, "--as", "Zeeshan");
    expect(lines).toEqual([`job queued again: ${id} (send-messages)`]);
    const job = await administrator.query(
      "SELECT state, attempts, last_error, locked_until, run_at <= clock_timestamp() AS due FROM jobs WHERE id = $1",
      [id],
    );
    expect(job.rows).toEqual([
      { state: "queued", attempts: 0, last_error: null, locked_until: null, due: true },
    ]);
    expect(
      (await added()).map((row) => [row.phase, row.arguments, row.outcome, row.subject_id]),
    ).toEqual([
      ["started", { jobId: id }, null, null],
      ["finished", { jobId: id }, "ok", id],
    ]);
  });

  const service = async () =>
    (
      await administrator.query<{ state: string; held: boolean }>(
        "SELECT state, operator_hold AS held FROM service_state",
      )
    ).rows[0];
  const healthJobs = async () =>
    (await administrator.query("SELECT 1 FROM jobs WHERE type = 'provider-health'")).rowCount;

  test("service degraded on: degrades the service, holds it and queues the health check; again changes nothing", async () => {
    await ops("service", "degraded", "on", "--as", "Zeeshan");
    expect(await service()).toEqual({ state: "degraded", held: true });
    expect(await healthJobs()).toBe(1);
    expect(lines).toEqual([
      "degraded mode is on and held, for every tenant",
      "no model is called; every session that waits is handed over after 15 minutes",
      "nobody is told of a handover yet (M4): those customers get no answer",
      "to release it: ops service degraded off",
    ]);
    // It began now, and the check is due now.
    const when = await administrator.query(
      `SELECT (SELECT since > now() - interval '1 minute' FROM service_state) AS began,
              (SELECT run_at <= clock_timestamp() FROM jobs WHERE type = $1) AS due`,
      [PROVIDER_HEALTH_JOB],
    );
    expect(when.rows).toEqual([{ began: true, due: true }]);
    expect(
      (await added()).map((row) => [row.phase, row.command, row.arguments, row.outcome]),
    ).toEqual([
      ["started", "service degraded", { to: "on" }, null],
      ["finished", "service degraded", { to: "on" }, "ok"],
    ]);
    lines = [];
    await ops("service", "degraded", "on", "--as", "Zeeshan");
    expect(lines[0]).toBe("degraded mode was already held: nothing changed");
    expect(await healthJobs()).toBe(1);
  });

  test("service degraded on, when a failed check had degraded it: the hold is added and the time it began is kept", async () => {
    await administrator.query(
      "UPDATE service_state SET state = 'degraded', since = now() - interval '5 minutes'",
    );
    await ops("service", "degraded", "on", "--as", "Zeeshan");
    expect(lines[0]).toBe(
      "degraded mode is now held: the service was degraded already, and a healthy provider no longer ends it",
    );
    const since = await administrator.query(
      "SELECT since < now() - interval '4 minutes' AS kept FROM service_state",
    );
    expect(since.rows).toEqual([{ kept: true }]);
    expect(await service()).toEqual({ state: "degraded", held: true });
    // Its check was missing: it is queued.
    expect(await healthJobs()).toBe(1);
  });

  test("service degraded off: releases the hold and leaves the state to the health check", async () => {
    await ops("service", "degraded", "on", "--as", "Zeeshan");
    lines = [];
    await ops("service", "degraded", "off", "--as", "Zeeshan");
    expect(await service()).toEqual({ state: "degraded", held: false });
    expect(lines).toEqual([
      "the hold is released; the service stays degraded until a health check succeeds (the worker makes one every 30 seconds)",
    ]);
    lines = [];
    await ops("service", "degraded", "off", "--as", "Zeeshan");
    expect(lines).toEqual([
      "degraded mode was not held: nothing changed. The service is degraded, and stays so until a health check succeeds (the worker makes one every 30 seconds)",
    ]);
    await administrator.query("UPDATE service_state SET state = 'normal'");
    lines = [];
    await ops("service", "degraded", "off", "--as", "Zeeshan");
    expect(lines).toEqual(["degraded mode was not held: nothing changed. The service is normal"]);
    expect(await service()).toEqual({ state: "normal", held: false });
  });

  test("service degraded on, with the hold set and the state normal (a repair by hand): it degrades, and does not say that nothing changed", async () => {
    await administrator.query("UPDATE service_state SET operator_hold = true");
    await ops("service", "degraded", "on", "--as", "Zeeshan");
    expect(lines[0]).toBe("degraded mode is on and held, for every tenant");
    expect(await service()).toEqual({ state: "degraded", held: true });
  });

  test("jobs retry: a dead health check is refused while another is queued, by a code of ours", async () => {
    const id = await deadJob("provider-health");
    await administrator.query(
      "INSERT INTO jobs (type, payload, run_at) VALUES ('provider-health', '{}', now())",
    );
    await expect(ops("jobs", "retry", id, "--as", "Zeeshan")).rejects.toMatchObject({
      code: "already-queued",
    });
    expect((await added()).map((row) => [row.phase, row.outcome])).toEqual([
      ["started", null],
      ["finished", "already-queued"],
    ]);
  });

  test("log show: shows the record, and is itself recorded", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    lines = [];
    await ops("log", "show", "--as", "Second Operator");
    expect(lines[0]).toMatch(/^the newest \d+ rows of the record$/);
    // Its own first row is there; its second is written after it has read.
    expect(lines[1]).toMatch(
      / {2}started {2}"log show" {2}as "Second Operator" {2}\{"limit":"50"\} {2}- {2}-$/,
    );
    expect(lines[2]).toMatch(
      / {2}finished {2}"tenant create" {2}as "Zeeshan" {2}\{.*\} {2}ok {2}[0-9a-f-]{36}$/,
    );
    expect(lines.join("\n")).not.toContain("Noor");
    // With a limit, that many and no more; the limit is recorded.
    lines = [];
    await added();
    await ops("log", "show", "--limit", "3", "--as", "Zeeshan");
    expect(lines).toHaveLength(4);
    expect((await added()).map((row) => row.arguments)).toEqual([{ limit: "3" }, { limit: "3" }]);
  });
});

describe("a command that fails, or is written wrongly", () => {
  beforeEach(async () => {
    await added();
  });

  test("a job that is not dead is left alone, and the failure is recorded with a code", async () => {
    const queued = await administrator.query<{ id: string }>(
      "INSERT INTO jobs (type, payload, run_at, attempts) VALUES ('send-messages', '{}', clock_timestamp() + interval '1 hour', 3) RETURNING id",
    );
    const id = queued.rows[0]?.id as string;
    await expect(ops("jobs", "retry", id, "--as", "Zeeshan")).rejects.toMatchObject({
      code: "no-dead-job",
      message: "ops: there is no dead job with that identifier",
    });
    expect(await administrator.query("SELECT attempts, state FROM jobs")).toMatchObject({
      rows: [{ attempts: 3, state: "queued" }],
    });
    expect((await added()).map((row) => [row.phase, row.outcome, row.subject_id])).toEqual([
      ["started", null, null],
      ["finished", "no-dead-job", null],
    ]);
    expect(lines).toEqual([]);
  });

  test("a fault of the database is recorded by its code, and thrown on", async () => {
    await administrator.query(
      "ALTER TABLE tenants ADD CONSTRAINT no_booking CHECK (pack <> 'booking')",
    );
    try {
      await expect(ops(...CREATE, "--as", "Zeeshan")).rejects.toMatchObject({ code: "23514" });
    } finally {
      await administrator.query("ALTER TABLE tenants DROP CONSTRAINT no_booking");
    }
    expect((await added()).map((row) => [row.phase, row.outcome])).toEqual([
      ["started", null],
      ["finished", "23514"],
    ]);
  });

  test.each([
    [["tenant", "list"], "--as is needed"],
    [["tenant", "list", "--as", " "], "--as is needed"],
    [["tenant", "list", "--as", "someone@example.test"], "--as takes a name"],
    [["tenant", "list", "--as", "x".repeat(65)], "--as takes a name"],
    [["tenant", "list", "--as"], "--as needs a value"],
    [["tenant", "list", "--as", "a", "--as", "b"], "--as is given twice"],
    [["tenant", "list", "extra", "--as", "a"], "too many or too few words"],
    [["tenant", "list", "--name", "x", "--as", "a"], "--name is not an option of this command"],
    [["tenant", "delete", "--as", "a"], "there is no such command"],
    [["--as", "a"], "there is no such command"],
    [["tenant", "create", "--as", "a"], "--name is needed"],
    [
      [
        ...CREATE.slice(0, 4),
        "--pack",
        "pharmacy",
        "--time-zone",
        "Asia/Riyadh",
        "--language",
        "ar",
        "--as",
        "a",
      ],
      "--pack is one of: booking, faq-only",
    ],
    [
      [...CREATE.slice(0, 6), "--time-zone", "Mars/Olympus", "--language", "ar", "--as", "a"],
      "--time-zone is a named IANA time zone",
    ],
    [[...CREATE.slice(0, 8), "--language", "Arabic", "--as", "a"], "--language is a language tag"],
    [
      ["tenant", "create", "--name", "n".repeat(101), ...CREATE.slice(4), "--as", "a"],
      "--name is at most 100 characters",
    ],
    [["jobs", "retry", "--as", "a"], "too many or too few words"],
    [["jobs", "retry", "1; DROP TABLE jobs", "--as", "a"], "the job's identifier is not one"],
    [["tenant", "list", "--AS", "a"], "an option is not written as --name"],
    [["channel", "connect", "--as", "a"], "--tenant is needed"],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "x",
        "--channel",
        "mock",
        "--number-id",
        "12345",
        "--as",
        "a",
      ],
      "--tenant is a tenant's identifier",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "sms",
        "--number-id",
        "12345",
        "--as",
        "a",
      ],
      "--channel is one of: whatsapp",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "mock",
        "--number-id",
        "12345",
        "--as",
        "a",
      ],
      "--channel is one of: whatsapp",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "+15550100",
        "--as",
        "a",
      ],
      "--number-id is the channel's identifier",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "1234",
        "--as",
        "a",
      ],
      "--number-id is the channel's identifier",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "12345",
        "--as",
        "a",
      ],
      "--business-account-id is needed",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "12345",
        "--business-account-id",
        "12345",
        "--as",
        "a",
      ],
      "--token-env is needed",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "12345",
        "--business-account-id",
        "12ab5",
        "--token-env",
        "PSA_TEST_TOKEN",
        "--as",
        "a",
      ],
      "--business-account-id is the channel's identifier of the business account",
    ],
    [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "12345",
        "--business-account-id",
        "12345",
        "--token-env",
        // A token written where the variable's name belongs: refused, and so never recorded.
        "local-only-token-aaaaaaaaaaaaaaaaaaaa",
        "--as",
        "a",
      ],
      "--token-env is the name of an environment variable",
    ],
    ...[
      "PSA_CREDENTIAL_KEYS",
      "PSA_DB_APP_URL",
      "PSA_WHATSAPP_APP_SECRET",
      "PSA_SMTP_PASSWORD",
    ].map((name): [string[], string] => [
      [
        "channel",
        "connect",
        "--tenant",
        "00000000-0000-4000-8000-000000000001",
        "--channel",
        "whatsapp",
        "--number-id",
        "12345",
        "--business-account-id",
        "12345",
        "--token-env",
        name,
        "--as",
        "a",
      ],
      "--token-env names one of this product's own settings",
    ]),
    [["tenant", "list", "--as", "--name"], "--as needs a value"],
    [["tenant", "list", "--as", "Zee\u015fan"], "--as takes a name"],
    [["log", "show", "extra", "--as", "a"], "too many or too few words"],
    [["log", "show", "--name", "x", "--as", "a"], "--name is not an option of this command"],
    [["log", "show", "--limit", "0", "--as", "a"], "--limit is a whole number from 1 to 1000"],
    [["log", "show", "--limit", "1001", "--as", "a"], "--limit is a whole number from 1 to 1000"],
    [["log", "show", "--limit", "5.5", "--as", "a"], "--limit is a whole number from 1 to 1000"],
    [
      [...CREATE.slice(0, 6), "--time-zone", "Etc/GMT+5", "--language", "ar", "--as", "a"],
      "--time-zone is a named IANA time zone",
    ],
    [
      ["tenant", "create", "--name", "a\u009bb", ...CREATE.slice(4), "--as", "a"],
      "--name has a character that cannot be printed",
    ],
    [
      ["tenant", "create", "--name", "a\u202eb", ...CREATE.slice(4), "--as", "a"],
      "--name has a character that cannot be printed",
    ],
    [
      ["tenant", "create", "--name", "a\u2028b", ...CREATE.slice(4), "--as", "a"],
      "--name has a character that cannot be printed",
    ],
    [["log", "show", "--limit", "01", "--as", "a"], "--limit is a whole number from 1 to 1000"],
    [["service", "degraded", "maybe", "--as", "a"], "service degraded takes on or off"],
  ])("%j is refused before anything is recorded or done", async (argv, message) => {
    const attempt = ops(...argv);
    await expect(attempt).rejects.toBeInstanceOf(UsageError);
    await expect(attempt).rejects.toThrow(message);
    expect(await added()).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM tenants")).rowCount).toBe(0);
  });

  test("a refusal repeats nothing the operator typed", async () => {
    const error = await ops(
      "tenant",
      "create",
      "--name",
      "Private Person",
      "--pack",
      "+15550142",
      "--as",
      "a",
    ).catch((caught) => caught);
    expect(String(error.message)).not.toMatch(/Private|5550142/);
  });

  test("the usage text names every command and every pack", () => {
    for (const command of [
      "tenant create",
      "tenant list",
      "owner invite",
      "channel connect",
      "jobs list-dead",
      "jobs retry",
      "log show",
      "service degraded <on|off>",
    ]) {
      expect(USAGE).toContain(`ops ${command}`);
    }
    expect(USAGE).toContain(PACKS.join("|"));
    // The one channel the worker can send on, and no other.
    expect(CHANNELS).toEqual(["whatsapp"]);
    expect(USAGE).toContain("letters without accents");
    expect(USAGE).toContain("waited over 15 minutes");
    expect(parse(["a", "--b", "c", "d"])).toEqual({ words: ["a", "d"], options: { b: "c" } });
  });

  test("the packs a tenant can be created on are the registry's, and the program itself does not import it (ADR 0014)", () => {
    expect([...PACKS].sort()).toEqual(Object.keys(REGISTRY).sort());
    // `ops` keeps its own list: only this test knows the registry.
    for (const file of readdirSync(new URL(".", import.meta.url), {
      encoding: "utf8",
      recursive: true,
    })) {
      if (file.endsWith(".ts") && !file.endsWith(".test.ts")) {
        const source = readFileSync(new URL(file, import.meta.url), "utf8");
        expect(source, file).not.toMatch(/packs-registry|packs\/registry|pack-(booking|faq-only)/);
      }
    }
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies).filter((name) => name.includes("pack"))).toEqual([]);
  });
});

describe("the record", () => {
  test("if the first row cannot be written, the action does not run", async () => {
    let ran = false;
    await expect(
      recorded(
        cross,
        { command: "Not A Command!", operatorName: "Zeeshan", arguments: {} },
        async () => {
          ran = true;
          return { value: 1 };
        },
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect(ran).toBe(false);
  });

  test("a command that was done but whose second row could not be written says so, prints its result, and is not a failure to repeat", async () => {
    await administrator.query(`
      CREATE FUNCTION refuse_finished() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused for the test'; END $$;
      CREATE TRIGGER refuse_finished BEFORE INSERT ON operator_log
        FOR EACH ROW WHEN (NEW.phase = 'finished') EXECUTE FUNCTION refuse_finished();`);
    await added();
    try {
      await expect(ops(...CREATE, "--as", "Zeeshan")).rejects.toBeInstanceOf(RecordIncomplete);
    } finally {
      await administrator.query(
        "DROP TRIGGER refuse_finished ON operator_log; DROP FUNCTION refuse_finished()",
      );
    }
    const made = await administrator.query<{ id: string }>("SELECT id FROM tenants");
    expect(made.rows).toHaveLength(1);
    expect(lines).toEqual([`tenant created: ${made.rows[0]?.id}`]);
    expect((await added()).map((row) => row.phase)).toEqual(["started"]);
  });

  test("the operator's role cannot choose a row's time or identifier, so a row cannot be dated back", async () => {
    const insert = (columns: string, values: string) =>
      sqlState(
        crossPool.query(
          `INSERT INTO operator_log (invocation_id, phase, command, operator_name${columns})
           VALUES (gen_random_uuid(), 'started', 'tenant list', 'x'${values})`,
        ),
      );
    expect(await insert(", at", ", '2001-01-01'")).toBe(REFUSED);
    expect(await insert(", id", ", gen_random_uuid()")).toBe(REFUSED);
    expect(await insert("", "")).toBe("none");
  });

  test("the first row is there while the action runs, so it stands if the process then stops", async () => {
    await added();
    let during: Row[] = [];
    await recorded(
      cross,
      { command: "tenant list", operatorName: "Zeeshan", arguments: {} },
      async () => {
        during = await added();
        return { value: 1 };
      },
    );
    expect(during.map((row) => row.phase)).toEqual(["started"]);
    expect((await added()).map((row) => row.phase)).toEqual(["finished"]);
  });

  test.each([
    ["an address", { owner: "someone@example.test" }],
    ["a phone number", { phone: "+15550142" }],
    ["a name with a space", { name: "Noor Dental" }],
    ["a number, not a word", { count: 3 }],
    ["something nested", { a: { b: "c" } }],
    ["a long value", { a: "x".repeat(65) }],
    ["an odd key", { "a b": "c" }],
    ["eleven entries", Object.fromEntries(Array.from({ length: 11 }, (_, n) => [`k${n}`, "v"]))],
    ["a list", ["a"]],
  ])("holds no %s: the database refuses such arguments", async (_what, value) => {
    expect(
      await sqlState(
        crossPool.query(
          "INSERT INTO operator_log (invocation_id, phase, command, operator_name, arguments) VALUES (gen_random_uuid(), 'started', 'tenant list', 'x', $1)",
          [JSON.stringify(value)],
        ),
      ),
    ).toBe("23514");
  });

  test("a finished row has an outcome and a started row has none; one of each for a command", async () => {
    const insert = (
      id: string,
      phase: string,
      outcome: string | null,
      subject: string | null = null,
    ) =>
      sqlState(
        crossPool.query(
          "INSERT INTO operator_log (invocation_id, phase, command, operator_name, outcome, subject_id) VALUES ($1, $2, 'tenant list', 'x', $3, $4)",
          [id, phase, outcome, subject],
        ),
      );
    const id = "00000000-0000-4000-8000-0000000000aa";
    const other = "00000000-0000-4000-8000-0000000000ab";
    expect(await insert(other, "started", "ok")).toBe("23514");
    expect(await insert(other, "finished", null)).toBe("23514");
    expect(await insert(other, "started", null, id)).toBe("23514");
    expect(await insert(other, "paused", null)).toBe("23514");
    expect(await insert(other, "finished", "has a space")).toBe("23514");
    expect(await insert(id, "started", null)).toBe("none");
    expect(await insert(id, "started", null)).toBe("23505");
  });

  test("no role can change or remove a row: not the application's, not the operator's, not the owner's", async () => {
    await ops("tenant", "list", "--as", "Zeeshan");
    const app = await database.client(APP_ROLE);
    const migrate = await database.client(MIGRATE_ROLE);
    const before = await administrator.query("SELECT count(*)::int AS n FROM operator_log");
    for (const [role, client] of [
      ["app", app],
      ["cross", crossPool],
      ["owner", migrate],
    ] as const) {
      expect(
        await sqlState(client.query("UPDATE operator_log SET outcome = 'ok'")),
        `${role} update`,
      ).toBe(REFUSED);
      expect(await sqlState(client.query("DELETE FROM operator_log")), `${role} delete`).toBe(
        REFUSED,
      );
      expect(await sqlState(client.query("TRUNCATE operator_log")), `${role} truncate`).toBe(
        REFUSED,
      );
    }
    // The application role, which serves the internet, can neither read it nor add to it.
    expect(await sqlState(app.query("SELECT 1 FROM operator_log"))).toBe(REFUSED);
    expect(
      await sqlState(
        app.query(
          "INSERT INTO operator_log (invocation_id, phase, command, operator_name) VALUES (gen_random_uuid(), 'started', 'tenant list', 'x')",
        ),
      ),
    ).toBe(REFUSED);
    const after = await administrator.query("SELECT count(*)::int AS n FROM operator_log");
    expect(after.rows).toEqual(before.rows);
  });
});

describe("the program itself", () => {
  const main = fileURLToPath(new URL("./main.ts", import.meta.url));
  function program(
    argv: string[],
    env: Record<string, string>,
    input?: Uint8Array,
  ): Promise<{ status: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = execFile(
        process.execPath,
        [main, ...argv],
        { env: { PATH: process.env["PATH"] ?? "", ...env } },
        (error, stdout, stderr) => {
          resolve({ status: error === null ? 0 : Number(error.code ?? 1), stdout, stderr });
        },
      );
      // A program that stops reading early closes its end: that, and only that, is not this test's failure.
      child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE" && error.code !== "ECONNRESET") {
          throw error;
        }
      });
      child.stdin?.end(input ?? "");
    });
  }

  test("E21: the program itself connects a number: the settings come from the environment, the check is a real call, and neither stream nor the record holds the token", async () => {
    const tenant = await administrator.query<{ id: string }>(
      `INSERT INTO tenants (name, pack, time_zone, default_language)
       VALUES ('Program', 'booking', 'UTC', 'en') RETURNING id`,
    );
    const tenantId = tenant.rows[0]?.id as string;
    // A stand-in of this test's own for the channel's one address: it answers for one token only.
    const seen: string[] = [];
    const channel = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      const good = request.headers.authorization === `Bearer ${CONNECT_TOKEN}`;
      response.writeHead(good ? 200 : 401, { "content-type": "application/json" });
      response.end(good ? JSON.stringify({ id: "100000000000007" }) : "{}");
    });
    await new Promise<void>((resolve) => channel.listen(0, "127.0.0.1", resolve));
    const port = (channel.address() as { port: number }).port;
    const env = {
      PSA_ENV: "development",
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
      PSA_DB_APP_URL: database.url(APP_ROLE),
      PSA_CREDENTIAL_KEYS: "k1:local-only-credential-secret-0000000001",
      PSA_WHATSAPP_BASE_URL: `http://127.0.0.1:${port}`,
      PSA_WHATSAPP_API_VERSION: "v27.0",
      PSA_TENANT_TOKEN: CONNECT_TOKEN,
      PSA_WRONG_TOKEN: `local-only-wrong-${"z".repeat(20)}`,
    };
    const argv = (variable: string) => [
      "channel",
      "connect",
      "--tenant",
      tenantId,
      "--channel",
      "whatsapp",
      "--number-id",
      "100000000000007",
      "--business-account-id",
      "200000000000001",
      "--token-env",
      variable,
      "--as",
      "Zeeshan",
    ];
    try {
      const refused = await program(argv("PSA_WRONG_TOKEN"), env);
      expect(refused).toEqual({
        status: 1,
        stdout: "",
        stderr:
          "ops: credential keys held: k1\nops: the channel rejected these credentials; nothing was stored\n",
      });
      const done = await program(argv("PSA_TENANT_TOKEN"), env);
      const account = (await administrator.query("SELECT * FROM channel_accounts")).rows[0];
      expect(done).toEqual({
        status: 0,
        stdout: `channel connected and verified: ${account.id}\n`,
        stderr: "ops: credential keys held: k1\n",
      });
      expect(account.verified_at).not.toBeNull();
      expect(seen).toEqual([
        "GET /v27.0/100000000000007?fields=id",
        "GET /v27.0/100000000000007?fields=id",
      ]);
      const unset = await program(argv("PSA_NOT_SET"), env);
      expect(unset.status).toBe(1);
      expect(unset.stderr).toBe(
        "ops: the variable named by --token-env is not set, or does not hold an access token: 20 to 4096 characters of printable ASCII without spaces\n",
      );
      const record = await administrator.query(
        `SELECT arguments, outcome FROM operator_log
         WHERE command = 'channel connect' AND arguments->>'tenantId' = $1 ORDER BY at, phase DESC`,
        [tenantId],
      );
      // Two commands recorded, two rows each; the one whose variable was not set left none.
      expect(record.rows.map((row) => [row.arguments.tokenVariable, row.outcome])).toEqual([
        ["PSA_WRONG_TOKEN", null],
        ["PSA_WRONG_TOKEN", "credentials-rejected"],
        ["PSA_TENANT_TOKEN", null],
        ["PSA_TENANT_TOKEN", "ok"],
      ]);
      const everything = JSON.stringify([refused, done, unset, record.rows, account]);
      for (const secret of ["local-only-token", "local-only-wrong", "local-only-credential"]) {
        expect(everything, secret).not.toContain(secret);
      }
    } finally {
      await new Promise((resolve) => channel.close(resolve));
    }
  });

  test("runs a command and exits 0; a wrong command exits 2 with the usage; a failure exits 1 with its code", async () => {
    const env = {
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
      // `tenant list` reads each tenant's state as the application role (M4 unit U8).
      PSA_DB_APP_URL: database.url(APP_ROLE),
    };
    const listed = await program(["tenant", "list", "--as", "Zeeshan"], env);
    expect(listed).toEqual({ status: 0, stdout: "0 tenants\n", stderr: "" });
    // Without the application role's address the list is not tried, and says why.
    const without = await program(["tenant", "list", "--as", "Zeeshan"], {
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
    });
    expect(without.status).toBe(1);
    expect(without.stdout).toBe("");
    expect(without.stderr).toContain("PSA_DB_APP_URL is not set");
    const wrong = await program(["tenant", "remove", "--as", "Zeeshan"], env);
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain("ops: there is no such command");
    expect(wrong.stderr).toContain("ops tenant create");
    const failed = await program(
      ["jobs", "retry", "00000000-0000-4000-8000-000000000001", "--as", "Zeeshan"],
      env,
    );
    expect(failed).toEqual({
      status: 1,
      stdout: "",
      stderr: "ops: there is no dead job with that identifier\n",
    });
  }, 30_000);

  test("done, but the second row could not be written: the result, a warning not to repeat it, and exit 3", async () => {
    await administrator.query(`
      CREATE FUNCTION refuse_finished() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused for the test'; END $$;
      CREATE TRIGGER refuse_finished BEFORE INSERT ON operator_log
        FOR EACH ROW WHEN (NEW.phase = 'finished') EXECUTE FUNCTION refuse_finished();`);
    try {
      const listed = await program(["tenant", "list", "--as", "Zeeshan"], {
        PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
        PSA_DB_APP_URL: database.url(APP_ROLE),
      });
      expect(listed).toEqual({
        status: 3,
        stdout: "0 tenants\n",
        stderr:
          "ops: the command was done, but its second row could not be recorded; do not run it again\n",
      });
    } finally {
      await administrator.query(
        "DROP TRIGGER refuse_finished ON operator_log; DROP FUNCTION refuse_finished()",
      );
    }
  }, 30_000);

  test("profile load reads a real file, and the tenant's role is needed for it: without that address the command fails and says which is missing", async () => {
    const created = await program(
      [
        "tenant",
        "create",
        "--name",
        "File Test",
        "--pack",
        "booking",
        "--time-zone",
        "UTC",
        "--language",
        "en",
        "--as",
        "Zeeshan",
      ],
      { PSA_DB_CROSS_URL: database.url(CROSS_ROLE) },
    );
    const tenantId = created.stdout.trim().replace("tenant created: ", "");
    const fixture = fileURLToPath(
      new URL("../../../packages/core/fixtures/profile.salon.ar.json", import.meta.url),
    );
    const argv = ["profile", "load", "--tenant", tenantId, "--file", fixture, "--as", "Zeeshan"];
    const rowsBefore = await administrator.query("SELECT count(*)::int AS n FROM operator_log");
    const without = await program(argv, { PSA_DB_CROSS_URL: database.url(CROSS_ROLE) });
    expect(without).toEqual({
      status: 1,
      stdout: "",
      stderr: "ops: PSA_DB_APP_URL is not set, and this command needs it\n",
    });
    // Found before the record's first row: a command that could never run leaves no record of a try (#324, G16).
    const show = await program(["profile", "show", "--tenant", tenantId, "--as", "Zeeshan"], {
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
      PSA_DB_APP_URL: "  ",
    });
    expect(show.stderr).toBe("ops: PSA_DB_APP_URL is not set, and this command needs it\n");
    expect((await administrator.query("SELECT count(*)::int AS n FROM operator_log")).rows).toEqual(
      rowsBefore.rows,
    );
    // A file too large is refused by its size, and what is piped in is read only that far (#324, G15).
    const large = join(mkdtempSync(join(tmpdir(), "ops-")), "large.json");
    writeFileSync(large, Buffer.alloc(PROFILE_FILE_MAX_BYTES + 1, 0x20));
    const both = {
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
      PSA_DB_APP_URL: database.url(APP_ROLE),
    };
    for (const [file, input] of [
      [large, undefined],
      ["-", Buffer.alloc(PROFILE_FILE_MAX_BYTES + 1, 0x20)],
      ["-", Buffer.alloc(8 * PROFILE_FILE_MAX_BYTES, 0x20)],
    ] as const) {
      const refused = await program(
        ["profile", "load", "--tenant", tenantId, "--file", file, "--as", "Zeeshan"],
        both,
        input,
      );
      expect([refused.status, refused.stderr.split("\n")[0]]).toEqual([
        2,
        `ops: --file is larger than ${PROFILE_FILE_MAX_BYTES} bytes`,
      ]);
    }
    // A file with no end and no size to ask: read only as far as the limit, and refused by
    // its size. Read whole first, as before, it could not be: there is no whole of it.
    const endless = await program(
      ["profile", "load", "--tenant", tenantId, "--file", "/dev/zero", "--as", "Zeeshan"],
      both,
    );
    expect([endless.status, endless.stderr.split("\n")[0]]).toEqual([
      2,
      `ops: --file is larger than ${PROFILE_FILE_MAX_BYTES} bytes`,
    ]);
    // Exactly the most a file may be is read whole, and judged as a profile.
    const most = await program(
      ["profile", "load", "--tenant", tenantId, "--file", "-", "--as", "Zeeshan"],
      both,
      Buffer.alloc(PROFILE_FILE_MAX_BYTES, 0x20),
    );
    expect(most.stderr).not.toContain("is larger than");
    expect((await administrator.query("SELECT count(*)::int AS n FROM operator_log")).rows).toEqual(
      rowsBefore.rows,
    );
    const loaded = await program(argv, {
      PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
      PSA_DB_APP_URL: database.url(APP_ROLE),
    });
    expect(loaded.status).toBe(0);
    expect(loaded.stdout).toContain("services: 12 added, 0 changed, 0 removed");
    expect(loaded.stdout).toContain("size: 1271 of 40000 characters");
    // From standard input, the same file again: nothing is changed.
    const piped = await program(
      ["profile", "load", "--tenant", tenantId, "--file", "-", "--as", "Zeeshan"],
      { PSA_DB_CROSS_URL: database.url(CROSS_ROLE), PSA_DB_APP_URL: database.url(APP_ROLE) },
      readFileSync(fixture),
    );
    expect(piped.status).toBe(0);
    expect(piped.stdout).toContain("services: 0 added, 0 changed, 0 removed");
    expect(piped.stdout).toContain("policies: 0 added, 0 changed, 0 removed");
    // A file that is not there is refused as written wrongly, before any connection.
    const missing = await program(
      [
        "profile",
        "load",
        "--tenant",
        tenantId,
        "--file",
        "/nowhere/at/all.json",
        "--as",
        "Zeeshan",
      ],
      {},
    );
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain("ops: --file could not be read");
    expect(missing.stderr).not.toContain("nowhere");
  }, 30_000);

  test("without its setting, or with the wrong role's, it does nothing and shows no address", async () => {
    const none = await program(["tenant", "list", "--as", "Zeeshan"], {});
    expect(none).toEqual({ status: 1, stdout: "", stderr: "ops: PSA_DB_CROSS_URL is not set\n" });
    const wrongRole = await program(["tenant", "list", "--as", "Zeeshan"], {
      PSA_DB_CROSS_URL: database.url(APP_ROLE),
    });
    expect(wrongRole).toEqual({
      status: 1,
      stdout: "",
      stderr: "ops: PSA_DB_CROSS_URL does not reach the database as psa_cross\n",
    });
    // A command written wrongly is refused before the database is looked for at all.
    const wrong = await program(["tenant", "remove", "--as", "Zeeshan"], {});
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain("ops: there is no such command");
    const down = await program(["tenant", "list", "--as", "Zeeshan"], {
      PSA_DB_CROSS_URL: "postgres://psa_cross:secret-word@127.0.0.1:9/none",
    });
    expect(down.status).toBe(1);
    expect(down.stderr).not.toMatch(/secret-word|127\.0\.0\.1/);
    const help = await program(["--help"], {});
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("ops jobs retry");
  }, 30_000);
});

describe("nothing but ops can reach the operator's functions (ADR 0011, rule 2)", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  function sources(): string[] {
    const found: string[] = [];
    for (const top of ["apps", "packages"]) {
      for (const name of readdirSync(`${root}${top}`, { recursive: true, encoding: "utf8" })) {
        const path = `${top}/${name}`;
        if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) && !/(^|\/)node_modules\//.test(path)) {
          found.push(path);
        }
      }
    }
    return found;
  }
  const OPERATOR =
    /["'`]@polyglot-sales-agent\/db\/operator["'`]|["'`][^"'`]*\/operator(\.ts)?["'`]/;

  test("only files of apps/ops import them, tests included", () => {
    // Outside the database package itself, where the module lives.
    const importers = sources()
      .filter((path) => !path.startsWith("packages/db/"))
      .filter((path) => OPERATOR.test(readFileSync(`${root}${path}`, "utf8")));
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter((path) => !path.startsWith("apps/ops/"))).toEqual([]);
    expect(OPERATOR.test('import { recorded } from "../../../packages/db/src/operator.ts";')).toBe(
      true,
    );
    expect(OPERATOR.test('import { storeInbound } from "@polyglot-sales-agent/db";')).toBe(false);
  });

  test("inside the database package nothing but the module itself names it, so nothing passes it on", () => {
    // A quote, or the `?` or `#` that would load the module a second time under another address.
    const NAMED = /operator(\.ts)?[?#"'`]/;
    const inside = sources()
      .filter(
        (path) => path.startsWith("packages/db/src/") && path !== "packages/db/src/operator.ts",
      )
      .filter((path) => NAMED.test(readFileSync(`${root}${path}`, "utf8")));
    expect(inside).toEqual([]);
    expect(NAMED.test('export * as things from "./operator.ts";')).toBe(true);
    expect(NAMED.test('export { createTenant as makeTenant } from "./operator";')).toBe(true);
    expect(NAMED.test('export { createTenant as makeTenant } from "./operator.ts?v";')).toBe(true);
  });

  test("the package's main entry, which the API and the worker import, gives out none of them under any name", () => {
    const main = new Set<unknown>(Object.values(dbMain));
    const operator = Object.entries(dbOperator);
    expect(operator.length).toBeGreaterThan(5);
    for (const [name, value] of operator) {
      expect(main.has(value), name).toBe(false);
    }
    // Nor wrapped in an object.
    for (const value of main) {
      if (typeof value === "object" && value !== null) {
        for (const inner of Object.values(value)) {
          expect(operator.some(([, theirs]) => theirs === inner)).toBe(false);
        }
      }
    }
  });

  test("nothing outside apps/ops imports from apps/ops, so its commands cannot be run from a route", () => {
    const FROM_OPS = /["'`]@polyglot-sales-agent\/ops["'`/]|["'`][^"'`]*\/ops\/src\/[^"'`]*["'`]/;
    const importers = sources()
      .filter((path) => !path.startsWith("apps/ops/"))
      .filter((path) => FROM_OPS.test(readFileSync(`${root}${path}`, "utf8")));
    expect(importers).toEqual([]);
    expect(FROM_OPS.test('import { run } from "../../ops/src/commands.ts";')).toBe(true);
    expect(FROM_OPS.test('import { run } from "@polyglot-sales-agent/ops";')).toBe(true);
    expect(Object.keys(opsCommands)).toContain("run");
  });
});

describe("profile load and profile show (M3 unit U3; design note, section 5)", () => {
  const PROFILE = {
    settings: {
      currency: "KWD",
      support_contact: "+15550100",
      notification_email: "owner@example.com",
      business_hours: [{ weekday: 7, opens: "09:00", closes: "17:00" }],
      opening_hours: [{ weekday: 7, opens: "10:00", closes: "24:00" }],
    },
    services: [{ name: "Consultation", description: "Private-Description", price_minor: 15000 }],
    policies: [
      { title: "Reaching us", body: "Write to desk@example.com or see https://example.com/pay" },
    ],
  };
  const put = (name: string, value: unknown): void => {
    files.set(
      name,
      new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)),
    );
  };
  let tenantId = "";

  beforeEach(async () => {
    await administrator.query(
      "TRUNCATE services, policies, audit_log, channel_accounts, tenants CASCADE",
    );
    await ops(...CREATE, "--as", "Zeeshan");
    tenantId = lines.at(-1)?.replace("tenant created: ", "") as string;
    lines = [];
    await added();
  });

  test("load: makes the profile what the file says, and records the tenant, the file's hash and its counts, never its name or anything in it", async () => {
    put("/home/Private Person/profile.json", PROFILE);
    await ops(
      "profile",
      "load",
      "--tenant",
      tenantId,
      "--file",
      "/home/Private Person/profile.json",
      "--as",
      "Zeeshan",
    );
    expect(lines).toEqual([
      `profile loaded for ${tenantId}`,
      "services: 1 added, 0 changed, 0 removed",
      "policies: 1 added, 0 changed, 0 removed",
      "size: 98 of 40000 characters",
    ]);
    const rows = await added();
    expect(rows.map((row) => [row.phase, row.command, row.outcome, row.subject_id])).toEqual([
      ["started", "profile load", null, null],
      ["finished", "profile load", "ok", tenantId],
    ]);
    expect(rows[0]?.arguments).toEqual({
      tenant: tenantId,
      sha256: createHash("sha256")
        .update(files.get("/home/Private Person/profile.json") as Uint8Array)
        .digest("hex"),
      services: "1",
      policies: "1",
    });
    expect(JSON.stringify(rows)).not.toMatch(/Private|profile\.json|example\.com|15000/);
    const stored = await administrator.query(
      "SELECT name, price_minor FROM services WHERE tenant_id = $1",
      [tenantId],
    );
    expect(stored.rows).toEqual([{ name: "Consultation", price_minor: "15000" }]);
    // And the tenant's own audit log says an operator did it, and who they said they were.
    const audit = await administrator.query("SELECT action, details FROM audit_log");
    expect(audit.rows).toMatchObject([
      {
        action: "profile.loaded",
        details: {
          operatorName: "Zeeshan",
          servicesAdded: 1,
          sha256: createHash("sha256")
            .update(files.get("/home/Private Person/profile.json") as Uint8Array)
            .digest("hex"),
        },
      },
    ]);
  });

  test("load: a file that breaks a rule is refused before anything is recorded or changed, with each problem's place and nothing that was typed", async () => {
    put("bad.json", {
      settings: { ...PROFILE.settings, currency: "private-currency" },
      services: [{ name: "Private-Name", price_minor: "private-price" }],
    });
    const error = await ops(
      "profile",
      "load",
      "--tenant",
      tenantId,
      "--file",
      "bad.json",
      "--as",
      "Zeeshan",
    ).catch((caught) => caught);
    expect(error).toBeInstanceOf(UsageError);
    expect(error.message).toContain("nothing was changed");
    expect(error.message).toContain("  - settings.currency:");
    expect(error.message).toContain("  - services[0].price_minor:");
    expect(error.message).not.toMatch(/[Pp]rivate/);
    expect(await added()).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM services")).rows).toEqual([]);
  });

  test("load: a file that cannot be read, a tenant that is not an identifier and an option of another command are each refused before anything is done", async () => {
    put("good.json", PROFILE);
    for (const argv of [
      ["profile", "load", "--tenant", tenantId, "--file", "nowhere.json", "--as", "Zeeshan"],
      [
        "profile",
        "load",
        "--tenant",
        "Private Person",
        "--file",
        "nowhere.json",
        "--as",
        "Zeeshan",
      ],
      ["profile", "load", "--tenant", tenantId, "--as", "Zeeshan"],
      [
        "profile",
        "load",
        "--tenant",
        tenantId,
        "--file",
        "x",
        "--pack",
        "booking",
        "--as",
        "Zeeshan",
      ],
      ["profile", "show", "--as", "Zeeshan"],
      ["profile", "show", "--tenant", tenantId, "--file", "x", "--as", "Zeeshan"],
      // A file that can be read, and a tenant that is no identifier.
      ["profile", "load", "--tenant", "Private Person", "--file", "good.json", "--as", "Zeeshan"],
      ["profile", "load", "--tenant", `${tenantId}0`, "--file", "good.json", "--as", "Zeeshan"],
      ["profile", "show", "--tenant", "Private Person", "--as", "Zeeshan"],
    ]) {
      const error = await ops(...argv).catch((caught) => caught);
      expect(error, argv.join(" ")).toBeInstanceOf(UsageError);
      expect(String(error.message)).not.toContain("Private");
    }
    expect(await added()).toEqual([]);
  });

  test("load: a tenant that does not exist fails, is recorded as failed, and changes nothing", async () => {
    put("p.json", PROFILE);
    const error = await ops(
      "profile",
      "load",
      "--tenant",
      "00000000-0000-4000-8000-000000000000",
      "--file",
      "p.json",
      "--as",
      "Zeeshan",
    ).catch((caught) => caught);
    expect(error).toMatchObject({ code: "tenant-not-found" });
    expect((await added()).map((row) => [row.phase, row.outcome])).toEqual([
      ["started", null],
      ["finished", "tenant-not-found"],
    ]);
    expect((await administrator.query("SELECT 1 FROM services")).rows).toEqual([]);
  });

  test("show: prints what the assistant is given, each price in its currency, the size, what could be sent on, and what is missing to answer; and is recorded", async () => {
    put("p.json", PROFILE);
    await ops("profile", "load", "--tenant", tenantId, "--file", "p.json", "--as", "Zeeshan");
    lines = [];
    await added();
    await ops("profile", "show", "--tenant", tenantId, "--as", "Zeeshan");
    const ids = await administrator.query<{ id: string }>(
      "SELECT id FROM services UNION ALL SELECT id FROM policies",
    );
    expect(lines).toEqual([
      'business: "Noor Dental"  Asia/Riyadh',
      "currency: KWD, 3 decimals",
      'support contact: "+15550100"',
      "1 active service",
      `  ${ids.rows[0]?.id}  15.000 KWD  "Consultation"  "Private-Description"`,
      "1 policy",
      `  ${ids.rows[1]?.id}  "Reaching us"  "Write to desk@example.com or see https://example.com/pay"`,
      "opening hours, weekday 1 is Monday:",
      "  1  closed",
      "  2  closed",
      "  3  closed",
      "  4  closed",
      "  5  closed",
      "  6  closed",
      "  7  10:00-24:00",
      "size: 98 of 40000 characters",
      "2 links, addresses or long numbers in the texts, which the assistant may send:",
      '  "desk@example.com"',
      '  "https://example.com/pay"',
      "settings to answer: complete",
      "channel: not connected",
    ]);
    const rows = await added();
    expect(rows.map((row) => [row.phase, row.command, row.outcome, row.subject_id])).toEqual([
      ["started", "profile show", null, null],
      ["finished", "profile show", "ok", tenantId],
    ]);
    expect(rows[0]?.arguments).toEqual({ tenant: tenantId });
  });

  test("show: a tenant with nothing loaded, and text that could move the cursor is printed as a code", async () => {
    await ops("profile", "show", "--tenant", tenantId, "--as", "Zeeshan");
    expect(lines).toEqual([
      'business: "Noor Dental"  Asia/Riyadh',
      "currency: not set",
      "support contact: not set",
      "0 active services",
      "0 policies",
      "opening hours: not set",
      "size: 0 of 40000 characters",
      "0 links, addresses or long numbers in the texts, which the assistant may send:",
      "settings to answer: missing currency, support_contact, notification_email, business_hours",
      "channel: not connected",
    ]);
    // Not through the loader, which would refuse it: straight into the table.
    await administrator.query(
      `INSERT INTO policies (tenant_id, title, title_key, body)
       VALUES ($1, 't' || chr(27) || '[2Jt', 't', 'a' || chr(27) || '[2Jb')`,
      [tenantId],
    );
    await administrator.query(
      `INSERT INTO services (tenant_id, name, name_key, description, price_minor)
       VALUES ($1, 'n' || chr(27) || '[2Jn', 'n', 'd' || chr(27) || '[2Jd', 1)`,
      [tenantId],
    );
    await administrator.query(
      "UPDATE tenants SET currency = 'SAR', support_contact = 'c' || chr(27) || '[2Jc' WHERE id = $1",
      [tenantId],
    );
    lines = [];
    await ops("profile", "show", "--tenant", tenantId, "--as", "Zeeshan");
    expect(lines.join("\n")).not.toContain(String.fromCharCode(27));
    // Written out as the six characters of its code, not sent to the terminal.
    for (const letter of ["a", "t", "n", "d", "c"]) {
      expect(lines.join("\n")).toContain(
        `${letter}${String.fromCharCode(92)}u001b[2J${letter === "a" ? "b" : letter}`,
      );
    }
  });

  test("the usage text names both commands and says what the file is", () => {
    expect(USAGE).toContain("ops profile load --tenant");
    expect(USAGE).toContain("ops profile show --tenant");
    expect(USAGE).toContain("it does not name is deleted, and both lists must be written");
    expect(USAGE).toContain("PSA_DB_APP_URL");
  });
});

describe("an owner's invitation (US-D10, 1; M4 unit U3)", () => {
  const OWNER = "noor@example.com";
  beforeEach(async () => {
    await added();
  });
  const users = async () =>
    (
      await administrator.query(
        "SELECT tenant_id, email, role, password_hash FROM users ORDER BY created_at, id",
      )
    ).rows;
  const invitationJobs = async () =>
    (await administrator.query("SELECT type, tenant_id, payload FROM jobs ORDER BY id")).rows;
  const tokens = async () =>
    (
      await administrator.query(
        "SELECT id, kind, token_hash FROM auth_tokens ORDER BY created_at, id",
      )
    ).rows;

  test("tenant create with an owner's address: the owner, the invitation with no token and its job; the address is not recorded", async () => {
    await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan");
    const tenants = await administrator.query<{ id: string }>("SELECT id FROM tenants");
    const id = tenants.rows[0]?.id as string;
    expect(lines).toEqual([`tenant created: ${id}`, "owner invited: the worker sends the link"]);
    expect(await users()).toEqual([
      { tenant_id: id, email: OWNER, role: "owner", password_hash: null },
    ]);
    const made = await tokens();
    expect(made).toEqual([
      { id: expect.stringMatching(UUID), kind: "invitation", token_hash: null },
    ]);
    expect(await invitationJobs()).toEqual([
      { type: "invitation-email", tenant_id: id, payload: { tokenId: made[0]?.id } },
    ]);
    const rows = await added();
    const settings = { pack: "booking", timeZone: "Asia/Riyadh", language: "ar", owner: "invited" };
    expect(rows.map((row) => [row.phase, row.arguments, row.outcome, row.subject_id])).toEqual([
      ["started", settings, null, null],
      ["finished", settings, "ok", id],
    ]);
    expect(JSON.stringify(rows)).not.toContain("noor");
  });

  test("tenant create without an owner's address invites nobody and does not ask for the tenant's role", async () => {
    await run(
      cross,
      [...CREATE, "--as", "Zeeshan"],
      output,
      () => {
        throw new Error("the application's role was asked for");
      },
      readFile,
    );
    expect(await users()).toEqual([]);
    expect(await invitationJobs()).toEqual([]);
  });

  test("tenant create with an address that another tenant holds: the tenant stays, the operator is told its identifier, and the record says why", async () => {
    await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan");
    await added();
    lines = [];
    // The first owner has accepted: since migration 0026 only an address with an account elsewhere is refused.
    await administrator.query("UPDATE users SET password_hash = $1", [
      "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5",
    ]);
    const failed = await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan").catch(
      (error: unknown) => error as { code: string; message: string },
    );
    const tenants = await administrator.query<{ id: string }>(
      "SELECT id FROM tenants ORDER BY created_at",
    );
    expect(tenants.rows).toHaveLength(2);
    expect(failed).toMatchObject({
      code: "owner-address-taken",
      subjectId: tenants.rows[1]?.id,
      message: `ops: the tenant was created (${tenants.rows[1]?.id}), but its owner was not invited: that address is a user of another tenant; an address signs in to one tenant. Do not create the tenant again: invite an owner to it with ops owner invite`,
    });
    expect(lines).toEqual([]);
    expect((await users()).map((user) => user.tenant_id)).toEqual([tenants.rows[0]?.id]);
    expect((await added()).map((row) => [row.phase, row.outcome, row.subject_id])).toEqual([
      ["started", null, null],
      // The record names the tenant the command made, though it failed.
      ["finished", "owner-address-taken", tenants.rows[1]?.id],
    ]);
    // And the owner can then be invited by another address.
    await ops(
      "owner",
      "invite",
      "--tenant",
      tenants.rows[1]?.id as string,
      "--owner-email",
      "sara@example.com",
      "--as",
      "Zeeshan",
    );
    expect(lines).toEqual(["owner invited: the worker sends the link"]);
  });

  test("V19: owner invite for an address that has an account with another tenant is refused by code and message, with no user and no job written; an address another tenant has only invited is invited", async () => {
    await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan");
    await ops(...CREATE, "--as", "Zeeshan");
    const tenants = await administrator.query<{ id: string }>(
      "SELECT id FROM tenants ORDER BY created_at",
    );
    const second = tenants.rows[1]?.id as string;
    const invite = (email: string) =>
      ops("owner", "invite", "--tenant", second, "--owner-email", email, "--as", "Zeeshan");
    await administrator.query("TRUNCATE jobs");

    // Only invited elsewhere: invited here too.
    lines = [];
    await invite(OWNER);
    expect(lines).toEqual(["owner invited: the worker sends the link"]);
    expect((await users()).map((user) => user.tenant_id).sort()).toEqual(
      tenants.rows.map((row) => row.id).sort(),
    );

    // That invitation is taken away again, and the first tenant's owner accepts theirs.
    await administrator.query(
      "ALTER TABLE auth_tokens DISABLE TRIGGER USER; DELETE FROM auth_tokens; ALTER TABLE auth_tokens ENABLE TRIGGER USER",
    );
    await administrator.query("DELETE FROM users WHERE tenant_id = $1", [second]);
    await administrator.query("UPDATE users SET password_hash = $1", [
      "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5",
    ]);
    await administrator.query("TRUNCATE jobs");
    lines = [];
    await expect(invite(OWNER)).rejects.toMatchObject({
      code: "owner-address-taken",
      message:
        "ops: the owner was not invited: that address is a user of another tenant; an address signs in to one tenant",
    });
    expect(lines).toEqual([]);
    expect((await users()).map((user) => user.tenant_id)).toEqual([tenants.rows[0]?.id]);
    expect((await administrator.query("SELECT 1 FROM jobs")).rowCount).toBe(0);
  });

  test("tenant create with an owner's address, when the invitation fails for a reason of the database: the tenant is still named, to the operator and in the record", async () => {
    await administrator.query("ALTER TABLE users ADD CONSTRAINT no_owner CHECK (role <> 'owner')");
    const failed = await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan")
      .catch((error: unknown) => error as { code: string; message: string })
      .finally(() => administrator.query("ALTER TABLE users DROP CONSTRAINT no_owner"));
    const tenants = await administrator.query<{ id: string }>("SELECT id FROM tenants");
    expect(tenants.rows).toHaveLength(1);
    const id = tenants.rows[0]?.id as string;
    expect(failed).toMatchObject({
      code: "23514",
      subjectId: id,
      message: `ops: the tenant was created (${id}), but its owner was not invited: the invitation failed (23514). Do not create the tenant again: invite an owner to it with ops owner invite`,
    });
    expect((await added()).map((row) => [row.phase, row.outcome, row.subject_id])).toEqual([
      ["started", null, null],
      ["finished", "23514", id],
    ]);
  });

  test("tenant create with an owner's address and no way to the tenant's role: nothing is made and nothing recorded", async () => {
    await expect(
      run(
        cross,
        [...CREATE, "--owner-email", OWNER, "--as", "Zeeshan"],
        output,
        () => {
          throw new Error("ops: PSA_DB_APP_URL is not set, and this command needs it");
        },
        readFile,
      ),
    ).rejects.toThrow("PSA_DB_APP_URL is not set");
    expect((await administrator.query("SELECT 1 FROM tenants")).rows).toEqual([]);
    expect(await added()).toEqual([]);
  });

  test("owner invite: again before the link is used, the earlier invitation is replaced; recorded by the tenant", async () => {
    await ops(...CREATE, "--as", "Zeeshan");
    const id = lines[0]?.replace("tenant created: ", "") as string;
    await added();
    lines = [];
    await ops("owner", "invite", "--tenant", id, "--owner-email", OWNER, "--as", "Zeeshan");
    const first = await tokens();
    await ops("owner", "invite", "--tenant", id, "--owner-email", OWNER, "--as", "Zeeshan");
    expect(lines).toEqual([
      "owner invited: the worker sends the link",
      "owner invited again: the worker sends a new link, and the earlier one no longer works",
    ]);
    const second = await tokens();
    expect(second).toHaveLength(1);
    expect(second[0]?.id).not.toBe(first[0]?.id);
    expect(await users()).toHaveLength(1);
    const rows = await added();
    expect(rows.map((row) => [row.command, row.arguments, row.outcome, row.subject_id])).toEqual([
      ["owner invite", { tenant: id }, null, null],
      ["owner invite", { tenant: id }, "ok", id],
      ["owner invite", { tenant: id }, null, null],
      ["owner invite", { tenant: id }, "ok", id],
    ]);
    expect(JSON.stringify(rows)).not.toContain("noor");
  });

  test("owner invite: an owner who has a password, and a tenant that does not exist, are refused with a code and nothing is written", async () => {
    await ops(...CREATE, "--owner-email", OWNER, "--as", "Zeeshan");
    const id = lines[0]?.replace("tenant created: ", "") as string;
    await administrator.query(
      "UPDATE users SET password_hash = '$scrypt$ln=16,r=8,p=2$c2FsdA$aGFzaA'",
    );
    await administrator.query("TRUNCATE jobs");
    await expect(
      ops("owner", "invite", "--tenant", id, "--owner-email", OWNER, "--as", "Zeeshan"),
    ).rejects.toMatchObject({
      code: "owner-has-account",
      message:
        "ops: the owner was not invited: that address has an account in this tenant already; they can sign in",
    });
    await expect(
      ops(
        "owner",
        "invite",
        "--tenant",
        "00000000-0000-4000-8000-000000000000",
        "--owner-email",
        "sara@example.com",
        "--as",
        "Zeeshan",
      ),
    ).rejects.toMatchObject({
      code: "owner-no-tenant",
      message: "ops: the owner was not invited: there is no such tenant",
    });
    expect(await invitationJobs()).toEqual([]);
    expect(await users()).toHaveLength(1);
  });

  test.each([
    ["Noor@example.com"],
    ["noor@example"],
    ["noor@example.com,sara@example.com"],
    ["Noor <noor@example.com>"],
    [" "],
  ])(
    "an address that is not one is refused before anything is recorded, and is not repeated: %j",
    async (address) => {
      for (const argv of [
        [...CREATE, "--owner-email", address, "--as", "Zeeshan"],
        [
          "owner",
          "invite",
          "--tenant",
          "00000000-0000-4000-8000-000000000000",
          "--owner-email",
          address,
          "--as",
          "Zeeshan",
        ],
      ]) {
        const refused = await ops(...argv).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(UsageError);
        if (address.trim() !== "") {
          expect((refused as Error).message).not.toContain(address);
        }
      }
      expect(await added()).toEqual([]);
      expect((await administrator.query("SELECT 1 FROM tenants")).rows).toEqual([]);
    },
  );

  test("owner invite needs a tenant's identifier and an address, and takes no other option", async () => {
    for (const argv of [
      ["owner", "invite", "--owner-email", OWNER, "--as", "Zeeshan"],
      ["owner", "invite", "--tenant", "x", "--owner-email", OWNER, "--as", "Zeeshan"],
      ["owner", "invite", "--tenant", "00000000-0000-4000-8000-000000000000", "--as", "Zeeshan"],
      [
        "owner",
        "invite",
        "--tenant",
        "00000000-0000-4000-8000-000000000000",
        "--owner-email",
        OWNER,
        "--name",
        "x",
        "--as",
        "Zeeshan",
      ],
    ]) {
      await expect(ops(...argv)).rejects.toBeInstanceOf(UsageError);
    }
    expect(await added()).toEqual([]);
  });
});
