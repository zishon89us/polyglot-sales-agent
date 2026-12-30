// The users of a tenant, as an owner manages them (M4 unit U10; design
// note docs/design/notes/m4-u10-users-of-a-tenant.md, P3 to P17): the
// list, an invitation, a change of role, a removal. Everything here
// runs as the application's role inside one tenant and is given no way
// to another tenant's rows (P7): whether an address has an account
// elsewhere is neither asked nor answered here.
//
// No audit entry written here holds an address (P17).
//
// **What the callers hold, not these functions** (Gate 4, G6 and G8):
// `actorUserId` is taken as an owner of the tenant who is signed in: the
// route's guard says so. The table holds it to the tenant and to nothing
// more. And `now` is for tests: a route passes none, since P9's hour is
// counted by the time these functions write.

import {
  DISPLAY_NAME_CHANGES_PER_DAY,
  INVITATION_EMAIL_JOB,
  USER_INVITES_PER_HOUR,
  USER_INVITES_TO_ONE_PER_HOUR,
} from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";
import { endHoldsOf } from "./hold.ts";
import { enqueueJob } from "./jobs.ts";
import { stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

export type UserRole = "owner" | "agent";

/** A user as an owner sees them (P16). Never a removed one. */
export interface TenantUser {
  readonly id: string;
  readonly email: string;
  readonly role: UserRole;
  /** `invited`: no password yet. */
  readonly status: "invited" | "active";
  /** What the user says they are called; null until they say. */
  readonly displayName: string | null;
  /** For an invited user: when the link stops working, or null while no link has been made. Absent for an active one. */
  readonly invitationExpiresAt?: Date | null;
}

const HOUR_MS = 60 * 60 * 1000;
const LAST_OWNER = "users_keep_an_owner";
const IN_A_TENANT = "users_one_address_in_a_tenant";

// P16: the newest link that has been made and not used says when the invitation ends.
const USER = `u.id, u.email, u.role, u.has_password, u.display_name,
  (SELECT max(t.expires_at) FROM auth_tokens t
    WHERE t.user_id = u.id AND t.kind = 'invitation' AND t.used_at IS NULL) AS expires_at`;

interface UserRow {
  id: string;
  email: string;
  role: UserRole;
  has_password: boolean;
  display_name: string | null;
  expires_at: Date | null;
}

function shown(row: UserRow): TenantUser {
  return row.has_password
    ? {
        id: row.id,
        email: row.email,
        role: row.role,
        status: "active",
        displayName: row.display_name,
      }
    : {
        id: row.id,
        email: row.email,
        role: row.role,
        status: "invited",
        displayName: row.display_name,
        invitationExpiresAt: row.expires_at,
      };
}

async function read(tx: Tx, userId: string): Promise<TenantUser | undefined> {
  const found = await tx.query<UserRow>(
    `SELECT ${USER} FROM users u WHERE u.id = $1 AND u.removed_at IS NULL`,
    [userId],
  );
  const row = found.rows[0];
  return row === undefined ? undefined : shown(row);
}

async function audit(
  tx: Tx,
  tenantId: string,
  action: string,
  userId: string,
  actorUserId: string,
  details: Readonly<Record<string, string | boolean>>,
  at: string,
): Promise<void> {
  // The entry's time is the transaction's own reading of the clock: P9 counts by it.
  await tx.query(
    `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details, created_at)
     VALUES ($1, $2, 'user', $3, $4, $5::jsonb, $6)`,
    [tenantId, action, userId, actorUserId, JSON.stringify(details), at],
  );
}

export type OwnNameResult =
  | { readonly kind: "changed" }
  /** The name they have: nothing was written. */
  | { readonly kind: "unchanged" }
  /** N3: too many changes in 24 hours. Nothing was written. */
  | { readonly kind: "limited"; readonly retryAfterSeconds: number }
  /** No such user of the tenant, or removed. */
  | { readonly kind: "no-such-user" };

/**
 * A user sets or changes their own display name (design note M4 U11b, N1
 * and N3). `name` is what `displayName` of the core package gave: this
 * does not check it again, and the table holds less than that function
 * does. At most five changes in 24 hours, counted from the audit log
 * under the user's row, so that two requests at once cannot both pass.
 * The audit entry says that the name changed and never what from or to.
 */
export function changeOwnName(
  app: Database,
  tenantId: string,
  userId: string,
  name: string,
  now?: Date,
): Promise<OwnNameResult> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const found = await tx.query<{ display_name: string | null }>(
      "SELECT display_name FROM users WHERE id = $1 AND removed_at IS NULL FOR NO KEY UPDATE",
      [userId],
    );
    const row = found.rows[0];
    if (row === undefined) {
      return { kind: "no-such-user" };
    }
    if (row.display_name === name) {
      return { kind: "unchanged" };
    }
    const at = await stamp(tx, now);
    const counted = await tx.query<{ n: number; oldest: Date | null }>(
      `SELECT count(*)::int AS n, min(created_at) AS oldest FROM audit_log
       WHERE tenant_id = $1 AND action = 'user.name-changed' AND subject_id = $2
         AND created_at > $3::timestamptz - interval '24 hours'`,
      [tenantId, userId, at],
    );
    const changes = counted.rows[0];
    if (changes !== undefined && changes.n >= DISPLAY_NAME_CHANGES_PER_DAY && changes.oldest) {
      const left = new Date(changes.oldest).getTime() + 24 * HOUR_MS - new Date(at).getTime();
      return { kind: "limited", retryAfterSeconds: Math.max(1, Math.ceil(left / 1000)) };
    }
    await tx.query("UPDATE users SET display_name = $2 WHERE id = $1", [userId, name]);
    await audit(tx, tenantId, "user.name-changed", userId, userId, {}, at);
    return { kind: "changed" };
  });
}

