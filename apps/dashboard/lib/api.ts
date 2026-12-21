// Every call the pages make to the API (design note m4-u7, rule R1). Each
// address is written out here and none is built from a value; `fetch` is in
// this file and no other. The calls go to the page's own origin, where the
// dashboard's server forwards them (U6).
//
// A call gives back only what a page may act on: the status, the answer's
// code, the fields a refusal names, and how long to wait. Nothing else of
// an answer's body leaves this file, but for who is signed in.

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
  readonly email: string;
  readonly role: string;
  readonly csrfToken: string;
}

const CSRF_HEADER = "x-csrf-token";

async function call(
  method: "GET" | "POST",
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
  const { email, role } = user as Record<string, unknown>;
  return typeof email === "string" && typeof role === "string"
    ? { email, role, csrfToken }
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

export const acceptInvitation = async (token: string, password: string): Promise<Answer> =>
  (await call("POST", "/api/v1/auth/invitations/accept", { body: { token, password } })).answer;
