// Who may call what (M4 unit U5): the design note
// docs/design/notes/m4-u5-roles-and-routes.md, whose rule numbers the
// comments and the tests use. Every route under `/api/v1` declares a
// role, and one hook holds every request there to the checks G1 to G6,
// in that order, before the route's own code and before its body is
// read.
//
// It is put on the server as the server is made, before any route and
// whether or not signing in is set up: a hook added later does not reach
// a scope made earlier. With signing in not set up, a route that needs a
// session answers 503: closed, not open.

import { timingSafeEqual } from "node:crypto";
import { errorCode, type Log } from "@polyglot-sales-agent/core";
import type { SessionUse } from "@polyglot-sales-agent/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HashGateBusy } from "./hash-gate.ts";
import { type SessionCount, SessionLimiter } from "./session-limit.ts";

export const API_PREFIX = "/api/v1";
/** The header a signed-in page sends back with each change (ADR 0008, "Forgery protection"). */
export const CSRF_HEADER = "x-csrf-token";
/** A JSON body of the dashboard's is small: a few fields, a password of at most 1,024 bytes. */
export const BODY_LIMIT = 16 * 1024;
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
/** 32 bytes as the 43 characters a cookie or a header carries. */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `public`: anybody. `agent`: any signed-in user of the tenant. `owner`: one whose role, read at this request, is owner. */
export type Role = "public" | "agent" | "owner";
const ROLES: readonly unknown[] = ["public", "agent", "owner"];

declare module "fastify" {
  interface FastifyContextConfig {
    /** Who may call the route. Required under `/api/v1`: a route there without it is not registered. */
    role?: Role;
    /** Counted for the session and never refused by the count: for signing out alone (G4, L9). */
    neverLimited?: true;
  }
  interface FastifyInstance {
    dashboard: Dashboard;
  }
}

/** The request's session, on a route that is `agent` or `owner`. */
export type LiveSession = Extract<SessionUse, { kind: "live" }>;

export interface Problem {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfter?: number;
  readonly errors?: readonly { field: string; message: string; allowed?: string }[];
}

export function send(reply: FastifyReply, problem: Problem): FastifyReply {
  if (problem.retryAfter !== undefined) {
    reply.header("retry-after", String(problem.retryAfter));
  }
  return reply
    .code(problem.status)
    .type("application/problem+json")
    .send({
      type: "about:blank",
      title: problem.title,
      status: problem.status,
      code: problem.code,
      ...(problem.errors === undefined ? {} : { errors: problem.errors }),
    });
}

export const MALFORMED: Problem = {
  status: 400,
  code: "malformed",
  title: "The request could not be read",
};
export const UNAUTHENTICATED: Problem = {
  status: 401,
  code: "unauthenticated",
  title: "Sign in to continue",
};
export const CSRF_FAILED: Problem = {
  status: 403,
  code: "csrf-failed",
  title: "The request did not come from the dashboard",
};
const FORBIDDEN_ROLE: Problem = {
  status: 403,
  code: "forbidden-role",
  title: "Your role does not allow this",
};
/** One answer for what is not there and what is another tenant's (section 5). */
export const NOT_FOUND: Problem = { status: 404, code: "not-found", title: "No such resource" };
const UNAVAILABLE: Problem = {
  status: 503,
  code: "unavailable",
  title: "The request could not be handled; send it again",
};
export const rateLimited = (retryAfter: number): Problem => ({
  status: 429,
  code: "rate-limited",
  title: "Too many attempts; try again later",
  retryAfter,
});
export const busy = (retryAfter: number): Problem => ({
  status: 503,
  code: "busy",
  title: "Too much is being done at once; try again shortly",
  retryAfter,
});

/** What signing in gives the guard, when it is set up (`auth.ts`). */
export interface SessionSource {
  /** The dashboard's origin (F1). Not set: every request that changes something is refused. */
  readonly origin: string | undefined;
  /** The request's session (N1 to N6): none sent, one sent that is no live session, or a live one. */
  session(request: FastifyRequest): Promise<LiveSession | "none" | "ended">;
  /** The `Set-Cookie` value that clears the session cookie. */
  readonly clearedCookie: string;
}

/** One route as the server serves it. A route outside `/api/v1` is `public`. */
export interface ServedRoute {
  readonly method: string;
  readonly path: string;
  readonly role: Role;
  /** Set on a route the session's count never refuses (G4). */
  readonly neverLimited?: true;
}

/**
 * The path of a request that matched no route, as the router would read
 * it: without a scheme and host, without a query, and decoded. A path
 * that cannot be decoded is taken as it came.
 */
