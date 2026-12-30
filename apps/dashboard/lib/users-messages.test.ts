// What the users page says (design note m4-u18b, section 4): each
// request's answers have their sentences, a question is the one that is
// true of the row, and every sentence is the note's word for word.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Answer, User } from "./api.ts";
import { BUSY, GENERIC, OUT_OF_DATE, SIGNED_OUT, TOO_MANY } from "./messages.ts";
import {
  changeRefusal,
  INVITE_REFUSED,
  INVITED,
  INVITING_AGAIN,
  invitedLine,
  inviteRefusal,
  listRefusal,
  questionFor,
  USERS_WORDS,
  unchanged,
} from "./users-messages.ts";

const answer = (
  status: number,
  code?: string,
  fields: readonly string[] = [],
  retryAfter?: number,
): Answer => ({ status, code, fields, retryAfter });

const ID = "0190c1a0-0000-7000-8000-00000000000";
const active = (role: User["role"], n = 1): User => ({
  id: `${ID}${n}`,
  email: `person-${n}@example.com`,
  role,
  status: "active",
  displayName: null,
});
const invited = (role: User["role"], expires: string | null, n = 2): User => ({
  id: `${ID}${n}`,
  email: `person-${n}@example.com`,
  role,
  status: "invited",
  displayName: null,
  invitationExpiresAt: expires,
});

describe("an invited person's line (W7)", () => {
  const now = Date.parse("2026-12-26T10:00:00Z");
  test("no link made, a link that lasts, a link that has run out; the moment itself has run out; an active user has no line", () => {
    expect(invitedLine(invited("agent", null), now)).toBe("unsent");
    expect(invitedLine(invited("agent", "2026-12-26T10:00:00.001Z"), now)).toBe("until");
    expect(invitedLine(invited("agent", "2026-12-26T10:00:00Z"), now)).toBe("expired");
    expect(invitedLine(invited("agent", "2026-12-19T10:00:00Z"), now)).toBe("expired");
    expect(invitedLine(active("owner"), now)).toBeUndefined();
    expect(Object.keys(INVITED)).toEqual(["unsent", "until", "expired"]);
  });
});

describe("what is asked about first (W9)", () => {
  test("removing: another person, oneself, and an invitation, each with its own question and button", () => {
    expect(questionFor("remove", active("agent"), false)?.confirm).toBe("Remove");
    expect(questionFor("remove", active("owner"), false)?.text).toMatch(/^Remove this person\?/);
    expect(questionFor("remove", active("owner"), true)).toEqual({
      text: "Remove yourself? You are signed out at once and can no longer sign in. Another owner would have to invite you again.",
      confirm: "Remove me",
    });
    // An invitation is taken back, whoever's row it is said to be.
    for (const own of [false, true]) {
      expect(questionFor("remove", invited("owner", null), own)).toEqual({
        text: "Take back this invitation? The link stops working.",
        confirm: "Take back",
      });
    }
  });

  test("making an owner an agent is asked about, for another and for oneself; an invited owner too", () => {
    expect(questionFor("make-agent", active("owner"), false)?.confirm).toBe("Make agent");
    expect(questionFor("make-agent", active("owner"), true)?.confirm).toBe("Make me an agent");
    expect(questionFor("make-agent", invited("owner", null), false)?.confirm).toBe("Make agent");
  });

  test("giving the owner's role, sending a new link, and making an agent of an agent are not asked about", () => {
    expect(questionFor("make-owner", active("agent"), false)).toBeUndefined();
    expect(questionFor("make-owner", active("owner"), true)).toBeUndefined();
    expect(questionFor("new-link", invited("agent", null), false)).toBeUndefined();
    expect(questionFor("make-agent", active("agent"), false)).toBeUndefined();
  });

  test("a row read again is what the button was drawn for only with the same status and role; one that is gone never is", () => {
    const drawn = invited("agent", null);
    expect(unchanged(drawn, { ...drawn, invitationExpiresAt: "2026-12-30T10:00:00Z" })).toBe(true);
    // The review's case: shown as invited, and by now somebody who can sign in.
    expect(unchanged(drawn, { ...active("agent"), id: drawn.id })).toBe(false);
    expect(unchanged(drawn, { ...drawn, role: "owner" })).toBe(false);
    expect(unchanged(drawn, undefined)).toBe(false);
  });
});

