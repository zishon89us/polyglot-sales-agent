// Opting out of what the business starts, and back in (machine 6; US-C7;
// design note docs/design/notes/m3-u10b-opt-out.md, sections 3 and 4).
// What is here runs inside a turn's transaction, with the conversation's
// lease held; the functions that take the lease are in outbound.ts.

import { enqueueJob } from "./jobs.ts";
import { type DisclosureFor, SEND_MESSAGES_JOB, type StoredButton } from "./outbound.ts";
import type { Tx } from "./tenant.ts";

/** What a customer is told: that they are opted out, opted in, or asked whether they want messages again. */
export type ConsentTold = "opted-out" | "opted-in" | "opt-in-question";
/** Writes the text and its button, in the language the fixed texts are picked in. */
export type ConsentTell = (given: DisclosureFor & { readonly what: ConsentTold }) => {
  readonly body: string;
  readonly buttons: readonly StoredButton[];
};

/**
 * One thing asked, in the order it came. `stop` and `start` are a keyword
 * or a tap, with the message they came in, or the model's flag, with
 * none. `resume` is the model's flag alone: it lifts nothing.
 */
export interface ConsentAct {
  readonly kind: "stop" | "start" | "resume";
  readonly button?: boolean;
  readonly messageId?: string;
}

export interface ConsentChange {
  readonly what: "opted-out" | "opted-in";
  readonly by: "keyword" | "button" | "model";
}

export interface ConsentResult {
  /** The customer's messages that were consent messages, and as what. */
  readonly taken: readonly {
    readonly messageId: string;
    readonly as: "stop" | "start" | "ignored";
  }[];
  /** What changed for the contact, in order, and by what: a keyword, a tap, or the model's flag. */
  readonly changes: readonly ConsentChange[];
  /** What was stored to be sent, if anything. */
  readonly told: ConsentTold | null;
}

/** No telling that says the same as one stored this lately and not failed (P3, F3), in minutes. */
export const CONSENT_REPEAT_MINUTES = 60;
/** At most this many tellings for a conversation in that time, whatever they say (P13). */
export const CONSENT_TELLINGS_MAX = 4;

/**
 * Applies what a customer asked about messages the business starts, in
 * order, each judged against what the one before left (the note, K1 to
 * K5), and stores one telling for the last that counted, unless `tell` is
 * not given or the limits say no. The caller holds the conversation's
 * lease.
 */
export async function applyConsent(
  tx: Tx,
  given: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly sessionId: string;
    readonly acts: readonly ConsentAct[];
    readonly at: string;
    /** Left out for a tenant that is not answering, and beside an emergency. */
    readonly tell?: ConsentTell;
    readonly now?: Date;
  },
): Promise<ConsentResult> {
  const known = await tx.query<{
    contact_id: string;
    opted_out: boolean;
    session: string | null;
    contact: string | null;
    tenant: string;
  }>(
    `SELECT p.id AS contact_id, p.opted_out_at IS NOT NULL AS opted_out, s.language AS session,
            p.last_language AS contact, t.default_language AS tenant
     FROM conversations c
     JOIN contacts p ON p.id = c.contact_id
     JOIN tenants t ON t.id = c.tenant_id
     LEFT JOIN sessions s ON s.id = $2
     WHERE c.id = $1
     FOR NO KEY UPDATE OF p`,
    [given.conversationId, given.sessionId],
  );
  const row = known.rows[0];
  if (row === undefined) {
    throw new Error("consent for a conversation that is not there");
  }
  let optedOut = row.opted_out;
  const taken: { messageId: string; as: "stop" | "start" | "ignored" }[] = [];
  const changes: ConsentChange[] = [];
  const by = (act: ConsentAct): ConsentChange["by"] =>
    act.button === true ? "button" : act.messageId === undefined ? "model" : "keyword";
  let last: { what: ConsentTold; changed: boolean } | undefined;
  const take = (act: ConsentAct, as: "stop" | "start" | "ignored"): void => {
    if (act.messageId !== undefined) {
      taken.push({ messageId: act.messageId, as });
    }
  };
  for (const act of given.acts) {
    if (act.kind === "stop") {
      take(act, "stop");
      if (!optedOut) {
        await tx.query("UPDATE contacts SET opted_out_at = $2::timestamptz WHERE id = $1", [
          row.contact_id,
          given.at,
        ]);
        optedOut = true;
        changes.push({ what: "opted-out", by: by(act) });
      }
      // Told as a change when anything changed in this batch: a stop that
      // only repeats one of the same batch is still the batch's news (P4).
      last = { what: "opted-out", changed: changes.length > 0 };
    } else if (act.kind === "start") {
      if (optedOut) {
        take(act, "start");
        await tx.query("UPDATE contacts SET opted_out_at = NULL WHERE id = $1", [row.contact_id]);
        await tx.query(
          `INSERT INTO consent_records (tenant_id, contact_id, source, recorded_at)
           VALUES ($1, $2, 'opt-in', $3::timestamptz)`,
          [given.tenantId, row.contact_id, given.at],
        );
        optedOut = false;
        changes.push({ what: "opted-in", by: by(act) });
        last = { what: "opted-in", changed: true };
      } else if (act.button === true) {
        // K5: a tap on the start button by a contact who is not opted out.
        take(act, "ignored");
      }
      // K4: a start keyword from a contact who is not opted out is ordinary text.
    } else if (optedOut) {
      // F3: asked in free text to get messages again. Nothing is lifted.
      last = { what: "opt-in-question", changed: false };
    }
  }
  for (const one of taken) {
    await tx.query(
      `UPDATE messages SET consent = $2, handled_at = coalesce(handled_at, $3::timestamptz)
       WHERE id = $1 AND direction = 'inbound'`,
      [one.messageId, one.as, given.at],
    );
  }
  let told: ConsentTold | null = null;
  if (given.tell !== undefined && last !== undefined) {
    const lately = await tx.query<{ tells: ConsentTold }>(
      `SELECT tells FROM messages
       WHERE conversation_id = $1 AND tells IN ('opted-out', 'opted-in', 'opt-in-question')
         AND status <> 'failed'
         AND created_at > $2::timestamptz - $3::integer * interval '1 minute'`,
      [given.conversationId, given.at, CONSENT_REPEAT_MINUTES],
    );
    const what = last.what;
    const under = lately.rows.length < CONSENT_TELLINGS_MAX;
    const repeat = !last.changed && lately.rows.some((message) => message.tells === what);
    if (under && !repeat) {
      const text = given.tell({
        preferred: [row.session, row.contact],
        tenantDefault: row.tenant,
        what,
      });
      await tx.query(
        `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind,
                               body, status, created_at, tells, buttons)
         VALUES ($1, $2, $3, 'outbound', 'system-reply', 'text', $4, 'pending', $5::timestamptz,
                 $6, $7::jsonb)`,
        [
          given.tenantId,
          given.conversationId,
          given.sessionId,
          text.body,
          given.at,
          what,
          text.buttons.length === 0 ? null : JSON.stringify(text.buttons),
        ],
      );
      await enqueueJob(tx, {
        type: SEND_MESSAGES_JOB,
        tenantId: given.tenantId,
        subjectId: given.conversationId,
        payload: { conversationId: given.conversationId },
        ...(given.now === undefined ? {} : { runAt: given.now }),
      });
      told = what;
    }
  }
  return { taken, changes, told };
}
