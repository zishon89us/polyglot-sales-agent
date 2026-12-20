// Forwarding (design note m4-u6, section 3): rules F1 to F14 by the case
// numbers P1 to P22, over real sockets. The stand-in for the API is a bare
// TCP server that keeps every byte it was sent, so a second request, or a
// byte outside a declared body, would be seen.

import { afterEach, describe, expect, test } from "vitest";
import {
  CRLF,
  type Dashboard,
  dashboard,
  headOf,
  pause,
  raw,
  request,
  type StandIn,
  standIn,
} from "../test/harness.ts";
import { framing, hostHeader, outgoingHeaders } from "./forward.ts";
import { pagePolicy } from "./headers.ts";
import { NOT_FOR_THE_FRAMEWORK } from "./serve.ts";

let api: StandIn | undefined;
let front: Dashboard | undefined;
afterEach(async () => {
  await front?.close();
  await api?.close();
  front = undefined;
  api = undefined;
});

async function pair(
  reply?: Parameters<typeof standIn>[0],
  options?: Parameters<typeof dashboard>[1],
): Promise<{ api: StandIn; front: Dashboard }> {
  api = await standIn(reply);
  front = await dashboard(api.port, options);
  return { api, front };
}

/** A request for the webhook, as an attacker would hide it in a body. */
const SMUGGLED = `POST /webhooks/whatsapp HTTP/1.1${CRLF}Host: api${CRLF}X-Forwarded-For: 198.51.100.7${CRLF}Content-Length: 0${CRLF}${CRLF}`;
const MALFORMED = {
  type: "about:blank",
  title: "The request could not be read",
  status: 400,
  code: "malformed",
};
const UNAVAILABLE = {
  type: "about:blank",
  title: "The request could not be handled; send it again",
  status: 503,
  code: "unavailable",
};
const SECURITY = {
  "content-security-policy": ["default-src 'none'; frame-ancestors 'none'"],
  "x-content-type-options": ["nosniff"],
  "referrer-policy": ["no-referrer"],
  "x-frame-options": ["DENY"],
  "cross-origin-opener-policy": ["same-origin"],
  "cross-origin-resource-policy": ["same-origin"],
  "permissions-policy": ["camera=(), microphone=(), geolocation=(), payment=()"],
};

