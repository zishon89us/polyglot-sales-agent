// The sender that speaks SMTP (ADR 0015), by the `nodemailer` library.
// The only file in this repository that names that library.
//
// TLS is required and the server's certificate is verified. The one way
// round that is a parameter of `smtpSender`, not a setting: it is for
// this package's own test, which talks to a server it starts itself on
// the loopback address, and it is refused for any other host.

import { isIP } from "node:net";
import { createTransport } from "nodemailer";
import { type Email, type EmailSender, emailProblem, type SendResult } from "./index.ts";

export interface SmtpSettings {
  readonly host: string;
  readonly port: number;
  /** TLS from the first byte (usually port 465). Otherwise the connection is upgraded with STARTTLS. */
  readonly implicitTls: boolean;
  /** Left out for a server that asks for none. */
  readonly user?: string;
  readonly password?: string;
  /** The address every message is from. */
  readonly from: string;
}

export interface SmtpOptions {
  /**
   * No TLS at all. Only for a server on the loopback address, which is
   * what this package's test starts; any other host throws.
   */
  readonly plainOnLoopback?: boolean;
  /** How long one attempt may take, in all. Left out: 20 seconds. */
  readonly timeoutMs?: number;
}

const LOOPBACK = new Set(["127.0.0.1", "::1"]);

/** The options the library is given. Apart, so that a test can read them without a server. */
export function transportOptions(settings: SmtpSettings, options: SmtpOptions = {}) {
  const plain = options.plainOnLoopback === true;
  if (plain && !(isIP(settings.host) !== 0 && LOOPBACK.has(settings.host))) {
    throw new Error("an SMTP server is spoken to without TLS only on the loopback address");
  }
  const timeoutMs = options.timeoutMs ?? 20_000;
  return {
    host: settings.host,
    port: settings.port,
    secure: plain ? false : settings.implicitTls,
    // STARTTLS or nothing: a server that does not offer it is not sent a password or a message.
    requireTLS: !plain && !settings.implicitTls,
    ignoreTLS: plain,
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" as const },
    ...(settings.user === undefined
      ? {}
      : { auth: { user: settings.user, pass: settings.password ?? "" } }),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    // One message, one connection: nothing is kept open between jobs.
    pool: false,
    // A message here is text given by this program. The library is never
    // to read a file or fetch an address on a message's behalf.
    disableFileAccess: true,
    disableUrlAccess: true,
    // Nothing of a message or a password reaches the library's own logger.
    logger: false,
    debug: false,
  };
}

/** A short name for why an attempt did not end in `accepted`, with nothing of the message in it. */
function reasonOf(error: unknown): { permanent: boolean; reason: string } {
  const found = error as { code?: unknown; responseCode?: unknown; permanent?: unknown };
  const code =
    typeof found.code === "string" && /^[A-Z_]{1,24}$/.test(found.code) ? found.code : "";
  if (typeof found.responseCode === "number" && Number.isInteger(found.responseCode)) {
    return {
      // The library's own reading of the reply: 5xx but 503 is for good.
      permanent: found.permanent === true,
      reason: `smtp-${found.responseCode}`,
    };
  }
  return { permanent: false, reason: code === "" ? "smtp-error" : `smtp-${code.toLowerCase()}` };
}

export function smtpSender(settings: SmtpSettings, options: SmtpOptions = {}): EmailSender {
  const built = transportOptions(settings, options);
  if (emailProblem({ to: settings.from, subject: "x", text: "x" }) !== undefined) {
    throw new Error("the address email is sent from is not an address");
  }
  return {
    async send(email: Email): Promise<SendResult> {
      const problem = emailProblem(email);
      if (problem !== undefined) {
        return { kind: "refused", reason: `not-an-email-${problem}` };
      }
      const transport = createTransport(built);
      try {
        const info = await transport.sendMail({
          from: settings.from,
          to: email.to,
          subject: email.subject,
          text: email.text,
        });
        // One recipient: accepted by the server, or not.
        if (!info.accepted.map(String).includes(email.to)) {
          return { kind: "refused", reason: "smtp-recipient" };
        }
        return { kind: "accepted" };
      } catch (error) {
        const { permanent, reason } = reasonOf(error);
        return permanent ? { kind: "refused", reason } : { kind: "failed", reason };
      } finally {
        transport.close();
      }
    },
  };
}
