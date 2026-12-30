// The route inventory (M4 unit U5): every route the API serves, held to
// the OpenAPI file and to the checks of the guard, by the rule numbers of
// the design note docs/design/notes/m4-u5-roles-and-routes.md, section 4.
// Rules I1 to I8 are of the routes; O1 to O4 are of the file alone, for
// every operation in it, built or not.
//
// The API is built as `main.ts` builds it. The list of its routes is the
// server's own, written by the hook that refuses a route with no role.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createWhatsAppChannel,
  registrationChallenge,
} from "@polyglot-sales-agent/channel-whatsapp";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  readCredentialKeys,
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
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { buildApi } from "./app.ts";
import { CSRF_HEADER, type ServedRoute, underApi } from "./guard.ts";
import { scryptHasher } from "./password.ts";

interface Operation {
  readonly operationId?: string;
  readonly "x-role"?: unknown;
  readonly security?: unknown;
  readonly responses?: Record<string, unknown>;
}
type Spec = { paths: Record<string, Record<string, Operation>> };

const FILE = fileURLToPath(new URL("../../../docs/design/openapi.yaml", import.meta.url));
const spec = (): Spec => parse(readFileSync(FILE, "utf8")) as Spec;
const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

/**
 * I4, NFR-S8: the routes anybody may call, each with why. A new public
 * route fails the test until it is added here. None creates an account:
 * an account is made only by the operator's command and, from M4 unit
 * U10, by an owner's invitation.
 */
const PUBLIC: Readonly<Record<string, string>> = {
  "GET /healthz": "the platform's probe that the process runs",
  "GET /readyz": "the platform's probe that the process can work",
  "GET /webhooks/whatsapp": "the channel's check of the subscription, held to a secret",
  "POST /webhooks/whatsapp": "the channel's events, held to a signature",
  "POST /api/v1/auth/sign-in": "nobody is signed in before it",
  "POST /api/v1/auth/password-reset/request": "for a person who cannot sign in",
  "POST /api/v1/auth/password-reset/confirm": "held to a link's token",
  "POST /api/v1/auth/invitations/accept":
    "held to a link's token; sets a password on a user who exists",
};

/**
 * I6, section 5: for each route with an identifier in its path, how the
 * test calls it. Each case is run below with an identifier of another
 * tenant's and with one that is nobody's: one 404, the same body. The
 * routes here are an owner's, so the test calls them as tenant a's owner.
 */
const CROSS_TENANT: Readonly<
  Record<string, (other: SeededTenant) => Promise<{ theirs: string; body?: unknown }>>
> = {
  // M4 unit U10: another tenant's user is nobody (the note's P15).
  "PATCH /api/v1/users/:userId": async (other) => ({
    theirs: await ownerOf(other),
    body: { role: "agent" },
  }),
  "DELETE /api/v1/users/:userId": async (other) => ({ theirs: await ownerOf(other) }),
};

/** G4: the one route the session's count never refuses. */
const NEVER_LIMITED = "POST /api/v1/auth/sign-out";

const key = (route: Pick<ServedRoute, "method" | "path">): string =>
  `${route.method} ${route.path}`;
/** The path as the file writes it: `:name` is `{name}`. */
const asFile = (path: string): string => path.replace(/:([A-Za-z]+)/g, "{$1}");
const has = (operation: Operation, status: number): boolean =>
  Object.hasOwn(operation.responses ?? {}, String(status));

