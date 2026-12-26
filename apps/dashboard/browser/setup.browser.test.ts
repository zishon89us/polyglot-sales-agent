// The setup page in a real browser (design note m4-u18a, section 10b):
// the built app, with the API's answers given by the test in the API's
// place. What the page shows for an owner and for an agent, a part that
// fails and is asked for again, a time as the browser writes it, an
// owner's forms and what each sends, the token's field, the
// accessibility rules and a narrow screen. No case here is against the
// real API.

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

/**
 * How long a step that waits on the page may wait before it fails: an action on an element, a
 * reading of one, a navigation, a wait for an address. Half a case's own time, so that a case
 * waiting early for something that never comes fails saying what it waited for, and not only
 * that its time ran out (seen twice in CI, with nothing to say which step: #447). A wait that
 * begins late in a case can still outlast the case, and a step that asks the browser itself
 * (running a script in the page, closing a context) has no limit at all.
 */
const WAITS_MS = 15_000;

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
  /** A save: given what was sent, and answers. */
  save?: (sent: unknown) => [number, unknown] | Promise<[number, unknown]>;
  /** The session, asked for again after the first time. */
  roleLater?: "owner" | "agent";
  /** The forgery token of the session answered after the first time: another session's. */
  csrfLater?: string;
  /** An entering of credentials: given what was sent, and answers. */
  enter?: (sent: unknown) => Answered | Promise<Answered>;
  /** "Check now". */
  check?: () => Answered | Promise<Answered>;
}
/** A status, a body and, if any, headers. */
type Answered = [number, unknown] | [number, unknown, Record<string, string>];

/** A page whose calls to the API are answered here, and what it called. */
async function open(
  given: Given = {},
  width = 1280,
): Promise<{
  page: Page;
  context: BrowserContext;
  calls: string[];
  saves: unknown[];
  enters: unknown[];
}> {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  context.setDefaultTimeout(WAITS_MS);
  const page = await context.newPage();
  const calls: string[] = [];
  const saves: unknown[] = [];
  const enters: unknown[] = [];
  let sessions = 0;
  const json = (route: Route, [status, body, headers]: Answered) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
      ...(headers === undefined ? {} : { headers }),
    });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push(`${request.method()} ${path}`);
    if (path === "/api/v1/tenant/settings" && request.method() === "PATCH") {
      // What a change needs is there: the forgery token, and the page's own origin.
      expect(request.headers()["x-csrf-token"]).toBe("local-only-csrf");
      const sent = request.postDataJSON() as unknown;
      saves.push(sent);
      return json(route, (await given.save?.(sent)) ?? [500, {}]);
    }
    if (path === "/api/v1/session") {
      sessions += 1;
      const role = sessions > 1 && given.roleLater !== undefined ? given.roleLater : given.role;
      return json(route, [
        200,
        {
          user: { email: "person@example.com", role: role ?? "owner" },
          tenant: { name: "ignored" },
          csrf_token:
            sessions > 1 && given.csrfLater !== undefined ? given.csrfLater : "local-only-csrf",
        },
      ]);
    }
    if (path === "/api/v1/tenant") {
      return json(route, given.tenant?.() ?? [200, TENANT]);
    }
    if (path === "/api/v1/tenant/channel" && request.method() === "PUT") {
      expect(request.headers()["x-csrf-token"]).toBe("local-only-csrf");
      const sent = request.postDataJSON() as unknown;
      enters.push(sent);
      return json(route, (await given.enter?.(sent)) ?? [500, {}]);
    }
    if (path === "/api/v1/tenant/channel/check" && request.method() === "POST") {
      expect(request.headers()["x-csrf-token"]).toBe("local-only-csrf");
      return json(route, (await given.check?.()) ?? [500, {}]);
    }
    if (path === "/api/v1/tenant/channel") {
      return json(route, given.channel?.() ?? [200, CHANNEL]);
    }
    return json(route, [404, { code: "not-found" }]);
  });
  await page.goto(`${origin}/setup`, { waitUntil: "networkidle" });
  return { page, context, calls, saves, enters };
}

/** A save's answer: the settings as they now are, and the state. */
const saved = (
  settings: Record<string, unknown>,
  more: { warnings?: string[]; answering?: boolean; missing?: string[] } = {},
): [number, unknown] => [
  200,
  {
    settings: { ...TENANT.settings, ...settings },
    warnings: more.warnings ?? [],
    answering: more.answering ?? false,
    missing: more.missing ?? ["channel-credentials"],
  },
];
const form = (page: Page, name: "settings" | "hours" | "credentials" | "check") =>
  page.locator(`[data-form="${name}"]`);
