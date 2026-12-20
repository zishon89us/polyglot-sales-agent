// The one way a browser's request reaches the API (design note m4-u6,
// section 3, rules F1 to F14). Every password and every session cookie
// passes through here; nothing of them is read, kept or logged.
//
// One request in is at most one request out: a request with a framing the
// dashboard would have to translate is refused (F2), the outgoing framing
// is written here and never left to the HTTP client's default for a
// method (F6), and no connection to the API is used twice (F10).

import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { type Environment, errorCode, type Log } from "@polyglot-sales-agent/core";
import type { DashboardConfig } from "./config.ts";
import { SECURITY_HEADER_NAMES, securityHeaders } from "./headers.ts";

/** F10: connections to the API at once, and requests that may wait for one. */
export interface ForwardLimits {
  readonly atOnce: number;
  readonly waiting: number;
  /** F11: how long a request may be without a status from the API, the wait for a connection included. */
  readonly waitMs: number;
}
export const FORWARD_LIMITS: ForwardLimits = { atOnce: 64, waiting: 256, waitMs: 30_000 };

/** F3: headers of a request that are not passed on. */
const NOT_SENT: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "expect",
  "content-length",
  "host",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-real-ip",
]);

/** F9: headers of an answer that are not passed back. */
const NOT_RETURNED: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "transfer-encoding",
  "trailer",
  "upgrade",
  "server",
  "x-powered-by",
]);

/** F6: methods sent with no length when they have no body; every other is sent a length of zero. */
const NO_LENGTH: ReadonlySet<string> = new Set(["GET", "HEAD", "DELETE", "OPTIONS", "TRACE"]);

const pairs = (raw: readonly string[]): [string, string][] => {
  const found: [string, string][] = [];
  for (let at = 0; at + 1 < raw.length; at += 2) {
    found.push([raw[at] as string, raw[at + 1] as string]);
  }
  return found;
};

/**
 * F2: what of a request's raw headers makes it one the dashboard does not
 * forward, or the digits of its one `content-length` (undefined if none).
 * Node's own parser refuses a malformed or repeated length before this
 * runs; those checks are a second net.
 */
export function framing(raw: readonly string[]): "refused" | { readonly length?: string } {
  let length: string | undefined;
  for (const [given, value] of pairs(raw)) {
    const name = given.toLowerCase();
    if (name === "transfer-encoding" || name === "upgrade") {
      return "refused";
    }
    if (name === "content-length") {
      if (length !== undefined || !/^[0-9]+$/.test(value)) {
        return "refused";
      }
      length = value;
    }
    if (name === "connection") {
      const named = value.split(",").map((token) => token.trim().toLowerCase());
      if (named.some((token) => token !== "keep-alive" && token !== "close")) {
        return "refused";
      }
    }
  }
  return length === undefined ? {} : { length };
}

/** F3, F4, F6, F7: the headers of the request to the API, as a flat list of names and values. */
export function outgoingHeaders(
  raw: readonly string[],
  given: {
    readonly method: string;
    readonly forwardedFor: string | undefined;
    readonly address: string;
    readonly host: string;
    readonly length: string | undefined;
  },
): string[] {
  const out: string[] = [];
  for (const [name, value] of pairs(raw)) {
    if (!NOT_SENT.has(name.toLowerCase())) {
      out.push(name, value);
    }
  }
  // F4: what came, then the socket's address. No entry is read and none removed.
  const came = given.forwardedFor?.trim() ?? "";
  out.push("x-forwarded-for", came === "" ? given.address : `${came}, ${given.address}`);
  out.push("host", given.host, "connection", "close");
  if (hasBody(given.length)) {
    out.push("content-length", given.length as string);
  } else if (!NO_LENGTH.has(given.method)) {
    out.push("content-length", "0");
  }
  return out;
}

/** F6: a body exactly when a length above zero came. */
const hasBody = (length: string | undefined): boolean =>
  length !== undefined && /[1-9]/.test(length);

const PROBLEMS = {
  malformed: [400, "The request could not be read"],
  unavailable: [503, "The request could not be handled; send it again"],
  "not-found": [404, "No such route"],
} as const;

/** One of the process's own answers, in the API's shape, with the headers of a non-page. */
export function answer(
  response: ServerResponse,
  environment: Environment,
  code: keyof typeof PROBLEMS,
  extra: readonly string[] = [],
): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const [status, title] = PROBLEMS[code];
  const body = JSON.stringify({ type: "about:blank", title, status, code });
  response.writeHead(status, [
    "content-type",
    "application/problem+json",
    "content-length",
    String(Buffer.byteLength(body)),
    "cache-control",
    "no-store",
    ...securityHeaders(environment).flat(),
    ...extra,
  ]);
  response.end(body);
}

/** F3: the `host` the API is sent: its own, with brackets round an IPv6 address and no port that is its scheme's own. */
export function hostHeader(api: DashboardConfig["api"]): string {
  const bare = api.hostname.includes(":") ? `[${api.hostname}]` : api.hostname;
  return api.port === (api.secure ? 443 : 80) ? bare : `${bare}:${api.port}`;
}