/** I1 to I7 (I8 needs a running server): what is wrong between the routes served and the file. */
function inventoryProblems(
  routes: readonly ServedRoute[],
  file: Spec,
  cases: Readonly<Record<string, unknown>>,
  publicRoutes: Readonly<Record<string, string>>,
): string[] {
  const problems: string[] = [];
  for (const route of routes) {
    const name = key(route);
    if (["HEAD", "OPTIONS"].includes(route.method)) {
      problems.push(`I7 ${name}: a HEAD or OPTIONS route is served`);
      continue;
    }
    if (underApi(route.path) && !["public", "agent", "owner"].includes(route.role)) {
      problems.push(`I1 ${name}: no declared role`);
    }
    const operation = file.paths[asFile(route.path)]?.[route.method.toLowerCase()];
    if (operation === undefined) {
      problems.push(`I2 ${name}: not in the OpenAPI file`);
      continue;
    }
    if (operation["x-role"] !== route.role) {
      problems.push(`I3 ${name}: ${route.role} here, ${String(operation["x-role"])} in the file`);
    }
    const changes = route.method !== "GET";
    const wanted =
      route.role === "public"
        ? underApi(route.path) && changes
          ? [403]
          : []
        : [
            401,
            503,
            ...(route.neverLimited === true ? [] : [429]),
            ...(changes || route.role === "owner" ? [403] : []),
          ];
    for (const status of wanted) {
      if (!has(operation, status)) {
        problems.push(`I5 ${name}: the file does not list ${status}`);
      }
    }
    if (route.path.includes(":") && underApi(route.path) && !Object.hasOwn(cases, name)) {
      problems.push(`I6 ${name}: takes an identifier and has no cross-tenant case`);
    }
  }
  // G4, L9: signing out is the one route the count never refuses.
  const unlimited = routes.filter((route) => route.neverLimited === true).map(key);
  if (
    JSON.stringify(unlimited) !==
    JSON.stringify(routes.some((r) => key(r) === NEVER_LIMITED) ? [NEVER_LIMITED] : [])
  ) {
    problems.push(`I5 the routes never refused by the count are ${unlimited.join(", ") || "none"}`);
  }
  const served = routes.filter((route) => route.role === "public").map(key);
  for (const name of served) {
    if (!Object.hasOwn(publicRoutes, name)) {
      problems.push(`I4 ${name}: a public route that is not on the list`);
    }
  }
  for (const name of Object.keys(publicRoutes)) {
    if (!served.includes(name)) {
      problems.push(`I4 ${name}: on the list of public routes and not served`);
    }
  }
  const twice = routes.map(key).filter((name, at, all) => all.indexOf(name) !== at);
  for (const name of twice) {
    problems.push(`I7 ${name}: served twice`);
  }
  return problems;
}

/** O1 to O4: what is wrong in the file by itself, for every operation, built or not. */
function fileProblems(file: Spec): string[] {
  const problems: string[] = [];
  for (const [path, operations] of Object.entries(file.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      if (!METHODS.includes(method)) {
        continue;
      }
      const name = `${method.toUpperCase()} ${path}`;
      const role = operation["x-role"];
      if (role !== "public" && role !== "agent" && role !== "owner") {
        problems.push(`O1 ${name}: x-role is ${String(role)}`);
        continue;
      }
      const security = JSON.stringify(operation.security);
      if (role === "public") {
        if (security !== "[]") {
          problems.push(`O2 ${name}: a public operation names a security scheme`);
        }
      } else {
        if (method !== "get" && security !== '[{"sessionCookie":[],"csrfToken":[]}]') {
          problems.push(`O2 ${name}: does not name the session cookie and the forgery token`);
        }
        const unlimited = name === asFile(NEVER_LIMITED);
        for (const status of [
          401,
          403,
          503,
          ...(unlimited ? [] : [429]),
          ...(path.includes("{") ? [404] : []),
        ]) {
          if (!has(operation, status)) {
            problems.push(`O3 ${name}: does not list ${status}`);
          }
        }
        if (unlimited && has(operation, 429)) {
          problems.push(`O3 ${name}: lists a 429 it is never given`);
        }
      }
      if (["/healthz", "/readyz"].includes(path) && has(operation, 429)) {
        problems.push(`O4 ${name}: a health route lists 429`);
      }
    }
  }
  return problems;
}

