// The users page in a real browser (design note m4-u18b, section 6),
// with the API's answers given by the test: what an owner and an agent
// see, what each button sends and when, the list read again before a
// question and after a change, and what happens to an owner who changes
// their own row. No case here is against the real API.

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

const id = (n: number) => `0190c1a0-0000-7000-8000-00000000000${n}`;
interface Listed {
  id: string;
  email: string;
  role: "owner" | "agent";
  status: "invited" | "active";
  invitation_expires_at?: string | null;
}
const ME: Listed = { id: id(1), email: "me@example.com", role: "owner", status: "active" };
const OWNER: Listed = { id: id(2), email: "other@example.com", role: "owner", status: "active" };
const AGENT: Listed = { id: id(3), email: "agent@example.com", role: "agent", status: "active" };
// An address that would be markup, were it put into the page as markup.
const ODD = '"<b>x</b>"@example.com';
const UNSENT: Listed = {
  id: id(4),
  email: ODD,
  role: "agent",
  status: "invited",
  invitation_expires_at: null,
};
const LASTS: Listed = {
  id: id(5),
  email: "soon@example.com",
  role: "owner",
  status: "invited",
  invitation_expires_at: "2999-01-01T10:00:00.000Z",
};
const RAN_OUT: Listed = {
  id: id(6),
  email: "late@example.com",
  role: "agent",
  status: "invited",
  invitation_expires_at: "2020-01-01T10:00:00.000Z",
};

type Answered = [number, unknown] | [number, unknown, Record<string, string>];
interface Given {
  /** The session's answer, by how many times it has been asked (from 1). */
  session?: (asked: number) => Answered;
  /** The list, by how many times it has been asked (from 1). */
  users?: (asked: number) => Answered | Promise<Answered>;
  invite?: (sent: unknown) => Answered | Promise<Answered>;
  change?: (user: string, sent: unknown) => Answered | Promise<Answered>;
  remove?: (user: string) => Answered | Promise<Answered>;
}
const session = (role: "owner" | "agent", csrf = "local-only-csrf"): Answered => [
  200,
  { user: { id: ME.id, email: ME.email, role, status: "active" }, csrf_token: csrf },
];

async function open(
  given: Given = {},
  width = 1280,
): Promise<{
  page: Page;
  context: BrowserContext;
  calls: string[];
  sent: unknown[];
}> {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  context.setDefaultTimeout(WAITS_MS);
  const page = await context.newPage();
  const calls: string[] = [];
  const sent: unknown[] = [];
  let sessions = 0;
  let lists = 0;
  const json = (route: Route, [status, body, headers]: Answered) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: body === undefined ? "" : JSON.stringify(body),
      ...(headers === undefined ? {} : { headers }),
    });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    calls.push(`${method} ${path}`);
    if (path === "/api/v1/session") {
      sessions += 1;
      return json(route, given.session?.(sessions) ?? session("owner"));
    }
    if (method !== "GET") {
      expect(request.headers()["x-csrf-token"]).toBe("local-only-csrf");
    }
    if (path === "/api/v1/users" && method === "GET") {
      lists += 1;
      return json(route, (await given.users?.(lists)) ?? [200, [ME, OWNER, AGENT]]);
    }
    if (path === "/api/v1/users" && method === "POST") {
      const body = request.postDataJSON() as unknown;
      sent.push(body);
      return json(route, (await given.invite?.(body)) ?? [500, {}]);
    }
    const user = /^\/api\/v1\/users\/([^/]+)$/.exec(path)?.[1];
    if (user !== undefined && method === "PATCH") {
      const body = request.postDataJSON() as unknown;
      sent.push(body);
      return json(route, (await given.change?.(user, body)) ?? [500, {}]);
    }
    if (user !== undefined && method === "DELETE") {
      expect(request.postData()).toBeNull();
      return json(route, (await given.remove?.(user)) ?? [500, {}]);
    }
    return json(route, [404, { code: "not-found" }]);
  });
  await page.goto(`${origin}/users`, { waitUntil: "networkidle" });
  return { page, context, calls, sent };
}

const count = (calls: string[], call: string) => calls.filter((one) => one === call).length;
const LIST = "GET /api/v1/users";
const people = (page: Page) => page.locator('[data-region="people"]');
const row = (page: Page, nth: number) =>
  people(page)
    .locator(".people > li")
    .nth(nth - 1);
