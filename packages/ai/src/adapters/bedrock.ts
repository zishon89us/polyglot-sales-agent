// The adapter for Amazon Bedrock (ADR 0010, amendment; M3 unit U14). The
// only file that imports the provider's library (ADR 0005).
//
// One attempt, no retry of its own. It logs nothing. It turns what the
// service answers into what the client checks, and what the service
// refuses into one of the client's failure codes, never the service's
// message: that can repeat what was sent.
//
// WHAT THIS WAS WRITTEN FROM. AWS's pages as read on 2026-11-29, listed
// with their addresses in ADR 0010, and the types of the library at the
// version in package.json. **No call was made to the service:** there are
// no credentials before U17. What the service really answers is not known
// to this code's author.

import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandInput,
  type ConverseCommandOutput,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";
import { LANGUAGE_UNKNOWN, MODEL_FLAGS } from "@polyglot-sales-agent/core";
import type {
  AdapterAnswer,
  Health,
  LlmAdapter,
  LlmMessage,
  LlmRequest,
  ProviderErrorCode,
} from "../types.ts";

export interface BedrockSettings {
  /** The AWS region the calls go to, for example `us-east-1`. */
  readonly region: string;
  /**
   * The model, or the inference profile, as the service names it: for
   * example `us.` and a model's identifier for a profile that keeps
   * processing in the United States. A setting: no model is chosen
   * (ADR 0010).
   */
  readonly modelId: string;
}

/** The one call the adapter makes, so that a test can answer it with what a page says the service answers. */
export type ConverseCall = (
  input: ConverseCommandInput,
  signal: AbortSignal,
) => Promise<ConverseCommandOutput>;

/**
 * The answer's structure, as the service is asked to hold the model to it
 * (`outputConfig.textFormat`). It is the same for every tenant and every
 * request, so the service compiles it once: its page says a new one can
 * take up to about 90 seconds on first use and is kept for 24 hours.
 *
 * Every object closes itself and every property is required, as the
 * service's page asks. A tool call's arguments are free in form, which
 * such a structure cannot say: they are asked for as JSON in a string,
 * and read back below.
 */
export const BEDROCK_ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "claims", "flags", "toolCalls", "language"],
  properties: {
    reply: { type: "string" },
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "item", "value"],
        properties: {
          kind: { type: "string" },
          item: { type: "string" },
          value: { type: "string" },
        },
      },
    },
    flags: { type: "array", items: { type: "string", enum: [...MODEL_FLAGS] } },
    toolCalls: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "argumentsJson"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          argumentsJson: { type: "string" },
        },
      },
    },
    language: { type: "string" },
  },
} as const;

/**
 * The line before a tool's result, with the call's identifier. The
 * identifier was chosen by a model, so it is written as a JSON string: a
 * line break in it cannot begin a line of its own outside the marks. The
 * result's own text is already marked as data.
 */
const toolResult = (id: string, text: string): string =>
  `Result of tool call ${JSON.stringify(id)}:\n${text}`;

/** One of this project's messages as the service's: its role there, and its text. */
function converse(message: LlmMessage): { role: "user" | "assistant"; text: string } {
  switch (message.role) {
    case "assistant":
      return { role: "assistant", text: message.text };
    case "tool-calls":
      // What an earlier answer of this turn asked for, in the answer's own structure.
      return {
        role: "assistant",
        text: JSON.stringify({
          reply: "",
          claims: [],
          flags: [],
          toolCalls: message.toolCalls.map((call) => ({
            id: call.id,
            name: call.name,
            argumentsJson: JSON.stringify(call.arguments),
          })),
          language: LANGUAGE_UNKNOWN,
        }),
      };
    case "tool-result":
      return { role: "user", text: toolResult(message.toolCallId, message.text) };
    default:
      // `data` and `customer`: what the model is given to read.
      return { role: "user", text: message.text };
  }
}

