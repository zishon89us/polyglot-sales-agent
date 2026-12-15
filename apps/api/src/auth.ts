// Signing in, the session on every request, signing out, and the forgery
// checks (M4 unit U4, part two): the design note
// docs/design/notes/m4-u4-signing-in.md, sections 5, 6 and 9, whose case
// numbers the comments and the tests use. The rows are the database
// package's (`signin.ts` there); a password's hash is `password.ts`.
//
// Nothing here logs or returns a password, a session's identifier or an
// address. A refusal says the same thing whatever its reason.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { isStaffAddress, type Log, passwordFor, SESSION } from "@polyglot-sales-agent/core";
import {
  countSourceAttempt,
  type Database,
  endSession,
  findSession,
  findUserByAddress,
  finishSignIn,
  readPasswordState,
  type SessionUse,
  useSession,
} from "@polyglot-sales-agent/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { type HashGate, HashGateBusy } from "./hash-gate.ts";
import type { Hasher } from "./password.ts";

export const API_PREFIX = "/api/v1";
/** The header a signed-in page sends back with each change (ADR 0008, "Forgery protection"). */
export const CSRF_HEADER = "x-csrf-token";
/** A JSON body here is two short fields; a password is at most 1,024 bytes, which JSON can write as six times that. */
const BODY_LIMIT = 16 * 1024;
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
/** 32 bytes as the 43 characters a cookie or a header carries. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface AuthOptions {
  /** The application role's. */
  readonly app: Database;
  /**
   * The cross-tenant role's, **on a pool of its own**: the lookups made
   * before a tenant is known and the count of a source's attempts, kept
   * apart from the webhook's connections so that a flood of sign-ins
   * cannot take them (the note, section 3).
   */
  readonly authCross: Database;
  /**
   * The dashboard's origin, from `PSA_DASHBOARD_URL`: what `Origin` must
   * equal, and whether the cookie is the `__Host-` one. Not set: every
   * request that changes something is refused, so nobody can sign in.
   */
  readonly origin: string | undefined;
  readonly hasher: Hasher;
  readonly gate: HashGate;
  readonly log?: Log;
  /** For tests: the time every rule is judged at. Left out: the database's clock. */
  readonly now?: () => Date;
  /** For tests: where a session's identifier and forgery token come from. Left out: 32 random bytes each. */
  readonly random?: () => Buffer;
}

/** The request's session, for the routes of later units. */
export type LiveSession = Extract<SessionUse, { kind: "live" }>;

interface Problem {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly retryAfter?: number;
  readonly errors?: readonly { field: string; message: string; allowed?: string }[];
}

