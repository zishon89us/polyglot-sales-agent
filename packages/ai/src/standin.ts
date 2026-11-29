// A stand-in for the model, for development and the end-to-end test (M3
// unit U7; design note docs/design/notes/m3-u7-turn.md, section 2). It
// calls nothing. It answers with the customer's own texts after the word
// "Echo:", as M2's echo did, in the structure a model must answer in.
//
// It must never answer a customer: the worker refuses to start with it in
// production.

import { LANGUAGE_UNKNOWN } from "@polyglot-sales-agent/core";
import type { AdapterAnswer, Health, LlmAdapter, LlmRequest } from "./types.ts";

export const STAND_IN_ECHO = "stand-in-echo";
/** The longest reply it makes: under what the client accepts, whatever it is given. */
export const STAND_IN_REPLY_MAX = 1_000;

/** The text between a mark's two lines, or the text itself if it is not marked. */
function unmarked(text: string): string {
  const found = /^\[\[data:([0-9a-f]{32})\]\]\n([\s\S]*)\n\[\[end:\1\]\]$/.exec(text);
  return found?.[2] ?? text;
}

/**
 * What it answers to a request: the customer's texts at the request's end,
 * after the last message that is not a customer's. A turn's request ends
 * with the batch, after the facts of the turn.
 */
export function standInReply(request: LlmRequest): string {
  const texts = latestTexts(request);
  // A tab, a carriage return and the like become spaces: the client takes
  // no control character but a line break, and a reply it refuses would
  // leave the customer with nothing.
  const echo = `Echo: ${texts.join("\n")}`
    .replace(/(?!\n)\p{Cc}/gu, " ")
    // Half of a surrogate pair is not text either.
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
  return [...echo].slice(0, STAND_IN_REPLY_MAX).join("");
}

export function standInEcho(): LlmAdapter {
  return {
    async generate(request: LlmRequest): Promise<AdapterAnswer> {
      return {
        kind: "answer",
        value: {
          reply: standInReply(request),
          claims: [],
          flags: [],
          toolCalls: [],
          language: LANGUAGE_UNKNOWN,
        },
        truncated: false,
        // It counts nothing, so a call through it has no cost.
        usage: { inputTokens: 0, outputTokens: 0 },
        model: STAND_IN_ECHO,
      };
    },
    async health(): Promise<Health> {
      return { ok: true };
    },
  };
}

// A second stand-in, for the end-to-end test of a grounded answer (M3
// unit U18): it answers from a script, a list of rules read from a
// file. It calls nothing either, and is refused in production with the
// echo. A message no rule fits is echoed, so everything the echo's
// tests show holds under it too.

export const STAND_IN_SCRIPT = "stand-in-script";
/** The most rules a script may hold, and the longest text one may look for. */
export const STAND_IN_RULES_MAX = 50;
export const STAND_IN_WHEN_MAX = 200;

/** One rule: a customer's message that holds `when`, whatever its case, is answered with the rest. */
export interface StandInRule {
  readonly when: string;
  readonly reply: string;
  /**
   * `item` may name what it is about, since a script cannot know the
   * identifiers a loaded profile got: `service:<name>` or
   * `policy:<title>`, looked up in the business's data of the request.
   */
  readonly claims: readonly {
    readonly kind: string;
    readonly item: string;
    readonly value: string;
  }[];
  readonly flags: readonly string[];
  readonly language: string;
}

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * Reads a script's file: a JSON list of rules, each exactly of the shape
 * above. Names what is wrong without repeating the file's text. The shape
 * only: a flag, a language or a kind of claim that the client does not
 * know, or a reply it would not take, is not refused here. Such an answer
 * fails the client's check when it is given, as a model's would, and the
 * customer gets the fallback.
 */
