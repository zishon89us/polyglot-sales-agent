// What the setup page's two forms for settings send (design note
// m4-u18a, P6 and P6a).

import { describe, expect, test } from "vitest";
import type { Channel, Settings } from "./api.ts";
import {
  type HoursRow,
  hoursChange,
  PERIODS_A_DAY,
  periodsOf,
  replaceStep,
  type SettingsTyped,
  settingsChange,
} from "./setup-forms.ts";

const READ: Settings = {
  name: "Noor Dental",
  time_zone: "Asia/Riyadh",
  default_language: "ar",
  template_languages: ["ar", "en"],
  currency: "SAR",
};
const TYPED: SettingsTyped = {
  name: "Noor Dental",
  time_zone: "Asia/Riyadh",
  default_language: "ar",
  template_languages: ["en", "ar"],
  currency: "SAR",
  support_contact: "",
  notification_email: "",
};

describe("P6: the settings form sends only what was changed", () => {
  test("nothing changed is nothing to send: a setting the API left out and a field left empty are the same, and the template languages are compared as a set", () => {
    expect(settingsChange(TYPED, READ)).toEqual({});
  });

  test("each changed field is sent as typed, alone", () => {
    expect(settingsChange({ ...TYPED, currency: "usd " }, READ)).toEqual({ currency: "usd " });
    expect(settingsChange({ ...TYPED, support_contact: "+15550100" }, READ)).toEqual({
      support_contact: "+15550100",
    });
    expect(
      settingsChange({ ...TYPED, name: "Noor", time_zone: "UTC", default_language: "ur" }, READ),
    ).toEqual({ name: "Noor", time_zone: "UTC", default_language: "ur" });
    expect(settingsChange({ ...TYPED, notification_email: "a@example.com" }, READ)).toEqual({
      notification_email: "a@example.com",
    });
  });

  test("a field emptied of a value it had is sent, for the API to refuse: the page cannot clear a setting and does not pretend to", () => {
    expect(settingsChange({ ...TYPED, currency: "" }, READ)).toEqual({ currency: "" });
    expect(settingsChange({ ...TYPED, name: "" }, READ)).toEqual({ name: "" });
  });

  test("the template languages are sent when the set differs, and only then", () => {
    expect(settingsChange({ ...TYPED, template_languages: ["ar"] }, READ)).toEqual({
      template_languages: ["ar"],
    });
    expect(settingsChange({ ...TYPED, template_languages: [] }, READ)).toEqual({
      template_languages: [],
    });
    expect(settingsChange({ ...TYPED, template_languages: ["ar", "en"] }, READ)).toEqual({});
  });

  test("hours are never part of this form's change", () => {
    const withHours: Settings = { ...READ, business_hours: [] };
    expect(Object.keys(settingsChange({ ...TYPED, name: "x" }, withHours))).toEqual(["name"]);
  });
});

describe("P6a: the hours' form", () => {
  const row = (weekday: number, opens: string, closes: string): HoursRow => ({
    weekday,
    opens,
    closes,
  });

  test("rows are periods as typed, in the API's order; a row with both fields empty is no period, and one half filled is sent for the API to refuse", () => {
    expect(
      periodsOf([
        row(2, "13:00", "17:00"),
        row(1, "09:00", "12:00"),
        row(2, "09:00", "12:00"),
        row(3, "", ""),
        row(4, "09:00", ""),
      ]),
    ).toEqual([
      { weekday: 1, opens: "09:00", closes: "12:00" },
      { weekday: 2, opens: "09:00", closes: "12:00" },
      { weekday: 2, opens: "13:00", closes: "17:00" },
      { weekday: 4, opens: "09:00", closes: "" },
    ]);
  });

  test("the same periods as were read, in any order of rows, is nothing to send; a changed time, a removed period and an added one each send the whole list", () => {
    const read = [
      { weekday: 1, opens: "09:00", closes: "12:00" },
      { weekday: 1, opens: "13:00", closes: "17:00" },
    ];
    expect(hoursChange([row(1, "13:00", "17:00"), row(1, "09:00", "12:00")], read)).toBeUndefined();
    // And whatever order they were read in.
    expect(
      hoursChange([row(1, "09:00", "12:00"), row(1, "13:00", "17:00")], [...read].reverse()),
    ).toBeUndefined();
    expect(hoursChange([row(1, "09:00", "12:00"), row(1, "13:00", "18:00")], read)).toEqual({
      business_hours: [
        { weekday: 1, opens: "09:00", closes: "12:00" },
        { weekday: 1, opens: "13:00", closes: "18:00" },
      ],
    });
    expect(hoursChange([row(1, "09:00", "12:00")], read)?.business_hours).toHaveLength(1);
    expect(
      hoursChange(
        [...read.map((one) => row(1, one.opens, one.closes)), row(7, "10:00", "24:00")],
        read,
      )?.business_hours,
    ).toHaveLength(3);
    // Every period removed: an empty week is a change from a week that had hours.
    expect(hoursChange([], read)).toEqual({ business_hours: [] });
  });

  test("while the hours have never been set, an empty week is sent: the owner is saying the staff keep no hours; once set and empty, an empty week is nothing to send", () => {
    expect(hoursChange([], undefined)).toEqual({ business_hours: [] });
    expect(hoursChange([row(1, "", "")], undefined)).toEqual({ business_hours: [] });
    expect(hoursChange([], [])).toBeUndefined();
    expect(hoursChange([row(1, "09:00", "17:00")], undefined)).toEqual({
      business_hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }],
    });
  });

  test("a day has at most four periods", () => {
    expect(PERIODS_A_DAY).toBe(4);
  });
});

describe("T4: the credentials form, replacing a number", () => {
  test("T4: a replacement is asked about once for each identifier; the connected number, no number, and a text that is no identifier are sent", () => {
    const channel: Channel = {
      connected: true,
      phoneNumberId: "100000000000001",
      businessAccountId: null,
      verified: true,
      tokenHint: null,
      lastCheckedAt: null,
      lastCheckResult: null,
    };
    const other = "100000000000002";
    expect(replaceStep(channel, undefined, other)).toBe("ask");
    // Asked about this identifier, and submitted again: sent.
    expect(replaceStep(channel, other, other)).toBe("send");
    // Asked about one, and another is submitted: asked again.
    expect(replaceStep(channel, other, "100000000000003")).toBe("ask");
    // The connected number is an ordinary entering, also after a question.
    expect(replaceStep(channel, undefined, channel.phoneNumberId)).toBe("send");
    expect(replaceStep(channel, other, channel.phoneNumberId)).toBe("send");
    // No number connected: nothing is replaced.
    expect(replaceStep({ connected: false }, undefined, other)).toBe("send");
    // Not an identifier's form, such as a token pasted into the wrong field: sent, and the API refuses it.
    for (const text of ["", "1234", "local-only-token-0123456789", "1".repeat(21), "12345 "]) {
      expect(replaceStep(channel, undefined, text), text).toBe("send");
    }
  });
});
