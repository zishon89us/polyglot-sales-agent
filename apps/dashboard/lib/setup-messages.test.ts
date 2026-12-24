// What the setup page says (design note m4-u18a, sections 4 and 5; its
// section 7, "Sentences"): every code has its sentence, an unknown one
// has the generic one or none, and the copies of the core's lists are
// the core's.

import { readFileSync } from "node:fs";
import {
  CHANNEL_IDENTIFIER,
  TEMPLATE_LANGUAGES as CORE_TEMPLATE_LANGUAGES,
  SETUP_SETTINGS,
  SUPPORTED_LANGUAGES,
  WARNING_DEFAULT_LANGUAGE,
} from "@polyglot-sales-agent/core";
import { describe, expect, test } from "vitest";
import type { Answer, Channel, CheckResult } from "./api.ts";
import { BUSY, GENERIC, OUT_OF_DATE, TOO_MANY } from "./messages.ts";
import {
  asksToReplace,
  CREDENTIAL_REFUSED,
  channelSentences,
  checkRefusal,
  EMPTIED_WHEN_REFUSED,
  enterRefusal,
  IDENTIFIER,
  LANGUAGES,
  MISSING_UNKNOWN,
  missingSentences,
  SETTING_FIELDS,
  SOME_REFUSED,
  saveRefusal,
  TEMPLATE_LANGUAGES,
  warningSentences,
} from "./setup-messages.ts";

const answer = (
  status: number,
  code?: string,
  fields: readonly string[] = [],
  retryAfter?: number,
): Answer => ({ status, code, fields, retryAfter });

describe("what is missing (P3)", () => {
  test("each code the API's design lists has a sentence of its own, in the order given", () => {
    // The codes, from the API's design: the page may not import the package that names them.
    const file = readFileSync(
      new URL("../../../docs/design/openapi.yaml", import.meta.url),
      "utf8",
    );
    const block =
      /missing:\n\s+type: array\n\s+items:\n\s+type: string\n\s+enum:\n((?:\s+- .+\n)+)/.exec(file);
    const codes = (block?.[1] ?? "").split("\n").flatMap((line) => {
      const code = /- (.+)/.exec(line)?.[1];
      return code === undefined ? [] : [code];
    });
    expect(codes).toEqual([
      "currency",
      "support_contact",
      "notification_email",
      "business_hours",
      "channel",
      "channel-credentials",
    ]);
    const sentences = missingSentences(codes);
    expect(sentences).toHaveLength(6);
    expect(new Set(sentences).size).toBe(6);
    expect(sentences).not.toContain(MISSING_UNKNOWN);
    expect(sentences[5]).toBe("The WhatsApp number's credentials are not verified. Enter them.");
    expect(missingSentences(["channel", "currency"])).toEqual([sentences[4], sentences[0]]);
  });

  test("codes the page does not know are one sentence, however many, and no code is shown; a name every object has is not a code", () => {
    expect(missingSentences(["currency", "something-new", "another", "constructor"])).toEqual([
      "Choose the currency your prices are in.",
      MISSING_UNKNOWN,
    ]);
    expect(missingSentences(["toString"])).toEqual([MISSING_UNKNOWN]);
    expect(missingSentences([])).toEqual([]);
    expect(missingSentences(["channel", "channel"])).toEqual(["Connect your WhatsApp number."]);
  });
});

