// A staff user's hold on a handover (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md). Here: taking a
// conversation over, the one function that ends a hold on a handover that
// stays attached, and what M3's 24 hours of silence do when there is a
// hold. Releasing and handing back follow.

import { SESSION } from "@polyglot-sales-agent/core";
import type { Database } from "./connect.ts";
import { poolOf } from "./connect.ts";
import {
  applyHandoverTrigger,
  HANDOVER_SILENCE_HOURS,
  type HandoverResult,
  type HandoverTell,
} from "./handover.ts";
import { lockContactOf, lockConversation, openSession, stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

/**
 * The SQL for "this user has a dashboard session that has not run out at
 * this time" (D4): `user` and `at` are the places of the two values. A
 * hold whose holder has none is set and not in force.
 */
const signedIn = (user: string, at: string): string =>
  `EXISTS (SELECT 1 FROM user_sessions us
           WHERE us.user_id = ${user}
             AND ${at}::timestamptz < us.last_used_at + ${SESSION.idleMs} * interval '1 millisecond'
             AND ${at}::timestamptz < us.created_at + ${SESSION.totalMs} * interval '1 millisecond')`;

/** Why a hold ended on a handover that stays attached. */
export type HoldEnd = "released" | "replaced" | "sessions-ran-out";

async function audit(
  tx: Tx,
  tenantId: string,
  action: string,
  handoverId: string,
  actorUserId: string | null,
  details: Readonly<Record<string, string | boolean>>,
  at: string,
): Promise<void> {
  // The handover and users of the tenant, and nothing of the customer.
  await tx.query(
    `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details, created_at)
     VALUES ($1, $2, 'handover', $3, $4, $5::jsonb, $6::timestamptz)`,
    [tenantId, action, handoverId, actorUserId, JSON.stringify(details), at],
  );
}

/**
 * Ends the hold on a handover that stays attached (A13, 3): the one place
 * that does. Sets the time M3's 24 hours of silence then count from, and
 * writes the audit entry. Does nothing if the handover is not held. The
 * caller holds the handover's row.
 */
export async function endHold(
  tx: Tx,
  tenantId: string,
  handoverId: string,
  given: { readonly why: HoldEnd; readonly actorUserId: string | null; readonly at: string },
): Promise<boolean> {
  const held = await tx.query<{ held_by_user_id: string }>(
    "SELECT held_by_user_id FROM handovers WHERE id = $1 AND held_by_user_id IS NOT NULL FOR UPDATE",
    [handoverId],
  );
  const holder = held.rows[0]?.held_by_user_id;
  if (holder === undefined) {
    return false;
  }
  await tx.query(
    `UPDATE handovers SET held_by_user_id = NULL, held_at = NULL, hold_ended_at = $2::timestamptz
     WHERE id = $1`,
    [handoverId, given.at],
  );
  await audit(
    tx,
    tenantId,
    "handover.hold-ended",
    handoverId,
    given.actorUserId,
    { why: given.why, held_by: holder },
    given.at,
  );
  return true;
}

/**
 * M3's 24 hours of silence, for the handover a session is handed over by
 * (A13, 2). Gives the time they ran out at, or undefined when they have
 * not, or do not apply: they are for a `waiting` handover only; not for
 * one whose hold is in force; and for an unheld one they count from the
 * later of its attachment and the end of its last hold. A hold found not
 * in force is ended here, and the 24 hours start. The caller holds the
 * conversation's lock and detaches when a time is given.
 */
export async function silenceRanOut(
  tx: Tx,
  tenantId: string,
  sessionId: string,
  at: string,
): Promise<string | undefined> {
  const found = await tx.query<{
    id: string;
    held: boolean;
    in_force: boolean;
    over_at: string;
    over: boolean;
  }>(
    `SELECT h.id, h.held_by_user_id IS NOT NULL AS held,
            ${signedIn("h.held_by_user_id", "$2")} AS in_force,
            (greatest(h.attached_at, h.hold_ended_at) + $3::integer * interval '1 hour')::text AS over_at,
            greatest(h.attached_at, h.hold_ended_at) + $3::integer * interval '1 hour'
              <= $2::timestamptz AS over
     FROM handovers h WHERE h.session_id = $1 AND h.state = 'waiting' FOR UPDATE OF h`,
    [sessionId, at, HANDOVER_SILENCE_HOURS],
  );
  const row = found.rows[0];
  if (row === undefined) {
    return undefined;
  }
  if (row.held) {
    if (!row.in_force) {
      await endHold(tx, tenantId, row.id, { why: "sessions-ran-out", actorUserId: null, at });
    }
    return undefined;
  }
  return row.over ? row.over_at : undefined;
}

export type TakeOver =
  | {
      readonly kind: "taken";
      readonly handoverId: string;
      /**
       * `created`: the session was the assistant's and is now handed over.
       * `attached`: the contact's open handover was attached to no session.
       * `held`: the session was handed over already and nobody held it.
       * `already`: the asker held it.
       */
      readonly made: "created" | "attached" | "held" | "already";
      readonly told: HandoverResult["told"];
    }
  /** No such conversation for this tenant. */
  | { readonly kind: "not-found" }
  /** Another user holds it, and their hold is in force. */
  | { readonly kind: "not-holder" }
  /** Nothing is attached and the conversation has no active session to hold. */
  | { readonly kind: "no-active-session" }
  /** The asker is not a user of the tenant, or is removed. */
  | { readonly kind: "no-such-user" };

/**
 * A staff user takes a conversation over (A1 to A4). The assistant stops
 * answering its session; a reply of the assistant that waited unsent is
 * discarded when the session becomes handed over by this. One
 * transaction: the asker's own row, then the contact, the conversation
 * and the handover. It neither takes nor waits for the conversation's
 * lease: a turn in flight finds the handover where it ends.
 *
 * The asker is a user of the tenant who is not removed; that they are
 * signed in is the caller's to have checked (a route's guard), and is
 * not looked at here. So the asker's own hold is answered `already`
 * whether or not it was in force a moment ago: asking is being there.
 */
export function takeOver(
  app: Database,
  tenantId: string,
  given: {
    readonly conversationId: string;
    readonly userId: string;
    /** For a handover attached again that has another reason: what that tells (A3). */
    readonly tell: HandoverTell;
    readonly now?: Date;
  },
): Promise<TakeOver> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // First, holding nothing: a removal waits for this or this for it, so
    // no hold is left by a removed user (A12).
    const asker = await tx.query(
      "SELECT 1 FROM users WHERE id = $1 AND removed_at IS NULL FOR SHARE",
      [given.userId],
    );
    if (asker.rowCount !== 1) {
      return { kind: "no-such-user" };
    }
    await lockContactOf(tx, given.conversationId);
    if (!(await lockConversation(tx, given.conversationId))) {
      return { kind: "not-found" };
    }
    const at = await stamp(tx, given.now);
    // Ends a session that is over, and with it its handover's attachment.
    const session = await openSession(tx, given.conversationId, at);
    const found = await tx.query<{
      id: string;
      session_id: string | null;
      held_by_user_id: string | null;
      in_force: boolean;
    }>(
      `SELECT h.id, h.session_id, h.held_by_user_id,
              ${signedIn("h.held_by_user_id", "$2")} AS in_force
       FROM handovers h
       JOIN conversations c ON c.contact_id = h.contact_id AND c.id = $1
       WHERE h.state IN ('waiting', 'in-progress', 'detached', 'followed-up')
       FOR UPDATE OF h`,
      [given.conversationId, at],
    );
    const open = found.rows[0];
    const attached = open !== undefined && open.session_id !== null;
    if (attached && open.held_by_user_id === given.userId) {
      return { kind: "taken", handoverId: open.id, made: "already", told: null };
    }
    if (attached && open.held_by_user_id !== null && open.in_force) {
      return { kind: "not-holder" };
    }
    if (session === undefined) {
      return { kind: "no-active-session" };
    }
    let replaced: string | null = null;
    if (attached && open.held_by_user_id !== null) {
      replaced = open.held_by_user_id;
      await endHold(tx, tenantId, open.id, { why: "replaced", actorUserId: given.userId, at });
    }
    const result = await applyHandoverTrigger(tx, {
      tenantId,
      conversationId: given.conversationId,
      sessionId: session.id,
      reasons: ["staff"],
      at,
      tell: given.tell,
    });
    await tx.query(
      "UPDATE handovers SET held_by_user_id = $2, held_at = $3::timestamptz WHERE id = $1",
      [result.handoverId, given.userId, at],
    );
    const made = result.made === "added" ? "held" : result.made;
    await audit(
      tx,
      tenantId,
      "handover.taken",
      result.handoverId,
      given.userId,
      replaced === null ? { made } : { made, replaced },
      at,
    );
    return { kind: "taken", handoverId: result.handoverId, made, told: result.told };
  });
}
