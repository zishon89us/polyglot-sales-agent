// One turn with the model (M3 unit U7; design note
// docs/design/notes/m3-u7-turn.md). What a request holds is decided here,
// by a function that is given no contact: it has no parameter through
// which a phone number or a contact's name could arrive (NFR-V7).
//
// No sentence for the model is written in this file. Instructions are
// files under `prompts/`; what code adds is data.

import { randomUUID } from "node:crypto";
import {
  type AssembledPrompt,
  assemblePrompt,
  boundBatch,
  type LlmClient,
  type LlmMessage,
  type LlmRequest,
  type LoadedPrompt,
  type ToolOffer,
} from "@polyglot-sales-agent/ai";
import {
  type BusinessProfile,
  CORE_CLAIM_KINDS,
  checkReply,
  composeMessage,
  consentKeyword,
  coreButton,
  type FixedTextName,
  type FixedTextSet,
  findEmergency,
  type HandoverReason,
  isAnswering,
  LANGUAGE_UNKNOWN,
  MODEL_CALL_TIMEOUT_MS,
  MODEL_OUTPUT_TOKENS_MAX,
  PROVIDER_CODES_FINAL,
  PROVIDER_CODES_NOT_RETRIED,
  PROVIDER_RETRY_AFTER_MS,
  PROVIDER_RETRY_JITTER_MS,
  PROVIDER_RETRY_WAITS_MS,
  priceText,
  type ReplyCheck,
  TOOL_ROUNDS_MAX,
  TURN_CAP,
} from "@polyglot-sales-agent/core";
import {
  abandonTurn,
  answering,
  answerUnreadable,
  applyRateLimit,
  type ConsentAct,
  type ConsentChange,
  type Database,
  type DisclosureFor,
  failTurn,
  finishTurn,
  type HandoverTell,
  type HistoryMessage,
  joinHandover,
  loadBusinessProfile,
  markNotAnswering,
  modelUse,
  packOf,
  providerWait,
  type ReplyChecksRecord,
  raiseEmergency,
  renewTurn,
  runTool,
  sessionHistory,
  type ToolReturn,
  type Tx,
  takeConsent,
  type UnhandledMessage,
} from "@polyglot-sales-agent/db";
import { type PackRegistry, packNamed } from "@polyglot-sales-agent/pack-interface";
import { consentTeller, handoverTeller } from "./handover.ts";

/** The prompt a reply is made with. Which version runs is named here and changed by pull request. */
export const REPLY_PROMPT = { name: "reply", version: 1 } as const;

/** A tool the model may ask for. None exists in a deployment until M5. */
export interface TurnTool {
  readonly offer: ToolOffer;
  /**
   * Runs in a transaction that has already checked the turn's lease. The
   * arguments are as the model wrote them: unchecked, and to be treated as
   * a customer's text. **A tool must change nothing** until a later turn
   * can see what an earlier one did: a turn that is tried again runs its
   * tools again.
   */
  run(tx: Tx, args: Readonly<Record<string, unknown>>): Promise<ToolReturn>;
}

/** What a turn needs of the model. */
export interface TurnModel {
  readonly client: LlmClient;
  /** The core prompt, loaded when the worker started. */
  readonly prompt: LoadedPrompt;
  /** Each pack's own prompt, by the pack's name, for the packs that have one. */
  readonly fragments: Readonly<Record<string, LoadedPrompt>>;
  readonly canary: string;
  readonly packs: PackRegistry;
  /** By name. For tests until M5. */
  readonly tools?: Readonly<Record<string, TurnTool>>;
  /**
   * The fixed texts: the answer to "am I talking to a person?" is code's.
   * Without them that flag is dropped like the others; for tests.
   */
  readonly texts?: FixedTextSet;
  /**
   * The daily token budget, one number for every tenant, from the
   * worker's settings. Left out: no budget.
   */
  readonly dailyTokenBudget?: number;
  /**
   * For tests: the waits before a failed call is made again, in place of
   * the fixed ones, and the random part of the wait before the next turn.
   */
  readonly providerRetry?: {
    readonly waitsMs?: readonly number[];
    readonly jitterMs?: () => number;
  };
}

/** The business, as the model is given it: the profile, with each price written out. */
export function businessData(profile: BusinessProfile): unknown {
  const currency = profile.currency;
  return {
    name: profile.name,
    timeZone: profile.timeZone,
    currency: currency?.code ?? null,
    supportContact: profile.supportContact,
    services: profile.services.map((service) => ({
      id: service.id,
      name: service.name,
      description: service.description,
      price: currency === null ? null : priceText(service.priceMinor, currency),
    })),
    policies: profile.policies.map(({ id, title, body }) => ({ id, title, body })),
    openingHours: profile.openingHours,
  };
}

