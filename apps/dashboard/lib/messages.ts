// What a page shows for an answer (design note m4-u7, rule R2 and section
// 4): one of a fixed list of sentences, chosen by the answer's status, its
// code and the fields a refusal names. Nothing of an answer's own words is
// ever shown.
//
// The figures in the sentences are copies of the API's constants, which
// the dashboard may not import; a test holds each to its constant.

import type { Answer } from "./api.ts";

export type Page = "sign-in" | "session" | "password" | "forgot" | "reset" | "invitation";

export interface Message {
  readonly text: string;
  /** The field of the form the message is about, if it is about one. */
  readonly field?: "email" | "password" | "current_password" | "new_password" | "display_name";
  /** Where the message offers to go, each an address written out where it is shown. */
  readonly links: readonly ("forgot" | "sign-in")[];
  /** A link that cannot be used: the form is taken away. */
  readonly noForm?: true;
}

export const FIGURES = { passwordCharacters: 12, lockMinutes: 15, resetLinkHours: 1 } as const;

export const GENERIC = "The service could not answer. Try again.";
export const BUSY = "The service is busy. Try again in a few seconds.";
export const WRONG_ORIGIN =
  "This page was opened at an address the service does not expect. Open the dashboard at its own address.";
export const OUT_OF_DATE = "This page was out of date. Try again.";
export const SIGNED_OUT = "You were signed out. Sign in again.";
export const SIGN_OUT_UNSURE = "Signing out may not have worked. Try again.";
export const TOO_MANY = "Too many requests. Try again in a minute.";
/** Under the name's field from the start (design note m4-u11b, section 3). */
export const NAME_RULE =
  "What your colleagues here will see. Customers never see it. Up to 60 characters.";
/** For a name the API refuses. It never repeats what was typed. */
export const NAME_REFUSED =
  'Enter a name of up to 60 characters with at least one letter. It cannot contain "@", unusual symbols or hidden characters, and cannot be a word this page uses for people, such as "you".';

/** On the home page, for somebody with no name yet (design note m4-u11b, N4). */
export const NAME_ASKED =
  'You have not given a name yet. Until you do, your colleagues here see you as "another user".';
/** After a name is saved. */
export const NAME_SAVED = "Your name is saved.";
/** Past five changes in 24 hours (N3). */
export const NAME_TOO_OFTEN = "You have changed your name five times in 24 hours. Try again later.";

export const PASSWORD_RULE = `At least ${FIGURES.passwordCharacters} characters.`;
export const NOT_COMPLETE = "This link is not complete. Open it again from the email.";
export const NO_SCRIPT =
  "This page needs JavaScript. Turn it on in your browser and load the page again.";

export const DONE = {
  password: "Your password is changed. Any other device that was signed in has been signed out.",
  forgot: `If an account has this address, an email with a link is on its way. The link works for ${FIGURES.resetLinkHours === 1 ? "one hour" : `${FIGURES.resetLinkHours} hours`}.`,
  reset: "Your password is set. Every device that was signed in has been signed out.",
  invitation: "Your password is set.",
} as const;

const PASSWORD_REFUSED = `A password is at least ${FIGURES.passwordCharacters} characters, and not extremely long.`;

const none = (text: string): Message => ({ text, links: [] });

/** "in N minutes", from `Retry-After`, rounded up; "later" without one. */
export function wait(answer: Answer): string {
  if (answer.retryAfter === undefined) {
    return "later";
  }
  const minutes = Math.ceil(answer.retryAfter / 60);
  return minutes === 1 ? "in 1 minute" : `in ${minutes} minutes`;
}

/**
 * The message for an answer that is not the page's success. `sendsToken`:
 * whether the call carried the forgery token, which decides what a 403
 * means (R8).
 */
export function messageFor(page: Page, answer: Answer, sendsToken = false): Message {
  const { status, code, fields } = answer;
  if (status === 403 && code === "csrf-failed") {
    return none(sendsToken ? OUT_OF_DATE : WRONG_ORIGIN);
  }
  if (status === 503 && code === "busy") {
    return none(BUSY);
  }
  if (page === "sign-in") {
    if (status === 401 && code === "sign-in-failed") {
      return {
        text: `The email address or the password is not right, or there have been too many wrong attempts. If you are sure of both, wait ${FIGURES.lockMinutes} minutes, or reset your password.`,
        links: ["forgot"],
      };
    }
    if (status === 422) {
      return fields.includes("email")
        ? {
            text: "That is not an email address the service knows how to read.",
            field: "email",
            links: [],
          }
        : none("Enter your email address and your password.");
    }
    if (status === 429) {
      return none(`Too many attempts from this network. Try again ${wait(answer)}.`);
    }
  }
  if (page === "session" && status === 429) {
    return none(TOO_MANY);
  }
  if (page === "password") {
    if (status === 422 && fields.includes("current_password")) {
      return {
        text: "The current password is not right, or there have been too many wrong attempts. You can also reset your password.",
        field: "current_password",
        links: ["forgot"],
      };
    }
    if (status === 422 && fields.includes("new_password")) {
      return { text: PASSWORD_REFUSED, field: "new_password", links: [] };
    }
    if (status === 429) {
      return none(TOO_MANY);
    }
  }
  if (page === "forgot") {
    if (status === 422) {
      return { text: "Enter an email address.", field: "email", links: [] };
    }
    if (status === 429) {
      return none(`Too many requests from this network. Try again ${wait(answer)}.`);
    }
  }
  if (page === "reset" || page === "invitation") {
    if (status === 410 && code === "link-invalid") {
      return {
        // An invitation has one more reason (design note m4-u10, P1): one address signs in to one business.
        text:
          page === "invitation"
            ? "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one; or this email address already has an account here with another business. If you have just set a password here, sign in. Otherwise ask whoever invited you for a new one."
            : "This link can no longer be used. It may have been used already, be too old, or have been replaced by a newer one. If you have just set a password here, sign in.",
        links: page === "reset" ? ["sign-in", "forgot"] : ["sign-in"],
        noForm: true,
      };
    }
    if (status === 422 && fields.includes("token")) {
      return { text: NOT_COMPLETE, links: [], noForm: true };
    }
    if (status === 422 && fields.includes("display_name")) {
      return { text: NAME_REFUSED, field: "display_name", links: [] };
    }
    if (status === 422) {
      return { text: PASSWORD_REFUSED, field: "password", links: [] };
    }
  }
  return none(GENERIC);
}

/** K2: the token of a link, if the fragment is exactly one. */
export function tokenOf(fragment: string): string | undefined {
  const text = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  return /^[A-Za-z0-9_-]{43}$/.test(text) ? text : undefined;
}
