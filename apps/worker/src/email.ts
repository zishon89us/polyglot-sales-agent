// Email, as the worker sends it (ADR 0015): which sender the settings
// name, and the job that takes an operator's alert to the operator. The
// worker is the only process that sends; whatever causes an email queues
// a job.
//
// Not here yet: the invitation and the reset (the second half of M4 unit
// U3, and U4), and the notices to staff (U15), which are still written to
// the log by `loggingNoticeWriter`.

import { isIP } from "node:net";
import { OPERATOR_ALERT_JOB } from "@polyglot-sales-agent/core";
import {
  type AlertSubject,
  alertSubject,
  type Database,
  type Job,
  type JobHandler,
} from "@polyglot-sales-agent/db";
import { type EmailSender, emailProblem, logSender } from "@polyglot-sales-agent/email";
import { type SmtpSettings, smtpSender } from "@polyglot-sales-agent/email/smtp";

/** The two ways email leaves. */
export const EMAIL_LOG = "log";
export const EMAIL_SMTP = "smtp";

// A host's name: parts of letters, digits and hyphens, joined by dots, no part starting or ending with a hyphen.
const HOST_NAME =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:[.][A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

/** How often one email is tried before it is given up (ADR 0015; US-C14, 3). */
export const EMAIL_ATTEMPTS = 3;

export interface EmailSettings {
  readonly adapter: typeof EMAIL_LOG | typeof EMAIL_SMTP;
  /** Set when the adapter is `smtp`. */
  readonly smtp?: SmtpSettings;
  /** Where an operator's alert goes. Not set: alerts stay rows that the operator's probe counts. */
  readonly operatorAddress?: string;
}

/**
 * Reads the email settings. Not set at all is the log writer, which is
 * for development: production refuses it (`logging-email-sender`).
 * Problems name settings and never show a value.
 */
export function readEmailSettings(env: Readonly<Record<string, string | undefined>>): {
  settings: EmailSettings;
  problems: string[];
} {
  const problems: string[] = [];
  const value = (name: string): string => env[name]?.trim() ?? "";
  const operatorAddress = value("PSA_OPERATOR_EMAIL");
  if (
    operatorAddress !== "" &&
    emailProblem({ to: operatorAddress, subject: "x", text: "x" }) !== undefined
  ) {
    problems.push("PSA_OPERATOR_EMAIL must be one email address, or not set");
  }
  const operator = operatorAddress === "" ? {} : { operatorAddress };
  const adapter = value("PSA_EMAIL_ADAPTER");
  if (adapter === "" || adapter === EMAIL_LOG) {
    return { settings: { adapter: EMAIL_LOG, ...operator }, problems };
  }
  if (adapter !== EMAIL_SMTP) {
    problems.push(`PSA_EMAIL_ADAPTER must be ${EMAIL_LOG} or ${EMAIL_SMTP}`);
    return { settings: { adapter: EMAIL_LOG, ...operator }, problems };
  }
  const host = value("PSA_SMTP_HOST");
  if (isIP(host) === 0 && !HOST_NAME.test(host)) {
    problems.push("PSA_SMTP_HOST must be a host name or an address");
  }
  const portText = value("PSA_SMTP_PORT");
  const port = /^[1-9][0-9]{0,4}$/.test(portText) ? Number(portText) : 0;
  if (port < 1 || port > 65_535) {
    problems.push("PSA_SMTP_PORT must be a port number");
  }
  const tls = value("PSA_SMTP_TLS");
  if (tls !== "starttls" && tls !== "implicit") {
    problems.push("PSA_SMTP_TLS must be starttls or implicit");
  }
  const from = value("PSA_EMAIL_FROM");
  if (emailProblem({ to: from, subject: "x", text: "x" }) !== undefined) {
    problems.push("PSA_EMAIL_FROM must be one email address");
  }
  const user = value("PSA_SMTP_USER");
  // A password is not trimmed: a space may be part of it.
  const password = env["PSA_SMTP_PASSWORD"] ?? "";
  if ((user === "") !== (password === "")) {
    problems.push("PSA_SMTP_USER and PSA_SMTP_PASSWORD are set together, or neither");
  }
  return {
    settings: {
      adapter: EMAIL_SMTP,
      smtp: {
        host,
        port,
        implicitTls: tls === "implicit",
        from,
        ...(user === "" || password === "" ? {} : { user, password }),
      },
      ...operator,
    },
    problems,
  };
}

/** The sender the settings name. `write` takes the lines of the log writer. */
export function senderOf(settings: EmailSettings, write: (line: string) => void): EmailSender {
  return settings.smtp === undefined ? logSender(write) : smtpSender(settings.smtp);
}

/** An error that tells the queue how to file a failed email. */
function failure(code: string, final: boolean): Error {
  return Object.assign(new Error(code), { code, final });
}

/**
 * Sends one email as one run of a job. Accepted: done. Refused for good:
 * the job is dead now. Failed for now: the queue tries again, until this
 * was the third run, and then the job is dead. A dead job raises the
 * operator's alert, but for an alert's own job (NFR-R5).
 *
 * **At least once, not exactly once.** If the server takes the message
 * and the worker stops before the job is marked done, the job runs again
 * and the message is sent again. And a run that fails before it reaches
 * the sender (the database, say) is the queue's to count, not this
 * function's: such a job may be tried more than three times. An email
 * whose second copy would do harm must guard against it itself.
 */
export async function sendOnce(
  sender: EmailSender,
  job: Job,
  email: { to: string; subject: string; text: string },
): Promise<void> {
  const result = await sender.send(email);
  if (result.kind === "accepted") {
    return;
  }
  // The reason is a short name from the sender: nothing of the message is
  // in it. A job's recorded error takes no digit, so a server's reply code
  // is left out: "email-failed-smtp" for a 451, "email-failed-smtp-etimedout".
  const reason = result.reason.replace(/[^A-Za-z_-]/g, "");
  throw failure(
    `email-${result.kind}-${reason}`.replace(/-+$/, "").slice(0, 40),
    result.kind === "refused" || job.attempts >= EMAIL_ATTEMPTS,
  );
}

export interface OperatorAlertOptions {
  /** The cross-tenant role's: an alert belongs to no tenant. */
  readonly cross: Database;
  readonly sender: EmailSender;
  /** Not set: the job fails as it did before there was email, and ends dead and counted. */
  readonly operatorAddress?: string;
}

// What a job's type and an error's code are made of. Anything else is not shown.
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}$/;
const shown = (value: string | undefined): string =>
  value !== undefined && NAME.test(value) ? value : "not known";

