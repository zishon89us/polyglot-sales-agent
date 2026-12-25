// The setup page's markup (design note m4-u18a, section 7, "Components"):
// what it shows, and the forms an owner has. Rendered as the server
// would, with what the API answered given by the test. What the forms do
// when used is the browser tests'.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { Channel, CheckResult, Tenant } from "../lib/api.ts";
import { GENERIC } from "../lib/messages.ts";
import type { Part } from "./use-setup.ts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
}));
const given = vi.hoisted(() => ({
  who: "owner" as "owner" | "agent" | "asking" | "unknown",
  tenant: { state: "asking" } as unknown,
  channel: { state: "asking" } as unknown,
  used: 0,
}));
vi.mock("./use-session.ts", () => ({
  useSession: () => ({
    who:
      given.who === "asking" || given.who === "unknown"
        ? { state: given.who }
        : {
            state: "in",
            session: { email: "person@example.com", role: given.who, csrfToken: "t" },
          },
    asks: 1,
    ask: async () => undefined,
    ended: () => false,
  }),
}));
vi.mock("./use-setup.ts", () => ({
  useSetup: () => {
    given.used += 1;
    return {
      tenant: given.tenant,
      channel: given.channel,
      askTenant: async () => undefined,
      askChannel: async () => undefined,
    };
  },
}));

const { ChannelOf, SettingsOf, Setup, StateOf } = await import("./setup.tsx");

// Markup as a name, so that a value that got into the page as markup would be seen.
const NAME = `Noor <b>Dental</b> & "Sons"`;
const TENANT: Tenant = {
  name: NAME,
  pack: "booking",
  state: { answering: false, missing: ["currency", "channel", "something-new"] },
  settings: {
    name: NAME,
    time_zone: "Asia/Riyadh",
    default_language: "ur",
    template_languages: ["ar", "en"],
    support_contact: "+15550100",
    business_hours: [
      { weekday: 1, opens: "09:00", closes: "12:00" },
      { weekday: 1, opens: "13:00", closes: "17:00" },
      { weekday: 7, opens: "10:00", closes: "24:00" },
    ],
  },
};
const connected = (
  verified: boolean,
  lastCheckResult: CheckResult | null,
  more: Partial<Extract<Channel, { connected: true }>> = {},
): Channel => ({
  connected: true,
  phoneNumberId: "100000000000001",
  businessAccountId: "200000000000001",
  verified,
  tokenHint: "wxyz",
  lastCheckedAt: "2026-12-24T10:00:00.000Z",
  lastCheckResult,
  ...more,
});
const here = <T,>(value: T): Part<T> => ({ state: "here", value });
const page = (who: typeof given.who, tenant: Part<Tenant>, channel: Part<Channel>): string => {
  Object.assign(given, { who, tenant, channel });
  return renderToStaticMarkup(<Setup />);
};
const text = (markup: string): string => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("P2: nothing of the tenant before the API has said who is signed in", () => {
  test("while that is being asked, and when it could not be told, the page shows neither a region nor a value, even if the parts were somehow there", () => {
    for (const who of ["asking", "unknown"] as const) {
      const markup = page(who, here(TENANT), here(connected(true, "ok")));
      expect(markup).not.toContain("<section");
      expect(markup).not.toContain("Noor");
      expect(markup).not.toContain("100000000000001");
    }
    expect(text(page("asking", here(TENANT), here(connected(true, "ok")))).trim()).toBe("Loading.");
    expect(page("unknown", here(TENANT), here(connected(true, "ok")))).toContain(GENERIC);
  });

  test("what reads the tenant is not even used until somebody is signed in: it lives in a component that is mounted only then", () => {
    given.used = 0;
    page("asking", { state: "asking" }, { state: "asking" });
    page("unknown", { state: "asking" }, { state: "asking" });
    expect(given.used).toBe(0);
    page("agent", { state: "asking" }, { state: "asking" });
    expect(given.used).toBe(1);
  });

  test("each part by itself: a reading that failed says so once, with a way to ask again, and the other part is still shown", () => {
    const noTenant = page("owner", { state: "failed" }, here(connected(true, "ok")));
    // The state and the settings are one reading: it is said once, in the first region, and the second is not drawn.
    expect(noTenant.match(/data-state="failed"/g)).toHaveLength(1);
    expect(noTenant).not.toContain('data-region="settings"');
    expect(noTenant.match(/>Try again</g)).toHaveLength(1);
    expect(noTenant).toContain('data-region="channel" data-state="here"');
    expect(text(noTenant)).toContain("Connected.");
    expect(noTenant).not.toContain("Noor");

    const noChannel = page("owner", here(TENANT), { state: "failed" });
    expect(noChannel).toContain('data-region="state" data-state="here"');
    expect(noChannel).toContain('data-region="settings" data-state="here"');
    expect(noChannel).toContain('data-region="channel" data-state="failed"');
    expect(text(noChannel)).not.toContain("Connected.");
    expect(text(noChannel)).toContain(GENERIC);
    // A part that is still being asked for says so, and nothing of it.
    const waiting = page("owner", { state: "asking" }, { state: "asking" });
    expect(waiting.match(/<p>Loading\.<\/p>/g)).toHaveLength(3);
  });

  test("each region is a section named by its heading, which can take focus", () => {
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    for (const [name, title] of [
      ["state", "Is the assistant answering?"],
      ["settings", "Your business"],
      ["channel", "Your WhatsApp number"],
    ]) {
      expect(markup).toContain(`<section aria-labelledby="${name}-heading" data-region="${name}"`);
      expect(markup).toContain(`<h2 id="${name}-heading" tabindex="-1">${title}</h2>`);
    }
  });
});