export function unmatchedPath(url: string): string {
  const path =
    (url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/)[0] as string) || "/";
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Whether a request is the guard's: by the route it matched, or by its path if it matched none. */
function guarded(request: FastifyRequest): boolean {
  if (!request.is404) {
    return underApi(request.routeOptions.url ?? "");
  }
  const path = unmatchedPath(request.url);
  // `/api/v1` itself is no route (the registration refuses it) and is answered here too.
  return underApi(path) || path === API_PREFIX;
}

/** G6: whether an identifier in the path has not the form of one. */
function badIdentifier(request: FastifyRequest): boolean {
  return Object.values((request.params ?? {}) as Record<string, unknown>).some(
    (value) => typeof value !== "string" || !UUID.test(value),
  );
}

export interface Dashboard {
  /** Every route registered on the server, in order (I1 to I8 read it). */
  readonly routes: readonly ServedRoute[];
  /** Called once by signing in, when it is set up. */
  attach(source: SessionSource): void;
  /** For a scope's `setErrorHandler`: a full hash gate and a lock waited for too long are 503 `busy`. */
  readonly errorHandler: (
    error: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
  ) => FastifyReply;
}

/** Whether a pattern or a path is under `/api/v1`: that prefix, a slash, and more. */
export const underApi = (path: string): boolean => path.startsWith(`${API_PREFIX}/`);

/** A lock that was waited for three seconds (the API's design, section 7; P7). */
const lockTimedOut = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === "55P03";

const LIVE = Symbol("the request's session");

/**
 * The session of a request to an `agent` or `owner` route. The guard has
 * put it there before the route's code runs; on any other route there is
 * none, and asking is a mistake in the route.
 */
export function sessionOf(request: FastifyRequest): LiveSession {
  const session = (request as { [LIVE]?: LiveSession })[LIVE];
  if (session === undefined) {
    throw new Error("this route has no session: it is not declared agent or owner");
  }
  return session;
}

/**
 * Why a route may not be registered (section 2), or `undefined`. No path
 * under `/api/v1` is to be served by a pattern that is not under it, or
 * under a second spelling, or without a role.
 */
export function refusal(path: string, role: unknown): string | undefined {
  if (underApi(path)) {
    if (path.endsWith("/")) {
      return "a route under /api/v1 does not end in a slash";
    }
    return ROLES.includes(role) ? undefined : "a route under /api/v1 declares its role";
  }
  if (path === API_PREFIX) {
    return "/api/v1 itself is not a route";
  }
  if (path.includes("*")) {
    return "a route outside /api/v1 has no wildcard";
  }
  const parameter = path.indexOf(":");
  if (parameter >= 0 && `${API_PREFIX}/`.startsWith(path.slice(0, parameter))) {
    return "a route outside /api/v1 could serve a path under it";
  }
  return undefined;
}

export interface GuardOptions {
  readonly log?: Log;
  /** For tests. Left out: 300 a minute, 10,000 sessions. */
  readonly limiter?: SessionLimiter;
  /** For tests: the limiter's clock, in milliseconds. Left out: the process's. */
  readonly now?: () => number;
}

