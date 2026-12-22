// The scan (M4 unit U9; design note docs/design/notes/m4-u9-channel-credentials.md,
// case E22; rule K14: "no answer of any route, no log line, no audit row,
// no job and no error holds the token or its encrypted form").
//
// One run through the three programs' own code, in this process: an owner
// enters credentials and checks them at the API, the channel rejects some,
// the worker sends with a tenant's token and is refused, the notice is
// handled, the operator connects a number. Everything any of them wrote,
// answered, recorded or queued is then searched for every token used, in
// the forms a token could travel in, and for the ciphertext of every
// value that was stored. A control plants a token and sees it found.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApi } from "../apps/api/src/app.ts";
import { CSRF_HEADER } from "../apps/api/src/guard.ts";
import { scryptHasher } from "../apps/api/src/password.ts";
import { type ConnectingHandle, run as ops } from "../apps/ops/src/commands.ts";
import { emailHandlers } from "../apps/worker/src/email.ts";
import { createHandlers } from "../apps/worker/src/handlers.ts";
import { traceRecorder } from "../apps/worker/src/traces.ts";
import { REPLY_PROMPT, type TurnModel } from "../apps/worker/src/turn.ts";
import { bounded, loadPrompt, standInEcho } from "../packages/ai/src/index.ts";
import type { Channel } from "../packages/channel/src/index.ts";
import { TOKEN_REJECTED } from "../packages/channel/src/index.ts";
import { createMockChannel, MOCK_ACCESS_TOKEN } from "../packages/channel-mock/src/index.ts";
import {
  BATCH_MAX_MS,
  type LogEntry,
  logLine,
  readProfileFile,
} from "../packages/core/src/index.ts";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  closeDatabase,
  type Database,
  openDatabase,
  readCredentialKeys,
  replaceProfile,
  storeInbound,
  workOnce,
} from "../packages/db/src/index.ts";
import {
  createTestDatabase,
  poolOf,
  type SeededTenant,
  seedTenant,
  type TestDatabase,
} from "../packages/db/test/harness.ts";
import { memorySender } from "../packages/email/src/index.ts";

const ORIGIN = "https://dashboard.example.com";
const PASSWORD = "correct horse local-only";
const NUMBER = "100000000000031";
const OPS_NUMBER = "100000000000032";
/**
 * The tokens of the run. Each has characters that are written otherwise
 * in a URL (`|`, `~`, `=`), so that its percent-encoded form differs from
 * it, and each is long enough to have a hint.
 */
const TOKENS = {
  entered: `local-only|entered~=${"a".repeat(30)}AAAA`,
  refusedOnEntering: `local-only|refused~=${"b".repeat(30)}BBBB`,
  revoked: `local-only|revoked~=${"c".repeat(30)}CCCC`,
  sending: `local-only|sending~=${"d".repeat(30)}DDDD`,
  operator: `local-only|operator~=${"e".repeat(30)}EEEE`,
  operatorRefused: `local-only|oprefused~=${"f".repeat(30)}FFFF`,
} as const;
const keys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "scan:local-only-credential-key-of-the-scan-00000",
});

/** Every form a token could be written in. The hint, its last four characters, is not one: it is shown on purpose (K14). */
function formsOf(token: string): string[] {
  const bytes = Buffer.from(token, "utf8");
  return [
    token,
    token.slice(0, 20),
    token.slice(8, 36),
    `Bearer ${token}`,
    bytes.toString("base64"),
    bytes.toString("base64").replace(/=+$/, ""),
    bytes.toString("base64url"),
    bytes.toString("hex"),
    encodeURIComponent(token),
    encodeURIComponent(token).toLowerCase(),
    JSON.stringify(token).slice(1, -1),
  ];
}

/** What was found of any of these in a text: the needles' positions in the list, never the needles. */
function found(text: string, needles: readonly string[]): number[] {
  return needles.flatMap((needle, index) => (text.includes(needle) ? [index] : []));
}

let database: TestDatabase;
let app: Database;
let cross: Database;
let administrator: Awaited<ReturnType<TestDatabase["administrator"]>>;
let api: Awaited<ReturnType<typeof buildApi>>;
let tenant: SeededTenant;
let other: SeededTenant;

/** The tokens the stand-in for the channel accepts at this moment. */
const good = new Set<string>();
/** Everything the three programs wrote or answered, each piece named for a failure's message. */
const written: { where: string; text: string }[] = [];
/** The stored value of every store, as the database held it. */
const sealed = new Set<string>();