describe("a save that is refused (P6, P7)", () => {
  test("each setting the API takes has its sentence at its field; the fields are the core's eight", () => {
    expect([...SETTING_FIELDS, "business_hours"]).toEqual([...SETUP_SETTINGS]);
    const refused = saveRefusal(answer(422, "validation-failed", [...SETUP_SETTINGS]));
    expect(refused.text).toBe(SOME_REFUSED);
    expect(Object.keys(refused.fields)).toEqual([...SETUP_SETTINGS]);
    expect(new Set(Object.values(refused.fields)).size).toBe(8);
    expect(refused.fields["support_contact"]).toBe(
      "That is not a phone number in international form (a plus and 8 to 15 digits) or an email address.",
    );
    // One field named: that one alone.
    expect(saveRefusal(answer(422, "validation-failed", ["currency"])).fields).toEqual({
      currency: "That is not a currency code the service knows, such as SAR.",
    });
  });

  test("a key the API does not take, a field the page does not know and a 422 that names nothing are the generic sentence; a known field beside an unknown one is still shown", () => {
    for (const fields of [["settings"], ["something-new"], [], ["constructor"]]) {
      expect(saveRefusal(answer(422, "validation-failed", fields))).toEqual({
        text: GENERIC,
        fields: {},
      });
    }
    expect(saveRefusal(answer(422, "validation-failed", ["settings", "name"])).fields).toEqual({
      name: "A name is one line of 1 to 100 characters with a letter or a digit.",
    });
  });

  test("the answers every call shares: a forgery token out of date, a busy service, the session's limit, an owner who is one no longer, and anything else", () => {
    for (const refusal of [saveRefusal, enterRefusal, checkRefusal]) {
      expect(refusal(answer(403, "csrf-failed"))).toEqual({ text: OUT_OF_DATE, fields: {} });
      expect(refusal(answer(503, "busy"))).toEqual({ text: BUSY, fields: {} });
      expect(refusal(answer(403, "forbidden-role"))).toEqual({
        text: "Only an owner can change this.",
        fields: {},
        notAnOwner: true,
      });
      for (const other of [answer(0), answer(500), answer(404, "not-found"), answer(401)]) {
        expect(refusal(other)).toEqual({ text: GENERIC, fields: {} });
      }
    }
    expect(saveRefusal(answer(429, "rate-limited", [], 30))).toEqual({
      text: TOO_MANY,
      fields: {},
    });
  });

  test("the one warning has its sentence; a warning the page does not know shows nothing", () => {
    expect(warningSentences([WARNING_DEFAULT_LANGUAGE])).toEqual([
      "Messages the business sends first exist in Arabic and English. In another default language they are sent in a language you have enabled, or held back.",
    ]);
    expect(warningSentences(["something-new", "constructor"])).toEqual([]);
  });

  test("the languages are the core's: the six supported, by tag, and the two a template exists in", () => {
    expect(LANGUAGES.map(([tag]) => tag)).toEqual([...SUPPORTED_LANGUAGES]);
    expect(new Set(LANGUAGES.map(([, name]) => name)).size).toBe(6);
    expect([...TEMPLATE_LANGUAGES]).toEqual([...CORE_TEMPLATE_LANGUAGES]);
  });
});

describe("entering credentials and a check (T5, T6)", () => {
  test("each refusal of entering has its sentence, and each says nothing was changed", () => {
    expect(enterRefusal(answer(409, "credentials-rejected")).text).toBe(
      "WhatsApp did not accept these credentials for this number. Nothing was changed.",
    );
    expect(enterRefusal(answer(409, "channel-unavailable")).text).toBe(
      "WhatsApp could not be reached. Nothing was changed. Try again in a moment.",
    );
    expect(enterRefusal(answer(409, "number-held")).text).toBe(
      "This number is connected to another business on this service. Nothing was changed. If that is a mistake, ask whoever runs this service.",
    );
    expect(enterRefusal(answer(409, "something-new"))).toEqual({ text: GENERIC, fields: {} });
  });

  test("a 422 is shown at its fields: an identifier's sentence, the token's, and nothing of what was typed; the two identifiers are the ones emptied", () => {
    const refused = enterRefusal(
      answer(422, "validation-failed", ["phone_number_id", "business_account_id", "access_token"]),
    );
    expect(refused).toEqual({
      text: SOME_REFUSED,
      fields: {
        phone_number_id: "An identifier is 5 to 20 digits, as WhatsApp shows it.",
        business_account_id: "An identifier is 5 to 20 digits, as WhatsApp shows it.",
        access_token:
          "That does not look like an access token: it has no spaces and is at least 20 characters.",
      },
    });
    expect([...EMPTIED_WHEN_REFUSED]).toEqual(["phone_number_id", "business_account_id"]);
    expect(Object.keys(CREDENTIAL_REFUSED)).toEqual([
      "phone_number_id",
      "business_account_id",
      "access_token",
    ]);
    expect(enterRefusal(answer(422, "validation-failed", ["credentials"]))).toEqual({
      text: GENERIC,
      fields: {},
    });
  });

  test("a 429 says too many requests, with the minutes rounded up from Retry-After: true of the session's limit and of the tenant's", () => {
    for (const refusal of [enterRefusal, checkRefusal]) {
      expect(refusal(answer(429, "rate-limited", [], 61)).text).toBe(
        "Too many requests. Try again in 2 minutes.",
      );
      expect(refusal(answer(429, "rate-limited", [], 60)).text).toBe(
        "Too many requests. Try again in 1 minute.",
      );
      expect(refusal(answer(429, "rate-limited")).text).toBe("Too many requests. Try again later.");
    }
  });

  test("a check with nothing stored has its sentence", () => {
    expect(checkRefusal(answer(409, "not-connected")).text).toBe(
      "There are no stored credentials to check.",
    );
    expect(checkRefusal(answer(409, "credentials-rejected"))).toEqual({
      text: GENERIC,
      fields: {},
    });
  });
});