describe("what is sent to the API (F1, F3, F4, F6, F7)", () => {
  test("P1: one request head, the same target, the cookie, the socket's address, the API's host, and nothing the request did not hold", async () => {
    const { api, front } = await pair();
    const sent = await raw(front, request("GET /api/v1/session?x=%2F HTTP/1.1", ["Cookie: a=b"]));
    expect(sent.status).toBe(200);
    expect(api.received()).toEqual([
      [
        "GET /api/v1/session?x=%2F HTTP/1.1",
        "Cookie: a=b",
        "x-forwarded-for: 127.0.0.1",
        `host: 127.0.0.1:${api.port}`,
        "connection: close",
        "",
        "",
      ].join(CRLF),
    ]);
  });

  test("F1: the target goes byte for byte: nothing encoded is decoded, and no dot is resolved", async () => {
    const { api, front } = await pair();
    const target = "/api/v1/%41%2e%2E/%2Fx/./y/../z?q=%20%41&r=a+b";
    await raw(front, request(`GET ${target} HTTP/1.1`));
    expect(headOf(api.received()[0] ?? "").line).toBe(`GET ${target} HTTP/1.1`);
  });

  test("F3: the host the API is sent is its own, an IPv6 address in brackets, and no port that is the scheme's own", () => {
    expect(hostHeader({ secure: false, hostname: "api", port: 3000 })).toBe("api:3000");
    expect(hostHeader({ secure: false, hostname: "api", port: 80 })).toBe("api");
    expect(hostHeader({ secure: true, hostname: "api", port: 443 })).toBe("api");
    expect(hostHeader({ secure: true, hostname: "api", port: 80 })).toBe("api:80");
    expect(hostHeader({ secure: false, hostname: "::1", port: 3000 })).toBe("[::1]:3000");
    expect(hostHeader({ secure: false, hostname: "::1", port: 80 })).toBe("[::1]");
  });

  test("P2, P3: what came in the forwarding header stays, in order, and the socket's address is put last; an empty one counts as none", async () => {
    const { api, front } = await pair();
    const through = async (headers: string[]): Promise<string | undefined> => {
      await raw(front, request("GET /api/v1/x HTTP/1.1", headers));
      return headOf(api.received().at(-1) ?? "").headers.find((line) =>
        line.startsWith("x-forwarded-for"),
      );
    };
    expect(await through(["X-Forwarded-For: 203.0.113.9"])).toBe(
      "x-forwarded-for: 203.0.113.9, 127.0.0.1",
    );
    expect(await through(["x-forwarded-for: a, b", "X-FORWARDED-FOR: 203.0.113.9"])).toBe(
      "x-forwarded-for: a, b, 203.0.113.9, 127.0.0.1",
    );
    expect(await through(["x-forwarded-for:"])).toBe("x-forwarded-for: 127.0.0.1");
    expect(await through(["x-forwarded-for: 127.0.0.1"])).toBe(
      "x-forwarded-for: 127.0.0.1, 127.0.0.1",
    );
    // One header each time, never the request's own beside it.
    for (const received of api.received()) {
      expect(received.match(/x-forwarded-for/gi)).toHaveLength(1);
    }
  });

  test("P4: a POST's headers, a repeated one twice, and its body, unchanged", async () => {
    const { api, front } = await pair();
    const body = JSON.stringify({ email: "owner@example.com", password: "local-only words" });
    await raw(
      front,
      request(
        "POST /api/v1/auth/sign-in HTTP/1.1",
        [
          "Origin: https://dashboard.example.com",
          "X-CSRF-Token: abc",
          "Content-Type: application/json",
          "Accept-Language: ar",
          "Accept-Language: en",
          `Content-Length: ${body.length}`,
        ],
        body,
      ),
    );
    const got = headOf(api.received()[0] ?? "");
    expect(got.headers).toEqual([
      "Origin: https://dashboard.example.com",
      "X-CSRF-Token: abc",
      "Content-Type: application/json",
      "Accept-Language: ar",
      "Accept-Language: en",
      "x-forwarded-for: 127.0.0.1",
      `host: 127.0.0.1:${api.port}`,
      "connection: close",
      `content-length: ${body.length}`,
    ]);
    expect(got.body).toBe(body);
  });

  test("P5: the headers that are one hop's, and the ones a proxy would be believed for, are not sent; the body arrives", async () => {
    const { api, front } = await pair();
    await raw(
      front,
      request(
        "POST /api/v1/x HTTP/1.1",
        [
          "X-Forwarded-Host: evil.example.com",
          "X-Forwarded-Proto: https",
          "X-Forwarded-Port: 1",
          "Forwarded: for=203.0.113.9",
          "X-Real-IP: 203.0.113.9",
          "TE: trailers",
          "Trailer: x-a",
          "Keep-Alive: timeout=5",
          "Proxy-Authorization: Basic eDp5",
          "Proxy-Authenticate: Basic",
          "Proxy-Connection: keep-alive",
          "Expect: 100-continue",
          "Host: other.example.com",
          "X-Kept: yes",
          "Content-Length: 5",
        ],
        "hello",
      ),
    );
    const got = headOf(api.received()[0] ?? "");
    expect(got.headers).toEqual([
      "X-Kept: yes",
      "x-forwarded-for: 127.0.0.1",
      `host: 127.0.0.1:${api.port}`,
      "connection: close",
      "content-length: 5",
    ]);
    expect(got.body).toBe("hello");
  });
});

