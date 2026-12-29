// What the worker does in the database to answer a conversation and to send
// what is waiting (M2 unit U8; architecture, "Processing one turn" and
// "Sending a message once"). Every function takes the application role's
// handle and runs in the tenant's scope. The channel is never called here:
// the worker calls it between `claimNextSend` and `recordSend`, outside any
// transaction.

import {
  batchWindowClosesAt,
  decideAfterSend,
  EXPIRED,
  type HandoverReason,
  HELD_BACK_WAIT_MS,
  HISTORY_MESSAGES_MAX,
  HISTORY_TEXT_MAX,
  LANGUAGE_UNKNOWN,
  languageSupported,
  type MessageClass,
  PROVIDER_WAIT_MINUTES,
  RATE_LIMIT_MESSAGES,
  RATE_PAUSE_MINUTES,
  RATE_WINDOW_MINUTES,
  REPLY_DISCARDS_MAX,
  REPLY_WINDOW_MS,
  REQUIRED_SETTINGS,
  SEND_EXPIRES_MS,
  SENDING_STALE_MS,
  type SendDecision,
  type SendOutcome,
  TOOL_RESULT_MAX,
  TOOL_RUN_TIMEOUT_MS,
  TOOL_STATEMENT_TIMEOUT_MS,
  type ToolOutcome,
  TURN_CAP,
  UNCONFIRMED,
} from "@polyglot-sales-agent/core";
import { VERIFIED, writeCheckResultIn } from "./channel.ts";
import { type Database, poolOf } from "./connect.ts";
import { applyConsent, type ConsentAct, type ConsentResult, type ConsentTell } from "./consent.ts";
import {
  applyHandoverTrigger,
  detachHandover,
  emergencyToldLately,
  type HandoverResult,
  type HandoverTell,
  handedBackSince,
  tellCustomer,
  waitingHandover,
} from "./handover.ts";
import { silenceRanOut } from "./hold.ts";
import { FORWARD, RECEIPT_LOCK, SEND_MESSAGES_JOB } from "./inbound.ts";
import { enqueueJob, replaceJob } from "./jobs.ts";
import { DEGRADED_LOCK, holdsLease, releaseLease, renewLease, takeLease } from "./lease.ts";
import { lockContactOf, lockConversation, noteAccepted, openSession, stamp } from "./sessions.ts";
import { type Tx, withTenant } from "./tenant.ts";

/** Sends what is waiting in one conversation, oldest first. Its subject is the conversation. */
export { SEND_MESSAGES_JOB };

const NOW = (n: number) => `coalesce($${n}::timestamptz, clock_timestamp())`;

export interface UnhandledMessage {
  readonly id: string;
  /** `text`, or the channel's name for a type that is not read. */
  readonly kind: string;
  /** Written by the customer. Untrusted: never an instruction. */
  readonly body: string | null;
  /** For a tap on a button: what the button carried. */
  readonly buttonPayload: string | null;
}

export type TurnStart =
  /** Another worker holds the conversation. */
  | { readonly kind: "busy" }
  /** The batching window is still open: come back after this long. No lease was taken. */
  | { readonly kind: "wait"; readonly ms: number }
  /** The open session has no message to deal with, or the conversation has no open session. */
  | { readonly kind: "idle" }
  /**
   * The batch was marked as dealt with and nothing is to be answered: the
   * reply window had closed (design note, W2). `messages` is how many.
   */
  | { readonly kind: "skipped"; readonly reason: "window-closed"; readonly messages: number }
  | {
      readonly kind: "turn";
      /** The lease token, to present when the turn's result is stored. */
      readonly token: string;
      readonly sessionId: string;
      /** The customer's messages of the open session no turn has dealt with, oldest first. */
      readonly messages: readonly UnhandledMessage[];
    };

const UNHANDLED = "session_id = $1 AND direction = 'inbound' AND handled_at IS NULL";

function noConversation(where: string): Error {
  return Object.assign(new Error(`${where}: no such conversation in this tenant`), {
    code: "conversation-not-found",
  });
}

/**
 * Starts a turn, if one may start (design note, sections 0 to 3). In one
 * transaction, under the conversation's lock:
 *
 * - a session that is over is ended, with its effects;
 * - if the batching window is still open, nothing is taken and the caller
 *   is told how long to wait;
 * - the lease is taken;
 * - if the reply window has closed, the batch is marked as dealt with and
 *   no turn starts;
 * - replies of the session that wait unsent are discarded and the messages
 *   they answered count as not dealt with again, unless that has already
 *   happened twice in a row;
 * - the batch is read.
 *
 * `now` is for tests.
 */
/**
 * The turns of a session in which the model was called: `$session` is the
 * parameter's place. After a hand-back only the turns whose call began
 * after it count (design note M4 U11, D6): the cap is then of the turns
 * since staff last looked.
 */
const turnsOf = (session: string): string =>
  `(SELECT count(DISTINCT a.turn_id)::int FROM ai_traces a
    WHERE a.session_id = ${session}
      AND a.started_at > coalesce(
        (SELECT c.turns_counted_from FROM sessions c WHERE c.id = ${session}), '-infinity'))`;
/** The tokens a tenant's calls have spent since its day began, in its time zone, as of `at`. */
const spentToday = (tenant: string, at: string): string =>
  `(SELECT coalesce(sum(coalesce(a.input_tokens, 0) + coalesce(a.output_tokens, 0)), 0)
    FROM ai_traces a JOIN tenants z ON z.id = a.tenant_id
    WHERE a.tenant_id = ${tenant}
      AND a.started_at >= date_trunc('day', ${at}::timestamptz AT TIME ZONE z.time_zone)
                          AT TIME ZONE z.time_zone)`;

export function beginTurn(
  app: Database,
  tenantId: string,
  conversationId: string,
  now?: Date,
  /** The daily token budget, when one is set: at it, as at the turn cap, a reply that waits is not discarded. */
  dailyTokenBudget?: number,
): Promise<TurnStart> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    if (!(await lockConversation(tx, conversationId))) {
      throw noConversation("beginTurn");
    }
    const at = await stamp(tx, now);
    const session = await openSession(tx, conversationId, at);
    if (session === undefined) {
      return { kind: "idle" };
    }
    const window = await tx.query<{
      waiting: string;
      latest: string | null;
      first: string | null;
      now: string;
    }>(
      `SELECT count(*) AS waiting,
              extract(epoch FROM max(m.created_at)) * 1000 AS latest,
              extract(epoch FROM min(m.created_at) FILTER (
                WHERE c.turn_started_at IS NULL OR m.created_at > c.turn_started_at
              )) * 1000 AS first,
              extract(epoch FROM $2::timestamptz) * 1000 AS now
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE m.session_id = $1 AND m.direction = 'inbound' AND m.handled_at IS NULL`,
      [session.id, at],
    );
    const batch = window.rows[0];
    const waiting = Number(batch?.waiting ?? 0);
    if (batch === undefined || waiting === 0) {
      return { kind: "idle" };
    }
    // With no message stored since the last turn started, the batch has
    // already waited and the window is closed.
    const closes = batchWindowClosesAt(
      Number(batch.latest),
      batch.first === null ? undefined : Number(batch.first),
    );
    if (Number(batch.now) < closes) {
      return { kind: "wait", ms: Math.ceil(closes - Number(batch.now)) };
    }
    const token = await takeLease(tx, conversationId, now);
    if (token === undefined) {
      return { kind: "busy" };
    }
    const closed = await tx.query(
      `SELECT 1 FROM conversations c JOIN contacts p ON p.id = c.contact_id
       WHERE c.id = $1 AND (p.last_inbound_at IS NULL
         OR p.last_inbound_at + $3::double precision * interval '1 millisecond' <= $2::timestamptz)`,
      [conversationId, at, REPLY_WINDOW_MS],
    );
    if (closed.rowCount > 0) {
      await tx.query(`UPDATE messages SET handled_at = $2::timestamptz WHERE ${UNHANDLED}`, [
        session.id,
        at,
      ]);
      await releaseLease(tx, conversationId, token);
      return { kind: "skipped", reason: "window-closed", messages: waiting };
    }
    await tx.query("UPDATE conversations SET turn_started_at = $2::timestamptz WHERE id = $1", [
      conversationId,
      at,
    ]);
    if (session.replyDiscards < REPLY_DISCARDS_MAX) {
      // A reply that has waited its 15 minutes is left to expire as it
      // always did, with nothing reopened (design note, D8).
      const dropped = await tx.query<{ id: string }>(
        `UPDATE messages SET status = 'discarded', send_not_before = NULL
         WHERE session_id = $1 AND class = 'assistant-reply' AND status = 'pending'
           AND unknown_outcomes = 0
           AND $2::timestamptz - greatest(created_at, send_not_before)
               <= $3::double precision * interval '1 millisecond'
           -- At the turn cap, and at the budget, no other answer will be
           -- made: the one that waits is sent.
           AND ${turnsOf("$1")} < $4
           AND ($5::bigint IS NULL OR ${spentToday("$6", "$2")} < $5::bigint)
         RETURNING id`,
        [session.id, at, SEND_EXPIRES_MS, TURN_CAP, dailyTokenBudget ?? null, tenantId],
      );
      if (dropped.rowCount > 0) {
        await tx.query(
          "UPDATE messages SET handled_at = NULL, answered_by = NULL WHERE answered_by = ANY($1::uuid[])",
          [dropped.rows.map((row) => row.id)],
        );
        await tx.query("UPDATE sessions SET reply_discards = reply_discards + 1 WHERE id = $1", [
          session.id,
        ]);
      }
    }
    const unhandled = await tx.query<UnhandledMessage>(
      `SELECT id, kind, body, button_payload AS "buttonPayload"
       FROM messages WHERE ${UNHANDLED} ORDER BY created_at, id`,
      [session.id],
    );
    return { kind: "turn", token, sessionId: session.id, messages: unhandled.rows };
  });
}

