// What the setup page says (design note m4-u18a, sections 4 and 5): each
// sentence is one of a fixed list, chosen by a code, a status or the
// field a refusal names. Nothing of an answer's own words is shown, and
// no sentence is built from a value an answer gave, but for the minutes
// of a wait, which are a number worked out from `Retry-After`.
//
// The lists of languages and the identifier's form are copies of the
// core's, which the dashboard's pages may not import; a test holds each
// to the core.

import type { Answer, Channel } from "./api.ts";
import { BUSY, GENERIC, OUT_OF_DATE, SIGNED_OUT, TOO_MANY, wait } from "./messages.ts";

export const ANSWERING = "The assistant is answering customers.";
export const NOT_ANSWERING = "The assistant is not answering customers yet.";
export const ONLY_AN_OWNER = "Only an owner can change these.";
export const ONLY_AN_OWNER_THIS = "Only an owner can change this.";
export const SAVED = "Saved.";
export const NOTHING_CHANGED = "Nothing was changed.";

/** The page's own words that are not an answer's sentence (section 10b). */
export const PAGE_WORDS = {
  state: "Is the assistant answering?",
  settings: "Your business",
  channel: "Your WhatsApp number",
  pack: "Pack",
  loading: "Loading.",
  again: "Try again",
  back: "Back",
} as const;

/** What each setting is called on the page (section 4), by the API's name for it. */
export const SETTING_LABELS: Readonly<Record<string, string>> = {
  name: "Name",
  time_zone: "Time zone",
  default_language: "Default language",
  template_languages: "Languages for messages you send first",
  currency: "Currency",
  support_contact: "Support contact",
  notification_email: "Email for notifications",
  business_hours: "Business hours",
};
/** A setting with no value yet. */
export const NOT_SET = "Not set.";
/** A weekday with no period. */
export const CLOSED = "Closed";
/** The weekdays by the API's number for each: 1 is Monday, 7 is Sunday. */
export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
/** The labels of the channel's facts (section 4). */
export const FACT_LABELS = {
  number: "Phone number ID",
  account: "Business account ID",
  token: "Access token ending in",
  checked: "Last checked",
} as const;

/** The words of the two forms for settings (sections 4 and 10c). */
export const FORM_WORDS = {
  save: "Save",
  saving: "Saving…",
  saveHours: "Save hours",
  addPeriod: "Add a period",
  remove: "Remove",
  opens: "Opens",
  closes: "Closes",
  changeSettings: "Change your settings",
  changeHours: "Change your hours",
} as const;
/** P6a: what saving an empty week means, said under the hours' button. */
/** The words only a screen reader says, which tell one period's controls from another's. */
export const PERIOD_WORDS = {
  ofPeriod: (day: string, nth: number): string => `, ${day}, period ${nth}`,
  toDay: (day: string): string => ` to ${day}`,
  thePeriod: (day: string, nth: number): string => ` ${day}, period ${nth}`,
} as const;
/** Said at a form whose submit was not sent because another change was on its way. */
export const STILL_SENDING =
  "Another change is still being sent. Nothing was sent from here. Try again in a moment.";
/** The words of the two forms for the number (sections 5 and 10d). */
export const CHANNEL_WORDS = {
  enter: "Enter your number's credentials",
  token: "Access token",
  connect: "Connect",
  connecting: "Connecting…",
  replace: "Replace the number",
  check: "Check now",
  checking: "Checking…",
} as const;
/** Said at the token's field (T1, T2). */
export const TOKEN_HINT = "Paste the token each time. This page does not show it again.";

export const EMPTY_WEEK = "Saving with no hours on any day records that your staff keep no hours.";
/** How a time is written, said once over the hours' fields. */
export const HOURS_HINT = "Times are written like 09:00, in your business's time zone.";

/** P3: what is missing, by its code. */
const MISSING: Readonly<Record<string, string>> = {
  currency: "Choose the currency your prices are in.",
  support_contact: "Give a contact customers can be pointed to.",
  notification_email: "Give the email address that is told when a customer needs a person.",
  business_hours: "Say when your staff are there to answer.",
  channel: "Connect your WhatsApp number.",
  "channel-credentials": "The WhatsApp number's credentials are not verified. Enter them.",
};
export const MISSING_UNKNOWN = "Something else is missing. Ask whoever runs this service.";

/**
 * P3: one sentence for each code the page knows, in the order given, and
 * one more for all the codes it does not know, however many. A code is
 * never shown.
 */
export function missingSentences(codes: readonly string[]): string[] {
  const known = codes.flatMap((code) => (Object.hasOwn(MISSING, code) ? [MISSING[code]] : []));
  const sentences = [...new Set(known)] as string[];
  return codes.some((code) => !Object.hasOwn(MISSING, code))
    ? [...sentences, MISSING_UNKNOWN]
    : sentences;
}