describe("one request in is at most one request out (F2, F6, F10)", () => {
  test.each(["GET", "HEAD", "DELETE", "OPTIONS", "POST"])(
    "P6: a %s with a chunked body that is itself a request is refused, and the API receives no byte",
    async (method) => {
      const { api, front } = await pair();
      const chunk = `${SMUGGLED.length.toString(16)}${CRLF}${SMUGGLED}${CRLF}0${CRLF}${CRLF}`;
      const sent = await raw(
        front,
        request(`${method} /api/v1/x HTTP/1.1`, ["Transfer-Encoding: chunked"], chunk),
      );
      expect(sent.status).toBe(400);
      if (method !== "HEAD") {
        expect(JSON.parse(sent.body)).toEqual(MALFORMED);
      }
      expect(sent.headers).toMatchObject({ ...SECURITY, "cache-control": ["no-store"] });
      expect(api.received()).toEqual([]);
    },
  );

  test("P6: transfer-encoding in any case and with any value is refused", async () => {
    const { api, front } = await pair();
    for (const header of ["tRANSFER-eNCODING: chunked", "Transfer-Encoding: identity"]) {
      const sent = await raw(front, request("GET /api/v1/x HTTP/1.1", [header], `0${CRLF}${CRLF}`));
      expect(sent.status, header).toBe(400);
    }
    expect(api.received()).toEqual([]);
  });

  test.each(["GET", "DELETE", "OPTIONS", "PUT"])(
    "P7: a %s with a declared body sends one head with that length, then the body, and nothing else",
    async (method) => {
      const { api, front } = await pair();
      await raw(front, request(`${method} /api/v1/x HTTP/1.1`, ["Content-Length: 5"], "hello"));
      expect(api.received()).toEqual([
        [
          `${method} /api/v1/x HTTP/1.1`,
          "x-forwarded-for: 127.0.0.1",
          `host: 127.0.0.1:${api.port}`,
          "connection: close",
          "content-length: 5",
          "",
          "hello",
        ].join(CRLF),
      ]);
    },
  );

  test("P8: with no body, a method that may have one is sent a length of zero and never a framing of the client library's choosing", async () => {
    const { api, front } = await pair();
    await raw(front, request("POST /api/v1/x HTTP/1.1"));
    await raw(front, request("PROPFIND /api/v1/x HTTP/1.1"));
    await raw(front, request("POST /api/v1/x HTTP/1.1", ["Content-Length: 0"]));
    await raw(front, request("GET /api/v1/x HTTP/1.1"));
    const heads = api.received().map(headOf);
    expect(
      heads.map((head) => head.headers.filter((line) => /length|encoding/i.test(line))),
    ).toEqual([["content-length: 0"], ["content-length: 0"], ["content-length: 0"], []]);
    expect(heads.map((head) => head.body)).toEqual(["", "", "", ""]);
  });

  test("P8a: a length that is not digits, comes twice, or comes with transfer-encoding is refused before anything is sent", async () => {
    const { api, front } = await pair();
    for (const headers of [
      ["Content-Length: +5"],
      ["Content-Length: 5, 5"],
      ["Content-Length: 5", "Content-Length: 5"],
      ["Content-Length: 5", "content-length: 6"],
      ["Content-Length: 5", "Transfer-Encoding: chunked"],
    ]) {
      const sent = await raw(front, request("POST /api/v1/x HTTP/1.1", headers, "hello"));
      expect(sent.status, headers.join()).toBe(400);
    }
    expect(api.received()).toEqual([]);
  });

  test("F2's second net, for what Node's parser refuses first: a repeated or malformed length never passes", () => {
    expect(framing(["Content-Length", "5", "content-length", "5"])).toBe("refused");
    expect(framing(["Content-Length", "+5"])).toBe("refused");
    expect(framing(["Content-Length", ""])).toBe("refused");
    expect(framing(["Content-Length", "5 "])).toBe("refused");
    expect(framing(["Content-Length", "05"])).toEqual({ length: "05" });
    expect(framing(["Cookie", "a"])).toEqual({});
  });

  test("F6: the length that goes out is the one that came, once, whatever else the list holds", () => {
    const out = outgoingHeaders(["Content-Length", "5", "X-A", "1"], {
      method: "POST",
      forwardedFor: undefined,
      address: "192.0.2.1",
      host: "api:3000",
      length: "5",
    });
    expect(out).toEqual([
      "X-A",
      "1",
      "x-forwarded-for",
      "192.0.2.1",
      "host",
      "api:3000",
      "connection",
      "close",
      "content-length",
      "5",
    ]);
  });

  test("P8b: a body cut short is not finished by anything: the API sees one head, the bytes that came, and its connection closed", async () => {
    const { api, front } = await pair(() => undefined);
    await raw(front, request("POST /api/v1/x HTTP/1.1", ["Content-Length: 200"], SMUGGLED), {
      closeAfterMs: 150,
    });
    await pause(150);
    expect(api.received()).toHaveLength(1);
    const got = headOf(api.received()[0] ?? "");
    expect(got.line).toBe("POST /api/v1/x HTTP/1.1");
    expect(got.headers).toContain("content-length: 200");
    expect(SMUGGLED.startsWith(got.body)).toBe(true);
    expect(api.closed()).toEqual([true]);
  });

  test("P8c: two requests in one write are two connections to the API, one head each", async () => {
    const { api, front } = await pair();
    const first = request(
      "POST /api/v1/x HTTP/1.1",
      ["Connection: keep-alive", "Content-Length: 5"],
      "hello",
    );
    const second = request("GET /api/v1/y HTTP/1.1");
    const sent = await raw(front, first + second);
    expect(sent.text.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
    const received = api.received();
    expect(received).toHaveLength(2);
    expect(received.map((one) => one.match(/HTTP\/1\.1\r\n/g)?.length)).toEqual([1, 1]);
    expect(received.map((one) => headOf(one).line).sort()).toEqual([
      "GET /api/v1/y HTTP/1.1",
      "POST /api/v1/x HTTP/1.1",
    ]);
    for (const one of received) {
      expect(headOf(one).headers).toContain("connection: close");
    }
  });

  test("a body longer than its length: the rest is a request to the dashboard itself, which forwards nothing of it", async () => {
    const { api, front } = await pair();
    const sent = await raw(
      front,
      request("GET /api/v1/x HTTP/1.1", ["Connection: keep-alive", "Content-Length: 5"], "hello") +
        SMUGGLED,
      { quietMs: 300 },
    );
    expect(sent.text).toContain("HTTP/1.1 200");
    // The stand-in for the framework answered the second: it never reached the API.
    expect(sent.text).toContain("HTTP/1.1 404");
    expect(api.received()).toHaveLength(1);
    expect(headOf(api.received()[0] ?? "").body).toBe("hello");
  });

  test("P9: a connection header that names any header is refused: it can remove nothing", async () => {
    const { api, front } = await pair();
    for (const header of [
      "Connection: x-forwarded-for",
      "Connection: content-length",
      "Connection: cookie",
      "Connection: keep-alive, x-a",
      "Connection: Close, Host",
    ]) {
      const sent = await raw(
        front,
        request("POST /api/v1/x HTTP/1.1", [header, "Content-Length: 2"], "{}"),
      );
      expect(sent.status, header).toBe(400);
      expect(JSON.parse(sent.body), header).toEqual(MALFORMED);
    }
    expect(api.received()).toEqual([]);
    expect(framing(["Connection", "keep-alive", "connection", "x-forwarded-for"])).toBe("refused");
  });

  test("P10: keep-alive and close, in any case, are what a browser sends and are forwarded", async () => {
    const { api, front } = await pair();
    for (const header of [
      "Connection: keep-alive",
      "Connection: close",
      "Connection: Keep-Alive, CLOSE",
    ]) {
      const sent = await raw(front, request("GET /api/v1/x HTTP/1.1", [header]), { quietMs: 200 });
      expect(sent.status, header).toBe(200);
    }
    expect(api.received()).toHaveLength(3);
    for (const one of api.received()) {
      expect(headOf(one).headers.filter((line) => /^connection/i.test(line))).toEqual([
        "connection: close",
      ]);
    }
  });

  test("P20, P20a: an upgrade and a CONNECT reach nothing", async () => {
    const { api, front } = await pair();
    const upgraded = await raw(
      front,
      request("GET /api/v1/x HTTP/1.1", ["Connection: Upgrade", "Upgrade: websocket"]),
    );
    expect(upgraded.text).toBe("");
    const tunnel = await raw(front, `CONNECT api:3000 HTTP/1.1${CRLF}host: api:3000${CRLF}${CRLF}`);
    expect(tunnel.text).toBe("");
    const plain = await raw(front, request("GET /api/v1/x HTTP/1.1", ["Upgrade: websocket"]));
    expect(plain.status).toBe(400);
    expect(JSON.parse(plain.body)).toEqual(MALFORMED);
    expect(api.received()).toEqual([]);
  });

  test("P18: only a target that starts with /api/ is forwarded; another spelling goes to the framework", async () => {
    const { api, front } = await pair();
    for (const target of [
      "/webhooks/whatsapp",
      "/readyz",
      "/%61pi/v1/session",
      "//api/v1/session",
      "/api",
      "/API/v1/session",
      "http://host.example.com/api/v1/x",
    ]) {
      const sent = await raw(
        front,
        request(`POST ${target} HTTP/1.1`, ["Content-Length: 2"], "{}"),
      );
      expect(sent.body, target).toBe("framework");
    }
    expect(api.received()).toEqual([]);
  });
});

describe("what comes back (F8, F9, F11, F12, F13)", () => {
  test("P11: the status, every cookie and the body as they came; the API's name is not passed, and the headers a browser is told are the dashboard's", async () => {
    const body = JSON.stringify({ code: "unauthenticated" });
    const { front } = await pair(() =>
      [
        "HTTP/1.1 401 Unauthorized",
        "Set-Cookie: __Host-session=; Max-Age=0",
        "Set-Cookie: other=1",
        "Server: stand-in",
        "X-Powered-By: stand-in",
        "X-Frame-Options: ALLOWALL",
        "Content-Security-Policy: default-src *",
        "Cache-Control: no-store",
        "Content-Type: application/problem+json",
        "Keep-Alive: timeout=5",
        `Content-Length: ${body.length}`,
        "Connection: close",
        "",
        body,
      ].join(CRLF),
    );
    const sent = await raw(front, request("GET /api/v1/session HTTP/1.1"));
    expect(sent.status).toBe(401);
    expect(sent.body).toBe(body);
    expect(sent.headers).toMatchObject({
      ...SECURITY,
      "set-cookie": ["__Host-session=; Max-Age=0", "other=1"],
      "cache-control": ["no-store"],
      "content-type": ["application/problem+json"],
      "content-length": [String(body.length)],
    });
    expect(sent.headers["server"]).toBeUndefined();
    expect(sent.headers["x-powered-by"]).toBeUndefined();
    expect(sent.headers["keep-alive"]).toBeUndefined();
    expect(sent.headers["strict-transport-security"]).toBeUndefined();
  });

  test("H8 on a forwarded answer: sent in production only", async () => {
    const { front } = await pair(undefined, { environment: "production" });
    const sent = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    expect(sent.headers["strict-transport-security"]).toEqual(["max-age=31536000"]);
  });

  test("P12: an answer with no body by its kind arrives whole", async () => {
    for (const [method, status] of [
      ["HEAD", "200 OK"],
      ["GET", "204 No Content"],
      ["GET", "304 Not Modified"],
    ] as const) {
      const { front } = await pair(
        () => `HTTP/1.1 ${status}${CRLF}ETag: "a"${CRLF}Connection: close${CRLF}${CRLF}`,
      );
      const sent = await raw(front, request(`${method} /api/v1/x HTTP/1.1`));
      expect(sent.status, status).toBe(Number(status.slice(0, 3)));
      expect(sent.headers["etag"], status).toEqual(['"a"']);
      expect(sent.body, status).toBe("");
      expect(sent.ended, status).toBe(true);
      await front.close();
      await api?.close();
    }
  });

  test("an answer with no length is passed on to its end", async () => {
    const { front } = await pair(
      () => `HTTP/1.1 200 OK${CRLF}Connection: close${CRLF}${CRLF}to the end`,
    );
    const sent = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    expect(sent.status).toBe(200);
    expect(sent.body).toContain("to the end");
    expect(sent.ended).toBe(true);
  });

  test("an answer Node will not write, a status below 100, is 503 and not a request left hanging", async () => {
    const { front } = await pair(() => `HTTP/1.1 099 Odd${CRLF}Content-Length: 0${CRLF}${CRLF}`);
    const began = Date.now();
    const sent = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    expect(Date.now() - began).toBeLessThan(700);
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body)).toEqual(UNAVAILABLE);
    expect(front.lines).toEqual([
      { level: "error", event: "api-unreachable", code: "ERR_HTTP_INVALID_STATUS_CODE" },
    ]);
  });

  test("the headers of an answer that are one hop's are not passed back", async () => {
    const { front } = await pair(() =>
      [
        "HTTP/1.1 407 Proxy Authentication Required",
        "Proxy-Authenticate: Basic",
        "Trailer: x-a",
        "Upgrade: h2c",
        "X-Kept: yes",
        "Content-Length: 0",
        "Connection: close",
        "",
        "",
      ].join(CRLF),
    );
    const sent = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    expect(sent.status).toBe(407);
    expect(sent.headers["x-kept"]).toEqual(["yes"]);
    for (const name of ["proxy-authenticate", "trailer", "upgrade"]) {
      expect(sent.headers[name], name).toBeUndefined();
    }
  });

  test("P13: with the API not listening, 503 in the API's own words, and one log line with a code and nothing of the request", async () => {
    const gone = await standIn();
    await gone.close();
    front = await dashboard(gone.port);
    const sent = await raw(
      front,
      request("GET /api/v1/secret-target?token=abc HTTP/1.1", ["Cookie: s=1"]),
    );
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body)).toEqual(UNAVAILABLE);
    expect(sent.headers).toMatchObject({
      ...SECURITY,
      "cache-control": ["no-store"],
      "content-type": ["application/problem+json"],
    });
    expect(front.lines).toEqual([
      { level: "error", event: "api-unreachable", code: "ECONNREFUSED" },
    ]);
  });

  test("P14: an API that never answers is given up after the wait, and its connection closed", async () => {
    const { api, front } = await pair(() => undefined, { limits: { waitMs: 200 } });
    const sent = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body)).toEqual(UNAVAILABLE);
    expect(front.lines).toEqual([{ level: "error", event: "api-unreachable", code: "timeout" }]);
    await pause(50);
    expect(api.closed()).toEqual([true]);
  });

  test("P15: an answer that breaks off is not passed as a whole one", async () => {
    const { front } = await pair(
      () => `HTTP/1.1 200 OK${CRLF}Content-Length: 100${CRLF}${CRLF}half`,
    );
    const began = Date.now();
    const short = await raw(front, request("GET /api/v1/x HTTP/1.1"));
    // The connection is closed on the client at once: it is not left to wait for the rest.
    expect(Date.now() - began).toBeLessThan(700);
    expect(short.status).toBe(200);
    // The length promised is the API's, and the body is short of it: the client can tell.
    expect(short.headers["content-length"]).toEqual(["100"]);
    expect(short.body.length).toBeLessThan(100);
    await front.close();
    await api?.close();

    // In chunks, with no end of the chunks: the dashboard does not write one of its own.
    const chunked = await pair(
      () => `HTTP/1.1 200 OK${CRLF}Transfer-Encoding: chunked${CRLF}${CRLF}4${CRLF}half${CRLF}`,
    );
    const cutAt = Date.now();
    const cut = await raw(chunked.front, request("GET /api/v1/x HTTP/1.1"));
    expect(Date.now() - cutAt).toBeLessThan(700);
    expect(cut.status).toBe(200);
    expect(cut.text.endsWith(`0${CRLF}${CRLF}`)).toBe(false);
    // And one that ends is ended.
    await chunked.front.close();
    await api?.close();
    const whole = await pair(
      () =>
        `HTTP/1.1 200 OK${CRLF}Transfer-Encoding: chunked${CRLF}${CRLF}4${CRLF}half${CRLF}0${CRLF}${CRLF}`,
    );
    const done = await raw(whole.front, request("GET /api/v1/x HTTP/1.1"));
    expect(done.text.endsWith(`0${CRLF}${CRLF}`)).toBe(true);
  });

  test("P16: an API that answers before the body is all sent has its answer passed back whole, and the connection is then closed", async () => {
    const { front } = await pair((soFar) =>
      soFar.includes(CRLF + CRLF)
        ? `HTTP/1.1 413 Payload Too Large${CRLF}Content-Length: 3${CRLF}Connection: close${CRLF}${CRLF}big`
        : undefined,
    );
    const size = 1024 * 1024;
    const sent = await raw(
      front,
      request(
        "POST /api/v1/x HTTP/1.1",
        ["Connection: keep-alive", `Content-Length: ${size}`],
        "x".repeat(size / 2),
      ),
      { quietMs: 500 },
    );
    expect(sent.status).toBe(413);
    expect(sent.body).toBe("big");
    expect(sent.headers["connection"]).toEqual(["close"]);
  });

  test("P17: when the client goes away, the request to the API is given up", async () => {
    const { api, front } = await pair(() => undefined);
    await raw(front, request("GET /api/v1/x HTTP/1.1"), { closeAfterMs: 100 });
    await pause(100);
    expect(api.received()).toHaveLength(1);
    expect(api.closed()).toEqual([true]);
    expect(front.lines).toEqual([]);
  });

  test("P21: a body of 1 MiB arrives whole", async () => {
    const { api, front } = await pair();
    const body = "0123456789abcdef".repeat(65_536);
    const sent = await raw(
      front,
      request("POST /api/v1/x HTTP/1.1", [`Content-Length: ${body.length}`], body),
    );
    expect(sent.status).toBe(200);
    expect(headOf(api.received()[0] ?? "").body).toBe(body);
  });

  test("P22: no more requests at once than the limit, no more waiting than the limit; one beyond is 503 at once", async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    const sockets: import("node:net").Socket[] = [];
    const { api, front } = await pair(
      (_soFar, socket) => {
        sockets.push(socket);
        void held.then(() =>
          socket.end(
            `HTTP/1.1 200 OK${CRLF}Content-Length: 2${CRLF}Connection: close${CRLF}${CRLF}{}`,
          ),
        );
        return undefined;
      },
      { limits: { atOnce: 1, waiting: 1 } },
    );
    const first = raw(front, request("GET /api/v1/1 HTTP/1.1"));
    await pause(50);
    const second = raw(front, request("GET /api/v1/2 HTTP/1.1"));
    await pause(50);
    const third = await raw(front, request("GET /api/v1/3 HTTP/1.1"));
    expect(third.status).toBe(503);
    expect(third.headers["retry-after"]).toEqual(["1"]);
    expect(JSON.parse(third.body)).toEqual(UNAVAILABLE);
    // One in flight; the second has not been sent.
    expect(api.received().map((one) => headOf(one).line)).toEqual(["GET /api/v1/1 HTTP/1.1"]);
    release?.();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(api.received().map((one) => headOf(one).line)).toEqual([
      "GET /api/v1/1 HTTP/1.1",
      "GET /api/v1/2 HTTP/1.1",
    ]);
    expect(front.lines).toEqual([{ level: "error", event: "api-unreachable", code: "queue-full" }]);
  });

  test("a request that waited too long for a connection is 503, and is not sent afterwards", async () => {
    // The first is answered a status and a body that never ends: it holds the one connection.
    const { api, front } = await pair(
      (_soFar, socket) => {
        socket.write(`HTTP/1.1 200 OK${CRLF}Content-Length: 100${CRLF}${CRLF}`);
        return undefined;
      },
      { limits: { atOnce: 1, waiting: 4, waitMs: 200 } },
    );
    const first = raw(front, request("GET /api/v1/1 HTTP/1.1"), { closeAfterMs: 500 });
    await pause(50);
    const second = await raw(front, request("GET /api/v1/2 HTTP/1.1"));
    expect(second.status).toBe(503);
    expect((await first).status).toBe(200);
    await pause(100);
    // The connection is free again, and the second was not sent on it.
    expect(api.received().map((one) => headOf(one).line)).toEqual(["GET /api/v1/1 HTTP/1.1"]);
    const third = raw(front, request("GET /api/v1/3 HTTP/1.1"), { closeAfterMs: 100 });
    await third;
    expect(api.received().map((one) => headOf(one).line)).toEqual([
      "GET /api/v1/1 HTTP/1.1",
      "GET /api/v1/3 HTTP/1.1",
    ]);
  });
});

