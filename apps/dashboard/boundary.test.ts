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
/** m4-u18d, Q1: the one script element the app writes, and the file it is in. */
const SCRIPT_FILE = "components/early.tsx";
const SCRIPT_ELEMENT = "<script nonce={nonce} suppressHydrationWarning>{earlyScript(page)}";
const SCRIPT_IMPORT = 'import { type EarlyPage, earlyScript, nonceOf } from "../lib/early.ts";';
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
    // m4-u18d: a script element's text is not escaped as other text is. One file writes one,
    // and its child is the one constant.
    // Tests name such elements to look for them in a document; they draw none.
    const scripts = isTest(name)
      ? []
      : (text.match(/<script\b[^>]*>[^<]*/g) ?? []).map((one) =>
          one.replace(/\s+/g, " ").replace(/> \{/, ">{").trim(),
        );
    if (name === SCRIPT_FILE ? scripts.join() !== SCRIPT_ELEMENT : scripts.length > 0) {
      problems.push(`${name}: a script element`);
    }
    // And by no other way of naming the element: built by a call, or under another name.
    if (!isTest(name) && /createElement|["'`]script["'`]/.test(text)) {
      problems.push(`${name}: a script element made another way`);
    }
    // The child is the constant of `lib/early.ts`, and not something of that name written here.
    if (name === SCRIPT_FILE && !text.includes(SCRIPT_IMPORT)) {
      problems.push(`${name}: the script's text is not the one of lib/early.ts`);
    }
  }
  return problems;
}

/** m4-u18d, Q1 and Q4: the one request the document's script makes, as it must be written. */
const EARLY_ASK =
  'w.fetch(a,{headers:{accept:"application/json"},cache:"no-store",signal:c.signal}).catch(function(){return null;})';