describe("who can change what (P5)", () => {
  const tags = (markup: string, tag: string): string[] =>
    markup.match(new RegExp(`<${tag}\\b[^>]*>`, "g")) ?? [];

  test("an agent has no form and no field, whatever was answered; every button is one that submits nothing", () => {
    for (const markup of [
      page("agent", here(TENANT), here(connected(false, "rejected"))),
      page("agent", { state: "failed" }, { state: "failed" }),
    ]) {
      expect(markup).not.toMatch(/<form|<input|<select|<textarea/);
      for (const button of tags(markup, "button")) {
        expect(button).toContain('type="button"');
      }
    }
  });

  test("an owner has the two forms for settings, Check now when a check has had a result, and the credentials' form; none of a part that was not read", () => {
    const forms = (markup: string) =>
      tags(markup, "form").map((form) => /data-form="([a-z]+)"/.exec(form)?.[1]);
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    expect(forms(markup)).toEqual(["settings", "hours", "check", "credentials"]);
    // T6: nothing to check before a check has had a result, or with no number.
    expect(forms(page("owner", here(TENANT), here(connected(false, null))))).toEqual([
      "settings",
      "hours",
      "credentials",
    ]);
    expect(forms(page("owner", here(TENANT), here({ connected: false })))).toEqual([
      "settings",
      "hours",
      "credentials",
    ]);
    expect(forms(page("owner", here(TENANT), { state: "failed" }))).toEqual(["settings", "hours"]);
    expect(forms(page("owner", { state: "failed" }, here(connected(true, "ok"))))).toEqual([
      "check",
      "credentials",
    ]);
    expect(page("owner", { state: "asking" }, { state: "asking" })).not.toContain("<form");
  });

  test("T1 to T3: the token's field is a password field with no value, named unlike a password, with every request to be left alone and no way to show it; the identifiers hold what is connected", () => {
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    const form = markup.slice(markup.indexOf('data-form="credentials"'));
    const inputs = tags(form, "input");
    expect(inputs.map((input) => /\sname="([^"]*)"/.exec(input)?.[1])).toEqual([
      "phone_number_id",
      "business_account_id",
      "channel-access-token",
    ]);
    const [number, account, token] = inputs as [string, string, string];
    expect(number).toContain('value="100000000000001"');
    expect(account).toContain('value="200000000000001"');
    for (const identifier of [number, account]) {
      expect(identifier).toContain('type="text"');
      expect(identifier).toContain('autoComplete="off"');
      expect(identifier).toContain('inputMode="numeric"');
      expect(identifier).toContain('spellCheck="false"');
    }
    expect(token).toContain('type="password"');
    expect(token).not.toMatch(/\svalue=/);
    for (const asked of [
      'autoComplete="off"',
      'spellCheck="false"',
      'autoCapitalize="none"',
      'autoCorrect="off"',
      'data-1p-ignore=""',
      'data-lpignore="true"',
      'data-bwignore=""',
      'aria-describedby="token-hint"',
    ]) {
      expect(token, asked).toContain(asked);
    }
    expect(form).toContain('<label for="field-phone_number_id">Phone number ID</label>');
    expect(form).toContain('<label for="field-business_account_id">Business account ID</label>');
    expect(form).toContain('<label for="field-access_token">Access token</label>');
    expect(form).toContain(
      '<p id="token-hint">Paste the token each time. This page does not show it again.</p>',
    );
    // One button, to submit: nothing shows the token.
    expect(tags(form, "button")).toHaveLength(1);
    expect(form).toContain(">Connect</button>");
    // The token's hint is nowhere in a field: it is a fact shown as text, above.
    expect(form).not.toContain("wxyz");

    // No business account stored, and no number at all: empty fields.
    const noAccount = page(
      "owner",
      here(TENANT),
      here(connected(true, "ok", { businessAccountId: null })),
    );
    const held = (drawn: string) =>
      tags(drawn.slice(drawn.indexOf('data-form="credentials"')), "input").map(
        (input) => /\svalue="([^"]*)"/.exec(input)?.[1],
      );
    expect(held(noAccount)).toEqual(["100000000000001", "", undefined]);
    expect(held(page("owner", here(TENANT), here({ connected: false })))).toEqual([
      "",
      "",
      undefined,
    ]);
  });

  test("R10, R11: each form posts to nowhere of its own, asks the browser for no check, and has one submit button, disabled before the script has run; every other button submits nothing", () => {
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    for (const form of tags(markup, "form")) {
      expect(form).toContain('method="post"');
      expect(form).toMatch(/\snoValidate=""/i);
      expect(form).not.toContain("action=");
    }
    expect(markup).not.toMatch(/\s(required|minlength|maxlength|pattern)=/i);
    expect(markup).not.toMatch(/type="(email|time|number|tel|url)"/);
    const buttons = tags(markup, "button");
    for (const button of buttons) {
      expect(button).toMatch(/type="(submit|button)"/);
    }
    const submits = buttons.filter((button) => button.includes('type="submit"'));
    expect(submits).toHaveLength(4);
    expect(markup).toContain(">Check now</button>");
    for (const submit of submits) {
      expect(submit).toMatch(/\sdisabled=""/);
    }
  });

  test("the settings' fields: each has a label and holds what was read, a setting with no value an empty field; the browser is asked to keep and correct nothing", () => {
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    const settings = markup.slice(
      markup.indexOf('data-form="settings"'),
      markup.indexOf('data-form="hours"'),
    );
    const inputs = tags(settings, "input");
    const held = Object.fromEntries(
      inputs.map((input) => [
        /\sname="([^"]*)"/.exec(input)?.[1],
        /\svalue="([^"]*)"/.exec(input)?.[1] ?? (input.includes("checked") ? "checked" : ""),
      ]),
    );
    expect(held).toEqual({
      name: "Noor &lt;b&gt;Dental&lt;/b&gt; &amp; &quot;Sons&quot;",
      time_zone: "Asia/Riyadh",
      "template_languages-ar": "checked",
      "template_languages-en": "checked",
      currency: "",
      support_contact: "+15550100",
      notification_email: "",
    });
    for (const input of inputs) {
      const id = /\sid="([^"]*)"/.exec(input)?.[1];
      expect(settings, input).toContain(`<label for="${id}">`);
      if (input.includes('type="text"')) {
        expect(input).toContain('autoComplete="off"');
        expect(input).toContain('spellCheck="false"');
      }
    }
    // The default language: the six, with the one read chosen.
    expect(settings).toContain('<label for="field-default_language">Default language</label>');
    expect(
      [...settings.matchAll(/<option value="([a-z]+)"( selected="")?>([^<]*)<\/option>/g)].map(
        (found) => [found[1], found[3], found[2] !== undefined],
      ),
    ).toEqual([
      ["ar", "Arabic", false],
      ["en", "English", false],
      ["ur", "Urdu", true],
      ["hi", "Hindi", false],
      ["bn", "Bengali", false],
      ["tl", "Tagalog", false],
    ]);
    // No time zone is listed before the script has run, and no field of this form is refused yet.
    expect(settings).toContain('<datalist id="time-zones"></datalist>');
    expect(settings).not.toContain("aria-invalid");
  });

  test("the hours' fields: a group for each weekday, a row for each period read with its two times, Closed for a day with none, a way to add a period to every day with fewer than four and to remove each; what an empty week means is said", () => {
    const markup = page("owner", here(TENANT), here(connected(true, "ok")));
    const hours = markup.slice(
      markup.indexOf('data-form="hours"'),
      markup.indexOf('data-region="channel"'),
    );
    expect([...hours.matchAll(/<legend>([^<]*)<\/legend>/g)].map((found) => found[1])).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    const values = tags(hours, "input").map((input) => /\svalue="([^"]*)"/.exec(input)?.[1]);
    expect(values).toEqual(["09:00", "12:00", "13:00", "17:00", "10:00", "24:00"]);
    for (const input of tags(hours, "input")) {
      const id = /\sid="([^"]*)"/.exec(input)?.[1];
      expect(hours).toContain(`<label for="${id}">`);
      expect(input).toContain('aria-describedby="hours-hint"');
    }
    expect(hours.match(/<p>Closed<\/p>/g)).toHaveLength(5);
    expect(hours.match(/>Remove</g)).toHaveLength(3);
    expect(hours.match(/>Add a period</g)).toHaveLength(7);
    expect(hours).toContain(
      "<p>Saving with no hours on any day records that your staff keep no hours.</p>",
    );
    // Hours never set: seven closed days, and still the form.
    const { business_hours: _hours, ...noHours } = TENANT.settings;
    const unset = page(
      "owner",
      here({ ...TENANT, settings: noHours }),
      here(connected(true, "ok")),
    );
    expect(unset.slice(unset.indexOf('data-form="hours"')).match(/<p>Closed<\/p>/g)).toHaveLength(
      7,
    );
  });

  test("P5: an agent is told only an owner can change these; only an owner, who has the form, is told to enter credentials below", () => {
    const agent = text(page("agent", here(TENANT), here(connected(false, null))));
    expect(agent).toContain("Only an owner can change these.");
    const owner = text(page("owner", here(TENANT), here(connected(false, null))));
    expect(owner).not.toContain("Only an owner");
    for (const shown of [agent, owner]) {
      expect(shown).toContain(
        "A number is connected, and its credentials are not verified. The assistant does not answer until they are.",
      );
    }
    expect(owner).toContain("Enter them below.");
    expect(agent).not.toContain("Enter them below.");
  });
});

