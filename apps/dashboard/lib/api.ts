// Every call the pages make to the API (design note m4-u7, rule R1). Each
// address is written out here, but for one that is built from a user's
// identifier in `callUser` (design note m4-u18b, rule W2); `fetch` is in
// this file and no other. The calls go to the page's own origin, where the
// dashboard's server forwards them (U6).
//
// A call gives back only what a page may act on: the status, the answer's
// code, the fields a refusal names, and how long to wait. Of an answer's
// body only this leaves the file: who is signed in, and for the setup
// page (design note m4-u18a, P1 and P1a) the tenant, a save's result and
// the channel's status, each after a check of its shape written here. A
// 200 whose body is not the shape expected is no answer: status 0.

/** What a page learns from an answer. A status of 0 is no answer at all. */
export interface Answer {
  readonly status: number;
  readonly code: string | undefined;
  /** The fields a 422 names. */
  readonly fields: readonly string[];
  /** `Retry-After`, in seconds, if the answer carried one. */
  readonly retryAfter: number | undefined;
}

/** Who is signed in, and the token that proves a change comes from this page. */
export interface Session {
  /**
   * The user's own identifier, when the answer carries one that is a
   * UUID in lower case (m4-u18b, W5). Never shown: the users page finds
   * the person's own row by it.
   */
  readonly id?: string;
  readonly email: string;
  readonly role: string;
  /** What the person says they are called; null until they say (m4-u11b). */
  readonly displayName: string | null;
  readonly csrfToken: string;
}

