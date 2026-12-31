"use client";

// The users page (design note m4-u18b): the people who can sign in, an
// invitation, a role change, a removal. Every rule about people is the
// API's; this shows its answers in the page's own sentences.
//
// The list can be out of date, and the page acts on people by it. So it
// is read again before any question is asked and after every change (W9,
// W10), and it lives only while an owner is signed in (W4).

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  type Answer,
  changeUserRole,
  inviteUser,
  type Role,
  readUsers,
  removeUser,
  type Session,
  type User,
} from "../lib/api.ts";
import { memory } from "../lib/memory.ts";
import { GENERIC } from "../lib/messages.ts";
import { PAGE_WORDS, STILL_SENDING } from "../lib/setup-messages.ts";
import { type Turns, turns } from "../lib/turns.ts";
import {
  type Change,
  changeRefusal,
  INVITED,
  INVITED_NOW,
  INVITING_AGAIN,
  invitedLine,
  inviteRefusal,
  LIST_CHANGED,
  listRefusal,
  NEW_LINK,
  OWNERS_ONLY,
  type Question,
  questionFor,
  REMOVED,
  ROLE_CHANGED,
  USERS_WORDS,
  type UsersRefusal,
  unchanged,
} from "../lib/users-messages.ts";
import { first } from "./first.tsx";
import { FormNotice, useFormNotice } from "./form-notice.tsx";
import { When } from "./setup.tsx";
import { Unknown } from "./unknown.tsx";
import { UntrustedText } from "./untrusted-text.tsx";
import { empty, typed, useForm } from "./use-form.ts";
import { useSession } from "./use-session.ts";

/** A question open on one row (W9): for the identifier it was drawn for, and what confirming does. */
interface Asked {
  readonly id: string;
  readonly change: Change;
  /** What the row was when the question was drawn: confirming sends only if it still is (W9). */
  readonly status: User["status"];
  readonly role: User["role"];
  readonly question: Question;
  /** Goes up with each question, so that the same one asked again takes focus again. */
  readonly turn: number;
}

/** W14: a button of a row, the one submit of its own form, which says whom it is about to a screen reader. */
function RowButton({
  words,
  email,
  ready,
  focus = 0,
  onPress,
}: {
  readonly words: string;
  readonly email: string;
  readonly ready: boolean;
  /** Above zero, and each time it goes up: the button takes focus ("Cancel" puts focus back on what asked). */
  readonly focus?: number;
  readonly onPress: () => void;
}) {
  const button = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focus > 0) {
      button.current?.focus();
    }
  }, [focus]);
  return (
    <form
      method="post"
      noValidate
      className="row-form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        // First, and on every path: the browser never submits a form itself.
        event.preventDefault();
        onPress();
      }}
    >
      <button type="submit" ref={button} disabled={!ready}>
        {words}
        <span className="unseen">
          {" "}
          <UntrustedText text={email} />
        </span>
      </button>
    </form>
  );
}