/**
 * What an alert says: what happened, and the identifiers and codes an
 * operator needs to look it up. No tenant's name, no message, no number.
 */
export function alertEmail(about: AlertSubject, job: Job): { subject: string; text: string } {
  if (about.kind === "dead-job") {
    return {
      subject: "Operator alert: a job stopped after its last run",
      text: [
        "A job failed and will not run again by itself.",
        "",
        `Job: ${about.jobId}`,
        `Type: ${shown(about.type)}`,
        `Last error: ${shown(about.lastError)}`,
      ].join("\n"),
    };
  }
  if (about.kind === "unparsed-event") {
    return {
      subject: "Operator alert: an event from the channel could not be read",
      text: [
        "A signed event arrived from the channel and could not be read. It was kept and not acted on.",
        "",
        `Event: ${about.eventId}`,
        `Channel: ${shown(about.channel)}`,
        `Error: ${shown(about.errorCode)}`,
      ].join("\n"),
    };
  }
  // An alert this program does not know how to describe is still an alert.
  return {
    subject: "Operator alert",
    text: `An alert was raised that this version cannot describe.\n\nAlert job: ${job.id}`,
  };
}

/** The handler of an operator's alert: one email to the operator's address. */
export function operatorAlertHandler(options: OperatorAlertOptions): JobHandler {
  return async (job) => {
    if (options.operatorAddress === undefined) {
      // As before email: the alert is tried, fails and ends dead, where the probe counts it.
      throw failure("no-operator-address", false);
    }
    const { subject, text } = alertEmail(await alertSubject(options.cross, job), job);
    await sendOnce(options.sender, job, { to: options.operatorAddress, subject, text });
  };
}

/** The email jobs the worker runs, by type. */
export function emailHandlers(options: OperatorAlertOptions): Record<string, JobHandler> {
  return { [OPERATOR_ALERT_JOB]: operatorAlertHandler(options) };
}
