// The calls the pages make (design note m4-u7, rule R1), with a stand-in
// for `fetch`: each call's method, address, headers and body; the forgery
// token on the two calls that need it and on no other; and what a page is
// given back for each kind of answer.

import { afterEach, describe, expect, test, vi } from "vitest";
import * as api from "./api.ts";
import {
  acceptInvitation,
  changePassword,
  confirmReset,
  readSession,
  requestReset,
  signIn,
  signOut,
} from "./api.ts";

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
    await acceptInvitation("i".repeat(43), "local-only new words");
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
        body: { token: "i".repeat(43), password: "local-only new words" },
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

describe("what a page is given back", () => {
  test("a session: who is signed in and the forgery token, and nothing else of the answer", async () => {
    answering(200, SESSION);
    expect(await signIn("a@example.com", "b")).toEqual({
      answer: { status: 200, code: undefined, fields: [], retryAfter: undefined },
      session: { email: "owner@example.com", role: "owner", csrfToken: "token-of-the-session" },
    });
    expect((await readSession()).session?.email).toBe("owner@example.com");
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
