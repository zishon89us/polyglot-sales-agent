// What the dashboard's own files may not hold (design note m4-u6,
// sections 4 to 6). These read the files as text. They are a net for
// accidents and not the control: the controls are React's escaping of a
// text child and the content security policy, each tested elsewhere.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, test } from "vitest";

const APP = import.meta.dirname;
const SELF = "boundary.test.ts";

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    if (name === "node_modules" || name === ".next") {
      return [];
    }
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}
const SOURCES = files(APP)
  .filter(
    (path) =>
      /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css|json)$/.test(path) && !path.endsWith("next-env.d.ts"),
  )
  .map((path) => ({
    name: relative(APP, path).split(sep).join("/"),
    text: readFileSync(path, "utf8"),
  }));
const isTest = (name: string): boolean =>
  /\.test\.tsx?$/.test(name) || name.startsWith("test/") || name.startsWith("browser/");

/** X2: ways to put a string into a page as markup, or to run one. */
const MARKUP = [
  "dangerouslySetInnerHTML",
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "createContextualFragment",
  "DOMParser",
  "document.write",
  "setAttribute(",
  "srcDoc",
  "eval(",
  "new Function",
  "style=",
];
/** A spread into an element: an object from the API could carry any prop. */
const SPREAD = /<[A-Za-z][^<>]*\{\s*\.\.\./;

function markupProblems(sources: readonly { name: string; text: string }[]): string[] {
  const problems: string[] = [];
  for (const { name, text } of sources) {
    // This list itself, and the browser cases, which put such things into a page to see them refused.
    if (name === SELF || name.startsWith("browser/")) {
      continue;
    }
    for (const word of MARKUP) {
      if (text.includes(word)) {
        problems.push(`${name}: ${word}`);
      }
    }
    if (SPREAD.test(text)) {
      problems.push(`${name}: a spread into an element`);
    }
  }
  return problems;
}

/** Section 4: what the app may not use in this unit. */
function featureProblems(sources: readonly { name: string; text: string }[]): string[] {
  const problems: string[] = [];
  for (const { name, text } of sources) {
    if (isTest(name)) {
      continue;
    }
    if (/["']use server["']/.test(text)) {
      problems.push(`${name}: a server action`);
    }
    if (/(^|\/)(route|proxy|middleware)\.(ts|tsx)$/.test(name)) {
      problems.push(`${name}: a route handler or a proxy file`);
    }
    if (/from\s+["']next\/image["']/.test(text)) {
      problems.push(`${name}: next/image`);
    }
    if ((name.startsWith("app/") || name.startsWith("components/")) && /process\.env/.test(text)) {
      problems.push(`${name}: reads the environment`);
    }
    // X3: no address in a page comes from a value.
    if (/\b(href|src)=\{/.test(text)) {
      problems.push(`${name}: an address from a value`);
    }
  }
  return problems;
}

const IMPORT = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;

/** Section 6: what a file that is not a test may import. */
function importProblems(sources: readonly { name: string; text: string }[]): string[] {
  const problems: string[] = [];
  for (const { name, text } of sources) {
    if (isTest(name) || !/\.[cm]?[jt]sx?$/.test(name)) {
      continue;
    }
    const server = name === "server.ts" || name.startsWith("server/");
    for (const [, target = ""] of text.matchAll(IMPORT)) {
      if (target.startsWith("@polyglot-sales-agent/")) {
        if (!(server && target === "@polyglot-sales-agent/core")) {
          problems.push(`${name}: imports ${target}`);
        }
      } else if (target === "pg" || target.startsWith("pg/")) {
        problems.push(`${name}: imports ${target}`);
      } else if (target.startsWith(".")) {
        const reached = resolve(APP, name, "..", target);
        if (reached !== APP && !reached.startsWith(APP + sep)) {
          problems.push(`${name}: reaches out of the dashboard`);
        } else if (isTest(relative(APP, reached).split(sep).join("/"))) {
          // What the tests may do, the app may not borrow.
          problems.push(`${name}: imports a file of the tests`);
        }
      }
    }
  }
  return problems;
}

describe("the dashboard's own files", () => {
  test("there are files to read, the pages and the server among them", () => {
    const names = SOURCES.map((source) => source.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "app/layout.tsx",
        "app/page.tsx",
        "app/global.css",
        "components/untrusted-text.tsx",
        "server.ts",
        "server/forward.ts",
        "next.config.ts",
      ]),
    );
  });

  test("X2: none puts a string into a page as markup, runs one, or sets a style inline", () => {
    expect(markupProblems(SOURCES)).toEqual([]);
  });

  test("none uses a server action, a route handler, a proxy file or the image service; no page reads the environment or takes an address from a value", () => {
    expect(featureProblems(SOURCES)).toEqual([]);
  });

  test("none that is not a test imports a workspace package but the core for the server's log, the database, or a file outside the dashboard", () => {
    expect(importProblems(SOURCES)).toEqual([]);
  });

  test("the package depends on the core alone of this workspace, and the API only for its tests", () => {
    const manifest = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies).sort()).toEqual([
      "@polyglot-sales-agent/core",
      "next",
      "react",
      "react-dom",
    ]);
    expect(
      Object.keys(manifest.devDependencies).filter((name) => name.startsWith("@polyglot")),
    ).toEqual(["@polyglot-sales-agent/api"]);
  });
});

