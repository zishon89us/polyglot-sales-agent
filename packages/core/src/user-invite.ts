// What an owner sends to invite a person or to change a user's role (M4
// unit U10; design note docs/design/notes/m4-u10-users-of-a-tenant.md,
// P2). Pure: the form of each value and nothing else.

import { isStaffAddress } from "./access.ts";

export const USER_ROLES = ["owner", "agent"] as const;
export type InvitedRole = (typeof USER_ROLES)[number];

export interface UserProblem {
  readonly field: string;
  readonly message: string;
  readonly allowed?: string;
}

type Read<T> =
  | ({ readonly ok: true } & T)
  /** Not a JSON object at all. */
  | { readonly ok: false; readonly malformed: true }
  /** Every problem, each naming its field and never repeating what was given. */
  | { readonly ok: false; readonly problems: readonly UserProblem[] };

function fieldsOf(
  body: unknown,
  allowed: readonly string[],
): { given: Record<string, unknown>; problems: UserProblem[] } | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return undefined;
  }
  const given = body as Record<string, unknown>;
  const problems: UserProblem[] = [];
  if (Object.keys(given).some((key) => !allowed.includes(key))) {
    // The key is the sender's: it is not repeated. Said once, however many there are.
    problems.push({
      field: "body",
      message: "has a key that is not taken",
      allowed: allowed.join(", "),
    });
  }
  return { given, problems };
}

function roleOf(given: Record<string, unknown>, problems: UserProblem[]): InvitedRole {
  const value = Object.hasOwn(given, "role") ? given["role"] : undefined;
  if (value === "owner" || value === "agent") {
    return value;
  }
  problems.push({
    field: "role",
    message: value === undefined ? "is required" : "is not a role",
    allowed: USER_ROLES.join(", "),
  });
  return "agent";
}

/**
 * Reads an invitation: an address and a role, both required, nothing
 * else taken. The address has its ASCII letters put in lower case, as
 * signing in folds what is typed, and is then held to the rule for a
 * user's address. A problem never repeats the address.
 */
export function readUserInvite(body: unknown): Read<{ email: string; role: InvitedRole }> {
  const read = fieldsOf(body, ["email", "role"]);
  if (read === undefined) {
    return { ok: false, malformed: true };
  }
  const { given, problems } = read;
  const typed = Object.hasOwn(given, "email") ? given["email"] : undefined;
  // Only what is ASCII is put in lower case: another script's letter that folds to one of ours is not that letter.
  const email = typeof typed === "string" && /^[!-~]*$/.test(typed) ? typed.toLowerCase() : "";
  if (!isStaffAddress(email)) {
    problems.push({
      field: "email",
      message: typed === undefined ? "is required" : "is not an email address",
    });
  }
  const role = roleOf(given, problems);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, email, role };
}

/** Reads a change of role: the role, required, and nothing else. */
export function readUserRole(body: unknown): Read<{ role: InvitedRole }> {
  const read = fieldsOf(body, ["role"]);
  if (read === undefined) {
    return { ok: false, malformed: true };
  }
  const role = roleOf(read.given, read.problems);
  return read.problems.length > 0 ? { ok: false, problems: read.problems } : { ok: true, role };
}
