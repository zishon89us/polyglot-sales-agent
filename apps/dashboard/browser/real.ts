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
  /** Waits until `read` gives something, for at most twenty seconds. */
  readonly until: <T>(
    what: string,
    read: () => T | undefined | Promise<T | undefined>,
  ) => Promise<T>;
  /** Everything the API, the worker, the stand-in and the dashboard have written. */
  readonly outputs: () => string[];
  readonly stop: () => Promise<void>;
}

async function until<T>(
  what: string,
  read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  // Under a test's own thirty seconds, so that what was waited for is what the failure says.
  const deadline = Date.now() + 20_000;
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
  const children: ChildProcess[] = [];
  let dashboard: Running | undefined;
  let browser: Browser | undefined;
  /** Each step is tried whatever became of the one before; the database is dropped last, always. */
  const stop = async (): Promise<void> => {
    try {
      await browser?.close();
    } finally {
      try {
        await dashboard?.stop();
      } finally {
        try {
          // Each child is waited for, so that its connections are closed before the database
          // goes; one that does not leave when asked is made to.
          await Promise.all(
            children.map(
              (child) =>
                new Promise<void>((done) => {
                  if (child.exitCode !== null || child.signalCode !== null) {
                    done();
                    return;
                  }
                  const force = setTimeout(() => child.kill("SIGKILL"), 5000);
                  child.once("exit", () => {
                    clearTimeout(force);
                    done();
                  });
                  child.kill("SIGTERM");
                }),
            ),
          );
        } finally {
          await database.drop();
        }
      }
    }
  };
  try {
    const found = Object.values(networkInterfaces())
      .flat()
      .find((one) => one !== undefined && one.family === "IPv4" && !one.internal);
    if (found === undefined) {
      throw new Error(
        "this machine has no IPv4 address but a loopback one: the browser journeys cannot run here",
      );
    }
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
    const run = (file: string, given: Record<string, string> = settings): (() => string) => {
      let output = "";
      const child = spawn(process.execPath, [file], {
        cwd: ROOT,
        env: environment({ PATH: process.env["PATH"] ?? "", ...given }),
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
    // It is given what it needs, and nothing else of the product's: no database, no keys.
    const mock = run("apps/mock-whatsapp/src/main.ts", {
      PSA_ENV: "development",
      PSA_MOCK_PORT: String(mockPort),
      PSA_MOCK_ACCESS_TOKEN: DEMO_TOKEN,
      PSA_WHATSAPP_APP_SECRET: settings["PSA_WHATSAPP_APP_SECRET"] as string,
    });
    const api = run("apps/api/src/main.ts");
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
    ).catch((error: unknown) => {
      // What the API said on its way down is the reason, if it went down.
      throw new Error(`${error instanceof Error ? error.message : error}. It wrote: ${api()}`);
    });
    await until("the stand-in for WhatsApp", () =>
      mock().includes("listening") ? true : undefined,
    ).catch((error: unknown) => {
      throw new Error(`${error instanceof Error ? error.message : error}. It wrote: ${mock()}`);
    });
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
      outputs: () => [api(), worker(), mock(), dashboard?.output() ?? ""],
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** What a signed-in browser holds: Playwright's own shape of a cookie. */
type Cookies = Parameters<Awaited<ReturnType<Browser["newContext"]>>["addCookies"]>[0];

/**
 * NFR-P4: a page loaded five times, each in a context of its own with
 * nothing kept, on the tooling's "Fast 3G" and a processor slowed four
 * times, on a screen 360 by 640. Gives the worst largest paint with
 * every candidate of that load, and the worst time until `usable` is on the page.
 *
 * The largest paint is read after the page has settled: once `usable`
 * is there, two frames and a second and a half more (half a second was
 * not enough on a slowed processor), and then the last candidate the
 * browser has. Read at the moment `usable` appears, as the
 * sign-in pages' journey reads it (its case J10), the content that
 * `usable` itself brought is not yet painted and is missed: on the setup
 * page that gave the heading's time, 1.2 seconds, where the largest
 * paint is of the settings, over 3.
 */
export async function paintOf(
  browser: Browser,
  address: string,
  usable: string,
  cookies: Cookies,
): Promise<{ paint: number; usable: number; element: string }> {
  let worst = { paint: -1, element: "" };
  const usables: number[] = [];
  for (let load = 0; load < 5; load += 1) {
    const fresh = await browser.newContext({ viewport: { width: 360, height: 640 } });
    try {
      await fresh.addCookies(cookies);
      const tab = await fresh.newPage();
      const client = await fresh.newCDPSession(tab);
      await client.send("Network.enable");
      await client.send("Network.setCacheDisabled", { cacheDisabled: true });
      await client.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 562.5,
        downloadThroughput: (1.44 * 1024 * 1024) / 8,
        uploadThroughput: (675 * 1024) / 8,
      });
      await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await tab.goto(address, { waitUntil: "commit" });
      await tab.waitForSelector(usable, { timeout: 30_000 });
      usables.push(await tab.evaluate(() => performance.now()));
      const paint = await tab.evaluate(
        () =>
          new Promise<{ at: number; element: string }>((resolve) => {
            const settle = () => {
              type Candidate = PerformanceEntry & { element?: Element; size?: number };
              const seen: Candidate[] = [];
              const observer = new PerformanceObserver((list) => {
                seen.push(...(list.getEntries() as Candidate[]));
              });
              observer.observe({ type: "largest-contentful-paint", buffered: true });
              // The buffered candidates are given in a callback of their own: after it, the last is known.
              setTimeout(() => {
                seen.push(...(observer.takeRecords() as Candidate[]));
                observer.disconnect();
                resolve({
                  at: seen.at(-1)?.startTime ?? -1,
                  element: seen
                    .map(
                      (one) =>
                        `${one.element?.tagName ?? "?"} "${(one.element?.textContent ?? "").slice(0, 30)}" at ${Math.round(one.startTime)} ms, size ${one.size ?? "?"}`,
                    )
                    .join("; then "),
                });
              }, 1_500);
            };
            requestAnimationFrame(() => requestAnimationFrame(settle));
          }),
      );
      if (paint.at > worst.paint) {
        worst = { paint: paint.at, element: paint.element };
      }
    } finally {
      await fresh.close();
    }
  }
  return { ...worst, usable: Math.max(...usables) };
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
