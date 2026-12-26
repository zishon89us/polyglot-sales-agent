// What the users page says (design note m4-u18b, section 4): each
// sentence is one of a fixed list, chosen by a status, a code, the field
// a refusal names, and which request was answered. Nothing of an
// answer's own words is shown, and no sentence is built from a value an
// answer gave, but for the minutes of a wait, which are a number worked
// out from `Retry-After`.

import type { Answer, User } from "./api.ts";
import { BUSY, GENERIC, OUT_OF_DATE, SIGNED_OUT, TOO_MANY, wait } from "./messages.ts";

/** W3: all an agent is shown of this page. */
export const OWNERS_ONLY = "Only an owner can see and change the users.";
const OWNERS_CHANGE = "Only an owner can change the users.";

/** The page's own words that are not an answer's sentence. */
export const USERS_WORDS = {
  page: "Users",
  list: "People who can sign in",
  invite: "Invite somebody",
  again: "Read the list again",
  you: "(you)",
  owner: "Owner",
  agent: "Agent",
  address: "Email address",
  role: "Role",
  inviteButton: "Invite",
  inviting: "Inviting…",
  makeOwner: "Make owner",
  makeAgent: "Make agent",
  remove: "Remove",
  takeBackInvitation: "Take back invitation",
  newLink: "Send a new link",
  cancel: "Cancel",
} as const;

/** Said under "Invite", always (W8; U10's P4). */
export const INVITING_AGAIN =
  "Inviting an address again sends a new link, stops the old one, and gives the role chosen here.";

/** W7: an invited person's line. `until` is followed by the time, which the page writes. */
export const INVITED = {
  unsent: "Invited. No link has been emailed so far. If this stays, send a new link.",
  until: "Invited. The link lasts until",
  expired: "Invited. The link has run out. Send a new one.",
} as const;

/**
 * W7: which line an invited person gets, by the browser's clock. The
 * API decides whether a link works; this only says what it looks like.
 */
export function invitedLine(user: User, now: number): keyof typeof INVITED | undefined {
  if (user.status !== "invited") {
    return undefined;
  }
  if (user.invitationExpiresAt === null || user.invitationExpiresAt === undefined) {
    return "unsent";
  }
  return Date.parse(user.invitationExpiresAt) > now ? "until" : "expired";
}

/** W9: the changes that are asked about first, and the two that are not. */
export type Change = "remove" | "make-agent" | "make-owner" | "new-link";

export interface Question {
  readonly text: string;
  /** The confirming button, named for what it does. */
  readonly confirm: string;
}

const QUESTIONS = {
  removeOther: {
    text: "Remove this person? They are signed out at once and can no longer sign in. This cannot be undone here: to bring them back you invite them again.",
    confirm: "Remove",
  },
  removeSelf: {
    text: "Remove yourself? You are signed out at once and can no longer sign in. Another owner would have to invite you again.",
    confirm: "Remove me",
  },
  takeBack: {
    text: "Take back this invitation? The link stops working.",
    confirm: "Take back",
  },
  demoteOther: {
    text: "Make this owner an agent? They can then no longer change settings or users.",
    confirm: "Make agent",
  },
  demoteSelf: {
    text: "Make yourself an agent? You can then no longer change settings or users, and this page closes for you.",
    confirm: "Make me an agent",
  },
} as const satisfies Record<string, Question>;

/**
 * W9: the question for a change to a row as the list now has it, or
 * nothing when that change is not asked about. `own`: the row is the
 * person's own.
 */
export function questionFor(change: Change, user: User, own: boolean): Question | undefined {
  if (change === "remove") {
    if (user.status === "invited") {
      return QUESTIONS.takeBack;
    }
    return own ? QUESTIONS.removeSelf : QUESTIONS.removeOther;
  }
  if (change === "make-agent" && user.role === "owner") {
    return own ? QUESTIONS.demoteSelf : QUESTIONS.demoteOther;
  }
  return undefined;
}

/**
 * W9: whether a row, read again, is still what the pressed button was
 * drawn for: the same status and the same role. A row that is gone is
 * `undefined` and never is.
 */
