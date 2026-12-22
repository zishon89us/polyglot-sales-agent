// The two jobs of the walking skeleton (M2 unit U8).
//
// `process-conversation` answers what a customer wrote, one batch at a time
// (M3 unit U2: sessions, the reply window and the batching window; design
// note docs/design/notes/m3-u2-sessions.md). The answer is still an echo:
// steps 4a to 11 and 13 to 15 of the order of checks (state machines,
// section 1) are not built, and no model is called.
//
// `send-messages` sends what waits in one conversation, oldest first, one
// at a time. The channel is called outside any transaction, between a
// claim and a record, so the worker can stop at any point and the send
// policy still holds (architecture, "Sending a message once").

import { type Channel, checkButtonMessage, TOKEN_REJECTED } from "@polyglot-sales-agent/channel";
import {
  CREDENTIALS_UNREADABLE,
  CREDENTIALS_UNVERIFIED,
  composeMessage,
  DELIVERY_WAIT_MS,
  type FixedTextSet,
  JOB_MAX_DEFER_MS,
  PROVIDER_DEGRADED_SESSIONS,
  PROVIDER_HEALTH_EVERY_MS,
} from "@polyglot-sales-agent/core";
import {
  afterHealthCheck,
  beginTurn,
  type CallResult,
  type CredentialKeys,
  claimNextSend,
  type Database,
  failingSessions,
  type Job,
  type JobHandler,
  type MessageToSend,
  NOTIFY_STAFF_EMERGENCY_JOB,
  NOTIFY_TENANT_DEGRADED_JOB,
  NOTIFY_TENANT_RECOVERED_JOB,
  openToken,
  PROCESS_CONVERSATION_JOB,
  PROVIDER_DEADLINE_JOB,
  PROVIDER_HEALTH_JOB,
  RETRY_TURN_JOB,
  recordSend,
  SEND_MESSAGES_JOB,
  serviceDegraded,
  serviceState,
} from "@polyglot-sales-agent/db";
import { handoverTeller } from "./handover.ts";
import { runTurn, type TurnModel } from "./turn.ts";

/** How long to wait for a conversation another worker holds. */
export const BUSY_WAIT_MS = 1_000;

/**
 * The most messages one run of `send-messages` sends before it gives other
 * jobs a turn. A run also ends at the first call that is not accepted, so
 * one run costs at most this many quick calls and one slow one.
 */
export const SENDS_PER_RUN = 20;

/**
 * Told of each message that ends `failed`, with its code, and of each batch
 * that was not answered, with the reason. For a log: never anything of a
 * message.
 */
export type SendReport = (
  event:
    | "send-failed"
    | "turn-skipped"
    | "reply-blocked"
    | "handed-over"
    | "opted-out"
    | "opted-in"
    | "staff-notice-not-sent"
    | "limit-reached"
    | "provider-failed"
    | "degraded-entered"
    | "degraded-ended",
  code: string,
) => void;

/** What staff are to be told of. It names what happened and its subject: nothing of a customer. */
export type StaffNotice =
  | { readonly tenantId: string; readonly notice: "emergency"; readonly handoverId: string }
  /** The service is degraded, or is back: for the tenant's notification address (US-C15, 6 and 8). */
  | { readonly tenantId: string; readonly notice: "degraded" | "recovered" };
/** Takes a notice to staff. A real one sends an email (M4). It may be called twice for one notice. */
export type NoticeWriter = (notice: StaffNotice) => Promise<void>;
/**
 * The only writer there is: one line of the log, which says that nothing
 * was sent. Production refuses it (`logging-notice-writer`).
 */
export function loggingNoticeWriter(report: SendReport | undefined): NoticeWriter {
  return async (notice) => {
    report?.("staff-notice-not-sent", notice.notice);
  };
}