/**
 * The request as the service takes it. Messages that follow one another
 * with one role are made one message of several texts. The tools on offer
 * are told in a second part of the system text: the service's own tool
 * calling is not used, because the answer carries its tool calls in the
 * structure every provider is held to.
 */
export function converseInput(request: LlmRequest, modelId: string): ConverseCommandInput {
  const messages: Message[] = [];
  for (const message of request.messages) {
    const { role, text } = converse(message);
    const last = messages.at(-1);
    if (last !== undefined && last.role === role) {
      last.content?.push({ text });
    } else {
      messages.push({ role, content: [{ text }] });
    }
  }
  return {
    modelId,
    system: [
      { text: request.system },
      ...(request.tools.length === 0
        ? []
        : [
            {
              text: `The tools you may ask for, in "toolCalls". For each, "argumentsJson" is a JSON object that fits its "argumentsSchema", written as a string.\n${JSON.stringify(
                request.tools,
              )}`,
            },
          ]),
    ],
    messages,
    inferenceConfig: { maxTokens: request.maxOutputTokens },
    outputConfig: {
      textFormat: {
        type: "json_schema",
        structure: {
          jsonSchema: { name: "answer", schema: JSON.stringify(BEDROCK_ANSWER_SCHEMA) },
        },
      },
    },
  };
}

/** The answer's text read as JSON, with each tool call's arguments read from their string. Undefined when it is not JSON. */
function parsed(text: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  const answer = value as Record<string, unknown>;
  if (!Array.isArray(answer["toolCalls"])) {
    return value;
  }
  return {
    ...answer,
    toolCalls: answer["toolCalls"].map((call: unknown) => {
      if (typeof call !== "object" || call === null || Array.isArray(call)) {
        return call;
      }
      const { argumentsJson, ...rest } = call as Record<string, unknown>;
      let read: unknown = argumentsJson;
      if (typeof argumentsJson === "string") {
        try {
          read = JSON.parse(argumentsJson);
        } catch {
          // Left as the string it is: the client refuses arguments that are not an object.
        }
      }
      return { ...rest, arguments: read };
    }),
  };
}

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** What the service answered, as the client checks it. */
export function converseAnswer(output: ConverseCommandOutput, modelId: string): AdapterAnswer {
  const usage = output.usage;
  if (usage === undefined || !count(usage.inputTokens) || !count(usage.outputTokens)) {
    // An answer that cannot be accounted for is not taken.
    return { kind: "provider-error", code: "other" };
  }
  const counted = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  const text = (output.output?.message?.content ?? []).map((block) => block.text ?? "").join("");
  switch (output.stopReason) {
    case "end_turn":
    case "stop_sequence":
      return {
        kind: "answer",
        value: parsed(text),
        truncated: false,
        usage: counted,
        model: modelId,
      };
    case "max_tokens":
      // The service's page: at the limit the text is cut, structure or no structure.
      return { kind: "answer", value: undefined, truncated: true, usage: counted, model: modelId };
    case "malformed_model_output":
    case "malformed_tool_use":
    case "tool_use":
      // An answer, and not one in the structure: no tool of the service's was offered.
      return { kind: "answer", value: undefined, truncated: false, usage: counted, model: modelId };
    case "content_filtered":
    case "guardrail_intervened":
      return { kind: "provider-error", code: "refused" };
    case "model_context_window_exceeded":
      return { kind: "provider-error", code: "bad-request" };
    default:
      return { kind: "provider-error", code: "other" };
  }
}

/** The service's errors by name (its page for Converse, and the library's classes), as the client's codes. */
const BY_NAME: Readonly<Record<string, ProviderErrorCode>> = {
  ThrottlingException: "rate-limited",
  ServiceQuotaExceededException: "rate-limited",
  ModelNotReadyException: "unavailable",
  ModelTimeoutException: "unavailable",
  ModelErrorException: "unavailable",
  InternalServerException: "unavailable",
  ServiceUnavailableException: "unavailable",
  ValidationException: "bad-request",
  ResourceNotFoundException: "bad-request",
  ConflictException: "bad-request",
  AccessDeniedException: "not-authorised",
  // No credentials, or ones the service does not take.
  CredentialsProviderError: "not-authorised",
  UnrecognizedClientException: "not-authorised",
  InvalidSignatureException: "not-authorised",
  ExpiredTokenException: "not-authorised",
  // The network.
  TimeoutError: "unavailable",
};
const NETWORK = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/**
 * A thing thrown by the call, as one of the client's codes. Read by its
 * name, its code and where the service puts the fault: never its message.
 */