describe("what the framework is given", () => {
  test("none of the headers a proxy would be believed for, and the answer's own policy in place of any the browser sent", async () => {
    const { front } = await pair();
    const sent = await raw(
      front,
      request("GET /some-page HTTP/1.1", [
        "Forwarded: for=203.0.113.9",
        "X-Forwarded-For: 203.0.113.9",
        "X-Forwarded-Host: evil.example.com",
        "X-Forwarded-Proto: https",
        "X-Forwarded-Port: 1",
        "X-Real-IP: 203.0.113.9",
        "Content-Security-Policy-Report-Only: script-src 'nonce-Zm9yZ2Vk'",
        "Content-Security-Policy: script-src 'nonce-Zm9yZ2Vk'",
        "Cookie: kept=1",
      ]),
    );
    expect(sent.body).toBe("framework");
    expect(front.framework).toHaveLength(1);
    const given = front.framework[0] ?? {};
    expect(NOT_FOR_THE_FRAMEWORK).toHaveLength(7);
    for (const name of NOT_FOR_THE_FRAMEWORK) {
      expect(given[name], name).toBeUndefined();
    }
    expect(given["cookie"]).toBe("kept=1");
    const nonce = /'nonce-([^']+)'/.exec(sent.headers["content-security-policy"]?.[0] ?? "")?.[1];
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(given["content-security-policy"]).toBe(pagePolicy(nonce as string));
    expect(sent.headers["content-security-policy"]).toEqual([pagePolicy(nonce as string)]);
  });

  test("a failure of the framework is answered 503, with one log line that says nothing of it", async () => {
    api = await standIn();
    const { createDashboardServer } = await import("./serve.ts");
    const lines: unknown[] = [];
    const server = createDashboardServer({
      config: {
        environment: "development",
        api: { secure: false, hostname: "127.0.0.1", port: api.port },
        host: "127.0.0.1",
        port: 0,
      },
      log: (line) => lines.push(line),
      framework: async () => {
        throw new Error("a path /secret and a cookie");
      },
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    const sent = await raw({ port }, request("GET /x HTTP/1.1"));
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body)).toEqual(UNAVAILABLE);
    expect(lines).toEqual([{ level: "error", event: "framework-output" }]);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });
});

