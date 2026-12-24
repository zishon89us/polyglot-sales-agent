// Puts the API together: the server, the health endpoints and the channel
// webhook with the sink that stores. `main.ts` calls this with settings
// from the environment; tests call it with a test database.

import type { Channel } from "@polyglot-sales-agent/channel";
import { errorCode } from "@polyglot-sales-agent/core";
import { type CredentialKeys, type Database, databaseReady } from "@polyglot-sales-agent/db";
import type { FastifyInstance } from "fastify";
import { registerAuth } from "./auth.ts";
import type { BadSignatureLimiter } from "./bad-signature-limiter.ts";
import { registerChannel } from "./channel.ts";
import { HashGate } from "./hash-gate.ts";
import { type Hasher, scryptHasher } from "./password.ts";
import { createApiServer, type ServerOptions } from "./server.ts";
import { createSink } from "./sink.ts";
import { registerTenant } from "./tenant.ts";
import { registerUsers } from "./users.ts";
import { registerWebhook } from "./webhook.ts";

/** One line for the log: what happened, and a short code. Never anything of a request. */
export type Report = (event: "webhook-unavailable", code: string) => void;

export interface ApiOptions extends ServerOptions {
  readonly channel: Channel;
  /** Answers the channel's registration check. */
  readonly registration: (query: Readonly<Record<string, unknown>>) => string | undefined;
  /** The application role's. */
  readonly app: Database;
  /** The cross-tenant role's. */
  readonly cross: Database;
  /** Told of each webhook answered 503. Without it nothing says why the channel is being turned away. */
  readonly report?: Report;
  readonly limiter?: BadSignatureLimiter;
  readonly sinkDeadlineMs?: number;
  /** For tests. Milliseconds. */
  readonly now?: () => number;
  /**
   * The cross-tenant role's again, on a pool of its own, for signing in
   * (`auth.ts`). Left out: the dashboard's routes are not there at all,
   * as before M4.
   */
  readonly authCross?: Database;
  /** The cross-tenant role's once more, for finding a request's session. Left out: `authCross`. */
  readonly sessionCross?: Database;
  /** The dashboard's origin, from `PSA_DASHBOARD_URL`. Not set: nobody can sign in. */
  readonly dashboardOrigin?: string;
  /** For tests, which cannot spend 64 MiB a hash. */
  readonly hasher?: Hasher;
  readonly hashGate?: HashGate;
  /** For tests: the time the rules of signing in are judged at. */
  readonly authNow?: () => Date;
  /** For tests: where a session's identifier and forgery token come from. */
  readonly authRandom?: () => Buffer;
  /**
   * The keys a tenant's channel token is encrypted under (M4 unit U9).
   * Left out: the three routes of a tenant's channel are not there. The
   * process itself always has them (`config.ts`).
   */
  readonly credentialKeys?: CredentialKeys;
}

export async function buildApi(options: ApiOptions): Promise<FastifyInstance> {
  const server = createApiServer(options);

  // The process is up. Nothing is checked: a platform restarts what fails this.
  server.get("/healthz", async (_request, reply) =>
    reply.code(200).type("application/json").send({ status: "ok" }),
  );

  // The process can do its work: each database handle answers, in time,
  // as the role it is meant to be. It says nothing of the worker, which is
  // probed on its own (ADR 0004, amendment).
  server.get("/readyz", async (_request, reply) => {
    const [app, cross] = await Promise.all([
      databaseReady(options.app),
      databaseReady(options.cross),
    ]);
    const ready = app && cross;
    return reply
      .code(ready ? 200 : 503)
      .type("application/json")
      .send({ status: ready ? "ready" : "not-ready" });
  });

  if (options.authCross !== undefined) {
    await registerAuth(server, {
      app: options.app,
      authCross: options.authCross,
      ...(options.sessionCross === undefined ? {} : { sessionCross: options.sessionCross }),
      origin: options.dashboardOrigin,
      hasher: options.hasher ?? scryptHasher(),
      gate: options.hashGate ?? new HashGate(),
      ...(options.log === undefined ? {} : { log: options.log }),
      ...(options.authNow === undefined ? {} : { now: options.authNow }),
      ...(options.authRandom === undefined ? {} : { random: options.authRandom }),
    });
    // The tenant's own routes need a session, so they are served only with signing in.
    await registerTenant(server, { app: options.app });
    await registerUsers(server, { app: options.app });
    if (options.credentialKeys !== undefined) {
      await registerChannel(server, {
        app: options.app,
        channel: options.channel,
        keys: options.credentialKeys,
      });
    }
  }

  const report = options.report;
  await registerWebhook(server, {
    channel: options.channel,
    registration: options.registration,
    sink: createSink({ channel: options.channel, app: options.app, cross: options.cross }),
    ...(report === undefined
      ? {}
      : { onUnavailable: (error: unknown) => report("webhook-unavailable", errorCode(error)) }),
    ...(options.limiter === undefined ? {} : { limiter: options.limiter }),
    ...(options.sinkDeadlineMs === undefined ? {} : { sinkDeadlineMs: options.sinkDeadlineMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  return server;
}