// Plainly made up, and marked as such; long enough to pass for a token's form.
const TOKEN = "local-only-token-0123456789abcdef";
const OTHER = "100000000000002";
const token = (page: Page) => page.locator("#field-access_token");
const count = (calls: string[], call: string) => calls.filter((one) => one === call).length;
/** The token is in no field, no markup and no storage of the page. */
async function nowhere(page: Page): Promise<void> {
  expect(await token(page).inputValue()).toBe("");
  expect(await page.content()).not.toContain(TOKEN);
  const kept = await page.evaluate(() => [
    JSON.stringify(localStorage),
    JSON.stringify(sessionStorage),
    document.cookie,
    location.href,
    ...Array.from(document.querySelectorAll("input"), (input) => input.value),
  ]);
  for (const one of kept) {
    expect(one).not.toContain(TOKEN);
  }
}
const focused = (page: Page) => page.evaluate(() => document.activeElement?.id ?? "");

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
      expect(channel).toContain("Enter them below.");
      // An owner has four forms (settings, hours, Check now, credentials), and reading the page sent nothing but three GETs.
      expect(await page.locator("form").count()).toBe(4);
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
    context.setDefaultTimeout(WAITS_MS);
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
    context.setDefaultTimeout(WAITS_MS);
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

describe("an owner changes the settings (P6, P7)", () => {
  test("only what was changed is sent; the answer's settings and state take the page's place, the fields hold what the answer holds, and Saved is said with the warning", async () => {
    const { page, context, saves } = await open({
      save: () =>
        saved(
          { currency: "SAR", default_language: "ur" },
          {
            warnings: ["default-language-has-no-templates", "something-new"],
            missing: ["channel"],
          },
        ),
    });
    try {
      const settings = form(page, "settings");
      await settings.locator("#field-currency").fill("sar");
      await settings.locator("#field-default_language").selectOption("ur");
      await settings.getByRole("button", { name: "Save" }).click();
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual({ currency: "sar", default_language: "ur" });

      const notice = page.locator("#settings-notice");
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("done");
      expect(await notice.locator("p").allTextContents()).toEqual([
        "Saved.",
        "Messages the business sends first exist in Arabic and English. In another default language they are sent in a language you have enabled, or held back.",
      ]);
      expect(await focused(page)).toBe("settings-notice");
      // The field holds what the API now holds, not what was typed.
      expect(await settings.locator("#field-currency").inputValue()).toBe("SAR");
      // The state above is the answer's: one thing is missing now, and the text view has the currency.
      expect(await region(page, "state").locator("li").allTextContents()).toEqual([
        "Connect your WhatsApp number.",
      ]);
      expect(await region(page, "settings").locator("dl").first().textContent()).toContain("SAR");

      // Saving again with nothing changed sends nothing, and says so.
      await settings.getByRole("button", { name: "Save" }).click();
      await expect
        .poll(() => notice.locator("p").first().textContent())
        .toBe("Nothing was changed.");
      expect(saves).toHaveLength(1);
    } finally {
      await context.close();
    }
  });

  test("a refusal that names fields: nothing was saved, each field has its sentence and is marked, the notice takes focus and links to each field, and what was typed stays", async () => {
    const { page, context, saves } = await open({
      save: () => [
        422,
        {
          code: "validation-failed",
          title: "the API's own words, never shown",
          errors: [
            { field: "currency", message: "never shown" },
            { field: "support_contact", message: "never shown" },
          ],
        },
      ],
    });
    try {
      const settings = form(page, "settings");
      await settings.locator("#field-currency").fill("dollars");
      await settings.locator("#field-support_contact").fill("call us");
      await settings.locator("#field-currency").press("Enter");
      await expect.poll(() => saves.length).toBe(1);
      const notice = page.locator("#settings-notice");
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("refused");
      expect(await notice.locator("p").textContent()).toBe(
        "Nothing was saved. See each field marked.",
      );
      expect(await focused(page)).toBe("settings-notice");
      expect(
        await notice
          .locator("a")
          .evaluateAll((links) =>
            links.map((link) => [link.textContent, link.getAttribute("href")]),
          ),
      ).toEqual([
        ["Currency", "#field-currency"],
        ["Support contact", "#field-support_contact"],
      ]);
      const currency = settings.locator("#field-currency");
      expect(await currency.inputValue()).toBe("dollars");
      expect(await currency.getAttribute("aria-invalid")).toBe("true");
      expect(await page.locator("#error-currency").textContent()).toBe(
        "That is not a currency code the service knows, such as SAR.",
      );
      expect(await currency.getAttribute("aria-describedby")).toBe("error-currency");
      expect(await settings.locator("#field-support_contact").inputValue()).toBe("call us");
      expect(await settings.locator("#field-name").getAttribute("aria-invalid")).toBeNull();
      expect(await page.locator("body").textContent()).not.toContain("never shown");
      // A link moves to its field.
      await notice.locator("a").first().click();
      expect(await focused(page)).toBe("field-currency");
    } finally {
      await context.close();
    }
  });

  test("P5: an owner who is one no longer is told so, the session is asked for once, and the forms are taken away with what was typed", async () => {
    const { page, context, calls } = await open({
      roleLater: "agent",
      save: () => [403, { code: "forbidden-role" }],
    });
    try {
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => page.locator("form").count()).toBe(0);
      expect(await page.locator("[data-only-an-owner]").textContent()).toBe(
        "Only an owner can change these.",
      );
      expect(calls.filter((call) => call === "GET /api/v1/session")).toHaveLength(2);
    } finally {
      await context.close();
    }
  });

  test("a session that ended at a save sends the person to the sign-in page", async () => {
    const { page, context } = await open({ save: () => [401, { code: "unauthenticated" }] });
    try {
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await page.waitForURL(`${origin}/sign-in`);
    } finally {
      await context.close();
    }
  });
});