describe("the dashboard's own answers", () => {
  test("the page the framework makes ahead of time is not served by name", async () => {
    const { front } = await pair();
    const sent = await raw(front, request("GET /_global-error HTTP/1.1"));
    expect(sent.status).toBe(404);
    expect(JSON.parse(sent.body).code).toBe("not-found");
    expect(sent.headers["cache-control"]).toEqual(["no-store"]);
    expect(front.framework).toEqual([]);
  });

  test("GET /healthz says the process runs, calls nothing, and is not cached", async () => {
    const { api, front } = await pair();
    const sent = await raw(front, request("GET /healthz HTTP/1.1"));
    expect(sent.status).toBe(200);
    expect(JSON.parse(sent.body)).toEqual({ status: "ok" });
    expect(sent.headers).toMatchObject({ ...SECURITY, "cache-control": ["no-store"] });
    // Exactly that target and that method: anything else is the framework's.
    for (const line of [
      "POST /healthz HTTP/1.1",
      "GET /healthz?x HTTP/1.1",
      "GET /healthz/ HTTP/1.1",
    ]) {
      expect((await raw(front, request(line))).body, line).toBe("framework");
    }
    expect(api.received()).toEqual([]);
  });

  test("the framework's image service is not served", async () => {
    const { front } = await pair();
    const sent = await raw(front, request("GET /_next/image?url=%2Fx&w=64&q=75 HTTP/1.1"));
    expect(sent.status).toBe(404);
    expect(JSON.parse(sent.body).code).toBe("not-found");
    expect(sent.headers).toMatchObject({ ...SECURITY, "cache-control": ["no-store"] });
  });
});
