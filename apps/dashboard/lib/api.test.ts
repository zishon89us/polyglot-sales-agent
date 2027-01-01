// The calls the pages make (design note m4-u7, rule R1), with a stand-in
// for `fetch`: each call's method, address, headers and body; the forgery
// token on the two calls that need it and on no other; and what a page is
// given back for each kind of answer.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "./api.ts";
import {
  acceptInvitation,
  changeOwnName,
  changePassword,
  confirmReset,
  readSession,
  requestReset,
  signIn,
  signOut,
} from "./api.ts";
import { EARLY_PROPERTY, newDocumentForTests } from "./early.ts";

interface Call {
  readonly address: unknown;
  readonly method: string | undefined;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly cache: unknown;
  readonly credentials: unknown;
}
const calls: Call[] = [];

function answering(status: number, body: unknown, headers: Record<string, string> = {}): void {
  vi.stubGlobal("fetch", async (address: unknown, init: RequestInit = {}) => {
    calls.push({
      address,
      method: init.method,
      headers: init.headers as Record<string, string>,
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
      cache: init.cache,
      credentials: init.credentials,
    });
    return new Response(
      body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
      { status, headers },
    );
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const SESSION = {
  user: { id: "0190c1a0-0000-7000-8000-000000000001", email: "owner@example.com", role: "owner" },
  tenant_id: "0190c1a0-0000-7000-8000-000000000002",
  csrf_token: "token-of-the-session",
  expires_at: "2026-12-22T00:00:00.000Z",
};

describe("each call, as it is sent", () => {
  test("the seven calls: their methods, their addresses written out, their bodies, and the forgery token on signing out and on a change of password alone", async () => {
    answering(204, undefined);
    await signIn("owner@example.com", "local-only words here");
    await readSession();
    await signOut("t-1");
    await changePassword("t-2", "local-only current", "local-only new words");
    await requestReset("owner@example.com");
    await confirmReset("r".repeat(43), "local-only new words");
    await acceptInvitation("i".repeat(43), "local-only new words", "Sara Khan");
    const json = { accept: "application/json", "content-type": "application/json" };
    expect(calls).toEqual([
      {
        address: "/api/v1/auth/sign-in",
        method: "POST",
        headers: json,
        body: { email: "owner@example.com", password: "local-only words here" },
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/session",
        method: "GET",
        headers: { accept: "application/json" },
        body: undefined,
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/auth/sign-out",
        method: "POST",
        headers: { accept: "application/json", "x-csrf-token": "t-1" },
        body: undefined,
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/auth/password",
        method: "POST",
        headers: { ...json, "x-csrf-token": "t-2" },
        body: { current_password: "local-only current", new_password: "local-only new words" },
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/auth/password-reset/request",
        method: "POST",
        headers: json,
        body: { email: "owner@example.com" },
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/auth/password-reset/confirm",
        method: "POST",
        headers: json,
        body: { token: "r".repeat(43), password: "local-only new words" },
        cache: "no-store",
        credentials: undefined,
      },
      {
        address: "/api/v1/auth/invitations/accept",
        method: "POST",
        headers: json,
        body: {
          token: "i".repeat(43),
          password: "local-only new words",
          display_name: "Sara Khan",
        },
        cache: "no-store",
        credentials: undefined,
      },
    ]);
    // Every address is under /api/v1/ on the page's own origin, and none names another.
    for (const call of calls) {
      expect(call.address).toMatch(/^\/api\/v1\/[a-z/-]+$/);
    }
  });
});

describe("an answer the document's script already asked for (m4-u18d, Q6 to Q8)", () => {
  const window = globalThis as unknown as Record<string, unknown>;
  const stopped: string[] = [];
  const hold = (answers: Record<string, unknown>, at: number = performance.now()): void => {
    window[EARLY_PROPERTY] = {
      at,
      asked: { ...answers },
      stops: Object.fromEntries(
        Object.keys(answers).map((path) => [path, () => stopped.push(path)]),
      ),
    };
  };
  beforeEach(() => newDocumentForTests());
  afterEach(() => {
    newDocumentForTests();
    stopped.length = 0;
  });
  const early = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers }));
  const OTHER = { ...SESSION, csrf_token: "token-of-a-later-answer" };
  const made = () => calls.map((call) => `${call.method} ${call.address}`);

  test("is taken by the first question for its address, with no request made; the second question is a request", async () => {
    answering(200, OTHER);
    hold({ "/api/v1/session": early(200, SESSION) });
    expect((await readSession()).session?.csrfToken).toBe("token-of-the-session");
    expect(calls).toEqual([]);
    expect((await readSession()).session?.csrfToken).toBe("token-of-a-later-answer");
    expect(made()).toEqual(["GET /api/v1/session"]);
  });

  test("the session first, and only a 200 opens the rest: the tenant and the channel asked beside it are then taken, with no request", async () => {
    answering(503, { code: "unavailable" });
    hold({
      "/api/v1/session": early(200, SESSION),
      "/api/v1/tenant": early(404, { code: "not-found" }),
      "/api/v1/tenant/channel": early(404, { code: "not-found" }),
    });
    expect((await readSession()).answer.status).toBe(200);
    expect((await api.readTenant()).answer.status).toBe(404);
    expect((await api.readChannel()).answer.status).toBe(404);
    expect(calls).toEqual([]);
    // And once only.
    expect((await api.readTenant()).answer.status).toBe(503);
    expect(made()).toEqual(["GET /api/v1/tenant"]);
  });

  test.each([
    ["refused", 401, { code: "unauthenticated" }],
    ["limited", 429, { code: "rate-limited" }],
    ["a 200 that is not a session", 200, { not: "a session" }],
  ])(
    "a session from the script that is %s opens nothing: what was asked beside it is ended, and asked by a request if the page ever asks",
    async (_name, status, body) => {
      answering(200, {});
      hold({ "/api/v1/session": early(status, body), "/api/v1/tenant": early(200, {}) });
      const { answer } = await readSession();
      expect(answer.status).toBe(status === 200 ? 0 : status);
      expect(calls).toEqual([]);
      if (status === 200) {
        // Not in the shape of a session: the page does not know who is signed in and asks for no
        // part. Its next question for the session is a request, and that throws the rest away.
        expect(stopped).toEqual([]);
        await readSession();
        calls.length = 0;
      }
      expect(stopped).toEqual(["/api/v1/tenant"]);
      await api.readTenant();
      expect(made()).toEqual(["GET /api/v1/tenant"]);
    },
  );

  test("is read as any answer is: a refusal's status, its code and its wait", async () => {
    answering(200, SESSION);
    hold({ "/api/v1/session": early(429, { code: "rate-limited" }, { "retry-after": "7" }) });
    expect(await readSession()).toEqual({
      answer: { status: 429, code: "rate-limited", fields: [], retryAfter: 7 },
      session: undefined,
    });
    expect(calls).toEqual([]);
  });

  test("Q8: a question of the script's that failed is the page's first question failed: no answer, and no request", async () => {
    answering(200, OTHER);
    hold({ "/api/v1/session": Promise.resolve(null), "/api/v1/tenant": early(200, {}) });
    expect(await readSession()).toEqual({
      answer: { status: 0, code: undefined, fields: [], retryAfter: undefined },
      session: undefined,
    });
    expect(calls).toEqual([]);
    expect(stopped).toEqual(["/api/v1/tenant"]);
    // "Try again" asks by a request.
    expect((await readSession()).session?.csrfToken).toBe("token-of-a-later-answer");
    expect(made()).toEqual(["GET /api/v1/session"]);
  });

  test("an old one, and a property that is something else, are nothing to take: the app asks", async () => {
    answering(200, OTHER);
    hold({ "/api/v1/session": early(200, SESSION) }, performance.now() - 10_001);
    expect((await readSession()).session?.csrfToken).toBe("token-of-a-later-answer");
    newDocumentForTests();
    window[EARLY_PROPERTY] = "x";
    expect((await readSession()).session?.csrfToken).toBe("token-of-a-later-answer");
    expect(calls).toHaveLength(2);
  });

  test("Q6 (4): never for a request that changes something, even once the session's 200 has opened the rest and its address is held; and such a request marks no address as asked", async () => {
    answering(204, undefined);
    hold({
      "/api/v1/session": early(200, SESSION),
      "/api/v1/auth/sign-out": early(200, SESSION),
      "/api/v1/session/display-name": early(200, SESSION),
      "/api/v1/users": early(200, []),
    });
    expect((await readSession()).session?.csrfToken).toBe("token-of-the-session");
    // With a body, and without one: neither is ever answered from the script.
    await changeOwnName("t-2", "Sara");
    await api.inviteUser("t-3", { email: "new@example.com", role: "agent" });
    await signOut("t-1");
    expect(made()).toEqual([
      "PUT /api/v1/session/display-name",
      "POST /api/v1/users",
      "POST /api/v1/auth/sign-out",
    ]);
    // The list's address was not marked by the invitation: its first GET still takes what is held.
    calls.length = 0;
    expect((await api.readUsers()).answer.status).toBe(200);
    expect(calls).toEqual([]);
  });
});

