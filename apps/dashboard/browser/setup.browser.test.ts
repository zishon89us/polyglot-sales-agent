// The setup page in a real browser (design note m4-u18a, section 10b):
// the built app, with the API's answers given by the test in the API's
// place. What the page shows for an owner and for an agent, a part that
// fails and is asked for again, a time as the browser writes it, the
// accessibility rules and a narrow screen. The cases against the real
// API come with the page's forms.

import { AxeBuilder } from "@axe-core/playwright";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
  type Route,
} from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type StandIn, standIn } from "../test/harness.ts";
import { type Running, start } from "../test/process.ts";

let api: StandIn;
let app: Running;
let browser: Browser;
let origin: string;

beforeAll(async () => {
  // Nothing reaches this: every call the page makes is answered by the test, below.
  api = await standIn();
  app = await start({ PSA_ENV: "development", PSA_API_URL: `http://127.0.0.1:${api.port}` });
  origin = `http://127.0.0.1:${app.port}`;
  const path = process.env["PSA_BROWSER"];
  browser = await chromium.launch(
    path === undefined || path === "" ? {} : { executablePath: path },
  );
});

afterAll(async () => {
  await browser?.close();
  await app?.stop();
  await api?.close();
});

// A name that would be markup, were it put into the page as markup.
const NAME = "Noor <img src=x onerror=alert(1)> Dental";
const TENANT = {
  id: "0190c1a0-0000-7000-8000-000000000002",
  name: NAME,
  pack: "booking",
  answering: false,
  missing: ["currency", "channel-credentials", "something-new"],
  settings: {
    name: NAME,
    time_zone: "Asia/Riyadh",
    default_language: "ar",
    template_languages: ["ar", "en"],
    support_contact: "+15550100",
    business_hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }],
  },
};
const CHANNEL = {
  connected: true,
  channel: "mock",
  phone_number_id: "100000000000001",
  business_account_id: null,
  verified: false,
  token_hint: "wxyz",
  last_checked_at: "2026-12-24T10:00:00.000Z",
  last_check_result: "rejected",
};

interface Given {
  role?: "owner" | "agent";
  /** The status and body of each call, by the end of its address; a function is asked each time. */
  tenant?: () => [number, unknown];
  channel?: () => [number, unknown];
}

/** A page whose calls to the API are answered here, and what it called. */
async function open(
  given: Given = {},
  width = 1280,
): Promise<{ page: Page; context: BrowserContext; calls: string[] }> {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const calls: string[] = [];
  const json = (route: Route, [status, body]: [number, unknown]) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push(`${request.method()} ${path}`);
    if (path === "/api/v1/session") {
      return json(route, [
        200,
        {
          user: { email: "person@example.com", role: given.role ?? "owner" },
          tenant: { name: "ignored" },
          csrf_token: "local-only-csrf",
        },
      ]);
    }
    if (path === "/api/v1/tenant") {
      return json(route, given.tenant?.() ?? [200, TENANT]);
    }
    if (path === "/api/v1/tenant/channel") {
      return json(route, given.channel?.() ?? [200, CHANNEL]);
    }
    return json(route, [404, { code: "not-found" }]);
  });
  await page.goto(`${origin}/setup`, { waitUntil: "networkidle" });
  return { page, context, calls };
}

const region = (page: Page, name: string) => page.locator(`[data-region="${name}"]`);

