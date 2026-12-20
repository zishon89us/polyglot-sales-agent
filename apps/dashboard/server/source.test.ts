// What the API counts as a request's source when it comes through the
// dashboard (design note m4-u6, section 3, cases S1 to S5), and what the
// API's own router makes of a target with dot segments (P19). The API is
// the real `createApiServer`, on 127.0.0.1; the dashboard listens on
// 127.0.0.2; the client binds 127.0.0.3. Linux gives those addresses
// without set-up; where they cannot be used this file fails.

import type { AddressInfo } from "node:net";
import { createApiServer } from "@polyglot-sales-agent/api";
import { afterEach, describe, expect, test } from "vitest";
import { type Dashboard, dashboard, raw, request } from "../test/harness.ts";

const CLIENT = "127.0.0.3";
const DASHBOARD = "127.0.0.2";
let close: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const one of close.reverse()) {
    await one();
  }
  close = [];
});

/** The real API, with a route that answers what it counts, behind the dashboard. */
async function behind(trusted: readonly string[]): Promise<{ front: Dashboard; apiPort: number }> {
  const api = createApiServer({ trustedProxies: trusted });
  api.get("/api/v1/whoami", { config: { role: "public" } }, async (request) => ({
    counted: request.ip,
    peer: request.socket.remoteAddress,
  }));
  api.post("/webhooks/whatsapp", async () => ({ reached: "the webhook" }));
  await api.listen({ host: "127.0.0.1", port: 0 });
  close.push(() => api.close());
  const apiPort = (api.server.address() as AddressInfo).port;
  const front = await dashboard(apiPort, { host: DASHBOARD });
  close.push(front.close);
  return { front, apiPort };
}

const ask = async (
  to: { host?: string; port: number },
  headers: string[] = [],
): Promise<{ counted: string; peer: string }> =>
  JSON.parse(
    (await raw(to, request("GET /api/v1/whoami HTTP/1.1", headers), { localAddress: CLIENT })).body,
  );

describe("the source the API counts", () => {
  test("the dashboard's connection to the API comes from 127.0.0.1, which is the address the API must trust, and not the one the dashboard listens on", async () => {
    const { front } = await behind(["127.0.0.1"]);
    expect((await ask(front)).peer).toBe("127.0.0.1");
    expect(front.host).toBe(DASHBOARD);
  });

  test("S1 to S3: the browser's own address is counted, whatever forwarding header it sends", async () => {
    const { front } = await behind(["127.0.0.1"]);
    expect((await ask(front)).counted).toBe(CLIENT);
    expect((await ask(front, ["X-Forwarded-For: 203.0.113.9"])).counted).toBe(CLIENT);
    // Naming the trusted address itself gains nothing.
    expect((await ask(front, ["X-Forwarded-For: 203.0.113.9, 127.0.0.1"])).counted).toBe(CLIENT);
    expect((await ask(front, ["X-Forwarded-For: not-an-address"])).counted).toBe(CLIENT);
  });

  test("S4, the wrong setting shown to be wrong: an API that trusts the network the browser is in counts what the browser says", async () => {
    const { front } = await behind(["127.0.0.0/8"]);
    expect((await ask(front, ["X-Forwarded-For: 203.0.113.9"])).counted).toBe("203.0.113.9");
  });

  test("the other wrong setting: an API that does not trust the dashboard counts the dashboard for everybody", async () => {
    const { front } = await behind([]);
    expect((await ask(front, ["X-Forwarded-For: 203.0.113.9"])).counted).toBe("127.0.0.1");
  });

  test("S5: sent straight to the API and not through the dashboard, a forwarding header is not believed", async () => {
    const { apiPort } = await behind(["127.0.0.1"]);
    expect((await ask({ port: apiPort }, ["X-Forwarded-For: 203.0.113.9"])).counted).toBe(CLIENT);
  });
});

describe("a target under /api/ that points elsewhere (P19)", () => {
  test("the API's router resolves no dot segment and no doubled slash: each is its 404", async () => {
    const { front } = await behind(["127.0.0.1"]);
    for (const target of [
      "/api/../webhooks/whatsapp",
      "/api/%2e%2e/webhooks/whatsapp",
      "/api/..%2fwebhooks/whatsapp",
      "/api//v1/whoami",
      "/api/v1/../v1/whoami",
    ]) {
      const sent = await raw(
        front,
        request(`POST ${target} HTTP/1.1`, ["Origin: https://x.example.com", "Content-Length: 0"]),
      );
      // Under /api/v1 the API's guard refuses a change from another origin before it says there is no route.
      expect(sent.status, target).toBe(target.startsWith("/api/v1/") ? 403 : 404);
      expect(sent.body, target).not.toContain("the webhook");
      expect(sent.body, target).not.toContain("counted");
    }
  });
});
