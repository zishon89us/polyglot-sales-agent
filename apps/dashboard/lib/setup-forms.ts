// What the setup page's two forms for settings send (design note
// m4-u18a, rules P6 and P6a): only what was changed from what the page
// last read. Pure: what was typed in, what was read, and what to send.
// The page adds no rule about the values themselves; the API has them.

import type { Channel, HoursPeriod, Settings } from "./api.ts";
import { asksToReplace } from "./setup-messages.ts";

/** What the settings form's fields hold, as text; the template languages as the tags ticked. */
export interface SettingsTyped {
  readonly name: string;
  readonly time_zone: string;
  readonly default_language: string;
  readonly template_languages: readonly string[];
  readonly currency: string;
  readonly support_contact: string;
  readonly notification_email: string;
}

const TEXTS = [
  "name",
  "time_zone",
  "default_language",
  "currency",
  "support_contact",
  "notification_email",
] as const;

/** Two lists of tags hold the same tags, in whatever order. */
const sameSet = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((tag) => other.includes(tag));

/**
 * P6: the settings that differ from what was read, and no other. A
 * setting the API left out and a field left empty are the same, and
 * nothing is sent for it; a field emptied of a value it had is sent, and
 * the API refuses it. The template languages are compared as a set.
 */
export function settingsChange(typed: SettingsTyped, read: Settings): Partial<Settings> {
  const change: Record<string, string | readonly string[]> = {};
  for (const field of TEXTS) {
    if (typed[field] !== (read[field] ?? "")) {
      change[field] = typed[field];
    }
  }
  if (!sameSet(typed.template_languages, read.template_languages)) {
    change["template_languages"] = [...typed.template_languages];
  }
  return change as Partial<Settings>;
}

/** One row of the hours' form: a weekday (1 is Monday) and what its two fields hold. */
export interface HoursRow {
  readonly weekday: number;
  readonly opens: string;
  readonly closes: string;
}

const byDayThenTime = (one: HoursPeriod, other: HoursPeriod): number =>
  one.weekday - other.weekday ||
  (one.opens < other.opens ? -1 : one.opens > other.opens ? 1 : 0) ||
  (one.closes < other.closes ? -1 : one.closes > other.closes ? 1 : 0);

/**
 * The periods the rows come to: each row as typed, in the order the API
 * answers a list (by weekday, then by time). A row with both fields left
 * empty is a row nobody filled in, and is no period; a row with one field
 * empty is sent as it is, for the API to refuse.
 */
export function periodsOf(rows: readonly HoursRow[]): HoursPeriod[] {
  return rows
    .filter((row) => row.opens !== "" || row.closes !== "")
    .map((row) => ({ weekday: row.weekday, opens: row.opens, closes: row.closes }))
    .sort(byDayThenTime);
}

/**
 * P6a: what the hours' form sends, or nothing. The whole list, when it
 * differs from what was read; and while the hours have never been set,
 * the list even when it is empty: saving an empty week is the owner
 * saying the staff keep no hours.
 */
export function hoursChange(
  rows: readonly HoursRow[],
  read: readonly HoursPeriod[] | undefined,
): { readonly business_hours: HoursPeriod[] } | undefined {
  const periods = periodsOf(rows);
  if (read === undefined) {
    return { business_hours: periods };
  }
  const before = [...read].sort(byDayThenTime);
  const same =
    before.length === periods.length &&
    before.every(
      (period, at) =>
        period.weekday === periods[at]?.weekday &&
        period.opens === periods[at]?.opens &&
        period.closes === periods[at]?.closes,
    );
  return same ? undefined : { business_hours: periods };
}

/** A day has at most four periods (U8's S6): the form offers no fifth row. */
/**
 * T4: what a submit of the credentials form does. A replacement is asked
 * about first, once for each identifier: `confirmed` is the identifier
 * the question was last asked about, if the next submit is still its.
 */
export function replaceStep(
  channel: Channel,
  confirmed: string | undefined,
  typedNumberId: string,
): "ask" | "send" {
  return asksToReplace(channel, typedNumberId) && confirmed !== typedNumberId ? "ask" : "send";
}

export const PERIODS_A_DAY = 4;