const CSRF_HEADER = "x-csrf-token";
/** m4-u18b, W2: an identifier the pages keep, and put in an address, is of this form and no other. */
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function call(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  options: { readonly body?: unknown; readonly csrfToken?: string } = {},
): Promise<{ readonly answer: Answer; readonly body: unknown }> {
  try {
    const response = await fetch(path, {
      method,
      headers: {
        accept: "application/json",
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        ...(options.csrfToken === undefined ? {} : { [CSRF_HEADER]: options.csrfToken }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      // Never from the browser's cache: an answer is about now.
      cache: "no-store",
    });
    const body: unknown = await response.json().catch(() => undefined);
    const problem =
      typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const errors = Array.isArray(problem["errors"]) ? problem["errors"] : [];
    const seconds = Number(response.headers.get("retry-after") ?? "");
    return {
      answer: {
        status: response.status,
        code: typeof problem["code"] === "string" ? problem["code"] : undefined,
        fields: errors
          .map((error: unknown) =>
            typeof error === "object" && error !== null
              ? (error as Record<string, unknown>)["field"]
              : undefined,
          )
          .filter((field): field is string => typeof field === "string"),
        retryAfter: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
      },
      body,
    };
  } catch {
    return {
      answer: { status: 0, code: undefined, fields: [], retryAfter: undefined },
      body: undefined,
    };
  }
}

/** The session an answer holds, or nothing if it is not in the shape of one. */
function sessionOf(body: unknown): Session | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const { user, csrf_token: csrfToken } = body as Record<string, unknown>;
  if (typeof user !== "object" || user === null || typeof csrfToken !== "string") {
    return undefined;
  }
  const { id, email, role, display_name: name } = user as Record<string, unknown>;
  return typeof email === "string" && typeof role === "string"
    ? {
        ...(typeof id === "string" && USER_ID.test(id) ? { id } : {}),
        email,
        role,
        // Anything that is not text is no name: the page then asks for one.
        displayName: typeof name === "string" ? name : null,
        csrfToken,
      }
    : undefined;
}

export interface SessionAnswer {
  readonly answer: Answer;
  /** Set exactly when the answer is 200 and in the shape of a session. */
  readonly session: Session | undefined;
}

const withSession = async (
  made: Promise<{ readonly answer: Answer; readonly body: unknown }>,
): Promise<SessionAnswer> => {
  const { answer, body } = await made;
  const session = answer.status === 200 ? sessionOf(body) : undefined;
  // A 200 that is not a session is no answer a page can use.
  return answer.status === 200 && session === undefined
    ? { answer: { ...answer, status: 0 }, session }
    : { answer, session };
};

export const signIn = (email: string, password: string): Promise<SessionAnswer> =>
  withSession(call("POST", "/api/v1/auth/sign-in", { body: { email, password } }));

export const readSession = (): Promise<SessionAnswer> =>
  withSession(call("GET", "/api/v1/session"));

/**
 * The signed-in person sets or changes their own name (m4-u11b, N1). The
 * answer is their session with the name as it is stored.
 */
export const changeOwnName = (csrfToken: string, displayName: string): Promise<SessionAnswer> =>
  withSession(
    call("PUT", "/api/v1/session/display-name", {
      csrfToken,
      body: { display_name: displayName },
    }),
  );

export const signOut = async (csrfToken: string): Promise<Answer> =>
  (await call("POST", "/api/v1/auth/sign-out", { csrfToken })).answer;

export const changePassword = async (
  csrfToken: string,
  currentPassword: string,
  newPassword: string,
): Promise<Answer> =>
  (
    await call("POST", "/api/v1/auth/password", {
      csrfToken,
      body: { current_password: currentPassword, new_password: newPassword },
    })
  ).answer;

export const requestReset = async (email: string): Promise<Answer> =>
  (await call("POST", "/api/v1/auth/password-reset/request", { body: { email } })).answer;

export const confirmReset = async (token: string, password: string): Promise<Answer> =>
  (await call("POST", "/api/v1/auth/password-reset/confirm", { body: { token, password } })).answer;

/** An invitation is accepted with the name the person gives (design note m4-u11b, N2). */
export const acceptInvitation = async (
  token: string,
  password: string,
  displayName: string,
): Promise<Answer> =>
  (
    await call("POST", "/api/v1/auth/invitations/accept", {
      body: { token, password, display_name: displayName },
    })
  ).answer;

// ---------------------------------------------------------------------
// The setup page (design note m4-u18a).

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const optional = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

/** One period of the business's hours, as the API answers it. */
export interface HoursPeriod {
  readonly weekday: number;
  readonly opens: string;
  readonly closes: string;
}

/** The settings as the API answers them: one that is not set is left out. */
export interface Settings {
  readonly name: string;
  readonly time_zone: string;
  readonly default_language: string;
  readonly template_languages: readonly string[];
  readonly currency?: string;
  readonly support_contact?: string;
  readonly notification_email?: string;
  readonly business_hours?: readonly HoursPeriod[];
}

function settingsOf(value: unknown): Settings | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    name,
    time_zone,
    default_language,
    template_languages,
    currency,
    support_contact,
    notification_email,
    business_hours,
  } = value;
  const hours =
    business_hours === undefined
      ? undefined
      : Array.isArray(business_hours) &&
          business_hours.every(
            (one) =>
              isRecord(one) &&
              // A weekday is 1 to 7, as the API's rule has it.
              Number.isInteger(one["weekday"]) &&
              (one["weekday"] as number) >= 1 &&
              (one["weekday"] as number) <= 7 &&
              typeof one["opens"] === "string" &&
              typeof one["closes"] === "string",
          )
        ? business_hours.map((one: HoursPeriod) => ({
            weekday: one.weekday,
            opens: one.opens,
            closes: one.closes,
          }))
        : null;
  if (
    typeof name !== "string" ||
    typeof time_zone !== "string" ||
    typeof default_language !== "string" ||
    !strings(template_languages) ||
    !optional(currency) ||
    !optional(support_contact) ||
    !optional(notification_email) ||
    hours === null
  ) {
    return undefined;
  }
  // Only the values checked above are passed on, each under its own name.
  return {
    name,
    time_zone,
    default_language,
    template_languages: [...template_languages],
    ...(currency === undefined ? {} : { currency }),
    ...(support_contact === undefined ? {} : { support_contact }),
    ...(notification_email === undefined ? {} : { notification_email }),
    ...(hours === undefined ? {} : { business_hours: hours }),
  };
}

/** Whether the assistant answers customers, and the codes of what is missing if it does not (P3, P4). */
export interface State {
  readonly answering: boolean;
  readonly missing: readonly string[];
}

function stateOf(value: Record<string, unknown>): State | undefined {
  const { answering, missing } = value;
  return typeof answering === "boolean" && strings(missing)
    ? { answering, missing: [...missing] }
    : undefined;
}

export interface Tenant {
  readonly name: string;
  readonly pack: string;
  readonly state: State;
  readonly settings: Settings;
}

function tenantOf(body: unknown): Tenant | undefined {
  if (!isRecord(body)) {
    return undefined;
  }
  const state = stateOf(body);
  const settings = settingsOf(body["settings"]);
  const { name, pack } = body;
  return state === undefined ||
    settings === undefined ||
    typeof name !== "string" ||
    typeof pack !== "string"
    ? undefined
    : { name, pack, state, settings };
}