/** Section 4: what the app may not use in this unit. */
// Written in parts so that this file holds no text with a value put into it.
const PUT_IN = "$" + "{";
/** m4-u18b, W2: the one expression that checks an identifier and builds its address. */
const USER_CALL = `USER_ID.test(id) ? call(method, \`/api/v1/users/${PUT_IN}id}\`, options) : NOT_ASKED`;
const USER_ID_IS = "USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;";
/** The function that holds it, whole, as `lib/api.ts` must write it. */
const USER_FUNCTION = [
  "function callUser(",
  '  method: "PATCH" | "DELETE",',
  "  id: string,",
  "  options: { readonly body?: unknown; readonly csrfToken?: string },",
  "): Promise<{ readonly answer: Answer; readonly body: unknown }> {",
  `  return ${USER_CALL};`,
  "}",
].join("\n");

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
    if (/^(app|components|lib)\//.test(name) && /process\.env/.test(text)) {
      problems.push(`${name}: reads the environment`);
    }
    // m4-u7, R1: the calls to the API are in one file, each address written out.
    // m4-u18d, Q1: and, as the text of the document's script, once in one other file, written
    // exactly so. That file may not hold the word anywhere else, a comment's included; every
    // other file may not call it.
    const rest = name === "lib/early.ts" ? text.replace(EARLY_ASK, "") : text;
    if (
      name !== "lib/api.ts" &&
      (name === "lib/early.ts" ? /\bfetch\b/.test(rest) : /\bfetch\s*\(/.test(rest))
    ) {
      problems.push(`${name}: calls fetch outside lib/api.ts`);
    }
    if (name === "lib/early.ts" && !text.includes(EARLY_ASK)) {
      problems.push(`${name}: the script's question is not the one written here`);
    }
    if (
      name === "lib/api.ts" &&
      /\bcall\s*(?:<[^>]*>)?\s*\((?!\s*"(GET|POST|PATCH|PUT)",\s*"\/api\/v1\/[a-z/-]+"\s*[,)])/.test(
        // m4-u18b, W2: the one built address, as it must be written, is taken out first, once.
        text.replace(/function call\(/, "").replace(USER_CALL, ""),
      )
    ) {
      problems.push(`${name}: a call whose address is not written out`);
    }
    // m4-u18b, W2. A net over the one function that builds an address, and no more: this reads
    // text. The control is the check inside that function.
    if (/^(app|components|lib)\//.test(name)) {
      if (
        /\bsendBeacon\b|\bXMLHttpRequest\b|\bnew\s+Request\b|\bEventSource\b|\bWebSocket\b/.test(
          text,
        )
      ) {
        problems.push(`${name}: a request made another way`);
      }
    }
    if (name === "lib/api.ts") {
      // Comments say these words; only the code is looked at.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      // The request itself, written exactly so, and `call` and `fetch` under no other name.
      const others = code.replace(/function call\(/, "").replace("await fetch(path, {", "");
      if (/\bcall\b(?!\s*(?:<[^>]*>)?\s*\()|\bfetch\b/.test(others)) {
        problems.push(`${name}: a request made another way`);
      }
      const built = code.includes(USER_FUNCTION);
      const rest = code.replace(USER_FUNCTION, "").replace(`const ${USER_ID_IS}`, "");
      if (
        // The function whole, as it must be written, or nothing of it at all.
        (!built && /\bcallUser\b/.test(code)) ||
        (built && !code.includes(`const ${USER_ID_IS}`)) ||
        // No other text with a value put into it, by a template or by joining.
        rest.includes(PUT_IN) ||
        /"\/api[^"]*"\s*(\+|\.)|\+\s*"\/api/.test(rest) ||
        // The pattern is declared once, and used only to test.
        /\bUSER_ID\b(?!\.test\()|\bUSER_ID\.test\s*=/.test(rest) ||
        // The function is called with a method written out, and is given no other name.
        /\bcallUser\b(?!\(\s*("PATCH"|"DELETE"),)/.test(rest) ||
        /\bexport\s+default\b/.test(code)
      ) {
        problems.push(`${name}: a built address that is not the one for a user`);
      }
    } else if (/^(app|components|lib)\//.test(name) && /\bcallUser\b|\bUSER_ID\b/.test(text)) {
      problems.push(`${name}: a user's address outside lib/api.ts`);
    }
    if (name === "lib/api.ts" && (text.match(/\bfetch\s*\(/g) ?? []).length > 1) {
      problems.push(`${name}: more than one fetch`);
    }
    // m4-u7, R5 and R6: nothing a person typed, and no token, is kept or logged by a page.
    if (
      /^(app|components|lib)\//.test(name) &&
      /\bconsole\.|localStorage|sessionStorage|indexedDB|document\.cookie|document\.title/.test(
        text,
      )
    ) {
      problems.push(`${name}: logs or keeps something in the browser`);
    }
    // m4-u7, R3: every move a page makes is to an address written out.
    if (/router\.(push|replace)\((?!\s*"\/[a-z-]*"\s*\))/.test(text)) {
      problems.push(`${name}: moves to an address from a value`);
    }
    if (/replaceState\((?![^()]*,\s*"\/[a-z-]*"\s*\))/.test(text)) {
      problems.push(`${name}: rewrites the address from a value`);
    }
    if (
      /location\.(assign|replace)\s*\(|location\.href\s*=|\.open\s*\(|pushState\s*\(/.test(text) ||
      (/^(app|components|lib)\//.test(name) && /location(\.hash)?\s*=[^=]/.test(text))
    ) {
      problems.push(`${name}: leaves the page by an address of its own making`);
    }
    // X3: no address in a page comes from a value.
    if (/\b(href|src|action|formAction)\s*=\s*\{/.test(text)) {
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
        "components/sign-in-form.tsx",
        "components/link-form.tsx",
        "app/sign-in/page.tsx",
        "lib/api.ts",
        "lib/messages.ts",
        "lib/memory.ts",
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

/** The pattern and the function, as they must be written. */
const OK = `const ${USER_ID_IS}\n${USER_FUNCTION}`;

describe("the checks fail when they should", () => {
  const one = (name: string, text: string) => [{ name, text }];

  test.each<[string, string]>([
    ...MARKUP.map((word): [string, string] => [word, `const a = x.${word};`]),
    ["a style prop", "<p style={{ color: value }}>x</p>"],
    ["a script element", "<script>{value}</script>"],
    ["a script element", "<script nonce={nonce}>{code + value}</script>"],
  ])("X2: %s", (_word, text) => {
    expect(markupProblems(one("components/a.tsx", text))).toHaveLength(1);
  });

  test("m4-u18d: the one file that writes a script element writes exactly the one, with the constant as its child", () => {
    const file = "components/early.tsx";
    const written = "<script nonce={nonce} suppressHydrationWarning>{earlyScript(page)}</script>";
    const lines = `${SCRIPT_IMPORT}\n`;
    expect(markupProblems(one(file, lines + written))).toEqual([]);
    expect(markupProblems(one(file, `${lines}return null;`))).toEqual([
      `${file}: a script element`,
    ]);
    // A function of the same name written in the file itself, with another body.
    expect(markupProblems(one(file, `const earlyScript = () => value;\n${written}`))).toEqual([
      `${file}: the script's text is not the one of lib/early.ts`,
    ]);
    // Made by a call, or under another name, anywhere.
    for (const other of [
      'createElement("script", null, value)',
      'const Tag = "script"; <Tag>{value}</Tag>',
    ]) {
      expect(markupProblems(one("components/a.tsx", other)).length).toBeGreaterThan(0);
    }
    expect(markupProblems(one(file, `${lines}${written}<script>{other}</script>`))).toHaveLength(1);
    expect(
      markupProblems(one(file, `${lines}<script nonce={nonce}>{value}</script>`)),
    ).toHaveLength(1);
    expect(SOURCES.some((source) => source.name === file)).toBe(true);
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

  test.each([
    ["lib/a.ts", "const a = process.env.PSA_API_URL;", "reads the environment"],
    ["components/a.tsx", 'await fetch("/api/v1/session");', "calls fetch outside lib/api.ts"],
    ["app/page.tsx", "const r = await fetch (address);", "calls fetch outside lib/api.ts"],
    // m4-u18d, Q1: the script's one question is the text written here, and the file holds no other.
    ["components/early.tsx", EARLY_ASK, "calls fetch outside lib/api.ts"],
    // After an address on the same line, which a rule that cut comments from "//" on did not see.
    [
      "components/heading.tsx",
      'export const g = (x: string) => ["https://x", fetch(x)];',
      "calls fetch outside lib/api.ts",
    ],
    ["lib/api.ts", 'call("GET", path)', "a call whose address is not written out"],
    ["lib/api.ts", 'call("POST", `/api/v1/` + name)', "a call whose address is not written out"],
    [
      "lib/api.ts",
      'call("GET", "https://example.com/x")',
      "a call whose address is not written out",
    ],
    ["lib/api.ts", 'call("GET", "/healthz")', "a call whose address is not written out"],
    ["components/a.tsx", "router.replace(next);", "moves to an address from a value"],
    ["components/a.tsx", "router.push(`/` + page);", "moves to an address from a value"],
    [
      "components/a.tsx",
      "window.history.replaceState(null, '', location.pathname);",
      "rewrites the address from a value",
    ],
    [
      "components/a.tsx",
      'history.replaceState(state, "", target);',
      "rewrites the address from a value",
    ],
    [
      "components/a.tsx",
      "window.location.assign(next);",
      "leaves the page by an address of its own making",
    ],
    [
      "components/a.tsx",
      'location.href = "/sign-in";',
      "leaves the page by an address of its own making",
    ],
    ["components/a.tsx", "window.open(link);", "leaves the page by an address of its own making"],
    ["components/a.tsx", 'router.replace("/" + next);', "moves to an address from a value"],
    [
      "components/a.tsx",
      'router.replace("/sign-in" + location.search);',
      "moves to an address from a value",
    ],
    [
      "lib/api.ts",
      'call("GET", "/api/v1/session" + x)',
      "a call whose address is not written out",
      "a built address that is not the one for a user",
    ],
    ["lib/api.ts", "call(method, x)", "a call whose address is not written out"],
    ["lib/api.ts", 'call("DELETE", "/api/v1/session")', "a call whose address is not written out"],
    // The setup page's two methods are taken (m4-u18a, P1), each still only with an address written out.
    ["lib/api.ts", 'call("PATCH", settingsPath)', "a call whose address is not written out"],
    [
      "lib/api.ts",
      'call("PUT", "/api/v1/tenant/" + part)',
      "a call whose address is not written out",
      "a built address that is not the one for a user",
    ],
    ["lib/api.ts", 'call("HEAD", "/api/v1/tenant")', "a call whose address is not written out"],
    // The users screen's one built address (m4-u18b, W2), written any other way. `OK` is the
    // function and its pattern as they must be; each row adds or changes one thing.
    [
      "lib/api.ts",
      `call(method, \`/api/v1/users/${PUT_IN}id}\`, options)`,
      "a call whose address is not written out",
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `const where = \`/api/v1/tenant/${PUT_IN}part}\`;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} const where = (part: string) => "/api/v1/tenant/" + part;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} const where = "/api/v1/tenant/".concat(part);`,
      "a built address that is not the one for a user",
    ],
    ["lib/api.ts", OK.replace("$/;", "$/i;"), "a built address that is not the one for a user"],
    ["lib/api.ts", `${OK} const USER_ID = /./;`, "a built address that is not the one for a user"],
    // The pattern shadowed or overridden where the check is made (Gate 4, A1).
    [
      "lib/api.ts",
      `${OK} const { USER_ID } = { USER_ID: /./ };`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} const USER_ID: RegExp = /./;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} USER_ID.test = () => true;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      OK.replace("  id: string,", "  id: string,\n  USER_ID: RegExp = /./,"),
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} function other() { return ${USER_CALL}; }`,
      "a call whose address is not written out",
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      OK.replace("USER_ID.test(id) ? ", "id ? "),
      "a call whose address is not written out",
      "a built address that is not the one for a user",
    ],
    // The function under another name, exported, or called with a method that is not written out (A2).
    [
      "lib/api.ts",
      `${OK} callUser(method, id, {});`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} callUser.apply(null, [m, id, {}]);`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} export const z = callUser;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} export default callUser;`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      `${OK} export { callUser as other };`,
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      OK.replace("function callUser(", "export function anyUser("),
      "a built address that is not the one for a user",
    ],
    [
      "lib/api.ts",
      "export function callUser() {}",
      "a built address that is not the one for a user",
    ],
    ["lib/api.ts", 'call("PATCH", address, {})', "a call whose address is not written out"],
    ["components/a.tsx", 'callUser("DELETE", id, {});', "a user's address outside lib/api.ts"],
    // `call` and `fetch` under another name, or a request made some other way (A4).
    [
      "lib/api.ts",
      'const send = call; send("DELETE", "/api/v1/users/" + id);',
      "a request made another way",
      "a built address that is not the one for a user",
    ],
    ["lib/api.ts", "const get = fetch; get(where);", "a request made another way"],
    ["lib/api.ts", 'globalThis["fetch"](where);', "a request made another way"],
    [
      "lib/api.ts",
      'await fetch(path + (options.csrfToken ?? ""), {});',
      "a request made another way",
    ],
    ["lib/api.ts", "navigator.sendBeacon(where);", "a request made another way"],
    ["components/a.tsx", "new XMLHttpRequest();", "a request made another way"],
    ["components/a.tsx", "new Request(where);", "a request made another way"],
    ["lib/a.ts", "new EventSource(where);", "a request made another way"],
    ["app/page.tsx", "new WebSocket(where);", "a request made another way"],
    // Written with a space or a type before the bracket, a call is still a call (Gate 4, G10).
    ["lib/api.ts", "call (method, path)", "a call whose address is not written out"],
    ["lib/api.ts", "call<Tenant>(method, path)", "a call whose address is not written out"],
    [
      "lib/api.ts",
      "await fetch(path, {}); fetch(other);",
      "a request made another way",
      "more than one fetch",
    ],
    [
      "components/a.tsx",
      'history.pushState(s, "", x);',
      "leaves the page by an address of its own making",
    ],
    ["components/a.tsx", "window.location = x;", "leaves the page by an address of its own making"],
    ["components/a.tsx", "location.hash = x;", "leaves the page by an address of its own making"],
    ["components/a.tsx", "<form action={x}>", "an address from a value"],
    ["components/a.tsx", "<button formAction={x}>", "an address from a value"],
    ["components/a.tsx", "<a href = {x}>", "an address from a value"],
    ["lib/api.ts", "console.log(options.body);", "logs or keeps something in the browser"],
    [
      "components/a.tsx",
      'localStorage.setItem("t", token);',
      "logs or keeps something in the browser",
    ],
    ["components/a.tsx", "sessionStorage.length;", "logs or keeps something in the browser"],
    ["app/page.tsx", "document.title = token;", "logs or keeps something in the browser"],
  ])("m4-u7: %s: %s", (name, text, ...problems) => {
    expect(featureProblems(one(name, text))).toEqual(problems.map((one) => `${name}: ${one}`));
  });

  test("m4-u18d, Q1: the script's file holds its one question exactly as written here, and no other request", () => {
    expect(featureProblems(one("lib/early.ts", `const code = \`${EARLY_ASK}\`;`))).toEqual([]);
    expect(featureProblems(one("lib/early.ts", "w.fetch(a,{cache:`no-store`})"))).toEqual([
      "lib/early.ts: calls fetch outside lib/api.ts",
      "lib/early.ts: the script's question is not the one written here",
    ]);
    expect(
      featureProblems(one("lib/early.ts", `const code = \`${EARLY_ASK}\`; fetch(other);`)),
    ).toEqual(["lib/early.ts: calls fetch outside lib/api.ts"]);
    // Not called, only named, and after an address: still a second way to ask.
    expect(
      featureProblems(
        one("lib/early.ts", `const code = \`${EARLY_ASK}\`; export const u = ["http://x", fetch];`),
      ),
    ).toEqual(["lib/early.ts: calls fetch outside lib/api.ts"]);
  });
  test("m4-u18b, W2: the one built address is allowed as lib/api.ts writes it, with its pattern, called with a method written out", () => {
    const text = [
      OK,
      'callUser("PATCH", id, { csrfToken, body: { role } });',
      'callUser("DELETE", id, { csrfToken });',
      'call("GET", "/api/v1/users");',
    ].join("\n");
    expect(featureProblems([{ name: "lib/api.ts", text }])).toEqual([]);
  });

  test("m4-u7: an address written out is allowed, in a move, in the address bar and in a call", () => {
    expect(
      featureProblems([
        { name: "components/a.tsx", text: 'router.replace("/sign-in"); router.push("/");' },
        {
          name: "components/b.tsx",
          text: 'window.history.replaceState(window.history.state, "", "/reset");',
        },
        {
          name: "lib/api.ts",
          text: 'call("POST", "/api/v1/auth/sign-in", { body }); await fetch(path, {});',
        },
      ]),
    ).toEqual([]);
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
      'import { x } from "../browser/pages.browser.test.ts";',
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
