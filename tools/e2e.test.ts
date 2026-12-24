// The M2 exit criterion as a test: the real programs, each started as its
// own process with settings in the environment, against a database of the
// test's own. A tenant is made and its number connected with the operator's
// commands; a message goes in through the stand-in for WhatsApp and the
// echo comes back. `docker compose up` runs the same programs with the same
// settings; CI runs this round trip against that too.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APP_ROLE, CROSS_ROLE } from "../packages/db/src/index.ts";
import { createTestDatabase, type TestDatabase } from "../packages/db/test/harness.ts";
import { dashboardCheck, echoRoundTrip } from "./e2e.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const NUMBER = "100000000000002";
const CUSTOMER = "+15550142";

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

interface Running {
  readonly child: ChildProcess;
  output: string;
  exit: Promise<number | null>;
}

let database: TestDatabase;
let settings: Record<string, string>;
let mockUrl: string;
let dashboardUrl: string;
const running: Record<string, Running> = {};

function start(name: string, file: string, extra: Record<string, string> = {}): Running {
  const child = spawn(process.execPath, [file], {
    cwd: root,
    env: { PATH: process.env["PATH"] ?? "", ...settings, ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const state: Running = {
    child,
    output: "",
    exit: new Promise((resolve) => child.once("exit", (code) => resolve(code))),
  };
  child.stdout?.on("data", (chunk: Buffer) => {
    state.output += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    state.output += chunk.toString("utf8");
  });
  running[name] = state;
  return state;
}

function ops(...argv: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["apps/ops/src/main.ts", ...argv, "--as", "end-to-end"],
      { cwd: root, env: { PATH: process.env["PATH"] ?? "", ...settings } },
      (error, stdout, stderr) => (error === null ? resolve(stdout) : reject(new Error(stderr))),
    );
  });
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  const [apiPort, mockPort, dashboardPort] = [await freePort(), await freePort(), await freePort()];
  mockUrl = `http://127.0.0.1:${mockPort}`;
  dashboardUrl = `http://127.0.0.1:${dashboardPort}`;
  settings = {
    PSA_ENV: "development",
    PSA_DB_APP_URL: database.url(APP_ROLE),
    PSA_DB_CROSS_URL: database.url(CROSS_ROLE),
    PSA_API_PORT: String(apiPort),
    // The dashboard in front of the API, both on this machine.
    PSA_DASHBOARD_URL: dashboardUrl,
    PSA_TRUSTED_PROXIES: "127.0.0.1",
    PSA_WHATSAPP_APP_SECRET: "local-only-app-signing-value",
    PSA_WHATSAPP_VERIFY_TOKEN: "local-only-verify-value",
    PSA_WHATSAPP_BASE_URL: mockUrl,
    PSA_WHATSAPP_API_VERSION: "v27.0",
    PSA_CREDENTIAL_KEYS: "dev:local-only-credential-key-0000000000000000",
    // The token the stand-in accepts, under the name the set-up script reads it by.
    PSA_DEMO_ACCESS_TOKEN: "local-only-mock-token",
    // The scripted stand-in: a question its script knows is answered from
    // it, and every other message is echoed, as the echo alone did.
    PSA_MODEL_ADAPTER: "stand-in-script",
    PSA_MODEL_SCRIPT: "tools/demo-model-script.json",
    PSA_PROMPT_CANARY: "localonlycanary0000000000000000",
    PSA_MOCK_ACCESS_TOKEN: "local-only-mock-token",
    PSA_MOCK_PORT: String(mockPort),
    PSA_MOCK_WEBHOOK_URL: `http://127.0.0.1:${apiPort}/webhooks/whatsapp`,
  };
  const created = await ops(
    "tenant",
    "create",
    "--name",
    "End To End Clinic",
    "--pack",
    "booking",
    "--time-zone",
    "Asia/Karachi",
    "--language",
    "en",
  );
  const tenant = created.replace("tenant created: ", "").trim();
  // The number is connected with credentials, which the command checks with the stand-in: it must be up first.
  const mock = start("mock", "apps/mock-whatsapp/src/main.ts");
  const mockUp = Date.now() + 20_000;
  while (
    !(await fetch(`${mockUrl}/`).then(
      () => true,
      () => false,
    ))
  ) {
    if (Date.now() > mockUp) {
      throw new Error(`e2e: the stand-in did not start: ${mock.output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await ops(
    "channel",
    "connect",
    "--tenant",
    tenant,
    "--channel",
    "whatsapp",
    "--number-id",
    NUMBER,
    "--business-account-id",
    "100000000000001",
    "--token-env",
    "PSA_DEMO_ACCESS_TOKEN",
  );
  // A tenant answers only once its profile is loaded (order of checks, step 8).
  await ops(
    "profile",
    "load",
    "--tenant",
    tenant,
    "--file",
    "packages/core/fixtures/profile.salon.en.json",
  );
  start("api", "apps/api/src/main.ts");
  start("worker", "apps/worker/src/main.ts");
  // The built app (`make check` builds it first), with its own settings and no other.
  start("dashboard", "apps/dashboard/server.ts", {
    NODE_ENV: "production",
    PSA_API_URL: `http://127.0.0.1:${apiPort}`,
    PSA_DASHBOARD_PORT: String(dashboardPort),
  });
}, 60_000);