export function unchanged(drawn: User, now: User | undefined): boolean {
  return now !== undefined && now.status === drawn.status && now.role === drawn.role;
}

/** Said in the list's notice when a row changed before a question (W9). */
export const LIST_CHANGED = "The list has changed. Look again.";

export const INVITED_NOW =
  "Invited. An email with a link is on its way. The link works once and lasts 7 days.";
export const NEW_LINK = "A new link is on its way. The old one no longer works.";
export const ROLE_CHANGED = "The role was changed.";
/** One sentence for a person and for an invitation: the page cannot know which the API met. */
export const REMOVED =
  "Removed. They can no longer sign in here, and any link sent to them has stopped working.";

const ALREADY_USER = "That address already belongs to a user here.";
const LAST_OWNER =
  "This is the only owner who can sign in. First make another person an owner who can sign in, or invite one and wait until they have accepted.";
const NO_LONGER = "That person is no longer a user here.";
/** The fields of the invitation form, by the API's names. */
export const INVITE_REFUSED: Readonly<Record<string, string>> = {
  email: "That does not look like an email address.",
  role: "Choose owner or agent.",
};

export interface UsersRefusal {
  readonly text: string;
  /** The sentence shown at each field named, by the field's name. Only an invitation typed into the form has fields. */
  readonly fields: Readonly<Record<string, string>>;
  /** The answer says the person is no longer an owner; the page takes the list away and asks who is signed in. */
  readonly notAnOwner?: true;
  /** The session has ended. */
  readonly signedOut?: true;
}

const only = (text: string): UsersRefusal => ({ text, fields: {} });

/** What every request of the page shares. */
function shared(answer: Answer): UsersRefusal | undefined {
  const { status, code } = answer;
  if (status === 401) {
    return { text: SIGNED_OUT, fields: {}, signedOut: true };
  }
  if (status === 403 && code === "csrf-failed") {
    return only(OUT_OF_DATE);
  }
  if (status === 403 && code === "forbidden-role") {
    return { text: OWNERS_CHANGE, fields: {}, notAnOwner: true };
  }
  if (status === 503 && code === "busy") {
    return only(BUSY);
  }
  return undefined;
}

/**
 * An invitation that was not answered 201 (W11). `typed`: it came from
 * the form, whose fields a 422 can be shown at; "Send a new link" has
 * none, and its 422 is the generic sentence.
 */
export function inviteRefusal(answer: Answer, typed: boolean): UsersRefusal {
  const common = shared(answer);
  if (common !== undefined) {
    return common;
  }
  if (answer.status === 409 && answer.code === "already-user") {
    return only(ALREADY_USER);
  }
  if (answer.status === 429) {
    // Three limits answer alike: for the tenant, for one person, and the session's requests.
    return only(`Too many invitations or requests. Try again ${wait(answer)}.`);
  }
  if (answer.status === 422 && typed) {
    const fields: Record<string, string> = {};
    for (const field of answer.fields) {
      if (Object.hasOwn(INVITE_REFUSED, field)) {
        fields[field] = INVITE_REFUSED[field] as string;
      }
    }
    const named = Object.keys(fields);
    // One field named: its sentence is the notice's too. Two: the first, with both marked.
    return named.length === 0
      ? only(GENERIC)
      : { text: fields[named[0] as string] as string, fields };
  }
  return only(GENERIC);
}

/** A role change or a removal that was not answered as hoped (W11). */
export function changeRefusal(answer: Answer): UsersRefusal {
  const common = shared(answer);
  if (common !== undefined) {
    return common;
  }
  if (answer.status === 409 && answer.code === "last-owner") {
    return only(LAST_OWNER);
  }
  if (answer.status === 404) {
    return only(NO_LONGER);
  }
  if (answer.status === 429) {
    return only(TOO_MANY);
  }
  return only(GENERIC);
}

/** The list that was not answered 200: nothing but where to go is told from it. */
export function listRefusal(answer: Answer): Pick<UsersRefusal, "notAnOwner" | "signedOut"> {
  const common = shared(answer);
  return {
    ...(common?.notAnOwner === true ? { notAnOwner: true as const } : {}),
    ...(common?.signedOut === true ? { signedOut: true as const } : {}),
  };
}
