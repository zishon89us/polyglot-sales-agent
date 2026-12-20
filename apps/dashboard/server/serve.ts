// The dashboard's process as an HTTP server: what happens to each request,
// by its target exactly as it arrived (design note m4-u6, section 2).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Log } from "@polyglot-sales-agent/core";
import type { DashboardConfig } from "./config.ts";
import { answer, createForwarder, type ForwardLimits } from "./forward.ts";
import { nonce, pagePolicy, securityHeaders } from "./headers.ts";

/** Deleted from a request before the framework sees it: it decides nothing by a header a browser chose. */
export const NOT_FOR_THE_FRAMEWORK = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-real-ip",
  "content-security-policy-report-only",
] as const;

export interface ServeOptions {
  readonly config: DashboardConfig;
  readonly log: Log;
  /** Next.js's handler of a request, from its custom-server interface. */
  readonly framework: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  readonly limits?: Partial<ForwardLimits>;
}

export function createDashboardServer(options: ServeOptions): Server {
  const { environment } = options.config;
  const forward = createForwarder({
    config: options.config,
    log: options.log,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });

  const server = createServer((request, response) => {
    const target = request.url ?? "";
    if (target === "/healthz" && request.method === "GET") {
      // That the process runs. It does not say the API can be reached.
      const body = JSON.stringify({ status: "ok" });
      response.writeHead(200, [
        "content-type",
        "application/json",
        "content-length",
        String(Buffer.byteLength(body)),
        "cache-control",
        "no-store",
        ...securityHeaders(environment).flat(),
      ]);
      response.end(body);
      return;
    }
    if (target.startsWith("/api/")) {
      forward(request, response);
      return;
    }
    // The app uses no image service. The page the framework makes at build
    // time for a failed root layout is served by it, cacheable and with
    // scripts that carry no nonce, to whoever asks for it by name.
    if (target.startsWith("/_next/image") || target.startsWith("/_global-error")) {
      answer(response, environment, "not-found");
      return;
    }
    for (const name of NOT_FOR_THE_FRAMEWORK) {
      delete request.headers[name];
    }
    // H1: the framework reads the nonce from the policy on the request.
    const value = nonce();
    request.headers["content-security-policy"] = pagePolicy(value);
    for (const [name, header] of securityHeaders(environment, value)) {
      response.setHeader(name, header);
    }
    options.framework(request, response).catch(() => {
      // Nothing of the failure is said or logged: its words can hold what a request sent.
      options.log({ level: "error", event: "framework-output" });
      answer(response, environment, "unavailable");
    });
  });
  // F14: no WebSocket and no tunnel.
  server.on("upgrade", (_request, socket) => socket.destroy());
  server.on("connect", (_request, socket) => socket.destroy());
  return server;
}
