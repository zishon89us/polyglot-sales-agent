// The sender that speaks SMTP (ADR 0015), by the `nodemailer` library.
// The only source file in this repository that imports that library; a
// test holds that (`boundary.test.ts`).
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
  /** Left out, with the password, for a server that asks for none. */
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
  /**
   * A certificate to trust beside the system's, in PEM: for a mail server
   * whose certificate a private authority signed. Verification stays on.
   */
  readonly ca?: string;
  /**
   * How long each wait of an attempt may last: for the connection, for
   * the server's greeting, and for silence on the connection afterwards.
   * The whole attempt may last three times as long and no longer: a
   * server that keeps answering a little at a time is given up on.
   * Left out: 20 seconds.
   */
  readonly timeoutMs?: number;
}

const LOOPBACK = new Set(["127.0.0.1", "::1"]);

/** The part of an address after its @. */
const hostOf = (address: string): string => address.slice(address.indexOf("@") + 1);

/** The options the library is given. Apart, so that a test can read them without a server. */
export function transportOptions(settings: SmtpSettings, options: SmtpOptions = {}) {
  const plain = options.plainOnLoopback === true;
  if (plain && !(isIP(settings.host) !== 0 && LOOPBACK.has(settings.host))) {
    throw new Error("an SMTP server is spoken to without TLS only on the loopback address");
  }
  if ((settings.user === undefined) !== (settings.password === undefined)) {
    throw new Error("an SMTP user and its password are set together or not at all");
  }
  if (emailProblem({ to: settings.from, subject: "x", text: "x" }) !== undefined) {
    throw new Error("the address email is sent from is not an address");
  }
  const timeoutMs = options.timeoutMs ?? 20_000;
  return {
    host: settings.host,
    port: settings.port,
    secure: plain ? false : settings.implicitTls,
    // STARTTLS or nothing: a server that does not offer it is not sent a password or a message.
    requireTLS: !plain && !settings.implicitTls,
    ignoreTLS: plain,
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2" as const,
      ...(options.ca === undefined ? {} : { ca: options.ca }),
    },
    ...(settings.user === undefined
      ? {}
      : { auth: { user: settings.user, pass: settings.password as string } }),
    // What the server is greeted with: the sending domain, not this machine's name.
    name: hostOf(settings.from),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    dnsTimeout: timeoutMs,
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

// The commands that are about this message. A refusal of anything else
// (the greeting, the sign-in, the upgrade to TLS) is the server's or the
// settings' state, and the same message may go through once that is put
// right: it has failed for now.
const ABOUT_THE_MESSAGE = new Set(["MAIL FROM", "RCPT TO", "DATA"]);

/** A short name for why an attempt did not end in `accepted`, with nothing of the message in it. */
function reasonOf(error: unknown): { permanent: boolean; reason: string } {
  const found = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
    permanent?: unknown;
    command?: unknown;
  };
  if (typeof found.responseCode === "number" && Number.isInteger(found.responseCode)) {
    return {
      // The library's own reading of the reply (5xx but 503 is for good),
      // and only for a reply to a command about the message.
      permanent:
        found.permanent === true &&
        typeof found.command === "string" &&
        ABOUT_THE_MESSAGE.has(found.command),
      reason: `smtp-${found.responseCode}`,
    };
  }
  const code =
    typeof found.code === "string" && /^[A-Z_]{1,24}$/.test(found.code) ? found.code : "";
  return { permanent: false, reason: code === "" ? "smtp-error" : `smtp-${code.toLowerCase()}` };
}

export function smtpSender(settings: SmtpSettings, options: SmtpOptions = {}): EmailSender {
  const built = transportOptions(settings, options);
  const deadlineMs = (options.timeoutMs ?? 20_000) * 3;
  return {
    async send(email: Email): Promise<SendResult> {
      const problem = emailProblem(email);
      if (problem !== undefined) {
        return { kind: "refused", reason: `not-an-email-${problem}` };
      }
      let transport: ReturnType<typeof createTransport> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // At the deadline the library is told to stop, which closes its
      // connection: closing the transport alone would leave it open.
      const stop = new AbortController();
      try {
        transport = createTransport(built);
        const late = new Promise<"late">((resolve) => {
          timer = setTimeout(() => {
            stop.abort();
            resolve("late");
          }, deadlineMs);
        });
        const sending = transport.sendMail({
          signal: stop.signal,
          // Each address is given as an address and nothing else: the
          // library is not asked to read a name, a list or a comment out of it.
          from: { name: "", address: settings.from },
          to: { name: "", address: email.to },
          envelope: { from: settings.from, to: [email.to] },
          subject: email.subject,
          text: email.text,
        });
        // If the deadline comes first, what the attempt ends in later is nobody's to read.
        sending.catch(() => undefined);
        const info = await Promise.race([sending, late]);
        if (info === "late") {
          // The message may have been taken all the same: the caller's
          // next attempt is a new message to the server.
          return { kind: "failed", reason: "smtp-deadline" };
        }
        // One recipient: taken by the server, or not. (The library throws
        // when the only recipient is refused, so this is a second lock on
        // the same door, and no test reaches it.) The library may
        // write the address otherwise than it was given (a host name in
        // lower case), so the count is what is read, not the spelling.
        if (info.rejected.length > 0 || info.accepted.length !== 1) {
          return { kind: "refused", reason: "smtp-recipient" };
        }
        return { kind: "accepted" };
      } catch (error) {
        if (stop.signal.aborted) {
          return { kind: "failed", reason: "smtp-deadline" };
        }
        const { permanent, reason } = reasonOf(error);
        return permanent ? { kind: "refused", reason } : { kind: "failed", reason };
      } finally {
        clearTimeout(timer);
        transport?.close();
      }
    },
  };
}
