// A tenant's channel credentials in the database (M4 unit U9; design
// note docs/design/notes/m4-u9-channel-credentials.md, whose rule numbers
// the comments use). Everything here runs as the application role inside
// one tenant's scope. No query reads another tenant's row: that a number
// is another tenant's is learnt only from the unique index's refusal.
// **That reading holds among callers that take the tenant's row lock.**
// `storeCredentials` does, and by convention it is the only thing of the
// product that makes an account: the cross-tenant role may not (migration
// 0025); the application role could, outside the lock, and a test holds
// that no other statement of the product's source does.
//
// Nothing here writes a log line, and nothing it returns, stores in the
// audit log or puts in a job holds a token or its encrypted form, except
// `readCredentials`, whose whole purpose is to hand the token to the one
// call that sends it.

import { randomUUID } from "node:crypto";
import {
  CHANNEL_CHECK_AGAIN_MS,
  CHANNEL_CHECK_EVERY_MS,
  CHANNEL_CHECK_JOB,
  CHANNEL_CHECK_RUN_LIMIT,
  CHANNEL_CHECKS_PER_HOUR,
  CHANNEL_NUMBER_HELD_JOB,
  CHANNEL_UNVERIFIED_JOB,
  TOKEN_HINT_MIN_LENGTH,
} from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";
import { type CredentialKeys, type OpenedToken, openToken, sealToken } from "./credentials.ts";
import { enqueueJob } from "./jobs.ts";
import { stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

/**
 * K16's test, as SQL over a tenant `t`: its account has verified
 * credentials. One text for the worker's test of "answering", for where
 * a batch is marked, and for what the API and `ops` show.
 */
export const VERIFIED =
  "EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id = t.id AND a.verified_at IS NOT NULL)";

/** What a check found, as it is stored. */
export type CheckResult = "ok" | "rejected" | "indeterminate";
/** What made a result: an owner entering or asking, the command of ops, the daily check, or a send the channel refused for the token. */
export type CheckSource = "entered" | "asked" | "ops" | "daily" | "send";

export interface NewCredentials {
  /** The deployment's channel, as `Channel.name` gives it. Used only when the account is made. */
  readonly channel: string;
  readonly receivingNumberId: string;
  readonly businessAccountId: string;
  /** The access token, already checked with the channel. Never logged, never returned. */
  readonly token: string;
}

export type StoreResult =
  | {
      readonly kind: "stored";
      readonly accountId: string;
      readonly credentialsId: string;
      /** The tenant had another number before. */
      readonly numberChanged: boolean;
    }
  /** Another tenant has the number. Nothing was stored; a notice for the operator is queued (K11). */
  | { readonly kind: "number-held" }
  | { readonly kind: "no-tenant" };

const NUMBER_INDEX = "channel_accounts_receiving_number_id_key";

/**
 * K11: stores credentials that the channel has just accepted. One
 * transaction, whose first statement locks the tenant's row, so two
 * stores go one after the other and the later wins. The account is made,
 * with an identifier chosen here (K4) so that the token can be bound to
 * its row before the row exists, or changed; either way it gets a new
 * `credentials_id` and is verified as of now.
 *
 * If the unique index on the number refuses it, the number is another
 * tenant's: the change is undone, a notice for the operator is queued,
 * **and the transaction commits**, with the refusal as its result.
 *
 * `actorUserId` is the owner who entered them; none for the operator.
 */
export function storeCredentials(
  app: Database,
  keys: CredentialKeys,
  tenantId: string,
  actorUserId: string | undefined,
  given: NewCredentials,
  now?: Date,
): Promise<StoreResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<StoreResult> => {
    const tenant = await tx.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [
      tenantId,
    ]);
    if (tenant.rowCount !== 1) {
      return { kind: "no-tenant" };
    }
    const own = await tx.query<{ id: string; receiving_number_id: string }>(
      "SELECT id, receiving_number_id FROM channel_accounts WHERE tenant_id = $1 FOR NO KEY UPDATE",
      [tenantId],
    );
    // Read once the account is held, so no result written meanwhile is later than this store.
    const at = await stamp(tx, now);
    const existing = own.rows[0];
    const accountId = existing?.id ?? randomUUID();
    const sealed = sealToken(keys, { tenantId, accountId }, given.token);
    const hint = given.token.length >= TOKEN_HINT_MIN_LENGTH ? given.token.slice(-4) : null;
    await tx.query("SAVEPOINT store_credentials");
    let credentialsId: string;
    try {
      const values = [
        accountId,
        given.receivingNumberId,
        given.businessAccountId,
        sealed,
        hint,
        at,
      ];
      const stored =
        existing === undefined
          ? await tx.query<{ credentials_id: string }>(
              `INSERT INTO channel_accounts
                 (id, tenant_id, channel, receiving_number_id, business_account_id,
                  credentials_encrypted, credentials_id, token_hint, verified_at,
                  last_check_at, last_check_result)
               VALUES ($1, $7, $8, $2, $3, $4, gen_random_uuid(), $5, $6, $6, 'ok')
               RETURNING credentials_id`,
              [...values, tenantId, given.channel],
            )
          : await tx.query<{ credentials_id: string }>(
              `UPDATE channel_accounts
               SET receiving_number_id = $2, business_account_id = $3,
                   credentials_encrypted = $4, credentials_id = gen_random_uuid(),
                   token_hint = $5, verified_at = $6, last_check_at = $6,
                   last_check_result = 'ok', indeterminate_run = 0
               WHERE id = $1
               RETURNING credentials_id`,
              values,
            );
      credentialsId = stored.rows[0]?.credentials_id as string;
    } catch (error) {
      const refused = error as { code?: unknown; constraint?: unknown };
      if (refused.code !== "23505" || refused.constraint !== NUMBER_INDEX) {
        throw error;
      }
      await tx.query("ROLLBACK TO SAVEPOINT store_credentials");
      await enqueueJob(tx, {
        type: CHANNEL_NUMBER_HELD_JOB,
        tenantId,
        payload: { tenantId },
        runAt: new Date(at),
      });
      return { kind: "number-held" };
    }
    await tx.query("RELEASE SAVEPOINT store_credentials");
    // K23: the daily check of these credentials, and of no others. A job of the ones replaced ends at its next run.
    await enqueueJob(tx, {
      type: CHANNEL_CHECK_JOB,
      tenantId,
      // The job is about these credentials: what tells it from a job of ones since replaced.
      subjectId: credentialsId,
      payload: { accountId, credentialsId },
      runAt: new Date(at),
      runInMs: CHANNEL_CHECK_EVERY_MS,
    });
    const numberChanged =
      existing !== undefined && existing.receiving_number_id !== given.receivingNumberId;
    await tx.query(
      `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details)
       VALUES ($1, 'channel.credentials-set', 'channel_account', $2, $3, $4::jsonb)`,
      [
        tenantId,
        accountId,
        actorUserId ?? null,
        JSON.stringify({
          numberId: given.receivingNumberId,
          numberChanged,
          ...(actorUserId === undefined ? { by: "ops" } : {}),
        }),
      ],
    );
    return { kind: "stored", accountId, credentialsId, numberChanged };
  });
}

