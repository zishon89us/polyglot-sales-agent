// The settings an owner fills in at setup (M4 unit U8; design note
// docs/design/notes/m4-u8-tenant-setup.md, cases C1 to C9).

import { describe, expect, test } from "vitest";
import {
  canonicalTimeZone,
  LATER_SETTINGS,
  readSettingsChange,
  SETUP_SETTINGS,
  settingsWarnings,
  TENANT_NAME_MAX,
  templateLanguagesFor,
  WARNING_DEFAULT_LANGUAGE,
} from "./settings.ts";

const HOURS = [
  { weekday: 1, opens: "09:00", closes: "17:00" },
  { weekday: 2, opens: "09:00", closes: "24:00" },
];
const ALL = {
  name: "Example Clinic",
  time_zone: "Asia/Riyadh",
  default_language: "ar",
  template_languages: ["ar", "en"],
  currency: "SAR",
  support_contact: "+15550123",
  notification_email: "front-desk@example.com",
  business_hours: HOURS,
};

const problemsOf = (body: unknown) => {
  const read = readSettingsChange(body);
  return read.ok ? [] : "malformed" in read ? ["malformed"] : read.problems.map((p) => p.field);
};

describe("a change to settings, read from a request", () => {
  test("C1: all eight, each as it is stored", () => {
    expect(readSettingsChange(ALL)).toEqual({ ok: true, change: ALL });
    expect(Object.keys(ALL)).toEqual([...SETUP_SETTINGS]);
  });

  test("C2: any subset, and the empty one; only what was given is in the change", () => {
    expect(readSettingsChange({})).toEqual({ ok: true, change: {} });
    expect(readSettingsChange({ currency: "PKR" })).toEqual({
      ok: true,
      change: { currency: "PKR" },
    });
  });

  test.each([null, [], "text", 7, undefined])(
    "C3: a body that is not an object is malformed: %j",
    (body) => {
      expect(readSettingsChange(body)).toEqual({ ok: false, malformed: true });
    },
  );

  test("C4: a key that is not a setting is a problem, and the key is not repeated", () => {
    const read = readSettingsChange({ currency: "SAR", "<script>": 1 });
    expect(read).toEqual({
      ok: false,
      problems: [
        {
          field: "settings",
          message: "has a key that is not a setting",
          allowed: SETUP_SETTINGS.join(", "),
        },
      ],
    });
    expect(JSON.stringify(read)).not.toContain("script");
    // A key of every object is not a setting either.
    expect(problemsOf(JSON.parse('{"__proto__": {"name": "x"}}'))).toEqual(["settings"]);
    expect(problemsOf({ opening_hours: [] })).toEqual(["settings"]);
  });

  test("C5: a setting of a later unit is refused by its own name", () => {
    for (const key of LATER_SETTINGS) {
      expect(readSettingsChange({ [key]: 15 })).toEqual({
        ok: false,
        problems: [{ field: key, message: "cannot be changed yet" }],
      });
    }
  });

  test.each([
    ["name", ""],
    ["name", "   "],
    ["name", "x".repeat(TENANT_NAME_MAX + 1)],
    ["name", "Clinic\nTwo"],
    ["name", `Clinic${String.fromCodePoint(0x202e)}`],
    ["name", "---"],
    ["name", 7],
    ["name", null],
    ["time_zone", "Mars/Olympus"],
    ["time_zone", "Etc/GMT+5"],
    ["time_zone", "+03:00"],
    ["time_zone", ""],
    ["time_zone", 3],
    ["default_language", "fr"],
    ["default_language", "en-GB"],
    ["default_language", "EN"],
    ["default_language", null],
    ["template_languages", []],
    ["template_languages", ["ur"]],
    ["template_languages", ["en", "en"]],
    ["template_languages", "en"],
    ["template_languages", ["en", 1]],
    ["currency", "sar"],
    ["currency", "XXX"],
    ["currency", 1],
    ["support_contact", "0555 0123"],
    ["support_contact", "call us"],
    ["support_contact", null],
    ["notification_email", "+15550123"],
    ["notification_email", "a@b"],
    ["notification_email", `${"a".repeat(250)}@example.com`],
    ["business_hours", "09:00-17:00"],
    ["business_hours", null],
    ["business_hours", [{ weekday: 0, opens: "09:00", closes: "17:00" }]],
    ["business_hours", [{ weekday: 1, opens: "29:59", closes: "30:00" }]],
    ["business_hours", [{ weekday: 1, opens: "24:00", closes: "24:00" }]],
    ["business_hours", [{ weekday: 1, opens: "17:00", closes: "09:00" }]],
    ["business_hours", [{ weekday: 1, opens: "22:00", closes: "02:00" }]],
    ["business_hours", [{ weekday: 1, opens: "9:00", closes: "17:00" }]],
    ["business_hours", [{ weekday: 1, opens: "09:00", closes: "17:00", note: "x" }]],
    [
      "business_hours",
      [
        { weekday: 1, opens: "09:00", closes: "13:00" },
        { weekday: 1, opens: "12:00", closes: "17:00" },
      ],
    ],
    [
      "business_hours",
      [1, 2, 3, 4, 5].map((n) => ({ weekday: 1, opens: `0${n}:00`, closes: `0${n}:30` })),
    ],
  ])("C6: %s refused: %j", (field, value) => {
    const read = readSettingsChange({ ...ALL, [field]: value });
    expect(read.ok).toBe(false);
    expect(problemsOf({ ...ALL, [field]: value })).toEqual([field]);
    // What was given is not repeated in what is answered.
    if (typeof value === "string" && value.trim().length > 3) {
      expect(JSON.stringify(read)).not.toContain(value);
    }
  });

  test("C6: every problem is given, not the first alone", () => {
    expect(problemsOf({ name: "", currency: "x", time_zone: "y", extra: 1 })).toEqual([
      "settings",
      "name",
      "time_zone",
      "currency",
    ]);
  });

  test("C7: what is stored is the value in one form: a name with its spaces made one, a zone as the platform writes it, the languages in one order, the periods in order", () => {
    const read = readSettingsChange({
      name: "  Example   Clinic ",
      time_zone: "asia/riyadh",
      template_languages: ["en", "ar"],
      business_hours: [HOURS[1], HOURS[0]],
    });
    expect(read).toEqual({
      ok: true,
      change: {
        name: "Example Clinic",
        time_zone: "Asia/Riyadh",
        template_languages: ["ar", "en"],
        business_hours: HOURS,
      },
    });
  });

  test("C8: business hours may have no period at all: set is not the same as open (#81)", () => {
    expect(readSettingsChange({ business_hours: [] })).toEqual({
      ok: true,
      change: { business_hours: [] },
    });
  });

  test("C8: a name may be in any script, with the joiners its writing needs", () => {
    const name = `${String.fromCodePoint(0x645, 0x6cc, 0x200c, 0x62e)} 24`;
    expect(readSettingsChange({ name })).toEqual({ ok: true, change: { name } });
  });
});

