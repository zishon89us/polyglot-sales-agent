// Who may call what (M4 unit U5): the checks G1 to G6 in their order, and
// what may not be registered, by the case numbers of the design note
// docs/design/notes/m4-u5-roles-and-routes.md. No database: the session
// comes from a stand-in for signing in, and the routes are made here,
// since no route for an owner alone or with an identifier is built yet.

import { logTo } from "@polyglot-sales-agent/core";
import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, test } from "vitest";
import {
  BODY_LIMIT,
  CSRF_HEADER,
  dashboardRoutes,
  type LiveSession,
  refusal,
  type SessionSource,
  sessionOf,
  unmatchedPath,
} from "./guard.ts";
import { createApiServer } from "./server.ts";
import { SessionLimiter } from "./session-limit.ts";

const ORIGIN = "https://dashboard.example.com";
const CSRF = Buffer.alloc(32, 7);
const ID = "1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e";
const session = (role: "owner" | "agent", sessionId = `session of the ${role}`): LiveSession => ({
  kind: "live",
  sessionId,
  tenantId: "aaaaaaaa-0000-4000-8000-000000000000",
  user: { id: `${role}-id`, email: `${role}@example.com`, role, displayName: null },
  csrfToken: new Uint8Array(CSRF),
  expiresAt: new Date(0),
});

const lines: Record<string, unknown>[] = [];
const log = logTo("api", (line) => lines.push(JSON.parse(line)));
let ran: string[] = [];
let lookups = 0;
let clock = 0;
/** What the stand-in for signing in answers for a cookie: by the cookie's value. */
const signedIn: SessionSource = {
  origin: ORIGIN,
  clearedCookie: "session=; Max-Age=0",
  session: async (request) => {
    lookups += 1;
    const cookie = request.headers.cookie;
    if (cookie === undefined) {
      return "none";
    }
    if (cookie.startsWith("owner") || cookie.startsWith("agent")) {
      const [role, id] = cookie.split("=") as ["owner" | "agent", string | undefined];
      return session(role, id);
    }
    if (cookie === "fault") {
      throw Object.assign(new Error("no connection for owner@example.com"), { code: "08006" });
    }
    return "ended";
  },
};

/** A server with one route of each kind, each recording that its code ran. */
async function serve(
  options: { attach?: SessionSource | null; limiter?: SessionLimiter } = {},
): Promise<FastifyInstance> {
  const server = createApiServer({
    trustedProxies: false,
    log,
    sessionLimitNow: () => clock,
    ...(options.limiter === undefined ? {} : { sessionLimiter: options.limiter }),
  });
  if (options.attach !== null) {
    server.dashboard.attach(options.attach ?? signedIn);
  }
  await dashboardRoutes(server, (scope) => {
    for (const role of ["public", "agent", "owner"] as const) {
      for (const method of ["GET", "POST"] as const) {
        scope.route({
          method,
          url: `/${role}-things`,
          config: { role },
          handler: async (request, reply) => {
            ran.push(`${method} ${role}`);
            return reply.send(role === "public" ? {} : { user: sessionOf(request).user.id });
          },
        });
      }
    }
    scope.get("/open/:thingId", { config: { role: "public" } }, async (_request, reply) => {
      ran.push("GET open thing");
      return reply.send({});
    });
    scope.get("/things/:thingId", { config: { role: "agent" } }, async (request, reply) => {
      ran.push("GET thing");
      return reply.send({ id: (request.params as { thingId: string }).thingId });
    });
    scope.post(
      "/owner-things/:thingId/parts/:partId",
      { config: { role: "owner" } },
      async (_request, reply) => {
        ran.push("POST part");
        return reply.send({});
      },
    );
    scope.post(
      "/leave",
      { config: { role: "agent", neverLimited: true } },
      async (_request, reply) => {
        ran.push("POST leave");
        return reply.code(204).send();
      },
    );
    scope.setNotFoundHandler((_request, reply) => {
      ran.push("the scope's own not-found");
      return reply.code(404).send({ from: "the scope" });
    });
  });
  await server.ready();
  return server;
}