const PROMPTS = fileURLToPath(new URL("../prompts/", import.meta.url));

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  // This folder has no dependency of its own: the pools are the database package's.
  app = openDatabase(APP_ROLE, database.url(APP_ROLE), { max: 6 });
  cross = openDatabase(CROSS_ROLE, database.url(CROSS_ROLE), { max: 6 });
  const appPool = poolOf(app);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  tenant = await seedTenant(seeding, appPool, "a", "+15550100");
  other = await seedTenant(seeding, appPool, "b", "+15550101");
  // The channel's identifiers as a real one gives them: digits.
  await administrator.query(
    "UPDATE channel_accounts SET receiving_number_id = $2 WHERE tenant_id = $1",
    [tenant.tenantId, NUMBER],
  );
  const profile = readProfileFile(
    readFileSync(
      fileURLToPath(new URL("../packages/core/fixtures/profile.salon.en.json", import.meta.url)),
    ),
  );
  if (!profile.ok) {
    throw new Error("the profile fixture does not load");
  }
  await replaceProfile(app, tenant.tenantId, profile.profile, { operator: "test" });
  const hasher = scryptHasher({ ln: 4, r: 8, p: 1 });
  await administrator.query("UPDATE users SET password_hash = $1", [await hasher.hash(PASSWORD)]);
  api = await buildApi({
    channel: channel(),
    registration: () => undefined,
    app,
    cross,
    authCross: cross,
    sessionCross: cross,
    dashboardOrigin: ORIGIN,
    hasher,
    trustedProxies: false,
    credentialKeys: keys,
    log: (entry: LogEntry) => {
      written.push({ where: "the API's log", text: logLine({ service: "api", ...entry }) });
    },
    report: (event, code) => {
      written.push({ where: "the API's report", text: `${event} ${code}` });
    },
  });
  await api.ready();
}, 30_000);

afterAll(async () => {
  await api.close();
  await closeDatabase(app);
  await closeDatabase(cross);
  await database.drop();
});

