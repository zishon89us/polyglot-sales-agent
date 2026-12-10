// Two walls (ADR 0015). The SMTP library is named by one source file, so
// that another way of sending is one more file and nothing else changes.
// The scan reads names as they are written: an import put together from
// pieces would pass it, and is a reviewer's to see. And
// this package imports nothing else from this repository: what an email
// says is its caller's business.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function sources(): string[] {
  const found: string[] = [];
  for (const top of ["apps", "packages", "tools", "evals"]) {
    for (const name of readdirSync(`${root}${top}`, { recursive: true, encoding: "utf8" })) {
      const path = `${top}/${name}`;
      if (
        (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i.test(name) || /(^|\/)package\.json$/.test(name)) &&
        !/(^|\/)(node_modules|fixtures)\//.test(path)
      ) {
        found.push(path);
      }
    }
  }
  // The repository's own package file, where a dependency could also be named.
  found.push("package.json");
  return found.sort();
}

describe("the email package's walls", () => {
  const files = sources();

  test("the scan found the files it is about", () => {
    expect(files).toContain("packages/email/src/smtp.ts");
    expect(files).toContain("packages/email/package.json");
    expect(files.length).toBeGreaterThan(100);
  });

  test("only the SMTP sender, its package and this test name the SMTP library", () => {
    const naming = files.filter((path) =>
      /nodemailer/i.test(readFileSync(`${root}${path}`, "utf8")),
    );
    expect(naming).toEqual([
      "packages/email/package.json",
      "packages/email/src/boundary.test.ts",
      "packages/email/src/smtp.ts",
    ]);
  });

  test("only the worker sends: no other app or package imports this one (ADR 0015)", () => {
    const importing = files.filter(
      (path) =>
        !path.startsWith("packages/email/") &&
        /@polyglot-sales-agent\/email\b/.test(readFileSync(`${root}${path}`, "utf8")),
    );
    expect(importing.every((path) => path.startsWith("apps/worker/"))).toBe(true);
    expect(importing).toContain("apps/worker/package.json");
    expect(importing).toContain("apps/worker/src/email.ts");
  });

  test("the package imports nothing else from this repository", () => {
    const own = files.filter((path) => path.startsWith("packages/email/"));
    const reaching = own.filter((path) => {
      const text = readFileSync(`${root}${path}`, "utf8");
      return (
        /@polyglot-sales-agent\/(?!email["/])/.test(text.replace(/"name":\s*"[^"]+"/, "")) ||
        /from\s+["']\.\.\/\.\.\//.test(text)
      );
    });
    expect(reaching).toEqual([]);
  });
});
