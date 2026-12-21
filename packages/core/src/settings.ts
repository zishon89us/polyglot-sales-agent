// The settings an owner fills in at setup (M4 unit U8; design note
// docs/design/notes/m4-u8-tenant-setup.md, whose rule numbers the comments
// use). Pure rules: what a change may hold, read from untrusted JSON. The
// four that a profile file also carries are read by the profile's own
// functions, so that the operator's command and the API take the same
// values (S9).

import { SUPPORTED_LANGUAGES } from "./names.ts";
import {
  CURRENCIES,
  currencyDecimals,
  type HoursPeriod,
  isProfileEmail,
  isSupportContact,
  readHours,
  readName,
} from "./profile.ts";

/** A business's name is at most this many characters, as the operator's command takes it. */
export const TENANT_NAME_MAX = 100;
/** The languages a message the business sends first may be in (AGENTS.md, section 1). */
export const TEMPLATE_LANGUAGES = ["ar", "en"] as const;
/** The eight settings of US-D6, criterion 1, by the names the API uses. */
export const SETUP_SETTINGS = [
  "name",
  "time_zone",
  "default_language",
  "template_languages",
  "currency",
  "support_contact",
  "notification_email",
  "business_hours",
] as const;
export type SetupSetting = (typeof SETUP_SETTINGS)[number];
/** Settings the API's design names that no unit has built yet (US-D11, M5; U16 for the escalation time). */
export const LATER_SETTINGS = [
  "pack_settings",
  "quiet_hours",
  "handover_escalation_minutes",
  "message_retention_months",
] as const;
/** What a save warns of without refusing (US-D6, criterion 7). A fixed word, for a page to put a sentence to. */
export const WARNING_DEFAULT_LANGUAGE = "default-language-has-no-templates";

/** A change to settings, already checked: only what was given. */
export interface SettingsChange {
  readonly name?: string;
  readonly time_zone?: string;
  readonly default_language?: string;
  readonly template_languages?: readonly string[];
  readonly currency?: string;
  readonly support_contact?: string;
  readonly notification_email?: string;
  readonly business_hours?: readonly HoursPeriod[];
}

export interface SettingProblem {
  readonly field: string;
  readonly message: string;
  readonly allowed?: string;
}

/** What the record of the operator's commands, and so a time zone's name, may be written with. */
const ZONE = /^[A-Za-z0-9_./-]{1,64}$/;

/**
 * A time zone's name as the platform writes it, or undefined if it is not
 * a named IANA zone. One written with a plus sign is not taken (#293).
 */
export function canonicalTimeZone(zone: unknown): string | undefined {
  if (typeof zone !== "string" || !ZONE.test(zone)) {
    return undefined;
  }
  try {
    const canonical = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
    return ZONE.test(canonical) ? canonical : undefined;
  } catch {
    return undefined;
  }
}

/** The template languages a tenant starts with: its default language if messages can be sent first in it, else English (S5). */
export function templateLanguagesFor(defaultLanguage: string): string[] {
  return (TEMPLATE_LANGUAGES as readonly string[]).includes(defaultLanguage)
    ? [defaultLanguage]
    : ["en"];
}

/** What to warn of for these two settings as they now stand (S8). */
export function settingsWarnings(settings: {
  readonly default_language: string;
  readonly template_languages: readonly string[];
}): string[] {
  return settings.template_languages.includes(settings.default_language)
    ? []
    : [WARNING_DEFAULT_LANGUAGE];
}

export type SettingsRead =
  | { readonly ok: true; readonly change: SettingsChange }
  /** Not a JSON object at all. */
  | { readonly ok: false; readonly malformed: true }
  /** Every problem, each naming its field and never repeating what was given. */
  | { readonly ok: false; readonly problems: readonly SettingProblem[] };

/**
 * Reads a change to settings from a request's body (S2 to S7). Any subset
 * of the eight; a key that is not one of them is a problem, and with any
 * problem nothing is to be saved.
 */