export interface HandlerOptions {
  /** The application role's. */
  readonly app: Database;
  /**
   * The cross-tenant role's, for the state of the whole service: the
   * count of failing sessions, the health check's result, the tenants to
   * tell (design note M3 U15b). Left out (a test of an earlier unit):
   * degraded mode is never entered or left by this worker.
   */
  readonly cross?: Database;
  /** The channels this worker can send on, by the name in `channel_accounts.channel`. */
  readonly channels: Readonly<Record<string, Channel>>;
  /**
   * The keys a tenant's channel token is stored under (design note
   * m4-u9, K17): each message is sent with its own tenant's token, read
   * with the message and opened here. The API and `ops` hold the same list.
   */
  readonly keys: CredentialKeys;
  /** The model, the prompt and the packs a turn answers with. */
  readonly model: TurnModel;
  readonly report?: SendReport;
  /**
   * How long the next message of a conversation waits for the one before
   * it to be reported delivered. Left out: the product's ten seconds. A
   * test that is not about the order sets 0.
   */
  readonly deliveryWaitMs?: number;
  /** Takes the notices to staff. Left out: the writer that only writes the log. */
  readonly notices?: NoticeWriter;
  /**
   * The fixed texts. Without them no disclosure is sent: only a test that
   * is not about them leaves them out.
   */
  readonly texts?: FixedTextSet;
  /** For tests: the time, in place of the database's clock. */
  readonly clock?: () => Date;
}

function ids(job: Job): { tenantId: string; conversationId: string } {
  const conversationId = job.payload["conversationId"];
  if (job.tenantId === null || conversationId === undefined) {
    throw Object.assign(new Error("the job names no tenant or no conversation"), {
      code: "bad-job",
    });
  }
  return { tenantId: job.tenantId, conversationId };
}

/** Something a reader would see: not a space, a line break or a zero-width character. */
const SEEN = /[^\s\u200b\u2060\ufeff]/;

/** The call's result, and whether a message stored with buttons went without them. */
async function call(
  options: HandlerOptions,
  tenantId: string,
  message: MessageToSend,
): Promise<{ result: CallResult; buttonsDropped: boolean }> {
  const refused = (code: string) =>
    ({ result: { kind: "refused", retryable: false, code }, buttonsDropped: false }) as const;
  // Not `channels[name]`: that would find what the object inherits.
  const channel = Object.hasOwn(options.channels, message.channel)
    ? options.channels[message.channel]
    : undefined;
  if (channel === undefined) {
    return refused("no-channel");
  }
  // What the customer reads: the disclosure, a fixed text put before the
  // reply, and the reply, each that is present, a blank line between.
  const text = composeMessage([message.disclosure, message.lead, message.body]);
  // Only a free-form text can be sent so far; a template is a later unit's.
  // The disclosure alone is no message: there must be a lead or a body to carry it.
  if (message.kind !== "text" || !SEEN.test(composeMessage([message.lead, message.body]))) {
    return refused("unsupported-kind");
  }
  // K17: the tenant's own token. Without verified credentials nothing is
  // sent; a stored value this worker cannot read (a key missing from its
  // list) sends nothing either. Neither changes the credentials or tells
  // anybody: the codes are in the message's record and the log.
  const { sender } = message;
  if (sender.sealed === null || !sender.verified) {
    return refused(CREDENTIALS_UNVERIFIED);
  }
  const opened = openToken(options.keys, { tenantId, accountId: sender.accountId }, sender.sealed);
  if (!opened.ok) {
    return refused(CREDENTIALS_UNREADABLE);
  }
  const from = { receivingNumberId: message.receivingNumberId, accessToken: opened.token };
  const buttons = message.buttons ?? [];
  // Buttons the channel would refuse are left off, and the record then
  // says so: every text that has a button also says in words what to do.
  const withButtons =
    buttons.length > 0 && checkButtonMessage(channel.limits, text, buttons) === undefined;
  const result = withButtons
    ? await channel.sendButtons(from, message.to, text, buttons)
    : await channel.sendText(from, message.to, text);
  const buttonsDropped = buttons.length > 0 && !withButtons;
  if (result.accepted) {
    return {
      result: { kind: "accepted", channelMessageId: result.channelMessageId },
      buttonsDropped,
    };
  }
  return {
    result: result.mayHaveArrived
      ? { kind: "unknown" }
      : { kind: "refused", retryable: result.retryable, code: result.code },
    buttonsDropped,
  };
}