function send(reply: FastifyReply, problem: Problem): FastifyReply {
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

const MALFORMED: Problem = {
  status: 400,
  code: "malformed",
  title: "The request could not be read",
};
const UNAUTHENTICATED: Problem = {
  status: 401,
  code: "unauthenticated",
  title: "Sign in to continue",
};
/** One answer for a wrong password, an unknown address and a locked account (the API's design, section 2). */
const SIGN_IN_FAILED: Problem = {
  status: 401,
  code: "sign-in-failed",
  title: "The email or password is wrong, or there were too many attempts",
};
const CSRF_FAILED: Problem = {
  status: 403,
  code: "csrf-failed",
  title: "The request did not come from the dashboard",
};
const busy = (retryAfter: number): Problem => ({
  status: 503,
  code: "busy",
  title: "Too much is being done at once; try again shortly",
  retryAfter,
});
const invalid = (field: string, message: string, allowed?: string): Problem => ({
  status: 422,
  code: "validation-failed",
  title: "A value is missing or outside its range",
  errors: [{ field, message, ...(allowed === undefined ? {} : { allowed }) }],
});

/**
 * The source a limit counts (the note, section 4): an IPv4 address
 * whole; an IPv4 address written as IPv6 as that IPv4 address; any other
 * IPv6 address by its first 64 bits, since one customer of a network is
 * commonly given all of those. Anything else is one shared source.
 */
export function sourceOf(address: string): string {
  if (isIP(address) === 4) {
    return `4:${address}`;
  }
  const bare = address.split("%")[0] ?? "";
  if (isIP(bare) !== 6) {
    return "unknown";
  }
  // The last 32 bits may be written as an IPv4 address.
  let text = bare.toLowerCase();
  const dotted = /(^|:)([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(text);
  if (dotted !== null) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const front = head === "" ? [] : head.split(":");
  const back = tail === undefined || tail === "" ? [] : tail.split(":");
  const middle = tail === undefined ? [] : Array<string>(8 - front.length - back.length).fill("0");
  const groups = [...front, ...middle, ...back].map((group) => Number.parseInt(group, 16));
  if (groups.length !== 8 || groups.some((group) => !(group >= 0 && group <= 0xffff))) {
    return "unknown";
  }
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return `4:${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
  }
  return `6:${[g0, g1, g2, g3].map((group) => group.toString(16)).join(":")}`;
}

const sha256 = (bytes: Buffer | string): Buffer => createHash("sha256").update(bytes).digest();

/** A body that is a JSON object with exactly these fields, or `undefined`. Unknown fields are refused, not ignored. */
function fields(body: unknown, names: readonly string[]): Record<string, unknown> | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== names.length || !names.every((name) => Object.hasOwn(record, name))) {
    return undefined;
  }
  return record;
}

/** A lock that was waited for three seconds (the API's design, section 7; P7). */
const lockTimedOut = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === "55P03";

/**
 * Registers the dashboard's routes of this unit under `/api/v1`, with
 * the forgery check on every request there that changes something.
 * Returns what later units' routes use to require a session.
 */
export async function registerAuth(
  server: FastifyInstance,
  options: AuthOptions,
): Promise<{
  /** The live session of a request, or `undefined` after answering 401 or 403 itself. */
  requireSession: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<LiveSession | undefined>;
}> {
  const { app, authCross, origin, hasher, gate } = options;
  const now = (): Date | undefined => options.now?.();
  const random = options.random ?? (() => randomBytes(32));
  const secure = origin?.startsWith("https://") === true;
  // The `__Host-` prefix makes a browser refuse the cookie unless it is
  // `Secure`, has no `Domain` and has `Path=/` (ADR 0008).
  const cookieName = secure ? "__Host-session" : "session";
  const cookie = (value: string, maxAge: number): string =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  // Made once, with the current parameters: what a sign-in is checked
  // against when there is no user, no password or a lock (P3).
  const dummy = hasher.hash(randomBytes(32).toString("base64url"));
  dummy.catch(() => undefined);

  /** The identifier in the request's cookie, as its hash; `null` if a cookie of ours was sent and is not one. */
  function presented(request: FastifyRequest): Buffer | null | undefined {
    const header = request.headers.cookie;
    if (header === undefined) {
      return undefined;
    }
    for (const part of header.split(";")) {
      const at = part.indexOf("=");
      if (at > 0 && part.slice(0, at).trim() === cookieName) {
        const value = part.slice(at + 1).trim();
        return TOKEN.test(value) ? sha256(Buffer.from(value, "base64url")) : null;
      }
    }
    return undefined;
  }

  /** N1 to N6. */
  async function sessionOf(request: FastifyRequest): Promise<LiveSession | "none" | "ended"> {
    const idHash = presented(request);
    if (idHash === undefined) {
      return "none";
    }
    if (idHash === null) {
      return "ended";
    }
    const found = await findSession(authCross, idHash);
    if (found === undefined) {
      return "ended";
    }
    const used = await useSession(app, found.tenantId, found.sessionId, now());
    return used.kind === "live" ? used : "ended";
  }

  /** F2 and, for a request that changes something, F3. */
  async function requireSession(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<LiveSession | undefined> {
    const session = await sessionOf(request);
    if (session === "none" || session === "ended") {
      if (session === "ended") {
        reply.header("set-cookie", cookie("", 0));
      }
      send(reply, UNAUTHENTICATED);
      return undefined;
    }
    if (!SAFE.has(request.method)) {
      const header = request.headers[CSRF_HEADER];
      const given =
        typeof header === "string" && TOKEN.test(header)
          ? Buffer.from(header, "base64url")
          : undefined;
      if (given === undefined || !timingSafeEqual(given, Buffer.from(session.csrfToken))) {
        send(reply, CSRF_FAILED);
        return undefined;
      }
    }
    return session;
  }

  const body = (session: LiveSession) => ({
    user: {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      status: "active",
    },
    tenant_id: session.tenantId,
    csrf_token: Buffer.from(session.csrfToken).toString("base64url"),
    expires_at: session.expiresAt.toISOString(),
  });

  await server.register(
    async (scope) => {
      // F1: a request that changes something comes from the dashboard's
      // own pages, or is refused before anything of it is read.
      scope.addHook("onRequest", async (request, reply) => {
        if (
          !SAFE.has(request.method) &&
          (origin === undefined || request.headers.origin !== origin)
        ) {
          return send(reply, CSRF_FAILED);
        }
        return undefined;
      });
      // An answer here can hold a forgery token or say who is signed in.
      scope.addHook("onSend", async (_request, reply) => {
        reply.header("cache-control", "no-store");
      });
      scope.setErrorHandler((error: unknown, _request, reply) => {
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
        return send(reply, {
          status: 503,
          code: "unavailable",
          title: "The request could not be handled; send it again",
        });
      });

      scope.post("/auth/sign-in", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
        const given = fields(request.body, ["email", "password"]);
        if (given === undefined) {
          return send(reply, MALFORMED);
        }
        // P2: in lower case, then held to the rule for a user's address.
        const email = typeof given["email"] === "string" ? given["email"].toLowerCase() : undefined;
        if (email === undefined || !isStaffAddress(email)) {
          return send(reply, invalid("email", "is not an email address"));
        }
        // P1: the same password in another normal form is the same password.
        const typed = passwordFor(given["password"], "checking");
        if ("problem" in typed) {
          return send(reply, invalid("password", "is not a password", "at most 1,024 bytes"));
        }
        // S1: counted before any lookup or hash, a successful one too.
        const counted = await countSourceAttempt(
          authCross,
          "sign-in",
          sha256(sourceOf(request.ip)),
          now(),
        );
        if (!counted.allowed) {
          return send(reply, {
            status: 429,
            code: "rate-limited",
            title: "Too many attempts; try again later",
            retryAfter: counted.retryAfterSeconds,
          });
        }
        const user = await findUserByAddress(authCross, email);
        const state =
          user === undefined
            ? undefined
            : await readPasswordState(app, user.tenantId, user.userId, now());
        // P3: exactly one hash, whoever is asked about. No transaction is open (P5).
        let checked = state === undefined || state.locked ? null : state.passwordHash;
        let matched = await gate.run("sign-in", async () =>
          hasher.verify(typed.password, checked ?? (await dummy)),
        );
        if (user === undefined || state === undefined) {
          // A5, A6: nobody present has the address. One line, without it.
          options.log?.({ level: "info", event: "sign-in-refused", code: "unknown-address" });
          return send(reply, SIGN_IN_FAILED);
        }
        const id = random();
        const session = { idHash: sha256(id), csrfToken: random() };
        // P6: only for a password that matched, and only when the stored hash is weaker.
        const upgrade = async (): Promise<{ upgradedHash?: string }> =>
          matched && checked !== null && hasher.needsRehash(checked)
            ? { upgradedHash: await gate.run("sign-in", () => hasher.hash(typed.password)) }
            : {};
        const finish = async () => {
          const time = now();
          return finishSignIn(app, user.tenantId, user.userId, { checked, matched }, session, {
            ...(await upgrade()),
            ...(time === undefined ? {} : { now: time }),
          });
        };
        let result = await finish();
        if (result.kind === "changed") {
          // A11: another hash is stored now. Once more, against it.
          checked = result.passwordHash;
          const again = checked;
          matched = await gate.run("sign-in", () => hasher.verify(typed.password, again));
          result = await finish();
        }
        if (result.kind !== "signed-in") {
          return send(reply, SIGN_IN_FAILED);
        }
        // Step 6: the session of the cookie the request came with is
        // ended, whoever's: one browser does not keep two.
        const old = presented(request);
        if (old !== undefined && old !== null) {
          const before = await findSession(authCross, old);
          if (before !== undefined && before.sessionId !== result.sessionId) {
            await endSession(app, before.tenantId, before.sessionId, { signOut: false });
          }
        }
        const live = await useSession(app, user.tenantId, result.sessionId, now());
        if (live.kind !== "live") {
          return send(reply, SIGN_IN_FAILED);
        }
        reply.header("set-cookie", cookie(id.toString("base64url"), SESSION.totalMs / 1000));
        return reply.code(200).send(body(live));
      });

      scope.post("/auth/sign-out", async (request, reply) => {
        const session = await requireSession(request, reply);
        if (session === undefined) {
          return reply;
        }
        await endSession(app, session.tenantId, session.sessionId, { signOut: true });
        reply.header("set-cookie", cookie("", 0));
        return reply.code(204).send();
      });

      scope.get("/session", async (request, reply) => {
        const session = await requireSession(request, reply);
        if (session === undefined) {
          return reply;
        }
        return reply.code(200).send(body(session));
      });
    },
    { prefix: API_PREFIX },
  );
  return { requireSession };
}