export type TurnEnd =
  /** The messages are marked as dealt with and the reply, if any, waits to be sent. */
  | "stored"
  /** Another worker has the conversation now. Nothing was stored. */
  | "lost-lease"
  /** The customer wrote again meanwhile. Nothing was stored; the newer message's job runs the next turn. */
  | "newer-message"
  /**
   * The session the turn read has ended meanwhile: its 24 hours passed.
   * Nothing was stored; its messages were closed when it ended.
   */
  | "session-over"
  /**
   * The session was handed over while the turn ran: its reply is not
   * stored, and its messages are marked as dealt with.
   */
  | "handed-over";

/**
 * Ends a turn in one transaction: checks that the lease is still this
 * worker's, which also locks the conversation; marks the messages as dealt
 * with, each pointing at the reply; stores the reply as an assistant reply
 * waiting to be sent; queues the job that sends it; and gives the lease
 * back. With no reply the messages are only marked.
 *
 * If the customer wrote again since `beginTurn`, the reply is dropped and
 * nothing is marked, unless a reply has already been dropped twice in a row
 * in this session: then this one is stored, and the newer message is left
 * for the next turn (design note, D1, D6).
 *
 * `now` is for tests.
 */
export async function finishTurn(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  reply: string | undefined,
  now?: Date,
  /**
   * For a reply a turn with the model made: the turn, and the language
   * the model said the customer wrote in (two small letters, or `und`).
   * Stored on the reply; a language that is not `und` becomes the
   * session's, and one that is not supported marks the session for good
   * (design note M3 U7, section 7).
   */
  made?: {
    readonly turnId: string;
    readonly language: string;
    /**
     * A fixed text code puts before the reply (the answer to "am I talking
     * to a person?"). With one, the reply itself may be empty.
     */
    readonly lead?: (given: DisclosureFor) => string;
    /**
     * The reply is the fallback: the model's answer failed a check. The
     * reply is then empty and `lead` is the fallback's text. The language
     * the refused answer reported is neither stored nor used.
     */
    readonly fallback?: boolean;
    /** What the checks said, stored with the reply (`reply_checks`). */
    readonly checks?: ReplyChecksRecord;
    /** The buttons the reply is stored with (the fallback's), in the language of its fixed part. */
    readonly buttons?: (given: DisclosureFor) => readonly StoredButton[];
    /**
     * The turn hands the session over: there is no reply, and the telling
     * is stored in this transaction (design note M3 U11, section 4).
     */
    readonly handover?: {
      readonly reasons: readonly HandoverReason[];
      readonly tell: HandoverTell;
      readonly answerIsAutomated?: boolean;
      /** A reply that still waits to be sent is sent all the same (the turn cap, the budget). */
      readonly keepReplies?: boolean;
      readonly done?: (result: HandoverResult) => void;
    };
    /**
     * The model read a request to stop the business's messages, or to get
     * them again, in what the customer wrote (design note M3 U10b, section
     * 4). Applied where the turn stores something, and nowhere else.
     */
    readonly consent?: {
      readonly flag: "stop" | "resume";
      readonly tell: ConsentTell;
      readonly done?: (result: ConsentResult) => void;
    };
  },
): Promise<TurnEnd> {
  let madeHandover: HandoverResult | undefined;
  let madeConsent: ConsentResult | undefined;
  const ended = await withTenant(poolOf(app), tenantId, async (tx) => {
    // A reply's language and a stop the model read are written to the
    // contact, and a handover refers to it: its lock comes before the
    // conversation's (#347).
    if (made !== undefined) {
      await lockContactOf(tx, conversationId);
    }
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const at = await stamp(tx, now);
    // A reply is stored only in the session its turn read, and only while
    // that session is open (design note, S7).
    const open = await openSession(tx, conversationId, at);
    if (open?.id !== turn.sessionId) {
      await releaseLease(tx, conversationId, turn.token);
      return "session-over";
    }
    const handover = made?.handover;
    const consent = made?.consent;
    const applyFlag = async (): Promise<void> => {
      if (consent === undefined) {
        return;
      }
      // F8: what the customer did by keyword or button is not undone by
      // what the model read in a text that is no newer. Asked of the
      // database, so that it holds when the turn is tried again.
      const acted = await tx.query(
        `SELECT 1 FROM messages
         WHERE session_id = $1 AND direction = 'inbound' AND consent IN ('stop', 'start')
           AND created_at >= (SELECT min(created_at) FROM messages WHERE id = ANY($2::uuid[]))
         LIMIT 1`,
        [turn.sessionId, handled],
      );
      if (acted.rowCount === 0) {
        madeConsent = await applyConsent(tx, {
          tenantId,
          conversationId,
          sessionId: turn.sessionId,
          acts: [{ kind: consent.flag }],
          at,
          tell: consent.tell,
          ...(now === undefined ? {} : { now }),
        });
      }
    };
    if (handover !== undefined && reply !== undefined) {
      throw Object.assign(new Error("a turn that hands over has no reply"), {
        code: "handover-with-reply",
      });
    }
    const markHandled = () =>
      tx.query(
        `UPDATE messages SET handled_at = $2::timestamptz
         WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
        [handled, at],
      );
    // An emergency the model read is applied whatever staff did meanwhile:
    // it is never the assistant's answer, and dropping it would lose it.
    const emergency = handover?.reasons.includes("emergency") === true;
    if (
      (handover === undefined && (await waitingHandover(tx, turn.sessionId)) !== undefined) ||
      (!emergency && (await handedBackSince(tx, conversationId, turn.sessionId)))
    ) {
      // The session was handed over while the turn ran (S3), or handed
      // over and back (M4 U11, A5): the assistant does not answer it.
      await markHandled();
      await releaseLease(tx, conversationId, turn.token);
      return "handed-over";
    }
    if (handover !== undefined) {
      // A newer message of the customer does not stop a handover: it is
      // then a message in a handed-over session.
      const result = await applyHandoverTrigger(tx, {
        tenantId,
        conversationId,
        sessionId: turn.sessionId,
        reasons: handover.reasons,
        at,
        tell: handover.tell,
        ...(handover.answerIsAutomated === undefined
          ? {}
          : { answerIsAutomated: handover.answerIsAutomated }),
        ...(handover.keepReplies === true ? { keepReplies: true } : {}),
      });
      if (made?.checks !== undefined) {
        await insertChecks(tx, tenantId, turn.sessionId, made.turnId, at, made.checks);
      }
      await applyFlag();
      await markHandled();
      await releaseLease(tx, conversationId, turn.token);
      madeHandover = result;
      return "stored";
    }
    const newer = await tx.query(
      `SELECT 1 FROM messages WHERE ${UNHANDLED} AND NOT (id = ANY($2::uuid[])) LIMIT 1`,
      [turn.sessionId, handled],
    );
    if (newer.rowCount > 0) {
      const counted = await tx.query(
        `UPDATE sessions SET reply_discards = reply_discards + 1
         WHERE id = $1 AND reply_discards < $2 AND $3::boolean`,
        [turn.sessionId, REPLY_DISCARDS_MAX, reply !== undefined],
      );
      // With no reply there is nothing to drop, and nothing is counted.
      if (reply === undefined || counted.rowCount === 1) {
        await releaseLease(tx, conversationId, turn.token);
        return "newer-message";
      }
    }
    let replyId: string | null = null;
    let lead: string | null = null;
    let buttons: readonly StoredButton[] = [];
    const fallback = made?.fallback === true;
    if (fallback && (reply !== "" || made?.lead === undefined)) {
      throw Object.assign(new Error("a fallback is a fixed text and no reply"), {
        code: "fallback-with-reply",
      });
    }
    if (reply === "" && made?.lead === undefined) {
      // An empty reply is stored only beside a fixed text: alone it is nothing to send.
      throw Object.assign(new Error("an empty reply with nothing before it"), {
        code: "empty-reply",
      });
    }
    if (reply !== undefined && made?.lead !== undefined) {
      const known = await tx.query<{
        session: string | null;
        contact: string | null;
        tenant: string;
      }>(
        `SELECT s.language AS session, p.last_language AS contact, t.default_language AS tenant
         FROM conversations c
         JOIN contacts p ON p.id = c.contact_id
         JOIN tenants t ON t.id = c.tenant_id
         LEFT JOIN sessions s ON s.id = $2
         WHERE c.id = $1`,
        [conversationId, turn.sessionId],
      );
      const row = known.rows[0];
      if (row !== undefined) {
        const given = {
          preferred: [fallback ? null : made.language, row.session, row.contact],
          tenantDefault: row.tenant,
        };
        lead = made.lead(given);
        buttons = made.buttons?.(given) ?? [];
      }
    }
    if (reply !== undefined) {
      const stored = await tx.query<{ id: string }>(
        `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind, body,
                               status, created_at, turn_id, language, lead, fallback, buttons)
         VALUES ($1, $2, $3, 'outbound', 'assistant-reply', 'text', $4, 'pending', $5::timestamptz,
                 $6, $7, $8, $9, $10::jsonb)
         RETURNING id`,
        [
          tenantId,
          conversationId,
          turn.sessionId,
          // A lead alone: the model wrote nothing beside the fixed text.
          reply === "" ? null : reply,
          at,
          made?.turnId ?? null,
          // A refused answer's word on the language is not stored: unknown.
          fallback ? LANGUAGE_UNKNOWN : (made?.language ?? null),
          lead,
          fallback,
          buttons.length === 0 ? null : JSON.stringify(buttons),
        ],
      );
      replyId = stored.rows[0]?.id as string;
      if (made?.checks !== undefined) {
        await insertChecks(tx, tenantId, turn.sessionId, made.turnId, at, made.checks);
      }
      if (made !== undefined && !fallback && made.language !== LANGUAGE_UNKNOWN) {
        await tx.query(
          `UPDATE sessions SET language = $2, unsupported_language = unsupported_language OR $3
           WHERE id = $1`,
          [turn.sessionId, made.language, !languageSupported(made.language)],
        );
        if (languageSupported(made.language)) {
          // What a fixed text is sent in when nothing newer is known. An
          // unsupported language does not replace a supported one.
          await tx.query(
            `UPDATE contacts SET last_language = $2
             WHERE id = (SELECT contact_id FROM conversations WHERE id = $1)`,
            [conversationId, made.language],
          );
        }
      }
      await enqueueJob(tx, {
        type: SEND_MESSAGES_JOB,
        tenantId,
        subjectId: conversationId,
        payload: { conversationId },
        ...(now === undefined ? {} : { runAt: now }),
      });
    }
    await applyFlag();
    // A batch with text ends a run of batches that could not be read (U10a, N3).
    await tx.query(
      `UPDATE sessions SET unreadable_batches = 0
       WHERE id = $1 AND unreadable_batches <> 0
         AND EXISTS (SELECT 1 FROM messages
                     WHERE id = ANY($2::uuid[]) AND direction = 'inbound' AND kind = 'text')`,
      [turn.sessionId, handled],
    );
    await tx.query(
      `UPDATE messages SET handled_at = $2::timestamptz, answered_by = $3
       WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
      [handled, at, replyId],
    );
    await releaseLease(tx, conversationId, turn.token);
    return "stored";
  });
  if (madeHandover !== undefined) {
    made?.handover?.done?.(madeHandover);
  }
  if (madeConsent !== undefined && ended === "stored") {
    made?.consent?.done?.(madeConsent);
  }
  return ended;
}

