// The calls the pages make (design note m4-u7, rule R1), with a stand-in
// for `fetch`: each call's method, address, headers and body; the forgery
// token on the two calls that need it and on no other; and what a page is
// given back for each kind of answer.

import { afterEach, describe, expect, test, vi } from "vitest";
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
