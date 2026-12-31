// The users page in a real browser, against the real API, the real
// worker and a database (design note m4-u18b, section 6, "Not in these
// slices"; the plan's exit case for M4 unit U18): an owner invites an
// agent, who accepts by the emailed link, sees no users screen and
// cannot change a setting; the owner changes the agent's role and
// removes them. One run, in order.

import { AxeBuilder } from "@axe-core/playwright";
import type { BrowserContext, Page, Request, Response } from "playwright-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APP_ROLE, CROSS_ROLE } from "../../../packages/db/src/index.ts";
import { createTestDatabase } from "../../../packages/db/test/harness.ts";
import { ONLY_AN_OWNER } from "../lib/setup-messages.ts";
import { INVITED, INVITED_NOW, OWNERS_ONLY, REMOVED, ROLE_CHANGED } from "../lib/users-messages.ts";
import { accept, paintOf, type Real, signIn, startReal } from "./real.ts";

const OWNER = "owner@example.com";
const AGENT = "agent@example.com";
const OWNER_WORDS = "local-only owner words";
const AGENT_WORDS = "local-only agent words";

let real: Real;
let owners: BrowserContext;
let agents: BrowserContext;
let owner: Page;
let agent: Page;
/** Every call under /api/ the agent's browser made. */
const agentCalls: string[] = [];

beforeAll(async () => {
  const database = await createTestDatabase({ migrate: true });
  real = await startReal({
    appUrl: database.url(APP_ROLE),
    crossUrl: database.url(CROSS_ROLE),
    drop: () => database.drop(),
  });
  owners = await real.browser.newContext({ viewport: { width: 1280, height: 900 } });
  agents = await real.browser.newContext({ viewport: { width: 1280, height: 900 } });
  agents.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) {
      agentCalls.push(`${request.method()} ${url.pathname}`);
    }
  });
  owner = await owners.newPage();
  agent = await agents.newPage();
  await real.operatorSetsUp(OWNER);
  await accept(owner, await real.link("invitation", 1), OWNER_WORDS);
  await signIn(owner, real.origin, OWNER, OWNER_WORDS);
}, 120_000);

afterAll(async () => {
  await real?.stop();
});

const people = (on: Page) => on.locator('[data-region="people"]');
const rows = (on: Page) => people(on).locator(".people > li");
/** The row of an address, by its text. */
const row = (on: Page, email: string) => rows(on).filter({ hasText: email });
const notice = (on: Page) => on.locator("#users-notice p");
const again = (on: Page) => people(on).getByRole("button", { name: "Read the list again" });

async function openUsers(on: Page): Promise<void> {
  await on.goto(`${real.origin}/users`);
  await expect.poll(() => people(on).getAttribute("data-state")).toBe("here");
  await on.waitForSelector('[data-form="invite"] button[type="submit"]:not([disabled])');
}

describe("an owner invites an agent", () => {
  test("the owner's page of users: reached from the first page by its link, with the owner alone and marked", async () => {
    await owner.goto(`${real.origin}/`);
    await owner.waitForSelector('[data-state="in"]');
    await owner.getByRole("link", { name: "Users" }).click();
    await owner.waitForURL(`${real.origin}/users`);
    await expect.poll(() => people(owner).getAttribute("data-state")).toBe("here");
    expect(await rows(owner).count()).toBe(1);
    expect(await rows(owner).first().textContent()).toContain(`${OWNER} (you)`);
    expect(await rows(owner).first().textContent()).toContain("Owner");
  });

  test("inviting: the page says an email is on its way, the worker writes one with a link, and the list read again says how long the link lasts", async () => {
    await owner.waitForSelector('[data-form="invite"] button[type="submit"]:not([disabled])');
    await owner.locator("#field-email").fill(AGENT);
    await owner.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
    await expect
      .poll(() => owner.locator("#invite-notice p").first().textContent())
      .toBe(INVITED_NOW);
    await expect.poll(() => rows(owner).count()).toBe(2);
    expect(await row(owner, AGENT).getAttribute("data-status")).toBe("invited");
    expect(await row(owner, AGENT).getAttribute("data-role")).toBe("agent");
    // The second invitation the worker has written: the agent's.
    const invitation = await real.link("invitation", 2);
    await real.until("the list to say the link was made", async () => {
      await again(owner).click();
      await owner.waitForTimeout(300);
      const text = await row(owner, AGENT).textContent();
      return text?.includes(INVITED.until) === true ? true : undefined;
    });
    expect(await row(owner, AGENT).locator("time").count()).toBe(1);

    // The agent accepts with the link, in a browser of their own, and signs in.
    await accept(agent, invitation, AGENT_WORDS);
    await signIn(agent, real.origin, AGENT, AGENT_WORDS);
    expect(await agent.textContent('[data-state="in"] p')).toBe(`Signed in as ${AGENT} (agent).`);
    await again(owner).click();
    await expect.poll(() => row(owner, AGENT).getAttribute("data-status")).toBe("active");
  }, 90_000);
});