export interface Saved {
  readonly settings: Settings;
  /** The codes of the warnings a save came with (P7). */
  readonly warnings: readonly string[];
  readonly state: State;
}

function savedOf(body: unknown): Saved | undefined {
  if (!isRecord(body)) {
    return undefined;
  }
  const state = stateOf(body);
  const settings = settingsOf(body["settings"]);
  const warnings = body["warnings"];
  return state === undefined || settings === undefined || !strings(warnings)
    ? undefined
    : { settings, warnings: [...warnings], state };
}

export const CHECK_RESULTS = ["ok", "rejected", "indeterminate", "unreadable"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

/** The channel's status as the API answers it. Never a token: the API has none to give. */
export type Channel =
  | { readonly connected: false }
  | {
      readonly connected: true;
      readonly phoneNumberId: string;
      readonly businessAccountId: string | null;
      readonly verified: boolean;
      /** The last four characters of a long token, shown on purpose. */
      readonly tokenHint: string | null;
      readonly lastCheckedAt: string | null;
      readonly lastCheckResult: CheckResult | null;
    };

const orNull = (value: unknown): value is string | null =>
  value === null || typeof value === "string";
/** A hint is four characters and no more: a longer text under its name is not shown as one. */
const HINT = /^[!-~]{4}$/;

function channelOf(body: unknown): Channel | undefined {
  if (!isRecord(body) || typeof body["connected"] !== "boolean") {
    return undefined;
  }
  if (!body["connected"]) {
    return { connected: false };
  }
  const {
    phone_number_id: phoneNumberId,
    business_account_id: businessAccountId,
    verified,
    token_hint: tokenHint,
    last_checked_at: lastCheckedAt,
    last_check_result: result,
  } = body;
  if (
    typeof phoneNumberId !== "string" ||
    !orNull(businessAccountId) ||
    typeof verified !== "boolean" ||
    !(tokenHint === null || (typeof tokenHint === "string" && HINT.test(tokenHint))) ||
    // A time the page can format, or none.
    !(
      lastCheckedAt === null ||
      (typeof lastCheckedAt === "string" && !Number.isNaN(Date.parse(lastCheckedAt)))
    ) ||
    !(result === null || (CHECK_RESULTS as readonly unknown[]).includes(result))
  ) {
    return undefined;
  }
  return {
    connected: true,
    phoneNumberId,
    businessAccountId,
    verified,
    tokenHint,
    lastCheckedAt,
    lastCheckResult: result as CheckResult | null,
  };
}

/**
 * P1a: with the status that means it worked (200 unless another is
 * given), the body in its shape or no answer at all; with anything
 * else, the answer and no body.
 */
async function shaped<T>(
  made: Promise<{ readonly answer: Answer; readonly body: unknown }>,
  shape: (body: unknown) => T | undefined,
  worked = 200,
): Promise<{ readonly answer: Answer; readonly value: T | undefined }> {
  const { answer, body } = await made;
  const value = answer.status === worked ? shape(body) : undefined;
  return answer.status === worked && value === undefined
    ? { answer: { ...answer, status: 0 }, value }
    : { answer, value };
}

export const readTenant = () => shaped(call("GET", "/api/v1/tenant"), tenantOf);

/** One `PATCH` with what changed and nothing else (P6). */
export const saveSettings = (csrfToken: string, change: Partial<Settings>) =>
  shaped(call("PATCH", "/api/v1/tenant/settings", { csrfToken, body: change }), savedOf);

export const readChannel = () => shaped(call("GET", "/api/v1/tenant/channel"), channelOf);

/**
 * Enters the number's credentials (section 5 of the note). The token is
 * an argument of this one call and is put in the request's body: this
 * file keeps nothing, and gives back nothing of it.
 */
export const enterCredentials = (
  csrfToken: string,
  entered: {
    readonly phoneNumberId: string;
    readonly businessAccountId: string;
    readonly accessToken: string;
  },
) =>
  shaped(
    call("PUT", "/api/v1/tenant/channel", {
      csrfToken,
      body: {
        phone_number_id: entered.phoneNumberId,
        business_account_id: entered.businessAccountId,
        access_token: entered.accessToken,
      },
    }),
    channelOf,
  );

export const checkChannel = (csrfToken: string) =>
  shaped(call("POST", "/api/v1/tenant/channel/check", { csrfToken }), channelOf);

// The users of a tenant (design note m4-u18b). The four routes are an owner's.

export const ROLES = ["owner", "agent"] as const;
export type Role = (typeof ROLES)[number];

/** One user, as the API lists them (U10's P16). */
export interface User {
  /** Never shown and never put in markup (W2): it goes into an address, through `callUser`, and nowhere else. */
  readonly id: string;
  readonly email: string;
  readonly role: Role;
  readonly status: "invited" | "active";
  /** What the person says they are called; null until they say. Shown as text beside the address. */
  readonly displayName: string | null;
  /** For an invited user: when the link stops working, or null while no link has been made. */
  readonly invitationExpiresAt?: string | null;
}

/** A time as `toISOString` writes it. `Date.parse` alone takes much else, differently by browser. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function userOf(body: unknown): User | undefined {
  if (!isRecord(body)) {
    return undefined;
  }
  const { id, email, role, status, invitation_expires_at: expires, display_name: name } = body;
  const displayName = typeof name === "string" ? name : null;
  if (
    typeof id !== "string" ||
    !USER_ID.test(id) ||
    typeof email !== "string" ||
    !(ROLES as readonly unknown[]).includes(role)
  ) {
    return undefined;
  }
  if (status === "active") {
    return { id, email, role: role as Role, status, displayName };
  }
  // An invited user says when the link runs out, or null: a time written as the API writes one, which can be read.
  if (
    status !== "invited" ||
    !(
      expires === null ||
      (typeof expires === "string" && ISO_TIME.test(expires) && !Number.isNaN(Date.parse(expires)))
    )
  ) {
    return undefined;
  }
  return { id, email, role: role as Role, status, displayName, invitationExpiresAt: expires };
}

/** The list: every user in their shape, each identifier once, or no answer at all. */
function usersOf(body: unknown): readonly User[] | undefined {
  if (!Array.isArray(body)) {
    return undefined;
  }
  const users: User[] = [];
  const seen = new Set<string>();
  for (const one of body) {
    const user = userOf(one);
    if (user === undefined || seen.has(user.id)) {
      return undefined;
    }
    seen.add(user.id);
    users.push(user);
  }
  return users;
}

/** What a call that was not made answers: the same as a request that got no answer. */
const NOT_ASKED = Promise.resolve({
  answer: { status: 0, code: undefined, fields: [], retryAfter: undefined } as Answer,
  body: undefined as unknown,
});

/**
 * W2: the one address this file builds, for the two requests about one
 * user. The check of the identifier and the building of the address are
 * one expression: an identifier of any other form makes no request.
 */
function callUser(
  method: "PATCH" | "DELETE",
  id: string,
  options: { readonly body?: unknown; readonly csrfToken?: string },
): Promise<{ readonly answer: Answer; readonly body: unknown }> {
  return USER_ID.test(id) ? call(method, `/api/v1/users/${id}`, options) : NOT_ASKED;
}

export const readUsers = () => shaped(call("GET", "/api/v1/users"), usersOf);

/** Invites an address, or invites it again (U10's P3, P4): 201 with the user. */
export const inviteUser = (
  csrfToken: string,
  invited: { readonly email: string; readonly role: Role },
) => shaped(call("POST", "/api/v1/users", { csrfToken, body: invited }), userOf, 201);

/** 200 with the user as they now are, who must be the one asked about (W1). */
export const changeUserRole = (csrfToken: string, id: string, role: Role) =>
  shaped(callUser("PATCH", id, { csrfToken, body: { role } }), (body) => {
    const user = userOf(body);
    return user?.id === id ? user : undefined;
  });

/** 204, whose body is not looked at: the value is `true` and says only that it worked. */
export const removeUser = (csrfToken: string, id: string) =>
  shaped(callUser("DELETE", id, { csrfToken }), () => true as const, 204);

// SPIKE (#451): what the server read, in the shapes the pages use.
export interface First {
  readonly now: number;
  readonly session: Session | undefined;
  readonly tenant: Tenant | undefined;
  readonly channel: Channel | undefined;
  readonly users: readonly User[] | undefined;
}
export function firstOf(raw: unknown): First | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const given = raw as Record<string, unknown>;
  return {
    now: typeof given["now"] === "number" ? given["now"] : 0,
    session: sessionOf(given["session"]),
    tenant: given["tenant"] === undefined ? undefined : tenantOf(given["tenant"]),
    channel: given["channel"] === undefined ? undefined : channelOf(given["channel"]),
    users: given["users"] === undefined ? undefined : usersOf(given["users"]),
  };
}