/** W9: the question a row shows, with the person's address, the confirming button and "Cancel". */
function QuestionOf({
  asked,
  email,
  ready,
  onConfirm,
  onCancel,
}: {
  readonly asked: Asked;
  readonly email: string;
  readonly ready: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { turn } = asked;
  useEffect(() => {
    if (turn > 0) {
      ref.current?.focus();
    }
  }, [turn]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="notice notice-refused question"
      data-question={asked.change}
    >
      <p>
        <UntrustedText text={email} />
      </p>
      <p>{asked.question.text}</p>
      <RowButton words={asked.question.confirm} email={email} ready={ready} onPress={onConfirm} />
      <button type="button" onClick={onCancel} disabled={!ready}>
        {USERS_WORDS.cancel}
      </button>
    </div>
  );
}

/**
 * W6: the people, as a list, each a group named by its address. `now` is
 * the browser's clock when the list was drawn, or nothing before the
 * script has run, when no invited person's line is shown (W7).
 */
export function People({
  users,
  ownId,
  now,
  ready,
  held = false,
  asked,
  back,
  onPress,
  onConfirm,
  onCancel,
}: {
  readonly users: readonly User[];
  readonly ownId: string;
  readonly now: number | undefined;
  readonly ready: boolean;
  /** A confirmation is on its way: the open question can be neither confirmed again nor cancelled. */
  readonly held?: boolean;
  readonly asked: Asked | undefined;
  /** The question that was cancelled last: its row's button for that change takes focus. */
  readonly back: Pick<Asked, "id" | "change" | "turn"> | undefined;
  readonly onPress: (change: Change, user: User) => void;
  readonly onConfirm: (user: User) => void;
  readonly onCancel: () => void;
}) {
  return (
    <ul className="people">
      {users.map((user, at) => {
        // W2: nothing in the markup comes from the identifier; ids come from the row's place.
        const name = `person-${at + 1}`;
        const line = now === undefined ? undefined : invitedLine(user, now);
        const press = (change: Change) => () => onPress(change, user);
        const focus = (change: Change): number =>
          back !== undefined && back.id === user.id && back.change === change ? back.turn : 0;
        return (
          // The identifier is React's key, which is not markup.
          <li key={user.id} aria-labelledby={name} data-status={user.status} data-role={user.role}>
            <p id={name} className="person">
              {/* The name the person gave, when they have (m4-u11b, N5): an owner sees it with the address. */}
              {user.displayName === null ? null : (
                <>
                  <span data-fact="name">
                    <UntrustedText text={user.displayName} />
                  </span>{" "}
                </>
              )}
              <UntrustedText text={user.email} />
              {user.id === ownId ? ` ${USERS_WORDS.you}` : ""}
            </p>
            <p data-fact="role">{user.role === "owner" ? USERS_WORDS.owner : USERS_WORDS.agent}</p>
            {line === undefined ? null : (
              <p data-fact="invited">
                {INVITED[line]}
                {line === "until" && typeof user.invitationExpiresAt === "string" ? (
                  <>
                    {" "}
                    <When at={user.invitationExpiresAt} />
                  </>
                ) : null}
              </p>
            )}
            {asked?.id === user.id ? (
              <QuestionOf
                asked={asked}
                email={user.email}
                ready={ready && !held}
                onConfirm={() => onConfirm(user)}
                onCancel={onCancel}
              />
            ) : (
              <div className="row-buttons">
                {user.role === "owner" ? (
                  <RowButton
                    words={USERS_WORDS.makeAgent}
                    email={user.email}
                    ready={ready}
                    focus={focus("make-agent")}
                    onPress={press("make-agent")}
                  />
                ) : (
                  <RowButton
                    words={USERS_WORDS.makeOwner}
                    email={user.email}
                    ready={ready}
                    onPress={press("make-owner")}
                  />
                )}
                {user.status === "invited" ? (
                  <>
                    <RowButton
                      words={USERS_WORDS.newLink}
                      email={user.email}
                      ready={ready}
                      onPress={press("new-link")}
                    />
                    <RowButton
                      words={USERS_WORDS.takeBackInvitation}
                      email={user.email}
                      ready={ready}
                      focus={focus("remove")}
                      onPress={press("remove")}
                    />
                  </>
                ) : (
                  <RowButton
                    words={USERS_WORDS.remove}
                    email={user.email}
                    ready={ready}
                    focus={focus("remove")}
                    onPress={press("remove")}
                  />
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// Each address is written out where it is made.
const LINKS: Readonly<Record<string, ReactNode>> = {
  email: <a href="#field-email">{USERS_WORDS.address}</a>,
  role: <a href="#field-role">{USERS_WORDS.role}</a>,
};

/** W8: the invitation's form. What it sends, and what comes of it, is the page's (`onInvite`). */
export function InviteForm({
  refused,
  shown,
  onInvite,
}: {
  readonly refused: Readonly<Record<string, string>>;
  readonly shown: ReturnType<typeof useFormNotice>["shown"];
  readonly onInvite: (form: HTMLFormElement, email: string, role: string) => Promise<void>;
}) {
  const form = useForm();
  const send = (sent: HTMLFormElement): Promise<void> => {
    const role = sent.elements.namedItem("role");
    // As typed: the page does not trim or change an address.
    return onInvite(
      sent,
      typed(sent, "email"),
      role instanceof HTMLSelectElement ? role.value : "",
    );
  };
  const mark = (name: string) => ({
    "aria-invalid": refused[name] === undefined ? undefined : (true as const),
    "aria-describedby": refused[name] === undefined ? undefined : `error-${name}`,
  });
  const email = mark("email");
  const role = mark("role");
  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)} data-form="invite">
      <FormNotice id="invite-notice" shown={shown} links={LINKS} />
      <div className="field">
        <label htmlFor="field-email">{USERS_WORDS.address}</label>
        {/* Not `type="email"`: the page sends what was typed and shows the API's answer (U7's R11). */}
        <input
          id="field-email"
          name="email"
          type="text"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          inputMode="email"
          aria-invalid={email["aria-invalid"]}
          aria-describedby={email["aria-describedby"]}
        />
        {refused["email"] === undefined ? null : (
          <p id="error-email" className="field-error">
            {refused["email"]}
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor="field-role">{USERS_WORDS.role}</label>
        <select
          id="field-role"
          name="role"
          defaultValue="agent"
          aria-invalid={role["aria-invalid"]}
          aria-describedby={role["aria-describedby"]}
        >
          <option value="agent">{USERS_WORDS.agent}</option>
          <option value="owner">{USERS_WORDS.owner}</option>
        </select>
        {refused["role"] === undefined ? null : (
          <p id="error-role" className="field-error">
            {refused["role"]}
          </p>
        )}
      </div>
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? USERS_WORDS.inviting : USERS_WORDS.inviteButton}
      </button>
      <p>{INVITING_AGAIN}</p>
    </form>
  );
}

type List =
  | { readonly state: "asking" }
  | { readonly state: "here"; readonly users: readonly User[]; readonly now: number }
  | { readonly state: "failed" };
/** What a reading came to: the list, a failure, or an answer that no longer counts. */
type Reading =
  | { readonly kind: "here"; readonly users: readonly User[] }
  | { readonly kind: "failed" }
  | { readonly kind: "dropped" };

const ASKING = { state: "asking" } as const;

/** The page for an owner. Mounted only while one is signed in, so what it has read goes when they do (W4). */
function Owner({
  session,
  ownId,
  ended,
  recheck,
  leave,
}: {
  readonly session: Session;
  readonly ownId: string;
  /** Told of an answer: true if it was the session's end, and the person is on their way to the sign-in page. */
  readonly ended: (answer: Answer) => boolean;
  /** Takes this away, and then asks who is signed in (W4, W10). */
  readonly recheck: () => void;
  /** After removing oneself: to the sign-in page, with no word of being signed out (W10). */
  readonly leave: () => void;
}) {
  const [list, setList] = useState<List>(() => {
    const given = first();
    return given?.users === undefined
      ? ASKING
      : { state: "here", users: given.users, now: given.now };
  });
  const [asked, setAsked] = useState<Asked | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({});
  // After a 401 nothing of the list is drawn while the page is being left (W4).
  const [gone, setGone] = useState(false);
  const [ready, setReady] = useState(false);
  const listNotice = useFormNotice();
  const inviteNotice = useFormNotice();
  const [back, setBack] = useState<Pick<Asked, "id" | "change" | "turn"> | undefined>(undefined);
  const questions = useRef(0);
  // W12: one request that changes something at a time, for the whole page.
  const busy = useRef(false);
  const mounted = useRef(true);
  const read = useRef<Turns | null>(null);
  read.current ??= turns();

  // The page's two ways out, as they now are: kept so that what reads the list does not change
  // with them, and the list is read once when this is mounted and not again for a new function.
  const out = useRef({ ended, recheck });
  useEffect(() => {
    out.current = { ended, recheck };
  });

  /** What every answer that was not hoped for may mean for the page itself. True: nothing more is to be done here. */
  const away = useCallback(
    (answer: Answer, refusal: Pick<UsersRefusal, "notAnOwner" | "signedOut">): boolean => {
      if (refusal.signedOut === true) {
        setGone(true);
        return out.current.ended(answer);
      }
      if (refusal.notAnOwner === true) {
        out.current.recheck();
        return true;
      }
      return false;
    },
    [],
  );

  /** W6, W12: reads the list. Quietly: what is shown stays until the new list is in. */
  const readList = useCallback(
    async (quietly: boolean): Promise<Reading> => {
      const mine = (read.current as Turns).take();
      if (!quietly) {
        setList(ASKING);
      }
      const { answer, value } = await readUsers();
      // An answer after the page has gone, or to a reading that is no longer the newest, is dropped.
      if (!mounted.current || !(read.current as Turns).newest(mine)) {
        return { kind: "dropped" };
      }
      // W9: any reading closes an open question; the row it was about may not be what it was.
      setAsked(undefined);
      // And no button drawn anew by it takes the focus a cancelled question once gave back.
      setBack(undefined);
      if (value === undefined) {
        if (away(answer, listRefusal(answer))) {
          return { kind: "dropped" };
        }
        setList({ state: "failed" });
        return { kind: "failed" };
      }
      // W5: the page does not guess which row is the person's own.
      if (!value.some((user) => user.id === ownId)) {
        setList({ state: "failed" });
        return { kind: "failed" };
      }
      // W7: the clock is read when the list is drawn.
      setList({ state: "here", users: value, now: Date.now() });
      return { kind: "here", users: value };
    },
    [away, ownId],
  );

  useEffect(() => {
    mounted.current = true;
    setReady(true);
    void readList(first()?.users !== undefined);
    return () => {
      mounted.current = false;
      // Gone from the page: an answer still on its way is nobody's.
      (read.current as Turns).take();
    };
  }, [readList]);

  const take = (): boolean => {
    if (busy.current) {
      return false;
    }
    busy.current = true;
    return true;
  };

  /** A change to one person, sent, with the page's one lock already taken. */
  const send = async (change: Change, user: User): Promise<void> => {
    {
      const own = user.id === ownId;
      let answer: Answer;
      let worked: boolean;
      let done: string;
      let refusal: (given: Answer) => UsersRefusal = changeRefusal;
      if (change === "remove") {
        const sent = await removeUser(session.csrfToken, user.id);
        answer = sent.answer;
        worked = sent.value === true;
        done = REMOVED;
      } else if (change === "new-link") {
        // W8: inviting again, with the address and the role the list last read has.
        const sent = await inviteUser(session.csrfToken, { email: user.email, role: user.role });
        answer = sent.answer;
        worked = sent.value !== undefined;
        done = NEW_LINK;
        refusal = (given) => inviteRefusal(given, false);
      } else {
        const role: Role = change === "make-owner" ? "owner" : "agent";
        const sent = await changeUserRole(session.csrfToken, user.id, role);
        answer = sent.answer;
        worked = sent.value !== undefined;
        done = ROLE_CHANGED;
      }
      if (!mounted.current) {
        return;
      }
      if (worked && own && change === "remove") {
        // W10: the session has ended, as the question said it would.
        setGone(true);
        leave();
        return;
      }
      if (worked && own && change === "make-agent") {
        // W10: the list is taken away, and the session says what is true now.
        recheck();
        return;
      }
      const told = worked ? undefined : refusal(answer);
      if (told !== undefined && away(answer, told)) {
        return;
      }
      setAsked(undefined);
      listNotice.show(
        told === undefined ? { text: done, kind: "done" } : { text: told.text, kind: "refused" },
      );
      // W10: whatever came of it, the page shows what the API holds.
      await readList(true);
    }
  };

  /** A change that is not asked about: sent at once. */
  const act = async (change: Change, user: User): Promise<void> => {
    if (!take()) {
      listNotice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    // One question is open on the page at a time: a press of any other button closes it.
    setAsked(undefined);
    setBack(undefined);
    try {
      await send(change, user);
    } finally {
      busy.current = false;
    }
  };

  /**
   * W9: a question confirmed. The list is read once more, and the request
   * is sent only if the row is still what the question was drawn for.
   */
  const confirm = async (drawn: Asked): Promise<void> => {
    const { change } = drawn;
    setBack(undefined);
    if (!take()) {
      // Held back: the question stays open until the next reading of the list, which closes it.
      listNotice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    // While this is out the question can be neither confirmed again nor cancelled:
    // what was confirmed is on its way.
    setConfirming(true);
    try {
      const reading = await readList(true);
      if (reading.kind !== "here") {
        return;
      }
      // Against what the question itself was drawn for, not against whatever the page shows now.
      const now = reading.users.find((user) => user.id === drawn.id);
      if (now === undefined || now.status !== drawn.status || now.role !== drawn.role) {
        listNotice.show({ text: LIST_CHANGED, kind: "refused" });
        return;
      }
      await send(change, now);
    } finally {
      busy.current = false;
      if (mounted.current) {
        setConfirming(false);
      }
    }
  };

  /** A press of a row's first buttons (W9). */
  const press = async (change: Change, drawn: User): Promise<void> => {
    if (questionFor(change, drawn, drawn.id === ownId) === undefined) {
      await act(change, drawn);
      return;
    }
    if (!take()) {
      listNotice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    // Only now, with nothing else on its way: a press held back closes nothing.
    setAsked(undefined);
    setBack(undefined);
    try {
      // Nothing is changed yet. The list is read again, and the question is the one true of the row now.
      const reading = await readList(true);
      if (reading.kind !== "here") {
        return;
      }
      const now = reading.users.find((user) => user.id === drawn.id);
      const question =
        now !== undefined && unchanged(drawn, now)
          ? questionFor(change, now, now.id === ownId)
          : undefined;
      if (question === undefined) {
        listNotice.show({ text: LIST_CHANGED, kind: "refused" });
        return;
      }
      questions.current += 1;
      setAsked({
        id: drawn.id,
        change,
        status: drawn.status,
        role: drawn.role,
        question,
        turn: questions.current,
      });
    } finally {
      busy.current = false;
    }
  };

  const cancel = (): void => {
    if (confirming) {
      return;
    }
    // Back to the row's button that asked: it is drawn again in the question's place.
    if (asked !== undefined) {
      questions.current += 1;
      setBack({ id: asked.id, change: asked.change, turn: questions.current });
    }
    setAsked(undefined);
  };

  const invite = async (form: HTMLFormElement, email: string, role: string): Promise<void> => {
    if (!take()) {
      inviteNotice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    setAsked(undefined);
    try {
      const { answer, value } = await inviteUser(session.csrfToken, {
        email,
        // The form has the two roles and no other; anything else is the API's to refuse.
        role: role as Role,
      });
      if (!mounted.current) {
        return;
      }
      if (value !== undefined) {
        empty(form, ["email"]);
        setRefused({});
        inviteNotice.show({ text: INVITED_NOW, kind: "done" });
      } else {
        const told = inviteRefusal(answer, true);
        if (away(answer, told)) {
          return;
        }
        setRefused(told.fields);
        inviteNotice.show({ text: told.text, kind: "refused", fields: Object.keys(told.fields) });
      }
      await readList(true);
    } finally {
      busy.current = false;
    }
  };

  if (gone) {
    return <p data-state="asking">{PAGE_WORDS.loading}</p>;
  }
  return (
    <div data-state="in">
      <section aria-labelledby="people-heading" data-region="people" data-state={list.state}>
        <h2 id="people-heading">{USERS_WORDS.list}</h2>
        <FormNotice id="users-notice" shown={listNotice.shown} />
        {list.state === "asking" ? <p>{PAGE_WORDS.loading}</p> : null}
        {list.state === "failed" ? (
          <div>
            <p className="notice notice-refused" data-kind="refused">
              {GENERIC}
            </p>
            <button type="button" onClick={() => void readList(false)}>
              {PAGE_WORDS.again}
            </button>
          </div>
        ) : null}
        {list.state === "here" ? (
          <>
            <People
              users={list.users}
              ownId={ownId}
              now={list.now}
              ready={ready}
              held={confirming}
              asked={asked}
              back={back}
              onPress={(change, user) => void press(change, user)}
              onConfirm={(user) => {
                if (asked !== undefined && asked.id === user.id) {
                  void confirm(asked);
                }
              }}
              onCancel={cancel}
            />
            <button type="button" onClick={() => void readList(true)}>
              {USERS_WORDS.again}
            </button>
          </>
        ) : null}
      </section>
      {/* W6: no control that changes anything until the list is here. */}
      {list.state === "here" ? (
        <section aria-labelledby="invite-heading" data-region="invite">
          <h2 id="invite-heading">{USERS_WORDS.invite}</h2>
          <InviteForm refused={refused} shown={inviteNotice.shown} onInvite={invite} />
        </section>
      ) : null}
      <p>
        <Link href="/">{PAGE_WORDS.back}</Link>
      </p>
    </div>
  );
}

/** W3: all an agent is shown. It takes focus when it has replaced the page after a change of one's own role. */
function OwnersOnly({
  focus,
  onFocus,
}: {
  readonly focus: boolean;
  /** Told once focus was taken, so that it is taken once and not at a later showing. */
  readonly onFocus: () => void;
}) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (focus) {
      ref.current?.focus();
      onFocus();
    }
  }, [focus, onFocus]);
  return (
    <div data-state="in">
      <p ref={ref} tabIndex={-1} data-owners-only="">
        {OWNERS_ONLY}
      </p>
      <p>
        <Link href="/">{PAGE_WORDS.back}</Link>
      </p>
    </div>
  );
}

export function Users() {
  const router = useRouter();
  const { who, asks, ask, ended } = useSession();
  // W4: once who is signed in is asked again, the owner's part is not on the page until a new
  // answer says who is: not while it is asked, and not if the question ends in a 401 or is
  // overtaken, which leave the session this page had as it was. `stale` is that session.
  const [stale, setStale] = useState<Session | undefined>(undefined);
  const current = who.state === "in" ? who.session : undefined;
  const recheck = useCallback((): void => {
    setStale(current);
    void ask();
  }, [ask, current]);
  const tookFocus = useCallback((): void => setStale(undefined), []);
  const leave = useCallback((): void => {
    memory.forget();
    router.replace("/sign-in");
  }, [router]);

  if (who.state === "asking" || (current !== undefined && current === stale)) {
    return <p data-state="asking">{PAGE_WORDS.loading}</p>;
  }
  if (who.state === "unknown") {
    return <Unknown asks={asks} onAgain={ask} />;
  }
  const { session } = who;
  if (session.role !== "owner") {
    // No route of the users is asked for an agent.
    return <OwnersOnly focus={stale !== undefined} onFocus={tookFocus} />;
  }
  if (session.id === undefined) {
    // W5: without the session's own identifier the page cannot know the person's own row, and shows no list.
    return <Unknown asks={asks} onAgain={ask} />;
  }
  // Another session, or another role, starts the page afresh (W4).
  return (
    <Owner
      key={`${session.csrfToken} ${session.role}`}
      session={session}
      ownId={session.id}
      ended={ended}
      recheck={recheck}
      leave={leave}
    />
  );
}