/** P16: the tenant's users who are not removed, oldest first. */
export function listUsers(app: Database, tenantId: string): Promise<TenantUser[]> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const found = await tx.query<UserRow>(
      `SELECT ${USER} FROM users u WHERE u.removed_at IS NULL ORDER BY u.created_at, u.id`,
    );
    return found.rows.map(shown);
  });
}

export type InviteUserResult =
  | { readonly kind: "invited"; readonly user: TenantUser; readonly again: boolean }
  /** P5: the address is an active user of this tenant. Nothing was written. */
  | { readonly kind: "already-user" }
  /** P9: too many invitations this hour. Nothing was written. */
  | { readonly kind: "limited"; readonly retryAfterSeconds: number };

/** P9: the seconds until the oldest counted invitation is an hour old, if `limit` of them were written this hour. */
async function waitFor(
  tx: Tx,
  tenantId: string,
  at: string,
  limit: number,
  userId?: string,
): Promise<number | undefined> {
  const counted = await tx.query<{ n: number; oldest: Date | null }>(
    `SELECT count(*)::int AS n, min(created_at) AS oldest FROM audit_log
     WHERE tenant_id = $1 AND action = 'user.invited' AND actor_user_id IS NOT NULL
       AND created_at > $2::timestamptz - interval '1 hour'
       AND ($3::uuid IS NULL OR subject_id = $3)`,
    [tenantId, at, userId ?? null],
  );
  const row = counted.rows[0];
  if (row === undefined || row.n < limit || row.oldest === null) {
    return undefined;
  }
  const left = new Date(row.oldest).getTime() + HOUR_MS - new Date(at).getTime();
  return Math.max(1, Math.ceil(left / 1000));
}

/**
 * P3 to P7 and P9: invites an address as an owner or an agent. One
 * transaction whose first statement holds the tenant's row, so two
 * owners inviting at once go one after the other and the limits are
 * counted against what the other wrote.
 *
 * `email` is taken as given: the caller has checked it with
 * `isStaffAddress` and folded it to lower case (P2).
 */
export function inviteUser(
  app: Database,
  tenantId: string,
  actorUserId: string,
  email: string,
  role: UserRole,
  now?: Date,
): Promise<InviteUserResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<InviteUserResult> => {
    await tx.query("SELECT 1 FROM tenants WHERE id = $1 FOR NO KEY UPDATE", [tenantId]);
    const at = await stamp(tx, now);
    const own = async () =>
      (
        await tx.query<{ id: string; has_password: boolean }>(
          `SELECT id, has_password FROM users
           WHERE email = $1 AND removed_at IS NULL FOR NO KEY UPDATE`,
          [email],
        )
      ).rows[0];
    let known = await own();
    if (known?.has_password === true) {
      return { kind: "already-user" };
    }
    // Only invitations that are written count, so the limits come after the refusal above (P9).
    const wait =
      (await waitFor(tx, tenantId, at, USER_INVITES_PER_HOUR)) ??
      (known === undefined
        ? undefined
        : await waitFor(tx, tenantId, at, USER_INVITES_TO_ONE_PER_HOUR, known.id));
    if (wait !== undefined) {
      return { kind: "limited", retryAfterSeconds: wait };
    }
    let userId: string;
    if (known === undefined) {
      // The tenant's row is held, so no other owner's invitation is between the look and this.
      // A command of ops is not behind that lock: its row, written at the same moment, is met
      // here as the index's refusal and then seen.
      await tx.query("SAVEPOINT invite_user");
      try {
        const made = await tx.query<{ id: string }>(
          "INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, $3) RETURNING id",
          [tenantId, email, role],
        );
        userId = made.rows[0]?.id as string;
      } catch (error) {
        const refused = error as { code?: unknown; constraint?: unknown };
        if (refused.code !== "23505" || refused.constraint !== IN_A_TENANT) {
          throw error;
        }
        await tx.query("ROLLBACK TO SAVEPOINT invite_user");
        known = await own();
        if (known === undefined) {
          // The index refused a row that is then gone: removed in between. The caller may try again.
          throw error;
        }
        if (known.has_password) {
          return { kind: "already-user" };
        }
        userId = known.id;
      }
    } else {
      userId = known.id;
    }
    const again = known !== undefined;
    if (again) {
      // P4: the earlier link stops working, and the role is the one now asked for.
      await tx.query(
        "DELETE FROM auth_tokens WHERE user_id = $1 AND kind = 'invitation' AND used_at IS NULL",
        [userId],
      );
      await tx.query("UPDATE users SET role = $2 WHERE id = $1 AND role <> $2", [userId, role]);
    }
    const token = await tx.query<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'invitation') RETURNING id",
      [tenantId, userId],
    );
    await audit(tx, tenantId, "user.invited", userId, actorUserId, { role, again }, at);
    await enqueueJob(tx, {
      type: INVITATION_EMAIL_JOB,
      tenantId,
      payload: { tokenId: token.rows[0]?.id as string },
      runAt: new Date(at),
    });
    return { kind: "invited", user: (await read(tx, userId)) as TenantUser, again };
  });
}

