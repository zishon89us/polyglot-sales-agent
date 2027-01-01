// A staff user's hold on a handover (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md). Here: taking a
// conversation over, releasing a hold, handing a conversation back to
// the assistant, closing a handover nobody answered (M4 unit U12; design
// note docs/design/notes/m4-u12-handover-ends.md), the one function that
// ends a hold on a handover that stays attached, and what M3's 24 hours
// of silence do when there is a hold.

import { type CloseReason, SESSION, STAFF_CLOSE_REASONS } from "@polyglot-sales-agent/core";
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
export type HoldEnd =
  | "released"
  | "replaced"
  | "sessions-ran-out"
  /** The holder was removed from the tenant (A12). */
  | "holder-removed"
  /** The holder signed out of their last dashboard session (D4). */
  | "signed-out"
  /** Their last session was deleted because another user signed in on its browser. */
  | "session-replaced"
  /** A password reset deleted every session of theirs. */
  | "password-reset"
  /** The holder signed in with no dashboard session left: a hold that lapsed does not come back (D4). */
  | "signed-in";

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
 * Ends every hold of a user (A12, D4): at their removal, when their last
 * dashboard session is deleted, and when they sign in with none left. The
 * handovers stay as they are, attached and unheld. It takes each
 * handover's row and no contact's or conversation's: it writes columns
 * no turn of the assistant reads to decide an answer, and no transaction
 * that holds a handover's row then waits for a user's row (section 7).
 * Gives how many holds it ended.
 */
