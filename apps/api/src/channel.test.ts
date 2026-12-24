// A tenant's channel credentials at the API (M4 unit U9; design note
// docs/design/notes/m4-u9-channel-credentials.md, cases E7 to E14 and
// E16 as far as the API goes), against a real database, through the
// server as `main.ts` builds it, with the channel that calls nothing.

import type { Channel, CredentialCheck } from "@polyglot-sales-agent/channel";
import { createMockChannel, type MockChannel } from "@polyglot-sales-agent/channel-mock";
import { CHANNEL_CHECKS_PER_HOUR, type LogEntry, logLine } from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type Database,
  readCredentialKeys,
  readCredentials,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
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
const TOKEN = `local-only-token-${"a".repeat(30)}wxyz`;
const OTHER_TOKEN = `local-only-other-${"b".repeat(30)}7890`;
const keys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "k1:local-only-credential-secret-0000000001",
});
/** The numbers' identifiers as a real channel gives them: digits. The seeded ones are replaced before each test. */
const A_NUMBER = "100000000000001";
const B_NUMBER = "400000000000001";
const OK: CredentialCheck = { result: "ok" };
const REJECTED: CredentialCheck = { result: "rejected", code: "token-rejected" };
const INDETERMINATE: CredentialCheck = { result: "indeterminate", code: "timeout" };

let database: TestDatabase;
let appPool: pg.Pool;
let crossPool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let api: FastifyInstance;
/** The same database, in a process that was given another list of keys. */
let otherApi: FastifyInstance;
/** The same database and the same keys: a second process of the one deployment. */
let twinApi: FastifyInstance;
let mock: MockChannel;
/** Set by a test: the next check waits for it before it answers. */
let hold: Promise<void> | undefined;
let a: SeededTenant;
let b: SeededTenant;
let bare: string;
/** Every body the API answered with in a test, and every line it logged, to be searched for a token. */
let answered: string[];
let logged: string[];
/** Set by a test: the next check throws this. */
let thrown: Error | undefined;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 6 });
  app = adopt(APP_ROLE, appPool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, appPool, "a", "+15550100");
  b = await seedTenant(seeding, appPool, "b", "+15550101");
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
  mock = createMockChannel();
  const channel: Channel = {
    ...mock,
    checkCredentials: async (from) => {
      const waiting = hold;
      hold = undefined;
      await waiting;
      if (thrown !== undefined) {
        const error = thrown;
        thrown = undefined;
        throw error;
      }
      return mock.checkCredentials(from);
    },
  };
  const options = {
    channel,
    registration: () => undefined,
    app,
    cross,
    authCross: cross,
    sessionCross: cross,
    dashboardOrigin: ORIGIN,
    hasher,
    trustedProxies: false as const,
    log: (entry: LogEntry) => {
      logged.push(logLine({ service: "api", ...entry }));
    },
  };
  api = await buildApi({ ...options, credentialKeys: keys });
  otherApi = await buildApi({
    ...options,
    credentialKeys: readCredentialKeys({
      [CREDENTIAL_KEYS_SETTING]: "k9:local-only-credential-secret-0000000009",
    }),
  });
  twinApi = await buildApi({ ...options, credentialKeys: keys });
  await api.ready();
  await otherApi.ready();
  await twinApi.ready();
}, 30_000);

afterAll(async () => {
  await api.close();
  await otherApi.close();
  await twinApi.close();
  await appPool.end();
  await crossPool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE source_limits, sign_in_state, user_sessions, jobs");
  await administrator.query("DELETE FROM audit_log");
  await administrator.query("DELETE FROM channel_check_counts");
  await administrator.query("DELETE FROM channel_accounts WHERE tenant_id = $1", [bare]);
  await administrator.query(
    `UPDATE channel_accounts
     SET business_account_id = NULL, credentials_encrypted = NULL, credentials_id = NULL,
         token_hint = NULL, verified_at = NULL, last_check_at = NULL, last_check_result = NULL,
         indeterminate_run = 0,
         receiving_number_id = CASE WHEN tenant_id = $1 THEN $2 ELSE $3 END
     WHERE tenant_id IN ($1, $4)`,
    [a.tenantId, A_NUMBER, B_NUMBER, b.tenantId],
  );
  (mock.checks as unknown[]).length = 0;
  hold = undefined;
  thrown = undefined;
  answered = [];
  logged = [];
});