export type ChangeRoleResult =
  /** `changed` is false when the user had the role already: nothing was written (P12). */
  | { readonly kind: "done"; readonly user: TenantUser; readonly changed: boolean }
  /** P15: nobody of this tenant who is not removed has that identifier. */
  | { readonly kind: "not-found" }
  /** P13: the last owner who can sign in. */
  | { readonly kind: "last-owner" };

/** Runs one statement that the table's rule about the last owner may refuse, and says whether it did. */
async function unlessLastOwner(tx: Tx, text: string, values: unknown[]): Promise<boolean> {
  await tx.query("SAVEPOINT keep_an_owner");
  try {
    await tx.query(text, values);
  } catch (error) {
    const refused = error as { code?: unknown; constraint?: unknown };
    if (refused.code !== "23514" || refused.constraint !== LAST_OWNER) {
      throw error;
    }
    await tx.query("ROLLBACK TO SAVEPOINT keep_an_owner");
    return false;
  }
  await tx.query("RELEASE SAVEPOINT keep_an_owner");
  return true;
}

/** P12, P13: makes a user an owner or an agent. It takes effect at the user's next request; no session is ended. */
export function changeUserRole(
  app: Database,
  tenantId: string,
  actorUserId: string,
  userId: string,
  role: UserRole,
  now?: Date,
): Promise<ChangeRoleResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<ChangeRoleResult> => {
    const held = await tx.query<{ role: UserRole }>(
      "SELECT role FROM users WHERE id = $1 AND removed_at IS NULL FOR NO KEY UPDATE",
      [userId],
    );
    const before = held.rows[0]?.role;
    if (before === undefined) {
      return { kind: "not-found" };
    }
    if (before !== role) {
      if (
        !(await unlessLastOwner(tx, "UPDATE users SET role = $2 WHERE id = $1", [userId, role]))
      ) {
        return { kind: "last-owner" };
      }
      await audit(
        tx,
        tenantId,
        "user.role-changed",
        userId,
        actorUserId,
        {
          from: before,
          to: role,
        },
        await stamp(tx, now),
      );
    }
    return { kind: "done", user: (await read(tx, userId)) as TenantUser, changed: before !== role };
  });
}

export type RemoveUserResult =
  /** `invitation`: the user had no password, so an invitation was taken back and the address emptied (P11). */
  | { readonly kind: "removed"; readonly invitation: boolean }
  | { readonly kind: "not-found" }
  | { readonly kind: "last-owner" };

/**
 * P10, P11, P13: removes a user. The table's own trigger ends their
 * sessions, their unused links and what was counted against them, in
 * this transaction; its commit is the instant of the removal. A user who
 * never had a password never acted, and their address is emptied at
 * once; one who did keeps it, for the audit log to be read by.
 */
export function removeUser(
  app: Database,
  tenantId: string,
  actorUserId: string,
  userId: string,
  now?: Date,
): Promise<RemoveUserResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<RemoveUserResult> => {
    const held = await tx.query<{ has_password: boolean }>(
      "SELECT has_password FROM users WHERE id = $1 AND removed_at IS NULL FOR NO KEY UPDATE",
      [userId],
    );
    // Read once the row is held: a sign-in or an acceptance this waited for is earlier than the removal.
    const at = await stamp(tx, now);
    const before = held.rows[0];
    if (before === undefined) {
      return { kind: "not-found" };
    }
    const invitation = !before.has_password;
    const removed = await unlessLastOwner(
      tx,
      `UPDATE users SET removed_at = $2, password_hash = NULL,
              email = CASE WHEN $3 THEN NULL ELSE email END
       WHERE id = $1`,
      [userId, at, invitation],
    );
    if (!removed) {
      return { kind: "last-owner" };
    }
    // The actor may be the user removed: the row stays, so the entry keeps its actor.
    await audit(tx, tenantId, "user.removed", userId, actorUserId, { invitation }, at);
    // What they held is on the waiting list again, for anybody (US-D7, 4).
    await endHoldsOf(tx, tenantId, userId, { why: "holder-removed", actorUserId, at });
    return { kind: "removed", invitation };
  });
}