async function insertChecks(
  tx: Tx,
  tenantId: string,
  sessionId: string,
  turnId: string,
  at: string,
  checks: ReplyChecksRecord,
): Promise<void> {
  await tx.query(
    `INSERT INTO reply_checks (tenant_id, session_id, turn_id, created_at, outcome,
                               o1, o7, o6, o3, o5)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7, $8, $9, $10)`,
    [
      tenantId,
      sessionId,
      turnId,
      at,
      checks.outcome,
      checks.o1,
      checks.o7 ?? null,
      checks.o6 ?? null,
      checks.o3 ?? null,
      checks.o5 ?? null,
    ],
  );
}

/**
 * Step 10 of the order of checks: what a turn does first with a session
 * that is handed over. The batch is marked as dealt with and the assistant
 * does not answer. Returns "none" when the session is not handed over, or
 * when its 24 hours of silence have run out and the handover is detached
 * here (design note M3 U11, section 5).
 */
export function joinHandover(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  given: {
    /** The batch holds a tap on the person button. */
    readonly tapped: boolean;
    readonly tell: HandoverTell;
    readonly now?: Date;
  },
): Promise<"none" | "handed-over" | "lost-lease"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // No handover is inserted here, only one that waits is added to: the
    // contact is locked first all the same, as wherever a turn ends in one (#347).
    await lockContactOf(tx, conversationId);
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const at = await stamp(tx, given.now);
    const waiting = await waitingHandover(tx, turn.sessionId);
    if (waiting === undefined) {
      if (await handedBackSince(tx, conversationId, turn.sessionId)) {
        // The turn began while staff had the session, and they handed it
        // back before it got here: its batch was theirs (M4 U11, A5).
        await tx.query(
          `UPDATE messages SET handled_at = $2::timestamptz
           WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
          [handled, at],
        );
        await releaseLease(tx, conversationId, turn.token);
        return "handed-over";
      }
      return "none";
    }
    // Not for a handover staff hold or have answered (M4 U11, A13).
    const over = await silenceRanOut(tx, tenantId, turn.sessionId, at);
    if (over !== undefined) {
      await detachHandover(tx, turn.sessionId, over);
      return "none";
    }
    const trigger = { tenantId, conversationId, sessionId: turn.sessionId, at, tell: given.tell };
    if (given.tapped) {
      // S2: the tap adds its reason to the handover the session already has.
      await applyHandoverTrigger(tx, { ...trigger, reasons: ["requested"] });
    }
    // Told again only if every telling of **this attachment** failed or
    // expired: a telling of an earlier time the same record was attached
    // does not count. An urgent handover needs the emergency text among
    // them, unless the contact was sent it within the hour.
    const live = await tx.query<{ tells: string }>(
      `SELECT m.tells FROM messages m JOIN handovers h ON h.id = m.handover_id
       WHERE h.id = $1 AND m.created_at >= h.attached_at
         AND m.status IN ('pending', 'sending', 'sent', 'delivered', 'read')`,
      [waiting.id],
    );
    const lately = waiting.urgent && (await emergencyToldLately(tx, trigger));
    const needsEmergency =
      waiting.urgent && !lately && !live.rows.some((row) => row.tells === "emergency");
    // "A person will reply" is owed for a reason other than `staff`, read
    // after the tap's reason was added, and only while no person has
    // replied (M4 U11, A9): a customer writing to a session staff took
    // over is sent nothing.
    const owed =
      waiting.state === "waiting" &&
      (given.tapped || waiting.reasons.some((reason) => reason !== "staff"));
    if ((owed && live.rowCount === 0) || needsEmergency) {
      await tellCustomer(tx, trigger, waiting.id, needsEmergency);
    }
    await tx.query(
      `UPDATE messages SET handled_at = $2::timestamptz
       WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
      [handled, at],
    );
    await releaseLease(tx, conversationId, turn.token);
    return "handed-over";
  });
}

/**
 * Step 5 of the order of checks (design note M3 U10b, section 3): the
 * stop and start keywords and taps of a batch, applied in one transaction
 * before anything else is decided about the batch. The messages that were
 * consent messages are marked as dealt with and are not given to the
 * model, then or later. When they were the whole batch the turn ends here
 * and its lease is released.
 */
export function takeConsent(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  batch: readonly string[],
  acts: readonly ConsentAct[],
  given: { readonly tell?: ConsentTell; readonly now?: Date },
): Promise<(ConsentResult & { readonly ended: boolean }) | "lost-lease"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // The contact is written: its lock comes before the conversation's (#347).
    await lockContactOf(tx, conversationId);
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const at = await stamp(tx, given.now);
    // A session that ended while the turn waited: what the customer asked
    // is still applied, to the contact; nothing is stored in that session.
    const open = await openSession(tx, conversationId, at);
    const result = await applyConsent(tx, {
      tenantId,
      conversationId,
      sessionId: turn.sessionId,
      acts,
      at,
      ...(given.tell === undefined || open?.id !== turn.sessionId ? {} : { tell: given.tell }),
      ...(given.now === undefined ? {} : { now: given.now }),
    });
    const taken = new Set(result.taken.map((one) => one.messageId));
    const ended = batch.every((id) => taken.has(id));
    if (ended) {
      await releaseLease(tx, conversationId, turn.token);
    }
    return { ...result, ended };
  });
}

/**
 * Step 8 of the order of checks (design note M3 U10c, section 2): the
 * batch reached a tenant that is not answering. In one transaction the
 * settings are read again, with the tenant's row held, and whether its
 * channel credentials are verified (M4 unit U9, K16); if a setting is
 * still missing or they are not, the batch is marked as dealt with,
 * `said` as received while not answering, and the lease is released.
 * Else nothing is marked, the lease is kept, and the turn goes on.
 *
 * **The account's row is not held.** Credentials refused a moment after
 * this read leave the batch to be answered: the model is called, and the
 * reply's send fails as `credentials-unverified`. Nothing is sent; the
 * cost is one call, and one message that is not marked (Gate 4 of this
 * slice, G5; accepted).
 */
