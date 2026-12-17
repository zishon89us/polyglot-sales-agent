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
import {
  errorCode,
  isStaffAddress,
  type LinkKind,
  type Log,
  passwordFor,
  SESSION,
} from "@polyglot-sales-agent/core";
import {
  countSourceAttempt,
  type Database,
  endSession,
  findLink,
  findSession,
  findUserByAddress,
  finishPasswordChange,
  finishSignIn,
  readLink,
  readPasswordState,
  requestReset,
  type SessionUse,
  useLink,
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
/** The most pieces of work begun after an answer that may be going on at once. */
const AFTER_ANSWER_MOST = 100;
/** Where a route leaves the work its `onResponse` is to begin. */
const LATER = Symbol("work after the answer");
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
   * The cross-tenant role's once more, for finding a request's session,
   * which every signed-in request does. Apart from `authCross`, so that
   * a source flooding sign-in, whose every refusal still costs a short
   * transaction there, does not queue ahead of the people who are signed
   * in. Left out: `authCross` is used for both.
   */
  readonly sessionCross?: Database;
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
/** One answer for a link that is unknown, used, past its time or of the other kind (#101). */
const LINK_INVALID: Problem = {
  status: 410,
  code: "link-invalid",
  title: "This link has been used, has expired or is not a link of ours",
};
const NEW_PASSWORD = "12 characters or more, and at most 1,024 bytes";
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

/** Whether a request is to the dashboard's API: by the route it matched, or by its path if it matched none. */
const underApi = (request: FastifyRequest): boolean => {
  const path = request.routeOptions.url ?? request.url;
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`);
};

/**
 * Registers the dashboard's routes of this unit under `/api/v1`.
 *
 * **Two things are put on the whole server, not on this unit's routes
 * alone,** so that a route a later unit registers under `/api/v1`, in
 * whatever scope, has them without asking: the forgery check F1 on every
 * request there that changes something, a path that matches no route
 * included; and `Cache-Control: no-store` on every answer there.
 *
 * Returns what later units' routes use: `requireSession` (F2 and F3),
 * and `errorHandler`, for a scope of theirs to set, which answers a full
 * hash gate and a lock waited for too long as 503 `busy`.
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
  errorHandler: (error: unknown, request: FastifyRequest, reply: FastifyReply) => FastifyReply;
  /** Resolves when the work begun after an answer (a reset asked for) is over. For tests and for stopping. */
  settled: () => Promise<void>;
}> {
  const { app, authCross, origin, hasher, gate } = options;
  const sessionCross = options.sessionCross ?? authCross;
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
  // Awaited here: if it cannot be made the server does not start, since
  // without it an unknown address would be answered otherwise than a
  // known one.
  const dummy = await hasher.hash(randomBytes(32).toString("base64url"));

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
    const found = await findSession(sessionCross, idHash);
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

  // F1: a request that changes something comes from the dashboard's own
  // pages, or is refused before anything of it is read.
  server.addHook("onRequest", async (request, reply) => {
    if (
      underApi(request) &&
      !SAFE.has(request.method) &&
      (origin === undefined || request.headers.origin !== origin)
    ) {
      return send(reply, CSRF_FAILED);
    }
    return undefined;
  });
  // An answer there can hold a forgery token or say who is signed in.
  server.addHook("onSend", async (request, reply) => {
    if (underApi(request)) {
      reply.header("cache-control", "no-store");
    }
  });

  // Work that goes on after its request is answered (section 8, step 2).
  // It is begun by the route's `onResponse`, when the answer has left,
  // so that nothing of it can show in the answer or in its time.
  const pending = new Set<Promise<void>>();
  const afterAnswer = (work: () => Promise<unknown>): void => {
    // A flood from many sources is not let hold more than this at once.
    // What is over it is dropped; the answer was the same.
    if (pending.size >= AFTER_ANSWER_MOST) {
      return;
    }
    const run: Promise<void> = Promise.resolve()
      .then(work)
      .then(
        () => undefined,
        // Not retried: the person asks again. A code, never the error's words.
        (error: unknown) =>
          options.log?.({ level: "error", event: "dashboard-unavailable", code: errorCode(error) }),
      )
      // Whatever the line's writer does, nothing here rejects unheard.
      .catch(() => undefined)
      .finally(() => pending.delete(run));
    pending.add(run);
  };
  const settled = async (): Promise<void> => {
    while (pending.size > 0) {
      await Promise.all(pending);
    }
  };
  // Before the pools are closed, such work is given five seconds to end.
  server.addHook("onClose", async () => {
    await Promise.race([settled(), new Promise((resolve) => setTimeout(resolve, 5_000).unref())]);
  });

  /** P2: an address as it is looked up, or `undefined` for what is not one. */
  const addressOf = (given: unknown): string | undefined => {
    // Only what is ASCII is put in lower case: another script's letter
    // that folds to one of ours is not that letter.
    const email = typeof given === "string" && /^[!-~]*$/.test(given) ? given.toLowerCase() : "";
    return isStaffAddress(email) ? email : undefined;
  };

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
    return send(reply, {
      status: 503,
      code: "unavailable",
      title: "The request could not be handled; send it again",
    });
  };

  await server.register(
    async (scope) => {
      scope.setErrorHandler(errorHandler);
      // A JSON body, or none: a page's code may name the type on a
      // request that has no body, as signing out has none.
      // And no other kind of body: one of another type is refused unread.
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

      scope.post("/auth/sign-in", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
        const given = fields(request.body, ["email", "password"]);
        if (given === undefined) {
          return send(reply, MALFORMED);
        }
        // P2: in lower case, then held to the rule for a user's address.
        const email = addressOf(given["email"]);
        if (email === undefined) {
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
        let matched = await gate.run("sign-in", () =>
          hasher.verify(typed.password, checked ?? dummy),
        );
        if (user === undefined || state === undefined) {
          // A5, A6: nobody present has the address. One line, without it.
          options.log?.({ level: "info", event: "sign-in-refused", code: "unknown-address" });
          return send(reply, SIGN_IN_FAILED);
        }
        const id = random();
        const session = { idHash: sha256(id), csrfToken: random() };
        // P6: only for a password that matched, and only when the stored
        // hash is weaker. Made once, however often the judgment is asked.
        let upgraded: string | undefined;
        const upgrade = async (): Promise<{ upgradedHash?: string }> => {
          if (matched && checked !== null && hasher.needsRehash(checked)) {
            upgraded ??= await gate.run("sign-in", () => hasher.hash(typed.password));
            return { upgradedHash: upgraded };
          }
          return {};
        };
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
        const madeId = result.sessionId;
        let live: SessionUse;
        try {
          // Step 6: the session of the cookie the request came with is
          // ended, whoever's: one browser does not keep two.
          const old = presented(request);
          if (old !== undefined && old !== null) {
            const before = await findSession(sessionCross, old);
            if (before !== undefined && before.sessionId !== madeId) {
              await endSession(app, before.tenantId, before.sessionId, { signOut: false });
            }
          }
          live = await useSession(app, user.tenantId, madeId, now());
        } catch (error) {
          // The session is made and its cookie will not be sent: ended
          // again, as far as that can be done, so that none is left that
          // nobody holds. The sign-in stays in the audit log.
          await endSession(app, user.tenantId, madeId, { signOut: false }).catch(() => undefined);
          throw error;
        }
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

      /**
       * Section 7: an invitation accepted, or a reset confirmed. One path
       * for both; one answer, 410, for every link that cannot be used.
       */
      const confirm = (kind: LinkKind) => async (request: FastifyRequest, reply: FastifyReply) => {
        const given = fields(request.body, ["token", "password"]);
        if (given === undefined) {
          return send(reply, MALFORMED);
        }
        const token = given["token"];
        if (typeof token !== "string" || !TOKEN.test(token)) {
          return send(reply, invalid("token", "is not a link's token"));
        }
        const typed = passwordFor(given["password"], "setting");
        if ("problem" in typed) {
          // T2: the link is not used by a password that cannot be set.
          return send(reply, invalid("password", "cannot be used as a password", NEW_PASSWORD));
        }
        const tokenHash = sha256(Buffer.from(token, "base64url"));
        const link = await findLink(authCross, tokenHash);
        // Step 3: no hash is made for a link that cannot be used, so a
        // made-up token costs no memory.
        if (
          link === undefined ||
          !(await readLink(app, link.tenantId, link.tokenId, kind, now()))
        ) {
          return send(reply, LINK_INVALID);
        }
        const passwordHash = await gate.run("other", () => hasher.hash(typed.password));
        const used = await useLink(
          app,
          link.tenantId,
          link.tokenId,
          kind,
          tokenHash,
          passwordHash,
          now(),
        );
        return used ? reply.code(204).send() : send(reply, LINK_INVALID);
      };
      scope.post("/auth/invitations/accept", confirm("invitation"));
      scope.post("/auth/password-reset/confirm", confirm("reset"));

      // Section 8. The answer is sent before anybody is looked up, so that
      // neither its words nor its time say whether the address is a user's.
      scope.post(
        "/auth/password-reset/request",
        {
          onResponse: async (request) => {
            const work = (request as { [LATER]?: () => Promise<unknown> })[LATER];
            if (work !== undefined) {
              afterAnswer(work);
            }
          },
        },
        async (request, reply) => {
          const given = fields(request.body, ["email"]);
          if (given === undefined) {
            return send(reply, MALFORMED);
          }
          const email = addressOf(given["email"]);
          if (email === undefined) {
            return send(reply, invalid("email", "is not an email address"));
          }
          const counted = await countSourceAttempt(
            authCross,
            "reset-request",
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
          (request as { [LATER]?: () => Promise<unknown> })[LATER] = async () => {
            const user = await findUserByAddress(authCross, email);
            if (user !== undefined) {
              await requestReset(app, user.tenantId, user.userId, now());
            }
          };
          return reply.code(202).send({ status: "accepted" });
        },
      );

      // Section 8; K7. A wrong current password is a failure like a wrong
      // one at sign-in, and the route is refused while the account is locked.
      scope.post("/auth/password", async (request, reply) => {
        const session = await requireSession(request, reply);
        if (session === undefined) {
          return reply;
        }
        const given = fields(request.body, ["current_password", "new_password"]);
        if (given === undefined) {
          return send(reply, MALFORMED);
        }
        const current = passwordFor(given["current_password"], "checking");
        if ("problem" in current) {
          return send(reply, invalid("current_password", "is not a password"));
        }
        const next = passwordFor(given["new_password"], "setting");
        if ("problem" in next) {
          return send(reply, invalid("new_password", "cannot be used as a password", NEW_PASSWORD));
        }
        const WRONG = invalid("current_password", "is wrong, or there were too many attempts");
        const state = await readPasswordState(app, session.tenantId, session.user.id, now());
        const checked = state === undefined || state.locked ? null : state.passwordHash;
        const matched = await gate.run("other", () =>
          hasher.verify(current.password, checked ?? dummy),
        );
        const newHash =
          matched && checked !== null
            ? await gate.run("other", () => hasher.hash(next.password))
            : undefined;
        const result = await finishPasswordChange(
          app,
          session.tenantId,
          session.user.id,
          session.sessionId,
          { checked, matched },
          newHash,
          now(),
        );
        if (result.kind === "no-session") {
          // The session ended while the password was being checked.
          reply.header("set-cookie", cookie("", 0));
          return send(reply, UNAUTHENTICATED);
        }
        // A hash that changed meanwhile is answered as a wrong one, and is not counted.
        return result.kind === "stored" ? reply.code(204).send() : send(reply, WRONG);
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
  return { requireSession, errorHandler, settled };
}
