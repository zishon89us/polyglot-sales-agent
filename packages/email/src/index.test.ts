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
    // Each of these alone, with one @: the SMTP library would read more than an address.
    ["a comma", "a,b@example.com"],
    ["an angle bracket", "a<b@example.com"],
    ["a colon", "a:b@example.com"],
    ["a semicolon", "a;b@example.com"],
    ["a square bracket", "a[b@example.com"],
    ["a comment before the @", "a(x)b@example.com"],
    ["a comment in the host", "a@b(c)d.com"],
    ["a comment in front of the host", "a@(evil.org)example.com"],
    ["a comment at the end", "a@example.com(Bank)"],
    ["a percent sign", "a%b@example.com"],
    ["an exclamation mark", "a!b@example.com"],
    ["a dot at the end of the name", "a.@example.com"],
    ["two dots", "a..b@example.com"],
    ["a hyphen in front", "-a@example.com"],
    ["a host with no dot", "a@localhost"],
    ["a dot at the end of the host", "a@example.com."],
    ["an address in brackets", "a@[127.0.0.1]"],
    ["a name of 65 characters", `${"a".repeat(65)}@example.com`],
    ["a part of the host of 64 characters", `a@${"b".repeat(64)}.com`],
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

  test("an address of exactly the longest length is taken, and one byte more is not", () => {
    // A name of 64 and parts of a host of 63 at most, to 254 bytes in all.
    const name = "a".repeat(64);
    const withLast = (last: number) =>
      `${name}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(last)}.com`;
    expect(withLast(57)).toHaveLength(ADDRESS_MAX_BYTES);
    expect(emailProblem({ ...GOOD, to: withLast(57) })).toBeUndefined();
    expect(emailProblem({ ...GOOD, to: withLast(58) })).toBe("address");
  });

  test("what a caller hands over against the types is refused, not thrown at", () => {
    const wrong = (value: unknown) => emailProblem(value as Email);
    expect(wrong(null)).toBe("address");
    expect(wrong({ ...GOOD, to: ["owner@example.com", "other@example.com"] })).toBe("address");
    expect(wrong({ ...GOOD, to: { address: "owner@example.com" } })).toBe("address");
    expect(wrong({ ...GOOD, subject: undefined })).toBe("subject");
    expect(wrong({ ...GOOD, text: { path: "/etc/passwd" } })).toBe("text");
  });

  test.each([
    ["an encoded word written by hand", "=?utf-8?B?SGVsbG8=?="],
    ["a direction override", `Invoice ${char(0x202e)}fdp.exe`],
    ["a zero width mark", `Hel${char(0x200b)}lo`],
    ["half a character", `Hello ${char(0xd83d)}`],
  ])("a subject with %s is refused: it would not be read as it looks", (_name, subject) => {
    expect(emailProblem({ ...GOOD, subject })).toBe("subject");
  });

  test("half a character in a text is refused", () => {
    expect(emailProblem({ ...GOOD, text: `Hello ${char(0xdc00)} there` })).toBe("text");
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

  test("told to accept the next, it accepts and keeps it", async () => {
    const sender = memorySender();
    sender.answerNext({ kind: "accepted" }, { kind: "failed", reason: "smtp-451" });
    expect(await sender.send(GOOD)).toEqual({ kind: "accepted" });
    expect(sender.sent).toHaveLength(1);
    expect(await sender.send(GOOD)).toEqual({ kind: "failed", reason: "smtp-451" });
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

  test("a log that cannot be written has failed for now; the sender does not throw", async () => {
    const sender = logSender(() => {
      throw new Error("disk full");
    });
    expect(await sender.send(GOOD)).toEqual({ kind: "failed", reason: "log-not-written" });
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
