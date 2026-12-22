import type { Channel } from "@polyglot-sales-agent/channel";
import { singleHeader } from "@polyglot-sales-agent/channel";
import { checkCredentials } from "./check.ts";
import { parseWebhook } from "./parse.ts";
import { type SendOptions, sendButtons, sendText, WHATSAPP_LIMITS } from "./send.ts";
import { SIGNATURE_HEADER, verifySignature } from "./signature.ts";

export { CHECK_TIMEOUT_MS, checkCredentials } from "./check.ts";
export { parseWebhook } from "./parse.ts";
export {
  DEFAULT_SEND_TIMEOUT_MS,
  type SendOptions,
  sendButtons,
  sendText,
  WHATSAPP_LIMITS,
} from "./send.ts";
export { registrationChallenge, SIGNATURE_HEADER, sign, verifySignature } from "./signature.ts";

export interface WhatsAppOptions extends SendOptions {
  /** The app secret that signs webhooks; the old one too while it is being replaced. */
  readonly appSecrets: readonly string[];
}

/**
 * Meta says a webhook payload can be up to 3 MB (read 2026-11-18). This is
 * 3 MiB, which is a little more.
 */
export const MAX_WEBHOOK_BYTES = 3 * 1024 * 1024;

export function createWhatsAppChannel(options: WhatsAppOptions): Channel {
  if (!options.appSecrets.some((secret) => secret !== "")) {
    throw new Error("channel-whatsapp: an app secret is required");
  }
  // Settings that would otherwise fail on every send, where they would look like an outage.
  let base: URL | undefined;
  try {
    base = new URL(options.baseUrl);
  } catch {
    base = undefined;
  }
  // Exactly a scheme and a host: no path, query, credentials or stray spaces.
  if (base === undefined || !/^https?:$/.test(base.protocol) || options.baseUrl !== base.origin) {
    throw new Error(
      "channel-whatsapp: the base address must be an http or https origin, such as https://graph.facebook.com",
    );
  }
  if (!/^v[0-9]{1,3}\.[0-9]{1,2}$/.test(options.apiVersion)) {
    throw new Error("channel-whatsapp: the API version must look like v27.0");
  }
  if (
    !(Number.isInteger(options.timeoutMs) && options.timeoutMs >= 1 && options.timeoutMs <= 120_000)
  ) {
    throw new Error(
      "channel-whatsapp: the timeout must be a whole number of milliseconds, at most 120000",
    );
  }
  return {
    name: "whatsapp",
    maxWebhookBytes: MAX_WEBHOOK_BYTES,
    verifyWebhook: (rawBody, headers) =>
      verifySignature(rawBody, singleHeader(headers, SIGNATURE_HEADER), options.appSecrets),
    parseWebhook,
    limits: WHATSAPP_LIMITS,
    sendText: (from, to, body) => sendText(options, from, to, body),
    sendButtons: (from, to, body, buttons) => sendButtons(options, from, to, body, buttons),
    checkCredentials: (from) => checkCredentials(options, from),
  };
}