describe("an owner changes the hours (P6a)", () => {
  test("a period is added and one removed by buttons that send nothing; Save hours sends the whole list in the API's order, and the rows are then the answer's", async () => {
    const after = [
      { weekday: 1, opens: "09:00", closes: "17:00" },
      { weekday: 2, opens: "10:00", closes: "14:00" },
    ];
    const { page, context, saves } = await open({
      save: () => saved({ business_hours: after }),
    });
    try {
      const hours = form(page, "hours");
      const tuesday = hours.locator('[data-weekday="2"]');
      expect(await tuesday.locator("p").textContent()).toBe("Closed");
      await tuesday.getByRole("button", { name: "Add a period to Tuesday" }).click();
      await tuesday.getByLabel("Opens, Tuesday, period 1").fill("10:00");
      await tuesday.getByLabel("Closes, Tuesday, period 1").fill("14:00");
      // A second row on Monday, left empty: nobody filled it in, so it is no period.
      await hours
        .locator('[data-weekday="1"]')
        .getByRole("button", { name: /Add a period/ })
        .click();
      expect(saves).toHaveLength(0);
      await hours.getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual({ business_hours: after });
      await expect.poll(() => page.locator("#hours-notice p").textContent()).toBe("Saved.");
      // The empty row is gone: the rows are what the API holds.
      expect(await hours.locator("input").count()).toBe(4);
      expect(await region(page, "settings").locator("dl").first().textContent()).toContain(
        "Tuesday: 10:00 to 14:00",
      );

      // Removing a period sends nothing by itself.
      await tuesday.getByRole("button", { name: "Remove Tuesday, period 1" }).click();
      expect(await tuesday.locator("p").textContent()).toBe("Closed");
      expect(saves).toHaveLength(1);
    } finally {
      await context.close();
    }
  });

  test("a day takes four periods and offers no fifth; hours never set and saved empty are sent as an empty week; a refusal is one sentence at the form, with no field marked", async () => {
    const { business_hours: _hours, ...noHours } = TENANT.settings;
    let answers = 0;
    const { page, context, saves } = await open({
      tenant: () => [200, { ...TENANT, missing: ["business_hours"], settings: noHours }],
      save: () => {
        answers += 1;
        return answers === 1
          ? [
              422,
              {
                code: "validation-failed",
                errors: [{ field: "business_hours", message: "never shown" }],
              },
            ]
          : saved({ business_hours: [] }, { missing: [] });
      },
    });
    try {
      const hours = form(page, "hours");
      const monday = hours.locator('[data-weekday="1"]');
      for (let n = 0; n < 4; n += 1) {
        await monday.getByRole("button", { name: "Add a period to Monday" }).click();
      }
      expect(await monday.locator("input").count()).toBe(8);
      expect(await monday.getByRole("button", { name: /Add a period/ }).count()).toBe(0);
      await monday.getByLabel("Opens, Monday, period 1").fill("9");
      await hours.getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => saves.length).toBe(1);
      expect(saves[0]).toEqual({ business_hours: [{ weekday: 1, opens: "9", closes: "" }] });
      const notice = page.locator("#hours-notice");
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("refused");
      expect(await notice.locator("p").textContent()).toBe(
        "Nothing was saved. Hours are written like 09:00 to 17:00, two digits each. A closing is later than its opening. 24:00 can only be a closing. Hours past midnight are two periods, one on each day. Periods of one day do not overlap, and a day has at most four.",
      );
      expect(await notice.locator("a").count()).toBe(0);
      expect(await hours.locator("[aria-invalid]").count()).toBe(0);
      // What was typed stays.
      expect(await monday.getByLabel("Opens, Monday, period 1").inputValue()).toBe("9");

      // Emptied and saved: hours were never set, so the empty week is sent.
      await monday.getByLabel("Opens, Monday, period 1").fill("");
      await hours.getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => saves.length).toBe(2);
      expect(saves[1]).toEqual({ business_hours: [] });
      await expect
        .poll(() => region(page, "state").locator("[data-answering]").textContent())
        .toBe("The assistant is not answering customers yet.");
      // The save's answer takes the state's place: it lists nothing as missing.
      await expect.poll(() => region(page, "state").locator("li").count()).toBe(0);
      // Now set, and empty: saving again is nothing changed.
      await hours.getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => notice.locator("p").textContent()).toBe("Nothing was changed.");
      expect(saves).toHaveLength(2);
    } finally {
      await context.close();
    }
  });

  test("P4a: one save at a time, either way round. The form whose submit was not sent says so, what was typed in it stays, and it can be sent once the other is answered", async () => {
    const releases: (() => void)[] = [];
    const { page, context, saves } = await open({
      save: async (sent) => {
        await new Promise<void>((resolve) => releases.push(resolve));
        return saved(sent as Record<string, unknown>);
      },
    });
    try {
      const tuesday = form(page, "hours").locator('[data-weekday="2"]');
      const settingsNotice = page.locator("#settings-notice p").first();
      const hoursNotice = page.locator("#hours-notice p").first();
      const busy =
        "Another change is still being sent. Nothing was sent from here. Try again in a moment.";
      // The settings are on their way: Save hours sends nothing, and says so.
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => saves.length).toBe(1);
      await tuesday.getByRole("button", { name: /Add a period/ }).click();
      await form(page, "hours").getByLabel("Opens, Tuesday, period 1").fill("10:00");
      await form(page, "hours").getByLabel("Closes, Tuesday, period 1").fill("11:00");
      await form(page, "hours").getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => hoursNotice.textContent()).toBe(busy);
      expect(await focused(page)).toBe("hours-notice");
      expect(saves).toHaveLength(1);
      releases.shift()?.();
      await expect.poll(() => settingsNotice.textContent()).toBe("Saved.");
      // What was typed in the other form is still there, and the lock was let go: it is sent now.
      expect(await form(page, "hours").getByLabel("Opens, Tuesday, period 1").inputValue()).toBe(
        "10:00",
      );
      await form(page, "hours").getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => saves.length).toBe(2);
      // The other way round: the hours are on their way, and Save sends nothing.
      await form(page, "settings").locator("#field-currency").fill("PKR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => settingsNotice.textContent()).toBe(busy);
      // While its own save is on its way, the hours' rows cannot be added to or removed.
      expect(await tuesday.getByRole("button", { name: /Remove/ }).isDisabled()).toBe(true);
      expect(saves).toHaveLength(2);
      releases.shift()?.();
      await expect.poll(() => hoursNotice.textContent()).toBe("Saved.");
      expect(await form(page, "settings").locator("#field-currency").inputValue()).toBe("PKR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => saves.length).toBe(3);
      expect(saves[2]).toEqual({ currency: "PKR" });
      releases.shift()?.();
      await expect.poll(() => settingsNotice.textContent()).toBe("Saved.");
    } finally {
      for (const release of releases) {
        release();
      }
      await context.close();
    }
  });

  test("Gate 4, A1: a form sends what differs from what its own fields were drawn from. A save of the other form that brings somebody else's change does not make an untouched form send its old values", async () => {
    const { page, context, saves } = await open({
      save: (sent) =>
        "business_hours" in (sent as Record<string, unknown>)
          ? // Somebody else has changed the contact meanwhile: the answer to the hours' save carries it.
            saved({ ...(sent as Record<string, unknown>), support_contact: "+15550111" })
          : // And the hours, in the answer to a save of the currency.
            saved({
              ...(sent as Record<string, unknown>),
              business_hours: [{ weekday: 3, opens: "08:00", closes: "12:00" }],
            }),
    });
    try {
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => saves.length).toBe(1);
      await expect
        .poll(() => region(page, "settings").textContent())
        .toContain("Wednesday: 08:00 to 12:00");
      // The hours' form still shows Monday, as it was drawn; untouched, it sends nothing.
      await form(page, "hours").getByRole("button", { name: "Save hours" }).click();
      await expect
        .poll(() => page.locator("#hours-notice p").first().textContent())
        .toBe("Nothing was changed.");
      expect(saves).toHaveLength(1);
      // A period added there is sent with what the form shows: the owner's own list.
      await form(page, "hours")
        .locator('[data-weekday="2"]')
        .getByRole("button", { name: /Add a period/ })
        .click();
      await form(page, "hours").getByLabel("Opens, Tuesday, period 1").fill("10:00");
      await form(page, "hours").getByLabel("Closes, Tuesday, period 1").fill("11:00");
      await form(page, "hours").getByRole("button", { name: "Save hours" }).click();
      await expect.poll(() => saves.length).toBe(2);
      // The settings' form, untouched since its own save, sends nothing: not the contact it still shows.
      await expect.poll(() => page.locator("#hours-notice p").first().textContent()).toBe("Saved.");
      expect(await form(page, "settings").locator("#field-support_contact").inputValue()).toBe(
        "+15550100",
      );
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect
        .poll(() => page.locator("#settings-notice p").first().textContent())
        .toBe("Nothing was changed.");
      expect(saves).toHaveLength(2);
    } finally {
      await context.close();
    }
  });

  test("Gate 4, A7: a refusal of the two language settings marks the select and both boxes, each tied to its sentence", async () => {
    const { page, context } = await open({
      save: () => [
        422,
        {
          code: "validation-failed",
          errors: [{ field: "default_language" }, { field: "template_languages" }],
        },
      ],
    });
    try {
      const settings = form(page, "settings");
      await settings.locator("#field-default_language").selectOption("ur");
      await settings.locator("#field-template_languages-en").uncheck();
      await settings.getByRole("button", { name: "Save" }).click();
      await expect.poll(() => page.locator("#settings-notice a").count()).toBe(2);
      for (const id of ["default_language", "template_languages-ar", "template_languages-en"]) {
        const field = settings.locator(`#field-${id}`);
        expect(await field.getAttribute("aria-invalid"), id).toBe("true");
        const error = await field.getAttribute("aria-describedby");
        expect(await settings.locator(`#${error}`).count(), id).toBe(1);
      }
      // What was chosen stays.
      expect(await settings.locator("#field-default_language").inputValue()).toBe("ur");
      expect(await settings.locator("#field-template_languages-en").isChecked()).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("Gate 4, B1: another session answering with no asking between starts the page afresh; nothing read under the first is drawn", async () => {
    let tenants = 0;
    const { page, context, calls } = await open({
      csrfLater: "local-only-csrf-2",
      save: () => [403, { code: "forbidden-role" }],
      tenant: () => {
        tenants += 1;
        return tenants === 1
          ? [200, TENANT]
          : [200, { ...TENANT, settings: { ...TENANT.settings, time_zone: "Asia/Karachi" } }];
      },
    });
    try {
      await expect.poll(() => region(page, "settings").getAttribute("data-state")).toBe("here");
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
      });
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await form(page, "settings").getByRole("button", { name: "Save" }).click();
      await expect.poll(() => calls.filter((call) => call === "GET /api/v1/tenant").length).toBe(2);
      await expect.poll(() => region(page, "settings").textContent()).toContain("Asia/Karachi");
      expect(await region(page, "settings").textContent()).not.toContain("Asia/Riyadh");
      // From the moment the second session was known, no drawing held the first one's reading.
      const drawn = await page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
      const from = drawn.findIndex((body) => !body.includes("Asia/Riyadh"));
      expect(from).toBeGreaterThanOrEqual(0);
      for (const body of drawn.slice(from)) {
        expect(body).not.toContain("Asia/Riyadh");
      }
      // What was typed under the first session went with it.
      expect(await form(page, "settings").locator("#field-currency").inputValue()).toBe("");
    } finally {
      await context.close();
    }
  });
});