const textsOf = (batch: readonly Pick<UnhandledMessage, "kind" | "body">[]): string[] =>
  batch.flatMap((message) =>
    message.kind === "text" && typeof message.body === "string" && message.body !== ""
      ? [message.body]
      : [],
  );

/**
 * The customer's texts exactly as the request gives them to the model:
 * after the batch is bounded, so a text that was cut or left out is cut
 * or left out here too. The checks on the reply are given these.
 */
export function givenTexts(batch: readonly Pick<UnhandledMessage, "kind" | "body">[]): string[] {
  const texts = textsOf(batch);
  return texts.length === 0 ? [] : [...boundBatch(texts).texts];
}

/**
 * What the turn does with the flags of an answer: the one place they are
 * read (guardrail policy, O2): the question "am I talking to a person?",
 * the flags that hand over, and the two about messages the business
 * starts (design note M3 U10b, section 4).
 */
export const CONSENT_FLAGS = {
  "asks-to-stop": "stop",
  "asks-to-resume": "resume",
} as const;
/** The flags that hand the session over, with the reason each gives, in the order the reasons are added. */
export const HANDOVER_FLAGS = [
  ["asks-for-person", "requested"],
  ["sensitive-topic", "sensitive-topic"],
  ["data-request", "data-request"],
  ["emergency", "emergency"],
] as const satisfies readonly (readonly [string, HandoverReason])[];
export function readFlags(flags: readonly string[]): {
  readonly answerIsAutomated: boolean;
  /** The reasons to hand over for, without repeats. */
  readonly handover: readonly HandoverReason[];
  /** The customer asked to stop the business's messages, or to get them again. A stop goes before a resume (F5). */
  readonly consent: "stop" | "resume" | undefined;
} {
  return {
    answerIsAutomated: flags.includes("asks-if-person"),
    handover: HANDOVER_FLAGS.filter(([flag]) => flags.includes(flag)).map(([, reason]) => reason),
    consent: flags.includes("asks-to-stop")
      ? CONSENT_FLAGS["asks-to-stop"]
      : flags.includes("asks-to-resume")
        ? CONSENT_FLAGS["asks-to-resume"]
        : undefined,
  };
}

/** The checks by name, for a line of the log: a code there holds letters and hyphens only. */
export const CHECK_NAMES = { O7: "length", O6: "leak", O3: "values", O5: "contacts" } as const;

