// A scan of the credentials form's own code (design note m4-u18a, rule
// T1 and section 7): the token is read in one place, sent in one place,
// and its field is given nothing by the page. Reading the code is a weak
// check, and a renamed variable would pass it by; what the form does
// with the token when used is the browser tests'.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const source = readFileSync(new URL("./credentials-form.tsx", import.meta.url), "utf8");
// Comments say the word; only the code is looked at.
const code = source
  .split("\n")
  .filter((line) => !/^\s*(\/\/|\{\/\*|\*)/.test(line))
  .join("\n");

describe("the token in the page's own code (T1)", () => {
  test("the constant it is read into is named twice in the code, where it is read and in the call that sends it; the code reads a form's field in no other way this scan knows", () => {
    const uses = code.split("\n").filter((line) => /\baccessToken\b/.test(line));
    expect(uses.map((line) => line.trim())).toEqual([
      "const accessToken = typed(form, TOKEN);",
      "accessToken,",
    ]);
    // The field is read by its name in that one place, and emptied on the next line, before anything else.
    expect(code.match(/typed\(form, TOKEN\)/g)).toHaveLength(1);
    expect(code).toContain("const accessToken = typed(form, TOKEN);\n    empty(form, [TOKEN]);\n");
    // Between the handler's first line and the reading, nothing returns.
    const first = code.indexOf("event.preventDefault();");
    expect(first).toBeGreaterThan(-1);
    expect(code.slice(first, code.indexOf("const accessToken"))).not.toMatch(/return|if \(/);
    const emptied = code.indexOf("empty(form, [TOKEN]);");
    for (const later of ["replaceStep(", "means.take()", "await ", "setAsked(", "notice.show("]) {
      expect(code.indexOf(later), later).toBeGreaterThan(emptied);
    }
  });

  test("its field is given no value, default, handler or ref; and the code names no log, store, address or attribute it could be written to", () => {
    const start = code.indexOf('id="field-access_token"');
    const field = code.slice(code.lastIndexOf("<input", start), code.indexOf("/>", start));
    expect(field).toContain("name={TOKEN}");
    expect(field).toContain('type="password"');
    for (const given of ["value=", "defaultValue", "onChange", "onInput", "onBlur", "ref="]) {
      expect(field, given).not.toContain(given);
    }
    expect(code).not.toMatch(
      /useRef|console\.|localStorage|sessionStorage|document\.cookie|FormData|namedItem|\.elements|dataset|setAttribute|history\.|location|fetch\(|\.value\b/,
    );
    // Every state of the form, by what it is given at first: none is the token.
    const states = [...code.matchAll(/useState(?:<[^(]*>)?\(([^)]*)\)/g)].map((found) =>
      (found[1] ?? "").replace(/[\s,]/g, ""),
    );
    expect(states).toEqual(["false", "false", "{}", "0", "undefined"]);
  });
});
