// The business's own people (M4): what an address of theirs may be, how
// long a link to them lasts, and the name of the job that sends an
// invitation. Pure rules; the tables are the database package's and the
// sending is the worker's.

/** The job that makes an invitation's link and emails it (ADR 0015). Its payload names the link's row. */
export const INVITATION_EMAIL_JOB = "invitation-email";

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
 * Narrower than the users' table's own check (migration 0021), which a
 * later migration brings into line (M4 unit U10): an address that passes
 * the table and not this could be stored and never be written to.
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
