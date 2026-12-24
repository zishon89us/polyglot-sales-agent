// A tenant's channel credentials at the API (M4 unit U9; design note
// docs/design/notes/m4-u9-channel-credentials.md, whose rule numbers the
// comments use). Three routes: anybody signed in reads the status; an
// owner enters credentials, which are checked with the channel before
// they are stored; an owner asks for a check of what is stored.
//
// The check is the one outbound call the API makes (D1). It is made with
// no transaction open, after the tenant's limit has counted it (K12).
// **No answer, log line or error of this module holds a token or its
// encrypted form** (K14): the token goes from the body to the channel's
// call and to `storeCredentials`, and nowhere else.

import { CHECK_REFUSED, type Channel } from "@polyglot-sales-agent/channel";
import { type CredentialProblem, readChannelCredentials } from "@polyglot-sales-agent/core";
import {
  type ChannelStatus,
  type CredentialKeys,
  countCheck,
  type Database,
  readChannelStatus,
  readCredentials,
  storeCredentials,
  writeCheckResult,
} from "@polyglot-sales-agent/db";
import type { FastifyInstance } from "fastify";
import { dashboardRoutes, MALFORMED, type Problem, rateLimited, send, sessionOf } from "./guard.ts";

const invalid = (errors: readonly CredentialProblem[]): Problem => ({
  status: 422,
  code: "validation-failed",
  title: "A value is missing or not of its form",
  errors,
});
const REJECTED: Problem = {
  status: 409,
  code: "credentials-rejected",
  title: "The channel did not accept these credentials for this number",
};
const UNAVAILABLE: Problem = {
  status: 409,
  code: "channel-unavailable",
  title: "The channel could not be asked; nothing was stored. Try again shortly",
};
const NUMBER_HELD: Problem = {
  status: 409,
  code: "number-held",
  title: "This number is connected to another business here; nothing was stored",
};
const NOT_CONNECTED: Problem = {
  status: 409,
  code: "not-connected",
  title: "No credentials are stored to check",
};

// The status an entering or a check answers with is read after its own
// transaction has ended: what another owner stored or checked in between
// is what is shown. K13 says so of a check ("as it then is"); the same
// is accepted of entering (Gate 4 of the routes, G13).

/** The status as the API gives it (K14). `unreadable` is said only by a check that could not read the stored value (K13). */
function statusBody(status: ChannelStatus, unreadable = false): Record<string, unknown> {
  if (!status.connected) {
    return { connected: false };
  }
  return {
    connected: true,
    phone_number_id: status.receivingNumberId,
    business_account_id: status.businessAccountId,
    verified: status.verified,
    token_hint: status.tokenHint,
    last_checked_at: status.lastCheckedAt?.toISOString() ?? null,
    last_check_result: unreadable ? "unreadable" : status.lastCheckResult,
  };
}

export interface ChannelRoutesOptions {
  /** The application role's. */
  readonly app: Database;
  /** The deployment's channel: it makes the check. */
  readonly channel: Channel;
  readonly keys: CredentialKeys;
}

/** Registers the three routes. After `registerAuth`: the guard needs a way to a request's session. */
export async function registerChannel(
  server: FastifyInstance,
  options: ChannelRoutesOptions,
): Promise<void> {
  const { app, channel, keys } = options;
  await dashboardRoutes(server, (scope) => {
    scope.get("/tenant/channel", { config: { role: "agent" } }, async (request, reply) => {
      const session = sessionOf(request);
      return reply.code(200).send(statusBody(await readChannelStatus(app, session.tenantId)));
    });

    // K10: the body, then the limit, then the check, then the store.
    scope.put("/tenant/channel", { config: { role: "owner" } }, async (request, reply) => {
      const session = sessionOf(request);
      const read = readChannelCredentials(request.body);
      if (!read.ok) {
        // A body of the wrong form does not count against the limit.
        return send(reply, "malformed" in read ? MALFORMED : invalid(read.problems));
      }
      const { phoneNumberId, businessAccountId, accessToken } = read.credentials;
      const counted = await countCheck(app, session.tenantId);
      if (!counted.allowed) {
        return send(reply, rateLimited(counted.retryAfterSeconds));
      }
      const checked = await channel.checkCredentials({
        receivingNumberId: phoneNumberId,
        accessToken,
      });
      if (checked.result !== "ok") {
        // D8: what was stored before is untouched either way. A refusal that is not a 401 is not stored
        // either, and the channel did answer: "not accepted", not "could not be reached".
        return send(
          reply,
          checked.result === "rejected" || checked.code === CHECK_REFUSED ? REJECTED : UNAVAILABLE,
        );
      }
      const stored = await storeCredentials(app, keys, session.tenantId, session.user.id, {
        channel: channel.name,
        receivingNumberId: phoneNumberId,
        businessAccountId,
        token: accessToken,
      });
      if (stored.kind === "number-held") {
        return send(reply, NUMBER_HELD);
      }
      if (stored.kind === "no-tenant") {
        // A live session's tenant exists: this is a fault, answered as one.
        throw new Error("the session's tenant does not exist");
      }
      return reply.code(200).send(statusBody(await readChannelStatus(app, session.tenantId)));
    });

    // K13: the limit, the stored token with its identifier, the check, the result.
    scope.post("/tenant/channel/check", { config: { role: "owner" } }, async (request, reply) => {
      const session = sessionOf(request);
      const counted = await countCheck(app, session.tenantId);
      if (!counted.allowed) {
        return send(reply, rateLimited(counted.retryAfterSeconds));
      }
      const held = await readCredentials(app, keys, session.tenantId);
      if (held === undefined) {
        return send(reply, NOT_CONNECTED);
      }
      if (!held.token.ok) {
        // The deployment's fault (a key missing from this process's list): nothing is changed.
        return reply
          .code(200)
          .send(statusBody(await readChannelStatus(app, session.tenantId), true));
      }
      const checked = await channel.checkCredentials({
        receivingNumberId: held.receivingNumberId,
        accessToken: held.token.token,
      });
      // D10: written only if the credentials are still the ones that were checked.
      await writeCheckResult(
        app,
        session.tenantId,
        { accountId: held.accountId, credentialsId: held.credentialsId },
        checked.result,
        "asked",
        session.user.id,
      );
      return reply.code(200).send(statusBody(await readChannelStatus(app, session.tenantId)));
    });
  });
}