interface Call {
  readonly cookie?: string;
  readonly origin?: string | null;
  readonly csrf?: string | null;
  readonly body?: unknown;
  readonly raw?: string;
}
async function call(server: FastifyInstance, method: string, path: string, given: Call = {}) {
  const changes = method !== "GET";
  const headers: Record<string, string> = {};
  if (given.cookie !== undefined) {
    headers["cookie"] = given.cookie;
  }
  if (changes && given.origin !== null) {
    headers["origin"] = given.origin ?? ORIGIN;
  }
  if (changes && given.csrf !== null) {
    headers[CSRF_HEADER] = given.csrf ?? CSRF.toString("base64url");
  }
  if (given.body !== undefined || given.raw !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await server.inject({
    method: method as "GET",
    url: `/api/v1${path}`,
    headers,
    ...(given.raw !== undefined
      ? { payload: given.raw }
      : given.body === undefined
        ? {}
        : { payload: JSON.stringify(given.body) }),
  });
  return {
    status: response.statusCode,
    code: response.body === "" ? undefined : (JSON.parse(response.body).code as string | undefined),
    body: response.body === "" ? {} : (JSON.parse(response.body) as Record<string, unknown>),
    headers: response.headers,
  };
}

beforeEach(() => {
  ran = [];
  lookups = 0;
  clock = 0;
  lines.length = 0;
});

describe("a role on every route (C1 to C8)", () => {
  test("C1, C3: an owner on an owner's route, and an agent on an agent's, run, and the route is given the session", async () => {
    const server = await serve();
    for (const method of ["GET", "POST"]) {
      expect((await call(server, method, "/owner-things", { cookie: "owner" })).body).toEqual({
        user: "owner-id",
      });
      expect((await call(server, method, "/agent-things", { cookie: "agent" })).body).toEqual({
        user: "agent-id",
      });
      expect((await call(server, method, "/agent-things", { cookie: "owner" })).status).toBe(200);
    }
    expect(ran).toHaveLength(6);
  });

  test("C2, C8: an agent on an owner's route is 403 forbidden-role, by GET and by POST, whatever the body or the identifier, and the route's code does not run", async () => {
    const server = await serve();
    const refused = [
      await call(server, "GET", "/owner-things", { cookie: "agent" }),
      await call(server, "POST", "/owner-things", { cookie: "agent", body: { any: "thing" } }),
      // A body that could not be read: the role is refused before it is looked at.
      await call(server, "POST", "/owner-things", { cookie: "agent", raw: "{" }),
      // An identifier that names nothing, and one that is not an identifier: the same.
      await call(server, "POST", `/owner-things/${ID}/parts/${ID}`, { cookie: "agent" }),
      await call(server, "POST", "/owner-things/x/parts/y", { cookie: "agent" }),
    ];
    for (const sent of refused) {
      expect(sent.status).toBe(403);
      expect(sent.body).toEqual({
        type: "about:blank",
        title: "Your role does not allow this",
        status: 403,
        code: "forbidden-role",
      });
      expect(sent.headers["cache-control"]).toBe("no-store");
    }
    expect(ran).toEqual([]);
  });

  test("C4: nobody signed in is 401 on an agent's and an owner's route; a cookie that is no session is 401 and cleared", async () => {
    const server = await serve();
    for (const path of ["/agent-things", "/owner-things"]) {
      for (const method of ["GET", "POST"]) {
        const none = await call(server, method, path);
        expect(none.status).toBe(401);
        expect(none.code).toBe("unauthenticated");
        expect(none.headers["set-cookie"]).toBeUndefined();
        const ended = await call(server, method, path, { cookie: "stale" });
        expect(ended.status).toBe(401);
        expect(ended.headers["set-cookie"]).toBe("session=; Max-Age=0");
      }
    }
    expect(ran).toEqual([]);
  });

  test("C5: the role is the one of this request: an owner made an agent is refused at the next", async () => {
    const server = await serve();
    // The stand-in reads the role from the cookie, as signing in reads it from the user's row each time.
    expect((await call(server, "GET", "/owner-things", { cookie: "owner=same" })).status).toBe(200);
    expect((await call(server, "GET", "/owner-things", { cookie: "agent=same" })).status).toBe(403);
  });

  test("C6, G3 before G5: an agent without the token on an owner's route is told of the token, not of the role", async () => {
    const server = await serve();
    for (const csrf of [null, "short", Buffer.alloc(32, 8).toString("base64url")]) {
      const sent = await call(server, "POST", "/owner-things", { cookie: "agent", csrf });
      expect(sent.status).toBe(403);
      expect(sent.code).toBe("csrf-failed");
    }
    // A GET needs no token.
    expect(
      (await call(server, "GET", "/agent-things", { cookie: "agent", csrf: null })).status,
    ).toBe(200);
    expect(ran).toEqual(["GET agent"]);
  });

  test("C7: a public route runs for anybody, and no session is looked up for it, cookie or not", async () => {
    const server = await serve();
    expect((await call(server, "GET", "/public-things")).status).toBe(200);
    expect(
      (await call(server, "POST", "/public-things", { cookie: "owner", csrf: null })).status,
    ).toBe(200);
    expect((await call(server, "POST", "/public-things", { cookie: "fault" })).status).toBe(200);
    expect(lookups).toBe(0);
    // G1 holds for it all the same.
    expect((await call(server, "POST", "/public-things", { origin: null })).code).toBe(
      "csrf-failed",
    );
    expect(ran).toHaveLength(3);
  });

  test("the order: the origin (G1), then the session (G2), then the token (G3), then the count (G4), then the role (G5), then the identifier (G6)", async () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 });
    const server = await serve({ limiter });
    const path = "/owner-things/not-an-id/parts/also-not";
    // Everything wrong at once: the origin is what is said.
    expect((await call(server, "POST", path, { origin: null, csrf: null })).code).toBe(
      "csrf-failed",
    );
    expect(lookups).toBe(0);
    // The origin right: there is no session.
    expect((await call(server, "POST", path, { csrf: null })).code).toBe("unauthenticated");
    // A session: the token is missing.
    expect((await call(server, "POST", path, { cookie: "agent=s", csrf: null })).code).toBe(
      "csrf-failed",
    );
    // The token right: one is counted, and the role is wrong.
    expect((await call(server, "POST", path, { cookie: "agent=s" })).code).toBe("forbidden-role");
    // Over the count: that is said before the role.
    expect((await call(server, "POST", path, { cookie: "agent=s" })).code).toBe("rate-limited");
    // An owner, under the count: the identifier is not one.
    expect((await call(server, "POST", path, { cookie: "owner=t" })).code).toBe("not-found");
    expect(ran).toEqual([]);
  });
});