describe("P3: the state", () => {
  test("answering: one sentence and no list", () => {
    const markup = renderToStaticMarkup(<StateOf state={{ answering: true, missing: [] }} />);
    expect(text(markup).trim()).toBe("The assistant is answering customers.");
    expect(markup).not.toContain("<li");
  });

  test("not answering: the sentence, then one item for each code known, in the API's order, and one for all it does not know; no code is shown", () => {
    const markup = renderToStaticMarkup(<StateOf state={TENANT.state} />);
    expect(markup.match(/<li>[^<]*<\/li>/g)).toEqual([
      "<li>Choose the currency your prices are in.</li>",
      "<li>Connect your WhatsApp number.</li>",
      "<li>Something else is missing. Ask whoever runs this service.</li>",
    ]);
    expect(text(markup)).toContain("The assistant is not answering customers yet.");
    expect(markup).not.toContain("something-new");
    // Not answering with nothing named: the sentence alone.
    expect(
      renderToStaticMarkup(<StateOf state={{ answering: false, missing: [] }} />),
    ).not.toContain("<ul");
  });
});

describe("the settings, as text (P8)", () => {
  const markup = renderToStaticMarkup(<SettingsOf tenant={TENANT} />);

  test("each of the eight and the pack has its label; one with no value says so; a language the page knows is named, and the hours are a line for each weekday", () => {
    const facts = [...markup.matchAll(/<dt>([^<]*)<\/dt><dd>(.*?)<\/dd>/g)].map((found) => [
      found[1],
      text(found[2] as string).trim(),
    ]);
    expect(facts.map(([label]) => label)).toEqual([
      "Name",
      "Pack",
      "Time zone",
      "Default language",
      "Languages for messages you send first",
      "Currency",
      "Support contact",
      "Email for notifications",
      "Business hours",
    ]);
    const shown = Object.fromEntries(facts) as Record<string, string>;
    expect(shown["Default language"]).toBe("Urdu");
    expect(shown["Languages for messages you send first"]).toBe("Arabic , English");
    expect(shown["Currency"]).toBe("Not set.");
    expect(shown["Email for notifications"]).toBe("Not set.");
    expect(shown["Business hours"]).toBe(
      "Monday: 09:00 to 12:00 , 13:00 to 17:00 Tuesday: Closed Wednesday: Closed Thursday: Closed Friday: Closed Saturday: Closed Sunday: 10:00 to 24:00",
    );
  });

  test("a text the page did not write is written as characters, inside the element for such text; hours that are not set say so", () => {
    expect(markup).toContain(
      '<span class="untrusted-text" dir="auto">Noor &lt;b&gt;Dental&lt;/b&gt; &amp; &quot;Sons&quot;</span>',
    );
    expect(markup).not.toContain("<b>");
    for (const own of ["booking", "Asia/Riyadh", "+15550100", "09:00", "12:00", "24:00"]) {
      expect(markup, own).toContain(`<span class="untrusted-text" dir="auto">${own}</span>`);
    }
    const { business_hours: _hours, ...noHours } = TENANT.settings;
    const withoutHours: Tenant = { ...TENANT, settings: noHours };
    const unset = renderToStaticMarkup(<SettingsOf tenant={withoutHours} />);
    expect(unset).toContain("<dt>Business hours</dt><dd>Not set.</dd>");
    // A tag the page does not know is shown as the tenant's own text, not as a name.
    const unknownTag: Tenant = {
      ...TENANT,
      settings: { ...TENANT.settings, default_language: "xx" },
    };
    const other = renderToStaticMarkup(<SettingsOf tenant={unknownTag} />);
    expect(other).toContain(
      '<dt>Default language</dt><dd><span class="untrusted-text" dir="auto">xx</span></dd>',
    );
    // The same for a tag among the template languages, which may also come twice; and a value that is empty is not set.
    const odd: Tenant = {
      ...TENANT,
      settings: { ...TENANT.settings, template_languages: ["zz", "zz"], currency: "" },
    };
    const drawn = renderToStaticMarkup(<SettingsOf tenant={odd} />);
    expect(drawn.match(/<span class="untrusted-text" dir="auto">zz<\/span>/g)).toHaveLength(2);
    expect(drawn).toContain("<dt>Currency</dt><dd>Not set.</dd>");
    const none: Tenant = { ...TENANT, settings: { ...TENANT.settings, template_languages: [] } };
    expect(renderToStaticMarkup(<SettingsOf tenant={none} />)).toContain(
      "<dt>Languages for messages you send first</dt><dd>Not set.</dd>",
    );
  });
});