describe("a person's own name (m4-u11b, N1 and N5)", () => {
  test("the call: PUT to its address, with the forgery token and the name as typed, and nothing else", async () => {
    answering(200, { ...SESSION, user: { ...SESSION.user, display_name: "Sara Khan" } });
    const { answer, session } = await changeOwnName("t-9", "  Sara   Khan ");
    expect(calls).toEqual([
      {
        address: "/api/v1/session/display-name",
        method: "PUT",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-csrf-token": "t-9",
        },
        // The API decides what a name is: the page does not tidy what was typed.
        body: { display_name: "  Sara   Khan " },
        cache: "no-store",
        credentials: undefined,
      },
    ]);
    expect(answer.status).toBe(200);
    // The name shown afterwards is the one the API stored.
    expect(session?.displayName).toBe("Sara Khan");
  });

  test("a refusal gives its answer and no session: 422 at the field, 429 with its code and time", async () => {
    answering(422, { code: "invalid", errors: [{ field: "display_name" }] });
    expect(await changeOwnName("t", "@")).toEqual({
      answer: { status: 422, code: "invalid", fields: ["display_name"], retryAfter: undefined },
      session: undefined,
    });
    answering(429, { code: "rate-limited" }, { "retry-after": "3600" });
    expect(await changeOwnName("t", "Sara")).toEqual({
      answer: { status: 429, code: "rate-limited", fields: [], retryAfter: 3600 },
      session: undefined,
    });
  });

  test.each([
    ["absent", undefined],
    ["null", null],
    ["a number", 7],
    ["a list", ["Sara"]],
    ["an object", { name: "Sara" }],
  ])("a session whose name is %s has no name, and is still a session", async (_name, value) => {
    answering(200, { ...SESSION, user: { ...SESSION.user, display_name: value } });
    const { session } = await readSession();
    expect(session?.displayName).toBeNull();
    expect(session?.email).toBe("owner@example.com");
  });

  test("a user in the owners' list carries the name as text, or null for anything else", async () => {
    answering(200, [
      {
        id: "0190c1a0-0000-7000-8000-000000000002",
        email: "agent@example.com",
        role: "agent",
        status: "active",
        display_name: "<b>Sara</b>",
      },
      {
        id: "0190c1a0-0000-7000-8000-000000000003",
        email: "new@example.com",
        role: "owner",
        status: "invited",
        invitation_expires_at: null,
        display_name: 7,
      },
    ]);
    expect((await api.readUsers()).value?.map((user) => user.displayName)).toEqual([
      "<b>Sara</b>",
      null,
    ]);
  });
});

