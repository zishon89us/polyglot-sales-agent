// The daily check of a tenant's stored channel credentials (M4 unit U9,
// part two; design note docs/design/notes/m4-u9-channel-credentials.md,
// K23 to K27). One job for the credentials an account now has. It asks
// the channel with no transaction open, writes what was found as any
// check's result is written, and queues the next. Nothing here sends a
// message, and nothing here logs or returns the token.

import type { Channel } from "@polyglot-sales-agent/channel";
import {
  type CredentialKeys,
  type Database,
  deferDailyCheck,
  type JobHandler,
  raiseChannelAlert,
  readCredentials,
  recordDailyCheck,
} from "@polyglot-sales-agent/db";

export interface ChannelCheckOptions {
  /** The application role's: the account and its job are a tenant's. */
  readonly app: Database;
  /** The cross-tenant role's, which alone may queue an alert. */
  readonly cross: Database;
  /** The channels this worker can ask, by the name in `channel_accounts.channel`. */
  readonly channels: Readonly<Record<string, Channel>>;
  /** The keys a stored token is opened with (K17). */
  readonly keys: CredentialKeys;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(code: string): Error {
  // Final: running it again would meet the same job or the same deployment.
  return Object.assign(new Error(code), { code, final: true });
}

/**
 * The handler of `channel-check`.
 *
 * - **Credentials that are no longer the account's** (K23): the job ends
 *   and queues nothing. Storing started a chain of its own.
 * - **A stored value this worker cannot read** (K25): the alert, then the
 *   next check a day later; nothing of the account changes.
 * - **Otherwise** the channel is asked and the result written with the
 *   next check queued, in one transaction (K24). From the sixth result in
 *   a row that could not tell, each one alerts the operator: once a day,
 *   since the checks are then a day apart.
 *
 * **The alert is queued by another role, so not in that transaction.**
 * For an unreadable value it is queued first: a run that fails after it
 * is tried again and alerts twice, and never queues two next checks. For
 * an unreachable channel it is queued after the result is written: a run
 * that fails there is tried again, asks the channel again and writes
 * again, and the next check is not queued twice (`queueNextCheck`).
 */
export function channelCheckHandler(options: ChannelCheckOptions): JobHandler {
  return async (job) => {
    const payload = (job.payload ?? {}) as { accountId?: unknown; credentialsId?: unknown };
    const { accountId, credentialsId } = payload;
    if (
      job.tenantId === null ||
      typeof accountId !== "string" ||
      !ID.test(accountId) ||
      typeof credentialsId !== "string" ||
      !ID.test(credentialsId)
    ) {
      throw failure("check-not-named");
    }
    const held = await readCredentials(options.app, options.keys, job.tenantId);
    if (
      held === undefined ||
      held.accountId !== accountId ||
      held.credentialsId !== credentialsId
    ) {
      return;
    }
    const checked = { accountId, credentialsId };
    if (!held.token.ok) {
      await raiseChannelAlert(options.cross, "credentials-unreadable", job.tenantId);
      await deferDailyCheck(options.app, job.tenantId, checked);
      return;
    }
    const channel = options.channels[held.channel];
    if (channel === undefined) {
      // The account is another channel's than this deployment's: the job ends dead, which alerts as any dead job does.
      throw failure("channel-unknown");
    }
    const found = await channel.checkCredentials({
      receivingNumberId: held.receivingNumberId,
      accessToken: held.token.token,
    });
    const outcome = await recordDailyCheck(options.app, job.tenantId, checked, found.result);
    if (outcome.kind === "recorded" && outcome.unreachable) {
      await raiseChannelAlert(options.cross, "channel-unreachable", job.tenantId);
    }
  };
}