interface Signed {
  readonly cookie: string;
  readonly csrf: string;
}
async function signIn(email: string, on: FastifyInstance = api): Promise<Signed> {
  const sent = await on.inject({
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
async function call(
  as: Signed | undefined,
  method: "GET" | "PUT" | "POST",
  path: string,
  body?: unknown,
  on: FastifyInstance = api,
) {
  const sent = await on.inject({
    method,
    url: `/api/v1/tenant/${path}`,
    headers: {
      ...(as === undefined ? {} : { cookie: as.cookie }),
      ...(method === "GET" ? {} : { origin: ORIGIN }),
      ...(method === "GET" || as === undefined ? {} : { [CSRF_HEADER]: as.csrf }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
  answered.push(sent.body, JSON.stringify(sent.headers));
  return { status: sent.statusCode, body: JSON.parse(sent.body || "null"), headers: sent.headers };
}
const entering = (numberId: string, token = TOKEN) => ({
  phone_number_id: numberId,
  business_account_id: "200000000000001",
  access_token: token,
});
/** Enters credentials the channel accepts. */
async function enter(as: Signed, numberId: string, token = TOKEN) {
  mock.answerNextCheck(OK);
  return call(as, "PUT", "channel", entering(numberId, token));
}
const account = async (tenantId: string) =>
  (await administrator.query("SELECT * FROM channel_accounts WHERE tenant_id = $1", [tenantId]))
    .rows[0];
const audit = async () =>
  (
    await administrator.query(
      `SELECT tenant_id, action, actor_user_id, details FROM audit_log
       WHERE action LIKE 'channel.%' ORDER BY created_at, id`,
    )
  ).rows;
const notices = async () =>
  (
    await administrator.query(
      "SELECT type, tenant_id FROM jobs WHERE type LIKE 'channel-%' AND type <> 'channel-check'",
    )
  ).rows;
const userId = async (email: string) =>
  (await administrator.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]))
    .rows[0]?.id;
/** No answer of a test held a token, its start, or a stored value. */
function nothingOfAToken() {
  const all = [...answered, ...logged].join("\n");
  // The requests of the test were logged: the search is of something.
  expect(logged.length).toBeGreaterThan(0);
  for (const secret of [
    TOKEN,
    OTHER_TOKEN,
    TOKEN.slice(0, 16),
    OTHER_TOKEN.slice(0, 16),
    "v1.k1.",
  ]) {
    expect(all).not.toContain(secret);
  }
}

describe("reading the status (K14)", () => {
  test("an agent reads it; a tenant with no number is not connected; a bare account is connected and not verified; nobody without a session", async () => {
    const agent = await signIn("agent-a@example.com");
    expect(await call(agent, "GET", "channel")).toMatchObject({
      status: 200,
      body: {
        connected: true,
        phone_number_id: A_NUMBER,
        business_account_id: null,
        verified: false,
        token_hint: null,
        last_checked_at: null,
        last_check_result: null,
      },
    });
    expect((await call(await signIn("owner-bare@example.com"), "GET", "channel")).body).toEqual({
      connected: false,
    });
    expect((await call(undefined, "GET", "channel")).status).toBe(401);
  });
});

describe("entering credentials (K10, K11)", () => {
  test("E7: good credentials are checked with the channel, stored encrypted and verified; the answer is the status with the last four; the audit row names the owner and the number", async () => {
    const owner = await signIn("owner-a@example.com");
    const entered = await enter(owner, A_NUMBER);
    expect(entered.status).toBe(200);
    expect(entered.body).toEqual({
      connected: true,
      phone_number_id: A_NUMBER,
      business_account_id: "200000000000001",
      verified: true,
      token_hint: "wxyz",
      last_checked_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      last_check_result: "ok",
    });
    expect(mock.checks).toEqual([{ receivingNumberId: A_NUMBER, accessToken: TOKEN }]);
    const row = await account(a.tenantId);
    expect(JSON.stringify(row)).not.toContain(TOKEN.slice(0, 16));
    expect((await readCredentials(app, keys, a.tenantId))?.token).toEqual({
      ok: true,
      token: TOKEN,
    });
    expect(await audit()).toEqual([
      {
        tenant_id: a.tenantId,
        action: "channel.credentials-set",
        actor_user_id: await userId("owner-a@example.com"),
        details: { numberId: A_NUMBER, numberChanged: false },
      },
    ]);
    // What an agent then reads is the same.
    expect((await call(await signIn("agent-a@example.com"), "GET", "channel")).body).toEqual(
      entered.body,
    );
    nothingOfAToken();
  });

  test("E7: a tenant with no account gets one for the deployment's channel; a token of 39 characters has no hint", async () => {
    const owner = await signIn("owner-bare@example.com");
    const short = "local-only-token-of-39-characters-xxxxx";
    expect(short).toHaveLength(39);
    const entered = await enter(owner, "300000000000001", short);
    expect(entered).toMatchObject({
      status: 200,
      body: {
        connected: true,
        phone_number_id: "300000000000001",
        verified: true,
        token_hint: null,
      },
    });
    expect(await account(bare)).toMatchObject({ channel: "mock" });
  });

  test("E8, E9: credentials the channel rejects are 409 `credentials-rejected`; a channel that cannot be asked is 409 `channel-unavailable`; neither stores anything, and what was stored before is as it was", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    const before = await account(a.tenantId);
    await administrator.query("DELETE FROM audit_log");

    mock.answerNextCheck(REJECTED);
    const rejected = await call(owner, "PUT", "channel", entering("300000000000002", OTHER_TOKEN));
    expect(rejected).toMatchObject({ status: 409, body: { code: "credentials-rejected" } });
    // With nothing told to the mock, a token it does not know is rejected too.
    expect(
      (await call(owner, "PUT", "channel", entering("300000000000002", OTHER_TOKEN))).body.code,
    ).toBe("credentials-rejected");
    mock.answerNextCheck(INDETERMINATE);
    const unavailable = await call(
      owner,
      "PUT",
      "channel",
      entering("300000000000002", OTHER_TOKEN),
    );
    expect(unavailable).toMatchObject({ status: 409, body: { code: "channel-unavailable" } });

    expect(await account(a.tenantId)).toEqual(before);
    expect(await audit()).toEqual([]);
    expect(await notices()).toEqual([]);
    // A tenant with nothing stored still has nothing.
    mock.answerNextCheck(REJECTED);
    await call(
      await signIn("owner-bare@example.com"),
      "PUT",
      "channel",
      entering("300000000000003"),
    );
    expect(await account(bare)).toBeUndefined();
    nothingOfAToken();
  });

  test("E10: a number another tenant holds is refused only after the channel accepted the credentials: 409 `number-held`, nothing stored, one notice; a token the channel rejects for that number learns nothing of it", async () => {
    const owner = await signIn("owner-a@example.com");
    mock.answerNextCheck(REJECTED);
    const refused = await call(owner, "PUT", "channel", entering(B_NUMBER));
    expect(refused.body.code).toBe("credentials-rejected");
    expect(await notices()).toEqual([]);

    const before = await account(a.tenantId);
    const held = await enter(owner, B_NUMBER);
    expect(held).toMatchObject({ status: 409, body: { code: "number-held" } });
    expect(await account(a.tenantId)).toEqual(before);
    expect((await account(b.tenantId)).credentials_encrypted).toBeNull();
    expect(await notices()).toEqual([{ type: "channel-number-held", tenant_id: a.tenantId }]);
    expect(await audit()).toEqual([]);
    nothingOfAToken();
  });

  test("E11: entering other credentials for another number moves the tenant to it", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    const first = (await account(a.tenantId)).credentials_id;
    const moved = await enter(owner, "300000000000004", OTHER_TOKEN);
    expect((await account(a.tenantId)).credentials_id).not.toBe(first);
    expect(moved).toMatchObject({
      status: 200,
      body: { phone_number_id: "300000000000004", token_hint: "7890", verified: true },
    });
    expect((await audit()).map((row) => row.details)).toEqual([
      { numberId: A_NUMBER, numberChanged: false },
      { numberId: "300000000000004", numberChanged: true },
    ]);
  });

  test.each([
    ["not an object", ["x"], 400, undefined],
    ["nothing", {}, 422, ["phone_number_id", "business_account_id", "access_token"]],
    [
      "a token with a space",
      { ...entering("300000000000005"), access_token: `${TOKEN} x` },
      422,
      ["access_token"],
    ],
    [
      "a token of 19 characters",
      { ...entering("300000000000005"), access_token: "local-only-19-chars" },
      422,
      ["access_token"],
    ],
    [
      "a token of 4,097 characters",
      { ...entering("300000000000005"), access_token: "a".repeat(4097) },
      422,
      ["access_token"],
    ],
    [
      "a token that is not ASCII",
      { ...entering("300000000000005"), access_token: `${TOKEN}\u00e9` },
      422,
      ["access_token"],
    ],
    [
      "a token that is a number",
      { ...entering("300000000000005"), access_token: 1234567890 },
      422,
      ["access_token"],
    ],
    ["a number's id with a plus", entering("+15550100"), 422, ["phone_number_id"]],
    [
      "a number's id that is a number",
      { ...entering("300000000000005"), phone_number_id: 300000000000005 },
      422,
      ["phone_number_id"],
    ],
    [
      "a business account that is a list of one",
      { ...entering("300000000000005"), business_account_id: ["200000000000001"] },
      422,
      ["business_account_id"],
    ],
    ["a number's id of four digits", entering("1234"), 422, ["phone_number_id"]],
    [
      "a business account of 21 digits",
      { ...entering("300000000000005"), business_account_id: "1".repeat(21) },
      422,
      ["business_account_id"],
    ],
    [
      "a key that is not one of the three",
      { ...entering("300000000000005"), channel: "whatsapp" },
      422,
      ["credentials"],
    ],
  ])(
    "K5: %s is refused before anything is asked or counted, and the token is not repeated",
    async (_what, body, status, fields) => {
      const owner = await signIn("owner-a@example.com");
      const sent = await call(owner, "PUT", "channel", body);
      expect(sent.status).toBe(status);
      if (fields !== undefined) {
        expect(sent.body.code).toBe("validation-failed");
        expect(sent.body.errors.map((error: { field: string }) => error.field)).toEqual(fields);
      }
      expect(mock.checks).toEqual([]);
      expect((await administrator.query("SELECT 1 FROM channel_check_counts")).rowCount).toBe(0);
      expect((await account(a.tenantId)).credentials_encrypted).toBeNull();
      nothingOfAToken();
    },
  );
});

describe("a refusal that is not a 401 (decisions row 74 (g): only 401 means refused)", () => {
  const REFUSED: CredentialCheck = { result: "indeterminate", code: "refused" };

  test("on entering it is 409 `credentials-rejected` and nothing is stored: the channel answered, and did not accept", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    const before = await account(a.tenantId);
    mock.answerNextCheck(REFUSED);
    expect(
      await call(owner, "PUT", "channel", entering("300000000000002", OTHER_TOKEN)),
    ).toMatchObject({ status: 409, body: { code: "credentials-rejected" } });
    expect(await account(a.tenantId)).toEqual(before);
  });

  test("on a check of stored credentials the route makes no special case of it: nothing is unverified, nobody is told, the result is `indeterminate`", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    await administrator.query("DELETE FROM audit_log");
    mock.answerNextCheck(REFUSED);
    expect((await call(owner, "POST", "channel/check")).body).toMatchObject({
      verified: true,
      last_check_result: "indeterminate",
    });
    expect(await audit()).toEqual([]);
    expect(await notices()).toEqual([]);
  });
});

describe("asking for a check (K13, K15)", () => {
  test("E12: ok on unverified credentials verifies them with one audit row that names the owner; rejected empties it with one audit row and one notice; indeterminate writes the time and the result and nothing else; ok twice writes one audit row", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    await administrator.query("DELETE FROM audit_log");

    mock.answerNextCheck(REJECTED);
    const rejected = await call(owner, "POST", "channel/check");
    expect(rejected).toMatchObject({
      status: 200,
      body: { connected: true, verified: false, last_check_result: "rejected", token_hint: "wxyz" },
    });
    expect(mock.checks.at(-1)).toEqual({ receivingNumberId: A_NUMBER, accessToken: TOKEN });
    expect((await audit()).map((row) => row.action)).toEqual(["channel.unverified"]);
    expect(await notices()).toEqual([{ type: "channel-unverified", tenant_id: a.tenantId }]);

    mock.answerNextCheck(INDETERMINATE);
    expect((await call(owner, "POST", "channel/check")).body).toMatchObject({
      verified: false,
      last_check_result: "indeterminate",
    });
    expect(await audit()).toHaveLength(1);

    mock.answerNextCheck(OK);
    expect((await call(owner, "POST", "channel/check")).body).toMatchObject({
      verified: true,
      last_check_result: "ok",
    });
    mock.answerNextCheck(OK);
    await call(owner, "POST", "channel/check");
    expect((await audit()).map((row) => [row.action, row.actor_user_id])).toEqual([
      ["channel.unverified", await userId("owner-a@example.com")],
      ["channel.verified", await userId("owner-a@example.com")],
    ]);
    expect(await notices()).toHaveLength(1);
    nothingOfAToken();
  });

  test("E12: with no credentials stored, 409 `not-connected`, for a bare account and for no account, and the channel is not asked", async () => {
    for (const email of ["owner-a@example.com", "owner-bare@example.com"]) {
      expect(await call(await signIn(email), "POST", "channel/check")).toMatchObject({
        status: 409,
        body: { code: "not-connected" },
      });
    }
    expect(mock.checks).toEqual([]);
  });

  test("K13: a stored value this process cannot read answers the status with `unreadable`, asks the channel nothing and changes nothing", async () => {
    await enter(await signIn("owner-a@example.com"), A_NUMBER);
    const before = await account(a.tenantId);
    await administrator.query("DELETE FROM audit_log");
    const checks = mock.checks.length;
    const owner = await signIn("owner-a@example.com", otherApi);
    const sent = await call(owner, "POST", "channel/check", undefined, otherApi);
    expect(sent).toMatchObject({
      status: 200,
      body: { connected: true, verified: true, last_check_result: "unreadable" },
    });
    expect(mock.checks).toHaveLength(checks);
    expect(await account(a.tenantId)).toEqual(before);
    expect(await audit()).toEqual([]);
    expect(await notices()).toEqual([]);
  });

  test("E13: a check held open while new credentials are stored, which then answers rejected, leaves the new credentials verified and tells nobody (D10)", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    let release: () => void = () => undefined;
    hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.answerNextCheck(REJECTED);
    const checking = call(owner, "POST", "channel/check");
    // The held check has read the old credentials once it is waiting; then the new are stored.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(hold).toBeUndefined();
    const second = await signIn("owner-a@example.com");
    expect((await enter(second, A_NUMBER, OTHER_TOKEN)).status).toBe(200);
    mock.answerNextCheck(REJECTED);
    release();
    const late = await checking;
    expect(late).toMatchObject({ status: 200, body: { verified: true, token_hint: "7890" } });
    expect((await audit()).map((row) => row.action)).toEqual([
      "channel.credentials-set",
      "channel.credentials-set",
    ]);
    expect(await notices()).toEqual([]);
  });
});

