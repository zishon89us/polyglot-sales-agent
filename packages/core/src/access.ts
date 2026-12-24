// The business's own people (M4): what an address of theirs may be, how
// long a link to them lasts, and the name of the job that sends an
// invitation. Pure rules; the tables are the database package's and the
// sending is the worker's.

/** The job that makes an invitation's link and emails it (ADR 0015). Its payload names the link's row. */
export const INVITATION_EMAIL_JOB = "invitation-email";

/**
 * The notices about a tenant's channel credentials (design note m4-u9,
 * K19). A job's payload holds identifiers only, so the reason is the
 * job's type. `channel-unverified` carries `accountId` and
 * `credentialsId`; `channel-number-held` carries `tenantId`.
 */
export const CHANNEL_UNVERIFIED_JOB = "channel-unverified";
export const CHANNEL_NUMBER_HELD_JOB = "channel-number-held";
/**
 * The daily check of an account's stored credentials (design note m4-u9,
 * part two, K23 to K27). One job for the credentials an account now
 * has, carrying `accountId` and `credentialsId`.
 */
export const CHANNEL_CHECK_JOB = "channel-check";
/** After a check that found `ok` or `rejected`, the next is this long later (K24). */
export const CHANNEL_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** After one that could not tell, this long later (K24; US-D6, 6: "within the hour"). */
export const CHANNEL_CHECK_AGAIN_MS = 30 * 60 * 1000;
/** From this many in a row that could not tell, the next is a day later and the operator is alerted (K24). */
export const CHANNEL_CHECK_RUN_LIMIT = 6;
/**
 * Why a message was not sent, when the fault is the tenant's stored
 * credentials and no call was made (design note m4-u9, K17): none that
 * are verified, or a stored value the worker cannot read.
 */
export const CREDENTIALS_UNVERIFIED = "credentials-unverified";
export const CREDENTIALS_UNREADABLE = "credentials-unreadable";
/** A tenant may enter credentials or ask for a check this many times in an hour (design note m4-u9, K12; the agent's figure, decisions row 74). The table's check (migration 0024, `channel_check_counts.calls`) holds the same number: a change here needs a migration. */
export const CHANNEL_CHECKS_PER_HOUR = 10;
/** A hint of a token, its last four characters, is kept only for a token at least this long (K14). */
export const TOKEN_HINT_MIN_LENGTH = 40;

/**
 * How many invitations a tenant's owners may write in an hour, and how
 * many of those to one user (design note m4-u10, P9; the agent's
 * figures, decisions row 75). The second keeps inviting again from
 * sending one mailbox twenty emails.
 */
export const USER_INVITES_PER_HOUR = 20;
export const USER_INVITES_TO_ONE_PER_HOUR = 3;

/** An invitation's link works for 7 days (the glossary; US-D10, 1). */
export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** The longest an address may be (RFC 5321, section 4.5.3.1.3). */
export const STAFF_ADDRESS_MAX_BYTES = 254;

// Lower case only, as the users' table keeps an address; otherwise what
// the email package takes for one (its `emailProblem`): letters, digits
// and four marks before the @, a host name with a dot after it. A test in
// the worker, which can see both, holds the two rules together.
const ADDRESS =
  /^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9_+-])?@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?[.])+[a-z]{2,}$/;

/**
 * Whether `text` is an address a user may be stored with and written to.
 * The users' table's own check is the same rule since migration 0026
 * (M4 unit U10, P2), as several constraints; a test of the database
 * holds the two together at their edges.
 */
export function isStaffAddress(text: unknown): text is string {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > STAFF_ADDRESS_MAX_BYTES) {
    return false;
  }
  const at = text.indexOf("@");
  return (
    ADDRESS.test(text) &&
    !text.includes("..") &&
    at <= 64 &&
    text
      .slice(at + 1)
      .split(".")
      .every((label) => label.length <= 63)
  );
}

/** The job that makes a reset's link and emails it. Its payload names the link's row, as an invitation's does. */
export const RESET_EMAIL_JOB = "reset-email";

