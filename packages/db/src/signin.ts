// Signing in, as rows (M4 unit U4, part one): the design note
// docs/design/notes/m4-u4-signing-in.md, whose case numbers the comments
// and the tests use. Hashing a password, cookies and the forgery checks
// are the API's; nothing here sees a password, a token or a session's
// identifier, only their hashes.
//
// Two roles. Before a tenant is known the cross-tenant role finds whose
// tenant an address, a session or a link is (section 3) and counts a
// source's attempts (section 4). Everything else is the application
// role's, inside that tenant.
//
// Every time a rule compares is taken once for a call, from the
// database's clock or from the `now` a test passes, and compared in SQL,
// so that nothing is lost to a coarser clock on the way. A new row's own
// times (a session's making and first use, a link's making) are the
// table's defaults, the start of the transaction, which the application's
// role cannot set: a moment before the call's time, never after it.

import {
  type LinkKind,
  LOCKOUT,
  RESET_EMAIL_JOB,
  RESET_EMAILS,
  SESSION,
  SOURCE_LIMITS,
  type SourceLimitKind,
} from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";
import { endHoldsOf } from "./hold.ts";
import { enqueueJob } from "./jobs.ts";
import { stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

const MS = "::bigint * interval '1 millisecond'";
/** The index that holds one address to one user who can sign in, across tenants (migration 0026). */
const ONE_ADDRESS = "users_one_address";

/** One entry in the tenant's audit log, with the user as its subject (section 10). Never an address. */
async function audit(
  tx: Tx,
  tenantId: string,
  action: string,
  userId: string,
  actor: boolean,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id)
     VALUES ($1, $2, 'user', $3, $4)`,
    [tenantId, action, userId, actor ? userId : null],
  );
}

// ---------------------------------------------------------------------
// Before a tenant is known (section 3).

/**
 * The user of an address who can sign in, and their tenant: not removed,
 * and with a password. At most one such row exists (migration 0026: one
 * address signs in to one tenant). A person who is only invited, by one
 * tenant or by several, is not found, and neither is a removed user
 * (design note m4-u10, P1).
 */
export async function findUserByAddress(
  cross: Database,
  email: string,
): Promise<{ tenantId: string; userId: string } | undefined> {
  const found = await poolOf(cross).query<{ tenant_id: string; id: string }>(
    "SELECT tenant_id, id FROM users WHERE email = $1 AND removed_at IS NULL AND has_password",
    [email],
  );
  const row = found.rows[0];
  return row === undefined ? undefined : { tenantId: row.tenant_id, userId: row.id };
}

/** The session whose identifier has this SHA-256, and its tenant. Whether it is still live is `useSession`'s. */
export async function findSession(
  cross: Database,
  idHash: Uint8Array,
): Promise<{ tenantId: string; sessionId: string } | undefined> {
  const found = await poolOf(cross).query<{ tenant_id: string; id: string }>(
    "SELECT tenant_id, id FROM user_sessions WHERE session_id_hash = $1",
    [Buffer.from(idHash)],
  );
  const row = found.rows[0];
  return row === undefined ? undefined : { tenantId: row.tenant_id, sessionId: row.id };
}

/** The invitation or reset whose token has this SHA-256, and its tenant. Whether it can be used is `readLink`'s. */
export async function findLink(
  cross: Database,
  tokenHash: Uint8Array,
): Promise<{ tenantId: string; tokenId: string } | undefined> {
  const found = await poolOf(cross).query<{ tenant_id: string; id: string }>(
    "SELECT tenant_id, id FROM auth_tokens WHERE token_hash = $1",
    [Buffer.from(tokenHash)],
  );
  const row = found.rows[0];
  return row === undefined ? undefined : { tenantId: row.tenant_id, tokenId: row.id };
}

export type SourceCount =
  /** Counted: fewer than the limit were counted in the window before it. */
  | { readonly allowed: true }
  /** Not counted. `retryAfterSeconds`: until the oldest counted attempt is no longer counted, rounded up. */
  | { readonly allowed: false; readonly retryAfterSeconds: number };

/**
 * Counts one attempt of a source (S1 to S4): allowed if fewer than the
 * kind's limit were counted in the window before it, over any such
 * stretch of time and not fixed windows. A refused attempt is not
 * counted. Two at once are taken one after the other: the row is held.
 *
 * After a counted attempt, in a statement of its own, up to twenty rows
 * of the kind whose newest time is past are deleted, found by an index
 * and passing over any that another request holds, so that two requests
 * cannot wait on each other. A refused attempt deletes nothing: a source
 * that is held back costs no more than its count.
 *
 * `source` is 32 bytes: the SHA-256 of the client's address as the API
 * works it out.
 */
export async function countSourceAttempt(
  cross: Database,
  kind: SourceLimitKind,
  source: Uint8Array,
  now?: Date,
): Promise<SourceCount> {
  const { limit, windowMs } = SOURCE_LIMITS[kind];
  const key = Buffer.from(source);
  const pool = poolOf(cross);
  const client = await pool.connect();
  let at: string;
  let counted: { allowed: boolean; retry: number | null } | undefined;
  try {
    await client.query("BEGIN");
    at = await stamp(client, now);
    // Makes the row or holds the one there, until the commit.
    await client.query(
      `INSERT INTO source_limits AS s (kind, source) VALUES ($1, $2)
       ON CONFLICT (kind, source) DO UPDATE SET kind = s.kind`,
      [kind, key],
    );
    const updated = await client.query<{ allowed: boolean; retry: number | null }>(
      `UPDATE source_limits s
       SET recent = CASE WHEN k.n < $4 THEN k.times || $3::timestamptz ELSE k.times END,
           newest = CASE WHEN k.n < $4 THEN $3::timestamptz ELSE k.times[cardinality(k.times)] END
       FROM (SELECT coalesce(array_agg(t ORDER BY t), '{}') AS times, count(*) AS n
             FROM source_limits o, unnest(o.recent) AS t
             WHERE o.kind = $1 AND o.source = $2 AND t > $3::timestamptz - $5${MS}) k
       WHERE s.kind = $1 AND s.source = $2
       RETURNING k.n < $4 AS allowed,
                 ceil(extract(epoch FROM (k.times[1] + $5${MS} - $3::timestamptz)))::int AS retry`,
      [kind, key, at, limit, windowMs],
    );
    counted = updated.rows[0];
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (counted === undefined) {
    throw new Error("a source's attempt was not counted: its row was not there");
  }
  if (!counted.allowed) {
    return { allowed: false, retryAfterSeconds: Math.max(1, counted.retry ?? 1) };
  }
  // Tidying must not fail the request it rides on.
  await pool
    .query(
      `DELETE FROM source_limits WHERE (kind, source) IN (
         SELECT kind, source FROM source_limits
         WHERE kind = $1 AND newest <= $2::timestamptz - $3${MS}
         ORDER BY newest LIMIT 20 FOR UPDATE SKIP LOCKED)`,
      [kind, at, windowMs],
    )
    .catch(() => undefined);
  return { allowed: true };
}

// ---------------------------------------------------------------------
// A password, checked (sections 4 and 6).

export interface PasswordState {
  /** The stored hash, or `null` for a user who has not accepted their invitation. */
  readonly passwordHash: string | null;
  /** Whether the account is locked at this moment (K4). */
  readonly locked: boolean;
}

/**
 * What a password is checked against (step 4 of `signIn`; the first step
 * of `changePassword`). `undefined`: no such user in the tenant, or a
 * removed one. No row is held: the caller hashes next, with no
 * transaction open, and `finishSignIn` reads again.
 */
export function readPasswordState(
  app: Database,
  tenantId: string,
  userId: string,
  now?: Date,
): Promise<PasswordState | undefined> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const read = await tx.query<{ password_hash: string | null; locked: boolean }>(
      `SELECT u.password_hash,
              coalesce((SELECT s.locked_until > $2::timestamptz FROM sign_in_state s
                        WHERE s.user_id = u.id), false) AS locked
       FROM users u WHERE u.id = $1 AND u.removed_at IS NULL`,
      [userId, at],
    );
    const row = read.rows[0];
    return row === undefined ? undefined : { passwordHash: row.password_hash, locked: row.locked };
  });
}

/**
 * What the caller checked, with no transaction open: `checked` is the
 * stored hash the password was held against, or `null` when the dummy
 * was (no user, no password, or a lock, at the time of reading).
 */
export interface PasswordChecked {
  readonly checked: string | null;
  readonly matched: boolean;
}

type Judged =
  /** Refused, and nothing counted: removed, no password, locked, or the dummy was what was checked. */
  | { readonly kind: "refused" }
  /** Another hash is stored now than the one checked (A11): check again against this one. */
  | { readonly kind: "changed"; readonly passwordHash: string }
  /** A wrong password, counted (K1 to K3). `locked`: it was the fifth. */
  | { readonly kind: "failed"; readonly locked: boolean }
  | { readonly kind: "matched" };

/**
 * Step 5's reading again, holding the user's row and then their
 * `sign_in_state` (P7: `FOR NO KEY UPDATE`, so that an audit entry
 * naming the user never waits on it). Counts a failure, with its audit
 * entries.
 */
async function judge(
  tx: Tx,
  tenantId: string,
  userId: string,
  at: string,
  given: PasswordChecked,
): Promise<Judged> {
  const user = await tx.query<{ password_hash: string | null; removed: boolean }>(
    `SELECT password_hash, removed_at IS NOT NULL AS removed FROM users
     WHERE id = $1 FOR NO KEY UPDATE`,
    [userId],
  );
  const row = user.rows[0];
  if (row === undefined || row.removed || row.password_hash === null) {
    return { kind: "refused" };
  }
  const state = await tx.query<{ locked: boolean }>(
    `SELECT coalesce(locked_until > $2::timestamptz, false) AS locked FROM sign_in_state
     WHERE user_id = $1 FOR UPDATE`,
    [userId, at],
  );
  if (state.rows[0]?.locked === true || given.checked === null) {
    return { kind: "refused" };
  }
  if (given.checked !== row.password_hash) {
    return { kind: "changed", passwordHash: row.password_hash };
  }
  if (given.matched) {
    return { kind: "matched" };
  }
  // K2, K3: this failure with the earlier ones less than the window
  // before it; when that makes the limit, the lock, counted from this
  // failure, and the list emptied. The user's row is held, so two
  // failures at once are counted one after the other (K8).
  const counted = await tx.query<{ locked: boolean }>(
    `WITH k AS (
       SELECT coalesce((SELECT array_agg(t ORDER BY t)
                        FROM sign_in_state s, unnest(s.failures) AS t
                        WHERE s.user_id = $1 AND t > $3::timestamptz - $4${MS}), '{}')
              || $3::timestamptz AS kept)
     INSERT INTO sign_in_state (user_id, tenant_id, failures, locked_until)
     SELECT $1, $2,
            CASE WHEN cardinality(kept) >= $5 THEN '{}' ELSE kept END,
            CASE WHEN cardinality(kept) >= $5 THEN $3::timestamptz + $6${MS} END
     FROM k
     ON CONFLICT (user_id) DO UPDATE
       SET failures = EXCLUDED.failures, locked_until = EXCLUDED.locked_until
     RETURNING locked_until IS NOT NULL AS locked`,
    [userId, tenantId, at, LOCKOUT.windowMs, LOCKOUT.failures, LOCKOUT.lockMs],
  );
  const locked = counted.rows[0]?.locked === true;
  await audit(tx, tenantId, "sign-in.failed", userId, false);
  if (locked) {
    await audit(tx, tenantId, "sign-in.locked", userId, false);
  }
  return { kind: "failed", locked };
}

/** The SQL for "this session has ended at $at" (N2, N3), over a `user_sessions` row named `s`. */
const ENDED = `($AT::timestamptz >= s.last_used_at + ${SESSION.idleMs} * interval '1 millisecond'
                OR $AT::timestamptz >= s.created_at + ${SESSION.totalMs} * interval '1 millisecond')`;
const EXPIRES = `least(s.last_used_at + ${SESSION.idleMs} * interval '1 millisecond',
                       s.created_at + ${SESSION.totalMs} * interval '1 millisecond')`;

export interface NewSession {
  /** The SHA-256 of the identifier the browser will hold. */
  readonly idHash: Uint8Array;
  /** The forgery token, 32 bytes. */
  readonly csrfToken: Uint8Array;
}

export type SignInResult =
  | { readonly kind: "signed-in"; readonly sessionId: string; readonly expiresAt: Date }
  | Exclude<Judged, { kind: "matched" }>;

/**
 * Step 5 of `signIn`. On a match: the list of failures is emptied (K5),
 * the tenant's ended sessions are deleted, the stored hash is replaced
 * by `upgradedHash` if one is given (P6), a new session is made and the
 * sign-in is written to the audit log, all in one transaction.
 *
 * `session` is made by the caller for this call alone: an identifier a
 * browser sent is never the one stored.
 */
export function finishSignIn(
  app: Database,
  tenantId: string,
  userId: string,
  given: PasswordChecked,
  session: NewSession,
  options: { readonly upgradedHash?: string; readonly now?: Date } = {},
): Promise<SignInResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<SignInResult> => {
    const at = await stamp(tx, options.now);
    const judged = await judge(tx, tenantId, userId, at, given);
    if (judged.kind !== "matched") {
      return judged;
    }
    await tx.query("DELETE FROM sign_in_state WHERE user_id = $1", [userId]);
    await tx.query(`DELETE FROM user_sessions s WHERE ${ENDED.replaceAll("$AT", "$1")}`, [at]);
    if (options.upgradedHash !== undefined) {
      await tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
        userId,
        options.upgradedHash,
      ]);
    }
    // A hold whose holder's sessions all ran out was not in force. It does
    // not come back with this sign-in: the user takes the conversation
    // again if they want it (design note M4 U11, D4).
    const live = await tx.query("SELECT 1 FROM user_sessions WHERE user_id = $1 LIMIT 1", [userId]);
    if (live.rowCount === 0) {
      await endHoldsOf(tx, tenantId, userId, { why: "signed-in", actorUserId: userId, at });
    }
    const made = await tx.query<{ id: string; expires_at: Date }>(
      `INSERT INTO user_sessions AS s (tenant_id, user_id, session_id_hash, csrf_token)
       VALUES ($1, $2, $3, $4) RETURNING s.id, ${EXPIRES} AS expires_at`,
      [tenantId, userId, Buffer.from(session.idHash), Buffer.from(session.csrfToken)],
    );
    const row = made.rows[0] as { id: string; expires_at: Date };
    await audit(tx, tenantId, "sign-in.succeeded", userId, true);
    return { kind: "signed-in", sessionId: row.id, expiresAt: row.expires_at };
  });
}

// ---------------------------------------------------------------------
// The session on every request (section 6).

export type SessionUse =
  | {
      readonly kind: "live";
      readonly sessionId: string;
      readonly tenantId: string;
      readonly user: {
        readonly id: string;
        readonly email: string;
        readonly role: "owner" | "agent";
        /** What the user says they are called; null until they say. */
        readonly displayName: string | null;
      };
      readonly csrfToken: Uint8Array;
      /** The earlier of the last use written plus the idle time and the making plus the total time. */
      readonly expiresAt: Date;
    }
  /** No such session, or it had ended (N2, N3) and is now deleted. */
  | { readonly kind: "ended" };

/**
 * A request's session (N1 to N6): a session that has ended is deleted;
 * a live one whose last use was written a minute ago or more has it
 * written again. The role is the user's at this moment.
 */
export function useSession(
  app: Database,
  tenantId: string,
  sessionId: string,
  now?: Date,
): Promise<SessionUse> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<SessionUse> => {
    const at = await stamp(tx, now);
    // No row is held to read: a page's requests at the same moment do
    // not wait on each other, and a request that changes nothing writes
    // nothing. Each change below names its own condition again.
    const read = await tx.query<{ ended: boolean; stale: boolean }>(
      `SELECT ${ENDED.replaceAll("$AT", "$2")} AS ended,
              $2::timestamptz >= s.last_used_at + $3${MS} AS stale
       FROM user_sessions s WHERE s.id = $1`,
      [sessionId, at, SESSION.touchMs],
    );
    const state = read.rows[0];
    if (state === undefined) {
      return { kind: "ended" };
    }
    if (state.ended) {
      await tx.query(
        `DELETE FROM user_sessions s WHERE s.id = $1 AND ${ENDED.replaceAll("$AT", "$2")}`,
        [sessionId, at],
      );
      return { kind: "ended" };
    }
    if (state.stale) {
      // Only forward: of two requests at once the later time stays.
      await tx.query(
        "UPDATE user_sessions SET last_used_at = $2 WHERE id = $1 AND last_used_at < $2::timestamptz",
        [sessionId, at],
      );
    }
    const whose = await tx.query<{
      id: string;
      email: string | null;
      role: "owner" | "agent";
      removed: boolean;
      display_name: string | null;
      csrf_token: Buffer;
      expires_at: Date;
    }>(
      `SELECT u.id, u.email, u.role, u.removed_at IS NOT NULL AS removed, u.display_name,
              s.csrf_token,
              ${EXPIRES} AS expires_at
       FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1`,
      [sessionId],
    );
    const row = whose.rows[0];
    // A removed user has no session left (migration 0021); held to all the same.
    if (row === undefined || row.removed || row.email === null) {
      return { kind: "ended" };
    }
    return {
      kind: "live",
      sessionId,
      tenantId,
      user: { id: row.id, email: row.email, role: row.role, displayName: row.display_name },
      csrfToken: new Uint8Array(row.csrf_token),
      expiresAt: row.expires_at,
    };
  });
}

/**
 * After one of a user's sessions was deleted: if none is left that has
 * not run out, what they held is unheld (design note M4 U11, D4). A user
 * signed in elsewhere keeps their holds.
 */
async function endHoldsUnlessSignedIn(
  tx: Tx,
  tenantId: string,
  userId: string,
  given: { readonly signOut: boolean; readonly now?: Date | undefined },
): Promise<void> {
  const at = await stamp(tx, given.now);
  const live = await tx.query(
    `SELECT 1 FROM user_sessions s WHERE s.user_id = $1 AND NOT (${ENDED.replaceAll("$AT", "$2")}) LIMIT 1`,
    [userId, at],
  );
  if (live.rowCount === 0) {
    // The user signed out; or their session was on a browser somebody
    // else then signed in on, which is nobody's act of theirs.
    await endHoldsOf(
      tx,
      tenantId,
      userId,
      given.signOut
        ? { why: "signed-out", actorUserId: userId, at }
        : { why: "session-replaced", actorUserId: null, at },
    );
  }
}

/**
 * Ends one session. `signOut`: written to the audit log, by the user.
 * Without it: the session a sign-in replaces (step 6), which the new
 * sign-in's own entry covers. False: there was no such session.
 */
export function endSession(
  app: Database,
  tenantId: string,
  sessionId: string,
  options: { readonly signOut: boolean; readonly now?: Date | undefined },
): Promise<boolean> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // The user's row before the session's, as a sign-in takes them: two
    // sessions of one user ended at once are then one after the other,
    // and the second sees that none is left (design note M4 U11, D4).
    const whose = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM user_sessions WHERE id = $1",
      [sessionId],
    );
    if (whose.rows[0] !== undefined) {
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [
        whose.rows[0].user_id,
      ]);
    }
    const ended = await tx.query<{ user_id: string }>(
      "DELETE FROM user_sessions WHERE id = $1 RETURNING user_id",
      [sessionId],
    );
    const userId = ended.rows[0]?.user_id;
    if (userId === undefined) {
      return false;
    }
    if (options.signOut) {
      await audit(tx, tenantId, "sign-out", userId, true);
    }
    await endHoldsUnlessSignedIn(tx, tenantId, userId, options);
    return true;
  });
}

// ---------------------------------------------------------------------
// Links (sections 7 and 8).

/** The SQL for "this link can be used at $AT", over `auth_tokens t` joined to `users u`. */
const USABLE = `t.kind = $KIND AND t.used_at IS NULL AND t.token_hash IS NOT NULL
                AND t.expires_at > $AT::timestamptz AND u.removed_at IS NULL
                AND (t.kind <> 'invitation' OR u.password_hash IS NULL)`;

/**
 * Step 3 of a confirmation: whether the link is of this kind, not used,
 * not past its time, its user not removed and, for an invitation,
 * without a password. Nothing is held; `useLink` reads again. A caller
 * makes no hash of a password for a link that fails here.
 */
export function readLink(
  app: Database,
  tenantId: string,
  tokenId: string,
  kind: LinkKind,
  now?: Date,
): Promise<boolean> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const read = await tx.query(
      `SELECT 1 FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.id = $1 AND ${USABLE.replace("$KIND", "$2").replace("$AT", "$3")}`,
      [tokenId, kind, at],
    );
    return read.rowCount === 1;
  });
}

/**
 * What a link is used for. An invitation is accepted with the name the
 * person gives (design note M4 U11b, N2), as `displayName` of the core
 * package returned it; a reset has no way to carry one.
 */
export type LinkUse =
  | { readonly kind: "invitation"; readonly displayName: string }
  | { readonly kind: "reset" };

/**
 * Step 5 of a confirmation, holding the user's row first and the link's
 * second, as a removal and the worker's job take them. Checks step 3
 * again, **and that the row's hash is still `tokenHash`** (a job that
 * ran again has replaced it, and the old token is dead: T9). Then the
 * password's hash is stored and the link marked used.
 *
 * A reset also ends every session of the user, deletes their other
 * unused resets and lifts the lockout (K6). An invitation signs nobody
 * in. False: the link cannot be used (one answer for every reason: T3).
 *
 * **One more reason since migration 0026** (design note m4-u10, P1 and
 * P8): the address has an account with another tenant, so the password
 * cannot be set here. Nothing is written and the link is not spent: it
 * works again if that other account is removed while the link lasts.
 */
export function useLink(
  app: Database,
  tenantId: string,
  tokenId: string,
  link: LinkUse,
  tokenHash: Uint8Array,
  passwordHash: string,
  now?: Date,
): Promise<boolean> {
  const kind = link.kind;
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const whose = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM auth_tokens WHERE id = $1",
      [tokenId],
    );
    const userId = whose.rows[0]?.user_id;
    if (userId === undefined) {
      return false;
    }
    await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [userId]);
    const held = await tx.query(
      `SELECT 1 FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.id = $1 AND t.token_hash = $4
         AND ${USABLE.replace("$KIND", "$2").replace("$AT", "$3")}
       FOR UPDATE OF t`,
      [tokenId, kind, at, Buffer.from(tokenHash)],
    );
    if (held.rowCount !== 1) {
      return false;
    }
    // Nothing has been written yet, so going back to here leaves the link as it was.
    await tx.query("SAVEPOINT set_password");
    try {
      if (link.kind === "invitation") {
        // The name the person gave with their password, in the one statement.
        await tx.query("UPDATE users SET password_hash = $2, display_name = $3 WHERE id = $1", [
          userId,
          passwordHash,
          link.displayName,
        ]);
      } else {
        await tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, passwordHash]);
      }
    } catch (error) {
      const refused = error as { code?: unknown; constraint?: unknown };
      if (refused.code !== "23505" || refused.constraint !== ONE_ADDRESS) {
        throw error;
      }
      await tx.query("ROLLBACK TO SAVEPOINT set_password");
      return false;
    }
    await tx.query("RELEASE SAVEPOINT set_password");
    await tx.query("UPDATE auth_tokens SET used_at = $2 WHERE id = $1", [tokenId, at]);
    if (kind === "reset") {
      await tx.query("DELETE FROM user_sessions WHERE user_id = $1", [userId]);
      // With no actor, as the reset's own entry below: a link was used.
      await endHoldsOf(tx, tenantId, userId, { why: "password-reset", actorUserId: null, at });
      await tx.query(
        "DELETE FROM auth_tokens WHERE user_id = $1 AND kind = 'reset' AND used_at IS NULL",
        [userId],
      );
      await tx.query("DELETE FROM sign_in_state WHERE user_id = $1", [userId]);
      await audit(tx, tenantId, "password.reset-completed", userId, false);
    } else {
      await audit(tx, tenantId, "user.invitation-accepted", userId, false);
    }
    return true;
  });
}

/**
 * Step 4 of `requestPasswordReset`, holding the user's row: nothing for
 * a user who is removed or has no password (Q2, Q3), or who has three
 * reset rows written less than an hour ago (S5, Q4). Else a reset with
 * no token, the job that makes one and emails it, and the audit entry.
 *
 * First the user's reset rows that can never be used are deleted: unused
 * and past their time, or a day old without ever getting a token.
 *
 * True: a reset was queued. The caller answers alike either way.
 */
export function requestReset(
  app: Database,
  tenantId: string,
  userId: string,
  now?: Date,
): Promise<boolean> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const user = await tx.query<{ usable: boolean }>(
      `SELECT removed_at IS NULL AND password_hash IS NOT NULL AS usable FROM users
       WHERE id = $1 FOR NO KEY UPDATE`,
      [userId],
    );
    if (user.rows[0]?.usable !== true) {
      return false;
    }
    await tx.query(
      `DELETE FROM auth_tokens
       WHERE user_id = $1 AND kind = 'reset' AND used_at IS NULL
         AND (expires_at <= $2::timestamptz
              OR (token_hash IS NULL AND created_at <= $2::timestamptz - interval '1 day'))`,
      [userId, at],
    );
    const recent = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM auth_tokens
       WHERE user_id = $1 AND kind = 'reset' AND created_at > $2::timestamptz - $3${MS}`,
      [userId, at, RESET_EMAILS.windowMs],
    );
    if (Number(recent.rows[0]?.n) >= RESET_EMAILS.limit) {
      return false;
    }
    const made = await tx.query<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset') RETURNING id",
      [tenantId, userId],
    );
    await enqueueJob(tx, {
      type: RESET_EMAIL_JOB,
      tenantId,
      payload: { tokenId: made.rows[0]?.id as string },
      runAt: new Date(at),
    });
    await audit(tx, tenantId, "password.reset-requested", userId, false);
    return true;
  });
}