describe("a route that may not be there (C9 to C12)", () => {
  test("C9: on a server built without signing in, an agent's and an owner's route are 503, a public one runs, and nothing that changes anything passes", async () => {
    const server = await serve({ attach: null });
    for (const path of ["/agent-things", "/owner-things"]) {
      const sent = await call(server, "GET", path, { cookie: "owner" });
      expect(sent.status).toBe(503);
      expect(sent.code).toBe("unavailable");
    }
    expect((await call(server, "GET", "/public-things")).status).toBe(200);
    // With no dashboard's origin to hold a request to, every change is refused.
    expect((await call(server, "POST", "/public-things")).code).toBe("csrf-failed");
    expect((await call(server, "POST", "/owner-things", { cookie: "owner" })).code).toBe(
      "csrf-failed",
    );
    expect(ran).toEqual(["GET public"]);
    expect(() => server.dashboard.attach(signedIn)).not.toThrow();
    expect(() => server.dashboard.attach(signedIn)).toThrow("set up once");
  });

  test("C10: a request that matches a route under /api/v1 with no role is 503, with a line, and its code does not run", async () => {
    const server = createApiServer({ trustedProxies: false, log });
    server.dashboard.attach(signedIn);
    let reached = false;
    // Past the refusal at registration, as only a test can: a hook that runs after the
    // guard's own takes the role off the route before the server keeps it.
    server.addHook("onRoute", (route) => {
      delete (route.config as { role?: string }).role;
    });
    server.get("/api/v1/slipped", { config: { role: "agent" } }, async (_request, reply) => {
      reached = true;
      return reply.send({});
    });
    await server.ready();
    const sent = await server.inject({ url: "/api/v1/slipped", headers: { cookie: "owner" } });
    expect(sent.statusCode).toBe(503);
    expect(JSON.parse(sent.body).code).toBe("unavailable");
    expect(reached).toBe(false);
    expect(lines.filter((line) => line["event"] === "dashboard-unavailable")).toEqual([
      expect.objectContaining({ level: "error", code: "route-has-no-role" }),
    ]);
  });

  test.each([
    ["no role", "/api/v1/things", undefined],
    ["a role that is none of the three", "/api/v1/things", "admin"],
    ["a wildcard outside", "/*", "public"],
    ["a wildcard deeper outside", "/files/*", undefined],
    ["a parameter where /api could be", "/:a/:b", undefined],
    ["a parameter where v1 could be", "/api/:version/things", undefined],
    ["a parameter at the very start", "/:anything", undefined],
    ["/api/v1 itself", "/api/v1", "agent"],
    ["a trailing slash", "/api/v1/things/", "agent"],
    ["only the slash", "/api/v1/", "agent"],
  ])(
    "C11: a route with %s is not registered, and the server does not start",
    async (_name, url, role) => {
      expect(refusal(url, role)).toEqual(expect.any(String));
      const server = createApiServer({ trustedProxies: false });
      expect(() =>
        server.get(
          url,
          { config: role === undefined ? {} : { role: role as "agent" } },
          async () => ({}),
        ),
      ).toThrow(url);
      await server.ready();
      expect(server.dashboard.routes).toEqual([]);
    },
  );

  test.each([
    ["/healthz", undefined],
    ["/webhooks/whatsapp", undefined],
    ["/webhooks/:channel", undefined],
    ["/apiary/:id", undefined],
    ["/api/v10/:id", undefined],
    ["/api/v1/things", "agent"],
    ["/api/v1/things/:thingId", "owner"],
    ["/api/v1/files/*", "public"],
  ])("C11: %s may be registered", (url, role) => {
    expect(refusal(url, role)).toBeUndefined();
  });

  test("a route registered at a scope's own root, which the server would also serve with a slash, is refused", async () => {
    const server = createApiServer({ trustedProxies: false });
    server.register(
      async (scope) => {
        scope.get("/", { config: { role: "agent" } }, async () => ({}));
      },
      { prefix: "/api/v1/things" },
    );
    await expect(server.ready()).rejects.toThrow("slash");
  });

  test("C12: a path under /api/v1 that matches nothing is 404 from the guard, not from the scope's own handler; a change without the origin is 403", async () => {
    const server = await serve();
    for (const cookie of [undefined, "owner"]) {
      const sent = await call(server, "GET", "/nothing", cookie === undefined ? {} : { cookie });
      expect(sent.status).toBe(404);
      expect(sent.body).toEqual({
        type: "about:blank",
        title: "No such route",
        status: 404,
        code: "not-found",
      });
      expect(sent.headers["cache-control"]).toBe("no-store");
    }
    expect((await call(server, "DELETE", "/nothing", { origin: null })).code).toBe("csrf-failed");
    expect((await call(server, "DELETE", "/nothing")).code).toBe("not-found");
    // A method the route does not have is a path that matches nothing.
    expect((await call(server, "PUT", "/agent-things", { cookie: "agent" })).status).toBe(404);
    expect(ran).toEqual([]);
    expect(lookups).toBe(0);
  });
});