describe("the checks fail when they should", () => {
  const one = (name: string, text: string) => [{ name, text }];

  test.each<[string, string]>([
    ...MARKUP.map((word): [string, string] => [word, `const a = x.${word};`]),
    ["a style prop", "<p style={{ color: value }}>x</p>"],
  ])("X2: %s", (_word, text) => {
    expect(markupProblems(one("components/a.tsx", text))).toHaveLength(1);
  });

  test("a file the type check does not read is read here all the same, and there is none today", () => {
    expect(
      markupProblems(one("components/a.jsx", "<p dangerouslySetInnerHTML={x} />")),
    ).toHaveLength(1);
    expect(SOURCES.filter((source) => /\.[cm]?jsx?$/.test(source.name))).toEqual([]);
  });

  test("X2: a spread into an element, and not one into a function's arguments or an object", () => {
    expect(markupProblems(one("components/a.tsx", "<a {...props}>x</a>"))).toEqual([
      "components/a.tsx: a spread into an element",
    ]);
    expect(
      markupProblems(one("components/a.tsx", '<a className="b" { ...props } />')),
    ).toHaveLength(1);
    expect(markupProblems(one("server/a.ts", "const b = { ...a }; f(...c); [...d];"))).toEqual([]);
  });

  test.each([
    ["app/actions.ts", '"use server";\nexport async function a() {}', "a server action"],
    ["app/api/x/route.ts", "export function GET() {}", "a route handler or a proxy file"],
    ["proxy.ts", "export function proxy() {}", "a route handler or a proxy file"],
    ["middleware.ts", "export function middleware() {}", "a route handler or a proxy file"],
    ["app/page.tsx", 'import Image from "next/image";', "next/image"],
    ["components/a.tsx", "const a = process.env.PSA_API_URL;", "reads the environment"],
    ["app/page.tsx", "<a href={link}>x</a>", "an address from a value"],
    ["components/a.tsx", "<img src={address} alt='' />", "an address from a value"],
  ])("%s", (name, text, problem) => {
    expect(featureProblems(one(name, text))).toEqual([`${name}: ${problem}`]);
  });

  test("the server may read the environment; a fixed address in a page is not one from a value", () => {
    expect(featureProblems(one("server/config.ts", "process.env.PSA_ENV"))).toEqual([]);
    expect(featureProblems(one("app/page.tsx", '<a href="/sign-in">x</a>'))).toEqual([]);
  });

  test.each([
    [
      "app/page.tsx",
      'import { x } from "@polyglot-sales-agent/core";',
      "imports @polyglot-sales-agent/core",
    ],
    [
      "components/a.tsx",
      'import { x } from "@polyglot-sales-agent/core";',
      "imports @polyglot-sales-agent/core",
    ],
    [
      "next.config.ts",
      'import { x } from "@polyglot-sales-agent/core";',
      "imports @polyglot-sales-agent/core",
    ],
    [
      "server/a.ts",
      'import { x } from "@polyglot-sales-agent/db";',
      "imports @polyglot-sales-agent/db",
    ],
    [
      "server/a.ts",
      'import { x } from "@polyglot-sales-agent/api";',
      "imports @polyglot-sales-agent/api",
    ],
    ["server/a.ts", 'const pg = await import("pg");', "imports pg"],
    ["server/a.ts", 'const pg = require("pg");', "imports pg"],
    ["server/a.ts", 'import "pg/lib/client.js";', "imports pg/lib/client.js"],
    ["server/a.ts", 'import { x } from "../../api/src/auth.ts";', "reaches out of the dashboard"],
    [
      "app/a/page.tsx",
      'import { x } from "../../../../packages/db/src/index.ts";',
      "reaches out of the dashboard",
    ],
    ["app/page.tsx", 'import { raw } from "../test/harness.ts";', "imports a file of the tests"],
    [
      "components/a.jsx",
      'import { x } from "../browser/pages.browser.ts";',
      "imports a file of the tests",
    ],
    [
      "components/a.mjs",
      'import { x } from "@polyglot-sales-agent/db";',
      "imports @polyglot-sales-agent/db",
    ],
  ])("%s: %s", (name, text, problem) => {
    expect(importProblems(one(name, text))).toEqual([`${name}: ${problem}`]);
  });

  test("the server's log, a file of the dashboard's own, and anything in a test are allowed", () => {
    expect(
      importProblems([
        { name: "server/a.ts", text: 'import { logTo } from "@polyglot-sales-agent/core";' },
        { name: "app/a/page.tsx", text: 'import { A } from "../../components/a.tsx";' },
        { name: "server/a.test.ts", text: 'import { x } from "@polyglot-sales-agent/api";' },
        { name: "test/harness.ts", text: 'import { x } from "@polyglot-sales-agent/api";' },
      ]),
    ).toEqual([]);
  });
});