/** The fields of the settings form, in the order shown. The hours are a form of their own (P6a). */
export const SETTING_FIELDS = [
  "name",
  "time_zone",
  "default_language",
  "template_languages",
  "currency",
  "support_contact",
  "notification_email",
] as const;
export type SettingField = (typeof SETTING_FIELDS)[number] | "business_hours";

/** Section 4: the sentence for a 422 that names a setting. */
const SETTING_REFUSED: Readonly<Record<SettingField, string>> = {
  name: "A name is one line of 1 to 100 characters with a letter or a digit.",
  time_zone: "That is not a time zone the service knows, such as Asia/Riyadh.",
  default_language: "Choose one of the languages listed.",
  template_languages: "Choose Arabic, English or both.",
  currency: "That is not a currency code the service knows, such as SAR.",
  support_contact:
    "That is not a phone number in international form (a plus and 8 to 15 digits) or an email address.",
  notification_email: "That is not an email address the service knows how to read.",
  business_hours:
    "Hours are written like 09:00 to 17:00, two digits each. A closing is later than its opening. 24:00 can only be a closing. Hours past midnight are two periods, one on each day. Periods of one day do not overlap, and a day has at most four.",
};

/** P7: a warning a save came with, by its code. One the page does not know shows nothing. */
const WARNINGS: Readonly<Record<string, string>> = {
  "default-language-has-no-templates":
    "Messages the business sends first exist in Arabic and English. In another default language they are sent in a language you have enabled, or held back.",
};
export const warningSentences = (codes: readonly string[]): string[] =>
  codes.flatMap((code) => (Object.hasOwn(WARNINGS, code) ? [WARNINGS[code] as string] : []));

/** Copies of the core's lists (section 4): the six supported languages by tag and name, and the two a template exists in. */
export const LANGUAGES = [
  ["ar", "Arabic"],
  ["en", "English"],
  ["ur", "Urdu"],
  ["hi", "Hindi"],
  ["bn", "Bengali"],
  ["tl", "Tagalog"],
] as const;
export const TEMPLATE_LANGUAGES = ["ar", "en"] as const;

/** A language's name by its tag, if it is one of the six. */
export const languageName = (tag: string): string | undefined =>
  LANGUAGES.find(([known]) => known === tag)?.[1];

/** What a refusal comes to on this page: one sentence for the form, and one for each field it names. */
export interface Refusal {
  readonly text: string;
  /** The sentence shown at each field named, by the field's name. */
  readonly fields: Readonly<Record<string, string>>;
  /** P5: the answer says the person is no longer an owner; the page asks who is signed in. */
  readonly notAnOwner?: true;
  /** The session has ended while the page was open: trying again cannot work, signing in does. */
  readonly signedOut?: true;
}

const only = (text: string): Refusal => ({ text, fields: {} });

/** What every call of the page shares: the forgery token out of date, a busy service, a demoted owner. */
function shared(answer: Answer): Refusal | undefined {
  const { status, code } = answer;
  if (status === 403 && code === "csrf-failed") {
    return only(OUT_OF_DATE);
  }
  if (status === 401) {
    return { text: SIGNED_OUT, fields: {}, signedOut: true };
  }
  if (status === 403 && code === "forbidden-role") {
    return { text: ONLY_AN_OWNER_THIS, fields: {}, notAnOwner: true };
  }
  if (status === 503 && code === "busy") {
    return only(BUSY);
  }
  return undefined;
}

/** With any problem the API saves nothing (U8's S2): the form's own notice says so, and points at the fields. */
export const NOTHING_SAVED = "Nothing was saved. See each field marked.";
const HOURS_REFUSED = `Nothing was saved. ${SETTING_REFUSED.business_hours}`;

/**
 * A save of the hours that was not answered 200 (P6a, section 4). The
 * API names the setting and not the period, so the one sentence is the
 * form's own and no field is marked.
 */
export function hoursRefusal(answer: Answer): Refusal {
  if (answer.status === 422) {
    // Any other field is one this form does not have: the page sent something it should not have.
    return only(answer.fields.includes("business_hours") ? HOURS_REFUSED : GENERIC);
  }
  return saveRefusal(answer);
}

/** A save of settings that was not answered 200 (P6, section 4). */
export function saveRefusal(answer: Answer): Refusal {
  const common = shared(answer);
  if (common !== undefined) {
    return common;
  }
  if (answer.status === 429) {
    return only(TOO_MANY);
  }
  if (answer.status === 422) {
    const fields: Record<string, string> = {};
    for (const field of answer.fields) {
      // The hours are another form's: named here, they are a field this form does not have.
      if ((SETTING_FIELDS as readonly string[]).includes(field)) {
        fields[field] = SETTING_REFUSED[field as SettingField];
      }
    }
    // A field the page does not know, `settings` among them: the page sent something it should not have.
    return Object.keys(fields).length === 0 ? only(GENERIC) : { text: NOTHING_SAVED, fields };
  }
  return only(GENERIC);
}