describe("a time zone's name", () => {
  test("a named zone, as the platform writes it; nothing else", () => {
    expect(canonicalTimeZone("Asia/Karachi")).toBe("Asia/Karachi");
    expect(canonicalTimeZone("UTC")).toBe("UTC");
    expect(canonicalTimeZone("Etc/GMT+5")).toBeUndefined();
    expect(canonicalTimeZone("Asia/Riyadh; DROP")).toBeUndefined();
    expect(canonicalTimeZone("x".repeat(65))).toBeUndefined();
    expect(canonicalTimeZone(undefined)).toBeUndefined();
  });
});

describe("template languages", () => {
  test("C9: a tenant starts with its default language if messages can be sent first in it, else English", () => {
    expect(templateLanguagesFor("ar")).toEqual(["ar"]);
    expect(templateLanguagesFor("en")).toEqual(["en"]);
    expect(templateLanguagesFor("ur")).toEqual(["en"]);
    expect(templateLanguagesFor("en-GB")).toEqual(["en"]);
  });

  test("C9: a default language that is not an enabled template language is warned of, not refused (US-D6.7)", () => {
    expect(settingsWarnings({ default_language: "ar", template_languages: ["ar", "en"] })).toEqual(
      [],
    );
    expect(settingsWarnings({ default_language: "ur", template_languages: ["en"] })).toEqual([
      WARNING_DEFAULT_LANGUAGE,
    ]);
    expect(settingsWarnings({ default_language: "ar", template_languages: ["en"] })).toEqual([
      WARNING_DEFAULT_LANGUAGE,
    ]);
  });
});