const ORIGIN = "https://dashboard.example.com";
const PASSWORD = "correct horse local-only";
let database: TestDatabase;
let appPool: pg.Pool;
let crossPool: pg.Pool;
let administrator: pg.Client;
let api: FastifyInstance;
let a: SeededTenant;
let b: SeededTenant;
let routes: readonly ServedRoute[];

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 6 });
  administrator = await database.administrator();
  const seeding = await database.client(CROSS_ROLE);
  a = await seedTenant(seeding, appPool, "a", "+15550100");
  b = await seedTenant(seeding, appPool, "b", "+15550101");
  const hasher = scryptHasher({ ln: 4, r: 8, p: 1 });
  // An agent of tenant a, to call the owner's routes as.
  await administrator.query(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'agent-a@example.com', $2, 'agent')",
    [a.tenantId, await hasher.hash(PASSWORD)],
  );
  // And tenant a's owner can sign in with the same password, for the routes that take an identifier.
  await administrator.query("UPDATE users SET password_hash = $2 WHERE email = $1", [
    "owner-a@example.com",
    await hasher.hash(PASSWORD),
  ]);
  const cross = adopt(CROSS_ROLE, crossPool);
  // As `main.ts` builds it, with a channel that reaches nothing.
  api = await buildApi({
    channel: createWhatsAppChannel({
      appSecrets: ["synthetic-app-secret"],
      baseUrl: "https://channel.invalid",
      apiVersion: "v27.0",
      timeoutMs: 1_000,
    }),
    registration: (query) => registrationChallenge(query, "synthetic-verify-token"),
    app: adopt(APP_ROLE, appPool),
    cross,
    authCross: cross,
    sessionCross: cross,
    dashboardOrigin: ORIGIN,
    hasher,
    trustedProxies: false,
    // `main.ts` always has them: without them the channel's three routes would not be served, or seen here.
    credentialKeys: readCredentialKeys({
      [CREDENTIAL_KEYS_SETTING]: "k1:local-only-credential-secret-0000000001",
    }),
  });
  await api.ready();
  routes = api.dashboard.routes;
}, 30_000);

afterAll(async () => {
  await api.close();
  await appPool.end();
  await crossPool.end();
  await database.drop();
});