const here = (page: Page) =>
  expect.poll(() => people(page).getAttribute("data-state")).toBe("here");
const notice = (page: Page) => page.locator("#users-notice p");
const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at === null ? "" : at.id || at.getAttribute("data-question") || at.tagName;
  });
const button = (page: Page, nth: number, name: string | RegExp) =>
  row(page, nth).getByRole("button", { name });

describe("what the page shows", () => {
  test("an owner: each person in the API's order with address, role and, if invited, the line that fits; the owner's own row marked; no identifier in the page; one reading", async () => {
    const all = [ME, OWNER, AGENT, UNSENT, LASTS, RAN_OUT];
    const { page, context, calls } = await open({ users: () => [200, all] });
    try {
      await here(page);
      const rows = await people(page).locator(".people > li").allTextContents();
      expect(rows).toHaveLength(6);
      expect(rows[0]).toContain("me@example.com (you)");
      expect(rows[0]).toContain("Owner");
      expect(rows.slice(1).some((text) => text.includes("(you)"))).toBe(false);
      expect(rows[2]).toContain("agent@example.com");
      expect(rows[2]).toContain("Agent");
      // The odd address as characters, and no element made of it.
      expect(rows[3]).toContain(ODD);
      expect(await people(page).locator("b").count()).toBe(0);
      expect(rows[3]).toContain(
        "Invited. No link has been emailed so far. If this stays, send a new link.",
      );
      expect(rows[4]).toContain("Invited. The link lasts until ");
      const when = row(page, 5).locator("time");
      expect(await when.getAttribute("datetime")).toBe("2999-01-01T10:00:00.000Z");
      expect(await when.textContent()).toBe(
        await page.evaluate(() =>
          new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
            new Date("2999-01-01T10:00:00.000Z"),
          ),
        ),
      );
      expect(rows[5]).toContain("Invited. The link has run out. Send a new one.");
      // The buttons by row: an active owner, an active agent, an invited person.
      const names = async (nth: number) =>
        (await row(page, nth).getByRole("button").allTextContents()).map((text) =>
          text.replace(/\s+/g, " "),
        );
      expect(await names(2)).toEqual(["Make agent other@example.com", "Remove other@example.com"]);
      expect(await names(3)).toEqual(["Make owner agent@example.com", "Remove agent@example.com"]);
      expect(await names(4)).toEqual([
        `Make owner ${ODD}`,
        `Send a new link ${ODD}`,
        `Take back invitation ${ODD}`,
      ]);
      // W2: no identifier anywhere in the page; W13: no address in any attribute.
      const markup = await page.content();
      expect(markup).not.toContain("0190c1a0");
      for (const user of all) {
        expect(markup.split(`"${user.email}"`).length, user.email).toBe(1);
      }
      expect(await page.locator(`[aria-label], [title]`).count()).toBe(0);
      expect(calls).toEqual(["GET /api/v1/session", LIST]);
      // W15: nothing of it kept by the browser.
      expect(
        await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage)),
      ).toBe("{}{}");
    } finally {
      await context.close();
    }
  });

  test("W3: for an agent the page asks no route of the users; the document's script asks for the list once (m4-u18d) and nothing of its answer is shown; the page says it is an owner's, and has no list and no form", async () => {
    const { page, context, calls } = await open({ session: () => session("agent") });
    try {
      await expect
        .poll(() => page.locator("[data-owners-only]").textContent())
        .toBe("Only an owner can see and change the users.");
      expect(await page.locator("form, ul, [data-region]").count()).toBe(0);
      await page.waitForTimeout(200);
      // The script cannot know the role: it asks for both when the document is read. The page takes
      // the session's answer and never the list's; the stand-in here answers a list, and none is drawn.
      expect([...calls].sort()).toEqual(["GET /api/v1/session", "GET /api/v1/users"]);
      // Nothing took focus: the person came here as an agent, not by a change of their own.
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");
    } finally {
      await context.close();
    }
  });

  test("W5, W6: a list without the person's own row, and a list that fails, show the generic sentence and no person; Try again reads again; no form until the list is here", async () => {
    const answers: Answered[] = [
      [200, [OWNER, AGENT]],
      [503, { code: "busy" }],
      [200, [ME, AGENT]],
    ];
    const { page, context, calls } = await open({ users: () => answers.shift() ?? [500, {}] });
    try {
      await expect.poll(() => people(page).getAttribute("data-state")).toBe("failed");
      expect(await people(page).textContent()).toContain(
        "The service could not answer. Try again.",
      );
      expect(await page.locator("body").textContent()).not.toContain("other@example.com");
      expect(await page.locator("form").count()).toBe(0);
      await people(page).getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => count(calls, LIST)).toBe(2);
      await expect.poll(() => people(page).getAttribute("data-state")).toBe("failed");
      await people(page).getByRole("button", { name: "Try again" }).click();
      await here(page);
      expect(await page.locator('[data-form="invite"]').count()).toBe(1);
      // "Read the list again" asks once more, and what is shown stays meanwhile.
      await people(page).getByRole("button", { name: "Read the list again" }).click();
      await expect.poll(() => count(calls, LIST)).toBe(4);
    } finally {
      await context.close();
    }
  });
});