describe("what a page is given back", () => {
  test("a session: who is signed in and the forgery token, and nothing else of the answer", async () => {
    answering(200, SESSION);
    expect(await signIn("a@example.com", "b")).toEqual({
      answer: { status: 200, code: undefined, fields: [], retryAfter: undefined },
      session: {
        id: "0190c1a0-0000-7000-8000-000000000001",
        email: "owner@example.com",
        role: "owner",
        displayName: null,
        csrfToken: "token-of-the-session",
      },
    });
    expect((await readSession()).session?.email).toBe("owner@example.com");
  });

  test("m4-u18b, W5: the session's own identifier is kept only when it is a UUID in lower case; without one the session is still a session", async () => {
    for (const id of [
      undefined,
      7,
      "",
      "0190C1A0-0000-7000-8000-000000000001",
      "0190c1a0-0000-7000-8000-000000000001/x",
      "../tenant",
    ]) {
      answering(200, { ...SESSION, user: { ...SESSION.user, id } });
      expect((await readSession()).session).toEqual({
        email: "owner@example.com",
        role: "owner",
        displayName: null,
        csrfToken: "token-of-the-session",
      });
    }
  });

  test.each([
    ["no body", undefined],
    ["not JSON", "<html>"],
    ["an empty object", {}],
    ["no user", { csrf_token: "t" }],
    ["no token", { user: { email: "a@example.com", role: "owner" } }],
    ["an address that is not text", { user: { email: 1, role: "owner" }, csrf_token: "t" }],
    ["a list", [SESSION]],
  ])("a 200 that is not a session (%s) is no answer a page can use", async (_name, body) => {
    answering(200, body);
    expect(await readSession()).toEqual({
      answer: { status: 0, code: undefined, fields: [], retryAfter: undefined },
      session: undefined,
    });
  });

  test("a refusal: its status, its code, the fields it names and how long to wait; none of its words", async () => {
    answering(
      422,
      {
        type: "about:blank",
        title: "words of the API",
        detail: "more words",
        status: 422,
        code: "invalid",
        errors: [
          { field: "email", message: "words" },
          { field: "password", message: "words" },
          { message: "no field" },
          "not an object",
          { field: 7 },
        ],
      },
      { "retry-after": "90" },
    );
    const got = await requestReset("x");
    expect(got).toEqual({
      status: 422,
      code: "invalid",
      fields: ["email", "password"],
      retryAfter: 90,
    });
    expect(JSON.stringify(got)).not.toContain("words");
  });

  test("an answer with a session's status and none of its shape leaves the other calls as they are", async () => {
    answering(401, { status: 401, code: "sign-in-failed" });
    expect(await signIn("a@example.com", "b")).toEqual({
      answer: { status: 401, code: "sign-in-failed", fields: [], retryAfter: undefined },
      session: undefined,
    });
  });

  test.each([
    ["not JSON", 502, "<html>bad gateway</html>", {}],
    ["nothing", 204, undefined, {}],
    ["a code that is not text", 400, { code: 5, errors: "x" }, {}],
    ["a wait that is not a number", 429, { code: "rate-limited" }, { "retry-after": "soon" }],
    ["a wait of nothing", 429, { code: "rate-limited" }, { "retry-after": "0" }],
  ])("an answer with %s is read without failing", async (_name, status, body, headers) => {
    answering(status, body, headers);
    const got = await signOut("t");
    expect(got.status).toBe(status);
    expect(got.fields).toEqual([]);
    expect(got.retryAfter).toBeUndefined();
    expect(got.code).toBe(status === 429 ? "rate-limited" : undefined);
  });

  test("a request that fails is a status of 0, and nothing is thrown", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed: local-only words of the failure");
    });
    const empty = { status: 0, code: undefined, fields: [], retryAfter: undefined };
    expect(await signOut("t")).toEqual(empty);
    expect(await readSession()).toEqual({ answer: empty, session: undefined });
    expect(await signIn("a@example.com", "b")).toEqual({ answer: empty, session: undefined });
  });
});