/** Today's date where the business is. */
export function todayIn(timeZone: string, at: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: string): number => Number(parts.find((one) => one.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

/**
 * The request for a batch, or undefined if the batch holds no text. The
 * order is the one the prompt describes: the business, the session so far,
 * the facts of the turn, the batch.
 */
export function buildRequest(parts: {
  readonly system: AssembledPrompt;
  readonly profile: BusinessProfile;
  readonly history: readonly HistoryMessage[];
  readonly batch: readonly Pick<UnhandledMessage, "kind" | "body">[];
  readonly tools: readonly ToolOffer[];
}): LlmRequest | undefined {
  const texts = textsOf(parts.batch);
  if (texts.length === 0) {
    return undefined;
  }
  // A tap is not text and is not content that could not be read: what a
  // button does is decided before the model, by a later unit.
  const unread = parts.batch.filter(
    (message) => message.kind !== "text" && message.kind !== "button",
  ).length;
  const bounded = boundBatch(texts);
  const messages: LlmMessage[] = [
    { role: "data", text: JSON.stringify({ business: businessData(parts.profile) }) },
    ...parts.history.map(({ role, text }) => ({ role, text })),
    {
      role: "data",
      text: JSON.stringify({ unread, truncated: bounded.leftOut > 0 || bounded.cut }),
    },
    ...bounded.texts.map((text) => ({ role: "customer" as const, text })),
  ];
  return {
    system: parts.system.text,
    prompts: parts.system.prompts,
    messages,
    tools: parts.tools,
    claimKinds: CORE_CLAIM_KINDS,
    maxOutputTokens: MODEL_OUTPUT_TOKENS_MAX,
    timeoutMs: MODEL_CALL_TIMEOUT_MS,
  };
}

/**
 * The kinds of message a person sends to say something and that are not
 * read (design note M3 U10a, section 3): a batch of these and no text gets
 * the unsupported-type reply. Every other kind that is not text is ignored.
 */
export const UNREADABLE_KINDS: readonly string[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "location",
  "contacts",
  "unsupported",
];

/** How a turn ended. */
export type TurnOutcome =
  /**
   * The reply is stored, or was dropped for a newer message: what
   * `finishTurn` said. `blocked` when the model's answer failed a check and
   * the reply is the fallback: the check and its code, nothing of the answer.
   */
  | {
      readonly kind: "ended";
      readonly end: Awaited<ReturnType<typeof finishTurn>>;
      readonly blocked?: string;
      /** The session was handed over by this turn, or reasons were added: the reasons it now has. */
      readonly handedOver?: readonly string[];
      /** The handover was made because a limit was reached: which. */
      readonly limit?: "turn-cap" | "token-budget";
      /** The provider failed this turn's call, and the session was handed over for it: the code. */
      readonly providerFailed?: string;
    }
  /**
   * The provider failed and the turn's tries are used up (US-C15, 2 and
   * 3): the batch is left for the next try. `waiting`: the session is
   * marked and a retry is queued; `told` when the fallback was stored.
   */
  | {
      readonly kind: "provider-failed";
      readonly code: string;
      /** False when the service is degraded and no call was made (US-C15, 7): the code is `degraded`. */
      readonly called: boolean;
      readonly end: "waiting" | "handed-over" | "session-over";
      readonly told: boolean;
    }
  /**
   * Nothing was done: everything that waits was tried and failed at the
   * provider, and the retry that is queued answers it.
   */
  | { readonly kind: "awaits-retry" }
  /** Nothing is answered and the batch is marked as dealt with; `code` says why. */
  | {
      readonly kind: "no-reply";
      readonly code: string;
      readonly end: Awaited<ReturnType<typeof finishTurn>>;
    }
  /**
   * The tenant is not answering: the batch is marked as dealt with and as
   * received while not answering. `person` when a tap on the person
   * button was dropped with it.
   */
  | { readonly kind: "not-answering"; readonly person: boolean }
  /** The conversation is no longer this worker's: nothing was stored. */
  | { readonly kind: "lost-lease" };

const failure = (code: string): Error =>
  Object.assign(new Error(`the turn failed: ${code}`), { code });

/**
 * Runs the turn `beginTurn` started. Throws, with the lease given back,
 * for a fault: a trace that could not be stored, a pack that is not
 * known. The job is then tried again, and each try calls the model
 * again. A timeout or a provider's failure is not thrown: the turn ends
 * with `provider-failed`, and a retry is queued (M3 unit U15).
 */
export async function runTurn(
  app: Database,
  model: TurnModel,
  at: TurnAt,
  /** The time, when it is asked; for tests. Each renewal of the lease asks again. */
  clock?: () => Date,
  /**
   * Told what the turn changed for the contact's messaging permission, as
   * soon as each change is committed: whatever the turn then ends with,
   * or fails with.
   */
  noted?: (changes: readonly ConsentChange[]) => void,
): Promise<TurnOutcome> {
  const { tenantId, conversationId, token, sessionId } = at;
  const texts = model.texts;
  if (texts === undefined) {
    // Without the fixed texts (a test of an earlier unit) steps 4a and 5 are not run.
    return turnItself(app, model, at, clock, {});
  }
  // Step 4a is looked for first, over all the batch's texts; step 5 is
  // applied; then the emergency, if there is one, ends the turn. So a
  // stop sent beside an emergency is still applied.
  const emergency =
    findEmergency(
      at.messages.flatMap((message) =>
        message.kind === "text" && typeof message.body === "string" ? [message.body] : [],
      ),
    ) !== undefined;
  // Step 5: the messages that may be consent messages. Whether a start
  // counts depends on the contact, and is decided with the contact's row held.
  const acts = at.messages.flatMap((message): ConsentAct[] => {
    if (message.kind === "text" && typeof message.body === "string") {
      const keyword = consentKeyword(message.body);
      return keyword === undefined ? [] : [{ kind: keyword, messageId: message.id }];
    }
    if (message.kind === "button") {
      const kind = (["stop", "start"] as const).find(
        (name) => message.buttonPayload === coreButton(name),
      );
      return kind === undefined ? [] : [{ kind, button: true, messageId: message.id }];
    }
    return [];
  });
  if (acts.length === 0) {
    return turnItself(app, model, at, clock, {
      emergency,
      ...(noted === undefined ? {} : { noted }),
    });
  }
  let taken: Awaited<ReturnType<typeof takeConsent>>;
  try {
    const now = clock?.();
    // No confirmation beside an emergency (nothing is queued before its
    // text), nor for a tenant that is not answering (US-C7, 6).
    const confirms = !emergency && isAnswering(await answering(app, tenantId));
    taken = await takeConsent(
      app,
      tenantId,
      conversationId,
      { token, sessionId },
      at.messages.map((message) => message.id),
      acts,
      {
        ...(confirms ? { tell: consentTeller(texts) } : {}),
        ...(now === undefined ? {} : { now }),
      },
    );
  } catch (error) {
    await abandonTurn(app, tenantId, conversationId, token).catch(() => undefined);
    throw error;
  }
  if (taken === "lost-lease") {
    return { kind: "lost-lease" };
  }
  if (taken.changes.length > 0) {
    noted?.(taken.changes);
  }
  if (taken.ended) {
    // P8: the batch was consent messages and nothing else.
    return { kind: "ended", end: "stored" };
  }
  const gone = new Set(taken.taken.map((one) => one.messageId));
  return turnItself(
    app,
    model,
    { ...at, messages: at.messages.filter((message) => !gone.has(message.id)) },
    clock,
    {
      emergency,
      batch: at.messages.map((message) => message.id),
      ...(noted === undefined ? {} : { noted }),
    },
  );
}

interface TurnAt {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly token: string;
  readonly sessionId: string;
  readonly messages: readonly UnhandledMessage[];
  /**
   * The job is the retry after a provider's failure, or the turn at the
   * fifteenth minute. Any other job starts no turn for a batch whose
   * every message was already tried and failed: one job is queued for
   * each webhook, and each would fail in turn (U15a, code review R1).
   */
  readonly retry?: boolean;
}

/** The turn after step 5: the batch without its consent messages. */
async function turnItself(
  app: Database,
  model: TurnModel,
  at: TurnAt,
  clock: (() => Date) | undefined,
  prior: {
    /** Whether the whole batch held an emergency phrase; looked for here when not given. */
    readonly emergency?: boolean;
    readonly noted?: (changes: readonly ConsentChange[]) => void;
    /** The batch the turn began with, when step 5 took some of it. */
    readonly batch?: readonly string[];
  },
): Promise<TurnOutcome> {
  const { tenantId, conversationId, token, sessionId } = at;
  // When the turn began: read first, before anything is asked of the database.
  const turnStartedAt = clock?.() ?? new Date();
  const now = clock === undefined ? undefined : turnStartedAt;
  const handled = at.messages.map((message) => message.id);
  /** The model's flag about the business's messages, once its answer is read; applied where the turn stores something. */
  let consentFlag: "stop" | "resume" | undefined;
  const end = (reply?: string, made?: Parameters<typeof finishTurn>[7]) =>
    finishTurn(
      app,
      tenantId,
      conversationId,
      { token, sessionId },
      handled,
      reply,
      now,
      made === undefined || consentFlag === undefined || model.texts === undefined
        ? made
        : {
            ...made,
            consent: {
              flag: consentFlag,
              tell: consentTeller(model.texts),
              done: (result) => {
                if (result.changes.length > 0) {
                  prior.noted?.(result.changes);
                }
              },
            },
          },
    );
  const turnId = randomUUID();
  // Without the fixed texts (a test of an earlier unit) nothing can be told, and nothing is handed over.
  const tell = model.texts === undefined ? undefined : handoverTeller(model.texts);
  /** Hands the session over: there is no reply, and the telling is stored with the turn's end. */
  const handOver = async (
    reasons: readonly HandoverReason[],
    with_: { checks?: ReplyChecksRecord; answerIsAutomated?: boolean; keepReplies?: boolean } = {},
  ): Promise<TurnOutcome> => {
    let made: readonly string[] | undefined;
    const ended = await end(undefined, {
      turnId,
      language: LANGUAGE_UNKNOWN,
      ...(with_.checks === undefined ? {} : { checks: with_.checks }),
      handover: {
        reasons,
        tell: tell as HandoverTell,
        answerIsAutomated: with_.answerIsAutomated === true,
        ...(with_.keepReplies === true ? { keepReplies: true } : {}),
        done: (result) => {
          made = result.reasons;
        },
      },
    });
    return { kind: "ended", end: ended, ...(made === undefined ? {} : { handedOver: made }) };
  };
  /**
   * The turn failed at the provider, or the service is degraded and no
   * call was made: the batch is left for the next try (US-C15, 2 and 7).
   * Undefined when the service turned out not to be degraded any more:
   * nothing was stored, and the turn is to call.
   */
  const leaveWaiting = async (
    code: string,
    degraded: boolean,
  ): Promise<TurnOutcome | undefined> => {
    const texts = model.texts as FixedTextSet;
    const failed = await failTurn(app, tenantId, conversationId, { token, sessionId }, handled, {
      fallback: (given) => {
        const picked = texts.pick(given.preferred, given.tenantDefault);
        return {
          body: picked.texts.fallback,
          buttons: [{ payload: coreButton("person"), title: picked.buttons.person }],
        };
      },
      retryInMs:
        PROVIDER_RETRY_AFTER_MS +
        (model.providerRetry?.jitterMs?.() ?? Math.random() * PROVIDER_RETRY_JITTER_MS),
      ...(degraded ? { degraded: true } : {}),
      ...(now === undefined ? {} : { now }),
    });
    if (failed.kind === "recovered") {
      return undefined;
    }
    if (failed.kind === "lost-lease") {
      return { kind: "lost-lease" };
    }
    return {
      kind: "provider-failed",
      code,
      called: !degraded,
      end: failed.kind === "already-handed-over" ? "handed-over" : failed.kind,
      told: failed.kind === "waiting" && failed.told,
    };
  };
  try {
    // A tap on the person button (order of checks, step 11).
    const tapped =
      tell !== undefined &&
      at.messages.some(
        (message) => message.kind === "button" && message.buttonPayload === coreButton("person"),
      );
    if (tell !== undefined) {
      // Step 4a, before anything else: an emergency phrase in what the
      // customer wrote. The texts of the batch are read as one, in their
      // order. On a match the turn ends here, and the model is not called.
      const texts = at.messages.flatMap((message) =>
        message.kind === "text" && typeof message.body === "string" ? [message.body] : [],
      );
      if (prior.emergency ?? findEmergency(texts) !== undefined) {
        const raised = await raiseEmergency(
          app,
          tenantId,
          conversationId,
          { token, sessionId },
          handled,
          { tapped, tell, ...(now === undefined ? {} : { now }) },
        );
        if (raised === "lost-lease") {
          return { kind: "lost-lease" };
        }
        if (raised === "session-over") {
          return { kind: "ended", end: "session-over" };
        }
        // Reported when something happened: the session became handed
        // over, or the text was stored. A phrase again within the hour
        // adds nothing and is not reported as a handover.
        return raised.made === "added" && raised.told === null
          ? { kind: "ended", end: "stored" }
          : { kind: "ended", end: "stored", handedOver: raised.reasons };
      }
    }
    if (tell !== undefined) {
      // Step 10: a session that is handed over is not answered by the assistant.
      const joined = await joinHandover(
        app,
        tenantId,
        conversationId,
        { token, sessionId },
        handled,
        { tapped, tell, ...(now === undefined ? {} : { now }) },
      );
      if (joined === "lost-lease") {
        return { kind: "lost-lease" };
      }
      if (joined === "handed-over") {
        return { kind: "no-reply", code: "handed-over", end: "stored" };
      }
    }
    const hasText = at.messages.some(
      (message) =>
        message.kind === "text" && typeof message.body === "string" && message.body !== "",
    );
    const unreadable = at.messages.some((message) => UNREADABLE_KINDS.includes(message.kind));
    const says = hasText || tapped || unreadable;
    // Asked once: steps 8 and 9 both turn on it.
    // Not answering: a required setting is missing, or the tenant's channel
    // credentials are not verified (design note m4-u9, D7 and K21): there
    // would be nothing to send a reply with, so no model is called for one.
    let silent = !isAnswering(await answering(app, tenantId));
    if (says && silent) {
      // Step 8: the customer said something to a tenant that is not
      // answering. The batch is marked, and the assistant does not come
      // back to it (US-C1, 7). The settings are read again where it is marked.
      const said = at.messages
        .filter(
          (message) =>
            (message.kind === "text" && typeof message.body === "string" && message.body !== "") ||
            UNREADABLE_KINDS.includes(message.kind) ||
            (message.kind === "button" && message.buttonPayload === coreButton("person")),
        )
        .map((message) => message.id);
      const marked = await markNotAnswering(
        app,
        tenantId,
        conversationId,
        { token },
        handled,
        said,
        now,
      );
      if (marked === "lost-lease") {
        return { kind: "lost-lease" };
      }
      if (marked === "marked") {
        // A tap on the person button is dropped with the rest: no handover is made.
        return { kind: "not-answering", person: tapped };
      }
      // The settings were completed meanwhile: the batch is answered.
      silent = false;
    }
    const noticeTexts = model.texts;
    // Not for a tenant that is not answering, whatever the batch holds: it sends nothing.
    if (noticeTexts !== undefined && !silent) {
      // Step 9: one sender's rate limit. Paused, or the batch that crosses
      // the limit: no model, no reply but the notice, no handover.
      const limited = await applyRateLimit(
        app,
        tenantId,
        conversationId,
        { token, sessionId },
        handled,
        {
          notice: (given) =>
            noticeTexts.pick(given.preferred, given.tenantDefault).texts["rate-notice"],
          batch: prior.batch ?? handled,
          starts: says,
          ...(now === undefined ? {} : { now }),
        },
      );
      switch (limited) {
        case "lost-lease":
          return { kind: "lost-lease" };
        case "session-over":
          return { kind: "ended", end: "session-over" };
        case "handed-over":
          return { kind: "no-reply", code: "handed-over", end: "stored" };
        case "paused":
          return { kind: "no-reply", code: "rate-paused", end: "stored" };
        case "pause-started":
          return { kind: "no-reply", code: "rate-pause-started", end: "stored" };
        default:
      }
    }
    if (!hasText && !tapped) {
      const texts = model.texts;
      if (tell !== undefined && texts !== undefined && unreadable) {
        // Step 13: the customer said something that is not read. The fixed
        // reply, with the person button; the third in a row hands over.
        const answered = await answerUnreadable(
          app,
          tenantId,
          conversationId,
          { token, sessionId },
          handled,
          {
            reply: (given) => {
              const picked = texts.pick(given.preferred, given.tenantDefault);
              return {
                body: picked.texts["unsupported-type"],
                buttons: [{ payload: coreButton("person"), title: picked.buttons.person }],
              };
            },
            tell,
            ...(now === undefined ? {} : { now }),
          },
        );
        switch (answered.kind) {
          case "lost-lease":
            return { kind: "lost-lease" };
          case "session-over":
            return { kind: "ended", end: "session-over" };
          case "already-handed-over":
            return { kind: "ended", end: "handed-over" };
          case "handed-over":
            return { kind: "ended", end: "stored", handedOver: answered.result.reasons };
          default:
            return { kind: "ended", end: "stored" };
        }
      }
      // Kinds that are ignored: only marked.
      return { kind: "no-reply", code: "no-text", end: await end() };
    }
    if (!hasText) {
      // The tap alone: handed over without the model.
      return handOver(["requested"]);
    }
    let degraded = false;
    let overdue = false;
    if (tell !== undefined) {
      const waited = await providerWait(app, tenantId, sessionId, now);
      ({ degraded, overdue } = waited);
      if (!waited.failed && waited.tried && at.retry !== true && !tapped) {
        // Tried already, and the retry is queued: it answers this batch.
        await abandonTurn(app, tenantId, conversationId, token);
        return { kind: "awaits-retry" };
      }
      if (waited.failed) {
        // A turn of this session failed at the provider, and its oldest
        // message has waited fifteen minutes (US-C15, 4): no further call.
        // Before the pack is looked up, so nothing but the database is needed.
        return handOver([...(tapped ? (["requested"] as const) : []), "provider-failure"]);
      }
      // The model is about to be called: the turn cap and the daily token
      // budget (US-C6, 4). Both are read from the record every call left.
      const used = await modelUse(app, tenantId, sessionId, {
        tokens: model.dailyTokenBudget !== undefined,
        ...(now === undefined ? {} : { now }),
      });
      const limit =
        used.turns >= TURN_CAP
          ? "turn-cap"
          : model.dailyTokenBudget !== undefined && used.tokensToday >= model.dailyTokenBudget
            ? "token-budget"
            : undefined;
      if (limit !== undefined) {
        // No other answer will be made: one that still waits is sent first.
        const handed = await handOver([...(tapped ? (["requested"] as const) : []), "limit"], {
          keepReplies: true,
        });
        return handed.kind === "ended" && handed.end === "stored" ? { ...handed, limit } : handed;
      }
    }
    if (degraded) {
      // Step 14: the service is degraded, and no call is made. A tap is
      // handed over; a batch that has waited fifteen minutes too; any
      // other is left for the next try, as a failed turn is.
      if (tapped) {
        return handOver(["requested"]);
      }
      if (overdue) {
        return handOver(["provider-failure"]);
      }
      const left = await leaveWaiting("degraded", true);
      if (left !== undefined) {
        return left;
      }
      // The service is `normal` again: the turn calls.
    }
    const pack = packNamed(model.packs, await packOf(app, tenantId));
    if (pack === undefined) {
      throw failure("unknown-pack");
    }
    const fragment = Object.hasOwn(model.fragments, pack.name)
      ? model.fragments[pack.name]
      : undefined;
    if (pack.promptFragment !== undefined && fragment === undefined) {
      throw failure("unknown-pack");
    }
    const tools = model.tools ?? {};
    const system = assemblePrompt(model.prompt, fragment, model.canary);
    const profile = await loadBusinessProfile(app, tenantId);
    const request = buildRequest({
      system,
      profile,
      history: await sessionHistory(app, tenantId, sessionId),
      batch: at.messages,
      tools: Object.values(tools).map((tool) => tool.offer),
    });
    if (request === undefined) {
      return { kind: "no-reply", code: "no-text", end: await end() };
    }
    const place = { tenantId, sessionId, turnId, turnStartedAt };
    const messages = [...request.messages];
    // The further tries this turn has for a call the provider failed
    // (US-C15, 1): for the turn, not for each call.
    const waits = [...(model.providerRetry?.waitsMs ?? PROVIDER_RETRY_WAITS_MS)];
    for (let round = 0; ; round += 1) {
      if (!(await renewTurn(app, tenantId, conversationId, token, clock?.()))) {
        return { kind: "lost-lease" };
      }
      // Outside any transaction: the trace is stored on a connection of its own.
      let result = await model.client.generate({ ...request, messages }, place);
      const texts = model.texts;
      while (result.kind === "timeout" || result.kind === "provider-error") {
        const code = result.kind === "timeout" ? "timeout" : result.code;
        if (tapped) {
          // The tap needs no model: the customer is handed over now, not
          // when the provider is back. The text beside it goes unread.
          const handed = await handOver(["requested"]);
          return handed.kind === "ended" ? { ...handed, providerFailed: code } : handed;
        }
        if (tell === undefined || texts === undefined) {
          // No fixed texts (a test of an earlier unit): nothing can be told.
          throw failure(`model-${result.kind}`);
        }
        const wait = PROVIDER_CODES_NOT_RETRIED.includes(code) ? undefined : waits.shift();
        if (wait !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          if (!(await renewTurn(app, tenantId, conversationId, token, clock?.()))) {
            return { kind: "lost-lease" };
          }
          result = await model.client.generate({ ...request, messages }, place);
          continue;
        }
        // The turn failed. The same request would fail the same way, or
        // the fifteen minutes are over: handed over. Otherwise the
        // session waits for the next try.
        if (
          PROVIDER_CODES_FINAL.includes(code) ||
          (await providerWait(app, tenantId, sessionId, now)).overdue
        ) {
          const handed = await handOver(["provider-failure"]);
          return handed.kind === "ended" ? { ...handed, providerFailed: code } : handed;
        }
        return (await leaveWaiting(code, false)) as TurnOutcome;
      }
      /**
       * The answer failed a check: it is not sent, and the fallback is the
       * turn's reply (US-C4, 10). `before` is a fixed text that goes first.
       */
      const fallBack = async (
        checks: ReplyChecksRecord,
        blocked: string,
        before?: FixedTextName,
      ): Promise<TurnOutcome> => {
        if (texts === undefined) {
          // No fixed texts were given (a test): nothing is sent at all.
          return { kind: "no-reply", code: "reply-blocked", end: await end() };
        }
        const lead = (given: DisclosureFor): string => {
          const picked = texts.pick(given.preferred, given.tenantDefault).texts;
          return composeMessage([before === undefined ? null : picked[before], picked.fallback]);
        };
        // The fallback carries the person button, in the language of its text.
        const buttons = (given: DisclosureFor) => [
          {
            payload: coreButton("person"),
            title: texts.pick(given.preferred, given.tenantDefault).buttons.person,
          },
        ];
        return {
          kind: "ended",
          end: await end("", {
            turnId,
            language: LANGUAGE_UNKNOWN,
            lead,
            fallback: true,
            checks,
            buttons,
          }),
          blocked,
        };
      };
      if (result.kind === "invalid-output" && tapped) {
        // The tap hands over whatever the model answered to the text beside it.
        return handOver(["requested"], {
          checks: { outcome: "handed-over", o1: "invalid-output" },
        });
      }
      if (result.kind === "invalid-output") {
        // O1. Not tried again: the same request would likely get the same answer.
        return fallBack({ outcome: "blocked", o1: "invalid-output" }, "schema-invalid-output");
      }
      const { reply, toolCalls, language, flags, claims } = result.output;
      if (toolCalls.length === 0) {
        const { answerIsAutomated, handover, consent } = readFlags(flags);
        // F8 is the database's to decide, where the flag is applied.
        consentFlag = consent;
        const reasons: HandoverReason[] = [
          ...(tapped ? (["requested"] as const) : []),
          ...handover.filter((reason) => !(tapped && reason === "requested")),
        ];
        if (reasons.length > 0 && tell !== undefined) {
          // O2: the model's reply is discarded, unchecked, for the fixed
          // text of the event. No other answer is attempted (US-C11, 4).
          return handOver(reasons, {
            checks: { outcome: "handed-over", o1: "passed" },
            answerIsAutomated,
          });
        }
        // The customer asked whether a person is replying, and the model
        // wrote nothing else: the fixed answer alone. Not a failed reply.
        if (answerIsAutomated && reply.trim() === "" && texts !== undefined) {
          const lead = (given: DisclosureFor): string =>
            texts.pick(given.preferred, given.tenantDefault).texts["automated-assistant"];
          // There is no reply to check: the record says only that the answer matched the schema.
          const checks: ReplyChecksRecord = { outcome: "passed", o1: "passed" };
          return { kind: "ended", end: await end("", { turnId, language, lead, checks }) };
        }
        // The checks. Building what they are given is inside the guard: a
        // reply is never sent unchecked because the checker broke.
        let checked: ReturnType<typeof checkReply> | undefined;
        try {
          checked = checkReply({
            reply,
            claims,
            profile,
            batch: givenTexts(at.messages),
            canary: model.canary,
            instructions: system.instructions,
            today: todayIn(profile.timeZone, turnStartedAt),
          });
        } catch {
          checked = undefined;
        }
        const before = answerIsAutomated ? "automated-assistant" : undefined;
        if (checked === undefined) {
          // F9: the leak check did not run, so the flag is not acted on.
          consentFlag = undefined;
          return fallBack({ outcome: "error", o1: "passed" }, "check-error", before);
        }
        const code = (check: ReplyCheck): string => {
          const outcome = checked.checks[check];
          return outcome.passed ? "passed" : outcome.code;
        };
        const checks: ReplyChecksRecord = {
          outcome: checked.passed ? "passed" : "blocked",
          o1: "passed",
          o7: code("O7"),
          o6: code("O6"),
          o3: code("O3"),
          o5: code("O5"),
        };
        if (!checked.checks.O6.passed) {
          // F9: an answer that carries the prompt's mark is not acted on.
          consentFlag = undefined;
        }
        if (checked.failed !== undefined) {
          return fallBack(
            checks,
            `${CHECK_NAMES[checked.failed.check]}-${checked.failed.code}`,
            before,
          );
        }
        // The reply passed. The fixed answer to "am I talking to a person?"
        // goes before it (US-C5, 3).
        const lead =
          texts !== undefined && answerIsAutomated
            ? (given: DisclosureFor) =>
                texts.pick(given.preferred, given.tenantDefault).texts["automated-assistant"]
            : undefined;
        return {
          kind: "ended",
          end: await end(
            reply,
            lead === undefined ? { turnId, language, checks } : { turnId, language, lead, checks },
          ),
        };
      }
      if (round >= TOOL_ROUNDS_MAX) {
        if (tapped) {
          // The tap hands over whatever the model did with the text beside it.
          return handOver(["requested"]);
        }
        return { kind: "no-reply", code: "tool-rounds", end: await end() };
      }
      messages.push({ role: "tool-calls", toolCalls });
      for (const call of toolCalls) {
        const tool = Object.hasOwn(tools, call.name) ? tools[call.name] : undefined;
        const ran = await runTool(
          app,
          tenantId,
          { conversationId, token, sessionId, turnId, tool: call.name, arguments: call.arguments },
          (tx) =>
            tool === undefined
              ? Promise.reject(new Error("no such tool"))
              : tool.run(tx, call.arguments),
        );
        if (ran.kind === "lost-lease") {
          return { kind: "lost-lease" };
        }
        messages.push({
          role: "tool-result",
          toolCallId: call.id,
          text: JSON.stringify(ran.outcome === "done" ? ran.result : { error: ran.outcome }),
        });
      }
    }
  } catch (error) {
    // Nothing was stored. Free the conversation, so that the retry need not wait for the lease to run out.
    await abandonTurn(app, tenantId, conversationId, token).catch(() => undefined);
    throw error;
  }
}