export interface ForwardOptions {
  readonly config: Pick<DashboardConfig, "api" | "environment">;
  readonly log: Log;
  /** For tests: F10's and F11's figures. */
  readonly limits?: Partial<ForwardLimits>;
}

/** Makes the handler of every request whose target starts with `/api/`. */
export function createForwarder(
  options: ForwardOptions,
): (request: IncomingMessage, response: ServerResponse) => void {
  const { api, environment } = options.config;
  const limits = { ...FORWARD_LIMITS, ...options.limits };
  const send = api.secure ? httpsRequest : httpRequest;
  const host = hostHeader(api);
  let inFlight = 0;
  const waiting: (() => void)[] = [];
  const next = (): void => {
    inFlight -= 1;
    waiting.shift()?.();
  };

  return (request, response) => {
    const framed = framing(request.rawHeaders);
    if (framed === "refused") {
      // Whatever follows on this connection is not read as a request.
      answer(response, environment, "malformed", ["connection", "close"]);
      return;
    }
    const address = request.socket.remoteAddress;
    if (address === undefined) {
      // F5: nobody to name.
      request.socket.destroy();
      return;
    }
    const forwardedFor = request.headers["x-forwarded-for"];
    const headers = outgoingHeaders(request.rawHeaders, {
      method: request.method ?? "GET",
      forwardedFor: Array.isArray(forwardedFor) ? forwardedFor.join(", ") : forwardedFor,
      address,
      host,
      length: framed.length,
    });

    let settled = false;
    let abort: (() => void) | undefined;
    const leaveQueue = (): void => {
      const at = waiting.indexOf(queued);
      if (at >= 0) {
        waiting.splice(at, 1);
      }
    };
    const fail = (error: unknown, extra: readonly string[] = []): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      leaveQueue();
      abort?.();
      // A code, never the error's words or the target: they can hold what a request sent.
      options.log({ level: "error", event: "api-unreachable", code: errorCode(error) });
      answer(response, environment, "unavailable", extra);
    };
    // F11: from the moment the request was taken, the wait of F10 included.
    const deadline = setTimeout(
      () => fail(Object.assign(new Error("no status in time"), { code: "timeout" })),
      limits.waitMs,
    );

    const start = (): void => {
      if (settled || response.destroyed) {
        next();
        return;
      }
      const upstream = send({
        hostname: api.hostname,
        port: api.port,
        method: request.method,
        path: request.url,
        headers,
        // F10: a connection of its own, closed after its one request.
        agent: false,
        setHost: false,
      });
      let released = false;
      const release = (): void => {
        if (!released) {
          released = true;
          next();
        }
      };
      abort = () => upstream.destroy();
      upstream.on("close", release);
      upstream.on("error", (error) => fail(error));
      upstream.on("response", (answered) => {
        if (settled) {
          answered.destroy();
          return;
        }
        settled = true;
        clearTimeout(deadline);
        const out: string[] = [];
        for (const [name, value] of pairs(answered.rawHeaders)) {
          const lower = name.toLowerCase();
          if (!NOT_RETURNED.has(lower) && !SECURITY_HEADER_NAMES.has(lower)) {
            out.push(name, value);
          }
        }
        out.push(...securityHeaders(environment).flat());
        if (!request.complete) {
          // F8: the API answered before the body was all sent. The answer
          // goes back whole; no more of the body is read.
          request.unpipe(upstream);
          out.push("connection", "close");
        }
        try {
          response.writeHead(answered.statusCode ?? 502, out);
        } catch (error) {
          // A status or a header Node will not write (a status below 100, say): only the API can cause it.
          options.log({ level: "error", event: "api-unreachable", code: errorCode(error) });
          answered.destroy();
          answer(response, environment, "unavailable");
          return;
        }
        // The status goes back when it comes, not with the first of the body.
        response.flushHeaders();
        answered.pipe(response);
        // F12: a short body is never passed as a whole one.
        answered.on("error", () => response.destroy());
        answered.on("close", () => {
          if (!answered.complete) {
            response.destroy();
          }
        });
      });
      if (hasBody(framed.length)) {
        request.pipe(upstream);
      } else {
        upstream.end();
      }
    };

    const queued = (): void => {
      inFlight += 1;
      start();
    };

    // F13: the browser went away.
    response.on("close", () => {
      if (!response.writableFinished) {
        settled = true;
        clearTimeout(deadline);
        leaveQueue();
        abort?.();
      }
    });

    // F10.
    if (inFlight < limits.atOnce) {
      queued();
    } else if (waiting.length < limits.waiting) {
      waiting.push(queued);
    } else {
      fail(Object.assign(new Error("too many waiting"), { code: "queue-full" }), [
        "retry-after",
        "1",
      ]);
    }
  };
}