describe("what the setup page shows", () => {
  test("an owner: what is missing as sentences, the settings as text with a name that is markup shown as characters, and the channel's two sentences and facts; three GETs and nothing else", async () => {
    const { page, context, calls } = await open();
    try {
      await expect.poll(() => region(page, "channel").getAttribute("data-state")).toBe("here");
      expect(await page.locator("h1").textContent()).toBe("Set up your business");
      expect(await page.title()).toBe("Set up your business");
      expect(await region(page, "state").locator("li").allTextContents()).toEqual([
        "Choose the currency your prices are in.",
        "The WhatsApp number's credentials are not verified. Enter them.",
        "Something else is missing. Ask whoever runs this service.",
      ]);
      expect(await region(page, "state").textContent()).toContain(
        "The assistant is not answering customers yet.",
      );
      const settings = await region(page, "settings").textContent();
      expect(settings).toContain(NAME);
      expect(settings).toContain("Monday: 09:00 to 17:00");
      expect(settings).toContain("Tuesday: Closed");
      // The name is text: no element was made of it, and nothing of it ran.
      expect(await page.locator("img").count()).toBe(0);
      const channel = await region(page, "channel").textContent();
      expect(channel).toContain(
        "A number is connected, and its credentials are not verified. The assistant does not answer until they are.",
      );
      expect(channel).toContain(
        "WhatsApp did not accept the credentials when they were last checked or used.",
      );
      expect(channel).toContain("No business account identifier is stored.");
      expect(channel).toContain("wxyz");
      expect(await page.locator("text=Only an owner").count()).toBe(0);
      // This part of the page changes nothing: no form, no field.
      expect(await page.locator("form, input, select, textarea").count()).toBe(0);
      expect(calls.sort()).toEqual([
        "GET /api/v1/session",
        "GET /api/v1/tenant",
        "GET /api/v1/tenant/channel",
      ]);
    } finally {
      await context.close();
    }
  });

  test("P9: the time of the last check is in a time element with the API's value, written by the browser in its own zone and language", async () => {
    const { page, context } = await open();
    try {
      const time = region(page, "channel").locator("time");
      await expect.poll(() => time.textContent()).not.toBe("");
      expect(await time.getAttribute("datetime")).toBe("2026-12-24T10:00:00.000Z");
      const written = await page.evaluate(() =>
        new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
          new Date("2026-12-24T10:00:00.000Z"),
        ),
      );
      expect(await time.textContent()).toBe(written);
    } finally {
      await context.close();
    }
  });

  test("P5: an agent sees the same and is told only an owner can change these", async () => {
    const { page, context } = await open({ role: "agent" });
    try {
      await expect.poll(() => region(page, "channel").getAttribute("data-state")).toBe("here");
      expect(await page.locator("[data-only-an-owner]").textContent()).toBe(
        "Only an owner can change these.",
      );
      expect(await region(page, "settings").textContent()).toContain("Asia/Riyadh");
      expect(await page.locator("form, input, select, textarea").count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("P2, P4: a part that is not answered says so by itself, takes focus, and is asked for again by its button; the other part stays; a 200 of another shape is no answer", async () => {
    let tries = 0;
    const { page, context, calls } = await open({
      tenant: () => {
        tries += 1;
        // First a fault, then a 200 that is not a tenant, then the tenant.
        return tries === 1
          ? [503, { code: "busy" }]
          : tries === 2
            ? [200, { name: 7 }]
            : [200, TENANT];
      },
    });
    try {
      await expect.poll(() => region(page, "state").getAttribute("data-state")).toBe("failed");
      // One reading, said once: the settings' region is not drawn while it has failed.
      expect(await region(page, "settings").count()).toBe(0);
      expect(await region(page, "channel").getAttribute("data-state")).toBe("here");
      // Nothing took focus when the page was first drawn.
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");
      expect(await region(page, "state").locator(".notice").textContent()).toBe(
        "The service could not answer. Try again.",
      );
      expect(await page.locator("body").textContent()).not.toContain("Noor");

      await region(page, "state").getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => tries).toBe(2);
      await expect.poll(() => region(page, "state").getAttribute("data-state")).toBe("failed");
      expect(await page.locator("body").textContent()).not.toContain("Asia/Riyadh");
      // The button that was pressed is gone: focus is on the sentence that says it failed again.
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.textContent))
        .toBe("The service could not answer. Try again.");

      await region(page, "state").getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
      expect(await region(page, "state").locator("li").count()).toBe(3);
      // Answered: focus is on the heading of the region that was asked for again.
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("state-heading");
      // The channel was read once: asking for the tenant again did not ask for it.
      expect(calls.filter((call) => call === "GET /api/v1/tenant/channel")).toHaveLength(1);
      expect(calls.filter((call) => call === "GET /api/v1/tenant")).toHaveLength(3);
    } finally {
      await context.close();
    }
  });

  test("P2 (Gate 4, G1): shown again from the browser's own keep of it under another session, the page draws nothing it read under the first", async () => {
    let asked = 0;
    let hold: ((value: [number, unknown]) => void) | undefined;
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const json = (route: Route, [status, body]: [number, unknown]) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/session") {
        asked += 1;
        return json(route, [
          200,
          {
            user: { email: `person-${asked}@example.com`, role: "owner" },
            tenant: { name: "ignored" },
            // Another session the second time: another forgery token.
            csrf_token: `local-only-csrf-${asked}`,
          },
        ]);
      }
      if (path === "/api/v1/tenant") {
        // The first reading is answered; every later one is held until the test lets it go.
        return asked === 1
          ? json(route, [200, TENANT])
          : json(route, await new Promise<[number, unknown]>((resolve) => (hold = resolve)));
      }
      return json(route, [200, { connected: false }]);
    });
    try {
      await page.goto(`${origin}/setup`, { waitUntil: "networkidle" });
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
      expect(await page.locator("body").textContent()).toContain("Asia/Riyadh");
      // Every drawing of the page from here on is kept, so that one frame with an old value would be seen.
      await page.evaluate(() => {
        const seen: string[] = [];
        (globalThis as unknown as { seen: string[] }).seen = seen;
        new MutationObserver(() => seen.push(document.body.textContent ?? "")).observe(
          document.body,
          {
            childList: true,
            subtree: true,
            characterData: true,
          },
        );
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      await expect.poll(() => asked).toBe(2);
      await expect.poll(() => region(page, "state").getAttribute("data-state")).toBe("asking");
      const drawn = await page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
      expect(drawn.length).toBeGreaterThan(0);
      for (const body of drawn) {
        expect(body).not.toContain("Asia/Riyadh");
        expect(body).not.toContain("Noor");
      }
      hold?.([200, { ...TENANT, settings: { ...TENANT.settings, time_zone: "Asia/Karachi" } }]);
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
      const now = await page.locator("body").textContent();
      expect(now).toContain("Asia/Karachi");
      expect(now).not.toContain("Asia/Riyadh");
    } finally {
      hold?.([500, {}]);
      await context.close();
    }
  });

  test("Gate 4, G6: once one part has met the session's end, nothing of the tenant stays drawn while the page is being left", async () => {
    let end: (() => void) | undefined;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    let go: (() => void) | undefined;
    const leaving = new Promise<void>((resolve) => {
      go = resolve;
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const json = (route: Route, status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/v1/session") {
        return json(route, 200, {
          user: { email: "person@example.com", role: "owner" },
          tenant: { name: "ignored" },
          csrf_token: "local-only-csrf",
        });
      }
      if (path === "/api/v1/tenant") {
        return json(route, 200, TENANT);
      }
      await ended;
      return json(route, 401, { code: "unauthenticated" });
    });
    // The way to the sign-in page is held, so that the page being left can be looked at.
    await page.route(`${origin}/sign-in**`, async (route) => {
      await leaving;
      await route.continue();
    });
    try {
      await page.goto(`${origin}/setup`);
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
      expect(await page.locator("body").textContent()).toContain("Asia/Riyadh");
      end?.();
      await expect.poll(() => region(page, "state").getAttribute("data-state")).toBe("asking");
      expect(new URL(page.url()).pathname).toBe("/setup");
      const body = await page.locator("body").textContent();
      expect(body).not.toContain("Asia/Riyadh");
      expect(body).not.toContain("Noor");
      go?.();
      await page.waitForURL(`${origin}/sign-in`);
    } finally {
      end?.();
      go?.();
      await context.close();
    }
  });

  test("a session that has ended sends the person to the sign-in page, whichever part met it", async () => {
    const { page, context } = await open({ channel: () => [401, { code: "unauthenticated" }] });
    try {
      await page.waitForURL(`${origin}/sign-in`);
      expect(await page.locator("body").textContent()).not.toContain("Noor");
    } finally {
      await context.close();
    }
  });
});