// ---------------------------------------------------------------------
// The setup page's calls (design note m4-u18a, P1 and P1a).

const SETTINGS = {
  name: "Noor Dental",
  time_zone: "Asia/Riyadh",
  default_language: "ar",
  template_languages: ["ar"],
};
const TENANT = {
  id: "0190c1a0-0000-7000-8000-000000000002",
  name: "Noor Dental",
  pack: "booking",
  answering: false,
  missing: ["currency", "channel"],
  settings: SETTINGS,
};
const CHANNEL = {
  connected: true,
  phone_number_id: "100000000000001",
  business_account_id: null,
  verified: true,
  token_hint: "wxyz",
  last_checked_at: "2026-12-24T10:00:00.000Z",
  last_check_result: "ok",
};
const TOKEN = `local-only-token-${"a".repeat(30)}`;

describe("the setup page's calls, as they are sent", () => {
  test("the five calls: their methods, their addresses written out, their bodies under the API's names, and the forgery token on the three that change something", async () => {
    answering(204, undefined);
    await api.readTenant();
    await api.saveSettings("t-1", { currency: "SAR" });
    await api.readChannel();
    await api.enterCredentials("t-2", {
      phoneNumberId: "100000000000001",
      businessAccountId: "200000000000001",
      accessToken: TOKEN,
    });
    await api.checkChannel("t-3");
    expect(
      calls.map((one) => [one.method, one.address, one.headers["x-csrf-token"], one.body]),
    ).toEqual([
      ["GET", "/api/v1/tenant", undefined, undefined],
      ["PATCH", "/api/v1/tenant/settings", "t-1", { currency: "SAR" }],
      ["GET", "/api/v1/tenant/channel", undefined, undefined],
      [
        "PUT",
        "/api/v1/tenant/channel",
        "t-2",
        {
          phone_number_id: "100000000000001",
          business_account_id: "200000000000001",
          access_token: TOKEN,
        },
      ],
      ["POST", "/api/v1/tenant/channel/check", "t-3", undefined],
    ]);
    for (const one of calls) {
      expect(one.cache).toBe("no-store");
      // The token is in the one body and nowhere else of any call: no address, no header.
      expect(String(one.address)).not.toContain("local-only");
      expect(JSON.stringify(one.headers)).not.toContain("local-only");
    }
    expect(calls.filter((one) => JSON.stringify(one.body ?? {}).includes(TOKEN))).toHaveLength(1);
  });
});

