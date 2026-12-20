// What the dashboard's tests stand on: a bare TCP stand-in for the API
// that keeps every byte it was sent, a client that writes bytes as given,
// and the dashboard's server with a stand-in for the framework.

import type { Server } from "node:http";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { Log } from "@polyglot-sales-agent/core";
import type { ForwardLimits } from "../server/forward.ts";
import { createDashboardServer } from "../server/serve.ts";

export const CRLF = "\r\n";

export interface StandIn {
  readonly port: number;
  /** What each connection was sent, in the order they were opened. */
  readonly received: () => string[];
  /** Whether each connection has been closed by the other side or this one. */
  readonly closed: () => boolean[];
  readonly close: () => Promise<void>;
}

const OK = `HTTP/1.1 200 OK${CRLF}content-type: application/json${CRLF}content-length: 2${CRLF}connection: close${CRLF}${CRLF}{}`;

/** The length a request head declares, or zero. */
const declared = (head: string): number =>
  Number(/\r\ncontent-length: *([0-9]+)/i.exec(head)?.[1] ?? "0");

/**
 * A bare TCP server. `reply` is called with everything a connection has
 * been sent so far, each time more arrives; what it returns is written and
 * the connection ended. By default it answers 200 once a whole request,
 * body included, has arrived.
 */
export async function standIn(
  reply: (soFar: string, socket: Socket) => string | undefined = (soFar) => {
    const end = soFar.indexOf(CRLF + CRLF);
    if (end < 0) {
      return undefined;
    }
    return Buffer.byteLength(soFar.slice(end + 4), "latin1") >= declared(soFar.slice(0, end))
      ? OK
      : undefined;
  },
): Promise<StandIn> {
  const received: string[] = [];
  const closed: boolean[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    const at = received.push("") - 1;
    closed.push(false);
    sockets.add(socket);
    let answered = false;
    socket.on("data", (chunk) => {
      received[at] += chunk.toString("latin1");
      if (!answered) {
        const answer = reply(received[at] as string, socket);
        if (answer !== undefined) {
          answered = true;
          socket.end(Buffer.from(answer, "latin1"));
        }
      }
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      closed[at] = true;
      sockets.delete(socket);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    received: () => [...received],
    closed: () => [...closed],
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise((done) => server.close(done));
    },
  };
}

export interface Dashboard {
  readonly server: Server;
  readonly host: string;
  readonly port: number;
  readonly lines: Parameters<Log>[0][];
  /** The headers of each request the stand-in for the framework was given. */
  readonly framework: Record<string, string | string[] | undefined>[];
  readonly close: () => Promise<void>;
}

/** The dashboard's server in this process, in front of a stand-in for the framework that answers 404 `framework`. */
export async function dashboard(
  apiPort: number,
  options: {
    host?: string;
    environment?: "development" | "production";
    limits?: Partial<ForwardLimits>;
  } = {},
): Promise<Dashboard> {
  const lines: Parameters<Log>[0][] = [];
  const host = options.host ?? "127.0.0.1";
  const framework: Dashboard["framework"] = [];
  const server = createDashboardServer({
    config: {
      environment: options.environment ?? "development",
      api: { secure: false, hostname: "127.0.0.1", port: apiPort },
      host,
      port: 0,
    },
    log: (line) => lines.push(line),
    framework: async (request, response) => {
      framework.push({ ...request.headers });
      response.statusCode = 404;
      response.end("framework");
    },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  await new Promise<void>((done) => server.listen(0, host, done));
  return {
    server,
    host,
    port: (server.address() as AddressInfo).port,
    lines,
    framework,
    close: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

export interface Answer {
  /** Everything the other side sent, as it came. */
  readonly text: string;
  readonly status: number;
  /** Lower-cased names; a repeated header's values in order. */
  readonly headers: Readonly<Record<string, readonly string[]>>;
  readonly body: string;
  /** Whether the other side ended the connection in order (not a reset). */
  readonly ended: boolean;
}

/**
 * Writes bytes on a new connection and reads until the other side closes,
 * or until nothing has come for `quietMs`.
 */
export function raw(
  to: { readonly host?: string; readonly port: number },
  bytes: string,
  options: { localAddress?: string; quietMs?: number; closeAfterMs?: number } = {},
): Promise<Answer> {
  return new Promise((done) => {
    const socket = connect({
      host: to.host ?? "127.0.0.1",
      port: to.port,
      ...(options.localAddress === undefined ? {} : { localAddress: options.localAddress }),
    });
    let text = "";
    let ended = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      clearTimeout(quiet);
      socket.destroy();
      const [head = "", ...rest] = text.split(CRLF + CRLF);
      const [first = "", ...fields] = head.split(CRLF);
      const headers: Record<string, string[]> = {};
      for (const field of fields) {
        const at = field.indexOf(":");
        const name = field.slice(0, at).toLowerCase();
        headers[name] = [...(headers[name] ?? []), field.slice(at + 1).trim()];
      }
      done({
        text,
        status: Number(first.split(" ")[1] ?? "0"),
        headers,
        body: rest.join(CRLF + CRLF),
        ended,
      });
    };
    const wait = (): void => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, options.quietMs ?? 1_000);
    };
    socket.on("connect", () => {
      socket.write(Buffer.from(bytes, "latin1"));
      wait();
      if (options.closeAfterMs !== undefined) {
        setTimeout(() => socket.destroy(), options.closeAfterMs);
      }
    });
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      wait();
    });
    socket.on("end", () => {
      ended = true;
    });
    socket.on("error", () => undefined);
    socket.on("close", finish);
  });
}

/** A request as bytes: a request line, header lines and a body. */
export const request = (line: string, headers: readonly string[] = [], body = ""): string =>
  [
    line,
    "host: dashboard.example.com",
    // So that the answer ends with the connection, unless the test says otherwise.
    ...(headers.some((header) => header.toLowerCase().startsWith("connection:"))
      ? []
      : ["connection: close"]),
    ...headers,
    "",
    body,
  ].join(CRLF);

/** The head of what a stand-in was sent, as its first line and its header lines. */
export function headOf(received: string): { line: string; headers: string[]; body: string } {
  const end = received.indexOf(CRLF + CRLF);
  const [line = "", ...headers] = received.slice(0, end).split(CRLF);
  return { line, headers, body: received.slice(end + 4) };
}

export const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
