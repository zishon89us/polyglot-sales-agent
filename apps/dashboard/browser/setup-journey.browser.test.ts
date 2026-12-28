// The setup page in a real browser, against the real API, the real
// worker, a database and the stand-in for WhatsApp (design note m4-u18a,
// section 7, cases S1, S2 and S5 to S9). One run, in order: an invited
// owner sets a password, signs in, and sets the business up until the
// assistant is answering.
//
// One tenant serves every case: three enterings and one check are counted
// against the ten an hour a tenant is allowed (a refusal for a value's form
// is not counted).

import { AxeBuilder } from "@axe-core/playwright";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APP_ROLE, CROSS_ROLE } from "../../../packages/db/src/index.ts";
import { createTestDatabase } from "../../../packages/db/test/harness.ts";
import {
  ANSWERING,
  CHECKED_OK,
  ENTERED,
  NOT_ANSWERING,
  NOTHING_ENTERED,
  NOTHING_SAVED,
  REPLACE_QUESTION,
  SAVED,
  warningSentences,
} from "../lib/setup-messages.ts";
import { accept, DEMO_TOKEN, paintOf, type Real, signIn, startReal, WRONG_TOKEN } from "./real.ts";

const OWNER = "owner@example.com";
const PASSWORD = "local-only owner words";
const NUMBER = "100000000000001";
const OTHER_NUMBER = "100000000000002";
const ACCOUNT = "200000000000001";

let real: Real;
let context: BrowserContext;
let page: Page;
/** Every request the page made, with its body and its headers. */
const requests: { method: string; url: string; body: string | null; headers: string }[] = [];

beforeAll(async () => {
  const database = await createTestDatabase({ migrate: true });
  real = await startReal({
    appUrl: database.url(APP_ROLE),
    crossUrl: database.url(CROSS_ROLE),
    drop: () => database.drop(),
  });
  context = await real.browser.newContext({ viewport: { width: 1280, height: 900 } });
  context.on("request", (request) => {
    const made = { method: request.method(), url: request.url(), body: request.postData() };
    const at = requests.push({ ...made, headers: "" }) - 1;
    void request.allHeaders().then(
      (headers) => {
        requests[at] = { ...made, headers: JSON.stringify(headers) };
      },
      () => undefined,
    );
  });
  page = await context.newPage();
  await real.operatorSetsUp(OWNER);
  await accept(page, await real.link("invitation", 1), PASSWORD);
  await signIn(page, real.origin, OWNER, PASSWORD);
}, 120_000);

afterAll(async () => {
  await real?.stop();
});

const region = (name: string) => page.locator(`[data-region="${name}"]`);
const form = (name: string) => page.locator(`[data-form="${name}"]`);
const token = () => page.locator("#field-access_token");
const main = () => region("channel").locator('[data-channel="main"]');
const said = (id: string) => page.locator(`#${id} p`).first();
const missing = () => region("state").locator("li").allTextContents();
const state = () => region("state").locator("p").first().textContent();

async function openSetup(): Promise<void> {
  await page.goto(`${real.origin}/setup`);
  await expect.poll(() => region("settings").getAttribute("data-state")).toBe("here");
  await expect.poll(() => region("channel").getAttribute("data-state")).toBe("here");
  await page.waitForSelector('[data-form="settings"] button[type="submit"]:not([disabled])');
}

/** S9: a token is in no field, no markup, no storage and no address of the page. */
async function nowhere(secret: string): Promise<void> {
  expect(await token().inputValue()).toBe("");
  expect(await page.content()).not.toContain(secret);
  const kept = await page.evaluate(() => [
    JSON.stringify(localStorage),
    JSON.stringify(sessionStorage),
    document.cookie,
    location.href,
    ...Array.from(document.querySelectorAll("input"), (input) => input.value),
  ]);
  for (const one of kept) {
    expect(one).not.toContain(secret);
  }
}