/** Puts the guard on a server that has no route yet. Called by `createApiServer` alone. */
export function installGuard(app: FastifyInstance, options: GuardOptions = {}): void {
  const routes: ServedRoute[] = [];
  const limiter = options.limiter ?? new SessionLimiter();
  const now = options.now ?? Date.now;
  let source: SessionSource | undefined;

  const errorHandler = (
    error: unknown,
    _request: FastifyRequest,
    reply: FastifyReply,
  ): FastifyReply => {
    if (error instanceof HashGateBusy) {
      return send(reply, busy(5));
    }
    if (lockTimedOut(error)) {
      return send(reply, busy(1));
    }
    const code = (error as { code?: unknown } | null)?.code;
    const status = (error as { statusCode?: unknown } | null)?.statusCode;
    if (
      typeof code === "string" &&
      code.startsWith("FST_ERR_") &&
      typeof status === "number" &&
      status >= 400 &&
      status < 500
    ) {
      return send(reply, MALFORMED);
    }
    // A code, never the error's words: they can hold what a request sent.
    options.log?.({ level: "error", event: "dashboard-unavailable", code: errorCode(error) });
    return send(reply, UNAVAILABLE);
  };

  app.decorate("dashboard", {
    routes,
    attach(given: SessionSource) {
      if (source !== undefined) {
        throw new Error("signing in is set up once");
      }
      source = given;
    },
    errorHandler,
  });

  // A route that may not be registered stops the server from starting.
  app.addHook("onRoute", (route) => {
    const role = (route.config as { role?: unknown } | undefined)?.role;
    // A route at a prefixed scope's own root is also served with a slash
    // after it, a second spelling that this hook is not told of.
    const atRoot = underApi(route.url) && route.prefix !== "" && route.url === route.prefix;
    const why = atRoot
      ? "a route under /api/v1 is not a scope's own root, which is also served with a slash"
      : refusal(route.url, role);
    if (why !== undefined) {
      throw new Error(`${why}: ${route.url}`);
    }
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      routes.push({
        method: method.toUpperCase(),
        path: route.url,
        role: underApi(route.url) ? (role as Role) : "public",
        ...((route.config as { neverLimited?: unknown } | undefined)?.neverLimited === true
          ? { neverLimited: true as const }
          : {}),
      });
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    // By the route the router matched, never by the request's own
    // spelling of its path, which can be encoded or in the absolute form.
    if (!guarded(request)) {
      return undefined;
    }
    const changes = !SAFE.has(request.method);
    // G1: a request that changes something comes from the dashboard's own
    // pages, or is refused before anything of it is read.
    if (changes && (source?.origin === undefined || request.headers.origin !== source.origin)) {
      return send(reply, CSRF_FAILED);
    }
    if (request.is404) {
      // A scope's own not-found handler never runs here.
      return send(reply, { ...NOT_FOUND, title: "No such route" });
    }
    const config = request.routeOptions.config;
    if (!ROLES.includes(config.role)) {
      // Not reachable by registering a route: `onRoute` refuses it. Closed all the same.
      options.log?.({ level: "error", event: "dashboard-unavailable", code: "route-has-no-role" });
      return send(reply, UNAVAILABLE);
    }
    if (config.role === "public") {
      // G6 holds a public route too; none has an identifier today.
      return badIdentifier(request) ? send(reply, NOT_FOUND) : undefined;
    }
    if (source === undefined) {
      return send(reply, UNAVAILABLE);
    }
    // G2.
    const session = await source.session(request);
    if (session === "none" || session === "ended") {
      if (session === "ended") {
        reply.header("set-cookie", source.clearedCookie);
      }
      return send(reply, UNAUTHENTICATED);
    }
    // G3.
    if (changes) {
      const header = request.headers[CSRF_HEADER];
      const given =
        typeof header === "string" && TOKEN.test(header)
          ? Buffer.from(header, "base64url")
          : undefined;
      if (given === undefined || !timingSafeEqual(given, Buffer.from(session.csrfToken))) {
        return send(reply, CSRF_FAILED);
      }
    }
    // G4: counted before the role is looked at, so a refused request counts too.
    const counted: SessionCount = limiter.count(session.sessionId, now());
    if (!counted.allowed && config.neverLimited !== true) {
      return send(reply, rateLimited(counted.retryAfterSeconds));
    }
    // G5: before the body and before any lookup, so an agent learns nothing from an owner's route.
    if (config.role === "owner" && session.user.role !== "owner") {
      return send(reply, FORBIDDEN_ROLE);
    }
    // G6: an identifier that has not the form of one names nothing, and is not looked up.
    if (badIdentifier(request)) {
      return send(reply, NOT_FOUND);
    }
    (request as { [LIVE]?: LiveSession })[LIVE] = session;
    return undefined;
  });

  // An answer there can hold a forgery token or say who is signed in.
  app.addHook("onSend", async (request, reply) => {
    if (guarded(request)) {
      reply.header("cache-control", "no-store");
    }
  });
}

/**
 * A scope under `/api/v1` for a unit's routes, with what signing in has:
 * the error handler, and a body that is JSON or nothing. Each route still
 * declares its role, and its path does not end in a slash.
 */
export async function dashboardRoutes(
  server: FastifyInstance,
  register: (scope: FastifyInstance) => void | Promise<void>,
): Promise<void> {
  await server.register(
    async (scope) => {
      scope.setErrorHandler(server.dashboard.errorHandler);
      // A JSON body, or none: a page's code may name the type on a
      // request that has no body. And no other kind of body: one of
      // another type is refused unread.
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser(
        "application/json",
        { parseAs: "string", bodyLimit: BODY_LIMIT },
        (_request, text, done) => {
          if (text === "") {
            done(null, undefined);
            return;
          }
          try {
            done(null, JSON.parse(text as string));
          } catch {
            done(
              Object.assign(new Error("not JSON"), {
                code: "FST_ERR_CTP_INVALID_JSON_BODY",
                statusCode: 400,
              }),
            );
          }
        },
      );
      await register(scope);
    },
    { prefix: API_PREFIX },
  );
}
