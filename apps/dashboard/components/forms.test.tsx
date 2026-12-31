// Each form's markup before any of its effects has run (design note
// m4-u7, rules R9 to R12): it cannot be submitted by the browser itself,
// it asks the browser for no check of its own, and no field holds a value.
// For the three forms anybody may open, this is what the server sends. The
// two that need somebody signed in are rendered here as they are once the
// API has answered; the server sends "Loading." for those.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
}));
// The two pages that need somebody signed in show no form until the API
// has answered; here it has, so that their form's markup can be read.
const answered = vi.hoisted(() => ({
  state: "in" as "in" | "unknown" | "asking",
  name: null as string | null,
}));
vi.mock("./use-session.ts", () => ({
  useSession: () => ({
    who:
      answered.state === "in"
        ? {
            state: "in",
            session: {
              email: "owner@example.com",
              role: "owner",
              displayName: answered.name,
              csrfToken: "t",
            },
          }
        : { state: answered.state },
    asks: 1,
    ask: async () => undefined,
    put: () => undefined,
    ended: () => false,
  }),
}));

const { memory } = await import("../lib/memory.ts");
const { ForgotForm } = await import("./forgot-form.tsx");
const { Home } = await import("./home.tsx");
const { LinkForm } = await import("./link-form.tsx");
const { PasswordForm } = await import("./password-form.tsx");
const { SignInForm } = await import("./sign-in-form.tsx");

const FORMS = {
  "sign-in": () => <SignInForm />,
  forgot: () => <ForgotForm />,
  reset: () => <LinkForm kind="reset" />,
  invitation: () => <LinkForm kind="invitation" />,
  password: () => <PasswordForm />,
  // The page that says who is signed in holds one form, the name's (m4-u11b).
  name: () => <Home />,
};
const tags = (markup: string, tag: string): string[] =>
  markup.match(new RegExp(`<${tag}\\b[^>]*>`, "g")) ?? [];
const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

describe.each(Object.entries(FORMS))("the %s form, before any effect has run", (name, render) => {
  const markup = renderToStaticMarkup(render());

  test("R10: it posts, has one submit button, which is disabled, and no button without a type", () => {
    const forms = tags(markup, "form");
    expect(forms).toHaveLength(1);
    expect(attribute(forms[0] as string, "method")).toBe("post");
    // No address to post to but the page's own.
    expect(attribute(forms[0] as string, "action")).toBeUndefined();
    const buttons = tags(markup, "button");
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(["submit", "button"], button).toContain(attribute(button, "type"));
    }
    const submits = buttons.filter((button) => attribute(button, "type") === "submit");
    expect(submits).toHaveLength(1);
    expect(submits[0]).toMatch(/\sdisabled=""/);
    for (const input of tags(markup, "input")) {
      expect(["text", "password", "checkbox"], input).toContain(attribute(input, "type"));
    }
  });

  test("R11: the browser is asked for no check of its own", () => {
    expect(tags(markup, "form")[0]).toMatch(/\snoValidate=""/i);
    expect(markup).not.toMatch(/\s(required|minlength|maxlength|pattern)=/i);
    expect(markup).not.toMatch(/type="email"/);
  });

  test("R9, R12: every field has a label and a name; a password field is never spell-checked, capitalised or corrected, and says which password it is", () => {
    const inputs = tags(markup, "input");
    for (const input of inputs) {
      const id = attribute(input, "id");
      expect(id, input).toBeDefined();
      expect(markup, input).toContain(`<label for="${id}">`);
    }
    const fields = inputs.filter((input) => attribute(input, "type") !== "checkbox");
    for (const input of fields) {
      expect(attribute(input, "name"), input).toMatch(/^[a-z_]+$/);
      expect(["username", "current-password", "new-password", "name"], input).toContain(
        attribute(input, "autoComplete") ?? attribute(input, "autocomplete"),
      );
    }
    const passwords = inputs.filter((input) => attribute(input, "type") === "password");
    const plain = name === "forgot" || name === "name";
    expect(passwords.length).toBeGreaterThan(plain ? -1 : 0);
    for (const input of passwords) {
      expect(input).toMatch(/\sspellCheck="false"/i);
      expect(input).toMatch(/\sautoCapitalize="none"/i);
      expect(input).toMatch(/\sautoCorrect="off"/i);
    }
    // Nothing is shown as typed before anybody asked.
    expect(inputs.filter((input) => attribute(input, "type") === "checkbox")).toHaveLength(
      plain ? 0 : 1,
    );
    expect(markup).not.toMatch(/<input[^>]*type="checkbox"[^>]*\schecked/);
  });

  test("R5: no field holds a value, but the read-only address of who is signed in", () => {
    const valued = tags(markup, "input").filter((input) => attribute(input, "value") !== undefined);
    if (name === "password") {
      expect(valued).toHaveLength(1);
      expect(attribute(valued[0] as string, "value")).toBe("owner@example.com");
      expect(valued[0]).toMatch(/\sreadOnly=""/i);
      expect(attribute(valued[0] as string, "autoComplete")).toBe("username");
    } else {
      expect(valued).toEqual([]);
    }
  });
});