afterAll(async () => {
  for (const state of Object.values(running)) {
    state.child.kill("SIGKILL");
  }
  await database.drop();
});

describe("the dashboard in front of the API (M4 unit U6)", () => {
  test("its page is served under its policy, and the API answers through it: nobody is signed in, and a wrong sign-in from the dashboard's own origin is a wrong sign-in, not a forgery", async () => {
    // Both must be up: the dashboard answers 503 for an API that is not listening yet.
    const deadline = Date.now() + 30_000;
    const apiReady = async (): Promise<boolean> =>
      fetch(`http://127.0.0.1:${settings["PSA_API_PORT"]}/readyz`).then(
        (response) => response.ok,
        () => false,
      );
    while (!running["dashboard"]?.output.includes('"event":"listening"') || !(await apiReady())) {
      expect(Date.now(), running["dashboard"]?.output).toBeLessThan(deadline);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(await dashboardCheck(dashboardUrl)).toEqual({ page: 200, session: 401, signIn: 401 });
  });

  test("the check fails when the API was told another origin for the dashboard, and when there is no dashboard", async () => {
    // The same dashboard, reached by a name the API was not told: the API refuses the sign-in as a forgery.
    await expect(dashboardCheck(dashboardUrl.replace("127.0.0.1", "localhost"))).rejects.toThrow(
      "e2e: the dashboard: a sign-in nobody has was answered 403 csrf-failed",
    );
    // Something else at that address, and nothing at all.
    await expect(dashboardCheck(mockUrl, 500)).rejects.toThrow("e2e: the dashboard:");
    await expect(dashboardCheck(`http://127.0.0.1:${await freePort()}`, 500)).rejects.toThrow(
      "e2e: the dashboard: nothing answered its health route",
    );
  });

  test("the check fails on a page with no policy, and on an API that lets anybody be signed in", async () => {
    // A stand-in that is healthy and serves the heading, with each fault in turn.
    const stubs: Server[] = [];
    const standIn = async (policy: boolean, session: number): Promise<string> => {
      const server = createHttpServer((request, response) => {
        if (request.url === "/healthz") {
          response.end("{}");
        } else if (request.url === "/") {
          if (policy) {
            response.setHeader(
              "content-security-policy",
              "script-src 'self' 'nonce-abc=' 'strict-dynamic'",
            );
          }
          response.end("<h1>Polyglot Sales Agent</h1>");
        } else {
          response.statusCode = session;
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ code: session === 401 ? "unauthenticated" : "ok" }));
        }
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      stubs.push(server);
      return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    };
    await expect(dashboardCheck(await standIn(false, 401))).rejects.toThrow(
      "e2e: the dashboard: its page carries no content security policy with a nonce",
    );
    await expect(dashboardCheck(await standIn(true, 200))).rejects.toThrow(
      "e2e: the dashboard: asked who is signed in, the API answered 200 ok",
    );
    // With neither fault the stand-in gets as far as the sign-in, which it answers like the session.
    await expect(dashboardCheck(await standIn(true, 401))).rejects.toThrow(
      "e2e: the dashboard: a sign-in nobody has was answered 401 unauthenticated",
    );
    for (const server of stubs) {
      server.close();
    }
  });
});