export async function endHoldsOf(
  tx: Tx,
  tenantId: string,
  userId: string,
  given: { readonly why: HoldEnd; readonly actorUserId: string | null; readonly at: string },
): Promise<number> {
  const held = await tx.query<{ id: string }>(
    "SELECT id FROM handovers WHERE held_by_user_id = $1 ORDER BY id FOR UPDATE",
    [userId],
  );
  let ended = 0;
  for (const row of held.rows) {
    if (await endHold(tx, tenantId, row.id, given)) {
      ended += 1;
    }
  }
  return ended;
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
 * lease: a turn in flight finds the handover where it ends, or finds
 * that the session was handed back since it began (`handedBackSince`).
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

/** What an act on a handover that is named by its identifier may answer besides its own result. */
export type HoldRefusal =
  /** No such handover for this tenant. */
  | { readonly kind: "not-found" }
  /** The asker may not: they do not hold it, or nobody does. */
  | { readonly kind: "not-holder" }
  /**
   * The handover is in no state for the act. For a release or a
   * hand-back: attached to no session, so there is no hold to end and
   * nothing to hand back. For a close: staff have answered it (it is
   * handed back), or it has already ended.
   */
  | { readonly kind: "handover-state" }
  /** The asker is not a user of the tenant, or is removed. */
  | { readonly kind: "no-such-user" };

interface Named {
  readonly conversationId: string;
  readonly state: string;
  readonly sessionId: string | null;
  readonly holder: string | null;
  readonly role: string;
  readonly at: string;
}

interface Held extends Named {
  readonly sessionId: string;
  readonly state: "waiting" | "in-progress";
}

/**
 * The start every act on a named handover shares (A1): the asker's own
 * row, then the contact, the conversation and the handover, in whatever
 * state it is; a session that is over is ended first, which ends its
 * handover's attachment.
 */
async function namedFor(
  tx: Tx,
  given: { readonly handoverId: string; readonly userId: string; readonly now?: Date },
): Promise<Named | HoldRefusal> {
  const asker = await tx.query<{ role: string }>(
    "SELECT role FROM users WHERE id = $1 AND removed_at IS NULL FOR SHARE",
    [given.userId],
  );
  const role = asker.rows[0]?.role;
  if (role === undefined) {
    return { kind: "no-such-user" };
  }
  // A handover's contact never changes, so its conversation is read unlocked.
  const of = await tx.query<{ id: string }>(
    `SELECT c.id FROM handovers h JOIN conversations c ON c.contact_id = h.contact_id
     WHERE h.id = $1`,
    [given.handoverId],
  );
  const conversationId = of.rows[0]?.id;
  if (conversationId === undefined) {
    return { kind: "not-found" };
  }
  await lockContactOf(tx, conversationId);
  if (!(await lockConversation(tx, conversationId))) {
    return { kind: "not-found" };
  }
  const at = await stamp(tx, given.now);
  await openSession(tx, conversationId, at);
  const found = await tx.query<{
    state: string;
    session_id: string | null;
    held_by_user_id: string | null;
  }>("SELECT state, session_id, held_by_user_id FROM handovers WHERE id = $1 FOR UPDATE", [
    given.handoverId,
  ]);
  const row = found.rows[0];
  if (row === undefined) {
    return { kind: "not-found" };
  }
  return {
    conversationId,
    state: row.state,
    sessionId: row.session_id,
    holder: row.held_by_user_id,
    role,
    at,
  };
}

const attached = (named: Named): named is Held =>
  named.sessionId !== null && (named.state === "waiting" || named.state === "in-progress");

/** `namedFor`, for an act that needs the handover attached to a session. */
async function attachedFor(
  tx: Tx,
  given: { readonly handoverId: string; readonly userId: string; readonly now?: Date },
): Promise<Held | HoldRefusal> {
  const named = await namedFor(tx, given);
  if ("kind" in named) {
    return named;
  }
  return attached(named) ? named : { kind: "handover-state" };
}

/**
 * Ends a handover that is attached to a session, by an act of staff: a
 * hand-back (A5) or a close (M4 U12, L4). The session is no longer
 * handed over and the hold ends. The assistant answers the customer's
 * next message, not what arrived before, and its turn cap counts from
 * now (D6).
 */
async function endAttached(
  tx: Tx,
  handoverId: string,
  held: Held,
  state: "handed-back" | "closed-unanswered",
  reason: CloseReason | null,
): Promise<void> {
  await tx.query(
    `UPDATE handovers
     SET state = $2, closed_reason = $3, session_id = NULL, ended_at = $4::timestamptz,
         held_by_user_id = NULL, held_at = NULL, hold_ended_at = NULL
     WHERE id = $1`,
    [handoverId, state, reason, held.at],
  );
  // Every customer message of the session that nobody dealt with is
  // the staff's to have read: what arrived during the hold, and one that
  // arrived just before the take and was not yet answered. A turn queued
  // before this finds nothing to answer.
  await tx.query(
    `UPDATE messages SET handled_at = $2::timestamptz
     WHERE session_id = $1 AND direction = 'inbound' AND handled_at IS NULL`,
    [held.sessionId, held.at],
  );
  // A reply of the assistant that still waits is from before staff had
  // the conversation (one kept at a limit, say). It is not sent after
  // them, and nothing it answered is opened again.
  await tx.query(
    `UPDATE messages SET status = 'discarded', send_not_before = NULL
     WHERE session_id = $1 AND class = 'assistant-reply' AND status = 'pending'
       AND unknown_outcomes = 0`,
    [held.sessionId],
  );
  await tx.query("UPDATE sessions SET turns_counted_from = $2::timestamptz WHERE id = $1", [
    held.sessionId,
    held.at,
  ]);
}

/**
 * Releases a hold (A6): by its holder, or by an owner whoever holds it.
 * The handover stays as it is, attached and unheld; the session stays
 * the staff's, and the 24 hours of silence count from now.
 */
export function releaseHold(
  app: Database,
  tenantId: string,
  given: { readonly handoverId: string; readonly userId: string; readonly now?: Date },
): Promise<{ readonly kind: "released" } | HoldRefusal> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const held = await attachedFor(tx, given);
    if ("kind" in held) {
      return held;
    }
    if (held.holder === null || (held.holder !== given.userId && held.role !== "owner")) {
      return { kind: "not-holder" };
    }
    await endHold(tx, tenantId, given.handoverId, {
      why: "released",
      actorUserId: given.userId,
      at: held.at,
    });
    return { kind: "released" };
  });
}