/** What `getChannel` shows (K14). Never the token or its encrypted form. */
export type ChannelStatus =
  | { readonly connected: false }
  | {
      readonly connected: true;
      readonly channel: string;
      readonly receivingNumberId: string;
      readonly businessAccountId: string | null;
      /** False for an account with no credentials, and for one whose credentials were rejected. */
      readonly verified: boolean;
      readonly tokenHint: string | null;
      readonly lastCheckedAt: Date | null;
      readonly lastCheckResult: CheckResult | null;
    };

/** K14: the tenant's channel as anybody signed in may see it. */
export function readChannelStatus(app: Database, tenantId: string): Promise<ChannelStatus> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<ChannelStatus> => {
    const found = await tx.query<{
      channel: string;
      receiving_number_id: string;
      business_account_id: string | null;
      verified: boolean;
      token_hint: string | null;
      last_check_at: Date | null;
      last_check_result: CheckResult | null;
    }>(
      `SELECT channel, receiving_number_id, business_account_id, verified_at IS NOT NULL AS verified,
              token_hint, last_check_at, last_check_result
       FROM channel_accounts WHERE tenant_id = $1`,
      [tenantId],
    );
    const row = found.rows[0];
    return row === undefined
      ? { connected: false }
      : {
          connected: true,
          channel: row.channel,
          receivingNumberId: row.receiving_number_id,
          businessAccountId: row.business_account_id,
          verified: row.verified,
          tokenHint: row.token_hint,
          lastCheckedAt: row.last_check_at,
          lastCheckResult: row.last_check_result,
        };
  });
}

/** The credentials a check or a send is made with, and which they are (the note's D10). */
export interface HeldCredentials {
  readonly accountId: string;
  readonly credentialsId: string;
  readonly channel: string;
  readonly receivingNumberId: string;
  readonly verified: boolean;
  /** The token, or why the stored value cannot be read (K2). */
  readonly token: OpenedToken;
}