export function converseFailure(thrown: unknown): ProviderErrorCode {
  if (typeof thrown !== "object" || thrown === null) {
    return "other";
  }
  const error = thrown as { name?: unknown; code?: unknown; $fault?: unknown };
  if (typeof error.name === "string" && Object.hasOwn(BY_NAME, error.name)) {
    return BY_NAME[error.name] as ProviderErrorCode;
  }
  if (typeof error.code === "string" && NETWORK.has(error.code)) {
    return "unavailable";
  }
  const status = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata?.httpStatusCode;
  if (status === 401 || status === 403) {
    return "not-authorised";
  }
  if (error.$fault === "server") {
    return "unavailable";
  }
  if (error.$fault === "client") {
    return "bad-request";
  }
  return "other";
}

/** The library's client as this adapter sets it: one attempt, since the library would otherwise try again by itself. Retries are the caller's (U15). */
export function bedrockClient(region: string): BedrockRuntimeClient {
  return new BedrockRuntimeClient({ region, maxAttempts: 1 });
}

/**
 * The call as the library makes it. The caller's signal ends it: that is
 * what stops a call, and its cost, when the client's time runs out.
 */
export function converseWith(client: Pick<BedrockRuntimeClient, "send">): ConverseCall {
  return (input, signal) => client.send(new ConverseCommand(input), { abortSignal: signal });
}

/**
 * An adapter for Amazon Bedrock's Converse. Credentials are the library's
 * to find, in the ways AWS documents (the environment, a role); none is a
 * setting of this product.
 */
export function bedrockAdapter(settings: BedrockSettings, call?: ConverseCall): LlmAdapter {
  // The settings are the caller's to check (the worker's settings reader does).
  const send = call ?? converseWith(bedrockClient(settings.region));
  return {
    async generate(request: LlmRequest, signal: AbortSignal): Promise<AdapterAnswer> {
      const input = converseInput(request, settings.modelId);
      // Three shapes of which the pages read do not say what the service
      // does, and which a turn never makes: no message, a first message
      // that is not the user's, and a text that is empty. Not sent.
      const texts = [
        ...(input.system ?? []),
        ...(input.messages ?? []).flatMap((m) => m.content ?? []),
      ];
      if (
        input.messages?.[0]?.role !== "user" ||
        texts.some((block) => typeof block.text !== "string" || block.text === "")
      ) {
        return { kind: "provider-error", code: "bad-request" };
      }
      let output: ConverseCommandOutput;
      try {
        output = await send(input, signal);
      } catch (thrown) {
        return { kind: "provider-error", code: converseFailure(thrown) };
      }
      try {
        return converseAnswer(output, settings.modelId);
      } catch {
        // An answer in no shape the pages describe: the provider's failing, not a fault here.
        return { kind: "provider-error", code: "other" };
      }
    },
    /**
     * The smallest call there is: one word in, at most one token out, no
     * structure. It is a call, and is paid for as one. The service has no
     * free way to ask whether a model answers.
     */
    async health(signal: AbortSignal): Promise<Health> {
      try {
        await send(
          {
            modelId: settings.modelId,
            messages: [{ role: "user", content: [{ text: "ping" }] }],
            inferenceConfig: { maxTokens: 1 },
          },
          signal,
        );
        return { ok: true };
      } catch {
        return { ok: false, failure: signal.aborted ? "timeout" : "provider-error" };
      }
    },
  };
}
