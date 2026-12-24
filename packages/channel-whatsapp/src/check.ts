// Asking the channel whether credentials work for a number (M4 unit U9;
// design note docs/design/notes/m4-u9-channel-credentials.md, rules K6 to
// K8, and its section 2 for what was read and what is assumed). One GET
// of the number by its identifier. Nothing is sent to anybody.

import {
  CHECK_REFUSED,
  type CredentialCheck,
  type SendFrom,
  TOKEN_REJECTED,
} from "@polyglot-sales-agent/channel";
import { answerOf, type SendOptions } from "./send.ts";

/** A check waits this long for the channel, whatever a send's limit is (K6; the agent's figure, decisions row 74). */
export const CHECK_TIMEOUT_MS = 5_000;

const rejected = (code: string): CredentialCheck => ({ result: "rejected", code });
const indeterminate = (code: string): CredentialCheck => ({ result: "indeterminate", code });

/**
 * K6 to K8. `ok` only for a 200 that names this number. `rejected` only
 * for a 401 (decisions row 74 (g)); and, with no call made, for a
 * number's identifier or a token that could not be sent at all
 * (`bad-sender`, `bad-credentials`). Everything else is `indeterminate`:
 * no answer in time, a connection that fails, a redirect (never
 * followed), 408, 429, a 5xx, a 200 that is not what was asked for, and
 * any other 4xx, with the code `CHECK_REFUSED`: the channel is known to
 * answer passing faults that way, and a healthy tenant must not be
 * unverified by one. The body of such an answer is not read, so an
 * error code 190 under a 400 is not seen here; a send sees it (K9). Never throws; no code or error
 * holds the token or anything the channel wrote.
 */
export async function checkCredentials(
  options: Pick<SendOptions, "baseUrl" | "apiVersion" | "fetch">,
  from: SendFrom,
): Promise<CredentialCheck> {
  // Digits only: anything else could change the path the token is sent to.
  if (!/^[0-9]{1,32}$/.test(from.receivingNumberId)) {
    return rejected("bad-sender");
  }
  // A token with a space or a line break cannot be put in a header.
  if (!/^[\x21-\x7e]+$/.test(from.accessToken)) {
    return rejected("bad-credentials");
  }
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(
      `${options.baseUrl}/${options.apiVersion}/${from.receivingNumberId}?fields=id`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${from.accessToken}` },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        // Never followed: the token must not travel to another address.
        redirect: "manual",
      },
    );
  } catch (error) {
    // Only the kind of failure: an error's text can hold the address and its token.
    const name = error instanceof Error ? error.name : "";
    return indeterminate(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network");
  }
  const { status } = response;
  if (status === 200) {
    const id = ((await answerOf(response)) as { id?: unknown } | undefined)?.id;
    return id === from.receivingNumberId ? { result: "ok" } : indeterminate("bad-response");
  }
  // The answer's body is not needed for any other status, and is not read.
  await response.body?.cancel().catch(() => undefined);
  if (status === 401) {
    return rejected(TOKEN_REJECTED);
  }
  if (status === 429) {
    return indeterminate("rate-limited");
  }
  if (status >= 400 && status < 500 && status !== 408) {
    return indeterminate(CHECK_REFUSED);
  }
  if (status >= 300 && status < 400) {
    return indeterminate("redirected");
  }
  if (status >= 500 || status === 408) {
    return indeterminate("server-error");
  }
  // Another 2xx, or a 1xx that reached here: not the answer that was asked for.
  return indeterminate("bad-response");
}