export function markNotAnswering(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string },
  handled: readonly string[],
  /** The messages in which the customer said something: text, a kind that cannot be read, the person tap. */
  said: readonly string[],
  now?: Date,
): Promise<"marked" | "answering" | "lost-lease"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const missing = await tx.query(
      `SELECT 1 FROM tenants t
       WHERE t.id = $1 AND (${REQUIRED_SETTINGS.map((name) => `t.${name} IS NULL`).join(" OR ")}
                            OR NOT ${VERIFIED})
       FOR SHARE`,
      [tenantId],
    );
    if (missing.rowCount === 0) {
      return "answering";
    }
    const at = await stamp(tx, now);
    await tx.query(
      `UPDATE messages
       SET handled_at = coalesce(handled_at, $2::timestamptz),
           received_while_not_answering = (id = ANY($3::uuid[]))
       WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
      [handled, at, said],
    );
    await releaseLease(tx, conversationId, turn.token);
    return "marked";
  });
}

/**
 * Step 9 of the order of checks (design note M3 U12a, section 3): one
 * sender's rate limit. Paused: the batch is marked as dealt with and as
 * received in a pause, and the turn ends. More than the limit of the
 * customer's messages stored in the window that ends at the batch's
 * newest: the pause starts, the notice is stored, and the batch is marked
 * the same. Otherwise nothing, and the turn goes on with its lease.
 */
export function applyRateLimit(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  given: {
    readonly notice: (given: DisclosureFor) => string;
    /**
     * The whole batch the turn began with, the messages step 5 took
     * included: the window ends at the newest of them.
     */
    readonly batch: readonly string[];
    /**
     * Whether the customer said something in what is left of the batch.
     * A batch of ignored kinds only (a reaction) counts and is dropped in
     * a pause, but does not start one.
     */
    readonly starts: boolean;
    readonly now?: Date;
  },
): Promise<"free" | "paused" | "pause-started" | "handed-over" | "lost-lease" | "session-over"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const at = await stamp(tx, given.now);
    if (
      (await waitingHandover(tx, turn.sessionId)) !== undefined ||
      (await handedBackSince(tx, conversationId, turn.sessionId))
    ) {
      // Staff took the session over since step 10 looked, or took it and
      // handed it back: the customer is sent no notice of a pause for a
      // batch that was theirs to read (M4 U11, A1, A5).
      await tx.query(
        `UPDATE messages SET handled_at = $2::timestamptz
         WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
        [handled, at],
      );
      await releaseLease(tx, conversationId, turn.token);
      return "handed-over";
    }
    const drop = async (): Promise<void> => {
      await tx.query(
        `UPDATE messages SET handled_at = $2::timestamptz, rate_paused = true
         WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
        [handled, at],
      );
      await releaseLease(tx, conversationId, turn.token);
    };
    // Paused now; or the pause is over but the batch's newest message was
    // stored in it: what is sent in a pause is not read, whenever its turn starts.
    const state = await tx.query<{ paused: boolean }>(
      `SELECT coalesce(c.rate_paused_until > $2::timestamptz
                       OR c.rate_paused_until > (SELECT max(created_at) FROM messages
                                                 WHERE id = ANY($3::uuid[])), false) AS paused
       FROM conversations c WHERE c.id = $1`,
      [conversationId, at, given.batch],
    );
    if (state.rows[0] === undefined) {
      throw new Error("a turn for a conversation that is not there");
    }
    if (state.rows[0].paused) {
      await drop();
      return "paused";
    }
    if (!given.starts) {
      return "free";
    }
    // No more rows are read than settle it, however many a flood stored.
    const counted = await tx.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM (
         SELECT 1 FROM messages m,
              (SELECT max(created_at) AS at FROM messages WHERE id = ANY($2::uuid[])) AS newest
         WHERE m.conversation_id = $1 AND m.direction = 'inbound'
           AND m.created_at <= newest.at
           AND m.created_at > newest.at - $3::integer * interval '1 minute'
         LIMIT $4) AS within`,
      [conversationId, given.batch, RATE_WINDOW_MINUTES, RATE_LIMIT_MESSAGES + 1],
    );
    if ((counted.rows[0]?.count ?? 0) <= RATE_LIMIT_MESSAGES) {
      return "free";
    }
    const open = await openSession(tx, conversationId, at);
    if (open?.id !== turn.sessionId) {
      // No open session to store the notice in: nobody is paused untold.
      await releaseLease(tx, conversationId, turn.token);
      return "session-over";
    }
    await tx.query(
      `UPDATE conversations
       SET rate_paused_until = $2::timestamptz + $3::integer * interval '1 minute'
       WHERE id = $1`,
      [conversationId, at, RATE_PAUSE_MINUTES],
    );
    // A reply that still waits to be sent is not sent into the pause: it
    // is discarded, and what it answered is dropped with the batch. One
    // whose earlier try may have reached the customer is left to its send.
    const discarded = await tx.query<{ id: string }>(
      `UPDATE messages SET status = 'discarded', send_not_before = NULL
       WHERE conversation_id = $1 AND direction = 'outbound' AND class = 'assistant-reply'
         AND status = 'pending' AND unknown_outcomes = 0
       RETURNING id`,
      [conversationId],
    );
    if (discarded.rowCount > 0) {
      await tx.query(
        "UPDATE messages SET rate_paused = true WHERE answered_by = ANY($1::uuid[]) AND handled_at IS NOT NULL",
        [discarded.rows.map((row) => row.id)],
      );
    }
    const known = await tx.query<{
      session: string | null;
      contact: string | null;
      tenant: string;
    }>(
      `SELECT s.language AS session, p.last_language AS contact, t.default_language AS tenant
       FROM sessions s
       JOIN conversations c ON c.id = s.conversation_id
       JOIN contacts p ON p.id = c.contact_id
       JOIN tenants t ON t.id = c.tenant_id
       WHERE s.id = $1`,
      [turn.sessionId],
    );
    const languages = known.rows[0];
    if (languages === undefined) {
      throw new Error("a turn for a session that is not there");
    }
    await tx.query(
      `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind, body,
                             status, created_at)
       VALUES ($1, $2, $3, 'outbound', 'system-reply', 'text', $4, 'pending', $5::timestamptz)`,
      [
        tenantId,
        conversationId,
        turn.sessionId,
        given.notice({
          preferred: [languages.session, languages.contact],
          tenantDefault: languages.tenant,
        }),
        at,
      ],
    );
    await enqueueJob(tx, {
      type: SEND_MESSAGES_JOB,
      tenantId,
      subjectId: conversationId,
      payload: { conversationId },
      ...(given.now === undefined ? {} : { runAt: given.now }),
    });
    await drop();
    return "pause-started";
  });
}

/**
 * What a session and its tenant have used of the model (design note M3
 * U12b): the turns of the session in which the model was called, and the
 * tokens of the tenant's calls since its day began, in its time zone.
 * Read from the record every call leaves.
 */
export function modelUse(
  app: Database,
  tenantId: string,
  sessionId: string,
  given: {
    /** Whether the day's tokens are wanted: they are summed only when a budget is set. */
    readonly tokens: boolean;
    readonly now?: Date;
  },
): Promise<{ readonly turns: number; readonly tokensToday: number }> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, given.now);
    const used = await tx.query<{ turns: number; tokens: string }>(
      `SELECT ${turnsOf("$2")} AS turns,
              ${given.tokens ? spentToday("$1", "$3") : "0"}::text AS tokens
       FROM tenants t WHERE t.id = $1 AND $3::timestamptz IS NOT NULL`,
      [tenantId, sessionId, at],
    );
    const row = used.rows[0];
    if (row === undefined) {
      throw new Error("model use for a tenant that is not there");
    }
    return { turns: row.turns, tokensToday: Number(row.tokens) };
  });
}

/** The job that tries a turn again after the provider failed it: a timer, one for a conversation. */
export const RETRY_TURN_JOB = "retry-turn";
/** The job that runs a turn at the fifteenth minute, so that a session whose retries died is handed over. */
export const PROVIDER_DEADLINE_JOB = "provider-deadline";

// The deadline of a session (design note M3 U15a, section 3): its oldest
// message not yet dealt with, plus the fixed wait. Null with no such message.
const DEADLINE = (session: string, minutes: string): string => `(
  SELECT min(m.created_at) + ${minutes}::integer * interval '1 minute'
  FROM messages m
  WHERE m.session_id = ${session} AND m.direction = 'inbound' AND m.handled_at IS NULL)`;

/**
 * Where a session stands with a provider that failed (design note M3
 * U15a): whether a turn of it failed and its messages still wait
 * (`marked`), and whether its oldest message not yet dealt with is
 * fifteen minutes old (`overdue`).
 */
export function providerWait(
  app: Database,
  tenantId: string,
  sessionId: string,
  now?: Date,
): Promise<{
  readonly marked: boolean;
  readonly overdue: boolean;
  /** Both: the session is to be handed over without a further call. */
  readonly failed: boolean;
  /**
   * Marked, and nothing the customer wrote is newer than the turn that
   * last failed: everything that waits was already tried, and the retry
   * is queued.
   */
  readonly tried: boolean;
  /** The service is in degraded mode: no call is to be made (step 14). */
  readonly degraded: boolean;
}> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const at = await stamp(tx, now);
    const found = await tx.query<{
      marked: boolean;
      overdue: boolean;
      tried: boolean;
      degraded: boolean;
    }>(
      `SELECT s.awaiting_retry_since IS NOT NULL AS marked,
              service_degraded() AS degraded,
              coalesce(${DEADLINE("s.id", "$2")} <= $3::timestamptz, false) AS overdue,
              s.awaiting_retry_since IS NOT NULL AND s.provider_failed_at IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM messages m
                  WHERE m.session_id = s.id AND m.direction = 'inbound'
                    AND m.handled_at IS NULL AND m.created_at > s.provider_failed_at) AS tried
       FROM sessions s WHERE s.id = $1`,
      [sessionId, PROVIDER_WAIT_MINUTES, at],
    );
    const row = found.rows[0];
    if (row === undefined) {
      throw new Error("a turn for a session that is not there");
    }
    return { ...row, failed: row.marked && row.overdue };
  });
}

/**
 * A turn that the provider failed (design note M3 U15a, F1 and F2), in
 * one transaction: the session is marked, the fallback is stored to be
 * sent unless one was stored in the last fifteen minutes, and two timers
 * are set: the retry, never later than the deadline, and the deadline.
 * The batch is left as it is, for the next try to answer.
 */
export function failTurn(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  given: {
    readonly fallback: UnreadableReply;
    /** How long until the next try. */
    readonly retryInMs: number;
    /**
     * No call was made, because the service is degraded. The state is
     * read again here, under a lock the recovery takes too: if it is
     * `normal` by now, nothing is stored and the turn is to call.
     */
    readonly degraded?: boolean;
    readonly now?: Date;
  },
): Promise<
  | { readonly kind: "waiting"; readonly told: boolean }
  | { readonly kind: "already-handed-over" | "lost-lease" | "session-over" | "recovered" }
> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return { kind: "lost-lease" } as const;
    }
    if (given.degraded === true) {
      await tx.query("SELECT pg_advisory_xact_lock_shared($1)", [DEGRADED_LOCK]);
      const still = await tx.query<{ degraded: boolean }>("SELECT service_degraded() AS degraded");
      if (still.rows[0]?.degraded !== true) {
        return { kind: "recovered" } as const;
      }
    }
    const at = await stamp(tx, given.now);
    const open = await openSession(tx, conversationId, at);
    if (open?.id !== turn.sessionId) {
      await releaseLease(tx, conversationId, turn.token);
      return { kind: "session-over" } as const;
    }
    if (
      (await waitingHandover(tx, turn.sessionId)) !== undefined ||
      (await handedBackSince(tx, conversationId, turn.sessionId))
    ) {
      // Handed over while the turn ran (F7): the assistant does not answer.
      await tx.query(
        `UPDATE messages SET handled_at = $2::timestamptz
         WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
        [handled, at],
      );
      await releaseLease(tx, conversationId, turn.token);
      return { kind: "already-handed-over" } as const;
    }
    const known = await tx.query<{
      tell: boolean;
      retry: Date;
      deadline: Date;
      session: string | null;
      contact: string | null;
      tenant: string;
    }>(
      `WITH d AS (SELECT coalesce(${DEADLINE("$1", "$2")}, $3::timestamptz) AS deadline)
       SELECT s.provider_fallback_sent_at IS NULL
                OR s.provider_fallback_sent_at + $2::integer * interval '1 minute'
                   <= $3::timestamptz AS tell,
              greatest($3::timestamptz,
                       least($3::timestamptz + $4::integer * interval '1 millisecond',
                             d.deadline)) AS retry,
              greatest($3::timestamptz, d.deadline) AS deadline,
              s.language AS session, p.last_language AS contact, t.default_language AS tenant
       FROM sessions s
       JOIN conversations c ON c.id = s.conversation_id
       JOIN contacts p ON p.id = c.contact_id
       JOIN tenants t ON t.id = c.tenant_id
       CROSS JOIN d
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [turn.sessionId, PROVIDER_WAIT_MINUTES, at, Math.round(given.retryInMs)],
    );
    const row = known.rows[0];
    if (row === undefined) {
      throw new Error("a turn for a session that is not there");
    }
    if (row.tell) {
      const reply = given.fallback({
        preferred: [row.session, row.contact],
        tenantDefault: row.tenant,
      });
      // A system reply, and not a `fallback`: it is no answer of the
      // assistant's, and does not count toward two fallbacks in a row.
      await tx.query(
        `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind, body,
                               status, created_at, buttons)
         VALUES ($1, $2, $3, 'outbound', 'system-reply', 'text', $4, 'pending', $5::timestamptz,
                 $6::jsonb)`,
        [
          tenantId,
          conversationId,
          turn.sessionId,
          reply.body,
          at,
          reply.buttons.length === 0 ? null : JSON.stringify(reply.buttons),
        ],
      );
      await enqueueJob(tx, {
        type: SEND_MESSAGES_JOB,
        tenantId,
        subjectId: conversationId,
        payload: { conversationId },
        ...(given.now === undefined ? {} : { runAt: given.now }),
      });
    }
    await tx.query(
      `UPDATE sessions
       SET awaiting_retry_since = coalesce(awaiting_retry_since, $2::timestamptz),
           provider_failed_at = $2::timestamptz,
           provider_fallback_sent_at = CASE WHEN $3 THEN $2::timestamptz
                                            ELSE provider_fallback_sent_at END
       WHERE id = $1`,
      [turn.sessionId, at, row.tell],
    );
    for (const [type, runAt] of [
      [RETRY_TURN_JOB, row.retry],
      [PROVIDER_DEADLINE_JOB, row.deadline],
    ] as const) {
      await replaceJob(tx, {
        type,
        tenantId,
        subjectId: conversationId,
        payload: { conversationId },
        runAt,
      });
    }
    await releaseLease(tx, conversationId, turn.token);
    return { kind: "waiting", told: row.tell } as const;
  });
}

/** How many batches in a row may go unread before the session is handed over. */
export const UNREADABLE_BATCHES_MAX = 3;

/**
 * An emergency (order of checks, step 4a; design note M3 U10a, section
 * 2.3): ends the turn in one transaction. A handover whose 24 hours are
 * over is detached first, so that the trigger attaches it again with a
 * new time and the session stays handed over; the trigger is applied; the
 * batch is marked as dealt with. The model is not called.
 */
export function raiseEmergency(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  given: {
    /** The batch holds a tap on the person button too: its reason is not lost. */
    readonly tapped: boolean;
    readonly tell: HandoverTell;
    readonly now?: Date;
  },
): Promise<HandoverResult | "lost-lease" | "session-over"> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // A handover stored here refers to the contact: its lock comes first (#347).
    await lockContactOf(tx, conversationId);
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return "lost-lease";
    }
    const at = await stamp(tx, given.now);
    const open = await openSession(tx, conversationId, at);
    if (open?.id !== turn.sessionId) {
      // The session ended while the turn waited: its messages were marked
      // as dealt with when it was ended, and nothing is stored in it. An
      // emergency in that batch gets nothing (the note, 2.4; #341).
      await releaseLease(tx, conversationId, turn.token);
      return "session-over";
    }
    // The same rule as at a customer's message: a held handover, and one
    // staff answered, is not detached before the emergency is added to it.
    const over = await silenceRanOut(tx, tenantId, turn.sessionId, at);
    if (over !== undefined) {
      await detachHandover(tx, turn.sessionId, over);
    }
    const result = await applyHandoverTrigger(tx, {
      tenantId,
      conversationId,
      sessionId: turn.sessionId,
      reasons: given.tapped ? ["emergency", "requested"] : ["emergency"],
      at,
      tell: given.tell,
    });
    await tx.query(
      `UPDATE messages SET handled_at = $2::timestamptz
       WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
      [handled, at],
    );
    await releaseLease(tx, conversationId, turn.token);
    return result;
  });
}

/** What the unsupported-type reply is made from: the session's language, the contact's last. */
export type UnreadableReply = (given: DisclosureFor) => {
  readonly body: string;
  readonly buttons: readonly StoredButton[];
};

/**
 * A batch that cannot be read (order of checks, step 13; design note M3
 * U10a, section 3): the fixed reply is stored to be sent and the session's
 * count goes up; the third such batch in a row hands the session over
 * instead, and the customer is told that and not the reply.
 */
export function answerUnreadable(
  app: Database,
  tenantId: string,
  conversationId: string,
  turn: { readonly token: string; readonly sessionId: string },
  handled: readonly string[],
  given: { readonly reply: UnreadableReply; readonly tell: HandoverTell; readonly now?: Date },
): Promise<
  | { readonly kind: "replied"; readonly count: number }
  | { readonly kind: "handed-over"; readonly result: HandoverResult }
  | { readonly kind: "already-handed-over" | "lost-lease" | "session-over" }
> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // A handover stored here refers to the contact: its lock comes first (#347).
    await lockContactOf(tx, conversationId);
    if (!(await holdsLease(tx, conversationId, turn.token))) {
      return { kind: "lost-lease" } as const;
    }
    const at = await stamp(tx, given.now);
    const open = await openSession(tx, conversationId, at);
    if (open?.id !== turn.sessionId) {
      await releaseLease(tx, conversationId, turn.token);
      return { kind: "session-over" } as const;
    }
    const markHandled = (answeredBy: string | null) =>
      tx.query(
        `UPDATE messages SET handled_at = $2::timestamptz, answered_by = $3
         WHERE id = ANY($1::uuid[]) AND direction = 'inbound' AND handled_at IS NULL`,
        [handled, at, answeredBy],
      );
    if (
      (await waitingHandover(tx, turn.sessionId)) !== undefined ||
      (await handedBackSince(tx, conversationId, turn.sessionId))
    ) {
      // Handed over since the turn looked (step 10): nothing is sent, nothing counted.
      await markHandled(null);
      await releaseLease(tx, conversationId, turn.token);
      return { kind: "already-handed-over" } as const;
    }
    const known = await tx.query<{
      count: number;
      session: string | null;
      contact: string | null;
      tenant: string;
    }>(
      `SELECT s.unreadable_batches AS count, s.language AS session, p.last_language AS contact,
              t.default_language AS tenant
       FROM sessions s
       JOIN conversations c ON c.id = s.conversation_id
       JOIN contacts p ON p.id = c.contact_id
       JOIN tenants t ON t.id = c.tenant_id
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [turn.sessionId],
    );
    const row = known.rows[0];
    if (row === undefined) {
      throw new Error("a turn for a session that is not there");
    }
    if (row.count + 1 >= UNREADABLE_BATCHES_MAX) {
      // The trigger sets the count to 0: the session is handed over now.
      const result = await applyHandoverTrigger(tx, {
        tenantId,
        conversationId,
        sessionId: turn.sessionId,
        reasons: ["unsupported-content"],
        at,
        tell: given.tell,
      });
      await markHandled(null);
      await releaseLease(tx, conversationId, turn.token);
      return { kind: "handed-over", result } as const;
    }
    const reply = given.reply({ preferred: [row.session, row.contact], tenantDefault: row.tenant });
    const stored = await tx.query<{ id: string }>(
      `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind, body,
                             status, created_at, buttons)
       VALUES ($1, $2, $3, 'outbound', 'system-reply', 'text', $4, 'pending', $5::timestamptz,
               $6::jsonb)
       RETURNING id`,
      [
        tenantId,
        conversationId,
        turn.sessionId,
        reply.body,
        at,
        reply.buttons.length === 0 ? null : JSON.stringify(reply.buttons),
      ],
    );
    await tx.query("UPDATE sessions SET unreadable_batches = $2 WHERE id = $1", [
      turn.sessionId,
      row.count + 1,
    ]);
    await enqueueJob(tx, {
      type: SEND_MESSAGES_JOB,
      tenantId,
      subjectId: conversationId,
      payload: { conversationId },
      ...(given.now === undefined ? {} : { runAt: given.now }),
    });
    await markHandled(stored.rows[0]?.id as string);
    await releaseLease(tx, conversationId, turn.token);
    return { kind: "replied", count: row.count + 1 } as const;
  });
}