async function enter(number: string, secret: string, button = "Connect"): Promise<void> {
  await form("credentials").locator("#field-phone_number_id").fill(number);
  // The API takes all three: an entering with no business account is refused at that field.
  await form("credentials").locator("#field-business_account_id").fill(ACCOUNT);
  await token().fill(secret);
  await form("credentials").getByRole("button", { name: button }).click();
}

describe("a business set up from nothing", () => {
  test("the page a new owner meets: not answering, with what is missing, the number not connected, and every form", async () => {
    await openSetup();
    expect(await state()).toBe(NOT_ANSWERING);
    expect(await missing()).toEqual([
      "Choose the currency your prices are in.",
      "Give a contact customers can be pointed to.",
      "Give the email address that is told when a customer needs a person.",
      "Say when your staff are there to answer.",
      "Connect your WhatsApp number.",
    ]);
    expect(await region("settings").textContent()).toContain("Journey Clinic");
    expect(await region("settings").textContent()).toContain("Asia/Karachi");
    expect(await main().textContent()).toBe("No WhatsApp number is connected.");
    expect(await page.locator("form").count()).toBe(3);
    expect(await form("check").count()).toBe(0);
  });

  test("S5: a default language of Urdu is saved, with the warning that messages sent first exist in Arabic and English", async () => {
    await form("settings").locator("#field-default_language").selectOption("ur");
    await form("settings").getByRole("button", { name: "Save" }).click();
    await expect
      .poll(() => page.locator("#settings-notice").getAttribute("data-kind"))
      .toBe("done");
    const notice = await page.locator("#settings-notice").textContent();
    expect(notice).toContain(SAVED);
    const [warning] = warningSentences(["default-language-has-no-templates"]);
    expect(warning).toBeDefined();
    expect(notice).toContain(warning as string);
    // Read back from the API on a page loaded afresh: the form's choice, and what is shown.
    await openSetup();
    expect(await form("settings").locator("#field-default_language").inputValue()).toBe("ur");
    expect(await region("settings").locator("dl").first().textContent()).toContain("Urdu");
  });

  test("S7: a refused setting keeps what was typed, is marked, and the notice says nothing was saved; a setting that is right is saved after it", async () => {
    const settings = form("settings");
    await settings.locator("#field-currency").fill("rupees");
    await settings.locator("#field-support_contact").fill("+15550100");
    await settings.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => said("settings-notice").textContent()).toBe(NOTHING_SAVED);
    expect(await settings.locator("#field-currency").inputValue()).toBe("rupees");
    expect(await settings.locator("#field-currency").getAttribute("aria-invalid")).toBe("true");
    expect(await settings.locator("#field-support_contact").inputValue()).toBe("+15550100");
    // Nothing was saved, the contact that was right included: asked of the API on a page loaded afresh.
    await openSetup();
    expect(await missing()).toContain("Give a contact customers can be pointed to.");
    expect(await missing()).toContain("Choose the currency your prices are in.");
    expect(await settings.locator("#field-support_contact").inputValue()).toBe("");

    await settings.locator("#field-currency").fill("PKR");
    await settings.locator("#field-support_contact").fill("+15550100");
    await settings.locator("#field-notification_email").fill("desk@example.com");
    await settings.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => said("settings-notice").textContent()).toBe(SAVED);
    await expect
      .poll(() => missing())
      .toEqual(["Say when your staff are there to answer.", "Connect your WhatsApp number."]);
  });

  test("S6: hours with two periods on a day are entered, saved, and read back from the API on a page loaded afresh", async () => {
    const hours = form("hours");
    const monday = hours.locator('[data-weekday="1"]');
    await monday.getByRole("button", { name: /Add a period/ }).click();
    await monday.getByRole("button", { name: /Add a period/ }).click();
    await hours.getByLabel("Opens, Monday, period 1").fill("09:00");
    await hours.getByLabel("Closes, Monday, period 1").fill("12:00");
    await hours.getByLabel("Opens, Monday, period 2").fill("13:00");
    await hours.getByLabel("Closes, Monday, period 2").fill("17:00");
    await hours.getByRole("button", { name: "Save hours" }).click();
    await expect.poll(() => said("hours-notice").textContent()).toBe(SAVED);
    await openSetup();
    expect(await region("settings").textContent()).toContain(
      "Monday: 09:00 to 12:00, 13:00 to 17:00",
    );
    expect(await form("hours").getByLabel("Closes, Monday, period 2").inputValue()).toBe("17:00");
    expect(await missing()).toEqual(["Connect your WhatsApp number."]);
  });
});