describe("what an agent can and cannot do (US-D7, 2)", () => {
  test("an agent sees no link to the users, and at its address only that the page is an owner's: the page asks no route of the users, and the document's one early question for the list is refused and never shown", async () => {
    expect(await agent.getByRole("link", { name: "Users" }).count()).toBe(0);
    expect(await agent.getByRole("link", { name: "Set up your business" }).count()).toBe(1);
    const refusals: number[] = [];
    const seen = (response: Response) => {
      if (new URL(response.url()).pathname === "/api/v1/users") {
        refusals.push(response.status());
      }
    };
    agent.on("response", seen);
    const before = agentCalls.length;
    await agent.goto(`${real.origin}/users`);
    await expect.poll(() => agent.locator("[data-owners-only]").textContent()).toBe(OWNERS_ONLY);
    expect(await agent.locator("form, ul").count()).toBe(0);
    // m4-u18d, Q3: the script cannot know the role. It asks once; the API refuses; the page takes nothing.
    await expect.poll(() => refusals).toEqual([403]);
    agent.off("response", seen);
    expect(agentCalls.slice(before).sort()).toEqual(["GET /api/v1/session", "GET /api/v1/users"]);
  });

  test("an agent can read the setup page and change nothing there: no form on the page, and the API refuses a change sent without the page", async () => {
    await agent.goto(`${real.origin}/setup`);
    await expect
      .poll(() => agent.locator('[data-region="settings"]').getAttribute("data-state"))
      .toBe("here");
    // Both parts are read before anything is said of what the page has not got.
    await expect
      .poll(() => agent.locator('[data-region="channel"]').getAttribute("data-state"))
      .toBe("here");
    expect(await agent.locator("[data-only-an-owner]").textContent()).toBe(ONLY_AN_OWNER);
    expect(await agent.locator('[data-region="settings"]').textContent()).toContain(
      "Journey Clinic",
    );
    expect(await agent.locator("form, input, select").count()).toBe(0);
    // Without the page: the agent's own session and its forgery token, as a script of theirs could send them.
    const answered = await agents.request.get(`${real.origin}/api/v1/session`);
    const token = ((await answered.json()) as { csrf_token: string }).csrf_token;
    for (const [method, path, data] of [
      ["PATCH", "/api/v1/tenant/settings", { currency: "USD" }],
      ["POST", "/api/v1/users", { email: "friend@example.com", role: "owner" }],
      ["GET", "/api/v1/users", undefined],
    ] as const) {
      const refused = await agents.request.fetch(`${real.origin}${path}`, {
        method,
        headers: { "x-csrf-token": token, origin: real.origin },
        ...(data === undefined ? {} : { data }),
      });
      expect(refused.status(), `${method} ${path}`).toBe(403);
      expect(((await refused.json()) as { code: string }).code).toBe("forbidden-role");
    }
    await owner.reload();
    await expect.poll(() => people(owner).getAttribute("data-state")).toBe("here");
    expect(await rows(owner).count()).toBe(2);
  });
});