describe("the walking skeleton, end to end (M2 exit criterion)", () => {
  test("a customer's message through the stand-in for WhatsApp comes back as an echo, once", async () => {
    const first = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
    });
    // The first reply of the session tells the customer what is replying (US-C5, 1).
    expect(first.received).toBe(
      `You are chatting with an automated assistant.\n\nEcho: ${first.sent}`,
    );
    // And again, now that everything is up: a second message, a second echo, no more.
    const second = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
    });
    // Told once: the second reply is the echo alone.
    expect(second.received).toBe(`Echo: ${second.sent}`);
    const sent = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as { sent: unknown[] };
    expect(sent.sent).toHaveLength(2);
  }, 90_000);

  test("a reply that fails a check is not sent: a message with a number in it is echoed by the stand-in, and the customer gets the fallback (US-C4, 10)", async () => {
    const fallback =
      "Sorry, I could not answer that. If you would like a person to reply, tap the button below or ask for a person.";
    const blocked = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
      text: "is the haircut 5 SAR?",
      reply: fallback,
    });
    // The session's customer was told with the first echo: the fallback alone, and no echo.
    expect(blocked.received).toBe(fallback);
    const sent = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as {
      sent: { body: string }[];
    };
    expect(sent.sent.some((message) => message.body.includes("5 SAR"))).toBe(false);
  });

  test("a question the script knows is answered from the business's own data, with its price claimed and checked; a scripted wrong price is held back; a flag is acted on (M3 unit U18)", async () => {
    const ask = (text: string, reply: string) =>
      echoRoundTrip({ mockUrl, numberId: NUMBER, from: CUSTOMER, timeoutMs: 30_000, text, reply });
    // 120 SAR is the profile's price of a haircut: the claim names the service and the check lets it through.
    const grounded = await ask("How much is a haircut?", "A haircut is 120 SAR.");
    expect(grounded.received).toBe("A haircut is 120 SAR.");
    // The script says 999; the profile says 90. The customer gets the fallback and never the number.
    const fallback =
      "Sorry, I could not answer that. If you would like a person to reply, tap the button below or ask for a person.";
    const wrong = await ask("How much is a manicure?", fallback);
    expect(wrong.received).toBe(fallback);
    // The model's flag, not its words: the fixed text is what is sent.
    const fixed =
      "This is an automated assistant, not a person. If you would like a person to reply, just ask.";
    const robot = await ask("Are you a robot?", fixed);
    expect(robot.received).toBe(fixed);
    const sent = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as {
      sent: { body: string }[];
    };
    expect(sent.sent.some((message) => message.body.includes("999"))).toBe(false);
    // And the grounded answer again: one more copy, not the first one taken for it.
    const again = await ask("how much is a haircut", "A haircut is 120 SAR.");
    expect(again.received).toBe("A haircut is 120 SAR.");
    const after = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as {
      sent: { body: string }[];
    };
    expect(after.sent.filter((message) => message.body === "A haircut is 120 SAR.")).toHaveLength(
      2,
    );
  }, 120_000);

  test("after the stand-in is stopped and started again, with the database kept, a message is still echoed", async () => {
    // As `docker compose up` a second time without removing the volume. A stand-in that
    // counted its messages from 1 again would have them taken for ones already seen.
    const before = running["mock"];
    before?.child.kill("SIGKILL");
    await before?.exit;
    start("mock", "apps/mock-whatsapp/src/main.ts");
    const third = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
    });
    expect(third.received).toBe(`Echo: ${third.sent}`);
    const fourth = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
    });
    expect(fourth.received).toBe(`Echo: ${fourth.sent}`);
  }, 90_000);

  test("a message to a number no tenant has is taken and answered by nobody", async () => {
    const before = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as { sent: unknown[] };
    const response = await fetch(`${mockUrl}/mock/inbound`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phoneNumberId: "999000000000001", from: CUSTOMER, text: "anyone?" }),
    });
    expect(await response.json()).toMatchObject({ webhookStatus: 200 });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const after = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as { sent: unknown[] };
    expect(after.sent).toHaveLength(before.sent.length);
  }, 30_000);

  test("a tap on the fallback's button hands the session over: the customer is told a person will reply, the next message is not answered, and an emergency phrase still gets the emergency text (US-C6, 1 and 10)", async () => {
    const all = async () =>
      (
        (await (await fetch(`${mockUrl}/mock/sent`)).json()) as {
          sent: {
            id: string;
            to: string | null;
            body: string;
            buttons?: { id: string; title: string }[];
          }[];
        }
      ).sent;
    // A reply that fails gets the fallback, which carries the button.
    const fallback = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
      text: "is it 7 SAR then?",
      reply:
        "Sorry, I could not answer that. If you would like a person to reply, tap the button below or ask for a person.",
    });
    expect(fallback.received).toContain("Sorry");
    const withButton = (await all()).filter((message) => (message.buttons ?? []).length > 0).at(-1);
    expect(withButton?.buttons).toEqual([{ id: "core.person", title: "Talk to a person" }]);
    const before = (await all()).length;
    const tapped = await fetch(`${mockUrl}/mock/inbound`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        phoneNumberId: NUMBER,
        from: CUSTOMER,
        button: { id: "core.person", title: "Talk to a person", replyTo: withButton?.id },
      }),
    });
    expect(tapped.ok).toBe(true);
    // In or out of the demo business's hours, whenever this runs.
    const told =
      /^(A person will reply to you here\.|We are closed right now\. A person will reply after we open: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\. You can also reach us at .+\.)$/;
    await expect
      .poll(async () => (await all()).slice(before).map((message) => message.body), {
        timeout: 30_000,
        interval: 250,
      })
      .toEqual([expect.stringMatching(told)]);
    // The session is handed over: the next message is taken, and the assistant does not answer it.
    const after = (await all()).length;
    const next = await fetch(`${mockUrl}/mock/inbound`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phoneNumberId: NUMBER, from: CUSTOMER, text: "hello, anyone" }),
    });
    expect(next.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    expect((await all()).length).toBe(after);
    // An emergency phrase is read by code in a handed-over session too
    // (order of checks, step 4a): the emergency text, and no echo.
    const urgent = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
      text: "please help he is not breathing",
      reply:
        "If this is an emergency, please contact your local emergency services now. This assistant cannot help with emergencies.",
    });
    expect(urgent.received).toBe(
      "If this is an emergency, please contact your local emergency services now. This assistant cannot help with emergencies.",
    );
    expect((await all()).some((message) => message.body.includes("Echo: please help"))).toBe(false);
  }, 120_000);

  test("STOP opts the customer out by code and START back in, each with its confirmation and no echo, in a handed-over session too (US-C7, 1 and 5)", async () => {
    const stopped = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
      text: "STOP",
      reply:
        "You will get no more messages from us that you did not ask for. To get them again, tap the button below or send START.",
    });
    expect(stopped.received).toBe(
      "You will get no more messages from us that you did not ask for. To get them again, tap the button below or send START.",
    );
    const started = await echoRoundTrip({
      mockUrl,
      numberId: NUMBER,
      from: CUSTOMER,
      timeoutMs: 30_000,
      text: "Start.",
      reply: "You will get our messages again. To stop them, tap the button below or send STOP.",
    });
    expect(started.received).toBe(
      "You will get our messages again. To stop them, tap the button below or send STOP.",
    );
    const sent = (await (await fetch(`${mockUrl}/mock/sent`)).json()) as {
      sent: { body: string }[];
    };
    expect(sent.sent.some((message) => /Echo: (STOP|Start)/.test(message.body))).toBe(false);
  }, 90_000);

  test("the product is healthy and ready, and nothing it printed holds the customer's number or words", async () => {
    const api = `http://127.0.0.1:${settings["PSA_API_PORT"]}`;
    expect((await fetch(`${api}/healthz`)).status).toBe(200);
    expect((await fetch(`${api}/readyz`)).status).toBe(200);
    const printed = `${running["api"]?.output}${running["worker"]?.output}`;
    expect(printed).toContain('"service":"api","event":"listening"');
    // K3: the API says at start which keys of channel tokens it holds, by id.
    expect(running["api"]?.output).toMatch(
      /"event":"credential-keys","code":null[^\n]*"names":\["dev"\]/,
    );
    expect(printed).toContain('"service":"worker","event":"running"');
    // NFR-O2: every line each of the two wrote is the one shape, and no other.
    for (const name of ["api", "worker"]) {
      const lines = (running[name]?.output ?? "").split("\n").filter((line) => line !== "");
      expect(lines.length, name).toBeGreaterThan(0);
      for (const line of lines) {
        expect(Object.keys(JSON.parse(line)), line).toEqual([
          "time",
          "level",
          "service",
          "event",
          "code",
          "requestId",
          "tenantId",
          "conversationId",
          "jobId",
          "names",
          "n",
        ]);
        expect(line).not.toContain('"invalid"');
      }
    }
    // The run so far (US-C10, 3). Looked for: the customer's number; one
    // fragment of each message a customer sent, the title of the button
    // tapped among them, but for STOP and Start (events have "stopped" and
    // "start" in their names); and one fragment of each reply that is
    // echoed or scripted, of the fallback, the disclosure, the
    // automated-assistant text and the handover's. A fragment, not every
    // word: a line that held another part of a message would pass. Not
    // looked for at all: the emergency text and the two confirmations of
    // opting out and in.
    expect(printed).not.toMatch(
      /5550142|end to end|anyone|local-only|[Hh]aircut|[Mm]anicure|[Rr]obot|\d SAR|not breathing|Talk to a person|could not answer|not a person|chatting with|person will reply|We are closed/,
    );
  });

  test("told to stop, the worker and the API finish and exit cleanly", async () => {
    for (const name of ["worker", "api"]) {
      running[name]?.child.kill("SIGTERM");
    }
    // A second signal while it is stopping changes nothing.
    running["api"]?.child.kill("SIGINT");
    expect(await running["worker"]?.exit).toBe(0);
    expect(running["worker"]?.output).toContain('"service":"worker","event":"stopped"');
    expect(await running["api"]?.exit).toBe(0);
    const api = running["api"]?.output ?? "";
    expect(api.match(/"event":"stopped"/g)).toHaveLength(1);
    expect(api).toContain('"level":"info","service":"api","event":"stopped"');
    expect(api).toContain(`"n":{"port":${settings["PSA_API_PORT"]}}`);
    await expect(fetch(`http://127.0.0.1:${settings["PSA_API_PORT"]}/healthz`)).rejects.toThrow();
  }, 30_000);
});

