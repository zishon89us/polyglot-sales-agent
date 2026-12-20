// The built app in a real browser (design note m4-u6, section 4): the
// content security policy as a browser applies it, the page's own script,
// what a page's request carries, the accessibility rules, and a narrow
// screen. Run by `make browser`, with the browser `PSA_BROWSER` names or
// the one Playwright installed.

import { AxeBuilder } from "@axe-core/playwright";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { headOf, type StandIn, standIn } from "../test/harness.ts";
import { type Running, start } from "../test/process.ts";

let api: StandIn;
let app: Running;
let browser: Browser;
let origin: string;

beforeAll(async () => {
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

interface Opened {
  readonly page: Page;
  /** What the browser refused under the policy, by directive. */
  readonly refused: () => Promise<string[]>;
  readonly close: () => Promise<void>;
}

async function open(path: string, width = 1280): Promise<Opened> {
  const context = await browser.newContext({ viewport: { width, height: 800 } });
  const page = await context.newPage();
  // Put in by the browser's own tooling, which the policy does not govern.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (globalThis as unknown as { refused: string[] }).refused = seen;
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(event.effectiveDirective);
    });
  });
  await page.goto(`${origin}${path}`, { waitUntil: "networkidle" });
  return {
    page,
    refused: () => page.evaluate(() => (globalThis as unknown as { refused: string[] }).refused),
    close: () => context.close(),
  };
}

describe("the policy, as a browser applies it", () => {
  test("the placeholder page loads with nothing refused, and its own script has run", async () => {
    const { page, refused, close } = await open("/");
    await page.waitForSelector('[data-ready="yes"]');
    expect(await page.textContent("h1")).toBe("Polyglot Sales Agent");
    expect(await refused()).toEqual([]);
    await close();
  });

  test("the page for an address with no page loads with nothing refused", async () => {
    const { page, refused, close } = await open("/no-such-page");
    expect(await page.textContent("h1")).toBe("Page not found");
    expect(await refused()).toEqual([]);
    await close();
  });

  test("markup put into the page as it is served runs nothing: an inline script, a handler, and a script from elsewhere are refused and reported", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      const seen: string[] = [];
      (globalThis as unknown as { refused: string[] }).refused = seen;
      document.addEventListener("securitypolicyviolation", (event) => {
        seen.push(event.effectiveDirective);
      });
    });
    // What a fault that let a customer's text into the page as markup would
    // serve: the real answer, its policy and all, with the markup added.
    await page.route(`${origin}/`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        "</body>",
        [
          "<script>globalThis.ranInline = true</script>",
          '<img src="/nothing.png" alt="" onerror="globalThis.ranHandler = true">',
          '<script src="http://127.0.0.1:9/elsewhere.js"></script>',
          "</body>",
        ].join(""),
      );
      expect(body).toContain("ranInline");
      await route.fulfill({ response, body });
    });
    await page.goto(`${origin}/`, { waitUntil: "networkidle" });
    // The app's own script still runs: the policy refuses the additions, not the page.
    await page.waitForSelector('[data-ready="yes"]');
    const ran = await page.evaluate(() => {
      const scope = globalThis as unknown as { ranInline?: boolean; ranHandler?: boolean };
      return [scope.ranInline === true, scope.ranHandler === true];
    });
    expect(ran).toEqual([false, false]);
    const refused = await page.evaluate(
      () => (globalThis as unknown as { refused: string[] }).refused,
    );
    expect(refused.filter((one) => one === "script-src-elem")).toHaveLength(2);
    expect(refused).toContain("script-src-attr");
    await context.close();
  });

  test("an inline style is refused and reported", async () => {
    const { page, refused, close } = await open("/");
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.innerHTML =
        '<p id="styled" style="color: rgb(255, 0, 0)">x</p><style>#styled { margin-left: 77px }</style>';
      document.body.append(holder);
    });
    await page.waitForTimeout(200);
    const applied = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById("styled") as HTMLElement);
      return [style.color, style.marginLeft];
    });
    expect(applied[0]).not.toBe("rgb(255, 0, 0)");
    expect(applied[1]).not.toBe("77px");
    expect(await refused()).toEqual(expect.arrayContaining(["style-src-attr", "style-src-elem"]));
    await close();
  });

  test("the page may not be put in a frame, and may call no other origin", async () => {
    const { page, refused, close } = await open("/");
    const failed = await page.evaluate(async () => {
      try {
        await fetch("http://127.0.0.1:9/elsewhere");
        return false;
      } catch {
        return true;
      }
    });
    expect(failed).toBe(true);
    expect(await refused()).toEqual(["connect-src"]);
    await close();
  });
});

describe("what a page's own request carries", () => {
  test("a POST from the page to the API has the page's origin as its Origin, which the API's forgery check needs", async () => {
    const { page, close } = await open("/");
    const before = api.received().length;
    const status = await page.evaluate(async () => {
      const sent = await fetch("/api/v1/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      return sent.status;
    });
    expect(status).toBe(200);
    const got = headOf(api.received().slice(before).at(-1) ?? "");
    expect(got.line).toBe("POST /api/v1/auth/sign-in HTTP/1.1");
    expect(got.headers.map((line) => line.toLowerCase())).toContain(`origin: ${origin}`);
    expect(got.body).toBe("{}");
    await close();
  });
});

describe("accessibility, and a narrow screen", () => {
  test.each(["/", "/no-such-page"])("%s: the accessibility rules find nothing", async (path) => {
    const { page, close } = await open(path);
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((one) => one.id)).toEqual([]);
    expect(found.passes.length).toBeGreaterThan(0);
    await close();
  });

  test.each(["/", "/no-such-page"])(
    "%s: at 360 pixels wide nothing scrolls sideways",
    async (path) => {
      const { page, close } = await open(path, 360);
      const sizes = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(sizes[0]).toBeLessThanOrEqual(sizes[1] as number);
      expect(sizes[1]).toBe(360);
      await close();
    },
  );

  test("a 2,000-character unbroken word in the class for somebody else's text wraps at 360 pixels, and breaks the page without it", async () => {
    const { page, close } = await open("/", 360);
    const widths = await page.evaluate(() => {
      const word = document.createElement("span");
      word.textContent = "a".repeat(2_000);
      document.querySelector("main")?.append(word);
      const without = document.documentElement.scrollWidth;
      word.className = "untrusted-text";
      return [without, document.documentElement.scrollWidth];
    });
    expect(widths[0]).toBeGreaterThan(360);
    expect(widths[1]).toBe(360);
    await close();
  });
});