describe("another spelling of a path", () => {
  const inject = (server: FastifyInstance, method: string, url: string) =>
    server.inject({ method: method as "GET", url, headers: { cookie: "agent" } });

  test("a route called with an encoded letter, or in the absolute form, is held as the route it is", async () => {
    const server = await serve();
    for (const url of [
      "/%61pi/v1/owner-things",
      "/api/v1/%6Fwner-things",
      "/api/%76%31/owner-things?x=1",
      "http://dashboard.example.com/api/v1/owner-things",
    ]) {
      const sent = await inject(server, "GET", url);
      expect(sent.statusCode, url).toBe(403);
      expect(JSON.parse(sent.body).code, url).toBe("forbidden-role");
      expect(sent.headers["cache-control"], url).toBe("no-store");
    }
    const none = await server.inject({ method: "GET", url: "/%61pi/v1/agent-things" });
    expect(none.statusCode).toBe(401);
    expect(none.headers["cache-control"]).toBe("no-store");
    expect(ran).toEqual([]);
  });

  test("C12 in another spelling: a path that matches nothing is still the guard's, G1 first, and the scope's own handler does not run", async () => {
    const server = await serve();
    for (const url of [
      "/%61pi/v1/nothing",
      "/api/v1",
      "/api/v1?x",
      "http://dashboard.example.com/api/v1/nothing",
      "/api/v1/agent-things/",
    ]) {
      const changed = await inject(server, "DELETE", url);
      expect(changed.statusCode, url).toBe(403);
      expect(JSON.parse(changed.body).code, url).toBe("csrf-failed");
      const read = await inject(server, "GET", url);
      expect(read.statusCode, url).toBe(404);
      expect(JSON.parse(read.body).title, url).toBe("No such route");
      expect(read.headers["cache-control"], url).toBe("no-store");
    }
    // Outside, nothing of the guard's: the server's own 404, with no header of the guard's.
    const outside = await inject(server, "DELETE", "/api/v2/nothing");
    expect(outside.statusCode).toBe(404);
    expect(outside.headers["cache-control"]).toBeUndefined();
    expect(ran).toEqual([]);
    expect(lookups).toBe(0);
  });

  test("unmatchedPath: the path as the router reads it", () => {
    expect(unmatchedPath("/api/v1/x?y=/z")).toBe("/api/v1/x");
    expect(unmatchedPath("/%61pi/v1/x#f")).toBe("/api/v1/x");
    expect(unmatchedPath("HTTPS://host.example:8443/api/v1/x")).toBe("/api/v1/x");
    expect(unmatchedPath("http://host.example")).toBe("/");
    // One that cannot be decoded is taken as it came.
    expect(unmatchedPath("/api/v1/%zz")).toBe("/api/v1/%zz");
  });
});

