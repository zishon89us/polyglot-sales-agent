// The dashboard's settings (design note m4-u6, section 6).

import { describe, expect, test } from "vitest";
import { ConfigError, readConfig } from "./config.ts";

const GOOD = {
  PSA_ENV: "development",
  NODE_ENV: "production",
  PSA_API_URL: "http://127.0.0.1:3000",
};

describe("the settings", () => {
  test("the least that must be set, and what the rest is then", () => {
    expect(readConfig(GOOD)).toEqual({
      environment: "development",
      api: { secure: false, hostname: "127.0.0.1", port: 3000 },
      host: "127.0.0.1",
      port: 3001,
    });
  });

  test("the API's address: http or https, a host, perhaps a port, perhaps one slash", () => {
    const api = (url: string) => readConfig({ ...GOOD, PSA_API_URL: url }).api;
    expect(api("http://api:3000/")).toEqual({ secure: false, hostname: "api", port: 3000 });
    expect(api("http://api")).toEqual({ secure: false, hostname: "api", port: 80 });
    expect(api("https://api.example.com")).toEqual({
      secure: true,
      hostname: "api.example.com",
      port: 443,
    });
    expect(api("http://[::1]:3000")).toEqual({ secure: false, hostname: "::1", port: 3000 });
    // A port that is the scheme's own may be written.
    expect(api("http://api:80")).toEqual({ secure: false, hostname: "api", port: 80 });
    expect(api("https://api:443/")).toEqual({ secure: true, hostname: "api", port: 443 });
    expect(api("https://api:80")).toEqual({ secure: true, hostname: "api", port: 80 });
  });

  test.each([
    ["not set", undefined],
    ["empty", ""],
    ["a path", "http://api:3000/api"],
    ["two slashes", "http://api:3000//"],
    ["a query", "http://api:3000/?a=1"],
    ["a fragment", "http://api:3000/#a"],
    ["a user and a password", "http://user:local-only@api:3000"],
    ["another scheme", "ftp://api:3000"],
    ["no scheme", "api:3000"],
    ["not an address", "http://"],
    ["spaces around it", " http://api:3000 "],
    ["upper case, which is not the origin as written", "HTTP://API:3000"],
    ["port 0", "http://api:0"],
    ["a port too large", "http://api:65536"],
    ["a host that ends in a dot or a dash", "http://api-:3000"],
    ["an underscore in the host", "http://my_api:3000"],
  ])("the API's address, %s, is refused, and the message does not repeat it", (_name, value) => {
    const env = { ...GOOD, PSA_API_URL: value };
    expect(() => readConfig(env)).toThrow(
      "PSA_API_URL must be the API's origin: http or https, a host, perhaps a port",
    );
    try {
      readConfig(env);
    } catch (error) {
      expect((error as Error).message).not.toContain("local-only");
      expect((error as Error).message).not.toContain("api:3000");
    }
  });

  test("where it runs has no default, and NODE_ENV must be production", () => {
    expect(() => readConfig({ ...GOOD, PSA_ENV: undefined })).toThrow("PSA_ENV must be set");
    expect(() => readConfig({ ...GOOD, PSA_ENV: "staging" })).toThrow("PSA_ENV must be set");
    for (const value of [undefined, "development", "test", ""]) {
      expect(() => readConfig({ ...GOOD, NODE_ENV: value })).toThrow("NODE_ENV must be production");
    }
    expect(readConfig({ ...GOOD, PSA_ENV: "production" }).environment).toBe("production");
  });

  test("where to listen: a host set to nothing is refused, 0.0.0.0 is taken as said", () => {
    expect(readConfig({ ...GOOD, PSA_DASHBOARD_HOST: "0.0.0.0" }).host).toBe("0.0.0.0");
    expect(readConfig({ ...GOOD, PSA_DASHBOARD_PORT: "8080" }).port).toBe(8080);
    expect(readConfig({ ...GOOD, PSA_DASHBOARD_HOST: "::1" }).host).toBe("::1");
    expect(readConfig({ ...GOOD, PSA_DASHBOARD_HOST: "dashboard.internal" }).host).toBe(
      "dashboard.internal",
    );
    for (const host of ["", " ", " 127.0.0.1", "not a host", "*", "127.0.0.1:80", "a/b"]) {
      expect(() => readConfig({ ...GOOD, PSA_DASHBOARD_HOST: host })).toThrow(
        "PSA_DASHBOARD_HOST must be an address to listen on, or not set",
      );
    }
    for (const port of ["", "0", "65536", "80a", "-1", "3001 "]) {
      expect(() => readConfig({ ...GOOD, PSA_DASHBOARD_PORT: port })).toThrow(
        "PSA_DASHBOARD_PORT must be a port number, or not set",
      );
    }
  });

  test("a wrong setting is an error of its own kind, so that only its words are ever printed", () => {
    expect(() => readConfig({})).toThrow(ConfigError);
  });

  test("every wrong setting is named at once", () => {
    expect(() => readConfig({})).toThrow(
      "PSA_ENV must be set to development or production; NODE_ENV must be production: the dashboard serves a built app only; PSA_API_URL must be the API's origin: http or https, a host, perhaps a port",
    );
  });
});
