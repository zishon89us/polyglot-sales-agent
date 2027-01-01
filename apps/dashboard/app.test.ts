// The built app behind the dashboard's own server, as a process (design
// note m4-u6, sections 4 and 7): what a browser is told on a page, what
// the framework is kept from, and what the process prints. Needs a build:
// `pnpm run build`.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOG_EVENTS } from "@polyglot-sales-agent/core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EARLY_PROPERTY, earlyScript } from "./lib/early.ts";
import { CRLF, raw, request, type StandIn, standIn } from "./test/harness.ts";
import { APP, type Running, refusedStart, requireBuild, start } from "./test/process.ts";

let api: StandIn;
let development: Running;
let production: Running;

beforeAll(async () => {
  api = await standIn();
  const settings = { PSA_API_URL: `http://127.0.0.1:${api.port}` };
  development = await start({ ...settings, PSA_ENV: "development" });
  production = await start({ ...settings, PSA_ENV: "production" });
}, 60_000);

afterAll(async () => {
  await development?.stop();
  await production?.stop();
  await api?.close();
});

const get = (target: string, headers: string[] = [], on: Running = development) =>
  raw(on, request(`GET ${target} HTTP/1.1`, ["Accept-Encoding: identity", ...headers]));

const policyOf = (nonce: string): string =>
  `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
const nonceOf = (headers: Readonly<Record<string, readonly string[]>>): string =>
  /'nonce-([A-Za-z0-9+/]{22}==)'/.exec(headers["content-security-policy"]?.[0] ?? "")?.[1] ?? "";
const PAGE = {
  "x-content-type-options": ["nosniff"],
  "referrer-policy": ["same-origin"],
  "x-frame-options": ["DENY"],
  "cross-origin-opener-policy": ["same-origin"],
  "cross-origin-resource-policy": ["same-origin"],
  "permissions-policy": ["camera=(), microphone=(), geolocation=(), payment=()"],
};

describe("what a browser is told on a page (H1, H3 to H10)", () => {
  test.each([
    ["/", 200, "This page needs JavaScript."],
    ["/no-such-page", 404, "There is no page at this address."],
  ])(
    "%s: the policy with a nonce of its own, the other headers, never cached, and the app's own words",
    async (target, status, words) => {
      const sent = await get(target);
      expect(sent.status).toBe(status);
      const nonce = nonceOf(sent.headers);
      expect(nonce).not.toBe("");
      expect(sent.headers["content-security-policy"]).toEqual([policyOf(nonce)]);
      expect(sent.headers).toMatchObject(PAGE);
      expect(sent.headers["cache-control"]?.[0]).toContain("no-store");
      expect(sent.headers["x-powered-by"]).toBeUndefined();
      expect(sent.headers["server"]).toBeUndefined();
      expect(sent.headers["strict-transport-security"]).toBeUndefined();
      expect(sent.text).toContain(words);
      // Every script of the page carries the answer's nonce, and there is at least one.
      const scripts = sent.text.match(/<script[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) {
        expect(script).toContain(`nonce="${nonce}"`);
      }
      // No inline style of any kind: the policy would refuse it.
      expect(sent.text).not.toMatch(/<style|\sstyle\s*=/);
    },
  );

  test("m4-u18d: a signed-in page's document holds the script that asks the API early, exactly as written and with the answer's nonce, before the page's own content; no other page holds it", async () => {
    for (const [target, page] of [
      ["/", "home"],
      ["/setup", "setup"],
      ["/users", "users"],
    ] as const) {
      const sent = await get(target, [], production);
      const nonce = nonceOf(sent.headers);
      const script = `<script nonce="${nonce}">${earlyScript(page)}</script>`;
      expect(sent.text.split(script)).toHaveLength(2);
      // Read before the heading, and so before anything else of the page.
      expect(sent.text.indexOf(script)).toBeLessThan(sent.text.indexOf("<h1"));
      // Its text is in the document once more, as data the framework writes for the browser: not a second script.
      expect(sent.text).toContain(EARLY_PROPERTY);
      expect(
        sent.text.split("<script").filter((part) => part.includes("(function(w,p)")),
      ).toHaveLength(2);
    }
    for (const target of [
      "/sign-in",
      "/forgot",
      "/password",
      "/reset",
      "/invitation",
      "/nowhere",
    ]) {
      expect((await get(target, [], production)).text).not.toContain(EARLY_PROPERTY);
    }
  });

  test("two answers carry different nonces", async () => {
    const nonces = new Set<string>();
    for (let at = 0; at < 5; at += 1) {
      nonces.add(nonceOf((await get("/")).headers));
    }
    expect(nonces.size).toBe(5);
  });

  test("H8: sent in production and not in development", async () => {
    expect((await get("/", [], production)).headers["strict-transport-security"]).toEqual([
      "max-age=31536000",
    ]);
    expect((await get("/")).headers["strict-transport-security"]).toBeUndefined();
  });

  test("H10: a file of the app's code is cached for good and carries the headers", async () => {
    const page = await get("/");
    const file = /src="(\/_next\/static\/[^"]+\.js)"/.exec(page.text)?.[1] ?? "";
    expect(file).not.toBe("");
    const sent = await get(file);
    expect(sent.status).toBe(200);
    expect(sent.headers["cache-control"]?.[0]).toContain("immutable");
    expect(sent.headers).toMatchObject(PAGE);
  });

  test("the framework is told nothing by a header a browser chose: a forged policy names no nonce, and forged forwarding headers change nothing", async () => {
    const forged = "Zm9yZ2VkZm9yZ2VkZm9yZ2VkZg==";
    const sent = await get("/", [
      `Content-Security-Policy-Report-Only: script-src 'nonce-${forged}'`,
      `Content-Security-Policy: script-src 'nonce-${forged}'`,
      "X-Forwarded-Host: evil.example.com",
      "X-Forwarded-Proto: https",
      "X-Forwarded-For: 203.0.113.9",
    ]);
    expect(sent.status).toBe(200);
    expect(sent.text).not.toContain(forged);
    expect(sent.text).not.toContain("evil.example.com");
    expect(nonceOf(sent.headers)).not.toBe("");
  });

  test("the framework's image service, and its health route's other spellings, are 404", async () => {
    expect((await get("/_next/image?url=%2Ffavicon.ico&w=64&q=75")).status).toBe(404);
    expect((await get("/healthz?x")).status).toBe(404);
    const posted = await raw(development, request("POST /healthz HTTP/1.1", ["Content-Length: 0"]));
    expect(posted.status).toBe(404);
    expect((await get("/healthz")).status).toBe(200);
  });

  test("a request under /api/ goes to the API with the socket's address, and its answer comes back with the headers of a non-page", async () => {
    const before = api.received().length;
    const sent = await get("/api/v1/session", ["X-Forwarded-For: 203.0.113.9"]);
    expect(sent.status).toBe(200);
    expect(sent.headers["content-security-policy"]).toEqual([
      "default-src 'none'; frame-ancestors 'none'",
    ]);
    expect(sent.headers["referrer-policy"]).toEqual(["no-referrer"]);
    expect(api.received().slice(before).join("")).toContain(
      `x-forwarded-for: 203.0.113.9, 127.0.0.1${CRLF}`,
    );
  });
});

describe("what the process prints", () => {
  test("in production every line is a line of the log, and nothing of a request is in any: not a header's value, not a path", async () => {
    // Each makes the framework print something in its own words.
    await raw(
      production,
      request("POST / HTTP/1.1", ["Next-Action: marker-abc", "Content-Length: 2"], "[]"),
    );
    await get("/marker-path-def", [], production);
    await get("/_next/static/marker-file-ghi.js", [], production);
    // This one the framework answers 500 and prints at the level of an error.
    const starred = await raw(
      production,
      `OPTIONS * HTTP/1.1${CRLF}host: marker-mno.example.com${CRLF}connection: close${CRLF}${CRLF}`,
    );
    expect(starred.status).toBe(500);
    expect(starred.text).not.toContain("marker");
    await raw(production, request("GET /api/v1/marker-jkl HTTP/1.1"));
    const lines = production.output().trim().split("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed["service"]).toBe("dashboard");
      expect(LOG_EVENTS).toContain(parsed["event"]);
    }
    expect(production.output()).not.toContain("marker");
    expect(production.output()).toContain('"event":"framework-output"');
    expect(production.output()).toMatch(
      /"level":"error","service":"dashboard","event":"framework-output"/,
    );
  });

  test("a wrong setting stops the process, named by its setting and not by its value", async () => {
    const stopped = await refusedStart({
      NODE_ENV: "production",
      PSA_ENV: "production",
      PSA_API_URL: "http://user:local-only-value@api:3000/path",
    });
    expect(stopped.code).toBe(1);
    expect(stopped.output).toContain("PSA_API_URL must be the API's origin");
    expect(stopped.output).toContain('"event":"could-not-start"');
    expect(stopped.output).not.toContain("local-only-value");
    const mode = await refusedStart({
      NODE_ENV: "development",
      PSA_ENV: "development",
      PSA_API_URL: "http://127.0.0.1:3000",
    });
    expect(mode.code).toBe(1);
    expect(mode.output).toContain("NODE_ENV must be production");
  });

  test("a port that is taken stops the process with a failure and a line that says so, and prints no words of the error", async () => {
    const stopped = await refusedStart({
      NODE_ENV: "production",
      PSA_ENV: "production",
      PSA_API_URL: "http://127.0.0.1:3000",
      PSA_DASHBOARD_PORT: String(api.port),
    });
    expect(stopped.code).toBe(1);
    const lines = stopped.output.trim().split("\n");
    for (const line of lines) {
      expect(JSON.parse(line)["service"]).toBe("dashboard");
    }
    expect(stopped.output).toMatch(/"event":"could-not-start","code":"EADDRINUSE"/);
    expect(stopped.output).not.toContain('"event":"listening"');
  });
});

describe("what the build made, and what it left alone", () => {
  test("one page is made ahead of time, the framework's global-error page, and no other", () => {
    requireBuild();
    const manifest = JSON.parse(
      readFileSync(join(APP, ".next", "prerender-manifest.json"), "utf8"),
    ) as { routes: Record<string, unknown>; dynamicRoutes: Record<string, unknown> };
    expect(Object.keys(manifest.routes)).toEqual(["/_global-error"]);
    expect(Object.keys(manifest.dynamicRoutes)).toEqual([]);
  });

  test("the build left the dashboard's own type settings as they were committed, and what it writes is ignored by git", () => {
    const settings = JSON.parse(readFileSync(join(APP, "tsconfig.json"), "utf8")) as {
      extends: string;
      compilerOptions: Record<string, unknown>;
      include: string[];
    };
    expect(settings.extends).toBe("../../tsconfig.base.json");
    // Nothing that weakens the base: the framework adds `strict: false` to a file it writes itself.
    expect(Object.keys(settings.compilerOptions).sort()).toEqual([
      "allowJs",
      "esModuleInterop",
      "incremental",
      "isolatedModules",
      "jsx",
      "lib",
      "module",
      "moduleResolution",
      "plugins",
      "resolveJsonModule",
    ]);
    const ignored = execFileSync(
      "git",
      ["check-ignore", "apps/dashboard/next-env.d.ts", "apps/dashboard/.next/BUILD_ID"],
      { cwd: join(APP, "..", ".."), encoding: "utf8" },
    );
    expect(ignored.trim().split("\n")).toHaveLength(2);
  });
});