/**
 * The tenant's stored credentials, **the number, the token and their
 * identifier read in one statement**, so that a result can name exactly
 * what it was about. Undefined when no credentials are stored.
 */
export function readCredentials(
  app: Database,
  keys: CredentialKeys,
  tenantId: string,
): Promise<HeldCredentials | undefined> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const found = await tx.query<{
      id: string;
      credentials_id: string;
      channel: string;
      receiving_number_id: string;
      verified: boolean;
      credentials_encrypted: string;
    }>(
      `SELECT id, credentials_id, channel, receiving_number_id, verified_at IS NOT NULL AS verified,
              credentials_encrypted
       FROM channel_accounts WHERE tenant_id = $1 AND credentials_encrypted IS NOT NULL`,
      [tenantId],
    );
    const row = found.rows[0];
    return row === undefined
      ? undefined
      : {
          accountId: row.id,
          credentialsId: row.credentials_id,
          channel: row.channel,
          receivingNumberId: row.receiving_number_id,
          verified: row.verified,
          token: openToken(keys, { tenantId, accountId: row.id }, row.credentials_encrypted),
        };
  });
}

export interface ResultWritten {
  /** False when the credentials have been replaced since: nothing was written (D10). */
  readonly applied: boolean;
  /** What became of `verified_at`, if it changed. */
  readonly changed?: "verified" | "unverified";
  /** How many results in a row, this one included, could not tell (K24). Absent when nothing was written. */
  readonly run?: number;
}

/** K15 inside a transaction the caller has open in the tenant's scope: for a send, the one that records the failed send (K18). */
export async function writeCheckResultIn(
  tx: Tx,
  tenantId: string,
  checked: { readonly accountId: string; readonly credentialsId: string },
  result: CheckResult,
  source: CheckSource,
  actorUserId?: string,
  now?: Date,
): Promise<ResultWritten> {
  // The row, held, only if its credentials are still the ones that were checked.
  const held = await tx.query<{ verified: boolean }>(
    `SELECT verified_at IS NOT NULL AS verified FROM channel_accounts
     WHERE id = $1 AND tenant_id = $2 AND credentials_id = $3 FOR NO KEY UPDATE`,
    [checked.accountId, tenantId, checked.credentialsId],
  );
  const before = held.rows[0];
  if (before === undefined) {
    return { applied: false };
  }
  const at = await stamp(tx, now);
  const written = await tx.query<{ indeterminate_run: number }>(
    `UPDATE channel_accounts
     SET last_check_at = $2, last_check_result = $3,
         indeterminate_run = CASE WHEN $3 = 'indeterminate' THEN indeterminate_run + 1 ELSE 0 END,
         verified_at = CASE $3 WHEN 'ok' THEN coalesce(verified_at, $2::timestamptz)
                               WHEN 'rejected' THEN NULL
                               ELSE verified_at END
     WHERE id = $1
     RETURNING indeterminate_run`,
    [checked.accountId, at, result],
  );
  const run = written.rows[0]?.indeterminate_run ?? 0;
  const changed =
    result === "ok" && !before.verified
      ? "verified"
      : result === "rejected" && before.verified
        ? "unverified"
        : undefined;
  if (changed === undefined) {
    return { applied: true, run };
  }
  await tx.query(
    `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details)
     VALUES ($1, $2, 'channel_account', $3, $4, $5::jsonb)`,
    [
      tenantId,
      `channel.${changed}`,
      checked.accountId,
      actorUserId ?? null,
      JSON.stringify({ found: source }),
    ],
  );
  if (changed === "unverified") {
    // K19: queued only here, by the one transaction that emptied `verified_at`.
    await enqueueJob(tx, {
      type: CHANNEL_UNVERIFIED_JOB,
      tenantId,
      payload: { accountId: checked.accountId, credentialsId: checked.credentialsId },
      runAt: new Date(at),
    });
  }
  return { applied: true, changed, run };
}

/** What the daily check's run came to (K24). */
export type DailyCheckOutcome =
  /** The credentials have been replaced since, or the account is gone: nothing written, nothing queued (K23). */
  | { readonly kind: "stale" }
  | {
      readonly kind: "recorded";
      /** How long until the next check of these credentials. */
      readonly nextInMs: number;
      /** The channel has not been able to tell for `CHANNEL_CHECK_RUN_LIMIT` checks in a row or more: the caller alerts. */
      readonly unreachable: boolean;
    };