describe("the owner changes and removes (US-D7, 3 and 6)", () => {
  test("made an owner, the former agent has the users page; made an agent again, after the question, they have not", async () => {
    await openUsers(owner);
    await row(owner, AGENT)
      .getByRole("button", { name: /Make owner/ })
      .click();
    await expect.poll(() => notice(owner).textContent()).toBe(ROLE_CHANGED);
    await expect.poll(() => row(owner, AGENT).getAttribute("data-role")).toBe("owner");
    await agent.goto(`${real.origin}/users`);
    await expect.poll(() => people(agent).getAttribute("data-state")).toBe("here");
    expect(await row(agent, AGENT).textContent()).toContain("(you)");

    await row(owner, AGENT)
      .getByRole("button", { name: /Make agent/ })
      .click();
    const question = row(owner, AGENT).locator("[data-question]");
    await expect.poll(() => question.count()).toBe(1);
    expect(await question.textContent()).toContain("Make this owner an agent?");
    await question.getByRole("button", { name: /^Make agent/ }).click();
    await expect.poll(() => row(owner, AGENT).getAttribute("data-role")).toBe("agent");
    // The former owner's page, at its next press: the API refuses, and the page becomes an agent's.
    await again(agent).click();
    await expect.poll(() => agent.locator("[data-owners-only]").count()).toBe(1);
  });

  test("the last owner who can sign in cannot make themselves an agent: the API refuses, and the page says what to do first", async () => {
    await row(owner, OWNER)
      .getByRole("button", { name: /Make agent/ })
      .click();
    const question = row(owner, OWNER).locator("[data-question]");
    await expect.poll(() => question.count()).toBe(1);
    expect(await question.textContent()).toContain("Make yourself an agent?");
    // After the refusal the page reads the list again, and holds its one lock until that is
    // answered: the next case's press must not come before.
    const read = owner.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === "/api/v1/users",
    );
    await question.getByRole("button", { name: /^Make me an agent/ }).click();
    await read;
    await expect
      .poll(() => notice(owner).textContent())
      .toBe(
        "This is the only owner who can sign in. First make another person an owner who can sign in, or invite one and wait until they have accepted.",
      );
    expect(await row(owner, OWNER).getAttribute("data-role")).toBe("owner");
  });

  test("removed, after the question, the agent's session is ended at once: the API no longer knows them, their next page is the sign-in page, and they can no longer sign in", async () => {
    await row(owner, AGENT)
      .getByRole("button", { name: /^Remove/ })
      .click();
    const question = row(owner, AGENT).locator("[data-question]");
    await expect.poll(() => question.count()).toBe(1);
    expect(await question.textContent()).toContain("Remove this person?");
    await question.getByRole("button", { name: /^Remove/ }).click();
    await expect.poll(() => notice(owner).textContent()).toBe(REMOVED);
    await expect.poll(() => rows(owner).count()).toBe(1);

    // The cookie the agent's browser still holds is no session any more.
    expect((await agents.request.get(`${real.origin}/api/v1/session`)).status()).toBe(401);
    await agent.goto(`${real.origin}/setup`);
    await agent.waitForURL(`${real.origin}/sign-in`);
    await agent.waitForSelector('button[type="submit"]:not([disabled])');
    // A page loaded afresh never knew them: it says nothing of their having been signed out.
    expect(await agent.locator("#notice").count()).toBe(0);
    await agent.locator("#field-email").fill(AGENT);
    await agent.locator("#field-password").fill(AGENT_WORDS);
    await agent.locator('button[type="submit"]').click();
    await agent.waitForSelector("#notice");
    expect(await agent.locator("#notice").textContent()).toContain(
      "The email address or the password is not right",
    );
    expect(new URL(agent.url()).pathname).toBe("/sign-in");
  });
});

describe("the checks of a main screen, held on this one too (NFR-U2, U3, P4)", () => {
  test("the owner's page of users, with an invitation waiting on it: the accessibility rules find nothing, and at 360 pixels nothing scrolls sideways", async () => {
    await openUsers(owner);
    await owner.locator("#field-email").fill("second@example.com");
    await owner.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
    await expect.poll(() => rows(owner).count()).toBe(2);
    await owner.setViewportSize({ width: 360, height: 900 });
    const found = await new AxeBuilder({ page: owner }).analyze();
    expect(found.violations.map((one) => one.id)).toEqual([]);
    expect(found.passes.length).toBeGreaterThan(5);
    const sizes = await owner.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(sizes[0]).toBeLessThanOrEqual(sizes[1] as number);
    expect(sizes[1]).toBe(360);
  });

  test("m4-u18d: one load of the owner's page asks who is signed in and for the list exactly once each, by the document's script, and leaves nothing held", async () => {
    const asked: string[] = [];
    const seen = (request: Request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/")) {
        asked.push(`${request.method()} ${pathname}`);
      }
    };
    owner.on("request", seen);
    await owner.goto(`${real.origin}/users`);
    await owner.waitForSelector('[data-region="people"][data-state="here"]');
    owner.off("request", seen);
    // Once each. Had the script not run, the property is absent; had the app not taken, twice each.
    expect(asked.sort()).toEqual(["GET /api/v1/session", "GET /api/v1/users"]);
    expect(
      await owner.evaluate(() => {
        const early = (window as never as { __psaEarly?: { asked: object } }).__psaEarly;
        return early === undefined
          ? "no script ran, or ten seconds passed"
          : Object.keys(early.asked);
      }),
    ).toEqual([]);
  });

  // Held to 3 seconds again since the page asks who is signed in, and for the
  // list, as soon as its document is read (m4-u18d; #451). The largest paint
  // is a row of the list.
  test("NFR-P4: on a slow line and a slow processor the users page's largest paint comes within 3 seconds; the time until its list is there is recorded", async () => {
    const measured = await paintOf(
      real.browser,
      `${real.origin}/users`,
      '[data-region="people"][data-state="here"]',
      await owners.cookies(),
    );
    console.info(
      `NFR-P4, worst of five: /users paint ${Math.round(measured.paint)} ms (${measured.element}), list there ${Math.round(measured.usable)} ms`,
    );
    expect(measured.candidates).toBeGreaterThanOrEqual(1);
    expect(measured.paint).toBeLessThanOrEqual(3_000);
  }, 180_000);
});