describe("inviting (W8)", () => {
  test("what was typed is sent as typed with the role chosen; 201 says so, empties the address and reads the list again; each refusal has its sentence, and the list is read again after each", async () => {
    const invited: Listed = { ...UNSENT, email: "new@example.com", id: id(7) };
    const answers: Answered[] = [
      [201, invited],
      [409, { code: "already-user", title: "never shown" }],
      [422, { code: "validation-failed", errors: [{ field: "email", message: "never shown" }] }],
      [429, { code: "rate-limited" }, { "retry-after": "1800" }],
    ];
    let listed: Listed[] = [ME, AGENT];
    const { page, context, calls, sent } = await open({
      users: () => [200, listed],
      invite: () => {
        const answer = answers.shift() ?? [500, {}];
        if (answer[0] === 201) {
          listed = [ME, AGENT, invited];
        }
        return answer;
      },
    });
    try {
      await here(page);
      const form = page.locator('[data-form="invite"]');
      const address = form.locator("#field-email");
      const said = page.locator("#invite-notice");
      expect(await form.locator("#field-role").inputValue()).toBe("agent");
      expect(await address.getAttribute("type")).toBe("text");
      expect(await address.getAttribute("autocomplete")).toBe("off");
      expect(await form.textContent()).toContain(
        "Inviting an address again sends a new link, stops the old one, and gives the role chosen here.",
      );
      await address.fill(" New@Example.com ");
      await form.locator("#field-role").selectOption("owner");
      await form.getByRole("button", { name: "Invite" }).click();
      await expect.poll(() => said.getAttribute("data-kind")).toBe("done");
      expect(sent).toEqual([{ email: " New@Example.com ", role: "owner" }]);
      expect(await said.locator("p").textContent()).toBe(
        "Invited. An email with a link is on its way. The link works once and lasts 7 days.",
      );
      expect(await focused(page)).toBe("invite-notice");
      expect(await address.inputValue()).toBe("");
      await expect.poll(() => count(calls, LIST)).toBe(2);
      await expect.poll(() => people(page).locator(".people > li").count()).toBe(3);

      await address.fill("agent@example.com");
      await form.getByRole("button", { name: "Invite" }).click();
      await expect
        .poll(() => said.locator("p").textContent())
        .toBe("That address already belongs to a user here.");
      // What was typed stays after a refusal.
      expect(await address.inputValue()).toBe("agent@example.com");
      await expect.poll(() => count(calls, LIST)).toBe(3);

      await address.fill("not an address");
      await form.getByRole("button", { name: "Invite" }).click();
      await expect.poll(() => form.locator("#error-email").count()).toBe(1);
      expect(await form.locator("#error-email").textContent()).toBe(
        "That does not look like an email address.",
      );
      expect(await address.getAttribute("aria-invalid")).toBe("true");
      expect(await address.getAttribute("aria-describedby")).toBe("error-email");
      expect(await said.locator("a").allTextContents()).toEqual(["Email address"]);
      expect(await page.locator("body").textContent()).not.toContain("never shown");

      await form.getByRole("button", { name: "Invite" }).click();
      await expect
        .poll(() => said.locator("p").textContent())
        .toBe("Too many invitations or requests. Try again in 30 minutes.");
      expect(await form.locator("[aria-invalid]").count()).toBe(0);
      await expect.poll(() => count(calls, LIST)).toBe(5);
    } finally {
      await context.close();
    }
  });

  test("W10: an invitation that got no answer says the generic sentence, and the list is read again all the same", async () => {
    const { page, context, calls } = await open();
    try {
      await here(page);
      await page.route("**/api/v1/users", (route) =>
        route.request().method() === "POST" ? route.abort() : route.fallback(),
      );
      await page.locator("#field-email").fill("new@example.com");
      await page.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
      await expect
        .poll(() => page.locator("#invite-notice p").textContent())
        .toBe("The service could not answer. Try again.");
      await expect.poll(() => count(calls, LIST)).toBe(2);
    } finally {
      await context.close();
    }
  });

  test("Send a new link is inviting again with the row's address and role, with no question", async () => {
    const { page, context, calls, sent } = await open({
      users: () => [200, [ME, LASTS]],
      invite: () => [201, LASTS],
    });
    try {
      await here(page);
      await button(page, 2, /Send a new link/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe("A new link is on its way. The old one no longer works.");
      expect(sent).toEqual([{ email: "soon@example.com", role: "owner" }]);
      expect(await focused(page)).toBe("users-notice");
      await expect.poll(() => count(calls, LIST)).toBe(2);
    } finally {
      await context.close();
    }
  });
});

describe("a change to somebody (W9, W10)", () => {
  test("giving the owner's role is not asked about: one PATCH for that person, the sentence, and the list read again", async () => {
    let listed: Listed[] = [ME, AGENT];
    const { page, context, calls, sent } = await open({
      users: () => [200, listed],
      change: (user) => {
        listed = [ME, { ...AGENT, role: "owner" }];
        return [200, { ...AGENT, id: user, role: "owner" }];
      },
    });
    try {
      await here(page);
      await button(page, 2, /Make owner/).click();
      await expect.poll(() => notice(page).textContent()).toBe("The role was changed.");
      expect(calls).toContain(`PATCH /api/v1/users/${AGENT.id}`);
      expect(sent).toEqual([{ role: "owner" }]);
      await expect
        .poll(() => row(page, 2).locator('[data-fact="role"]').textContent())
        .toBe("Owner");
      expect(count(calls, LIST)).toBe(2);
    } finally {
      await context.close();
    }
  });

  test("removing is asked about first: the list is read, the question names the person and takes focus, nothing is sent; Cancel goes back to the button; confirming sends one DELETE for that person", async () => {
    let listed: Listed[] = [ME, OWNER, AGENT];
    const { page, context, calls } = await open({
      users: () => [200, listed],
      remove: () => {
        listed = [ME, OWNER];
        return [204, undefined];
      },
    });
    try {
      await here(page);
      await button(page, 3, /^Remove/).click();
      const question = row(page, 3).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      expect(count(calls, LIST)).toBe(2);
      expect(await question.textContent()).toContain("agent@example.com");
      expect(await question.textContent()).toContain(
        "Remove this person? They are signed out at once and can no longer sign in. This cannot be undone here: to bring them back you invite them again.",
      );
      expect(await focused(page)).toBe("remove");
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);

      await question.getByRole("button", { name: "Cancel" }).click();
      await expect.poll(() => question.count()).toBe(0);
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ")))
        .toBe("Remove agent@example.com");
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);

      await button(page, 3, /^Remove/).click();
      await expect.poll(() => question.count()).toBe(1);
      await question.getByRole("button", { name: /^Remove/ }).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe(
          "Removed. They can no longer sign in here, and any link sent to them has stopped working.",
        );
      expect(calls.filter((call) => call.startsWith("DELETE"))).toEqual([
        `DELETE /api/v1/users/${AGENT.id}`,
      ]);
      expect(await focused(page)).toBe("users-notice");
      await expect.poll(() => people(page).locator(".people > li").count()).toBe(2);
      expect(await page.locator("[data-question]").count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("the design review's D1: somebody shown as invited who has accepted since gets no question and is not removed; the page says the list has changed and shows them as they are", async () => {
    const { page, context, calls } = await open({
      users: (asked) => [
        200,
        asked === 1
          ? [ME, UNSENT]
          : [ME, { id: UNSENT.id, email: ODD, role: "agent", status: "active" }],
      ],
      remove: () => [204, undefined],
    });
    try {
      await here(page);
      await button(page, 2, /Take back invitation/).click();
      await expect.poll(() => notice(page).textContent()).toBe("The list has changed. Look again.");
      expect(await page.locator("[data-question]").count()).toBe(0);
      expect(await row(page, 2).getAttribute("data-status")).toBe("active");
      expect(await button(page, 2, /Take back invitation/).count()).toBe(0);
      expect(await button(page, 2, /^Remove/).count()).toBe(1);
      await page.waitForTimeout(200);
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("the narrow review's B2: somebody who accepts while the question is open is not removed either. Confirming reads the list once more and sends nothing", async () => {
    const { page, context, calls } = await open({
      users: (asked) => [
        200,
        asked < 3
          ? [ME, UNSENT]
          : [ME, { id: UNSENT.id, email: ODD, role: "agent", status: "active" }],
      ],
      remove: () => [204, undefined],
    });
    try {
      await here(page);
      await button(page, 2, /Take back invitation/).click();
      const question = row(page, 2).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      await question.getByRole("button", { name: /^Take back/ }).click();
      await expect.poll(() => notice(page).textContent()).toBe("The list has changed. Look again.");
      expect(count(calls, LIST)).toBe(3);
      expect(await page.locator("[data-question]").count()).toBe(0);
      expect(await row(page, 2).getAttribute("data-status")).toBe("active");
      await page.waitForTimeout(200);
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("a row that is gone when the list is read again gets no question either; taking back an invitation that is still one asks its own question", async () => {
    const { page, context, calls } = await open({
      users: (asked) => [200, asked === 2 ? [ME, LASTS] : [ME, UNSENT, LASTS]],
      remove: () => [204, undefined],
    });
    try {
      await here(page);
      await button(page, 2, /Take back invitation/).click();
      await expect.poll(() => notice(page).textContent()).toBe("The list has changed. Look again.");
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
      // The other invitation, now second; read a third time, it is third again, and is asked about in its own words.
      await button(page, 2, /Take back invitation/).click();
      const question = row(page, 3).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      expect(await question.textContent()).toContain(
        "Take back this invitation? The link stops working.",
      );
      await question.getByRole("button", { name: /^Take back/ }).click();
      await expect.poll(() => count(calls, `DELETE /api/v1/users/${LASTS.id}`)).toBe(1);
    } finally {
      await context.close();
    }
  });

  test("one question at a time: a press on another row closes it; making another owner an agent is asked about, and its refusal for the last owner has its sentence", async () => {
    const { page, context, sent } = await open({
      change: () => [409, { code: "last-owner" }],
    });
    try {
      await here(page);
      await button(page, 3, /^Remove/).click();
      await expect.poll(() => page.locator("[data-question]").count()).toBe(1);
      await button(page, 2, /Make agent/).click();
      const question = row(page, 2).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      expect(await page.locator("[data-question]").count()).toBe(1);
      expect(await question.textContent()).toContain(
        "Make this owner an agent? They can then no longer change settings or users.",
      );
      expect(sent).toEqual([]);
      await question.getByRole("button", { name: /^Make agent/ }).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe(
          "This is the only owner who can sign in. First make another person an owner who can sign in, or invite one and wait until they have accepted.",
        );
      expect(sent).toEqual([{ role: "agent" }]);
      expect(await page.locator("[data-question]").count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("a person no longer here: the sentence, and the list read again", async () => {
    let listed: Listed[] = [ME, OWNER, AGENT];
    const { page, context, calls } = await open({
      users: () => [200, listed],
      change: () => {
        listed = [ME, OWNER];
        return [404, { code: "not-found" }];
      },
    });
    try {
      await here(page);
      await button(page, 3, /Make owner/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe("That person is no longer a user here.");
      await expect.poll(() => people(page).locator(".people > li").count()).toBe(2);
      expect(count(calls, LIST)).toBe(2);
    } finally {
      await context.close();
    }
  });

  test("W12: one change at a time. While an invitation is on its way a row's button sends nothing and says so; afterwards it works", async () => {
    let release: ((answer: Answered) => void) | undefined;
    const held = new Promise<Answered>((resolve) => {
      release = resolve;
    });
    const { page, context, calls } = await open({
      invite: () => held,
      change: (user) => [200, { ...AGENT, id: user, role: "owner" }],
    });
    try {
      await here(page);
      await page.locator("#field-email").fill("new@example.com");
      await page.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
      await expect.poll(() => count(calls, "POST /api/v1/users")).toBe(1);
      await button(page, 3, /Make owner/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe(
          "Another change is still being sent. Nothing was sent from here. Try again in a moment.",
        );
      // A change that is asked about first is held back too, before its reading.
      await button(page, 3, /^Remove/).click();
      await page.waitForTimeout(200);
      expect(calls.some((call) => call.startsWith("PATCH"))).toBe(false);
      expect(count(calls, LIST)).toBe(1);
      expect(await page.locator("[data-question]").count()).toBe(0);
      release?.([409, { code: "already-user" }]);
      await expect.poll(() => count(calls, LIST)).toBe(2);
      await button(page, 3, /Make owner/).click();
      await expect.poll(() => notice(page).textContent()).toBe("The role was changed.");
    } finally {
      release?.([500, {}]);
      await context.close();
    }
  });
  test("Gate 4, U1: a question does not outlive a reading. Read the list again closes it, and nothing is sent", async () => {
    const { page, context, calls } = await open({
      users: (asked) => [
        200,
        asked < 3
          ? [ME, UNSENT]
          : [ME, { id: UNSENT.id, email: ODD, role: "agent", status: "active" }],
      ],
      remove: () => [204, undefined],
    });
    try {
      await here(page);
      await button(page, 2, /Take back invitation/).click();
      await expect.poll(() => page.locator("[data-question]").count()).toBe(1);
      await people(page).getByRole("button", { name: "Read the list again" }).click();
      await expect.poll(() => count(calls, LIST)).toBe(3);
      await expect.poll(() => page.locator("[data-question]").count()).toBe(0);
      expect(await row(page, 2).getAttribute("data-status")).toBe("active");
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("Gate 4, U2 and U4: while a confirmation is on its way the question can be neither confirmed again nor cancelled; one request is sent", async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let listed: Listed[] = [ME, OWNER, AGENT];
    const { page, context, calls } = await open({
      users: async (asked) => {
        if (asked === 3) {
          // The reading at the confirmation, held.
          await held;
        }
        return [200, listed];
      },
      remove: () => {
        listed = [ME, OWNER];
        return [204, undefined];
      },
    });
    try {
      await here(page);
      await button(page, 3, /^Remove/).click();
      const question = row(page, 3).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      const confirming = question.getByRole("button", { name: /^Remove/ });
      await confirming.click();
      await expect.poll(() => count(calls, LIST)).toBe(3);
      await expect.poll(() => confirming.isDisabled()).toBe(true);
      expect(await question.getByRole("button", { name: "Cancel" }).isDisabled()).toBe(true);
      // A press elsewhere is held back, and closes nothing.
      await button(page, 2, /Make agent/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe(
          "Another change is still being sent. Nothing was sent from here. Try again in a moment.",
        );
      expect(await question.count()).toBe(1);
      release?.();
      await expect.poll(() => people(page).locator(".people > li").count()).toBe(2);
      expect(calls.filter((call) => call.startsWith("DELETE"))).toEqual([
        `DELETE /api/v1/users/${AGENT.id}`,
      ]);
      expect(calls.some((call) => call.startsWith("PATCH"))).toBe(false);
    } finally {
      release?.();
      await context.close();
    }
  });

  test("Gate 4, U7: of two readings the one asked last is the one shown, whichever answers last", async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { page, context, calls } = await open({
      users: async (asked) => {
        if (asked === 2) {
          await held;
          return [200, [ME, { ...AGENT, email: "older@example.com" }]];
        }
        return [200, asked === 1 ? [ME, AGENT] : [ME, { ...AGENT, email: "newer@example.com" }]];
      },
    });
    try {
      await here(page);
      const again = people(page).getByRole("button", { name: "Read the list again" });
      await again.click();
      await expect.poll(() => count(calls, LIST)).toBe(2);
      await again.click();
      await expect.poll(() => row(page, 2).textContent()).toContain("newer@example.com");
      release?.();
      await page.waitForTimeout(300);
      expect(await people(page).textContent()).not.toContain("older@example.com");
    } finally {
      release?.();
      await context.close();
    }
  });

  test("a press held back by another change says so, reads nothing and asks nothing; a question open before stays closed by the invitation that was sent", async () => {
    let release: ((answer: Answered) => void) | undefined;
    const held = new Promise<Answered>((resolve) => {
      release = resolve;
    });
    const { page, context, calls } = await open({ invite: () => held });
    try {
      await here(page);
      await button(page, 3, /^Remove/).click();
      const question = row(page, 3).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      // An invitation is sent, and is on its way. Inviting closes the question: it is asked again.
      await page.locator("#field-email").fill("new@example.com");
      await page.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
      await expect.poll(() => count(calls, "POST /api/v1/users")).toBe(1);
      expect(await question.count()).toBe(0);
      // Asking again is held back too: nothing is read, nothing asked.
      await button(page, 3, /^Remove/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe(
          "Another change is still being sent. Nothing was sent from here. Try again in a moment.",
        );
      expect(await question.count()).toBe(0);
      release?.([409, { code: "already-user" }]);
      await expect.poll(() => count(calls, LIST)).toBe(2);
      expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
    } finally {
      release?.([500, {}]);
      await context.close();
    }
  });
});

describe("an owner's own row, and an owner who is one no longer (W4, W10)", () => {
  test("making oneself an agent: asked in its own words; then the list is gone before the session is asked, and the agent's sentence has focus; no route of the users is asked again", async () => {
    let releaseSession: (() => void) | undefined;
    const second = new Promise<void>((resolve) => {
      releaseSession = resolve;
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    context.setDefaultTimeout(WAITS_MS);
    const page = await context.newPage();
    const calls: string[] = [];
    let sessions = 0;
    const json = (route: Route, [status, body]: Answered) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      calls.push(`${route.request().method()} ${path}`);
      if (path === "/api/v1/session") {
        sessions += 1;
        if (sessions === 1) {
          return json(route, session("owner"));
        }
        await second;
        return json(route, session("agent"));
      }
      if (route.request().method() === "PATCH") {
        return json(route, [200, { ...ME, role: "agent" }]);
      }
      return json(route, [200, [ME, OWNER]]);
    });
    try {
      await page.goto(`${origin}/users`, { waitUntil: "networkidle" });
      await here(page);
      await button(page, 1, /Make agent/).click();
      const question = row(page, 1).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      expect(await question.textContent()).toContain(
        "Make yourself an agent? You can then no longer change settings or users, and this page closes for you.",
      );
      await question.getByRole("button", { name: /^Make me an agent/ }).click();
      // The session is asked and not yet answered: nothing of the users is on the page.
      await expect.poll(() => count(calls, "GET /api/v1/session")).toBe(2);
      expect(await page.locator("body").textContent()).not.toContain("other@example.com");
      expect(await page.locator("[data-region]").count()).toBe(0);
      releaseSession?.();
      await expect
        .poll(() => page.locator("[data-owners-only]").textContent())
        .toBe("Only an owner can see and change the users.");
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-owners-only")))
        .toBe(true);
      expect(calls.filter((call) => call === `PATCH /api/v1/users/${ME.id}`)).toHaveLength(1);
      // Read at the start, before the question and at its confirmation; never after.
      expect(count(calls, LIST)).toBe(3);
    } finally {
      releaseSession?.();
      await context.close();
    }
  });

  test("removing oneself: asked in its own words; then the sign-in page, which does not say the person was signed out; the session is not asked again", async () => {
    const { page, context, calls } = await open({ remove: () => [204, undefined] });
    try {
      await here(page);
      await button(page, 1, /^Remove/).click();
      const question = row(page, 1).locator("[data-question]");
      await expect.poll(() => question.count()).toBe(1);
      expect(await question.textContent()).toContain(
        "Remove yourself? You are signed out at once and can no longer sign in. Another owner would have to invite you again.",
      );
      await question.getByRole("button", { name: /^Remove me/ }).click();
      await page.waitForURL(`${origin}/sign-in`);
      expect(await page.locator("body").textContent()).not.toContain("You were signed out");
      expect(count(calls, `DELETE /api/v1/users/${ME.id}`)).toBe(1);
      expect(count(calls, "GET /api/v1/session")).toBe(1);
    } finally {
      await context.close();
    }
  });

  test("a change refused because the person is no longer an owner: the list is taken away and the session asked once; a 401 goes to the sign-in page, which says so", async () => {
    const first = await open({
      session: (asked) => session(asked === 1 ? "owner" : "agent"),
      change: () => [403, { code: "forbidden-role" }],
    });
    try {
      await here(first.page);
      await button(first.page, 3, /Make owner/).click();
      await expect.poll(() => first.page.locator("[data-owners-only]").count()).toBe(1);
      expect(count(first.calls, "GET /api/v1/session")).toBe(2);
      expect(count(first.calls, LIST)).toBe(1);
      expect(await first.page.locator("body").textContent()).not.toContain("agent@example.com");
    } finally {
      await first.context.close();
    }
    // Gate 4, U3: the session asked again answers 401. The owner's part is not put back meanwhile,
    // and no route of the users is asked again.
    const ended = await open({
      session: (asked) => (asked === 1 ? session("owner") : [401, { code: "unauthenticated" }]),
      change: () => [403, { code: "forbidden-role" }],
    });
    try {
      await here(ended.page);
      await button(ended.page, 3, /Make owner/).click();
      await ended.page.waitForURL(`${origin}/sign-in`);
      expect(count(ended.calls, LIST)).toBe(1);
    } finally {
      await ended.context.close();
    }
    const second = await open({ invite: () => [401, { code: "unauthenticated" }] });
    try {
      await here(second.page);
      await second.page.locator("#field-email").fill("new@example.com");
      await second.page
        .locator('[data-form="invite"]')
        .getByRole("button", { name: "Invite" })
        .click();
      await second.page.waitForURL(`${origin}/sign-in`);
      await expect
        .poll(() => second.page.locator("body").textContent())
        .toContain("You were signed out. Sign in again.");
      expect(count(second.calls, LIST)).toBe(1);
    } finally {
      await second.context.close();
    }
  });

  test("W4: another session answering with nothing asked between starts the page afresh; a reading still on its way from the first is not drawn", async () => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { page, context, calls } = await open({
      // The second session is another owner's, with another forgery token.
      session: (asked) =>
        asked === 1
          ? session("owner")
          : [
              200,
              {
                user: { id: OWNER.id, email: OWNER.email, role: "owner", status: "active" },
                csrf_token: "local-only-csrf-2",
              },
            ],
      users: async (asked) => {
        if (asked === 1) {
          return [200, [ME, OWNER, AGENT]];
        }
        if (asked === 2) {
          // The first session's reading after its refused change: answered late.
          await held;
          return [200, [ME, OWNER, AGENT]];
        }
        return [200, [OWNER, { ...AGENT, email: "theirs@example.com" }]];
      },
      change: () => [403, { code: "csrf-failed" }],
    });
    try {
      await here(page);
      // A 403 for the forgery token: the page's sentence, and the list read again (the held one).
      await button(page, 3, /Make owner/).click();
      await expect
        .poll(() => notice(page).textContent())
        .toBe("This page was out of date. Try again.");
      await expect.poll(() => count(calls, LIST)).toBe(2);
      // The browser shows the page again from its own keep: another session answers.
      await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
      );
      await expect.poll(() => count(calls, LIST)).toBe(3);
      await expect.poll(() => people(page).textContent()).toContain("theirs@example.com");
      expect(await row(page, 1).textContent()).toContain("other@example.com (you)");
      release?.();
      await page.waitForTimeout(300);
      const body = await page.locator("body").textContent();
      expect(body).not.toContain("me@example.com");
      expect(body).not.toContain("agent@example.com");
    } finally {
      release?.();
      await context.close();
    }
  });
});

describe("accessibility, and a narrow screen", () => {
  const STATES: Record<string, { given: Given; act?: (page: Page) => Promise<void> }> = {
    "the list, with every kind of row": {
      given: { users: () => [200, [ME, OWNER, AGENT, UNSENT, LASTS, RAN_OUT]] },
    },
    "a question open": {
      given: {},
      act: async (page) => {
        await button(page, 3, /^Remove/).click();
        await expect.poll(() => page.locator("[data-question]").count()).toBe(1);
      },
    },
    "an invitation refused at its field": {
      given: {
        invite: () => [422, { code: "validation-failed", errors: [{ field: "email" }] }],
      },
      act: async (page) => {
        await page.locator('[data-form="invite"]').getByRole("button", { name: "Invite" }).click();
        await expect.poll(() => page.locator("#error-email").count()).toBe(1);
      },
    },
    "an agent": { given: { session: () => session("agent") } },
    "the list failed": { given: { users: () => [500, {}] } },
  };

  test.each(Object.entries(STATES))(
    "%s: the accessibility rules find nothing, and at 360 pixels nothing scrolls sideways",
    async (_name, { given, act }) => {
      const { page, context } = await open(given, 360);
      try {
        await expect.poll(() => page.locator('[data-state="in"]').count()).toBe(1);
        if (given.session === undefined) {
          await expect.poll(() => people(page).getAttribute("data-state")).not.toBe("asking");
        }
        await act?.(page);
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

  test("an address of 250 unbroken characters wraps at 360 pixels", async () => {
    const long = `${"a".repeat(240)}@example.com`;
    const { page, context } = await open(
      { users: () => [200, [ME, { ...AGENT, email: long }]] },
      360,
    );
    try {
      await here(page);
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