describe("an owner enters the number's credentials (section 5)", () => {
  test("T1, T5, T7: the three fields are sent once; the token's field is empty before the answer is in; then Connected, the status as answered, and the state asked for again without taking away what is being typed elsewhere", async () => {
    let release: ((answer: Answered) => void) | undefined;
    const held = new Promise<Answered>((resolve) => {
      release = resolve;
    });
    const { page, context, calls, enters } = await open({
      channel: () => [200, { connected: false }],
      enter: () => held,
    });
    try {
      const credentials = form(page, "credentials");
      expect(await form(page, "check").count()).toBe(0);
      expect(await token(page).inputValue()).toBe("");
      // Typed into another form, and not saved: it is still there at the end.
      await form(page, "settings").locator("#field-currency").fill("SAR");
      await credentials.locator("#field-phone_number_id").fill(" 100000000000001 ");
      await credentials.locator("#field-business_account_id").fill("200000000000001");
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect.poll(() => enters.length).toBe(1);
      expect(enters[0]).toEqual({
        phone_number_id: "100000000000001",
        business_account_id: "200000000000001",
        access_token: TOKEN,
      });
      // Not answered yet, and the token is already nowhere on the page.
      await nowhere(page);
      expect(count(calls, "GET /api/v1/tenant")).toBe(1);
      release?.([
        200,
        {
          ...CHANNEL,
          business_account_id: "200000000000001",
          verified: true,
          last_check_result: "ok",
        },
      ]);
      const notice = page.locator("#credentials-notice");
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("done");
      expect(await notice.locator("p").textContent()).toBe(
        "Connected. WhatsApp accepted these credentials.",
      );
      expect(await focused(page)).toBe("credentials-notice");
      expect(await region(page, "channel").locator('[data-channel="main"]').textContent()).toBe(
        "Connected.",
      );
      // T7: the tenant's state was asked for again, once, and the forms stayed while it was.
      await expect.poll(() => count(calls, "GET /api/v1/tenant")).toBe(2);
      expect(await form(page, "settings").locator("#field-currency").inputValue()).toBe("SAR");
      // The identifiers hold what the API answered; there is now something to check.
      expect(await credentials.locator("#field-phone_number_id").inputValue()).toBe(
        "100000000000001",
      );
      expect(await form(page, "check").count()).toBe(1);
      await nowhere(page);
      expect(enters).toHaveLength(1);
    } finally {
      release?.([500, {}]);
      await context.close();
    }
  });

  test("T1: a submit while another is on its way sends nothing and still empties the token's field", async () => {
    let release: ((answer: Answered) => void) | undefined;
    const held = new Promise<Answered>((resolve) => {
      release = resolve;
    });
    const { page, context, enters, calls } = await open({ enter: () => held });
    try {
      const credentials = form(page, "credentials");
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect.poll(() => enters.length).toBe(1);
      await token(page).fill(TOKEN);
      await token(page).press("Enter");
      const busy =
        "Another change is still being sent. Nothing was sent from here. Try again in a moment.";
      await expect.poll(() => page.locator("#credentials-notice p").textContent()).toBe(busy);
      await nowhere(page);
      expect(enters).toHaveLength(1);
      // "Check now" is under the same lock: it sends nothing either, and says so.
      await form(page, "check").getByRole("button").click();
      await expect.poll(() => page.locator("#check-notice p").textContent()).toBe(busy);
      expect(count(calls, "POST /api/v1/tenant/channel/check")).toBe(0);
      release?.([409, { code: "channel-unavailable" }]);
      await expect
        .poll(() => page.locator("#credentials-notice p").textContent())
        .toBe("WhatsApp could not be reached. Nothing was changed. Try again in a moment.");
      // The lock was let go: a check is sent now.
      await form(page, "check").getByRole("button").click();
      await expect.poll(() => count(calls, "POST /api/v1/tenant/channel/check")).toBe(1);
    } finally {
      release?.([500, {}]);
      await context.close();
    }
  });

  test("T4: another number is asked about first and nothing is sent; the token is pasted again and Replace the number sends it; after the answer the question is asked anew; the connected number is never asked about", async () => {
    const answers: Answered[] = [
      [409, { code: "credentials-rejected" }],
      [409, { code: "number-held" }],
    ];
    const { page, context, calls, enters } = await open({
      enter: () => answers.shift() ?? [500, {}],
    });
    try {
      const credentials = form(page, "credentials");
      const number = credentials.locator("#field-phone_number_id");
      const notice = page.locator("#credentials-notice p");
      expect(await number.inputValue()).toBe("100000000000001");
      // The connected number: an ordinary entering, sent at once.
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect
        .poll(() => notice.textContent())
        .toBe("WhatsApp did not accept these credentials for this number. Nothing was changed.");
      expect(enters).toHaveLength(1);
      await expect.poll(() => count(calls, "GET /api/v1/tenant")).toBe(2);

      // Another number: asked about, nothing sent, the token gone.
      await number.fill(OTHER);
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect
        .poll(() => notice.textContent())
        .toBe(
          "This replaces the connected number. Messages to the old number will then reach nobody here, and a reply still waiting will go out from the new number. To go on, paste the token again and press Replace the number.",
        );
      expect(await focused(page)).toBe("credentials-notice");
      await nowhere(page);
      expect(await number.inputValue()).toBe(OTHER);
      await page.waitForTimeout(200);
      expect(enters).toHaveLength(1);
      expect(count(calls, "GET /api/v1/tenant")).toBe(2);

      // Pasted again, and confirmed by the button that now says what it does.
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Replace the number" }).click();
      await expect.poll(() => enters.length).toBe(2);
      expect(enters[1]).toEqual({
        phone_number_id: OTHER,
        business_account_id: "",
        access_token: TOKEN,
      });
      await expect
        .poll(() => notice.textContent())
        .toBe(
          "This number is connected to another business on this service. Nothing was changed. If that is a mistake, ask whoever runs this service.",
        );
      await nowhere(page);
      // The confirmation was for that submit only: the same number again is asked about again.
      expect(await credentials.getByRole("button", { name: "Connect" }).count()).toBe(1);
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect
        .poll(() => notice.textContent())
        .toContain("This replaces the connected number.");
      // Asked about one number and then another typed: asked again, not sent.
      await number.fill("100000000000003");
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Replace the number" }).click();
      await page.waitForTimeout(300);
      expect(enters).toHaveLength(2);
      await nowhere(page);
    } finally {
      await context.close();
    }
  });

  test("T4 (Gate 4, C3): a status that takes the old one's place between the question and the confirmation makes the question new", async () => {
    const { page, context, enters } = await open({
      check: () => [200, { ...CHANNEL, last_check_result: "indeterminate" }],
    });
    try {
      const credentials = form(page, "credentials");
      const notice = page.locator("#credentials-notice p");
      await credentials.locator("#field-phone_number_id").fill(OTHER);
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect
        .poll(() => notice.textContent())
        .toContain("This replaces the connected number.");
      expect(await credentials.getByRole("button", { name: "Replace the number" }).count()).toBe(1);
      // A check is answered: the status on the page is another.
      await form(page, "check").getByRole("button", { name: "Check now" }).click();
      await expect
        .poll(() => page.locator("#check-notice p").textContent())
        .toBe("The last check got no clear answer from WhatsApp.");
      // The confirmation has lapsed: the button says so, and a submit asks again and sends nothing.
      await expect.poll(() => credentials.getByRole("button", { name: "Connect" }).count()).toBe(1);
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect.poll(() => focused(page)).toBe("credentials-notice");
      await expect
        .poll(() => credentials.getByRole("button", { name: "Replace the number" }).count())
        .toBe(1);
      await nowhere(page);
      expect(enters).toHaveLength(0);
    } finally {
      await context.close();
    }
  });

  test("T5, T5a: a 422 marks each field named, with the page's own sentence, and empties a refused identifier; a 429 says when to try again; a 401 goes to the sign-in page", async () => {
    const answers: Answered[] = [
      [
        422,
        {
          code: "validation-failed",
          errors: [
            { field: "phone_number_id", message: "never shown" },
            { field: "access_token", message: "never shown" },
          ],
        },
      ],
      [429, { code: "rate-limited" }, { "retry-after": "120" }],
      [401, { code: "unauthenticated" }],
    ];
    const { page, context, enters } = await open({
      channel: () => [200, { connected: false }],
      enter: () => answers.shift() ?? [500, {}],
    });
    try {
      const credentials = form(page, "credentials");
      const number = credentials.locator("#field-phone_number_id");
      const account = credentials.locator("#field-business_account_id");
      const notice = page.locator("#credentials-notice");
      // A token pasted into the wrong field: sent as it is, refused by the API, and then gone from the screen.
      await number.fill(TOKEN);
      await account.fill("200000000000001");
      await token(page).fill("short");
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("refused");
      expect(await notice.locator("p").textContent()).toBe(
        "Nothing was changed. See each field marked.",
      );
      expect(await notice.locator("a").allTextContents()).toEqual([
        "Phone number ID",
        "Access token",
      ]);
      expect(await number.inputValue()).toBe("");
      expect(await account.inputValue()).toBe("200000000000001");
      await nowhere(page);
      expect(await number.getAttribute("aria-invalid")).toBe("true");
      expect(await credentials.locator("#error-phone_number_id").textContent()).toBe(
        "An identifier is 5 to 20 digits, as WhatsApp shows it.",
      );
      expect(await account.getAttribute("aria-invalid")).toBeNull();
      expect(await token(page).getAttribute("aria-describedby")).toBe(
        "token-hint error-access_token",
      );
      expect(await credentials.locator("#error-access_token").textContent()).toBe(
        "That does not look like an access token: it has no spaces and is at least 20 characters.",
      );
      expect(await page.locator("body").textContent()).not.toContain("never shown");
      // A link of the notice goes to its field.
      await notice.getByRole("link", { name: "Access token" }).click();
      expect(await page.evaluate(() => location.hash)).toBe("#field-access_token");

      await number.fill("100000000000001");
      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await expect
        .poll(() => notice.locator("p").textContent())
        .toBe("Too many requests. Try again in 2 minutes.");
      // The marks of the refusal before are gone with it.
      expect(await credentials.locator("[aria-invalid]").count()).toBe(0);
      await nowhere(page);

      await token(page).fill(TOKEN);
      await credentials.getByRole("button", { name: "Connect" }).click();
      await page.waitForURL(`${origin}/sign-in`);
      expect(enters).toHaveLength(3);
    } finally {
      await context.close();
    }
  });

  test("T6, T7: Check now sends one request with nothing of the credentials' form, leaves that form's fields alone, shows the status answered and asks for the state again; a 429 with no time says later", async () => {
    const answers: Answered[] = [
      [200, { ...CHANNEL, verified: true, last_check_result: "ok" }],
      [200, { ...CHANNEL, verified: true, last_check_result: "indeterminate" }],
      [429, { code: "rate-limited" }],
      [409, { code: "not-connected" }],
    ];
    const { page, context, calls } = await open({ check: () => answers.shift() ?? [500, {}] });
    try {
      const check = form(page, "check").getByRole("button", { name: "Check now" });
      const notice = page.locator("#check-notice");
      const main = region(page, "channel").locator('[data-channel="main"]');
      // Typed and not sent: a check does not touch it.
      await token(page).fill(TOKEN);
      await check.click();
      await expect.poll(() => notice.getAttribute("data-kind")).toBe("done");
      expect(await notice.locator("p").textContent()).toBe(
        "WhatsApp accepted the stored credentials.",
      );
      expect(await focused(page)).toBe("check-notice");
      expect(await main.textContent()).toBe("Connected.");
      expect(count(calls, "POST /api/v1/tenant/channel/check")).toBe(1);
      expect(count(calls, "PUT /api/v1/tenant/channel")).toBe(0);
      await expect.poll(() => count(calls, "GET /api/v1/tenant")).toBe(2);
      expect(await token(page).inputValue()).toBe(TOKEN);

      await check.click();
      await expect
        .poll(() => notice.locator("p").textContent())
        .toBe("The last check got no clear answer from WhatsApp.");
      expect(await notice.getAttribute("data-kind")).toBe("refused");

      await check.click();
      await expect
        .poll(() => notice.locator("p").textContent())
        .toBe("Too many requests. Try again later.");
      await check.click();
      await expect
        .poll(() => notice.locator("p").textContent())
        .toBe("There are no stored credentials to check.");
      await expect.poll(() => count(calls, "GET /api/v1/tenant")).toBe(5);
      expect(await token(page).inputValue()).toBe(TOKEN);
    } finally {
      await context.close();
    }
  });

  test("the token's field asks to be left alone and cannot be shown", async () => {
    const { page, context } = await open();
    try {
      const field = token(page);
      expect(await field.getAttribute("type")).toBe("password");
      expect(await field.getAttribute("name")).toBe("channel-access-token");
      expect(await field.getAttribute("autocomplete")).toBe("off");
      expect(await field.getAttribute("data-lpignore")).toBe("true");
      expect(await field.getAttribute("data-1p-ignore")).toBe("");
      expect(await field.getAttribute("data-bwignore")).toBe("");
      // No control of the form changes the field's type: there is one button, the submit.
      expect(await form(page, "credentials").locator("button").count()).toBe(1);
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