/** Signs the agent in, and answers the cookie and the forgery token. */
/** The identifier of a tenant's first user: its owner, as the seed made it. */
async function ownerOf(tenant: SeededTenant): Promise<string> {
  const found = await administrator.query<{ id: string }>(
    "SELECT id FROM users WHERE tenant_id = $1 AND role = 'owner' ORDER BY created_at LIMIT 1",
    [tenant.tenantId],
  );
  return found.rows[0]?.id as string;
}
const signInAsAgent = () => signInAs("agent-a@example.com");
async function signInAs(email: string): Promise<{ cookie: string; csrf: string }> {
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
/** A route's path with an identifier in each parameter. */
const filled = (path: string): string =>
  path.replace(/:[A-Za-z]+/g, "00000000-0000-4000-8000-000000000000");

describe("the routes the API serves, and the OpenAPI file", () => {
  test("I1 to I7: every route is in the file with its role and its answers, the public ones are exactly the list, and none takes an identifier without a case", () => {
    expect(inventoryProblems(routes, spec(), CROSS_TENANT, PUBLIC)).toEqual([]);
    // What is served today: the eight public routes, five for anybody signed in, and seven for an owner.
    expect(routes.map(key).sort()).toEqual(
      [
        ...Object.keys(PUBLIC),
        "POST /api/v1/auth/sign-out",
        "POST /api/v1/auth/password",
        "GET /api/v1/session",
        "PUT /api/v1/session/display-name",
        "GET /api/v1/tenant",
        "PATCH /api/v1/tenant/settings",
        "GET /api/v1/tenant/channel",
        "PUT /api/v1/tenant/channel",
        "POST /api/v1/tenant/channel/check",
        "GET /api/v1/users",
        "POST /api/v1/users",
        "PATCH /api/v1/users/:userId",
        "DELETE /api/v1/users/:userId",
      ].sort(),
    );
    expect(
      routes
        .filter((route) => route.role === "owner")
        .map(key)
        .sort(),
    ).toEqual([
      "DELETE /api/v1/users/:userId",
      "GET /api/v1/users",
      "PATCH /api/v1/tenant/settings",
      "PATCH /api/v1/users/:userId",
      "POST /api/v1/tenant/channel/check",
      "POST /api/v1/users",
      "PUT /api/v1/tenant/channel",
    ]);
  });

  test("I8: called as it is served, every route is held: no cookie is 401 on an agent's or an owner's; an agent is 403 on an owner's; a change without the Origin is 403", async () => {
    const agent = await signInAsAgent();
    let called = 0;
    for (const route of routes.filter((one) => underApi(one.path))) {
      const url = filled(route.path);
      const method = route.method as "GET";
      const changes = route.method !== "GET";
      if (changes) {
        const sent = await api.inject({ method, url, headers: { cookie: agent.cookie } });
        expect(sent.statusCode, `${key(route)} without an Origin`).toBe(403);
        expect(JSON.parse(sent.body).code).toBe("csrf-failed");
        called += 1;
      }
      if (route.role !== "public") {
        const headers = changes ? { origin: ORIGIN } : {};
        const sent = await api.inject({ method, url, headers });
        expect(sent.statusCode, `${key(route)} with no cookie`).toBe(401);
        // And in another spelling of the same path: the guard goes by the route matched.
        const spelled = await api.inject({ method, url: url.replace("/api/", "/%61pi/"), headers });
        expect(spelled.statusCode, `${key(route)} spelled with an encoded letter`).toBe(401);
        expect(spelled.headers["cache-control"]).toBe("no-store");
        called += 1;
      }
      if (route.role === "owner") {
        const sent = await api.inject({
          method,
          url,
          headers: { cookie: agent.cookie, origin: ORIGIN, [CSRF_HEADER]: agent.csrf },
        });
        expect(sent.statusCode, `${key(route)} as an agent`).toBe(403);
        expect(JSON.parse(sent.body).code).toBe("forbidden-role");
        called += 1;
      }
    }
    // Thirteen changes refused without an Origin; thirteen routes need a session, each called with none; seven are an owner's.
    expect(called).toBe(33);
  });

  test("I6: each route with an identifier answers another tenant's and nobody's alike, 404", async () => {
    const agent = await signInAs("owner-a@example.com");
    for (const [name, make] of Object.entries(CROSS_TENANT)) {
      const [method, path] = name.split(" ") as ["GET", string];
      const given = await make(b);
      const answers = [];
      for (const id of [given.theirs, "00000000-0000-4000-8000-000000000000"]) {
        const sent = await api.inject({
          method,
          url: path.replace(/:[A-Za-z]+/, id),
          headers: {
            cookie: agent.cookie,
            origin: ORIGIN,
            [CSRF_HEADER]: agent.csrf,
            ...(given.body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(given.body === undefined ? {} : { payload: JSON.stringify(given.body) }),
        });
        answers.push({ status: sent.statusCode, body: sent.body });
      }
      expect(answers[0], name).toEqual(answers[1]);
      expect(answers[0]?.status, name).toBe(404);
    }
    // I1 to I7 above fail when a route with an identifier is served without a case here.
    expect(Object.keys(CROSS_TENANT)).toHaveLength(2);
    // And the other tenant's owner is as they were: neither call reached them.
    const theirs = await administrator.query("SELECT role, removed_at FROM users WHERE id = $1", [
      await ownerOf(b),
    ]);
    expect(theirs.rows).toEqual([{ role: "owner", removed_at: null }]);
  });

  test("O1 to O4: every operation in the file, built or not, has a role, its security and the answers the guard can give it", () => {
    const file = spec();
    expect(fileProblems(file)).toEqual([]);
    const operations = Object.values(file.paths).flatMap((one) =>
      Object.entries(one).filter(([method]) => METHODS.includes(method)),
    );
    expect(operations).toHaveLength(58);
  });
});

describe("the inventory fails when it should", () => {
  const SESSION: ServedRoute = { method: "GET", path: "/api/v1/session", role: "agent" };
  const without = (file: Spec, path: string, method: string, status: string): Spec => {
    const copy = structuredClone(file);
    delete copy.paths[path]?.[method]?.responses?.[status];
    return copy;
  };
  const problemsOf = (
    served: readonly ServedRoute[],
    file: Spec = spec(),
    cases: Record<string, unknown> = {},
  ) =>
    inventoryProblems(served, file, cases, PUBLIC).filter((line) => !line.includes("not served"));

  test("I1: a route under /api/v1 with no role", () => {
    expect(problemsOf([{ ...SESSION, role: undefined as unknown as "agent" }])).toContain(
      "I1 GET /api/v1/session: no declared role",
    );
  });

  test("I2: a route the file does not have, by path or by method", () => {
    expect(problemsOf([{ method: "GET", path: "/api/v1/secrets", role: "owner" }])).toEqual([
      "I2 GET /api/v1/secrets: not in the OpenAPI file",
    ]);
    expect(problemsOf([{ ...SESSION, method: "DELETE" }])).toEqual([
      "I2 DELETE /api/v1/session: not in the OpenAPI file",
    ]);
  });

  test("I2: a parameter is written {name} in the file", () => {
    expect(
      problemsOf(
        [{ method: "GET", path: "/api/v1/conversations/:conversationId", role: "agent" }],
        spec(),
        { "GET /api/v1/conversations/:conversationId": true },
      ),
    ).toEqual([]);
  });

  test("I3: a role that is not the file's, either way", () => {
    expect(problemsOf([{ ...SESSION, role: "public" }])).toEqual([
      "I3 GET /api/v1/session: public here, agent in the file",
      "I4 GET /api/v1/session: a public route that is not on the list",
    ]);
    expect(problemsOf([{ method: "GET", path: "/api/v1/metrics", role: "agent" }])).toEqual([
      "I3 GET /api/v1/metrics: agent here, owner in the file",
    ]);
  });

  test("I4: a public route that is not on the list, and one on the list that is gone", () => {
    expect(problemsOf([{ method: "GET", path: "/internal/debug", role: "public" }])).toEqual([
      "I2 GET /internal/debug: not in the OpenAPI file",
      "I4 GET /internal/debug: a public route that is not on the list",
    ]);
    expect(inventoryProblems([], spec(), {}, PUBLIC)).toHaveLength(8);
    expect(inventoryProblems([], spec(), {}, PUBLIC)[0]).toBe(
      "I4 GET /healthz: on the list of public routes and not served",
    );
  });

  test.each([
    ["get", "/api/v1/session", "401"],
    ["get", "/api/v1/session", "429"],
    ["get", "/api/v1/session", "503"],
    ["post", "/api/v1/auth/sign-out", "403"],
    ["post", "/api/v1/auth/sign-in", "403"],
  ])("I5: %s %s without its %s in the file", (method, path, status) => {
    expect(
      problemsOf(
        [
          {
            method: method.toUpperCase(),
            path,
            role: path.endsWith("sign-in") ? "public" : "agent",
            ...(path.endsWith("sign-out") ? { neverLimited: true as const } : {}),
          },
        ],
        without(spec(), path, method, status),
      ),
    ).toEqual([`I5 ${method.toUpperCase()} ${path}: the file does not list ${status}`]);
  });

  test("I5: an agent's GET needs no 403 in the file; an owner's does", () => {
    expect(problemsOf([SESSION], without(spec(), "/api/v1/session", "get", "403"))).toEqual([]);
    expect(
      problemsOf(
        [{ method: "GET", path: "/api/v1/metrics", role: "owner" }],
        without(spec(), "/api/v1/metrics", "get", "403"),
      ),
    ).toEqual(["I5 GET /api/v1/metrics: the file does not list 403"]);
  });

  test("I6: a route with an identifier and no case", () => {
    expect(
      problemsOf([{ method: "GET", path: "/api/v1/conversations/:conversationId", role: "agent" }]),
    ).toEqual([
      "I6 GET /api/v1/conversations/:conversationId: takes an identifier and has no cross-tenant case",
    ]);
  });

  test("I7: a HEAD or OPTIONS route, and a route served twice", () => {
    expect(problemsOf([{ ...SESSION, method: "HEAD" }])).toEqual([
      "I7 HEAD /api/v1/session: a HEAD or OPTIONS route is served",
    ]);
    expect(problemsOf([{ ...SESSION, method: "OPTIONS" }])).toHaveLength(1);
    expect(problemsOf([SESSION, SESSION])).toEqual(["I7 GET /api/v1/session: served twice"]);
  });

  test("O1: an operation with no role, or another", () => {
    for (const role of [undefined, "admin"]) {
      const file = spec();
      (file.paths["/api/v1/metrics"] as Record<string, Record<string, unknown>>)["get"] = {
        ...file.paths["/api/v1/metrics"]?.["get"],
        "x-role": role,
      };
      expect(fileProblems(file)).toEqual([`O1 GET /api/v1/metrics: x-role is ${String(role)}`]);
    }
  });

  test("O2: a public operation with a security scheme; a signed-in change without the token", () => {
    const open = spec();
    (open.paths["/api/v1/auth/sign-in"] as Record<string, Record<string, unknown>>)["post"] = {
      ...open.paths["/api/v1/auth/sign-in"]?.["post"],
      security: [{ sessionCookie: [] }],
    };
    expect(fileProblems(open)).toEqual([
      "O2 POST /api/v1/auth/sign-in: a public operation names a security scheme",
    ]);
    const bare = spec();
    (bare.paths["/api/v1/auth/sign-out"] as Record<string, Record<string, unknown>>)["post"] = {
      ...bare.paths["/api/v1/auth/sign-out"]?.["post"],
      security: [{ sessionCookie: [] }],
    };
    expect(fileProblems(bare)).toEqual([
      "O2 POST /api/v1/auth/sign-out: does not name the session cookie and the forgery token",
    ]);
  });

  test.each([
    ["get", "/api/v1/metrics", "401"],
    ["get", "/api/v1/metrics", "403"],
    ["get", "/api/v1/metrics", "429"],
    ["post", "/api/v1/users", "503"],
    ["get", "/api/v1/conversations/{conversationId}", "404"],
  ])("O3: %s %s, not built, without its %s", (method, path, status) => {
    expect(fileProblems(without(spec(), path, method, status))).toEqual([
      `O3 ${method.toUpperCase()} ${path}: does not list ${status}`,
    ]);
  });

  test("I5, O3: signing out is the one route never refused by the count, and the file gives it no 429", () => {
    const out: ServedRoute = { method: "POST", path: "/api/v1/auth/sign-out", role: "agent" };
    expect(problemsOf([out], without(spec(), "/api/v1/auth/sign-out", "post", "x"))).toEqual([
      "I5 POST /api/v1/auth/sign-out: the file does not list 429",
      "I5 the routes never refused by the count are none",
    ]);
    expect(problemsOf([{ ...out, neverLimited: true }])).toEqual([]);
    expect(
      problemsOf([
        { ...out, neverLimited: true },
        { ...SESSION, neverLimited: true },
      ]),
    ).toEqual([
      "I5 the routes never refused by the count are POST /api/v1/auth/sign-out, GET /api/v1/session",
    ]);
    const file = spec();
    const responses = file.paths["/api/v1/auth/sign-out"]?.["post"]?.responses as Record<
      string,
      unknown
    >;
    responses["429"] = { description: "x" };
    expect(fileProblems(file)).toEqual([
      "O3 POST /api/v1/auth/sign-out: lists a 429 it is never given",
    ]);
    expect(problemsOf([{ ...out, neverLimited: true }], file)).toEqual([]);
  });

  test("O4: a health route that lists 429", () => {
    const file = spec();
    const health = file.paths["/healthz"]?.["get"]?.responses as Record<string, unknown>;
    health["429"] = { description: "x" };
    expect(fileProblems(file)).toEqual(["O4 GET /healthz: a health route lists 429"]);
  });
});