export type PasswordChangeResult =
  /** Stored; the user's other sessions are ended and their unused resets deleted. */
  | { readonly kind: "stored" }
  /** `sessionId` is not a session of this user (it ended a moment ago, or never was): nothing is changed. */
  | { readonly kind: "no-session" }
  | Exclude<Judged, { kind: "matched" }>;

/**
 * The last step of `changePassword` (section 8; K7): the current
 * password judged as a sign-in's is, a wrong one counted as a failure.
 * On a match `newHash` is stored, every session of the user but
 * `sessionId` is ended, their unused resets are deleted and the change
 * is written to the audit log.
 *
 * `newHash` is used only on a match; a caller that found the current
 * password wrong passes `matched: false` and need not have hashed a new
 * one. `sessionId` must be a session of this user: with any other, a
 * match would end every session they have, so the answer is
 * `no-session` and nothing is changed.
 */
export function finishPasswordChange(
  app: Database,
  tenantId: string,
  userId: string,
  sessionId: string,
  given: PasswordChecked,
  newHash: string | undefined,
  now?: Date,
): Promise<PasswordChangeResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<PasswordChangeResult> => {
    const at = await stamp(tx, now);
    const judged = await judge(tx, tenantId, userId, at, given);
    if (judged.kind !== "matched") {
      return judged;
    }
    if (newHash === undefined) {
      throw new Error("a matched password change needs the new password's hash");
    }
    const own = await tx.query("SELECT 1 FROM user_sessions WHERE id = $1 AND user_id = $2", [
      sessionId,
      userId,
    ]);
    if (own.rowCount !== 1) {
      // Ended a moment ago, or never the user's: nothing is changed.
      return { kind: "no-session" };
    }
    await tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, newHash]);
    await tx.query("DELETE FROM user_sessions WHERE user_id = $1 AND id <> $2", [
      userId,
      sessionId,
    ]);
    await tx.query(
      "DELETE FROM auth_tokens WHERE user_id = $1 AND kind = 'reset' AND used_at IS NULL",
      [userId],
    );
    await tx.query("DELETE FROM sign_in_state WHERE user_id = $1", [userId]);
    await audit(tx, tenantId, "password.changed", userId, true);
    return { kind: "stored" };
  });
}