describe("refusals (W11)", () => {
  test("what every request shares: a 401, the forgery token out of date, a demoted owner, a busy service", () => {
    for (const refusal of [
      (given: Answer) => inviteRefusal(given, true),
      (given: Answer) => inviteRefusal(given, false),
      changeRefusal,
    ]) {
      expect(refusal(answer(401, "unauthenticated"))).toEqual({
        text: SIGNED_OUT,
        fields: {},
        signedOut: true,
      });
      expect(refusal(answer(403, "csrf-failed"))).toEqual({ text: OUT_OF_DATE, fields: {} });
      expect(refusal(answer(403, "forbidden-role"))).toEqual({
        text: "Only an owner can change the users.",
        fields: {},
        notAnOwner: true,
      });
      expect(refusal(answer(503, "busy"))).toEqual({ text: BUSY, fields: {} });
      for (const other of [
        answer(0),
        answer(500),
        answer(403, "other"),
        answer(400, "malformed"),
      ]) {
        expect(refusal(other)).toEqual({ text: GENERIC, fields: {} });
      }
    }
  });

  test("inviting: an address that is a user here; the three limits in one sentence with the wait; a 404 is not this request's", () => {
    expect(inviteRefusal(answer(409, "already-user"), true).text).toBe(
      "That address already belongs to a user here.",
    );
    expect(inviteRefusal(answer(429, "rate-limited", [], 1800), true).text).toBe(
      "Too many invitations or requests. Try again in 30 minutes.",
    );
    expect(inviteRefusal(answer(429, "rate-limited"), false).text).toBe(
      "Too many invitations or requests. Try again later.",
    );
    expect(inviteRefusal(answer(404, "not-found"), true).text).toBe(GENERIC);
    expect(inviteRefusal(answer(409, "last-owner"), true).text).toBe(GENERIC);
  });

  test("inviting, a 422: each named field its sentence; a field the form does not have, and a name every object has, are the generic sentence; from a row's button it is always generic", () => {
    expect(inviteRefusal(answer(422, "validation-failed", ["email"]), true)).toEqual({
      text: INVITE_REFUSED["email"],
      fields: { email: "That does not look like an email address." },
    });
    expect(inviteRefusal(answer(422, "validation-failed", ["role", "email"]), true)).toEqual({
      text: "Choose owner or agent.",
      fields: {
        role: "Choose owner or agent.",
        email: "That does not look like an email address.",
      },
    });
    for (const fields of [["body"], [], ["constructor"], ["toString"]]) {
      expect(inviteRefusal(answer(422, "validation-failed", fields), true)).toEqual({
        text: GENERIC,
        fields: {},
      });
    }
    expect(inviteRefusal(answer(422, "validation-failed", ["email"]), false)).toEqual({
      text: GENERIC,
      fields: {},
    });
  });

  test("a role change or a removal: the last owner, a person no longer here, the session's limit; never an invitation's sentence", () => {
    expect(changeRefusal(answer(409, "last-owner")).text).toBe(
      "This is the only owner who can sign in. First make another person an owner who can sign in, or invite one and wait until they have accepted.",
    );
    expect(changeRefusal(answer(404, "not-found")).text).toBe(
      "That person is no longer a user here.",
    );
    expect(changeRefusal(answer(429, "rate-limited", [], 1800)).text).toBe(TOO_MANY);
    expect(changeRefusal(answer(409, "already-user")).text).toBe(GENERIC);
    expect(changeRefusal(answer(422, "validation-failed", ["role"]))).toEqual({
      text: GENERIC,
      fields: {},
    });
  });

  test("the list: only where to go is told from its refusal", () => {
    expect(listRefusal(answer(401))).toEqual({ signedOut: true });
    expect(listRefusal(answer(403, "forbidden-role"))).toEqual({ notAnOwner: true });
    for (const other of [answer(0), answer(404, "not-found"), answer(429), answer(503, "busy")]) {
      expect(listRefusal(other)).toEqual({});
    }
  });
});

describe("every sentence is the note's", () => {
  const flat = (text: string) => text.replace(/\s+/g, " ");
  const note = flat(
    readFileSync(
      new URL("../../../docs/design/notes/m4-u18b-users-screen.md", import.meta.url),
      "utf8",
    ),
  );
  const source = readFileSync(new URL("./users-messages.ts", import.meta.url), "utf8");
  // Every text in double quotes that is a sentence or a question: it has a space and ends as one does.
  const sentences = [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)]
    .map((found) => found[1] as string)
    .filter((text) => / /.test(text) && /[.?]$/.test(text));

  test("each sentence and question in the file is in the design note word for word", () => {
    expect(sentences.length).toBeGreaterThanOrEqual(20);
    for (const sentence of sentences) {
      expect(note.includes(flat(sentence)), sentence).toBe(true);
    }
  });

  test("every word of the page that is not a sentence, read from the file itself, is in the note in quotes (Gate 4, A5)", () => {
    const words = [...Object.values(USERS_WORDS), INVITED.until];
    expect(words.length).toBeGreaterThanOrEqual(18);
    for (const one of words) {
      expect(note.includes(`"${one}"`), one).toBe(true);
    }
    expect(note.includes(`"${INVITING_AGAIN}"`)).toBe(true);
  });

  test("and how the note sets some of them beside each other", () => {
    for (const words of [
      '"Users"',
      '"People who can sign in"',
      '"Invite somebody"',
      '"Read the list again"',
      '"(you)"',
      '"Owner" or "Agent"',
      '"Invite"',
      '"Make owner" or "Make agent"',
      '"Take back invitation" and "Send a new link"',
      '"Cancel"',
      '"Remove me"',
      '"Take back"',
      '"Make me an agent"',
      '"Invited. The link lasts until" and the time',
      '"Too many invitations or requests. Try again" and the wait',
    ]) {
      expect(note.includes(words), words).toBe(true);
    }
  });
});
