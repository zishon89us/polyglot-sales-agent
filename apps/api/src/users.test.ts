// The users of a tenant at the API (M4 unit U10; design note
// docs/design/notes/m4-u10-users-of-a-tenant.md: cases V1, V2, V7 to V9
// and V13 to V17 as requests; the database's own cases are
// `packages/db/test/people.test.ts`). Against PostgreSQL; no email is
// sent: the job that would send one is looked at where it waits.

import {
  createWhatsAppChannel,
  registrationChallenge,
} from "@polyglot-sales-agent/channel-whatsapp";
import { INVITATION_EMAIL_JOB, USER_INVITES_TO_ONE_PER_HOUR } from "@polyglot-sales-agent/core";
import { APP_ROLE, CROSS_ROLE, type Database } from "@polyglot-sales-agent/db";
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
const NEW = "noor@example.com";
const NOBODY = "00000000-0000-4000-8000-000000000009";

let database: TestDatabase;
let appPool: pg.Pool;
let crossPool: pg.Pool;
let administrator: pg.Client;
let api: FastifyInstance;
let a: SeededTenant;
let hash: string;
let seeded: string[];
let ownerA: string;
let ownerB: string;
const lines: Record<string, unknown>[] = [];

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 6 });
  const app: Database = adopt(APP_ROLE, appPool);
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, appPool, "a", "+15550100");
  await seedTenant(seeding, appPool, "b", "+15550101");
  const hasher = scryptHasher({ ln: 4, r: 8, p: 1 });
  hash = await hasher.hash(PASSWORD);
  await administrator.query("UPDATE users SET password_hash = $1", [hash]);
  const users = await administrator.query<{ id: string; email: string }>(
    "SELECT id, email FROM users",
  );
  seeded = users.rows.map((row) => row.id);
  ownerA = users.rows.find((row) => row.email === "owner-a@example.com")?.id as string;
  ownerB = users.rows.find((row) => row.email === "owner-b@example.com")?.id as string;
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
    log: (line) => lines.push(line as Record<string, unknown>),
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
  await administrator.query("TRUNCATE jobs, source_limits, sign_in_state, user_sessions");
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query("DELETE FROM auth_tokens");
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM audit_log");
  await administrator.query("DELETE FROM users WHERE NOT (id = ANY($1::uuid[]))", [seeded]);
  await administrator.query("ALTER TABLE users DISABLE TRIGGER USER");
  await administrator.query(
    "UPDATE users SET role = 'owner', removed_at = NULL, password_hash = $2 WHERE id = ANY($1::uuid[])",
    [seeded, hash],
  );
  await administrator.query("ALTER TABLE users ENABLE TRIGGER USER");
  lines.length = 0;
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
async function call(
  as: Signed,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path = "",
  body?: unknown,
) {
  const sent = await api.inject({
    method,
    url: `/api/v1/users${path}`,
    headers: {
      cookie: as.cookie,
      ...(method === "GET" ? {} : { origin: ORIGIN, [CSRF_HEADER]: as.csrf }),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
  return {
    status: sent.statusCode,
    body: sent.body === "" ? undefined : JSON.parse(sent.body),
    retryAfter: sent.headers["retry-after"],
    headers: {
      "content-type": sent.headers["content-type"],
      "retry-after": sent.headers["retry-after"],
      "cache-control": sent.headers["cache-control"],
    },
    raw: sent.body,
  };
}
/** An agent of tenant a who can sign in. */
async function agent(email = "agent-a@example.com"): Promise<string> {
  const made = await administrator.query<{ id: string }>(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, 'agent') RETURNING id",
    [a.tenantId, email, hash],
  );
  return made.rows[0]?.id as string;
}
const jobs = async () =>
  (
    await administrator.query<{ type: string; tenant_id: string }>(
      "SELECT type, tenant_id FROM jobs ORDER BY created_at, id",
    )
  ).rows;
const audit = async () =>
  (
    await administrator.query<{ action: string; actor_user_id: string | null; details: unknown }>(
      "SELECT action, actor_user_id, details FROM audit_log WHERE action LIKE 'user.%' ORDER BY created_at, id",
    )
  ).rows;

describe("inviting and listing", () => {
  test("V1: an owner invites an agent: 201 with the user as invited, one email job, one audit row with no address; the list has them; the address in capitals is stored in lower case", async () => {
    const owner = await signIn("owner-a@example.com");
    const made = await call(owner, "POST", "", { email: "Noor@Example.COM", role: "agent" });
    expect(made).toMatchObject({
      status: 201,
      body: { email: NEW, role: "agent", status: "invited", invitation_expires_at: null },
    });
    expect(Object.keys(made.body).sort()).toEqual([
      "display_name",
      "email",
      "id",
      "invitation_expires_at",
      "role",
      "status",
    ]);
    expect(await jobs()).toEqual([{ type: INVITATION_EMAIL_JOB, tenant_id: a.tenantId }]);
    expect(await audit()).toEqual([
      { action: "user.invited", actor_user_id: ownerA, details: { role: "agent", again: false } },
    ]);
    expect(JSON.stringify(await audit())).not.toContain("@");

    // V17: by `created_at` then `id`; an active user has no expiry field.
    const listed = await call(owner, "GET");
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      {
        id: ownerA,
        email: "owner-a@example.com",
        role: "owner",
        status: "active",
        display_name: null,
      },
      made.body,
    ]);

    // Once the link is made (the worker's job), the list says when it stops working.
    const ends = "2100-01-08T00:00:00.000Z";
    await administrator.query(
      "UPDATE auth_tokens SET token_hash = sha256('local-only'::bytea), expires_at = $1",
      [ends],
    );
    expect((await call(owner, "GET")).body[1]).toEqual({
      ...made.body,
      invitation_expires_at: ends,
    });
  });

  test("V2: one answer. An address that is another tenant's active user, one another tenant has only invited, and one that is nobody's are each 201, equal but for the address and the identifier, each listed as invited with an email job", async () => {
    const other = await signIn("owner-b@example.com");
    expect(
      (await call(other, "POST", "", { email: "only-invited@example.com", role: "agent" })).status,
    ).toBe(201);
    await administrator.query("TRUNCATE jobs");

    // And an address tenant b removed.
    const removed = await call(other, "POST", "", { email: "removed@example.com", role: "agent" });
    await administrator.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      removed.body.id,
      hash,
    ]);
    expect((await call(other, "DELETE", `/${removed.body.id}`)).status).toBe(204);
    await administrator.query("TRUNCATE jobs");

    const owner = await signIn("owner-a@example.com");
    const answers = [];
    for (const email of [
      "owner-b@example.com",
      "only-invited@example.com",
      NEW,
      "removed@example.com",
    ]) {
      const made = await call(owner, "POST", "", { email, role: "agent" });
      expect(made.status, email).toBe(201);
      expect(made.body.email).toBe(email);
      // The body but for the address and the identifier, and the headers that could tell one from another.
      answers.push({ ...made.body, id: "", email: "", headers: made.headers });
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]?.headers).toEqual({
      "content-type": "application/json; charset=utf-8",
      "retry-after": undefined,
      "cache-control": "no-store",
    });
    expect((await call(owner, "GET")).body.map((user: { status: string }) => user.status)).toEqual([
      "active",
      "invited",
      "invited",
      "invited",
      "invited",
    ]);
    expect(await jobs()).toHaveLength(4);
    // Nothing of tenant b's own people changed, and b's list has nothing of a's.
    expect((await call(other, "GET")).body.map((user: { email: string }) => user.email)).toEqual([
      "owner-b@example.com",
      "only-invited@example.com",
    ]);
  });

  test("V7: inviting an active user of the same tenant is 409 `already-user`, with nothing written and no email", async () => {
    await agent();
    const owner = await signIn("owner-a@example.com");
    const refused = await call(owner, "POST", "", { email: "agent-a@example.com", role: "owner" });
    expect(refused).toMatchObject({ status: 409, body: { code: "already-user" } });
    expect(await jobs()).toEqual([]);
    expect(await audit()).toEqual([]);
  });

  test.each([
    ["a space", { email: "no or@example.com", role: "agent" }, ["email"]],
    ["a comma", { email: "a,b@example.com", role: "agent" }, ["email"]],
    ["a parenthesis", { email: "a(b)@example.com", role: "agent" }, ["email"]],
    ["two dots", { email: "a..b@example.com", role: "agent" }, ["email"]],
    ["no dot after the @", { email: "noor@example", role: "agent" }, ["email"]],
    [
      "255 bytes",
      {
        email: `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`,
        role: "agent",
      },
      ["email"],
    ],
    ["a letter of another script", { email: "no\u00f6r@example.com", role: "agent" }, ["email"]],
    ["not a string", { email: 7, role: "agent" }, ["email"]],
    ["no address", { role: "agent" }, ["email"]],
    ["a role that is neither", { email: NEW, role: "admin" }, ["role"]],
    ["no role", { email: NEW }, ["role"]],
    ["both wrong", { email: "x", role: "x" }, ["email", "role"]],
    ["a key that is not taken", { email: NEW, role: "agent", status: "active" }, ["body"]],
  ])(
    "V8: %s is 422 naming the field, with nothing written and the address not repeated",
    async (_what, body, fields) => {
      const owner = await signIn("owner-a@example.com");
      const refused = await call(owner, "POST", "", body);
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe("validation-failed");
      expect(refused.body.errors.map((error: { field: string }) => error.field)).toEqual(fields);
      const typed = (body as { email?: unknown }).email;
      if (typeof typed === "string" && typed !== NEW) {
        expect(refused.raw).not.toContain(typed);
      }
      expect(await jobs()).toEqual([]);
      expect((await administrator.query("SELECT 1 FROM users")).rowCount).toBe(seeded.length);
    },
  );

  test("a body that is not an object is 400 and writes nothing", async () => {
    const owner = await signIn("owner-a@example.com");
    expect((await call(owner, "POST", "", [])).status).toBe(400);
    expect((await call(owner, "PATCH", `/${ownerA}`, "agent")).status).toBe(400);
  });

  test("V9: the fourth invitation of one user in an hour is 429 with Retry-After and writes nothing; the 409 and the 422 before it did not count", async () => {
    await agent();
    const owner = await signIn("owner-a@example.com");
    await call(owner, "POST", "", { email: "agent-a@example.com", role: "agent" });
    await call(owner, "POST", "", { email: "x", role: "agent" });
    const bodies = [];
    for (let n = 0; n < USER_INVITES_TO_ONE_PER_HOUR; n += 1) {
      const made = await call(owner, "POST", "", { email: NEW, role: "agent" });
      expect(made.status).toBe(201);
      bodies.push(made.body);
    }
    // P4: an invitation sent again is answered as the first was, the same user.
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    const before = await audit();
    const refused = await call(owner, "POST", "", { email: NEW, role: "agent" });
    expect(refused).toMatchObject({ status: 429, body: { code: "rate-limited" } });
    expect(Number(refused.retryAfter)).toBeGreaterThan(3500);
    expect(Number(refused.retryAfter)).toBeLessThanOrEqual(3600);
    expect(await audit()).toEqual(before);
    expect(await jobs()).toHaveLength(USER_INVITES_TO_ONE_PER_HOUR);
  });
});

