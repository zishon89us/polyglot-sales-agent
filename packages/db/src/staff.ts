// The business's own people, as rows (M4; migration 0021): inviting an
// owner, and giving an invitation its link. Signing in is M4 unit U4's.
//
// Everything here but one look runs as the application's role inside one
// tenant. Since migration 0026 an address that another tenant holds is
// no refusal: an invitation is written whatever is so elsewhere, and a
// second account is refused when the invited person sets a password
// (`useLink`). Only the commands of ops are told that an address has an
// account elsewhere, by `inviteOwnerAsOperator`; an owner must not be
// (#224).

import { INVITATION_EMAIL_JOB, LINK_LIFETIME_MS, type LinkKind } from "@polyglot-sales-agent/core";
import { type Database, poolOf } from "./connect.ts";
import { enqueueJob } from "./jobs.ts";
import { stamp } from "./sessions.ts";
import { withTenant } from "./tenant.ts";

export type InviteOwnerResult =
  /** The link's row is written and its email is queued. `again`: the person had been invited before. */
  | {
      readonly kind: "invited";
      readonly userId: string;
      readonly tokenId: string;
      readonly again: boolean;
    }
  /** The address is a user of this tenant who has a password already. */
  | { readonly kind: "has-account" }
  /** The address is a user of this tenant who is not an owner. */
  | { readonly kind: "not-an-owner" }
  /** The address has an account with another tenant. Only `inviteOwnerAsOperator` answers this. */
  | { readonly kind: "address-taken" }
  /** No such tenant. */
  | { readonly kind: "no-tenant" };

/**
 * Invites an owner to a tenant (US-D10, 1): the user, with no password;
 * the invitation, with no token; and the job that makes the token and
 * sends the link (ADR 0015), all in one transaction. An earlier
 * invitation of the same person that was not used is ended: only the
 * newest link works.
 *
 * `email` is taken as given: the caller has checked it with
 * `isStaffAddress`.
 */
export function inviteOwner(
  app: Database,
  tenantId: string,
  email: string,
  now?: Date,
): Promise<InviteOwnerResult> {
  return withTenant(poolOf(app), tenantId, async (tx): Promise<InviteOwnerResult> => {
    const at = await stamp(tx, now);
    const tenant = await tx.query("SELECT 1 FROM tenants WHERE id = $1", [tenantId]);
    if (tenant.rowCount !== 1) {
      return { kind: "no-tenant" } as const;
    }
    // The tenant's own user of that address, if there is one, held: an
    // invitation is written for a user who is not removed (migration 0021).
    const own = async () =>
      (
        await tx.query<{ id: string; has_password: boolean; role: string }>(
          `SELECT id, password_hash IS NOT NULL AS has_password, role FROM users
           WHERE email = $1 AND removed_at IS NULL FOR NO KEY UPDATE`,
          [email],
        )
      ).rows[0];
    let known = await own();
    let userId = known?.id ?? "";
    if (known === undefined) {
      // This tenant's own user of that address, written by an invitation
      // that ran at the same moment, is met here as the index's refusal
      // and then seen. Another tenant's user of it is no refusal since
      // migration 0026: an invitation is written whatever is so elsewhere.
      await tx.query("SAVEPOINT invite_owner");
      try {
        const made = await tx.query<{ id: string }>(
          "INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'owner') RETURNING id",
          [tenantId, email],
        );
        userId = made.rows[0]?.id as string;
      } catch (error) {
        const refused = error as { code?: unknown; constraint?: unknown };
        if (refused.code !== "23505" || refused.constraint !== "users_one_address_in_a_tenant") {
          throw error;
        }
        await tx.query("ROLLBACK TO SAVEPOINT invite_owner");
        known = await own();
        if (known === undefined) {
          // The index refused a row that is then not there: removed in between. The caller may try again.
          throw error;
        }
        userId = known.id;
      }
    }
    const again = known !== undefined;
    if (known?.has_password === true) {
      return { kind: "has-account" } as const;
    }
    if (known !== undefined && known.role !== "owner") {
      return { kind: "not-an-owner" } as const;
    }
    await tx.query(
      "DELETE FROM auth_tokens WHERE user_id = $1 AND kind = 'invitation' AND used_at IS NULL",
      [userId],
    );
    const token = await tx.query<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'invitation') RETURNING id",
      [tenantId, userId],
    );
    const tokenId = token.rows[0]?.id as string;
    // ADR 0008, "The audit log": an invitation sent, with the user as its
    // subject and never the address. No actor: an operator is not a user.
    await tx.query(
      `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, details)
       VALUES ($1, 'user.invited', 'user', $2, $3::jsonb)`,
      [tenantId, userId, JSON.stringify({ role: "owner", by: "ops", again })],
    );
    await enqueueJob(tx, {
      type: INVITATION_EMAIL_JOB,
      tenantId,
      payload: { tokenId },
      runAt: new Date(at),
    });
    return { kind: "invited", userId, tokenId, again } as const;
  });
}