describe("the limit and who may (K12; E14, E16)", () => {
  test("E14: entering and asking are counted together, ten in an hour; the eleventh is 429 with Retry-After and the channel is not asked; another tenant is not held up", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    // Two API processes share the count: the calls alternate between them.
    const elsewhere = await signIn("owner-a@example.com", twinApi);
    for (let n = 2; n <= CHANNEL_CHECKS_PER_HOUR; n += 1) {
      mock.answerNextCheck(OK);
      const sent =
        n % 2 === 0
          ? await call(elsewhere, "POST", "channel/check", undefined, twinApi)
          : await call(owner, "POST", "channel/check");
      expect(sent.status, `call ${n}`).toBe(200);
    }
    const asked = mock.checks.length;
    expect(asked).toBe(CHANNEL_CHECKS_PER_HOUR);
    for (const [method, path, body] of [
      ["POST", "channel/check", undefined],
      ["PUT", "channel", entering(A_NUMBER, OTHER_TOKEN)],
    ] as const) {
      const over = await call(owner, method, path, body);
      expect(over).toMatchObject({ status: 429, body: { code: "rate-limited" } });
      const after = Number(over.headers["retry-after"]);
      expect(after).toBeGreaterThan(3500);
      expect(after).toBeLessThanOrEqual(3600);
    }
    expect(mock.checks).toHaveLength(asked);
    expect((await call(owner, "GET", "channel")).status).toBe(200);
    expect((await enter(await signIn("owner-b@example.com"), "400000000000002")).status).toBe(200);
    nothingOfAToken();
  });

  test("E16: an agent can neither enter nor ask; nor can a request without the forgery token or without a session; an owner reaches only their own tenant's", async () => {
    const owner = await signIn("owner-a@example.com");
    await enter(owner, A_NUMBER);
    const agent = await signIn("agent-a@example.com");
    expect((await call(agent, "PUT", "channel", entering("300000000000006"))).status).toBe(403);
    expect((await call(agent, "POST", "channel/check")).status).toBe(403);
    expect((await call(undefined, "PUT", "channel", entering("300000000000006"))).status).toBe(401);
    expect((await call(undefined, "POST", "channel/check")).status).toBe(401);
    const forged = await api.inject({
      method: "POST",
      url: "/api/v1/tenant/channel/check",
      headers: { cookie: owner.cookie, origin: ORIGIN },
    });
    expect(forged.statusCode).toBe(403);
    expect(mock.checks).toHaveLength(1);

    const other = await signIn("owner-b@example.com");
    expect((await call(other, "GET", "channel")).body).toMatchObject({
      phone_number_id: B_NUMBER,
      verified: false,
      token_hint: null,
    });
    expect((await call(other, "POST", "channel/check")).body.code).toBe("not-connected");
    expect((await account(a.tenantId)).verified_at).not.toBeNull();
  });
});