describe("changing a role and removing", () => {
  test("V13: a role change is 200 with the user, and that user's next request has the new role without signing in again; the same role again writes no audit row", async () => {
    const id = await agent();
    const owner = await signIn("owner-a@example.com");
    const theirs = await signIn("agent-a@example.com");
    expect((await call(theirs, "GET")).status).toBe(403);

    const changed = await call(owner, "PATCH", `/${id}`, { role: "owner" });
    expect(changed).toEqual(
      expect.objectContaining({
        status: 200,
        body: {
          id,
          email: "agent-a@example.com",
          role: "owner",
          status: "active",
          display_name: null,
        },
      }),
    );
    expect((await call(theirs, "GET")).status).toBe(200);
    expect(await audit()).toEqual([
      {
        action: "user.role-changed",
        actor_user_id: ownerA,
        details: { from: "agent", to: "owner" },
      },
    ]);
    expect((await call(owner, "PATCH", `/${id}`, { role: "owner" })).status).toBe(200);
    expect(await audit()).toHaveLength(1);
    expect((await call(owner, "PATCH", `/${id}`, { role: "admin" })).status).toBe(422);
  });

  test("V10: removing an active user is 204; their session is 401 on its next request; they cannot sign in; the row stays", async () => {
    const id = await agent();
    const owner = await signIn("owner-a@example.com");
    const theirs = await signIn("agent-a@example.com");
    const removed = await call(owner, "DELETE", `/${id}`);
    expect(removed.status).toBe(204);
    expect(removed.raw).toBe("");
    const next = await api.inject({
      method: "GET",
      url: "/api/v1/tenant",
      headers: { cookie: theirs.cookie },
    });
    expect(next.statusCode).toBe(401);
    const again = await api.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: JSON.stringify({ email: "agent-a@example.com", password: PASSWORD }),
    });
    expect(again.statusCode).toBe(401);
    // Nor reset: the request is answered as any is, and no email is queued.
    await administrator.query("TRUNCATE jobs");
    const reset = await api.inject({
      method: "POST",
      url: "/api/v1/auth/password-reset/request",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: JSON.stringify({ email: "agent-a@example.com" }),
    });
    expect(reset.statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await jobs()).toEqual([]);
    expect(
      (
        await administrator.query(
          "SELECT removed_at IS NOT NULL AS removed, email FROM users WHERE id = $1",
          [id],
        )
      ).rows,
    ).toEqual([{ removed: true, email: "agent-a@example.com" }]);
    expect((await call(owner, "GET")).body).toHaveLength(1);
  });

  test("V12, V14: the last owner who can sign in is 409 `last-owner` for removing or demoting themselves; with a second active owner, demoting oneself is 200 and then an owner's route is 403; removing oneself is 204 and then 401", async () => {
    const owner = await signIn("owner-a@example.com");
    expect(await call(owner, "DELETE", `/${ownerA}`)).toMatchObject({
      status: 409,
      body: { code: "last-owner" },
    });
    expect(await call(owner, "PATCH", `/${ownerA}`, { role: "agent" })).toMatchObject({
      status: 409,
      body: { code: "last-owner" },
    });
    // An invited owner does not count.
    await call(owner, "POST", "", { email: NEW, role: "owner" });
    expect((await call(owner, "DELETE", `/${ownerA}`)).status).toBe(409);

    const second = await agent("second@example.com");
    await call(owner, "PATCH", `/${second}`, { role: "owner" });
    const other = await signIn("second@example.com");
    expect((await call(owner, "PATCH", `/${ownerA}`, { role: "agent" })).status).toBe(200);
    expect((await call(owner, "GET")).status).toBe(403);

    // The second owner, now the only one who can sign in, cannot go; made two again, one removes themselves.
    expect((await call(other, "DELETE", `/${second}`)).status).toBe(409);
    expect((await call(other, "PATCH", `/${ownerA}`, { role: "owner" })).status).toBe(200);
    expect((await call(other, "DELETE", `/${second}`)).status).toBe(204);
    expect((await call(other, "GET")).status).toBe(401);
  });

  test("V15: another tenant's user's identifier, a removed user's and a random one are 404 on PATCH and DELETE with the same body, and nothing of the other tenant changes; an identifier that has not the form of one is 404 too", async () => {
    const gone = await agent();
    const owner = await signIn("owner-a@example.com");
    expect((await call(owner, "DELETE", `/${gone}`)).status).toBe(204);
    const bodies = new Set<string>();
    for (const id of [ownerB, gone, NOBODY, "not-an-identifier"]) {
      for (const [method, body] of [
        ["PATCH", { role: "agent" }],
        ["DELETE", undefined],
      ] as const) {
        const answer = await call(owner, method, `/${id}`, body);
        expect(answer.status, `${method} ${id}`).toBe(404);
        bodies.add(JSON.stringify({ ...answer.body, instance: undefined }));
      }
    }
    expect(bodies.size).toBe(1);
    expect(
      (await administrator.query("SELECT role, removed_at FROM users WHERE id = $1", [ownerB]))
        .rows,
    ).toEqual([{ role: "owner", removed_at: null }]);
  });
});