/** A reset's link works for 1 hour (the glossary; US-D10, 4). */
export const RESET_LIFETIME_MS = 60 * 60 * 1000;

/** The two kinds of link, and how long each works from the moment its hash is stored. */
export const LINK_LIFETIME_MS = {
  invitation: INVITATION_LIFETIME_MS,
  reset: RESET_LIFETIME_MS,
} as const;
export type LinkKind = keyof typeof LINK_LIFETIME_MS;

/**
 * The lockout (US-D1, 3; NFR-S6; the glossary): the fifth wrong password
 * within 15 minutes locks the account for 15 minutes from that failure.
 * The table of migration 0022 keeps at most five times, so `failures`
 * cannot be raised without a migration.
 */
export const LOCKOUT = { failures: 5, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 } as const;

/**
 * A dashboard session (US-D1, 4; the glossary): ended after 60 minutes
 * without use, or 12 hours after it was made. Its last use is written at
 * most once a minute, so it can end up to a minute early.
 */
export const SESSION = {
  idleMs: 60 * 60 * 1000,
  totalMs: 12 * 60 * 60 * 1000,
  touchMs: 60 * 1000,
} as const;

/**
 * What one source may do (ADR 0008, "Limits"; decisions row 69): 20
 * sign-ins in any 15 minutes, 5 requests for a reset in any hour. The
 * table of migration 0022 keeps at most 20 times.
 */
export const SOURCE_LIMITS = {
  "sign-in": { limit: 20, windowMs: 15 * 60 * 1000 },
  "reset-request": { limit: 5, windowMs: 60 * 60 * 1000 },
} as const;
export type SourceLimitKind = keyof typeof SOURCE_LIMITS;

/** Reset emails to one user: 3 in any hour (ADR 0008). */
export const RESET_EMAILS = { limit: 3, windowMs: 60 * 60 * 1000 } as const;

/**
 * The dashboard's origin as `PSA_DASHBOARD_URL` gives it: what a link in
 * an email starts with (the worker), and what a request's `Origin` must
 * equal and what names the session cookie (the API). `undefined` for a
 * value that is not written as an origin: http or https, a plain host, an
 * optional port, nothing after but an optional slash. Nothing that is
 * only read as an address after being put right (a default port written
 * out, a path of dots, a host as a number) is taken.
 */
export function dashboardOrigin(text: string): string | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  const bare =
    (url.protocol === "http:" || url.protocol === "https:") &&
    // Labels of letters, digits and inner hyphens, with dots between; or an IPv6 address in brackets.
    /^([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:.]+\])$/.test(
      url.hostname,
    ) &&
    url.username === "" &&
    url.password === "" &&
    (url.pathname === "/" || url.pathname === "") &&
    url.search === "" &&
    url.hash === "" &&
    (text.toLowerCase() === url.origin || text.toLowerCase() === `${url.origin}/`);
  return bare ? url.origin : undefined;
}

/**
 * A password (ADR 0008; the design note for signing in, P1): at least 12
 * characters when it is set, never more than 1,024 bytes, both counted
 * after it is put in the normal form NFC.
 */
export const PASSWORD = { minCharacters: 12, maxBytes: 1024 } as const;

/**
 * A password as it is hashed or checked: in the normal form NFC, so that
 * one typed on another keyboard in another form is the same password.
 * `undefined` for what is not text, is not well-formed text, or is over
 * the most bytes after that. `setting`: also under the fewest characters.
 */
export function passwordFor(
  text: unknown,
  use: "setting" | "checking",
): { readonly password: string } | { readonly problem: "too-long" | "too-short" | "not-text" } {
  if (typeof text !== "string" || /\p{Cs}/u.test(text)) {
    return { problem: "not-text" };
  }
  const password = text.normalize("NFC");
  if (Buffer.byteLength(password, "utf8") > PASSWORD.maxBytes) {
    return { problem: "too-long" };
  }
  if (use === "setting" && [...password].length < PASSWORD.minCharacters) {
    return { problem: "too-short" };
  }
  return { password };
}