describe("accessibility, and a narrow screen", () => {
  const STATES: Record<string, Given> = {
    "everything answered, not answering": {},
    "answering, with no number connected": {
      tenant: () => [200, { ...TENANT, answering: true, missing: [] }],
      channel: () => [200, { connected: false }],
    },
    "both parts failed": {
      tenant: () => [503, { code: "busy" }],
      channel: () => [500, {}],
    },
  };

  test.each(Object.entries(STATES))(
    "%s: the accessibility rules find nothing, and at 360 pixels nothing scrolls sideways",
    async (_name, given) => {
      const { page, context } = await open(given, 360);
      try {
        await expect
          .poll(() => region(page, "channel").getAttribute("data-state"))
          .not.toBe("asking");
        const found = await new AxeBuilder({ page }).analyze();
        expect(found.violations.map((one) => one.id)).toEqual([]);
        expect(found.passes.length).toBeGreaterThan(0);
        const sizes = await page.evaluate(() => [
          document.documentElement.scrollWidth,
          document.documentElement.clientWidth,
        ]);
        expect(sizes[0]).toBeLessThanOrEqual(sizes[1] as number);
        expect(sizes[1]).toBe(360);
      } finally {
        await context.close();
      }
    },
  );

  test("a name of 2,000 unbroken characters wraps at 360 pixels", async () => {
    const long = "N".repeat(2000);
    const { page, context } = await open(
      { tenant: () => [200, { ...TENANT, settings: { ...TENANT.settings, name: long } }] },
      360,
    );
    try {
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
      const sizes = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(sizes[0]).toBeLessThanOrEqual(sizes[1] as number);
    } finally {
      await context.close();
    }
  });
});