/**
 * The next daily check of these credentials, unless one of **these
 * credentials** already waits: a run that is tried again must not start
 * a second chain. A job of credentials since replaced that still waits
 * is not counted (Gate 4, G1): it ends at its run and queues nothing, so
 * counting it would leave the current credentials with no check.
 */
async function queueNextCheck(
  tx: Tx,
  tenantId: string,
  checked: { readonly accountId: string; readonly credentialsId: string },
  at: string,
  inMs: number,
): Promise<void> {
  // The job that is running now is not `queued`.
  const waiting = await tx.query(
    `SELECT 1 FROM jobs
     WHERE tenant_id = $1 AND type = $2 AND subject_id = $3 AND state = 'queued' LIMIT 1`,
    [tenantId, CHANNEL_CHECK_JOB, checked.credentialsId],
  );
  if (waiting.rows.length === 0) {
    await enqueueJob(tx, {
      type: CHANNEL_CHECK_JOB,
      tenantId,
      subjectId: checked.credentialsId,
      payload: { accountId: checked.accountId, credentialsId: checked.credentialsId },
      runAt: new Date(at),
      runInMs: inMs,
    });
  }
}

/**
 * K24: writes what the daily check found, as K15 writes any result, and
 * queues the next check in the same transaction: a day later after `ok`
 * or `rejected`; half an hour later after one that could not tell, and a
 * day later from the sixth of those in a row.
 */
export function recordDailyCheck(
  app: Database,
  tenantId: string,
  checked: { readonly accountId: string; readonly credentialsId: string },
  result: CheckResult,
  now?: Date,
): Promise<DailyCheckOutcome> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<DailyCheckOutcome> => {
    const written = await writeCheckResultIn(
      tx,
      tenantId,
      checked,
      result,
      "daily",
      undefined,
      now,
    );
    if (!written.applied) {
      return { kind: "stale" };
    }
    const unreachable = result === "indeterminate" && (written.run ?? 0) >= CHANNEL_CHECK_RUN_LIMIT;
    const nextInMs =
      result === "indeterminate" && !unreachable ? CHANNEL_CHECK_AGAIN_MS : CHANNEL_CHECK_EVERY_MS;
    await queueNextCheck(tx, tenantId, checked, await stamp(tx, now), nextInMs);
    return { kind: "recorded", nextInMs, unreachable };
  });
}

/**
 * K25: the stored value could not be read by this deployment. Nothing of
 * the account changes; the next check is a day later, if the credentials
 * are still these. False when they are not: the chain ends.
 */
export function deferDailyCheck(
  app: Database,
  tenantId: string,
  checked: { readonly accountId: string; readonly credentialsId: string },
  now?: Date,
): Promise<boolean> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const held = await tx.query(
      `SELECT 1 FROM channel_accounts
       WHERE id = $1 AND tenant_id = $2 AND credentials_id = $3 FOR NO KEY UPDATE`,
      [checked.accountId, tenantId, checked.credentialsId],
    );
    if (held.rows.length === 0) {
      return false;
    }
    await queueNextCheck(tx, tenantId, checked, await stamp(tx, now), CHANNEL_CHECK_EVERY_MS);
    return true;
  });
}

/**
 * K26: gives a daily check to each verified account whose current
 * credentials have none waiting or running (a job of credentials since
 * replaced is not one), as when credentials were stored before the daily
 * check existed, or a check's job ended dead. The tenants are listed by
 * the cross-tenant role; each account is read, and its job queued, by
 * the application role in that tenant's scope, which alone reads
 * `verified_at` and `credentials_id`. Returns how many were queued.
 */
export async function queueMissingChecks(
  cross: Database,
  app: Database,
  now?: Date,
): Promise<number> {
  const tenants = await poolOf(cross).query<{ id: string }>("SELECT id FROM tenants ORDER BY id");
  let queued = 0;
  for (const { id: tenantId } of tenants.rows) {
    queued += await withTenant(poolOf(app), tenantId, async (tx) => {
      // The account is held, so a store or another worker's sweep goes before or after this, not between.
      const account = await tx.query<{ id: string; credentials_id: string }>(
        `SELECT id, credentials_id FROM channel_accounts
         WHERE tenant_id = $1 AND verified_at IS NOT NULL AND credentials_id IS NOT NULL
         FOR NO KEY UPDATE`,
        [tenantId],
      );
      const row = account.rows[0];
      if (row === undefined) {
        return 0;
      }
      const has = await tx.query(
        `SELECT 1 FROM jobs
         WHERE tenant_id = $1 AND type = $2 AND subject_id = $3
           AND state IN ('queued', 'running') LIMIT 1`,
        [tenantId, CHANNEL_CHECK_JOB, row.credentials_id],
      );
      if (has.rows.length > 0) {
        return 0;
      }
      await enqueueJob(tx, {
        type: CHANNEL_CHECK_JOB,
        tenantId,
        subjectId: row.credentials_id,
        payload: { accountId: row.id, credentialsId: row.credentials_id },
        ...(now === undefined ? {} : { runAt: now }),
      });
      return 1;
    });
  }
  return queued;
}