describe("V16: who reaches the four", () => {
  const FOUR = [
    ["GET", "", undefined],
    ["POST", "", { email: NEW, role: "agent" }],
    ["PATCH", `/${NOBODY}`, { role: "agent" }],
    ["DELETE", `/${NOBODY}`, undefined],
  ] as const;

  test("an agent is 403 on each, a signed-out browser 401, and a change without the forgery token 403; nothing is written", async () => {
    await agent();
    const theirs = await signIn("agent-a@example.com");
    const owner = await signIn("owner-a@example.com");
    for (const [method, path, body] of FOUR) {
      expect((await call(theirs, method, path, body)).status, `agent ${method}`).toBe(403);
      expect(
        (await call({ cookie: "", csrf: "" }, method, path, body)).status,
        `signed out ${method}`,
      ).toBe(401);
      if (method !== "GET") {
        const sent = await api.inject({
          method,
          url: `/api/v1/users${path}`,
          headers: { cookie: owner.cookie, origin: ORIGIN, "content-type": "application/json" },
          ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
        });
        expect(sent.statusCode, `no token ${method}`).toBe(403);
      }
    }
    expect(await jobs()).toEqual([]);
    expect(await audit()).toEqual([]);
  });

  test("no line the API logs for these requests holds an address", async () => {
    const owner = await signIn("owner-a@example.com");
    await call(owner, "POST", "", { email: NEW, role: "agent" });
    await call(owner, "POST", "", { email: "bad address@example.com", role: "agent" });
    await call(owner, "GET");
    // And when the database refuses the write: a rule added for this test. The answer is the fault's, with no address.
    await administrator.query(
      "ALTER TABLE users ADD CONSTRAINT refused_in_a_test CHECK (email <> 'fails@example.com') NOT VALID",
    );
    try {
      const failed = await call(owner, "POST", "", { email: "fails@example.com", role: "agent" });
      expect(failed.status).toBe(503);
      expect(failed.raw).not.toContain("@");
    } finally {
      await administrator.query("ALTER TABLE users DROP CONSTRAINT refused_in_a_test");
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain("@");
  });
});
