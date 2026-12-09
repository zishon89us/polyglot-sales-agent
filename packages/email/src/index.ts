// How an email leaves (ADR 0015). One interface, and the two senders
// that need nothing outside this file: one that keeps messages in
// memory, for tests, and one that writes the log, for development. The
// sender that speaks SMTP is `./smtp.ts`. This package imports nothing
// else from this repository.
//
// An email here is plain text to one person. It never holds a customer's
// name, number or message text (threat T38): that is the caller's rule
// to keep, and this file cannot check it.

/** One message to one person. */
export interface Email {
  /** One address. */
  readonly to: string;
  /** One line. */
  readonly subject: string;
  /** Plain text. A link in it is a credential while it is valid. */
  readonly text: string;
}

/**
 * What became of one attempt.
 *
 * - `accepted`: a server took the message. Nothing says that it arrived.
 * - `refused`: this message will not be taken, by this server or at all;
 *   trying it again gets the same answer.
 * - `failed`: it was not sent this time and may be on another attempt.
 *
 * `reason` is a short name for a log line. It never holds the address,
 * the subject or the text.
 */
export type SendResult =
  | { readonly kind: "accepted" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "failed"; readonly reason: string };

/** Sends one email. It does not throw for a message it cannot send: it says so. */
export interface EmailSender {
  send(email: Email): Promise<SendResult>;
}

/** The longest an address may be (RFC 5321, section 4.5.3.1.3). */
export const ADDRESS_MAX_BYTES = 254;
/** The longest a subject may be here. The agent's figure: a line a person reads. */
export const SUBJECT_MAX_CHARS = 200;
/** The longest a text may be here. The agent's figure: these are notices, not documents. */
export const TEXT_MAX_CHARS = 20_000;

// Printable ASCII with one @, as the users' table takes an address
// (migration 0021). No space, no comma, no angle bracket: nothing that a
// mail header would read as a second recipient or a second header.
const ADDRESS = /^[!#-+\--9=?A-Z^-~]+@[!#-+\--9=?A-Z^-~]+$/;
// A line break or another control character in a header starts a new
// header for whoever wrote it.
const CONTROL = /\p{Cc}|\u2028|\u2029/u;
// In a text, a line feed is a line's end. Anything else of that kind is not text.
const CONTROL_IN_TEXT = /[^\P{Cc}\n]|\u2028|\u2029/u;

/**
 * Why a message is not one this package sends, or `undefined` if it is.
 * Every sender checks with this before it does anything: a subject that
 * holds a line break must reach no mail server, and no log either.
 */
export function emailProblem(email: Email): string | undefined {
  if (Buffer.byteLength(email.to, "utf8") > ADDRESS_MAX_BYTES || !ADDRESS.test(email.to)) {
    return "address";
  }
  if (
    email.subject.trim() === "" ||
    email.subject.length > SUBJECT_MAX_CHARS ||
    CONTROL.test(email.subject)
  ) {
    return "subject";
  }
  if (
    email.text.trim() === "" ||
    email.text.length > TEXT_MAX_CHARS ||
    CONTROL_IN_TEXT.test(email.text)
  ) {
    return "text";
  }
  return undefined;
}

/** A sender for tests: it keeps what it was given, and answers as it was told to. */
export interface MemorySender extends EmailSender {
  /** Every message it accepted, oldest first. */
  readonly sent: readonly Email[];
  /** The next attempts are answered with these, one each, before any is accepted again. */
  answerNext(...results: SendResult[]): void;
}

export function memorySender(): MemorySender {
  const sent: Email[] = [];
  const next: SendResult[] = [];
  return {
    sent,
    answerNext(...results) {
      next.push(...results);
    },
    async send(email) {
      const problem = emailProblem(email);
      if (problem !== undefined) {
        return { kind: "refused", reason: `not-an-email-${problem}` };
      }
      const told = next.shift();
      if (told !== undefined && told.kind !== "accepted") {
        return told;
      }
      sent.push({ ...email });
      return { kind: "accepted" };
    },
  };
}

/**
 * The sender for development: the whole message, written where a
 * developer can read it and follow its link. **It sends nothing.** It
 * writes an address and, for an invitation, a link that lets in whoever
 * reads it, so production refuses to start with it (ADR 0015).
 *
 * `write` takes one line of text. The message is one JSON object, so
 * that a line break in a text cannot be read as a second line of a log.
 */
export function logSender(write: (line: string) => void): EmailSender {
  return {
    async send(email) {
      const problem = emailProblem(email);
      if (problem !== undefined) {
        return { kind: "refused", reason: `not-an-email-${problem}` };
      }
      write(
        JSON.stringify({
          email: "not-sent",
          to: email.to,
          subject: email.subject,
          text: email.text,
        }),
      );
      return { kind: "accepted" };
    },
  };
}
