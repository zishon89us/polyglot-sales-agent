// Email, as the worker sends it (ADR 0015): which sender the settings
// name, and the job that takes an operator's alert to the operator. The
// worker is the only process that sends; whatever causes an email queues
// a job.
//
// Here too: the owner's invitation, the reset, and the two notices about a
// tenant's channel credentials (M4 unit U9). Not here yet: the
// notices to staff (U15), which are still written to the log by
// `loggingNoticeWriter`.

import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import {
  CHANNEL_NUMBER_HELD_JOB,
  CHANNEL_UNVERIFIED_JOB,
  dashboardOrigin,
  INVITATION_EMAIL_JOB,
  type LinkKind,
  OPERATOR_ALERT_JOB,
  RESET_EMAIL_JOB,
} from "@polyglot-sales-agent/core";
import {
  type AlertSubject,
  alertSubject,
  type Database,
  issueLink,
  type Job,
  type JobHandler,
  raiseChannelAlert,
  readUnverifiedNotice,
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
  /**
   * The dashboard's public address, which every link in an email starts
   * with (ADR 0008: one configured value, never a request's `Host`). No
   * path and no trailing slash. Not set: a job that needs a link fails.
   */
  readonly dashboardUrl?: string;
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
  const dashboard = value("PSA_DASHBOARD_URL");
  const dashboardUrl = dashboard === "" ? undefined : dashboardOrigin(dashboard);
  if (dashboard !== "" && dashboardUrl === undefined) {
    problems.push(
      "PSA_DASHBOARD_URL must be the dashboard's address, http or https, with nothing after the host and port",
    );
  }
  const operator = {
    ...(operatorAddress === "" ? {} : { operatorAddress }),
    ...(dashboardUrl === undefined ? {} : { dashboardUrl }),
  };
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
  // The two about a tenant's channel (design note m4-u9, K20): the tenant's
  // identifier and nothing else of it. No name, no number, no token.
  if (about.kind === "channel-unverified") {
    return {
      subject: "Operator alert: the channel refused a tenant's credentials",
      text: [
        "The channel refused this tenant's credentials. The assistant cannot send or receive for it until credentials are entered again.",
        "",
        `Tenant: ${about.tenantId}`,
      ].join("\n"),
    };
  }
  if (about.kind === "number-held") {
    return {
      subject: "Operator alert: a tenant entered a number another tenant holds",
      text: [
        "This tenant entered working credentials for a number another tenant holds. Nothing was stored.",
        "",
        `Tenant: ${about.tenantId}`,
      ].join("\n"),
    };
  }
  if (about.kind === "channel-unreachable") {
    return {
      subject: "Operator alert: the channel has not answered a tenant's daily check",
      text: [
        "The daily check of this tenant's channel credentials could not tell whether they work, six times in a row or more: the channel did not answer, or answered with something other than yes or no. The credentials are unchanged, and the check now runs once a day.",
        "",
        `Tenant: ${about.tenantId}`,
      ].join("\n"),
    };
  }
  if (about.kind === "credentials-unreadable") {
    return {
      subject: "Operator alert: a tenant's stored credentials cannot be read",
      text: [
        "The worker cannot read this tenant's stored channel credentials: the key they were stored under is not in its list (PSA_CREDENTIAL_KEYS). Nothing can be sent for the tenant until it is. The credentials are unchanged.",
        "",
        `Tenant: ${about.tenantId}`,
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

export interface InvitationOptions {
  /** The application role's: an invitation belongs to a tenant. */
  readonly app: Database;
  readonly sender: EmailSender;
  /** Not set: the job fails, since it has nothing to start a link with. */
  readonly dashboardUrl?: string;
  /** A test's source of tokens. Left out: 32 random bytes. */
  readonly token?: () => Uint8Array;
}

const TOKEN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a tenant's name may add to an email's subject: its printable part, one line, not long. */
const inSubject = (name: string): string =>
  [
    ...name
      .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]+/gu, " ")
      .replace(/=\?/g, "= ?")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, SUBJECT_NAME_MAX)
    .join("")
    .trim();
/** In characters. With the words around it, a subject stays under the email package's limit. */
const SUBJECT_NAME_MAX = 60;

/**
 * The invitation's email (US-D10, 1). The link ends in the token, after a
 * `#`: the part of an address a browser keeps to itself, so the token
 * reaches no server's log on the way to the page that posts it (the API's
 * design, section 4).
 */
export function invitationEmail(
  to: string,
  tenantName: string,
  link: string,
  role: "owner" | "agent" = "owner",
): { to: string; subject: string; text: string } {
  const name = inSubject(tenantName);
  return {
    to,
    subject: `You are invited to ${name === "" ? "a business" : name} on Polyglot Sales Agent`,
    text: [
      // Design note m4-u10, P19: an owner manages the business; an agent works with it.
      `You have been invited to ${role === "owner" ? "manage" : "work with"} ${name === "" ? "a business" : name} on Polyglot Sales Agent.`,
      "",
      "Open this link to choose your password:",
      link,
      "",
      "The link works once, and for 7 days.",
      "If you did not expect this, you can ignore it: nothing happens unless the link is used.",
    ].join("\n"),
  };
}

/**
 * The reset's email (US-D10, 4). The link is the invitation's in form:
 * the token after a `#`. It says nothing of the account but that a reset
 * was asked for, and names no tenant: the person knows which business
 * they work for, and a stranger who triggered it learns nothing.
 */
export function resetEmail(
  to: string,
  link: string,
): { to: string; subject: string; text: string } {
  return {
    to,
    subject: "Reset your Polyglot Sales Agent password",
    text: [
      "A reset of your Polyglot Sales Agent password was asked for.",
      "",
      "Open this link to choose a new password:",
      link,
      "",
      "The link works once, and for 1 hour. Using it signs you out everywhere.",
      "If you did not ask for this, you can ignore it: your password stays as it is.",
    ].join("\n"),
  };
}

/** The page of the dashboard a link of each kind opens. */
const LINK_PAGE: Readonly<Record<LinkKind, string>> = { invitation: "invitation", reset: "reset" };

/**
 * The handler of an invitation or of a reset (ADR 0015): makes the token,
 * stores its hash, sends the link. The token exists only in this run and
 * in the email. Each run makes a new one, so the link of a run whose
 * email was lost is dead; and a run that finds the row used, past its
 * time or gone sends nothing.
 */
export function linkHandler(kind: LinkKind, options: InvitationOptions): JobHandler {
  return async (job) => {
    const tokenId = (job.payload as { tokenId?: unknown } | null)?.tokenId;
    if (job.tenantId === null || typeof tokenId !== "string" || !TOKEN_ID.test(tokenId)) {
      throw failure("invitation-not-named", true);
    }
    if (options.dashboardUrl === undefined) {
      throw failure("no-dashboard-address", false);
    }
    const token = Buffer.from(options.token?.() ?? randomBytes(32));
    const issued = await issueLink(
      options.app,
      job.tenantId,
      tokenId,
      kind,
      createHash("sha256").update(token).digest(),
    );
    if (issued.kind === "nothing") {
      return;
    }
    const link = `${options.dashboardUrl}/${LINK_PAGE[kind]}#${token.toString("base64url")}`;
    await sendOnce(
      options.sender,
      job,
      kind === "invitation"
        ? invitationEmail(issued.email, issued.tenantName, link, issued.role)
        : resetEmail(issued.email, link),
    );
  };
}

/**
 * The tenant's email when its channel credentials stop being verified
 * (design note m4-u9, K20 and D9): fixed English text. It holds the
 * business's name and nothing of the credentials, the number or a
 * customer.
 */
export function channelUnverifiedEmail(
  to: string,
  tenantName: string,
  dashboardUrl: string | undefined,
): { to: string; subject: string; text: string } {
  const name = inSubject(tenantName);
  const business = name === "" ? "your business" : name;
  return {
    to,
    subject: `The assistant cannot send or receive for ${business}`,
    text: [
      `The messaging channel refused the credentials stored for ${business} on Polyglot Sales Agent.`,
      "",
      "The assistant cannot send or receive for it until its channel credentials are entered again.",
      "An owner of the business can enter them again: the access token, the number's identifier and the business account's identifier. Whoever runs this deployment can do it too.",
      ...(dashboardUrl === undefined ? [] : ["", `Dashboard: ${dashboardUrl}`]),
    ].join("\n"),
  };
}

export interface ChannelNoticeOptions {
  /** The application role's: the notice and the account are a tenant's. */
  readonly app: Database;
  /** The cross-tenant role's, which alone may queue an alert. */
  readonly cross: Database;
  readonly sender: EmailSender;
  readonly dashboardUrl?: string;
}

/**
 * The handler of `channel-unverified` (K19). It first reads the account
 * in the tenant's scope: credentials replaced or verified since mean
 * nothing is said. Else the tenant's email, if the tenant has an address
 * the sender takes, and then the alert.
 *
 * **At least once, and at most as often as a job runs:** a run that
 * stops between the email and the alert, or whose alert the database did
 * not take, is run again and sends the email again: six emails at most
 * for one notice. An email that fails for now fails the run, and the
 * queue tries again; one that failed for good (refused, or its third
 * try) still raises the alert before the job ends dead, so that somebody
 * is told. Then the operator gets two emails for the one event: this
 * alert, and the one every dead job raises. If that failed run is itself
 * not recorded, the job is taken again and both happen again. A job's
 * tries count runs that failed before the sender was reached, too
 * (`sendOnce`).
 *
 * **Nothing here bounds how many notices are handled:** the application
 * role may queue jobs of these two types for its own tenant, and each
 * one that names the tenant's unverified credentials is an email and an
 * alert (the note's H10; Gate 4 of this slice, G1).
 */
export function channelUnverifiedHandler(options: ChannelNoticeOptions): JobHandler {
  return async (job) => {
    const payload = (job.payload ?? {}) as { accountId?: unknown; credentialsId?: unknown };
    const { accountId, credentialsId } = payload;
    if (
      job.tenantId === null ||
      typeof accountId !== "string" ||
      !TOKEN_ID.test(accountId) ||
      typeof credentialsId !== "string" ||
      !TOKEN_ID.test(credentialsId)
    ) {
      throw failure("notice-not-named", true);
    }
    const found = await readUnverifiedNotice(options.app, job.tenantId, {
      accountId,
      credentialsId,
    });
    if (found.kind === "nothing") {
      return;
    }
    const email =
      found.notificationEmail === null
        ? undefined
        : channelUnverifiedEmail(found.notificationEmail, found.tenantName, options.dashboardUrl);
    // An address the sender would not take is no address: the alert alone.
    if (email !== undefined && emailProblem(email) === undefined) {
      try {
        await sendOnce(options.sender, job, email);
      } catch (error) {
        if ((error as { final?: unknown }).final === true) {
          // If the alert cannot be queued either, the email's failure is still the one recorded, and it is still final.
          await raiseChannelAlert(options.cross, "channel-unverified", job.tenantId).catch(
            () => undefined,
          );
        }
        throw error;
      }
    }
    await raiseChannelAlert(options.cross, "channel-unverified", job.tenantId);
  };
}

/** The handler of `channel-number-held` (K19): the alert, and no email to anybody. */
export function channelNumberHeldHandler(options: ChannelNoticeOptions): JobHandler {
  return async (job) => {
    if (job.tenantId === null) {
      throw failure("notice-not-named", true);
    }
    // The tenant is the job's own, which the database holds to the queuing tenant; the payload's is not read.
    await raiseChannelAlert(options.cross, "number-held", job.tenantId);
  };
}

/** The email jobs the worker runs, by type. */
export function emailHandlers(
  options: OperatorAlertOptions & InvitationOptions,
): Record<string, JobHandler> {
  return {
    [OPERATOR_ALERT_JOB]: operatorAlertHandler(options),
    [INVITATION_EMAIL_JOB]: linkHandler("invitation", options),
    [RESET_EMAIL_JOB]: linkHandler("reset", options),
    [CHANNEL_UNVERIFIED_JOB]: channelUnverifiedHandler(options),
    [CHANNEL_NUMBER_HELD_JOB]: channelNumberHeldHandler(options),
  };
}