describe("the channel (section 4)", () => {
  const drawn = (channel: Channel, canEnter = true) =>
    renderToStaticMarkup(<ChannelOf channel={channel} canEnter={canEnter} />);

  test("not connected: one sentence and no facts", () => {
    const markup = drawn({ connected: false });
    expect(text(markup).trim()).toBe("No WhatsApp number is connected.");
    expect(markup).not.toContain("<dl");
  });

  test.each([
    [true, "ok", "Connected.", undefined],
    [true, "indeterminate", "Connected.", "The last check got no clear answer from WhatsApp."],
    [
      false,
      "rejected",
      "A number is connected, and its credentials are not verified. The assistant does not answer until they are. Enter them below.",
      "WhatsApp did not accept the credentials when they were last checked or used.",
    ],
    [
      true,
      "unreadable",
      "A number is connected, but this service cannot read its stored credentials. Tell whoever runs it; entering them again also works.",
      undefined,
    ],
  ] as const)(
    "verified %s, last result %s: the two sentences as the page's own text",
    (verified, result, main, second) => {
      const markup = drawn(connected(verified, result));
      expect(/<p data-channel="main">([^<]*)<\/p>/.exec(markup)?.[1]).toBe(main);
      expect(/<p data-channel="second">([^<]*)<\/p>/.exec(markup)?.[1]).toBe(second);
    },
  );

  test("the facts: the two identifiers and the hint as text the page did not write, and the time in a time element with the API's value and no text before the script has run", () => {
    const markup = drawn(connected(true, "ok"));
    expect(markup).toContain(
      '<dt>Phone number ID</dt><dd><span class="untrusted-text" dir="auto">100000000000001</span></dd>',
    );
    expect(markup).toContain(
      '<dt>Business account ID</dt><dd><span class="untrusted-text" dir="auto">200000000000001</span></dd>',
    );
    expect(markup).toContain(
      '<dt>Access token ending in</dt><dd><span class="untrusted-text" dir="auto">wxyz</span></dd>',
    );
    expect(markup).toContain(
      '<dt>Last checked</dt><dd><time dateTime="2026-12-24T10:00:00.000Z"></time></dd>',
    );
  });

  test("a fact the answer does not hold is not shown: no business account says so, and with no hint and no time nothing is said of a token or a check", () => {
    const markup = drawn(
      connected(false, null, { businessAccountId: null, tokenHint: null, lastCheckedAt: null }),
    );
    expect(markup).toContain(
      "<dt>Business account ID</dt><dd>No business account identifier is stored.</dd>",
    );
    expect(markup).not.toContain("Access token");
    expect(markup).not.toContain("Last checked");
    expect(markup).not.toContain("<time");
    // Where the form is not on the page, the person is not pointed at it.
    expect(text(drawn(connected(false, null), false))).not.toContain("Enter them below.");
    // The page never says credentials were not entered: the API does not answer that.
    expect(text(markup)).not.toMatch(/not been entered|no credentials/i);
  });
});