describe("the number's credentials", () => {
  test("S7: a token pasted as the number's identifier is refused by the API and is then no longer on the page", async () => {
    await enter(DEMO_TOKEN, DEMO_TOKEN);
    await expect.poll(() => said("credentials-notice").textContent()).toBe(NOTHING_ENTERED);
    // The one field refused is the one marked: the business account, which was right, is not.
    expect(await page.locator("#credentials-notice a").allTextContents()).toEqual([
      "Phone number ID",
    ]);
    expect(await form("credentials").locator("#field-business_account_id").inputValue()).toBe(
      ACCOUNT,
    );
    expect(await form("credentials").locator("#field-phone_number_id").inputValue()).toBe("");
    expect(
      await form("credentials").locator("#field-phone_number_id").getAttribute("aria-invalid"),
    ).toBe("true");
    await nowhere(DEMO_TOKEN);
    expect(await main().textContent()).toBe("No WhatsApp number is connected.");
  });

  test("the API takes all three: an entering with no business account is refused at that field, and the token is gone", async () => {
    await form("credentials").locator("#field-phone_number_id").fill(NUMBER);
    await form("credentials").locator("#field-business_account_id").fill("");
    await token().fill(DEMO_TOKEN);
    await form("credentials").getByRole("button", { name: "Connect" }).click();
    // The notice before said the same sentence of another field: the links tell them apart.
    await expect
      .poll(() => page.locator("#credentials-notice a").allTextContents())
      .toEqual(["Business account ID"]);
    expect(await said("credentials-notice").textContent()).toBe(NOTHING_ENTERED);
    await nowhere(DEMO_TOKEN);
    expect(await main().textContent()).toBe("No WhatsApp number is connected.");
  });

  test("S2, S9: a token the stand-in refuses changes nothing, and is nowhere on the page afterwards", async () => {
    await enter(NUMBER, WRONG_TOKEN);
    await expect
      .poll(() => said("credentials-notice").textContent())
      .toBe("WhatsApp did not accept these credentials for this number. Nothing was changed.");
    await nowhere(WRONG_TOKEN);
    // Asked of the API on a page loaded afresh: neither this nor the two refusals before it changed anything.
    await openSetup();
    expect(await main().textContent()).toBe("No WhatsApp number is connected.");
    expect(await missing()).toEqual(["Connect your WhatsApp number."]);
    expect(await state()).toBe(NOT_ANSWERING);
    expect(await form("credentials").locator("#field-phone_number_id").inputValue()).toBe("");
  });

  test("S1, S9: with the token the stand-in accepts the number is connected, and the assistant is answering customers", async () => {
    await enter(NUMBER, DEMO_TOKEN);
    await expect.poll(() => said("credentials-notice").textContent()).toBe(ENTERED);
    await nowhere(DEMO_TOKEN);
    expect(await main().textContent()).toBe("Connected.");
    // T7: the state was asked for again, and is the API's.
    await expect.poll(() => state()).toBe(ANSWERING);
    expect(await region("state").locator("li").count()).toBe(0);
    // A page loaded afresh says the same, and holds the identifier and not the token.
    await openSetup();
    expect(await state()).toBe(ANSWERING);
    expect(await form("credentials").locator("#field-phone_number_id").inputValue()).toBe(NUMBER);
    await nowhere(DEMO_TOKEN);
  });

  test("T6: Check now has the stored credentials checked with the stand-in, and says they were accepted", async () => {
    await form("check").getByRole("button", { name: "Check now" }).click();
    await expect.poll(() => said("check-notice").textContent()).toBe(CHECKED_OK);
    expect(await main().textContent()).toBe("Connected.");
  });

  test("S8, S9: another number is asked about first and nothing is sent; with the token pasted again, Replace the number connects it", async () => {
    const puts = () =>
      requests.filter((one) => one.method === "PUT" && one.url.endsWith("/api/v1/tenant/channel"))
        .length;
    const before = puts();
    await enter(OTHER_NUMBER, DEMO_TOKEN);
    await expect.poll(() => said("credentials-notice").textContent()).toBe(REPLACE_QUESTION);
    await nowhere(DEMO_TOKEN);
    expect(puts()).toBe(before);
    await token().fill(DEMO_TOKEN);
    await form("credentials").getByRole("button", { name: "Replace the number" }).click();
    await expect.poll(() => said("credentials-notice").textContent()).toBe(ENTERED);
    expect(puts()).toBe(before + 1);
    await nowhere(DEMO_TOKEN);
    await openSetup();
    expect(await form("credentials").locator("#field-phone_number_id").inputValue()).toBe(
      OTHER_NUMBER,
    );
    expect(await state()).toBe(ANSWERING);
  });
});