describe("what a page is given of each 200 (P1a)", () => {
  test("the tenant: its name, pack, state and settings, and nothing else of the body", async () => {
    answering(200, { ...TENANT, extra: "not passed on", settings: { ...SETTINGS, extra: 1 } });
    expect(await api.readTenant()).toEqual({
      answer: { status: 200, code: undefined, fields: [], retryAfter: undefined },
      value: {
        name: "Noor Dental",
        pack: "booking",
        state: { answering: false, missing: ["currency", "channel"] },
        settings: SETTINGS,
      },
    });
  });

  test("a save: the settings, the warnings' codes and the state; hours are passed on period by period", async () => {
    const hours = [{ weekday: 1, opens: "09:00", closes: "17:00", extra: true }];
    answering(200, {
      settings: { ...SETTINGS, currency: "SAR", business_hours: hours },
      warnings: ["default-language-has-no-templates"],
      answering: true,
      missing: [],
    });
    expect((await api.saveSettings("t", { currency: "SAR" })).value).toEqual({
      settings: {
        ...SETTINGS,
        currency: "SAR",
        business_hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }],
      },
      warnings: ["default-language-has-no-templates"],
      state: { answering: true, missing: [] },
    });
  });

  test("the channel: not connected, and connected with each fact under the page's own names; the same from entering and from a check", async () => {
    answering(200, { connected: false, phone_number_id: "ignored" });
    expect((await api.readChannel()).value).toEqual({ connected: false });
    answering(200, { ...CHANNEL, access_token: TOKEN });
    const shown = {
      connected: true,
      phoneNumberId: "100000000000001",
      businessAccountId: null,
      verified: true,
      tokenHint: "wxyz",
      lastCheckedAt: "2026-12-24T10:00:00.000Z",
      lastCheckResult: "ok",
    };
    expect((await api.readChannel()).value).toEqual(shown);
    expect((await api.checkChannel("t")).value).toEqual(shown);
    const entered = await api.enterCredentials("t", {
      phoneNumberId: "1",
      businessAccountId: "2",
      accessToken: TOKEN,
    });
    expect(entered.value).toEqual(shown);
    // Were a body ever to hold a token, it is not passed on.
    expect(JSON.stringify(entered)).not.toContain("local-only");
  });

  test("what the API really sends where a value may be absent, empty or null is taken (Gate 4, G2)", async () => {
    // A channel as it is before any check, and after each kind of result.
    for (const result of [null, "ok", "rejected", "indeterminate", "unreadable"]) {
      const body = {
        ...CHANNEL,
        business_account_id: null,
        token_hint: null,
        last_checked_at: null,
        last_check_result: result,
      };
      answering(200, body);
      expect((await api.readChannel()).value, String(result)).toEqual({
        connected: true,
        phoneNumberId: "100000000000001",
        businessAccountId: null,
        verified: true,
        tokenHint: null,
        lastCheckedAt: null,
        lastCheckResult: result,
      });
    }
    // A tenant that lacks nothing, with an empty week and both template languages.
    answering(200, {
      ...TENANT,
      answering: true,
      missing: [],
      settings: { ...SETTINGS, template_languages: ["ar", "en"], business_hours: [] },
    });
    expect((await api.readTenant()).value).toMatchObject({
      state: { answering: true, missing: [] },
      settings: { template_languages: ["ar", "en"], business_hours: [] },
    });
  });

  test.each([
    // Gate 4, G5: a text that is not a hint under the hint's name, a time that is none, a weekday that is none.
    ["a hint longer than four characters", "readChannel", { ...CHANNEL, token_hint: TOKEN }],
    [
      "a last check that is not a time",
      "readChannel",
      { ...CHANNEL, last_checked_at: "yesterday" },
    ],
    [
      "a weekday of 8",
      "readTenant",
      {
        ...TENANT,
        settings: {
          ...SETTINGS,
          business_hours: [{ weekday: 8, opens: "09:00", closes: "17:00" }],
        },
      },
    ],
    [
      "a weekday and a half",
      "readTenant",
      {
        ...TENANT,
        settings: {
          ...SETTINGS,
          business_hours: [{ weekday: 1.5, opens: "09:00", closes: "17:00" }],
        },
      },
    ],
    ["the tenant with no settings", "readTenant", { ...TENANT, settings: undefined }],
    [
      "the tenant with a state that is not a truth value",
      "readTenant",
      { ...TENANT, answering: "yes" },
    ],
    ["the tenant with a missing code that is not text", "readTenant", { ...TENANT, missing: [7] }],
    [
      "settings whose name is not text",
      "readTenant",
      { ...TENANT, settings: { ...SETTINGS, name: 7 } },
    ],
    [
      "settings whose hours are not periods",
      "readTenant",
      { ...TENANT, settings: { ...SETTINGS, business_hours: [{ weekday: "1" }] } },
    ],
    ["a body that is a list", "readTenant", [TENANT]],
    ["a body that is not JSON", "readTenant", "<html>"],
    [
      "a save with no warnings",
      "saveSettings",
      { settings: SETTINGS, answering: true, missing: [] },
    ],
    ["a channel with no truth value", "readChannel", { phone_number_id: "1" }],
    [
      "a channel whose result is not one of the four",
      "readChannel",
      { ...CHANNEL, last_check_result: "fine" },
    ],
    ["a channel whose number is not text", "readChannel", { ...CHANNEL, phone_number_id: 1 }],
    ["a channel whose hint is absent", "checkChannel", { ...CHANNEL, token_hint: undefined }],
    ["a channel whose verified is text", "enterCredentials", { ...CHANNEL, verified: "true" }],
  ] as const)(
    "a 200 that is not the shape expected is no answer: %s",
    async (_what, name, body) => {
      answering(200, body);
      const made =
        name === "readTenant"
          ? await api.readTenant()
          : name === "saveSettings"
            ? await api.saveSettings("t", {})
            : name === "readChannel"
              ? await api.readChannel()
              : name === "checkChannel"
                ? await api.checkChannel("t")
                : await api.enterCredentials("t", {
                    phoneNumberId: "1",
                    businessAccountId: "2",
                    accessToken: TOKEN,
                  });
      expect(made.answer.status).toBe(0);
      expect(made.value).toBeUndefined();
    },
  );

  test("an answer that is not 200 gives its status, code, fields and wait, and nothing of its body", async () => {
    answering(422, {
      code: "validation-failed",
      title: "words",
      errors: [{ field: "currency", message: "m" }],
      settings: SETTINGS,
    });
    expect(await api.saveSettings("t", { currency: "x" })).toEqual({
      answer: {
        status: 422,
        code: "validation-failed",
        fields: ["currency"],
        retryAfter: undefined,
      },
      value: undefined,
    });
    answering(429, { code: "rate-limited" }, { "retry-after": "120" });
    expect(await api.checkChannel("t")).toEqual({
      answer: { status: 429, code: "rate-limited", fields: [], retryAfter: 120 },
      value: undefined,
    });
    // A refusal whose body has the shape of a status is still a refusal.
    answering(409, { code: "credentials-rejected", ...CHANNEL });
    const refused = await api.enterCredentials("t", {
      phoneNumberId: "1",
      businessAccountId: "2",
      accessToken: TOKEN,
    });
    expect(refused.value).toBeUndefined();
    expect(refused.answer.status).toBe(409);
  });
});