/** A channel that accepts the tokens in `good` and refuses every other for the token, as the real one's 401. */
function channel(): Channel {
  const inner = createMockChannel();
  return {
    ...inner,
    checkCredentials: async (from) =>
      good.has(from.accessToken) ? { result: "ok" } : { result: "rejected", code: TOKEN_REJECTED },
    sendText: (from, to, body) =>
      inner.sendText(
        { ...from, accessToken: good.has(from.accessToken) ? MOCK_ACCESS_TOKEN : "refused" },
        to,
        body,
      ),
  };
}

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
/** A call to one of the channel's routes; its answer, body and headers, is kept for the search. */
async function call(as: Signed, method: "GET" | "PUT" | "POST", path: string, body?: unknown) {
  const sent = await api.inject({
    method,
    url: `/api/v1/tenant/${path}`,
    headers: {
      cookie: as.cookie,
      ...(method === "GET" ? {} : { origin: ORIGIN, [CSRF_HEADER]: as.csrf }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
  written.push({
    where: `the API's answer to ${method} ${path} (${sent.statusCode})`,
    text: `${sent.body}\n${JSON.stringify(sent.headers)}`,
  });
  return { status: sent.statusCode, body: JSON.parse(sent.body || "null") };
}
const entering = (token: string, numberId = NUMBER) => ({
  phone_number_id: numberId,
  business_account_id: "200000000000001",
  access_token: token,
});
/** Keeps the jobs that wait at this moment: a job that was run is no longer a row. */
let jobsKept = 0;
async function keepJobs(): Promise<void> {
  const rows = await administrator.query("SELECT * FROM jobs");
  for (const row of rows.rows) {
    jobsKept += 1;
    written.push({ where: "a job as it waited", text: JSON.stringify(row) });
  }
}
/** Keeps the stored value of the tenants' accounts as they now are. */
async function keepSealed(): Promise<void> {
  const rows = await administrator.query<{ credentials_encrypted: string | null }>(
    "SELECT credentials_encrypted FROM channel_accounts",
  );
  for (const row of rows.rows) {
    if (row.credentials_encrypted !== null) {
      sealed.add(row.credentials_encrypted);
    }
  }
}

/** The worker's handlers, with everything they report or send kept. */
function worker() {
  const sender = memorySender();
  const model: TurnModel = {
    client: bounded(standInEcho(), { record: traceRecorder(app) }),
    prompt: loadPrompt(PROMPTS, REPLY_PROMPT.name, REPLY_PROMPT.version),
    fragments: {},
    canary: "scancanary0000000000",
    packs: { "faq-only": { name: "faq-only" } },
  };
  const handlers = {
    ...createHandlers({
      deliveryWaitMs: 0,
      app,
      cross,
      channels: { mock: channel() },
      keys,
      report: (event, code) => {
        written.push({ where: "the worker's report", text: `${event} ${code}` });
      },
      model,
    }),
    ...emailHandlers({
      app,
      cross,
      sender,
      operatorAddress: "operator@example.com",
      dashboardUrl: ORIGIN,
    }),
  };
  return {
    sender,
    /** Runs every job that is due, some way ahead of now so that a wait between tries is over. */
    async work(): Promise<void> {
      for (let runs = 0; runs < 60; runs += 1) {
        // Before each run: a notice queued by the run before is seen while it waits.
        await keepJobs();
        const outcome = await workOnce(cross, handlers, {
          clock: () => new Date(Date.now() + 120_000),
        });
        if (outcome === undefined) {
          return;
        }
        written.push({ where: "the worker's job outcome", text: JSON.stringify(outcome) });
      }
    },
  };
}
let serial = 0;
async function arrives(body: string): Promise<void> {
  serial += 1;
  await storeInbound(
    app,
    tenant.tenantId,
    NUMBER,
    [
      {
        channelMessageId: `wamid.SCAN${serial}`,
        phone: `+155501${40 + serial}`,
        userId: null,
        kind: "text",
        body,
        sentAt: new Date(),
      },
    ],
    [],
    new Date(Date.now() - BATCH_MAX_MS - 1_000),
  );
}

/** Every table a token must not be in, row by row as JSON. `channel_accounts` without the stored value itself, which is where it belongs. */
async function tables(): Promise<{ where: string; text: string }[]> {
  const rows: { where: string; text: string }[] = [];
  for (const [where, sql] of [
    ["audit_log", "SELECT * FROM audit_log"],
    ["jobs", "SELECT * FROM jobs"],
    ["operator_log", "SELECT * FROM operator_log"],
    ["messages", "SELECT * FROM messages"],
    ["ai_traces", "SELECT * FROM ai_traces"],
    [
      "channel_accounts but its stored value",
      `SELECT id, tenant_id, channel, receiving_number_id, business_account_id, credentials_id,
              verified_at, last_check_at, last_check_result, indeterminate_run
       FROM channel_accounts`,
    ],
    ["channel_check_counts", "SELECT * FROM channel_check_counts"],
  ] as const) {
    const found = await administrator.query(sql);
    for (const row of found.rows) {
      rows.push({ where: `a row of ${where}`, text: JSON.stringify(row) });
    }
    // A table the run left empty would be searched for nothing. (A job that ran is gone: `keepJobs` kept them as they waited.)
    if (where !== "ai_traces" && where !== "jobs") {
      expect(found.rowCount, where).toBeGreaterThan(0);
    }
  }
  return rows;
}

describe("E22: the scan", () => {
  test("across a run that enters, checks, is rejected, sends and is refused, nothing written, answered, recorded or queued holds a token in any form, or the ciphertext of a stored value; a planted token is found", async () => {
    const owner = await signIn("owner-a@example.com");
    const stranger = await signIn("owner-b@example.com");

    // 1. Entering: a token the channel accepts, then one it rejects, then a body it never sees.
    good.add(TOKENS.entered);
    expect((await call(owner, "PUT", "channel", entering(TOKENS.entered))).status).toBe(200);
    await keepSealed();
    expect((await call(owner, "GET", "channel")).body.token_hint).toBe("AAAA");
    expect(
      (await call(owner, "PUT", "channel", entering(TOKENS.refusedOnEntering))).body.code,
    ).toBe("credentials-rejected");
    expect(
      (await call(owner, "PUT", "channel", { ...entering(`${TOKENS.refusedOnEntering} x`) }))
        .status,
    ).toBe(422);
    // Another tenant enters the number this one holds, with a token the channel accepts: held.
    good.add(TOKENS.refusedOnEntering);
    expect(
      (await call(stranger, "PUT", "channel", entering(TOKENS.refusedOnEntering))).body.code,
    ).toBe("number-held");
    good.delete(TOKENS.refusedOnEntering);
    await keepJobs();

    // 2. A check that is good; then the token is revoked and a check finds it rejected.
    expect((await call(owner, "POST", "channel/check")).body.last_check_result).toBe("ok");
    good.add(TOKENS.revoked);
    expect((await call(owner, "PUT", "channel", entering(TOKENS.revoked))).status).toBe(200);
    await keepSealed();
    good.delete(TOKENS.revoked);
    expect((await call(owner, "POST", "channel/check")).body).toMatchObject({
      verified: false,
      last_check_result: "rejected",
    });
    await keepJobs();

    // 3. Sending: with a good token a customer is answered; revoked, the send is refused and the account unverified.
    const { sender, work } = worker();
    good.add(TOKENS.sending);
    expect((await call(owner, "PUT", "channel", entering(TOKENS.sending))).status).toBe(200);
    await keepSealed();
    await arrives("Are you open on Friday?");
    await keepJobs();
    await work();
    good.delete(TOKENS.sending);
    await arrives("And on Saturday?");
    await keepJobs();
    await work();
    await keepJobs();
    const sent = await administrator.query<{ status: string; error_code: string | null }>(
      "SELECT status, error_code FROM messages WHERE direction = 'outbound' AND body LIKE 'Echo:%' ORDER BY created_at, id",
    );
    expect(sent.rows).toEqual([
      { status: "sent", error_code: null },
      { status: "failed", error_code: "token-rejected" },
    ]);
    expect((await call(owner, "GET", "channel")).body).toMatchObject({ verified: false });
    expect((await call(owner, "GET", "")).status).toBe(404);
    // The notices were handled: the operator's alerts went, each with its own words.
    const subjects = sender.sent.map((email) => email.subject);
    expect(subjects).toContain("Operator alert: a tenant entered a number another tenant holds");
    expect(subjects).toContain("Operator alert: the channel refused a tenant's credentials");
    expect(subjects).toContain("The assistant cannot send or receive for Tenant a");
    for (const email of sender.sent) {
      written.push({ where: "an email the worker sent", text: JSON.stringify(email) });
    }

    // 4. The operator's command: connected with a good token, then refused with another.
    const lines: string[] = [];
    const connecting = (variable: string): ReturnType<ConnectingHandle> => ({
      keys,
      token: variable === "PSA_GOOD" ? TOKENS.operator : TOKENS.operatorRefused,
      check: (from) => channel().checkCredentials(from),
    });
    const connect = (variable: string) =>
      ops(
        cross,
        [
          "channel",
          "connect",
          "--tenant",
          other.tenantId,
          "--channel",
          "whatsapp",
          "--number-id",
          OPS_NUMBER,
          "--business-account-id",
          "200000000000002",
          "--token-env",
          variable,
          "--as",
          "Zeeshan",
        ],
        { out: (line) => lines.push(line) },
        () => app,
        () => {
          throw new Error("no file");
        },
        connecting,
      );
    good.add(TOKENS.operator);
    await connect("PSA_GOOD");
    await keepSealed();
    const refused = (await connect("PSA_OTHER").catch((error: unknown) => error)) as Error & {
      code?: string;
    };
    expect(refused.code).toBe("credentials-rejected");
    written.push(
      { where: "what the operator's command printed", text: lines.join("\n") },
      {
        where: "the error the operator's command ended with",
        text: `${refused.message} ${refused.stack}`,
      },
    );

    // What is searched, and for what.
    const everything = [...written, ...(await tables())];
    const tokens = Object.values(TOKENS);
    const needles = [
      ...tokens.flatMap(formsOf),
      // The whole stored value, and its ciphertext alone: the part after the last dot.
      ...[...sealed].flatMap((value) => [value, value.slice(value.lastIndexOf(".") + 1)]),
    ];
    expect(sealed.size).toBe(4);
    expect(jobsKept).toBeGreaterThan(3);
    expect(everything.length).toBeGreaterThan(40);
    const holding = everything
      .map((piece) => ({ where: piece.where, found: found(piece.text, needles) }))
      .filter((piece) => piece.found.length > 0);
    expect(holding).toEqual([]);

    // The control: the same search finds a token planted in a log line, in each form, and a stored value planted in a job.
    for (const [index, form] of formsOf(TOKENS.sending).entries()) {
      const planted = logLine({ service: "worker", level: "error", event: "send-failed" }).replace(
        '"send-failed"',
        JSON.stringify(`send-failed ${form}`),
      );
      expect(found(planted, needles), `form ${index}`).not.toEqual([]);
    }
    const value = [...sealed][0] as string;
    expect(
      found(
        JSON.stringify({ payload: { note: value.slice(value.lastIndexOf(".") + 1) } }),
        needles,
      ),
    ).not.toEqual([]);
    // And what the run legitimately shows of a token, its last four characters, is not what the search looks for.
    expect(found("AAAA BBBB CCCC DDDD EEEE FFFF", needles)).toEqual([]);
  }, 60_000);
});