/**
 * K15: writes what a check found, if the credentials are still the ones
 * that were checked. Every completed check writes its time and result;
 * only `ok` and `rejected` touch `verified_at`. A change of it writes one
 * audit row, and emptying it queues the notice, in this transaction.
 */
export function writeCheckResult(
  app: Database,
  tenantId: string,
  checked: { readonly accountId: string; readonly credentialsId: string },
  result: CheckResult,
  source: CheckSource,
  actorUserId?: string,
  now?: Date,
): Promise<ResultWritten> {
  return withTenant(poolOf(app), tenantId, (tx) =>
    writeCheckResultIn(tx, tenantId, checked, result, source, actorUserId, now),
  );
}

/** What the handler of a `channel-unverified` notice finds (K19). */
export type UnverifiedNotice =
  /** The credentials have been replaced since, or are verified again, or the account is gone. */
  | { readonly kind: "nothing" }
  | {
      readonly kind: "tell";
      readonly tenantName: string;
      /** The tenant's notification address, if it has one. */
      readonly notificationEmail: string | null;
    };

/**
 * K19: read by the notice's handler before it tells anybody. The account
 * must still hold the credentials the notice is about and still be
 * unverified: an owner who has entered credentials since is not told
 * that the old ones were refused.
 */
export function readUnverifiedNotice(
  app: Database,
  tenantId: string,
  about: { readonly accountId: string; readonly credentialsId: string },
): Promise<UnverifiedNotice> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<UnverifiedNotice> => {
    const found = await tx.query<{ name: string; notification_email: string | null }>(
      `SELECT t.name, t.notification_email
       FROM channel_accounts c JOIN tenants t ON t.id = c.tenant_id
       -- The tenant is a second guard: the scope's policy already shows this tenant's rows only.
       WHERE c.id = $1 AND c.tenant_id = $2 AND c.credentials_id = $3 AND c.verified_at IS NULL`,
      [about.accountId, tenantId, about.credentialsId],
    );
    const row = found.rows[0];
    return row === undefined
      ? { kind: "nothing" }
      : { kind: "tell", tenantName: row.name, notificationEmail: row.notification_email };
  });
}

export type CheckAllowance =
  | { readonly allowed: true }
  /** Over the limit: when the hour that is being counted ends. */
  | { readonly allowed: false; readonly retryAfterSeconds: number };

const HOUR_MS = 60 * 60 * 1000;

/**
 * K12: counts one entering or asking against the tenant's hour, before
 * the call to the channel is made. The hour starts at the first call
 * counted in it. Counted under the tenant's row lock, so two processes
 * share the count and two calls at once cannot both be the tenth.
 */
export function countCheck(app: Database, tenantId: string, now?: Date): Promise<CheckAllowance> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<CheckAllowance> => {
    const tenant = await tx.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [
      tenantId,
    ]);
    if (tenant.rowCount !== 1) {
      // A session's tenant exists: this is a caller's fault, said plainly.
      throw new Error("countCheck: no such tenant");
    }
    const at = new Date(await stamp(tx, now));
    const found = await tx.query<{ window_started_at: Date; calls: number }>(
      "SELECT window_started_at, calls FROM channel_check_counts WHERE tenant_id = $1",
      [tenantId],
    );
    const row = found.rows[0];
    if (row === undefined) {
      await tx.query(
        "INSERT INTO channel_check_counts (tenant_id, window_started_at, calls) VALUES ($1, $2, 1)",
        [tenantId, at],
      );
      return { allowed: true };
    }
    const ends = row.window_started_at.getTime() + HOUR_MS;
    if (at.getTime() >= ends) {
      await tx.query(
        "UPDATE channel_check_counts SET window_started_at = $2, calls = 1 WHERE tenant_id = $1",
        [tenantId, at],
      );
      return { allowed: true };
    }
    if (row.calls >= CHANNEL_CHECKS_PER_HOUR) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((ends - at.getTime()) / 1000)),
      };
    }
    await tx.query("UPDATE channel_check_counts SET calls = calls + 1 WHERE tenant_id = $1", [
      tenantId,
    ]);
    return { allowed: true };
  });
}