describe("the rule of a new password is under its field from the start", () => {
  test.each(["reset", "invitation", "password"] as const)("%s", (name) => {
    const markup = renderToStaticMarkup(FORMS[name]());
    const field = name === "password" ? "new_password" : "password";
    expect(markup).toContain(`<p id="hint-${field}" class="hint">At least 12 characters.</p>`);
    expect(markup).toMatch(new RegExp(`id="field-${field}"[^>]*aria-describedby="hint-${field}"`));
  });
});

describe.each([
  ["the page that says who is signed in", () => <Home />],
  ["the change of password", () => <PasswordForm />],
])("%s, when the API has not said who is signed in", (_name, render) => {
  test("R7: before the answer, nothing of a person; without one, the generic sentence and a button that is no form's", () => {
    try {
      answered.state = "asking";
      const waiting = renderToStaticMarkup(render());
      expect(waiting).toBe('<p data-state="asking">Loading.</p>');
      answered.state = "unknown";
      // Somebody this page knew before: nothing of them is shown now.
      memory.keep({
        email: "owner@example.com",
        role: "owner",
        displayName: null,
        csrfToken: "t",
      });
      const markup = renderToStaticMarkup(render());
      expect(markup).toContain("The service could not answer. Try again.");
      expect(markup).not.toContain("owner@example.com");
      expect(tags(markup, "form")).toEqual([]);
      expect(tags(markup, "input")).toEqual([]);
      expect(tags(markup, "button").map((button) => attribute(button, "type"))).toEqual(["button"]);
    } finally {
      memory.forget();
      answered.state = "in";
    }
  });
});

describe("the page that says who is signed in", () => {
  test("shows the address and the role as text, a way to change the password, and a sign-out button that is no form's", () => {
    const markup = renderToStaticMarkup(<Home />);
    expect(markup).toContain(
      'Signed in as <span class="untrusted-text" dir="auto">owner@example.com</span> (<span class="untrusted-text" dir="auto">owner</span>).',
    );
    expect(markup).toContain('href="/password"');
    // One form, the name's, and the sign-out button is outside it.
    expect(tags(markup, "form")).toHaveLength(1);
    expect(markup.slice(markup.indexOf("</form>"))).toMatch(/<button type="button"[^>]*>Sign out/);
    expect(tags(markup, "button").map((button) => attribute(button, "type"))).toEqual([
      "submit",
      "button",
    ]);
    // R10: before the form's own effect has run its button is disabled; signing out is no form's.
    expect(tags(markup, "button")[0]).toMatch(/\sdisabled=""/);
    expect(tags(markup, "button")[1]).not.toMatch(/\sdisabled=""/);
  });

  test("m4-u11b, N4: somebody with no name is told what colleagues see and asked for one; the field is empty, named, and described by the rule", () => {
    const markup = renderToStaticMarkup(<Home />);
    expect(markup).toContain(
      '<p data-fact="no-name">You have not given a name yet. Until you do, your colleagues here will see you as &quot;another user&quot;.</p>',
    );
    expect(markup).not.toContain('data-fact="name"');
    expect(markup).toContain('<label for="field-display_name">Your name</label>');
    const field = tags(markup, "input");
    expect(field).toHaveLength(1);
    expect(attribute(field[0] as string, "name")).toBe("display_name");
    expect(attribute(field[0] as string, "autoComplete")).toBe("name");
    expect(attribute(field[0] as string, "value")).toBeUndefined();
    expect(attribute(field[0] as string, "aria-describedby")).toBe("hint-display_name");
    expect(attribute(field[0] as string, "aria-invalid")).toBeUndefined();
    expect(markup).toContain('<p id="hint-display_name" class="hint">');
  });

  test("m4-u11b, N1: somebody with a name sees it as text, and can type a new one; the field does not hold the old one", () => {
    try {
      answered.name = "<b>Sara</b> Khan";
      const markup = renderToStaticMarkup(<Home />);
      expect(markup).toContain(
        '<p data-fact="name">Your colleagues here will see you as <span class="untrusted-text" dir="auto">&lt;b&gt;Sara&lt;/b&gt; Khan</span>.</p>',
      );
      expect(markup).not.toContain("<b>Sara");
      expect(markup).not.toContain('data-fact="no-name"');
      expect(markup).toContain('<label for="field-display_name">A new name</label>');
      expect(attribute(tags(markup, "input")[0] as string, "value")).toBeUndefined();
    } finally {
      answered.name = null;
    }
  });
});