export function readSettingsChange(body: unknown): SettingsRead {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, malformed: true };
  }
  const given = body as Record<string, unknown>;
  const problems: SettingProblem[] = [];
  const change: { -readonly [K in keyof SettingsChange]: SettingsChange[K] } = {};
  for (const key of Object.keys(given)) {
    if ((LATER_SETTINGS as readonly string[]).includes(key)) {
      problems.push({ field: key, message: "cannot be changed yet" });
    } else if (
      !(SETUP_SETTINGS as readonly string[]).includes(key) &&
      !problems.some((one) => one.field === "settings")
    ) {
      // The key is the sender's: it is not repeated. Said once, however many there are.
      problems.push({
        field: "settings",
        message: "has a key that is not a setting",
        allowed: SETUP_SETTINGS.join(", "),
      });
    }
  }
  const has = (key: SetupSetting): boolean => Object.hasOwn(given, key);

  if (has("name")) {
    const read = readName(given["name"], TENANT_NAME_MAX);
    if ("problem" in read) {
      problems.push({ field: "name", message: read.problem });
    } else {
      change.name = read.text;
    }
  }
  if (has("time_zone")) {
    const zone = canonicalTimeZone(given["time_zone"]);
    if (zone === undefined) {
      problems.push({
        field: "time_zone",
        message: "is not a named IANA time zone",
        allowed: "a name such as Asia/Riyadh, without a plus sign",
      });
    } else {
      change.time_zone = zone;
    }
  }
  if (has("default_language")) {
    const language = given["default_language"];
    if (
      typeof language !== "string" ||
      !(SUPPORTED_LANGUAGES as readonly string[]).includes(language)
    ) {
      problems.push({
        field: "default_language",
        message: "is not a supported language",
        allowed: SUPPORTED_LANGUAGES.join(", "),
      });
    } else {
      change.default_language = language;
    }
  }
  if (has("template_languages")) {
    const list = given["template_languages"];
    const known =
      Array.isArray(list) &&
      list.length >= 1 &&
      list.every((one) => (TEMPLATE_LANGUAGES as readonly unknown[]).includes(one)) &&
      new Set(list).size === list.length;
    if (!known) {
      problems.push({
        field: "template_languages",
        message: "is not a list of one or both template languages, each once",
        allowed: TEMPLATE_LANGUAGES.join(", "),
      });
    } else {
      // Stored in one order, so that two lists of the same languages are the same value.
      change.template_languages = TEMPLATE_LANGUAGES.filter((one) => list.includes(one));
    }
  }
  if (has("currency")) {
    const currency = given["currency"];
    if (typeof currency !== "string" || currencyDecimals(currency) === undefined) {
      problems.push({
        field: "currency",
        message: "is not a currency the service keeps",
        allowed: Object.keys(CURRENCIES).join(", "),
      });
    } else {
      change.currency = currency;
    }
  }
  if (has("support_contact")) {
    const contact = given["support_contact"];
    if (!isSupportContact(contact)) {
      problems.push({
        field: "support_contact",
        message: "is not a phone number in international form or an email address",
        allowed: "a plus and 8 to 15 of the digits 0 to 9, or an email address",
      });
    } else {
      change.support_contact = contact;
    }
  }
  if (has("notification_email")) {
    const email = given["notification_email"];
    if (!isProfileEmail(email)) {
      problems.push({ field: "notification_email", message: "is not an email address" });
    } else {
      change.notification_email = email;
    }
  }
  if (has("business_hours")) {
    const read = readHours(given["business_hours"], "business_hours");
    if (read.problems.length > 0) {
      // One problem for the field, holding each of the list's: each names its place.
      problems.push({
        field: "business_hours",
        message: read.problems.map((one) => one.replace(/^business_hours:? ?/, "")).join("; "),
      });
    } else {
      change.business_hours = read.periods;
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, change };
}
