// Signing in, finding a request's session, signing out, links and
// passwords (M4 unit U4): the design note
// docs/design/notes/m4-u4-signing-in.md, whose case numbers the comments
// and the tests use. Who may call which route, the forgery checks and the
// session on every request are the guard's since M4 unit U5 (`guard.ts`),
// which this file gives the way to a session. The rows are the database
// package's (`signin.ts` there); a password's hash is `password.ts`.
//
// Nothing here logs or returns a password, a session's identifier or an
// address. A refusal says the same thing whatever its reason.

import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import {
  displayName,
  errorCode,
  isStaffAddress,
  type LinkKind,
  type Log,
  passwordFor,
  SESSION,
} from "@polyglot-sales-agent/core";
import {
  changeOwnName,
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
import {
  dashboardRoutes,
  type LiveSession,
  MALFORMED,
  type Problem,
  rateLimited,
  send,
  sessionOf,
  TOKEN,
  UNAUTHENTICATED,
} from "./guard.ts";
import type { HashGate } from "./hash-gate.ts";
import type { Hasher } from "./password.ts";

export { API_PREFIX, CSRF_HEADER } from "./guard.ts";

/** The most pieces of work begun after an answer that may be going on at once. */
const AFTER_ANSWER_MOST = 100;
/** Where a route leaves the work its `onResponse` is to begin. */
const LATER = Symbol("work after the answer");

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

/** One answer for a wrong password, an unknown address and a locked account (the API's design, section 2). */
const SIGN_IN_FAILED: Problem = {
  status: 401,
  code: "sign-in-failed",
  title: "The email or password is wrong, or there were too many attempts",
};
/** One answer for a link that is unknown, used, past its time or of the other kind (#101). */
const LINK_INVALID: Problem = {
  status: 410,
  code: "link-invalid",
  title: "This link has been used, has expired or is not a link of ours",
};
const NEW_PASSWORD = "12 characters or more, and at most 1,024 bytes";
/** What a refusal of a name says is allowed. Never the name that was given. */
const DISPLAY_NAME =
  '1 to 60 characters with at least one letter, no "@" and no hidden or control characters';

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

/**
 * Sets signing in up on a server: gives the guard (`guard.ts`) the way to
 * a request's session, and registers the seven routes of this unit, each
 * with its role. The forgery checks, the session and the roles are the
 * guard's, for these routes as for every other under `/api/v1`.
 */
export async function registerAuth(
  server: FastifyInstance,
  options: AuthOptions,
): Promise<{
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
  async function find(request: FastifyRequest): Promise<LiveSession | "none" | "ended"> {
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

  server.dashboard.attach({ origin, session: find, clearedCookie: cookie("", 0) });

  const body = (session: LiveSession) => ({
    user: {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      status: "active",
      display_name: session.user.displayName,
    },
    tenant_id: session.tenantId,
    csrf_token: Buffer.from(session.csrfToken).toString("base64url"),
    expires_at: session.expiresAt.toISOString(),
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

  await dashboardRoutes(server, (scope) => {
    scope.post("/auth/sign-in", { config: { role: "public" } }, async (request, reply) => {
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
        return send(reply, rateLimited(counted.retryAfterSeconds));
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
            await endSession(app, before.tenantId, before.sessionId, {
              signOut: false,
              now: now(),
            });
          }
        }
        live = await useSession(app, user.tenantId, madeId, now());
      } catch (error) {
        // The session is made and its cookie will not be sent: ended
        // again, as far as that can be done, so that none is left that
        // nobody holds. The sign-in stays in the audit log.
        await endSession(app, user.tenantId, madeId, { signOut: false, now: now() }).catch(
          () => undefined,
        );
        throw error;
      }
      if (live.kind !== "live") {
        return send(reply, SIGN_IN_FAILED);
      }
      reply.header("set-cookie", cookie(id.toString("base64url"), SESSION.totalMs / 1000));
      return reply.code(200).send(body(live));
    });

    // Counted for its session and never refused by the count: a session
    // somebody else is hammering can still be ended by its owner (L9).
    scope.post(
      "/auth/sign-out",
      { config: { role: "agent", neverLimited: true } },
      async (request, reply) => {
        const session = sessionOf(request);
        await endSession(app, session.tenantId, session.sessionId, { signOut: true, now: now() });
        reply.header("set-cookie", cookie("", 0));
        return reply.code(204).send();
      },
    );

    /**
     * Section 7: an invitation accepted, or a reset confirmed. One path
     * for both; one answer, 410, for every link that cannot be used.
     */
    const confirm = (kind: LinkKind) => async (request: FastifyRequest, reply: FastifyReply) => {
      // An invitation is accepted with a name; a reset has no field for one
      // and is refused as malformed if it carries it (design note M4 U11b, N2).
      const given = fields(
        request.body,
        kind === "invitation" ? ["token", "password", "display_name"] : ["token", "password"],
      );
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
      // Beside the password's check: before the link is looked up and before
      // any hash, so a name that cannot be one costs nothing and uses no link.
      const name = kind === "invitation" ? displayName(given["display_name"]) : undefined;
      if (kind === "invitation" && name === undefined) {
        return send(reply, invalid("display_name", "cannot be used as a name", DISPLAY_NAME));
      }
      const tokenHash = sha256(Buffer.from(token, "base64url"));
      const link = await findLink(authCross, tokenHash);
      // Step 3: no hash is made for a link that cannot be used, so a
      // made-up token costs no memory.
      if (link === undefined || !(await readLink(app, link.tenantId, link.tokenId, kind, now()))) {
        return send(reply, LINK_INVALID);
      }
      const passwordHash = await gate.run("other", () => hasher.hash(typed.password));
      const used = await useLink(
        app,
        link.tenantId,
        link.tokenId,
        kind === "invitation" ? { kind, displayName: name as string } : { kind },
        tokenHash,
        passwordHash,
        now(),
      );
      return used ? reply.code(204).send() : send(reply, LINK_INVALID);
    };
    scope.post("/auth/invitations/accept", { config: { role: "public" } }, confirm("invitation"));
    scope.post("/auth/password-reset/confirm", { config: { role: "public" } }, confirm("reset"));

    // Section 8. The answer is sent before anybody is looked up, so that
    // neither its words nor its time say whether the address is a user's.
    scope.post(
      "/auth/password-reset/request",
      {
        config: { role: "public" },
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
          return send(reply, rateLimited(counted.retryAfterSeconds));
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
    scope.post("/auth/password", { config: { role: "agent" } }, async (request, reply) => {
      const session = sessionOf(request);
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

    scope.get("/session", { config: { role: "agent" } }, async (request, reply) =>
      reply.code(200).send(body(sessionOf(request))),
    );

    // A user's own display name (design note M4 U11b, N1 and N3). The user
    // is the session's: the body has a name and nothing that could say whose.
    scope.put("/session/display-name", { config: { role: "agent" } }, async (request, reply) => {
      const session = sessionOf(request);
      const given = fields(request.body, ["display_name"]);
      if (given === undefined) {
        return send(reply, MALFORMED);
      }
      const name = displayName(given["display_name"]);
      if (name === undefined) {
        return send(reply, invalid("display_name", "cannot be used as a name", DISPLAY_NAME));
      }
      const changed = await changeOwnName(app, session.tenantId, session.user.id, name, now());
      if (changed.kind === "limited") {
        return send(reply, rateLimited(changed.retryAfterSeconds));
      }
      if (changed.kind === "no-such-user") {
        // Removed between the guard's reading of the session and here. The
        // removal ended the session, so the next request clears the cookie.
        return send(reply, UNAUTHENTICATED);
      }
      // The session with the name it now has, so the page need not ask again.
      return reply
        .code(200)
        .send(body({ ...session, user: { ...session.user, displayName: name } }));
    });
  });
  return { settled };
}