describe("the users page's calls (m4-u18b)", () => {
  const ID = "0190c1a0-0000-7000-8000-000000000002";
  const OTHER = "0190c1a0-0000-7000-8000-000000000003";
  const AGENT = { id: ID, email: "agent@example.com", role: "agent", status: "active" };
  const INVITED = {
    id: OTHER,
    email: "new@example.com",
    role: "owner",
    status: "invited",
    invitation_expires_at: null,
  };
  const none = { status: 0, code: undefined, fields: [], retryAfter: undefined };
  const ok = (status: number) => ({ status, code: undefined, fields: [], retryAfter: undefined });

  test("the four calls: their methods, their addresses, their bodies, and the forgery token on the three that change something", async () => {
    answering(200, []);
    await api.readUsers();
    await api.inviteUser("t", { email: " New@Example.com ", role: "agent" });
    await api.changeUserRole("t", ID, "owner");
    await api.removeUser("t", ID);
    expect(calls.map((call) => [call.method, call.address, call.body])).toEqual([
      ["GET", "/api/v1/users", undefined],
      // As typed: the page does not trim or change an address (W8).
      ["POST", "/api/v1/users", { email: " New@Example.com ", role: "agent" }],
      ["PATCH", `/api/v1/users/${ID}`, { role: "owner" }],
      ["DELETE", `/api/v1/users/${ID}`, undefined],
    ]);
    expect(calls.map((call) => call.headers["x-csrf-token"])).toEqual([undefined, "t", "t", "t"]);
    expect(calls[3]?.headers["content-type"]).toBeUndefined();
  });

  test.each([
    ["capitals", ID.toUpperCase()],
    ["a path", `${ID}/../../tenant`],
    ["a path before", `../users/${ID}`],
    ["a query", `${ID}?x=1`],
    ["an encoded slash", `${ID}%2F..`],
    ["a line after", `${ID}\n`],
    ["empty", ""],
    ["a word", "session"],
    ["too short", ID.slice(1)],
  ])(
    "W2: an identifier that is not a UUID in lower case (%s) makes no request, and is no answer",
    async (_name, id) => {
      answering(200, AGENT);
      expect(await api.changeUserRole("t", id, "owner")).toEqual({
        answer: none,
        value: undefined,
      });
      expect(await api.removeUser("t", id)).toEqual({ answer: none, value: undefined });
      expect(calls).toEqual([]);
    },
  );

  test("the list: each user under the page's own names and nothing else of the body; an empty list is a list", async () => {
    answering(200, [
      {
        ...AGENT,
        password_hash: "x",
        tenant_id: "y",
        invitation_expires_at: "2026-12-30T10:00:00Z",
      },
      { ...INVITED, extra: 1 },
      { ...INVITED, id: ID.replace(/2$/, "4"), invitation_expires_at: "2026-12-30T10:00:00.000Z" },
    ]);
    expect(await api.readUsers()).toEqual({
      answer: ok(200),
      value: [
        // An active user: nothing under the invitation's name is used.
        { id: ID, email: "agent@example.com", role: "agent", status: "active", displayName: null },
        {
          id: OTHER,
          email: "new@example.com",
          role: "owner",
          status: "invited",
          displayName: null,
          invitationExpiresAt: null,
        },
        {
          id: ID.replace(/2$/, "4"),
          email: "new@example.com",
          role: "owner",
          status: "invited",
          displayName: null,
          invitationExpiresAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    });
    answering(200, []);
    expect((await api.readUsers()).value).toEqual([]);
  });

  test.each([
    ["not a list", { users: [] }],
    ["nothing", undefined],
    ["a user that is no object", [AGENT, "x"]],
    ["an identifier in capitals", [{ ...AGENT, id: ID.toUpperCase() }]],
    ["an identifier that is a path", [{ ...AGENT, id: "../tenant" }]],
    ["no identifier", [{ ...AGENT, id: undefined }]],
    ["an address that is not text", [{ ...AGENT, email: null }]],
    ["a role the page does not know", [{ ...AGENT, role: "admin" }]],
    ["a status the page does not know", [{ ...AGENT, status: "removed" }]],
    [
      "an invited user with no word of the link",
      [{ ...INVITED, invitation_expires_at: undefined }],
    ],
    ["a time nothing can read", [{ ...INVITED, invitation_expires_at: "soon" }]],
    ["a time that is a number", [{ ...INVITED, invitation_expires_at: 1 }]],
    // Times a browser may read, and the API never writes (Gate 4, A8).
    ["a time with no zone", [{ ...INVITED, invitation_expires_at: "2026-12-30T10:00:00" }]],
    ["a date alone", [{ ...INVITED, invitation_expires_at: "2026-12-30" }]],
    ["a time in words", [{ ...INVITED, invitation_expires_at: "30 December 2026 10:00" }]],
    ["a month that is none", [{ ...INVITED, invitation_expires_at: "2026-13-30T10:00:00.000Z" }]],
    ["one identifier twice", [AGENT, { ...INVITED, id: ID }]],
  ])("W1: a list that is not in its shape (%s) is no answer, whole", async (_name, body) => {
    answering(200, body);
    expect(await api.readUsers()).toEqual({ answer: none, value: undefined });
  });

  test("inviting: 201 with the user; a 200, and a 201 that is not a user, are no answer; a refusal gives its answer and no value", async () => {
    answering(201, INVITED);
    expect(await api.inviteUser("t", { email: "new@example.com", role: "owner" })).toEqual({
      answer: ok(201),
      value: {
        id: OTHER,
        email: "new@example.com",
        role: "owner",
        status: "invited",
        displayName: null,
        invitationExpiresAt: null,
      },
    });
    answering(201, { ...INVITED, role: "admin" });
    expect((await api.inviteUser("t", { email: "a@example.com", role: "agent" })).answer).toEqual(
      none,
    );
    // A 200 is not this call's success: its answer is passed on, with no value.
    answering(200, INVITED);
    expect(await api.inviteUser("t", { email: "a@example.com", role: "agent" })).toEqual({
      answer: ok(200),
      value: undefined,
    });
    answering(409, { code: "already-user", title: "never shown" });
    expect(await api.inviteUser("t", { email: "a@example.com", role: "agent" })).toEqual({
      answer: { status: 409, code: "already-user", fields: [], retryAfter: undefined },
      value: undefined,
    });
  });

  test("a role change: 200 with the user asked about; a 200 about somebody else is no answer", async () => {
    answering(200, { ...AGENT, role: "owner" });
    expect((await api.changeUserRole("t", ID, "owner")).value).toEqual({
      id: ID,
      email: "agent@example.com",
      role: "owner",
      status: "active",
      displayName: null,
    });
    expect(await api.changeUserRole("t", OTHER, "owner")).toEqual({
      answer: none,
      value: undefined,
    });
    answering(409, { code: "last-owner" });
    expect((await api.changeUserRole("t", ID, "agent")).answer.code).toBe("last-owner");
  });

  test("a removal: 204 is all it says; a 200 is not its success", async () => {
    answering(204, undefined);
    expect(await api.removeUser("t", ID)).toEqual({ answer: ok(204), value: true });
    answering(200, AGENT);
    expect(await api.removeUser("t", ID)).toEqual({ answer: ok(200), value: undefined });
    answering(404, { code: "not-found" });
    expect((await api.removeUser("t", ID)).answer.status).toBe(404);
  });
});