/**
 * Hands a conversation back to the assistant (A5), by its holder only.
 * The handover is over: `handed-back` if staff answered, otherwise
 * `closed-unanswered` for the reason `handed-back-unanswered`. The
 * assistant answers the customer's next message, not what arrived before
 * the hand-back, and its turn cap counts from now (D6).
 */
export function handBack(
  app: Database,
  tenantId: string,
  given: { readonly handoverId: string; readonly userId: string; readonly now?: Date },
): Promise<{ readonly kind: "handed-back"; readonly answered: boolean } | HoldRefusal> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const held = await attachedFor(tx, given);
    if ("kind" in held) {
      return held;
    }
    if (held.holder !== given.userId) {
      return { kind: "not-holder" };
    }
    const answered = held.state === "in-progress";
    await endAttached(
      tx,
      given.handoverId,
      held,
      answered ? "handed-back" : "closed-unanswered",
      answered ? null : "handed-back-unanswered",
    );
    await audit(
      tx,
      tenantId,
      "handover.handed-back",
      given.handoverId,
      given.userId,
      { answered },
      held.at,
    );
    return { kind: "handed-back", answered };
  });
}

/** What a close by staff came to (design note M4 U12, section 4). */
export type CloseHandover =
  | { readonly kind: "closed"; readonly from: "waiting" | "detached" | "followed-up" }
  /** Not one of the four reasons staff may give; nothing was read. */
  | { readonly kind: "reason" }
  | HoldRefusal;

/**
 * A staff member closes a handover nobody answered, with a reason (M4
 * U12, L4 to L8). One that waits in a session: by its holder only, and
 * with everything a hand-back of it does. One whose session has ended:
 * by any user of the tenant. One staff have answered is handed back, not
 * closed. The customer is told nothing.
 */
export function closeHandover(
  app: Database,
  tenantId: string,
  given: {
    readonly handoverId: string;
    readonly userId: string;
    readonly reason: string;
    readonly now?: Date;
  },
): Promise<CloseHandover> {
  const reason = STAFF_CLOSE_REASONS.find((one) => one === given.reason);
  if (reason === undefined) {
    return Promise.resolve({ kind: "reason" });
  }
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const named = await namedFor(tx, given);
    if ("kind" in named) {
      return named;
    }
    let from: "waiting" | "detached" | "followed-up";
    if (attached(named)) {
      if (named.state !== "waiting") {
        // Staff have answered it: it is handed back.
        return { kind: "handover-state" };
      }
      if (named.holder !== given.userId) {
        return { kind: "not-holder" };
      }
      await endAttached(tx, given.handoverId, named, "closed-unanswered", reason);
      from = "waiting";
    } else if (named.state === "detached" || named.state === "followed-up") {
      await tx.query(
        `UPDATE handovers SET state = 'closed-unanswered', closed_reason = $2,
                ended_at = $3::timestamptz
         WHERE id = $1`,
        [given.handoverId, reason, named.at],
      );
      from = named.state;
    } else {
      // Already ended.
      return { kind: "handover-state" };
    }
    await audit(
      tx,
      tenantId,
      "handover.closed",
      given.handoverId,
      given.userId,
      { reason, from },
      named.at,
    );
    return { kind: "closed", from };
  });
}

/**
 * The channel accepted a staff member's message in this session (A7): a
 * handover that waited is now in progress, answered at this time. Does
 * nothing to one already answered, or when the session is not handed
 * over. The caller holds the conversation's lock, in the step that
 * records a send. Nothing calls it before the unit that sends a staff
 * member's message.
 */
export async function answerHandover(tx: Tx, sessionId: string, at: string): Promise<boolean> {
  const answered = await tx.query(
    `UPDATE handovers SET state = 'in-progress', answered_at = $2::timestamptz
     WHERE session_id = $1 AND state = 'waiting'`,
    [sessionId, at],
  );
  return answered.rowCount === 1;
}
