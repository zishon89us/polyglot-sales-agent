// The interface and the two senders that need no server (ADR 0015).

import { describe, expect, test } from "vitest";
import {
  ADDRESS_MAX_BYTES,
  type Email,
  emailProblem,
  logSender,
  memorySender,
  SUBJECT_MAX_CHARS,
  TEXT_MAX_CHARS,
} from "./index.ts";

const GOOD: Email = {
  to: "owner@example.com",
  subject: "You are invited",
  text: "Open this link to choose a password:\nhttps://dashboard.example.com/invitation/abc",
};
/** A character by its code point, so that no raw control character is in this file. */
const char = (point: number): string => String.fromCodePoint(point);

describe("what counts as an email here", () => {
  test("one address, one line of subject, plain text", () => {
    expect(emailProblem(GOOD)).toBeUndefined();
    expect(emailProblem({ ...GOOD, to: "Owner.Name+tag@Example.com" })).toBeUndefined();
  });

  test.each([
    ["two addresses", "a@example.com,b@example.com"],
    ["a name and an address", "Owner <owner@example.com>"],
    ["a space", "owner @example.com"],
    ["no @", "owner.example.com"],
    ["two @", "owner@@example.com"],
    ["a line break", `owner@example.com${char(13)}${char(10)}Bcc: other@example.com`],
    ["a quote", '"owner"@example.com'],
    ["not ASCII", `caf${char(0xe9)}@example.com`],
    ["empty", ""],
    ["too long", `${"a".repeat(ADDRESS_MAX_BYTES)}@example.com`],
  ])("an address with %s is refused", (_name, to) => {
    expect(emailProblem({ ...GOOD, to })).toBe("address");
  });

  test.each([
    ["a carriage return and a line feed", `Hello${char(13)}${char(10)}Bcc: other@example.com`],
    ["a line feed alone", `Hello${char(10)}Bcc: other@example.com`],
    ["a tab", `Hello${char(9)}there`],
    ["a null", `Hello${char(0)}`],
    ["a line separator", `Hello${char(0x2028)}there`],
    ["a paragraph separator", `Hello${char(0x2029)}there`],
    ["nothing", "   "],
    ["too much", "x".repeat(SUBJECT_MAX_CHARS + 1)],
  ])("a subject with %s is refused", (_name, subject) => {
    expect(emailProblem({ ...GOOD, subject })).toBe("subject");
  });

  test("a subject may be in any language", () => {
    expect(
      emailProblem({
        ...GOOD,
        subject: `${char(0x639)}${char(0x645)}${char(0x644)}${char(0x627)}${char(0x621)} waiting`,
      }),
    ).toBeUndefined();
  });

  test.each([
    ["a carriage return", `one${char(13)}${char(10)}two`],
    ["a null", `one${char(0)}two`],
    ["an escape", `one${char(27)}[31mtwo`],
    ["a line separator", `one${char(0x2028)}two`],
    ["nothing", `${char(10)}${char(10)}`],
    ["too much", "x".repeat(TEXT_MAX_CHARS + 1)],
  ])("a text with %s is refused; a line feed is a line's end", (_name, text) => {
    expect(emailProblem({ ...GOOD, text })).toBe("text");
  });
});

describe("the sender that keeps messages in memory", () => {
  test("keeps what it accepted, in order, as copies", async () => {
    const sender = memorySender();
    const first = { ...GOOD };
    expect(await sender.send(first)).toEqual({ kind: "accepted" });
    expect(await sender.send({ ...GOOD, subject: "Second" })).toEqual({ kind: "accepted" });
    expect(sender.sent.map((email) => email.subject)).toEqual(["You are invited", "Second"]);
    expect(sender.sent[0]).not.toBe(first);
  });

  test("answers the next attempts as it was told, keeps none of those, then accepts again", async () => {
    const sender = memorySender();
    sender.answerNext(
      { kind: "failed", reason: "smtp-451" },
      { kind: "refused", reason: "smtp-550" },
    );
    expect(await sender.send(GOOD)).toEqual({ kind: "failed", reason: "smtp-451" });
    expect(await sender.send(GOOD)).toEqual({ kind: "refused", reason: "smtp-550" });
    expect(sender.sent).toEqual([]);
    expect(await sender.send(GOOD)).toEqual({ kind: "accepted" });
    expect(sender.sent).toHaveLength(1);
  });

  test("refuses what is not an email, and an answer told for the next attempt is kept for it", async () => {
    const sender = memorySender();
    sender.answerNext({ kind: "failed", reason: "smtp-451" });
    expect(await sender.send({ ...GOOD, to: "nobody" })).toEqual({
      kind: "refused",
      reason: "not-an-email-address",
    });
    expect(await sender.send(GOOD)).toEqual({ kind: "failed", reason: "smtp-451" });
  });
});

describe("the sender that writes the log", () => {
  test("writes the whole message as one line, and says accepted though nothing was sent", async () => {
    const lines: string[] = [];
    const sender = logSender((line) => lines.push(line));
    expect(await sender.send(GOOD)).toEqual({ kind: "accepted" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(char(10));
    expect(JSON.parse(lines[0] as string)).toEqual({
      email: "not-sent",
      to: GOOD.to,
      subject: GOOD.subject,
      text: GOOD.text,
    });
  });

  test("writes nothing of a message that is not an email", async () => {
    const lines: string[] = [];
    const sender = logSender((line) => lines.push(line));
    expect(
      await sender.send({ ...GOOD, subject: `Hello${char(13)}${char(10)}Bcc: other@example.com` }),
    ).toEqual({ kind: "refused", reason: "not-an-email-subject" });
    expect(lines).toEqual([]);
  });
});