export function createHandlers(options: HandlerOptions): Record<string, JobHandler> {
  /** The provider's health. A check that times out, or throws, is a failed check. */
  const healthy = async (): Promise<boolean> => {
    try {
      return (await options.model.client.health()).ok;
    } catch {
      return false;
    }
  };
  const tenantNotice =
    (notice: "degraded" | "recovered"): JobHandler =>
    async (job) => {
      if (job.tenantId === null) {
        throw Object.assign(new Error("the job names no tenant"), { code: "bad-job" });
      }
      if (notice === "degraded" && !(await serviceDegraded(options.app))) {
        // The service is back: the recovery's notice must not be followed by this one.
        return undefined;
      }
      await (options.notices ?? loggingNoticeWriter(options.report))({
        tenantId: job.tenantId,
        notice,
      });
      return undefined;
    };
  const handlers: Record<string, JobHandler> = {
    [NOTIFY_TENANT_DEGRADED_JOB]: tenantNotice("degraded"),
    [NOTIFY_TENANT_RECOVERED_JOB]: tenantNotice("recovered"),
    // The check every 30 seconds while the service is degraded (the note, H4 to H7).
    async [PROVIDER_HEALTH_JOB]() {
      const cross = options.cross;
      if (cross === undefined) {
        return undefined;
      }
      const state = await serviceState(cross);
      if (state.state === "normal") {
        return undefined;
      }
      const change = await afterHealthCheck(cross, {
        from: "degraded",
        // Held by the operator: a check would decide nothing, and is not made.
        ok: state.held ? false : await healthy(),
      });
      if (change === "left") {
        options.report?.("degraded-ended", "health-ok");
      }
      return change === "still" ? { deferMs: PROVIDER_HEALTH_EVERY_MS } : undefined;
    },
    async [PROCESS_CONVERSATION_JOB](job) {
      const { tenantId, conversationId } = ids(job);
      const turn = await beginTurn(
        options.app,
        tenantId,
        conversationId,
        options.clock?.(),
        options.model.dailyTokenBudget,
      );
      if (turn.kind === "busy") {
        return { deferMs: BUSY_WAIT_MS };
      }
      if (turn.kind === "wait") {
        // The batching window is open: the customer may still be writing.
        return { deferMs: Math.min(turn.ms, JOB_MAX_DEFER_MS) };
      }
      if (turn.kind === "idle") {
        return undefined;
      }
      if (turn.kind === "skipped") {
        options.report?.("turn-skipped", turn.reason);
        return undefined;
      }
      // The customer's text is data: it is given to the model as data, never acted on.
      const outcome = await runTurn(
        options.app,
        options.model,
        { tenantId, conversationId, ...turn, retry: job.type !== PROCESS_CONVERSATION_JOB },
        options.clock,
        // A contact opted out of the business's messages, or back in: what,
        // and by a keyword, a tap or the model's flag. Nothing of the
        // message. Said when it is committed, whatever the turn then does.
        (changes) => {
          for (const change of changes) {
            options.report?.(change.what, change.by);
          }
        },
      );
      if (outcome.kind === "awaits-retry") {
        return undefined;
      }
      if (outcome.kind === "not-answering" || outcome.kind === "lost-lease") {
        options.report?.(
          "turn-skipped",
          outcome.kind === "not-answering" && outcome.person
            ? "not-answering-person"
            : outcome.kind,
        );
        return undefined;
      }
      if (outcome.kind === "no-reply" && outcome.code !== "no-text") {
        // The customer gets nothing.
        options.report?.("turn-skipped", outcome.code);
      }
      if (outcome.kind === "ended" && outcome.end === "handed-over") {
        // The session was handed over while the turn ran: its reply is not sent.
        options.report?.("turn-skipped", "handed-over");
      }
      if (outcome.kind === "provider-failed" || outcome.kind === "ended") {
        const code = outcome.kind === "ended" ? outcome.providerFailed : outcome.code;
        if (code !== undefined && (outcome.kind === "ended" || outcome.called)) {
          // The provider failed the turn: an operator must see it. The
          // session waits for the next try, or is handed over.
          options.report?.("provider-failed", code);
          // With enough sessions failing, the provider is checked now,
          // by this worker: a job would wait behind every queued turn.
          const cross = options.cross;
          try {
            if (
              cross !== undefined &&
              (await failingSessions(cross)) >= PROVIDER_DEGRADED_SESSIONS
            ) {
              const change = await afterHealthCheck(cross, { from: "normal", ok: await healthy() });
              if (change === "entered") {
                options.report?.("degraded-entered", "health-failed");
              }
            }
          } catch {
            // The turn is stored: a fault in the service's own count must
            // not fail its job and call the provider again in two seconds.
            // The next failing turn counts again.
            options.report?.("provider-failed", "count-fault");
          }
        }
      }
      if (outcome.kind === "provider-failed" && outcome.end === "handed-over") {
        options.report?.("turn-skipped", "handed-over");
      }
      if (outcome.kind === "ended" && outcome.limit !== undefined) {
        // A session stopped at the turn cap, or a tenant at its budget:
        // the second silences a business, and an operator must see it.
        options.report?.("limit-reached", outcome.limit);
      }
      if (outcome.kind === "ended" && outcome.handedOver !== undefined) {
        // One line for each reason the handover now has: a model that
        // hands every customer over is seen here.
        for (const reason of outcome.handedOver) {
          options.report?.("handed-over", reason);
        }
      }
      if (outcome.kind === "ended" && outcome.blocked !== undefined && outcome.end === "stored") {
        // The model's answer failed a check and the fallback is stored in
        // its place. The check and its code; nothing of the answer.
        options.report?.("reply-blocked", outcome.blocked);
      }
      if (outcome.end === "session-over") {
        // The session's 24 hours passed while the reply was being made.
        // "newer-message" needs no line: the customer wrote again, and that
        // message queued a job of its own, which answers everything together.
        options.report?.("turn-skipped", outcome.end);
      }
      return undefined;
    },

    async [NOTIFY_STAFF_EMERGENCY_JOB](job) {
      const handoverId = job.payload["handoverId"];
      if (job.tenantId === null || typeof handoverId !== "string") {
        throw Object.assign(new Error("the job names no tenant or no handover"), {
          code: "bad-job",
        });
      }
      await (options.notices ?? loggingNoticeWriter(options.report))({
        tenantId: job.tenantId,
        notice: "emergency",
        handoverId,
      });
      return undefined;
    },

    async [SEND_MESSAGES_JOB](job) {
      const { tenantId, conversationId } = ids(job);
      for (let sent = 0; sent < SENDS_PER_RUN; sent += 1) {
        const texts = options.texts;
        const next = await claimNextSend(
          options.app,
          tenantId,
          conversationId,
          options.clock?.(),
          texts === undefined
            ? undefined
            : (given) => texts.pick(given.preferred, given.tenantDefault).texts.disclosure,
          options.deliveryWaitMs ?? DELIVERY_WAIT_MS,
        );
        for (const code of next.ended ?? []) {
          options.report?.("send-failed", code);
        }
        if (next.kind === "none") {
          return undefined;
        }
        if (next.kind === "wait") {
          return { deferMs: Math.min(next.ms, JOB_MAX_DEFER_MS) };
        }
        const { result, buttonsDropped } = await call(options, tenantId, next.message);
        const decision = await recordSend(
          options.app,
          tenantId,
          // Only what the record needs: the stored token, encrypted, goes no further than the call.
          { id: next.message.id, attempt: next.message.attempt },
          result,
          options.clock?.(),
          buttonsDropped,
          texts === undefined
            ? undefined
            : {
                tell: handoverTeller(texts),
                // Two fallbacks in a row: the session is handed over.
                done: (result) => {
                  for (const reason of result.reasons) {
                    options.report?.("handed-over", reason);
                  }
                },
              },
          // K18: `token-rejected` from a send, and nothing else, unverifies the credentials it was made with.
          result.kind === "refused" &&
            result.code === TOKEN_REJECTED &&
            next.message.sender.credentialsId !== null
            ? {
                accountId: next.message.sender.accountId,
                credentialsId: next.message.sender.credentialsId,
              }
            : undefined,
        );
        if (decision !== "superseded" && decision.next === "failed") {
          options.report?.("send-failed", decision.code);
        }
        if (decision !== "superseded" && decision.next === "retry") {
          return { deferMs: decision.waitMs };
        }
        // A call that was not accepted may have been slow: let other jobs run before the next.
        if (result.kind !== "accepted") {
          return { deferMs: 0 };
        }
      }
      return { deferMs: 0 };
    },
  };
  // A turn tried again after the provider failed it, and the turn at the
  // fifteenth minute that hands such a session over: each is a turn like
  // any other, which reads what is to be done from the database.
  const turn = handlers[PROCESS_CONVERSATION_JOB] as JobHandler;
  handlers[RETRY_TURN_JOB] = turn;
  handlers[PROVIDER_DEADLINE_JOB] = turn;
  return handlers;
}