describe("what the server's own hooks still do for a request the guard refuses", () => {
  test("its line in the log has an identifier of its own", async () => {
    const server = await serve();
    expect((await call(server, "GET", "/agent-things")).status).toBe(401);
    expect((await call(server, "GET", "/owner-things", { cookie: "agent" })).status).toBe(403);
    const requests = lines.filter((line) => line["event"] === "request");
    expect(requests.map((line) => (line["n"] as { status: number }).status)).toEqual([401, 403]);
    for (const line of requests) {
      expect(line["requestId"]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
    expect(new Set(requests.map((line) => line["requestId"])).size).toBe(2);
  });

  test("a body in a scope of the dashboard's is 16 KiB at most", async () => {
    const server = await serve();
    const body = (bytes: number) => ({ raw: JSON.stringify({ a: "x".repeat(bytes - 8) }) });
    expect((await call(server, "POST", "/public-things", body(BODY_LIMIT))).status).toBe(200);
    const over = await call(server, "POST", "/public-things", body(BODY_LIMIT + 1));
    expect(over.status).toBe(400);
    expect(over.code).toBe("malformed");
    expect(ran).toEqual(["POST public"]);
  });
});

describe("an identifier in the path (G6)", () => {
  test("a public route with an identifier is held to its form too", async () => {
    const server = await serve();
    expect((await call(server, "GET", `/open/${ID}`)).status).toBe(200);
    expect((await call(server, "GET", "/open/not-one")).status).toBe(404);
    expect(ran).toEqual(["GET open thing"]);
    expect(lookups).toBe(0);
  });

  test("one that has the form of one reaches the route; one that has not is 404 with no lookup by the route", async () => {
    const server = await serve();
    expect((await call(server, "GET", `/things/${ID}`, { cookie: "agent" })).body).toEqual({
      id: ID,
    });
    for (const value of [
      "1",
      "not-an-id",
      ID.toUpperCase(),
      `${ID}x`,
      ID.replace("-", ""),
      "%27%3B%20DROP%20TABLE%20users",
    ]) {
      const sent = await call(server, "GET", `/things/${value}`, { cookie: "agent" });
      expect(sent.status, value).toBe(404);
      expect(sent.body, value).toEqual({
        type: "about:blank",
        title: "No such resource",
        status: 404,
        code: "not-found",
      });
    }
    // Each of two identifiers is held to it.
    expect(
      (await call(server, "POST", `/owner-things/${ID}/parts/nope`, { cookie: "owner" })).status,
    ).toBe(404);
    expect(
      (await call(server, "POST", `/owner-things/${ID}/parts/${ID}`, { cookie: "owner" })).status,
    ).toBe(200);
    expect(ran).toEqual(["GET thing", "POST part"]);
  });
});

describe("the count over HTTP (G4; L1, L2, L7, L9)", () => {
  test("L1, L2: every request of a session is counted, a GET and a refused one too; over the limit it is 429 with Retry-After and the route does not run", async () => {
    const limiter = new SessionLimiter({ limit: 3, windowMs: 60_000, sessions: 10 });
    const server = await serve({ limiter });
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(200);
    // Refused for its role, and counted.
    expect((await call(server, "GET", "/owner-things", { cookie: "agent=s" })).status).toBe(403);
    // Refused by the route's own code (a path that is not an identifier), and counted.
    expect((await call(server, "GET", "/things/x", { cookie: "agent=s" })).status).toBe(404);
    clock = 20_000;
    ran = [];
    const held = await call(server, "POST", "/agent-things", { cookie: "agent=s" });
    expect(held.status).toBe(429);
    expect(held.body).toEqual({
      type: "about:blank",
      title: "Too many attempts; try again later",
      status: 429,
      code: "rate-limited",
    });
    expect(held.headers["retry-after"]).toBe("40");
    expect(ran).toEqual([]);
    // L5: another session of the same user is counted apart.
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=other" })).status).toBe(
      200,
    );
    // L3: a minute after the first, one more is taken.
    clock = 60_000;
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(200);
  });

  test("a request that never had a session, or failed the token, is not counted for anybody", async () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 });
    const server = await serve({ limiter });
    await call(server, "GET", "/agent-things");
    await call(server, "GET", "/agent-things", { cookie: "stale" });
    await call(server, "POST", "/agent-things", { cookie: "agent=s", csrf: null });
    await call(server, "POST", "/agent-things", { cookie: "agent=s", origin: null });
    await call(server, "GET", "/public-things", { cookie: "agent=s" });
    expect(limiter.size).toBe(0);
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(200);
  });

  test("L7: a request refused by the count has still used the session, which does not go idle", async () => {
    const limiter = new SessionLimiter({ limit: 1, windowMs: 60_000, sessions: 10 });
    const server = await serve({ limiter });
    await call(server, "GET", "/agent-things", { cookie: "agent=s" });
    lookups = 0;
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(429);
    // The session was looked up, which is where its last use is written.
    expect(lookups).toBe(1);
  });

  test("L9: signing out is counted and never refused by the count", async () => {
    const limiter = new SessionLimiter({ limit: 2, windowMs: 60_000, sessions: 10 });
    const server = await serve({ limiter });
    await call(server, "GET", "/agent-things", { cookie: "agent=s" });
    await call(server, "GET", "/agent-things", { cookie: "agent=s" });
    expect((await call(server, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(429);
    expect((await call(server, "POST", "/leave", { cookie: "agent=s" })).status).toBe(204);
    // Counted: under the limit, a sign-out takes a place like any request.
    const fresh = await serve({
      limiter: new SessionLimiter({ limit: 2, windowMs: 60_000, sessions: 10 }),
    });
    await call(fresh, "POST", "/leave", { cookie: "agent=s" });
    await call(fresh, "POST", "/leave", { cookie: "agent=s" });
    expect((await call(fresh, "GET", "/agent-things", { cookie: "agent=s" })).status).toBe(429);
  });
});

describe("faults, and what a scope gets", () => {
  test("a fault in finding the session is 503 unavailable from the scope's handler, with a line that holds a code and none of the error's words", async () => {
    const server = await serve();
    const sent = await call(server, "GET", "/agent-things", { cookie: "fault" });
    expect(sent.status).toBe(503);
    expect(sent.code).toBe("unavailable");
    expect(JSON.stringify(sent.body)).not.toContain("example.com");
    expect(lines.filter((line) => line["event"] === "dashboard-unavailable")).toEqual([
      expect.objectContaining({ level: "error", code: "08006" }),
    ]);
    expect(JSON.stringify(lines)).not.toContain("example.com");
  });

  test("a route that asks for a session it was not given is the route's mistake", async () => {
    const server = createApiServer({ trustedProxies: false, log });
    server.dashboard.attach(signedIn);
    await dashboardRoutes(server, (scope) => {
      scope.get("/mistake", { config: { role: "public" } }, async (request, reply) =>
        reply.send({ user: sessionOf(request).user.id }),
      );
    });
    const sent = await server.inject({ url: "/api/v1/mistake", headers: { cookie: "owner" } });
    expect(sent.statusCode).toBe(503);
  });

  test("the server lists every route registered on it, with its role; one outside /api/v1 is public", async () => {
    const server = createApiServer({ trustedProxies: false });
    server.get("/elsewhere", async () => ({}));
    await dashboardRoutes(server, (scope) => {
      scope.get("/owner-things", { config: { role: "owner" } }, async () => ({}));
      scope.post("/leave", { config: { role: "agent", neverLimited: true } }, async () => ({}));
      scope.get("/things/:thingId", { config: { role: "agent" } }, async () => ({}));
    });
    await server.ready();
    expect(server.dashboard.routes).toContainEqual({
      method: "GET",
      path: "/api/v1/owner-things",
      role: "owner",
    });
    expect(server.dashboard.routes).toContainEqual({
      method: "POST",
      path: "/api/v1/leave",
      role: "agent",
      neverLimited: true,
    });
    expect(server.dashboard.routes).toContainEqual({
      method: "GET",
      path: "/api/v1/things/:thingId",
      role: "agent",
    });
    expect(server.dashboard.routes).toContainEqual({
      method: "GET",
      path: "/elsewhere",
      role: "public",
    });
    expect(server.dashboard.routes).toHaveLength(4);
  });

  test("a route registered for several methods at once is listed once for each", async () => {
    const server = createApiServer({ trustedProxies: false });
    server.route({
      method: ["GET", "POST", "DELETE"],
      url: "/api/v1/many",
      config: { role: "owner" },
      handler: async () => ({}),
    });
    await server.ready();
    expect(server.dashboard.routes).toEqual(
      ["GET", "POST", "DELETE"].map((method) => ({ method, path: "/api/v1/many", role: "owner" })),
    );
  });
});