const IDENTIFIER_REFUSED = "An identifier is 5 to 20 digits, as WhatsApp shows it.";
const TOKEN_REFUSED =
  "That does not look like an access token: it has no spaces and is at least 20 characters.";
/** The fields of the credentials form, by the API's names. */
export const CREDENTIAL_REFUSED: Readonly<Record<string, string>> = {
  phone_number_id: IDENTIFIER_REFUSED,
  business_account_id: IDENTIFIER_REFUSED,
  access_token: TOKEN_REFUSED,
};
/** T5a: a field of these that is refused is emptied, not kept. */
export const EMPTIED_WHEN_REFUSED = ["phone_number_id", "business_account_id"] as const;

/** A 422 on entering is answered before any check or store: nothing was changed. */
export const NOTHING_ENTERED = "Nothing was changed. See each field marked.";
export const ENTERED = "Connected. WhatsApp accepted these credentials.";
export const CHECKED_OK = "WhatsApp accepted the stored credentials.";
export const REPLACE_QUESTION =
  "This replaces the connected number. Messages to the old number will then reach nobody here, and a reply still waiting will go out from the new number. To go on, paste the token again and press Replace the number.";

const tooMany = (answer: Answer): Refusal => only(`Too many requests. Try again ${wait(answer)}.`);

/** Entering credentials that was not answered 200 (T5). */
export function enterRefusal(answer: Answer): Refusal {
  const common = shared(answer);
  if (common !== undefined) {
    return common;
  }
  const { status, code } = answer;
  if (status === 409 && code === "credentials-rejected") {
    return only("WhatsApp did not accept these credentials for this number. Nothing was changed.");
  }
  if (status === 409 && code === "channel-unavailable") {
    return only("WhatsApp could not be reached. Nothing was changed. Try again in a moment.");
  }
  if (status === 409 && code === "number-held") {
    return only(
      "This number is connected to another business on this service. Nothing was changed. If that is a mistake, ask whoever runs this service.",
    );
  }
  if (status === 429) {
    return tooMany(answer);
  }
  if (status === 422) {
    const fields: Record<string, string> = {};
    for (const field of answer.fields) {
      if (Object.hasOwn(CREDENTIAL_REFUSED, field)) {
        fields[field] = CREDENTIAL_REFUSED[field] as string;
      }
    }
    return Object.keys(fields).length === 0 ? only(GENERIC) : { text: NOTHING_ENTERED, fields };
  }
  return only(GENERIC);
}

/** "Check now" that was not answered 200 (T6). */
export function checkRefusal(answer: Answer): Refusal {
  const common = shared(answer);
  if (common !== undefined) {
    return common;
  }
  if (answer.status === 409 && answer.code === "not-connected") {
    return only("There are no stored credentials to check.");
  }
  if (answer.status === 429) {
    return tooMany(answer);
  }
  return only(GENERIC);
}

/** T4: the API's form of an identifier, copied: only an identifier of this form is asked about. */
export const IDENTIFIER = /^[0-9]{5,20}$/;

/**
 * T4: whether a submit of the credentials form is a replacement that
 * must be asked about first. Only when a number is connected, the
 * identifier typed is another, and it has an identifier's form; anything
 * else is sent, and the API answers it.
 */
export function asksToReplace(channel: Channel, typedNumberId: string): boolean {
  return (
    channel.connected && typedNumberId !== channel.phoneNumberId && IDENTIFIER.test(typedNumberId)
  );
}

/** Section 4: the channel's two sentences, chosen by `connected`, `verified` and the last result. */
export interface ChannelSentences {
  readonly main: string;
  /** Shown after the main sentence to an owner only. */
  readonly ownerOnly?: string;
  readonly second?: string;
  /** Whether the facts of the number are shown under them. */
  readonly facts: boolean;
}

export const NO_BUSINESS_ACCOUNT = "No business account identifier is stored.";

export function channelSentences(channel: Channel): ChannelSentences {
  if (!channel.connected) {
    return { main: "No WhatsApp number is connected.", facts: false };
  }
  const result = channel.lastCheckResult;
  const second =
    result === "rejected"
      ? "WhatsApp did not accept the credentials when they were last checked or used."
      : result === "indeterminate"
        ? "The last check got no clear answer from WhatsApp."
        : undefined;
  const more = second === undefined ? {} : { second };
  if (result === "unreadable") {
    return {
      main: "A number is connected, but this service cannot read its stored credentials. Tell whoever runs it; entering them again also works.",
      facts: true,
    };
  }
  if (channel.verified && result !== "rejected") {
    return { main: "Connected.", ...more, facts: true };
  }
  return {
    main: "A number is connected, and its credentials are not verified. The assistant does not answer until they are.",
    ownerOnly: "Enter them below.",
    ...more,
    facts: true,
  };
}