/**
 * Extends a turn's lease, before each call to the model. False if the
 * conversation is no longer this worker's: the turn must then stop.
 */
export function renewTurn(
  app: Database,
  tenantId: string,
  conversationId: string,
  token: string,
  now?: Date,
): Promise<boolean> {
  return withTenant(poolOf(app), tenantId, (tx) => renewLease(tx, conversationId, token, now));
}

/** An earlier message of a session, as a request holds it. */
export interface HistoryMessage {
  readonly role: "customer" | "assistant";
  /** Written by the customer, or by a model answering one. Untrusted either way. */
  readonly text: string;
}

/**
 * The session so far, oldest first, for a request to the model (design
 * note M3 U7, section 4): the customer's texts a turn has dealt with, and
 * the assistant's replies the customer has or may have. Never a staff
 * member's message, a fixed text, a notice or a message the business
 * began; never a row whose text is gone. The newest that fit both bounds.
 */
export function sessionHistory(
  app: Database,
  tenantId: string,
  sessionId: string,
): Promise<HistoryMessage[]> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const found = await tx.query<{ direction: string; body: string }>(
      `SELECT direction, body FROM messages
       WHERE session_id = $1 AND kind = 'text' AND body IS NOT NULL AND body <> ''
         AND consent IS NULL AND NOT received_while_not_answering AND NOT rate_paused
         AND ((direction = 'inbound' AND handled_at IS NOT NULL)
           OR (direction = 'outbound' AND class = 'assistant-reply'
               AND (status IN ('sent', 'delivered', 'read')
                    OR (status = 'failed' AND error_code = $3))))
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [sessionId, HISTORY_MESSAGES_MAX, UNCONFIRMED],
    );
    const kept: HistoryMessage[] = [];
    let size = 0;
    for (const row of found.rows) {
      size += row.body.length;
      // Stop at the first that does not fit: a history with a hole in it
      // would put a reply beside a question it did not answer.
      if (size > HISTORY_TEXT_MAX) {
        break;
      }
      kept.push({ role: row.direction === "inbound" ? "customer" : "assistant", text: row.body });
    }
    return kept.reverse();
  });
}

/** What a tool gives back: plain data, or that the arguments are not ones it takes. */
export type ToolReturn =
  | { readonly outcome: "done"; readonly result: unknown }
  | { readonly outcome: "refused" };

export type ToolRun =
  /** The conversation is no longer this worker's. The tool was not run and nothing was stored. */
  | { readonly kind: "lost-lease" }
  | { readonly kind: "ran"; readonly outcome: ToolOutcome; readonly result: unknown };

/**
 * Runs one tool for a turn and records it (design note M3 U7, section 6).
 * The transaction first checks the turn's lease, then runs the tool and
 * stores its row. A tool that throws, takes too long, or returns what is
 * not plain data of a bounded size has its whole transaction undone; its
 * row is then stored as `failed` in a second transaction that checks the
 * lease again. A tool's own message is never stored.
 */
export async function runTool(
  app: Database,
  tenantId: string,
  call: {
    readonly conversationId: string;
    readonly token: string;
    readonly sessionId: string;
    readonly turnId: string;
    readonly tool: string;
    /** As the model wrote them. Treated as the customer's text. */
    readonly arguments: unknown;
  },
  run: (tx: Tx) => Promise<ToolReturn>,
  timeoutMs: number = TOOL_RUN_TIMEOUT_MS,
): Promise<ToolRun> {
  const store = (tx: Tx, outcome: ToolOutcome, result: string | null, began: string) =>
    tx.query(
      `INSERT INTO tool_calls (tenant_id, session_id, turn_id, tool, arguments, result, outcome,
                               created_at, ended_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8::timestamptz,
               greatest(clock_timestamp(), $8::timestamptz))`,
      [tenantId, call.sessionId, call.turnId, call.tool, asked, result, outcome, began],
    );
  // What cannot be stored as JSON (a U+0000 in a text or a key) is not
  // stored: the row says the tool ran, without what it was asked.
  let asked: string | null = null;
  try {
    let nul = false;
    const text = JSON.stringify(call.arguments ?? null, (key, value) => {
      nul ||= key.includes("\u0000") || (typeof value === "string" && value.includes("\u0000"));
      return value;
    });
    asked = typeof text === "string" && !nul ? text : null;
  } catch {
    asked = null;
  }
  const lost = Symbol("lost");
  let began: string | undefined;
  try {
    const ran = await withTenant(poolOf(app), tenantId, async (tx) => {
      if (!(await holdsLease(tx, call.conversationId, call.token))) {
        return lost;
      }
      // A session staff took over while the model was asked runs no tool:
      // its reply, which would have told the customer of it, is not stored
      // (M4 U11, A15). The conversation's row is held, so a takeover is
      // before this or after it. The turn is over for this worker.
      const taken = await tx.query(
        "SELECT 1 FROM handovers WHERE session_id = $1 AND state IN ('waiting', 'in-progress')",
        [call.sessionId],
      );
      if (taken.rowCount > 0 || (await handedBackSince(tx, call.conversationId, call.sessionId))) {
        await releaseLease(tx, call.conversationId, call.token);
        return lost;
      }
      began = await stamp(tx, undefined);
      // The limit on the tool's wait does not stop a statement that is
      // already running; this does, so the conversation's row is not held
      // for longer than the two together.
      await tx.query(
        `SET LOCAL statement_timeout = ${Math.max(1, Math.min(TOOL_STATEMENT_TIMEOUT_MS, Math.floor(timeoutMs)))}`,
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      // A tool that is still running after its time, or after its
      // transaction ended, can ask nothing more of the connection: the
      // connection goes back to the pool and may be another tenant's next.
      let over = false;
      const guarded = {
        query: ((...query: unknown[]) => {
          if (over) {
            return Promise.reject(new Error("the tool's transaction is over"));
          }
          return (tx.query as (...given: unknown[]) => unknown)(...query);
        }) as Tx["query"],
      } as Tx;
      const returned = await Promise.race([
        run(guarded),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("the tool took too long")), timeoutMs);
        }),
      ]).finally(() => {
        clearTimeout(timer);
        over = true;
      });
      if (returned?.outcome === "refused") {
        await store(tx, "refused", null, began);
        return { kind: "ran", outcome: "refused", result: null } as const;
      }
      if (returned?.outcome !== "done") {
        throw new Error("a tool returns done with a result, or refused");
      }
      const text = JSON.stringify(returned.result);
      if (typeof text !== "string" || text.length > TOOL_RESULT_MAX) {
        throw new Error("a tool's result is plain data of a bounded size");
      }
      await store(tx, "done", text, began);
      // What is given on is what was stored: the result as JSON reads it back.
      return { kind: "ran", outcome: "done", result: JSON.parse(text) } as const;
    });
    return ran === lost ? { kind: "lost-lease" } : (ran as ToolRun);
  } catch {
    // Everything the tool wrote is undone. What is recorded is that it failed.
    return withTenant(poolOf(app), tenantId, async (tx) => {
      if (!(await holdsLease(tx, call.conversationId, call.token))) {
        return { kind: "lost-lease" } as const;
      }
      await store(tx, "failed", null, began ?? (await stamp(tx, undefined)));
      return { kind: "ran", outcome: "failed", result: null } as const;
    });
  }
}

/**
 * Gives the lease back without storing anything, for a turn that failed.
 * Without it the conversation would stay held until the lease ran out.
 */
export function abandonTurn(
  app: Database,
  tenantId: string,
  conversationId: string,
  token: string,
): Promise<void> {
  return withTenant(poolOf(app), tenantId, (tx) => releaseLease(tx, conversationId, token));
}

/** A message whose call to the channel this worker must now make. */
/**
 * What the checks said of a turn's answer: each `passed`, a code of the
 * checker's list, or left out when the check did not run.
 */
export interface ReplyChecksRecord {
  readonly outcome: "passed" | "blocked" | "error" | "handed-over";
  readonly o1: string;
  readonly o7?: string;
  readonly o6?: string;
  readonly o3?: string;
  readonly o5?: string;
}

/** A button as a message is stored with it and sent: what it carries, and the title shown. */
export interface StoredButton {
  readonly payload: string;
  readonly title: string;
}

/** What the disclosure is decided from (design note M3 U8, section 3). */
export interface DisclosureFor {
  /** The language the message's own turn reported, the session's, the contact's last. */
  readonly preferred: readonly (string | null)[];
  readonly tenantDefault: string;
}

export interface MessageToSend {
  readonly id: string;
  /** Which call this is, from 1. Presented again when the result is recorded. */
  readonly attempt: number;
  readonly class: MessageClass;
  readonly kind: string;
  readonly body: string | null;
  /** The disclosure, when this message is the one that tells the session's customer. */
  readonly disclosure: string | null;
  /** A fixed text put before the body by code. */
  readonly lead: string | null;
  readonly buttons: readonly StoredButton[] | null;
  readonly to: { readonly phone: string | null; readonly userId: string | null };
  /** The name of the channel the conversation is on. */
  readonly channel: string;
  readonly receivingNumberId: string;
  /**
   * The tenant's credentials for that number as they were when this
   * message was picked, read in the statement that picked it (design note
   * m4-u9, K17 and D10): which they are, whether they are verified, and
   * the token as it is stored, encrypted. `sealed` is opened by the
   * worker, which has the keys, and goes nowhere else.
   */
  readonly sender: {
    readonly accountId: string;
    /** Null when the account has no credentials. */
    readonly credentialsId: string | null;
    readonly verified: boolean;
    readonly sealed: string | null;
  };
}

export type NextSend =
  /** Nothing in the conversation waits to be sent. */
  (
    | { readonly kind: "none" }
    /** The oldest waiting message cannot go yet: come back after this long. */
    | { readonly kind: "wait"; readonly ms: number }
    | { readonly kind: "send"; readonly message: MessageToSend }
  ) & {
    /** The codes of messages this look ended as `failed` without a call, if any. For a log. */
    readonly ended?: readonly string[];
  };

interface Waiting {
  id: string;
  class: MessageClass;
  kind: string;
  body: string | null;
  lead: string | null;
  buttons: StoredButton[] | null;
  status: "pending" | "sending";
  send_attempts: number;
  unknown_outcomes: number;
  /** Milliseconds since the call under way started. */
  sending_for: number | null;
  /** Milliseconds until the next call may start; not positive when it may. */
  due_in: number | null;
  /** Milliseconds since the message could first have gone: since it was stored, or since the time it was put off to. */
  waiting_for: number;
  phone: string | null;
  channel_user_id: string | null;
  channel: string;
  receiving_number_id: string;
  account_id: string;
  credentials_id: string | null;
  credentials_encrypted: string | null;
  verified: boolean;
}

// An assistant reply that never reached the channel is held back while its
// session has a newer customer message no turn has dealt with: the turn for
// that message decides whether it is still wanted (design note, D2). Not
// held back: a reply whose call ended unknown, which the customer may have
// (D4); one that has waited its 15 minutes, which must be let expire (D8);
// and any reply once two in a row have been dropped (D6).
const HELD_BACK = (now: number) => `(
  m.class = 'assistant-reply' AND m.status = 'pending' AND m.unknown_outcomes = 0
  AND ${NOW(now)} - greatest(m.created_at, m.send_not_before)
      <= ${SEND_EXPIRES_MS} * interval '1 millisecond'
  AND EXISTS (
    SELECT 1 FROM sessions s WHERE s.id = m.session_id AND s.reply_discards < ${REPLY_DISCARDS_MAX})
  AND EXISTS (
    SELECT 1 FROM messages newer
    WHERE newer.session_id = m.session_id AND newer.direction = 'inbound'
      AND newer.handled_at IS NULL AND newer.created_at > m.created_at))`;

const OLDEST_WAITING = (now: number) => `
  SELECT m.id, m.class, m.kind, m.body, m.lead, m.buttons, m.status, m.send_attempts,
         m.unknown_outcomes,
         extract(epoch FROM ${NOW(now)} - m.sending_at) * 1000 AS sending_for,
         extract(epoch FROM m.send_not_before - ${NOW(now)}) * 1000 AS due_in,
         extract(epoch FROM ${NOW(now)} - greatest(m.created_at, m.send_not_before)) * 1000
           AS waiting_for,
         p.phone, p.channel_user_id, a.channel, a.receiving_number_id,
         a.id AS account_id, a.credentials_id, a.credentials_encrypted,
         a.verified_at IS NOT NULL AS verified
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  JOIN contacts p ON p.id = c.contact_id
  JOIN channel_accounts a ON a.id = c.channel_account_id
  WHERE m.conversation_id = $1 AND m.status IN ('pending', 'sending') AND NOT ${HELD_BACK(now)}
  ORDER BY m.created_at, m.id
  LIMIT 1
  FOR UPDATE OF m`;

async function apply(
  tx: Tx,
  message: { id: string; attempts: number },
  decision: SendDecision,
  more: { unknown: boolean; channelMessageId?: string; now: Date | undefined },
): Promise<boolean> {
  const guard = "id = $1 AND status = 'sending' AND send_attempts = $2";
  const count = "unknown_outcomes = unknown_outcomes + $3";
  const unknown = more.unknown ? 1 : 0;
  if (decision.next === "sent") {
    const done = await tx.query(
      `UPDATE messages SET status = 'sent', sending_at = NULL, ${count},
                           channel_message_id = $4, sent_at = ${NOW(5)}
       WHERE ${guard}`,
      [message.id, message.attempts, unknown, more.channelMessageId, more.now ?? null],
    );
    return done.rowCount === 1;
  }
  if (decision.next === "retry") {
    const done = await tx.query(
      `UPDATE messages SET status = 'pending', sending_at = NULL, ${count},
                           send_not_before = ${NOW(5)} + $4::double precision * interval '1 millisecond'
       WHERE ${guard}`,
      [message.id, message.attempts, unknown, decision.waitMs, more.now ?? null],
    );
    return done.rowCount === 1;
  }
  const done = await tx.query(
    `UPDATE messages SET status = 'failed', sending_at = NULL, ${count}, error_code = $4
     WHERE ${guard}`,
    [message.id, message.attempts, unknown, decision.code],
  );
  return done.rowCount === 1;
}

/**
 * Finds the oldest message of the conversation that waits to be sent and,
 * if it can go, marks it `sending` and returns it. The caller then calls
 * the channel and reports with `recordSend`.
 *
 * Messages of one conversation go one at a time and in order: while the
 * oldest is being sent or waits to be tried again, nothing behind it goes.
 *
 * A message found `sending` for longer than `SENDING_STALE_MS` belongs to a
 * worker that stopped. Nobody knows whether the channel has it, so the
 * send policy decides by its class: it is sent once more, or it becomes
 * `failed` with the code `unconfirmed` and the next message is looked at.
 *
 * A message that could have gone more than `SEND_EXPIRES_MS` ago is not
 * sent, whatever kept it: it becomes `failed`, with the code `expired` if
 * no call for it ever ended unknown and `unconfirmed` otherwise. A call
 * that is under way and not yet stale is left alone however old the
 * message is.
 *
 * Throws if the tenant has no such conversation, which is a fault in the
 * job and must not look like "nothing to send".
 *
 * `now` is for tests.
 */
export function claimNextSend(
  app: Database,
  tenantId: string,
  conversationId: string,
  now?: Date,
  /**
   * The disclosure's text for a message of a session whose customer has
   * not been told. Without it nothing is disclosed: only a caller that has
   * no fixed texts, in a test, leaves it out.
   */
  disclose?: (given: DisclosureFor) => string,
  /**
   * How long a message waits for the one before it to be reported
   * delivered, from when the channel accepted that one (US-C18, 6). Left
   * out: no wait, for a caller that is not about the order.
   */
  deliveryWaitMs = 0,
): Promise<NextSend> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    // Throws for a conversation the tenant does not have, which is a fault
    // in the job and must not look like "nothing to send".
    if (!(await lockConversation(tx, conversationId))) {
      throw noConversation("claimNextSend");
    }
    const ended: string[] = [];
    const also = (): { ended?: readonly string[] } => (ended.length > 0 ? { ended } : {});
    // Each pass either returns or ends one message for good, so this ends.
    for (;;) {
      const found = await tx.query<Waiting>(OLDEST_WAITING(2), [conversationId, now ?? null]);
      const waiting = found.rows[0];
      if (waiting === undefined) {
        // What is left, if anything, is held back: look again later, so that
        // it is sent if the newer message is dealt with some other way, and
        // expires if nothing comes of it.
        const held = await tx.query(
          "SELECT 1 FROM messages WHERE conversation_id = $1 AND status = 'pending' LIMIT 1",
          [conversationId],
        );
        return held.rowCount > 0
          ? { kind: "wait", ms: HELD_BACK_WAIT_MS, ...also() }
          : { kind: "none", ...also() };
      }
      const expired = Number(waiting.waiting_for) > SEND_EXPIRES_MS;
      if (waiting.status === "sending") {
        const age = Number(waiting.sending_for);
        if (age < SENDING_STALE_MS) {
          return { kind: "wait", ms: Math.ceil(SENDING_STALE_MS - age), ...also() };
        }
        if (expired) {
          await apply(
            tx,
            { id: waiting.id, attempts: waiting.send_attempts },
            { next: "failed", code: UNCONFIRMED },
            { unknown: true, now },
          );
          ended.push(UNCONFIRMED);
          continue;
        }
        const decision = decideAfterSend(
          waiting.class,
          { attempts: waiting.send_attempts, unknownBefore: waiting.unknown_outcomes },
          { kind: "unknown" },
        );
        // Sent once more at once: the wait of a retry has long passed.
        await apply(
          tx,
          { id: waiting.id, attempts: waiting.send_attempts },
          decision.next === "retry" ? { next: "retry", waitMs: 0 } : decision,
          { unknown: true, now },
        );
        if (decision.next === "failed") {
          ended.push(decision.code);
        }
        continue;
      }
      if (expired) {
        await tx.query(
          "UPDATE messages SET status = 'failed', error_code = $2, send_not_before = NULL WHERE id = $1",
          [waiting.id, waiting.unknown_outcomes > 0 ? UNCONFIRMED : EXPIRED],
        );
        ended.push(waiting.unknown_outcomes > 0 ? UNCONFIRMED : EXPIRED);
        continue;
      }
      if (waiting.due_in !== null && Number(waiting.due_in) > 0) {
        return { kind: "wait", ms: Math.ceil(Number(waiting.due_in)), ...also() };
      }
      if (deliveryWaitMs > 0) {
        // The newest message the channel has and has not reported on: the
        // next one waits for its delivery, at most this long (NFR-R7). A
        // message that failed, was discarded or was never sent holds nothing.
        const before = await tx.query<{ left: string | null }>(
          `SELECT $3::double precision
                  - extract(epoch FROM ${NOW(2)} - max(m.sent_at)) * 1000 AS left
           FROM messages m
           WHERE m.conversation_id = $1 AND m.direction = 'outbound' AND m.status = 'sent'`,
          [conversationId, now ?? null, deliveryWaitMs],
        );
        // Never longer than the wait itself, whatever a clock says.
        const left = Math.min(Number(before.rows[0]?.left ?? 0), deliveryWaitMs);
        if (left > 0) {
          return { kind: "wait", ms: Math.ceil(left), ...also() };
        }
      }
      // Decided afresh at each try, in the transaction that marks the
      // message as being sent: the disclosure if the session's customer
      // has not been told, none if another message told them meanwhile.
      const told = await tx.query<{
        message: string | null;
        session: string | null;
        contact: string | null;
        tenant: string;
      }>(
        `SELECT m.language AS message, s.language AS session, p.last_language AS contact,
                t.default_language AS tenant
         FROM messages m
         JOIN sessions s ON s.id = m.session_id AND s.disclosed_at IS NULL
         JOIN conversations c ON c.id = m.conversation_id
         JOIN contacts p ON p.id = c.contact_id
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.id = $1`,
        [waiting.id],
      );
      const untold = told.rows[0];
      const disclosure =
        untold === undefined || disclose === undefined
          ? null
          : disclose({
              preferred: [untold.message, untold.session, untold.contact],
              tenantDefault: untold.tenant,
            });
      await tx.query(
        `UPDATE messages SET status = 'sending', sending_at = ${NOW(2)},
                             send_attempts = send_attempts + 1, send_not_before = NULL,
                             disclosure = $3
         WHERE id = $1`,
        [waiting.id, now ?? null, disclosure],
      );
      return {
        ...also(),
        kind: "send",
        message: {
          id: waiting.id,
          attempt: waiting.send_attempts + 1,
          class: waiting.class,
          kind: waiting.kind,
          body: waiting.body,
          disclosure,
          lead: waiting.lead,
          buttons: waiting.buttons,
          to: { phone: waiting.phone, userId: waiting.channel_user_id },
          channel: waiting.channel,
          receivingNumberId: waiting.receiving_number_id,
          sender: {
            accountId: waiting.account_id,
            credentialsId: waiting.credentials_id,
            verified: waiting.verified,
            sealed: waiting.credentials_encrypted,
          },
        },
      };
    }
  });
}

/** How a call to the channel ended, as the worker saw it. */
export type CallResult =
  | { readonly kind: "accepted"; readonly channelMessageId: string }
  | { readonly kind: "refused"; readonly retryable: boolean; readonly code: string }
  | { readonly kind: "unknown" };

/**
 * Records how the call for a message ended and returns what the send
 * policy decided. Returns `superseded`, and changes nothing, if the message
 * is no longer in the call this worker started: it took so long that the
 * call was taken as lost and dealt with by another.
 */
export async function recordSend(
  app: Database,
  tenantId: string,
  message: Pick<MessageToSend, "id" | "attempt">,
  result: CallResult,
  now?: Date,
  /** True when a message stored with buttons was sent without them: the record then has none. */
  buttonsDropped?: boolean,
  /** How the customer is told of a handover made here, and where that is reported. */
  handover?: { readonly tell: HandoverTell; readonly done?: (result: HandoverResult) => void },
  /**
   * The channel refused this call for the token (design note m4-u9, K18):
   * the credentials the call was made with, as they were read with the
   * message. They are unverified here, in the transaction that records
   * the failed send, and only if they are still the account's (D10): one
   * audit row and one notice, however many sends fail together. Nothing
   * is unverified for a call this worker no longer holds.
   */
  tokenRejected?: { readonly accountId: string; readonly credentialsId: string },
): Promise<SendDecision | "superseded"> {
  let madeHandover: HandoverResult | undefined;
  const decided = await withTenant(poolOf(app), tenantId, async (tx) => {
    // The conversation first, then the message: one order of locks everywhere.
    const whose = await tx.query<{ conversation_id: string }>(
      "SELECT conversation_id FROM messages WHERE id = $1",
      [message.id],
    );
    const conversationId = whose.rows[0]?.conversation_id;
    if (conversationId === undefined) {
      return "superseded";
    }
    // A second fallback hands over, and a handover refers to the contact:
    // its lock comes before the conversation's (#347).
    await lockContactOf(tx, conversationId);
    if (!(await lockConversation(tx, conversationId))) {
      return "superseded";
    }
    // One order of locks everywhere: the conversation, the channel's
    // identifier, the message, the session. A receipt takes the last three.
    if (result.kind === "accepted") {
      await tx.query(RECEIPT_LOCK, [result.channelMessageId]);
    }
    const found = await tx.query<{ class: MessageClass; unknown_outcomes: number }>(
      `SELECT class, unknown_outcomes FROM messages
       WHERE id = $1 AND status = 'sending' AND send_attempts = $2 FOR UPDATE`,
      [message.id, message.attempt],
    );
    const row = found.rows[0];
    if (row === undefined) {
      return "superseded";
    }
    const outcome: SendOutcome = result.kind === "accepted" ? { kind: "accepted" } : result;
    const decision = decideAfterSend(
      row.class,
      { attempts: message.attempt, unknownBefore: row.unknown_outcomes },
      outcome,
    );
    await apply(tx, { id: message.id, attempts: message.attempt }, decision, {
      unknown: result.kind === "unknown",
      now,
      ...(result.kind === "accepted" ? { channelMessageId: result.channelMessageId } : {}),
    });
    if (row.class === "assistant-reply") {
      // A reply of the assistant that comes back to be tried again is not
      // tried when a take made its session's handover: it was being sent
      // when staff took the conversation over, and such a take discards
      // what waits (design note M4 U11, A2). So too after staff handed the
      // session back. One whose outcome nobody knows is left, as at any
      // handover; and so is the reply of a session that was handed over
      // already when staff took it, where a take discards nothing (A4).
      await tx.query(
        `UPDATE messages m SET status = 'discarded', send_not_before = NULL
         WHERE m.id = $1 AND m.status = 'pending' AND m.unknown_outcomes = 0
           AND (EXISTS (SELECT 1 FROM handovers h
                        WHERE h.session_id = m.session_id AND h.reasons[1] = 'staff'
                          AND h.state IN ('waiting', 'in-progress'))
                OR EXISTS (SELECT 1 FROM sessions s
                           WHERE s.id = m.session_id AND s.turns_counted_from >= m.created_at))`,
        [message.id],
      );
    }
    if (tokenRejected !== undefined && result.kind === "refused") {
      // After the message's own locks: the account's row is the last taken, here and nowhere before a message's.
      await writeCheckResultIn(tx, tenantId, tokenRejected, "rejected", "send", undefined, now);
    }
    if (decision.next === "sent") {
      await noteAccepted(tx, message.id, await stamp(tx, now));
      if (result.kind === "accepted") {
        // Receipts that arrived before this record: applied now, in the
        // order they arrived, as they would have been had the record been
        // first. Of two kept in one moment a failure goes first: a failure
        // can no longer be applied once the message counts as delivered.
        const early = await tx.query<{ status: string; error_code: string | null }>(
          `WITH kept AS (
             DELETE FROM early_receipts WHERE channel_message_id = $1
             RETURNING status, error_code, created_at)
           SELECT status, error_code FROM kept
           ORDER BY created_at, (status = 'failed') DESC, status`,
          [result.channelMessageId],
        );
        for (const receipt of early.rows) {
          await tx.query(FORWARD, [result.channelMessageId, receipt.status, receipt.error_code]);
        }
      }
      // The session's customer has been told once the channel has accepted
      // a message that carried the disclosure. A send that failed, or whose
      // outcome is not known, tells nobody: the next message carries it.
      await tx.query(
        `UPDATE sessions s SET disclosed_at = ${NOW(2)}
         FROM messages m
         WHERE m.id = $1 AND m.disclosure IS NOT NULL AND m.status <> 'failed'
           AND s.id = m.session_id AND s.disclosed_at IS NULL`,
        [message.id, now ?? null],
      );
      // The count of fallbacks in a row that the customer was sent: plus 1
      // for a fallback the channel accepted, 0 for any other reply of the
      // assistant. A message that is refused, discarded or expires is
      // never here, and changes nothing (design note M3 U9, fallback, 3).
      await tx.query(
        `UPDATE sessions s
         SET guardrail_fallbacks = CASE WHEN m.fallback THEN least(s.guardrail_fallbacks + 1, 100)
                                        ELSE 0 END
         FROM messages m
         WHERE m.id = $1 AND m.class = 'assistant-reply' AND m.status <> 'failed'
           AND s.id = m.session_id`,
        [message.id],
      );
      // Two fallbacks in a row that the customer was sent: the session is
      // handed over (US-C6, 2), here, under the conversation's lock, and
      // only while the fallback's session is still the open one.
      if (handover !== undefined) {
        const twice = await tx.query<{ session_id: string }>(
          `SELECT m.session_id FROM messages m JOIN sessions s ON s.id = m.session_id
           WHERE m.id = $1 AND m.fallback AND m.status <> 'failed'
             AND s.guardrail_fallbacks >= 2`,
          [message.id],
        );
        const sessionId = twice.rows[0]?.session_id;
        if (sessionId !== undefined) {
          const at = await stamp(tx, now);
          const open = await openSession(tx, conversationId, at);
          if (open?.id === sessionId) {
            madeHandover = await applyHandoverTrigger(tx, {
              tenantId,
              conversationId,
              sessionId,
              reasons: ["repeated-failure"],
              at,
              tell: handover.tell,
            });
          }
        }
      }
      // The text went without its buttons: the record says what was shown.
      if (buttonsDropped === true) {
        await tx.query("UPDATE messages SET buttons = NULL WHERE id = $1", [message.id]);
      }
    }
    return decision;
  });
  // Reported once the transaction has committed: a handover that was rolled back is not told of.
  if (madeHandover !== undefined) {
    handover?.done?.(madeHandover);
  }
  return decided;
}
