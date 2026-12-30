// The sentence for each answer (design note m4-u7, rule R2 and section 4),
// and each figure in a sentence against the constant it copies: the
// dashboard may not import the package that holds them, a test may.

import {
  DISPLAY_NAME_CHANGES_PER_DAY,
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_RESERVED,
  LINK_LIFETIME_MS,
  LOCKOUT,
  PASSWORD,
} from "@polyglot-sales-agent/core";
import { describe, expect, test } from "vitest";
import type { Answer } from "./api.ts";
import {
  BUSY,
  DONE,
  FIGURES,
  GENERIC,
  messageFor,
  NAME_ASKED,
  NAME_FIGURES,
  NAME_REFUSED,
  NAME_RULE,
  NAME_SAVED,
  NAME_SHOWN,
  NAME_UNSURE,
  NOT_COMPLETE,
  OUT_OF_DATE,
  PASSWORD_RULE,
  type Page,
  tokenOf,
  WRONG_ORIGIN,
} from "./messages.ts";

const answer = (
  status: number,
  code?: string,
  fields: string[] = [],
  retryAfter?: number,
): Answer => ({ status, code, fields, retryAfter });
const PAGES: Page[] = ["sign-in", "session", "password", "forgot", "reset", "invitation"];
const REFUSED = "A password is at least 12 characters, and not extremely long.";

describe("a name refused on the invitation's page (design note m4-u11b)", () => {
  test("has its own sentence at its own field, not the password's; on the reset's page a 422 is the password's, as before", () => {
    expect(messageFor("invitation", answer(422, "validation-failed", ["display_name"]))).toEqual({
      text: NAME_REFUSED,
      field: "display_name",
      links: [],
    });
    expect(messageFor("invitation", answer(422, "validation-failed", ["password"])).field).toBe(
      "password",
    );
    expect(messageFor("reset", answer(422, "validation-failed", ["password"])).field).toBe(
      "password",
    );
    // The sentences say the figure the rule has.
    expect(NAME_REFUSED).toContain(`${DISPLAY_NAME_MAX} characters`);
    expect(NAME_RULE).toContain(`${DISPLAY_NAME_MAX} characters`);
  });
});

describe("a change of one's own name, on the page that says who is signed in (m4-u11b)", () => {
  test("refused by the rule: the name's sentence at the name's field, whatever the code or the fields say", () => {
    for (const given of [
      answer(422, "validation-failed", ["display_name"]),
      answer(422, "validation-failed"),
      answer(422),
    ]) {
      expect(messageFor("name", given, true)).toEqual({
        text: NAME_REFUSED,
        field: "display_name",
        links: [],
      });
    }
  });

  test("429 is said in one sentence that is true of the name's own limit and of the session's general one, with the wait the API gave", () => {
    // The API answers both with the same code; the page cannot tell them apart.
    expect(messageFor("name", answer(429, "rate-limited", [], 3600), true)).toEqual({
      text: "Too many requests, or 5 changes of your name in 24 hours. Try again in 60 minutes.",
      links: [],
    });
    expect(messageFor("name", answer(429, "rate-limited", [], 20), true).text).toMatch(
      /Try again in 1 minute\.$/,
    );
    expect(messageFor("name", answer(429, "rate-limited"), true).text).toMatch(
      /Try again later\.$/,
    );
    expect(NAME_FIGURES.changes).toBe(DISPLAY_NAME_CHANGES_PER_DAY);
    expect(NAME_FIGURES.hours).toBe(24);
  });

  test("no answer says the name may not have been saved; a session that is not this page's says the page was out of date; the service busy says so; anything else is the generic sentence", () => {
    expect(messageFor("name", answer(0), true)).toEqual({ text: NAME_UNSURE, links: [] });
    expect(messageFor("name", answer(403, "csrf-failed"), true).text).toBe(OUT_OF_DATE);
    expect(messageFor("name", answer(503, "busy"), true).text).toBe(BUSY);
    for (const given of [answer(400, "malformed"), answer(503, "unavailable"), answer(500)]) {
      expect(messageFor("name", given, true)).toEqual(messageFor("session", given, true));
    }
    // No sentence about a name is an answer on another page.
    for (const page of PAGES) {
      expect(messageFor(page, answer(0), true).text).not.toBe(NAME_UNSURE);
    }
  });

  test("the words for somebody with no name are the words nobody may take as a name; the sentences do not say more than is built", () => {
    expect(DISPLAY_NAME_RESERVED).toContain("another user");
    expect(NAME_ASKED).toContain('will see you as "another user"');
    // Nothing shows a colleague's name to an agent yet: "will", not "see".
    expect(NAME_SHOWN).toBe("Your colleagues here will see you as");
    expect(NAME_SAVED).toBe("Your name is saved.");
  });
});

describe("the figures in the sentences are the API's", () => {
  test("twelve characters, fifteen minutes, one hour", () => {
    expect(FIGURES.passwordCharacters).toBe(PASSWORD.minCharacters);
    expect(FIGURES.lockMinutes * 60_000).toBe(LOCKOUT.lockMs);
    expect(FIGURES.resetLinkHours * 3_600_000).toBe(LINK_LIFETIME_MS.reset);
    expect(PASSWORD_RULE).toBe("At least 12 characters.");
    expect(DONE.forgot).toContain("The link works for one hour.");
    expect(messageFor("sign-in", answer(401, "sign-in-failed")).text).toContain("wait 15 minutes");
  });
});