describe("what K13's order costs, and what a fault leaves behind (Gate 4: G2 to G4)", () => {
  test("K13: a check with nothing stored is counted all the same, so ten of them use up the tenant's hour", async () => {
    const owner = await signIn("owner-bare@example.com");
    for (let n = 1; n <= CHANNEL_CHECKS_PER_HOUR; n += 1) {
      expect((await call(owner, "POST", "channel/check")).body.code).toBe("not-connected");
    }
    expect((await call(owner, "POST", "channel/check")).status).toBe(429);
    mock.answerNextCheck(OK);
    expect((await call(owner, "PUT", "channel", entering("300000000000008"))).status).toBe(429);
    expect(mock.checks).toEqual([]);
  });

  test("E16: entering without the forgery token, with a wrong one, without an Origin or from another is 403, and nothing is asked, counted or stored", async () => {
    const owner = await signIn("owner-a@example.com");
    const headers = {
      cookie: owner.cookie,
      origin: ORIGIN,
      [CSRF_HEADER]: owner.csrf,
      "content-type": "application/json",
    };
    for (const change of [
      { [CSRF_HEADER]: undefined },
      // Another first character, whatever the first is: a fixed one was the token's own once in 64 runs.
      { [CSRF_HEADER]: `${owner.csrf.startsWith("A") ? "B" : "A"}${owner.csrf.slice(1)}` },
      { origin: undefined },
      { origin: "https://elsewhere.example.com" },
    ]) {
      const sent = await api.inject({
        method: "PUT",
        url: "/api/v1/tenant/channel",
        headers: Object.fromEntries(
          Object.entries({ ...headers, ...change }).filter(([, value]) => value !== undefined),
        ) as Record<string, string>,
        payload: JSON.stringify(entering("300000000000009")),
      });
      expect(sent.statusCode, JSON.stringify(Object.keys(change))).toBe(403);
    }
    expect(mock.checks).toEqual([]);
    expect((await administrator.query("SELECT 1 FROM channel_check_counts")).rowCount).toBe(0);
    expect((await account(a.tenantId)).credentials_encrypted).toBeNull();
  });

  test("K14: a check that throws with the token in its message, a store the database refuses, a body that is not JSON and one too large to read: none leaves the token in an answer or a log line", async () => {
    const owner = await signIn("owner-a@example.com");
    thrown = Object.assign(new Error(`the call failed: Bearer ${TOKEN}`), {
      cause: new Error(TOKEN),
    });
    const failed = await call(owner, "PUT", "channel", entering(A_NUMBER));
    expect(failed.status).toBe(503);
    expect((await account(a.tenantId)).credentials_encrypted).toBeNull();

    // A rule added for this test refuses the store: the database's own error names the row.
    await administrator.query(
      "ALTER TABLE channel_accounts ADD CONSTRAINT refused_in_a_test CHECK (token_hint IS DISTINCT FROM 'wxyz') NOT VALID",
    );
    try {
      const refused = await enter(owner, A_NUMBER);
      expect(refused.status).toBe(503);
    } finally {
      await administrator.query("ALTER TABLE channel_accounts DROP CONSTRAINT refused_in_a_test");
    }
    expect((await account(a.tenantId)).credentials_encrypted).toBeNull();

    for (const payload of [
      `{"access_token": "${TOKEN}", "phone_number_id": `,
      JSON.stringify({ ...entering(A_NUMBER), padding: "x".repeat(20_000) }),
    ]) {
      const sent = await api.inject({
        method: "PUT",
        url: "/api/v1/tenant/channel",
        headers: {
          cookie: owner.cookie,
          origin: ORIGIN,
          [CSRF_HEADER]: owner.csrf,
          "content-type": "application/json",
        },
        payload,
      });
      answered.push(sent.body);
      expect(sent.statusCode).toBe(400);
      expect(JSON.parse(sent.body).code).toBe("malformed");
    }
    // Two calls were counted (the thrown check and the refused store); the two bodies were not.
    expect((await administrator.query("SELECT calls FROM channel_check_counts")).rows).toEqual([
      { calls: 2 },
    ]);
    expect(logged.filter((line) => line.includes('"status":503'))).toHaveLength(2);
    nothingOfAToken();
  });
});

describe("without the keys", () => {
  test("an API built without them serves none of the three", async () => {
    const without = await buildApi({
      channel: mock,
      registration: () => undefined,
      app,
      cross: adopt(CROSS_ROLE, crossPool),
      authCross: adopt(CROSS_ROLE, crossPool),
      dashboardOrigin: ORIGIN,
      hasher: scryptHasher({ ln: 4, r: 8, p: 1 }),
      trustedProxies: false,
    });
    await without.ready();
    try {
      const owner = await signIn("owner-a@example.com", without);
      expect((await call(owner, "GET", "channel", undefined, without)).status).toBe(404);
    } finally {
      await without.close();
    }
  });
});