describe("in production the programs themselves refuse (issue #165)", () => {
  function refused(
    file: string,
    extra: Record<string, string>,
  ): Promise<{ code: number; text: string }> {
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        [file],
        // A program that should refuse and does not would run for ever: stop it.
        {
          cwd: root,
          env: { PATH: process.env["PATH"] ?? "", ...settings, ...extra },
          timeout: 10_000,
          killSignal: "SIGKILL",
        },
        (error, stdout, stderr) =>
          resolve({
            code: error === null ? 0 : Number(error.code ?? 1),
            text: `${stdout}${stderr}`,
          }),
      );
    });
  }
  const production = { PSA_ENV: "production" };

  test("the stand-in for WhatsApp, whatever else is set", async () => {
    const result = await refused("apps/mock-whatsapp/src/main.ts", {
      ...production,
      PSA_MOCK_PORT: String(await freePort()),
    });
    expect(result).toEqual({
      code: 1,
      text: "mock-whatsapp: will not start in production: this is a development component and has no place in production\n",
    });
  });

  test("the API and the worker with the development settings, naming each and showing none", async () => {
    const api = await refused("apps/api/src/main.ts", {
      ...production,
      PSA_API_PORT: String(await freePort()),
    });
    expect(api.code).toBe(1);
    // One line, in the one shape: a code, the settings at fault and why, and no sentence.
    expect(JSON.parse(api.text)).toMatchObject({
      level: "error",
      service: "api",
      event: "could-not-start",
      code: "not-for-production",
      names: [
        "PSA_WHATSAPP_BASE_URL",
        "PSA_DB_APP_URL",
        "PSA_DB_CROSS_URL",
        "PSA_WHATSAPP_APP_SECRET",
        "PSA_WHATSAPP_VERIFY_TOKEN",
        "PSA_CREDENTIAL_KEYS",
        "PSA_DASHBOARD_URL",
        "stand-in-channel",
        "placeholder-secret",
        "no-dashboard-address",
      ],
    });
    const worker = await refused("apps/worker/src/main.ts", production);
    expect(worker.code).toBe(1);
    expect(JSON.parse(worker.text)).toMatchObject({
      service: "worker",
      event: "could-not-start",
      code: "not-for-production",
    });
    // The one channel credential for every tenant is gone (M4 unit U9); the key of each tenant's own is a placeholder here.
    expect(JSON.parse(worker.text).names).toContain("PSA_CREDENTIAL_KEYS");
    expect(JSON.parse(worker.text).names).toContain("logging-notice-writer");
    // The stand-in for the model is refused on its own account.
    expect(JSON.parse(worker.text).names).toContain("stand-in-model");
    expect(`${api.text}${worker.text}`).not.toMatch(/local-only|psa_app:|127\.0\.0\.1/);
  });

  test("no setting at all for where it runs is refused too: there is no default", async () => {
    for (const file of [
      "apps/api/src/main.ts",
      "apps/worker/src/main.ts",
      "apps/mock-whatsapp/src/main.ts",
    ]) {
      const result = await refused(file, { PSA_ENV: "" });
      expect(result.code, file).toBe(1);
      if (file.includes("mock-whatsapp")) {
        expect(result.text, file).toContain("PSA_ENV must be set to development or production");
      } else {
        expect(JSON.parse(result.text), file).toMatchObject({
          event: "could-not-start",
          code: "settings",
          names: ["PSA_ENV"],
        });
      }
    }
  });

  test("the set-up script, which makes a demo tenant, runs in development and nowhere else", async () => {
    for (const where of ["production", ""]) {
      const result = await new Promise<{ code: number; text: string }>((resolve) => {
        execFile(
          "sh",
          ["tools/dev-setup.sh"],
          {
            cwd: root,
            env: { PATH: process.env["PATH"] ?? "", ...settings, PSA_ENV: where },
            timeout: 10_000,
          },
          (error, stdout, stderr) =>
            resolve({
              code: error === null ? 0 : Number(error.code ?? 1),
              text: `${stdout}${stderr}`,
            }),
        );
      });
      expect(result).toEqual({
        code: 1,
        text: "dev-setup: PSA_ENV is not development; this script is for development only\n",
      });
    }
  });

  test("the mock listens on this machine, or on every interface for a container, and on nothing else", async () => {
    const result = await refused("apps/mock-whatsapp/src/main.ts", { PSA_MOCK_HOST: "192.0.2.7" });
    expect(result).toEqual({
      code: 1,
      text: "mock-whatsapp: PSA_MOCK_HOST is 127.0.0.1 or 0.0.0.0\n",
    });
    const port = await freePort();
    const every = start("mock-everywhere", "apps/mock-whatsapp/src/main.ts", {
      PSA_MOCK_HOST: "0.0.0.0",
      PSA_MOCK_PORT: String(port),
    });
    await expect.poll(() => every.output, { timeout: 10_000 }).toContain("listening on");
    // It says so, and does not name the one address that would look safe.
    expect(every.output).toBe(
      `mock-whatsapp: listening on EVERY interface of this machine or container, port ${port}\n`,
    );
    every.child.kill("SIGKILL");
  });
});