describe("what every page shows", () => {
  test.each(PAGES)(
    "%s: an origin the API does not expect, a busy service, and anything unknown",
    (page) => {
      expect(messageFor(page, answer(403, "csrf-failed"))).toEqual({
        text: WRONG_ORIGIN,
        links: [],
      });
      expect(messageFor(page, answer(403, "csrf-failed"), true)).toEqual({
        text: OUT_OF_DATE,
        links: [],
      });
      expect(messageFor(page, answer(503, "busy"))).toEqual({ text: BUSY, links: [] });
      for (const unknown of [
        answer(503, "unavailable"),
        answer(0),
        answer(500),
        answer(400, "malformed"),
        answer(404, "not-found"),
        answer(403, "forbidden-role"),
        answer(418, "sign-in-failed"),
        answer(200),
      ]) {
        expect(messageFor(page, unknown), JSON.stringify(unknown)).toEqual({
          text: GENERIC,
          links: [],
        });
      }
    },
  );
});

describe("the sign-in page", () => {
  test("a refused sign-in: one sentence for a wrong address, a wrong password and a lock, with the way to a reset", () => {
    expect(messageFor("sign-in", answer(401, "sign-in-failed"))).toEqual({
      text: "The email address or the password is not right, or there have been too many wrong attempts. If you are sure of both, wait 15 minutes, or reset your password.",
      links: ["forgot"],
    });
    // Another 401 is not that sentence.
    expect(messageFor("sign-in", answer(401, "unauthenticated")).text).toBe(GENERIC);
  });

  test("a body the API refuses: by the field it names", () => {
    expect(messageFor("sign-in", answer(422, "invalid", ["email"]))).toEqual({
      text: "That is not an email address the service knows how to read.",
      field: "email",
      links: [],
    });
    for (const fields of [["password"], [], ["other"]]) {
      expect(messageFor("sign-in", answer(422, "invalid", fields))).toEqual({
        text: "Enter your email address and your password.",
        links: [],
      });
    }
  });

  test("too many from this source: the minutes are the answer's, rounded up", () => {
    const text = (seconds?: number) =>
      messageFor("sign-in", answer(429, "rate-limited", [], seconds)).text;
    expect(text(1)).toBe("Too many attempts from this network. Try again in 1 minute.");
    expect(text(60)).toBe("Too many attempts from this network. Try again in 1 minute.");
    expect(text(61)).toBe("Too many attempts from this network. Try again in 2 minutes.");
    expect(text(900)).toBe("Too many attempts from this network. Try again in 15 minutes.");
    expect(text()).toBe("Too many attempts from this network. Try again later.");
  });
});

describe("the change of a password", () => {
  test("a wrong current password and a lock are one sentence, with the way to a reset", () => {
    expect(messageFor("password", answer(422, "invalid", ["current_password"]), true)).toEqual({
      text: "The current password is not right, or there have been too many wrong attempts. You can also reset your password.",
      field: "current_password",
      links: ["forgot"],
    });
  });

  test("a new password the API refuses; the limit of one session", () => {
    expect(messageFor("password", answer(422, "invalid", ["new_password"]), true)).toEqual({
      text: REFUSED,
      field: "new_password",
      links: [],
    });
    expect(messageFor("password", answer(429, "rate-limited", [], 30), true).text).toBe(
      "Too many requests. Try again in a minute.",
    );
    expect(messageFor("password", answer(422, "invalid", []), true).text).toBe(GENERIC);
  });
});

describe("asking for a reset", () => {
  test("not an address; too many from this source", () => {
    expect(messageFor("forgot", answer(422, "invalid", ["email"]))).toEqual({
      text: "Enter an email address.",
      field: "email",
      links: [],
    });
    expect(messageFor("forgot", answer(429, "rate-limited", [], 3_600)).text).toBe(
      "Too many requests from this network. Try again in 60 minutes.",
    );
  });
});

describe("the pages a link opens", () => {
  test("a link that can no longer be used takes the form away, and says what to do: sign in if a password was just set; for a reset, ask again; for an invitation, ask whoever invited", () => {
    expect(messageFor("reset", answer(410, "link-invalid"))).toEqual({
      text: "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one. If you have just set a password here, sign in.",
      links: ["sign-in", "forgot"],
      noForm: true,
    });
    expect(messageFor("invitation", answer(410, "link-invalid"))).toEqual({
      text: "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one; or this email address already has an account here with another business. If you have just set a password here, sign in. Otherwise ask whoever invited you for a new one.",
      links: ["sign-in"],
      noForm: true,
    });
  });

  test.each(["reset", "invitation"] as const)(
    "%s: a refused password; a token the API will not read",
    (page) => {
      expect(messageFor(page, answer(422, "invalid", ["password"]))).toEqual({
        text: REFUSED,
        field: "password",
        links: [],
      });
      expect(messageFor(page, answer(422, "invalid", ["token", "password"]))).toEqual({
        text: NOT_COMPLETE,
        links: [],
        noForm: true,
      });
    },
  );

  test("K2: a token is the fragment only if it is exactly 43 characters of the link's alphabet", () => {
    const token = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123_-5";
    expect(token).toHaveLength(43);
    expect(tokenOf(`#${token}`)).toBe(token);
    expect(tokenOf(token)).toBe(token);
    for (const fragment of [
      "",
      "#",
      `#${token}a`,
      `#${token.slice(1)}`,
      `#${token.slice(1)}!`,
      `#${token.slice(1)} `,
      `#${token.slice(2)}%2F`,
      `##${token}`,
      `#${token}\n`,
    ]) {
      expect(tokenOf(fragment), JSON.stringify(fragment)).toBeUndefined();
    }
  });
});