/**
 * `inviteOwner` for the commands of ops, which alone are told when an
 * address has an account with another tenant (ADR 0008; design note
 * m4-u10, P1): without this whoever runs the service could
 * give a new tenant a first owner who can never accept. The look is the
 * cross-tenant role's and comes first, outside the invitation's
 * transaction: an account made between the two is met when the person
 * accepts, as for anybody.
 */
export async function inviteOwnerAsOperator(
  cross: Database,
  app: Database,
  tenantId: string,
  email: string,
  now?: Date,
): Promise<InviteOwnerResult> {
  const elsewhere = await poolOf(cross).query(
    `SELECT 1 FROM users
     WHERE email = $1 AND removed_at IS NULL AND has_password AND tenant_id <> $2`,
    [email, tenantId],
  );
  if (elsewhere.rows.length > 0) {
    return { kind: "address-taken" };
  }
  return inviteOwner(app, tenantId, email, now);
}

export type IssueLinkResult =
  /** The hash is stored; the link may be sent to `email`. */
  | {
      readonly kind: "issued";
      readonly email: string;
      readonly tenantName: string;
      /** What the person is invited as, or is: the invitation's email says which (design note m4-u10, P19). */
      readonly role: "owner" | "agent";
      readonly expiresAt: Date;
    }
  /** There is nothing to send: the row is gone, used or past its time, or its user is removed. */
  | { readonly kind: "nothing" };

/**
 * Gives an invitation or a reset its link (ADR 0015): stores the hash of
 * a token the caller has just made, replacing any earlier one, with the
 * kind's lifetime (7 days, 1 hour) starting now. The token itself never
 * comes here. **A row that was used, or whose time has passed, is left
 * alone,** so a job that runs again after its link was used makes no
 * second link. A row of the other kind is none of this call's.
 *
 * `tokenHash` is the SHA-256 of the token, 32 bytes.
 */
export function issueLink(
  app: Database,
  tenantId: string,
  tokenId: string,
  kind: LinkKind,
  tokenHash: Uint8Array,
  now?: Date,
): Promise<IssueLinkResult> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const whose = await tx.query<{ user_id: string }>(
      "SELECT user_id FROM auth_tokens WHERE id = $1 AND kind = $2",
      [tokenId, kind],
    );
    const userId = whose.rows[0]?.user_id;
    if (userId === undefined) {
      return { kind: "nothing" } as const;
    }
    // The user's row before the link's, as a removal takes them (the data
    // model's note on `auth_tokens`): the other order can deadlock with one.
    const user = await tx.query<{
      email: string | null;
      removed: boolean;
      name: string;
      role: "owner" | "agent";
    }>(
      `SELECT u.email, u.removed_at IS NOT NULL AS removed, t.name, u.role
       FROM users u JOIN tenants t ON t.id = u.tenant_id
       WHERE u.id = $1 FOR NO KEY UPDATE OF u`,
      [userId],
    );
    const found = user.rows[0];
    if (found === undefined || found.removed || found.email === null) {
      return { kind: "nothing" } as const;
    }
    const stored = await tx.query<{ expires_at: Date }>(
      `UPDATE auth_tokens
       SET token_hash = $2, expires_at = $3::timestamptz + $4::bigint * interval '1 millisecond'
       WHERE id = $1 AND kind = $5 AND used_at IS NULL
         AND (expires_at IS NULL OR expires_at > $3::timestamptz)
       RETURNING expires_at`,
      [tokenId, Buffer.from(tokenHash), at, LINK_LIFETIME_MS[kind], kind],
    );
    const expiresAt = stored.rows[0]?.expires_at;
    if (expiresAt === undefined) {
      return { kind: "nothing" } as const;
    }
    return {
      kind: "issued",
      email: found.email,
      tenantName: found.name,
      role: found.role,
      expiresAt,
    } as const;
  });
}