export function readStandInScript(
  text: string,
):
  | { readonly ok: true; readonly rules: StandInRule[] }
  | { readonly ok: false; readonly problem: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "is not JSON" };
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > STAND_IN_RULES_MAX) {
    return { ok: false, problem: `is not a list of 1 to ${STAND_IN_RULES_MAX} rules` };
  }
  const rules: StandInRule[] = [];
  for (const [index, one] of parsed.entries()) {
    const wrong = (what: string) => ({ ok: false as const, problem: `rule ${index + 1}: ${what}` });
    if (typeof one !== "object" || one === null || Array.isArray(one)) {
      return wrong("is not an object");
    }
    const rule = one as Record<string, unknown>;
    const unknown = Object.keys(rule).find(
      (key) => !["when", "reply", "claims", "flags", "language"].includes(key),
    );
    if (unknown !== undefined) {
      return wrong("has a field that is not known");
    }
    const when = rule["when"];
    if (!isText(when) || when.trim() === "" || [...when].length > STAND_IN_WHEN_MAX) {
      return wrong(`when is not a text of 1 to ${STAND_IN_WHEN_MAX} characters`);
    }
    if (!isText(rule["reply"])) {
      return wrong("reply is not a text");
    }
    const claims = rule["claims"] ?? [];
    if (
      !Array.isArray(claims) ||
      !claims.every(
        (claim) =>
          typeof claim === "object" &&
          claim !== null &&
          Object.keys(claim).sort().join() === "item,kind,value" &&
          Object.values(claim).every(isText),
      )
    ) {
      return wrong("claims is not a list of kind, item and value, each a text");
    }
    const flags = rule["flags"] ?? [];
    if (!Array.isArray(flags) || !flags.every(isText)) {
      return wrong("flags is not a list of texts");
    }
    const language = rule["language"] ?? LANGUAGE_UNKNOWN;
    if (!isText(language)) {
      return wrong("language is not a text");
    }
    rules.push({
      when,
      reply: rule["reply"],
      claims: claims as StandInRule["claims"],
      flags: flags as string[],
      language,
    });
  }
  return { ok: true, rules };
}

/** The customer's texts at the request's end, as the echo reads them. */
function latestTexts(request: LlmRequest): string[] {
  let from = 0;
  request.messages.forEach((message, index) => {
    if (message.role !== "customer") {
      from = index + 1;
    }
  });
  return request.messages
    .slice(from)
    .flatMap((message) => (message.role === "customer" ? [unmarked(message.text)] : []));
}

/** The identifier the request's business data gives a service's name or a policy's title; the item itself if it names neither. */
function itemOf(item: string, request: LlmRequest): string {
  const named = /^(service|policy):(.+)$/.exec(item);
  if (named === null) {
    return item;
  }
  for (const message of request.messages) {
    if (message.role !== "data") {
      continue;
    }
    try {
      const business = (
        JSON.parse(unmarked(message.text)) as { business?: Record<string, unknown> }
      ).business;
      const list = business?.[named[1] === "service" ? "services" : "policies"];
      const found = (Array.isArray(list) ? list : []).find(
        (one: Record<string, unknown> | null) =>
          one?.[named[1] === "service" ? "name" : "title"] === named[2],
      ) as { id?: unknown } | undefined;
      if (isText(found?.id)) {
        return found.id;
      }
    } catch {
      // Not the business's data: another message may be.
    }
  }
  return item;
}

/** What the script answers to a request: the first rule whose text the customer's latest messages hold, or the echo. */
export function standInAnswer(rules: readonly StandInRule[], request: LlmRequest): unknown {
  const said = latestTexts(request).join("\n").toLowerCase();
  const rule = rules.find((one) => said.includes(one.when.toLowerCase()));
  if (rule === undefined) {
    return {
      reply: standInReply(request),
      claims: [],
      flags: [],
      toolCalls: [],
      language: LANGUAGE_UNKNOWN,
    };
  }
  return {
    reply: rule.reply,
    claims: rule.claims.map((claim) => ({ ...claim, item: itemOf(claim.item, request) })),
    flags: rule.flags,
    toolCalls: [],
    language: rule.language,
  };
}

export function standInScript(rules: readonly StandInRule[]): LlmAdapter {
  return {
    async generate(request: LlmRequest): Promise<AdapterAnswer> {
      return {
        kind: "answer",
        value: standInAnswer(rules, request),
        truncated: false,
        usage: { inputTokens: 0, outputTokens: 0 },
        model: STAND_IN_SCRIPT,
      };
    },
    async health(): Promise<Health> {
      return { ok: true };
    },
  };
}
