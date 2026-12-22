// What an owner enters to connect the business's number (M4 unit U9;
// design note docs/design/notes/m4-u9-channel-credentials.md, K5). Pure:
// the form of each value and nothing else. Whether the channel accepts
// them is the channel's to say.

export interface EnteredCredentials {
  readonly phoneNumberId: string;
  readonly businessAccountId: string;
  /** Never logged, never repeated in a problem. */
  readonly accessToken: string;
}

export interface CredentialProblem {
  readonly field: string;
  readonly message: string;
  readonly allowed?: string;
}

export type CredentialsRead =
  | { readonly ok: true; readonly credentials: EnteredCredentials }
  /** Not a JSON object at all. */
  | { readonly ok: false; readonly malformed: true }
  /** Every problem, each naming its field and never repeating what was given. */
  | { readonly ok: false; readonly problems: readonly CredentialProblem[] };

/** The channel's identifier for a number or for a business account: 5 to 20 digits. */
export const CHANNEL_IDENTIFIER = /^[0-9]{5,20}$/;
/** An access token as entered: 20 to 4,096 characters of printable ASCII, no space. */
export const CHANNEL_TOKEN = /^[!-~]{20,4096}$/;

export const CREDENTIAL_FIELDS = [
  "phone_number_id",
  "business_account_id",
  "access_token",
] as const;

/**
 * Reads the three values from a request's body. All three are required
 * and nothing else is taken; with any problem nothing is to be checked or
 * stored. A problem names its field and its form, never the value: a
 * token that is refused for its form is still a token.
 */
export function readChannelCredentials(body: unknown): CredentialsRead {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, malformed: true };
  }
  const given = body as Record<string, unknown>;
  const problems: CredentialProblem[] = [];
  if (Object.keys(given).some((key) => !(CREDENTIAL_FIELDS as readonly string[]).includes(key))) {
    // The key is the sender's: it is not repeated. Said once, however many there are.
    problems.push({
      field: "credentials",
      message: "has a key that is not one of the three",
      allowed: CREDENTIAL_FIELDS.join(", "),
    });
  }
  const read = (field: (typeof CREDENTIAL_FIELDS)[number], form: RegExp, allowed: string) => {
    const value = Object.hasOwn(given, field) ? given[field] : undefined;
    if (typeof value === "string" && form.test(value)) {
      return value;
    }
    problems.push({
      field,
      message: value === undefined ? "is required" : "is not of the form it must have",
      allowed,
    });
    return "";
  };
  const phoneNumberId = read("phone_number_id", CHANNEL_IDENTIFIER, "5 to 20 digits");
  const businessAccountId = read("business_account_id", CHANNEL_IDENTIFIER, "5 to 20 digits");
  const accessToken = read(
    "access_token",
    CHANNEL_TOKEN,
    "20 to 4096 characters of printable ASCII without spaces",
  );
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, credentials: { phoneNumberId, businessAccountId, accessToken } };
}