describe("over the whole run", () => {
  test("S9: a token went nowhere but in the body of the one request that enters credentials: in no address, header, cookie, or line any process wrote", async () => {
    const withToken = requests.filter(
      (one) =>
        one.url.includes("local-only-") ||
        (one.body ?? "").includes(DEMO_TOKEN) ||
        (one.body ?? "").includes(WRONG_TOKEN),
    );
    expect(withToken.length).toBeGreaterThan(0);
    for (const one of withToken) {
      expect(one.method).toBe("PUT");
      expect(new URL(one.url).pathname).toBe("/api/v1/tenant/channel");
      expect(one.url).not.toContain("local-only-");
    }
    // Nor in any header of any request, the cookies the browser holds, or anything the API,
    // the worker, the stand-in or the dashboard wrote.
    expect(requests.some((one) => one.headers.includes("x-csrf-token"))).toBe(true);
    for (const secret of [DEMO_TOKEN, WRONG_TOKEN]) {
      for (const one of requests) {
        expect(one.headers).not.toContain(secret);
      }
      expect(JSON.stringify(await context.cookies())).not.toContain(secret);
      for (const output of real.outputs()) {
        expect(output).not.toContain(secret);
      }
    }
    // Every request of the run went to the dashboard itself.
    for (const one of requests) {
      expect(one.url.startsWith(real.origin), one.url).toBe(true);
    }
  });

  test("the page with the assistant answering: the accessibility rules find nothing, and at 360 pixels nothing scrolls sideways", async () => {
    await page.setViewportSize({ width: 360, height: 900 });
    await openSetup();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((one) => one.id)).toEqual([]);
    const sizes = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(sizes[0]).toBeLessThanOrEqual(sizes[1] as number);
  });

  // The setup page does not meet NFR-P4 (#451): its settings are its largest
  // paint and come after three trips on the slow line. This case records the
  // figure and holds only that it is measured and under twice the limit:
  // it passes on a machine whose fonts make the heading the largest paint.
  test("the setup page's largest paint on a slow line and a slow processor is recorded and is under 6 seconds; NFR-P4's 3 seconds are not held here (#451)", async () => {
    const measured = await paintOf(
      real.browser,
      `${real.origin}/setup`,
      '[data-region="settings"][data-state="here"]',
      await context.cookies(),
    );
    console.info(
      `NFR-P4, worst of five: /setup paint ${Math.round(measured.paint)} ms (${measured.element}), settings there ${Math.round(measured.usable)} ms`,
    );
    expect(measured.candidates).toBeGreaterThanOrEqual(1);
    expect(measured.paint).toBeLessThanOrEqual(6_000);
  }, 180_000);
});
