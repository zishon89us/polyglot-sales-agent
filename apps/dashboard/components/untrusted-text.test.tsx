// The component that shows text somebody else wrote (design note m4-u6,
// section 5, rule X1): whatever the text holds, it is in the page as
// characters, and no element is made of it.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { UntrustedText } from "./untrusted-text.tsx";

const render = (text: string): string => renderToStaticMarkup(<UntrustedText text={text} />);
const OPEN = '<span class="untrusted-text" dir="auto">';
/** What the browser would show: the markup's text, entities read back. */
const shown = (markup: string): string =>
  markup
    .slice(OPEN.length, -"</span>".length)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");

const RLO = String.fromCodePoint(0x202e);
const RLI = String.fromCodePoint(0x2067);
const NUL = String.fromCodePoint(0);
const ARABIC = String.fromCodePoint(0x645, 0x631, 0x62d, 0x628, 0x627);

describe("text somebody else wrote", () => {
  test.each([
    ["an image with a handler", "<img src=x onerror=alert(1)>"],
    ["a script", "<script>alert(1)</script>"],
    ["an entity", "&lt;b&gt; &amp; &#x3c;i&#x3e;"],
    ["a script address", "javascript:alert(1)"],
    ["a closing tag of the component's own", "</span><b>out</b>"],
    ["quotes", `" onmouseover="alert(1)" '`],
    ["Arabic", ARABIC],
    ["line breaks", "one\ntwo\r\nthree"],
    ["a null character", `a${NUL}b`],
    ["direction overrides, one never closed", `${RLO}txet${RLI}more`],
  ])("%s is in the page as characters, in one element, with nothing made of it", (_name, text) => {
    const markup = render(text);
    expect(markup.startsWith(OPEN)).toBe(true);
    expect(markup.endsWith("</span>")).toBe(true);
    // One element and no other: no `<` but the two of the component's own tags.
    expect(markup.match(/</g)).toHaveLength(2);
    expect(shown(markup)).toBe(text);
  });

  test("what follows the component is outside its element, whatever the text left open", () => {
    const markup = renderToStaticMarkup(
      <p>
        <UntrustedText text={`${RLO}${RLI}<b>`} />
        <em>next</em>
      </p>,
    );
    expect(markup).toBe(`<p>${OPEN}${RLO}${RLI}&lt;b&gt;</span><em>next</em></p>`);
  });

  test("the element chooses its direction from the text, and its line breaks are the stylesheet's", () => {
    expect(render("x")).toBe(`${OPEN}x</span>`);
  });
});