describe("the channel's sentences (section 4): all eleven statuses", () => {
  const connected = (verified: boolean, lastCheckResult: CheckResult | null): Channel => ({
    connected: true,
    phoneNumberId: "100000000000001",
    businessAccountId: null,
    verified,
    tokenHint: null,
    lastCheckedAt: null,
    lastCheckResult,
  });
  const CONNECTED = "Connected.";
  const UNVERIFIED =
    "A number is connected, and its credentials are not verified. The assistant does not answer until they are.";
  const UNREADABLE =
    "A number is connected, but this service cannot read its stored credentials. Tell whoever runs it; entering them again also works.";
  const REJECTED = "WhatsApp did not accept the credentials when they were last checked or used.";
  const UNCLEAR = "The last check got no clear answer from WhatsApp.";

  test("not connected: one sentence and no facts", () => {
    expect(channelSentences({ connected: false })).toEqual({
      main: "No WhatsApp number is connected.",
      facts: false,
    });
  });

  test.each([
    [true, null, CONNECTED, undefined, false],
    [true, "ok", CONNECTED, undefined, false],
    [true, "indeterminate", CONNECTED, UNCLEAR, false],
    // The database keeps this from being stored; were it answered, the page would not say "Connected."
    [true, "rejected", UNVERIFIED, REJECTED, true],
    [true, "unreadable", UNREADABLE, undefined, false],
    [false, null, UNVERIFIED, undefined, true],
    [false, "ok", UNVERIFIED, undefined, true],
    [false, "indeterminate", UNVERIFIED, UNCLEAR, true],
    [false, "rejected", UNVERIFIED, REJECTED, true],
    [false, "unreadable", UNREADABLE, undefined, false],
  ] as const)("verified %s, last result %s", (verified, result, main, second, enter) => {
    const said = channelSentences(connected(verified, result));
    expect(said.main).toBe(main);
    expect(said.second).toBe(second);
    // "Enter them below." is an owner's only, and only where the credentials are not verified.
    expect(said.ownerOnly).toBe(enter ? "Enter them below." : undefined);
    expect(said.facts).toBe(true);
    // No sentence says credentials were not entered: the API does not answer that.
    expect(JSON.stringify(said)).not.toMatch(/not been entered|no credentials/i);
  });
});

describe("replacing a number (T4)", () => {
  const channel: Channel = {
    connected: true,
    phoneNumberId: "100000000000001",
    businessAccountId: "200000000000001",
    verified: true,
    tokenHint: "wxyz",
    lastCheckedAt: null,
    lastCheckResult: "ok",
  };

  test("asked only when a number is connected, the identifier is another, and it has an identifier's form", () => {
    expect(asksToReplace(channel, "100000000000002")).toBe(true);
    expect(asksToReplace(channel, "100000000000001")).toBe(false);
    expect(asksToReplace({ connected: false }, "100000000000002")).toBe(false);
  });

  test("a token pasted as the identifier, or anything else that is not 5 to 20 digits, is not asked about: it is sent, refused and emptied", () => {
    for (const typed of [
      `local-only-token-${"a".repeat(30)}`,
      "1234",
      "1".repeat(21),
      "10000 0000",
      "",
      "100000000000002\n",
    ]) {
      expect(asksToReplace(channel, typed), JSON.stringify(typed)).toBe(false);
    }
  });

  test("the form of an identifier is the core's", () => {
    expect(IDENTIFIER.source).toBe(CHANNEL_IDENTIFIER.source);
    expect(IDENTIFIER.flags).toBe(CHANNEL_IDENTIFIER.flags);
  });
});
