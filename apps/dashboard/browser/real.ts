// The whole product on this machine, for a browser journey: the real API,
// the real worker, the stand-in for WhatsApp and the built dashboard, on a
// database the test file makes and gives (only a test may reach the
// database's own test harness; ADR 0003). Used by the journeys of the setup page and of the
// users page; the sign-in pages' journey has its own, older, set-up.
//
// The API listens on 127.0.0.1 and trusts 127.0.0.1 alone. The dashboard
// listens on 0.0.0.0 and the browser opens it at the machine's own IPv4
// address that is not internal, as a browser on another machine would.
// A machine with no such address cannot run these files.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright-core";
import { APP, environment, freePort, type Running, start } from "../test/process.ts";

const ROOT = join(APP, "..", "..");
/** The one token the stand-in for WhatsApp accepts. Plainly made up. */
export const DEMO_TOKEN = "local-only-demo-token-0123456789";
/** A token of the right form that the stand-in refuses. */
export const WRONG_TOKEN = "local-only-wrong-token-0123456789";

export interface Real {
  /** The dashboard's address, as the browser opens it. */
  readonly origin: string;
  readonly browser: Browser;
  /** The operator's part: a tenant, and an invitation for its owner. */
  readonly operatorSetsUp: (owner: string) => Promise<void>;
  /** The newest link of a kind the worker has written, once there are `count` of them. */
  readonly link: (kind: "invitation" | "reset", count: number) => Promise<string>;
  /** Waits until `read` gives something, for at most thirty seconds. */
  readonly until: <T>(
    what: string,
    read: () => T | undefined | Promise<T | undefined>,
  ) => Promise<T>;
  readonly stop: () => Promise<void>;
}

async function until<T>(
  what: string,
  read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const found = await read();
    if (found !== undefined) {
      return found;
    }
    if (Date.now() > deadline) {
      throw new Error(`waited too long for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** The database a journey runs on: the two addresses the product connects by, and how it is dropped. */
export interface OnDatabase {
  readonly appUrl: string;
  readonly crossUrl: string;
  readonly drop: () => Promise<void>;
}

export async function startReal(database: OnDatabase): Promise<Real> {
  const found = Object.values(networkInterfaces())
    .flat()
    .find((one) => one !== undefined && one.family === "IPv4" && !one.internal);
  if (found === undefined) {
    throw new Error(
      "this machine has no IPv4 address but a loopback one: the browser journeys cannot run here",
    );
  }
  const children: ChildProcess[] = [];
  let dashboard: Running | undefined;
  let browser: Browser | undefined;
  const stop = async (): Promise<void> => {
    await browser?.close();
    await dashboard?.stop();
    // Each child is waited for, so that its connections are closed before the database goes.
    await Promise.all(
      children.map(
        (child) =>
          new Promise<void>((done) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              done();
              return;
            }
            child.once("exit", () => done());
            child.kill("SIGTERM");
          }),
      ),
    );
    await database.drop();
  };
  try {
    const apiPort = await freePort();
    const mockPort = await freePort();
    const dashboardPort = await freePort();
    const origin = `http://${found.address}:${dashboardPort}`;
    const settings: Record<string, string> = {
      PSA_ENV: "development",
      PSA_DB_APP_URL: database.appUrl,
      PSA_DB_CROSS_URL: database.crossUrl,
      PSA_API_PORT: String(apiPort),
      PSA_DASHBOARD_URL: origin,
      // The address the dashboard's connections to the API come from, and no other.
      PSA_TRUSTED_PROXIES: "127.0.0.1",
      PSA_WHATSAPP_APP_SECRET: "local-only-app-signing-value",
      PSA_WHATSAPP_VERIFY_TOKEN: "local-only-verify-value",
      PSA_WHATSAPP_BASE_URL: `http://127.0.0.1:${mockPort}`,
      PSA_WHATSAPP_API_VERSION: "v27.0",
      PSA_CREDENTIAL_KEYS: "dev:local-only-credential-key-0000000000000000",
      PSA_MODEL_ADAPTER: "stand-in-script",
      PSA_MODEL_SCRIPT: "tools/demo-model-script.json",
      PSA_PROMPT_CANARY: "localonlycanary0000000000000000",
    };
    const run = (file: string, more: Record<string, string> = {}): (() => string) => {
      let output = "";
      const child = spawn(process.execPath, [file], {
        cwd: ROOT,
        env: environment({ PATH: process.env["PATH"] ?? "", ...settings, ...more }),
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
      });
      children.push(child);
      return () => output;
    };
    // The stand-in answers a credentials check: 200 for its one token, 401 for any other.
    const mock = run("apps/mock-whatsapp/src/main.ts", {
      PSA_MOCK_PORT: String(mockPort),
      PSA_MOCK_ACCESS_TOKEN: DEMO_TOKEN,
    });
    run("apps/api/src/main.ts");
    // No email settings: the worker writes each email, link and all, to its output.
    const worker = run("apps/worker/src/main.ts");
    dashboard = await start({
      PSA_ENV: "development",
      PSA_API_URL: `http://127.0.0.1:${apiPort}`,
      PSA_DASHBOARD_HOST: "0.0.0.0",
      PSA_DASHBOARD_PORT: String(dashboardPort),
    });
    await until("the API", async () =>
      (await fetch(`http://127.0.0.1:${apiPort}/readyz`).then(
        (response) => response.ok,
        () => false,
      ))
        ? true
        : undefined,
    );
    await until("the stand-in for WhatsApp", () =>
      mock().includes("listening") ? true : undefined,
    );
    const path = process.env["PSA_BROWSER"];
    browser = await chromium.launch(
      path === undefined || path === "" ? {} : { executablePath: path },
    );
    return {
      origin,
      browser,
      operatorSetsUp: (owner) =>
        new Promise((resolve, reject) => {
          execFile(
            "sh",
            ["tools/journey-setup.sh", owner],
            { cwd: ROOT, env: environment({ PATH: process.env["PATH"] ?? "", ...settings }) },
            (error, _stdout, stderr) => (error === null ? resolve() : reject(new Error(stderr))),
          );
        }),
      link: (kind, count) =>
        until(`the worker's ${kind} email`, () => {
          const links = [
            ...worker().matchAll(new RegExp(`${origin}/${kind}#[A-Za-z0-9_-]{43}`, "g")),
          ];
          return links.length >= count ? links.at(-1)?.[0] : undefined;
        }),
      until,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

const field = (on: Page, name: string) => on.locator(`#field-${name}`);
const ready = (on: Page) => on.waitForSelector('button[type="submit"]:not([disabled])');

/** Opens an invitation's link and sets a password with it. */
export async function accept(on: Page, invitation: string, password: string): Promise<void> {
  await on.goto(invitation);
  await ready(on);
  await field(on, "password").fill(password);
  await on.locator('button[type="submit"]').click();
  await on.waitForSelector('#notice[data-kind="done"]');
}

/** Signs in through the page, and waits for the page that says who is signed in. */
export async function signIn(
  on: Page,
  origin: string,
  email: string,
  password: string,
): Promise<void> {
  await on.goto(`${origin}/sign-in`);
  await ready(on);
  await field(on, "email").fill(email);
  await field(on, "password").fill(password);
  await on.locator('button[type="submit"]').click();
  await on.waitForSelector('[data-state="in"]');
}
