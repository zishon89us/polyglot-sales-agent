// The rules for the business's own people that are pure: the dashboard's
// origin, and a password as it is hashed. (`isStaffAddress` is held
// against the email package's rule in the worker's tests, which can see
// both.)

import { describe, expect, test } from "vitest";
import {
  dashboardOrigin,
  LOCKOUT,
  PASSWORD,
  passwordFor,
  RESET_EMAILS,
  SESSION,
  SOURCE_LIMITS,
} from "./access.ts";

describe("the dashboard's origin", () => {
  test.each([
    ["https://dashboard.example.com", "https://dashboard.example.com"],
    ["https://dashboard.example.com/", "https://dashboard.example.com"],
    ["https://Dashboard.Example.com", "https://dashboard.example.com"],
    ["http://127.0.0.1:3001", "http://127.0.0.1:3001"],
    ["http://[::1]:3001", "http://[::1]:3001"],
  ])("%j is %j", (text, origin) => {
    expect(dashboardOrigin(text)).toBe(origin);
  });

  test.each([
    "",
    "dashboard.example.com",
    "ftp://dashboard.example.com",
    "https://dashboard.example.com/app",
    "https://dashboard.example.com/?next=x",
    "https://dashboard.example.com?",
    "https://dashboard.example.com#",
    "https://someone:local-only-word@dashboard.example.com",
    "https://@dashboard.example.com",
    // Read as an address only after being put right.
    "https://dashboard.example.com:443",
    "https://dashboard.example.com/..",
    "https:dashboard.example.com",
    "https://dashboard.example.com;x",
    "https://0x7f.1",
    "https://.",
    "https://a..b",
    "https://-a.example.com",
    "https://a-.example.com",
    "https://dashboard.example.com.",
    " https://dashboard.example.com",
  ])("%j is not written as an origin", (text) => {
    expect(dashboardOrigin(text)).toBeUndefined();
  });
});

describe("a password as it is hashed or checked (P1)", () => {
  const E_ACUTE = String.fromCodePoint(0xe9);
  const E_THEN_ACUTE = `e${String.fromCodePoint(0x301)}`;

  test("the figures are the glossary's and the ADR's", () => {
    expect(PASSWORD).toEqual({ minCharacters: 12, maxBytes: 1024 });
    expect(LOCKOUT).toEqual({ failures: 5, windowMs: 900_000, lockMs: 900_000 });
    expect(SESSION).toEqual({ idleMs: 3_600_000, totalMs: 43_200_000, touchMs: 60_000 });
    expect(SOURCE_LIMITS).toEqual({
      "sign-in": { limit: 20, windowMs: 900_000 },
      "reset-request": { limit: 5, windowMs: 3_600_000 },
    });
    expect(RESET_EMAILS).toEqual({ limit: 3, windowMs: 3_600_000 });
  });

  test("two normal forms of one password are one password", () => {
    const one = passwordFor(`caf${E_ACUTE} au lait pw`, "setting");
    const two = passwordFor(`caf${E_THEN_ACUTE} au lait pw`, "setting");
    expect(one).toEqual({ password: `caf${E_ACUTE} au lait pw` });
    expect(two).toEqual(one);
  });

  test("set: twelve characters or more, counted as characters after the normal form", () => {
    expect(passwordFor("a".repeat(11), "setting")).toEqual({ problem: "too-short" });
    expect(passwordFor("a".repeat(12), "setting")).toEqual({ password: "a".repeat(12) });
    // Eleven letters and an accent written apart: twelve units typed, eleven characters.
    expect(passwordFor(`${"a".repeat(10)}${E_THEN_ACUTE}`, "setting")).toEqual({
      problem: "too-short",
    });
    // Twelve characters of two units each are twelve, not twenty-four and not six.
    const faces = String.fromCodePoint(0x1f600).repeat(12);
    expect(passwordFor(faces, "setting")).toEqual({ password: faces });
    expect(passwordFor(String.fromCodePoint(0x1f600).repeat(11), "setting")).toEqual({
      problem: "too-short",
    });
  });

  test("checked: a short one is taken; the 1,024 bytes are measured after the normal form, for both uses", () => {
    expect(passwordFor("short", "checking")).toEqual({ password: "short" });
    expect(passwordFor("", "checking")).toEqual({ password: "" });
    for (const use of ["setting", "checking"] as const) {
      expect(passwordFor("p".repeat(1024), use)).toEqual({ password: "p".repeat(1024) });
      expect(passwordFor("p".repeat(1025), use)).toEqual({ problem: "too-long" });
      // 512 of two bytes each is 1,024; written apart they are 1,536 before the normal form.
      expect(passwordFor(E_THEN_ACUTE.repeat(512), use)).toEqual({
        password: E_ACUTE.repeat(512),
      });
      expect(passwordFor(`${E_ACUTE.repeat(512)}p`, use)).toEqual({ problem: "too-long" });
    }
  });

  test.each([
    [undefined],
    [null],
    [7],
    [["a password in a list"]],
    [{ password: "x" }],
    [`half a character ${String.fromCharCode(0xd83d)}`],
    [`${String.fromCharCode(0xde00)} the other half`],
  ])("what is not text, or not whole text, is not a password: %j", (given) => {
    expect(passwordFor(given, "checking")).toEqual({ problem: "not-text" });
    expect(passwordFor(given, "setting")).toEqual({ problem: "not-text" });
  });
});
