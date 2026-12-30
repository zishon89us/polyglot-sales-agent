"use client";

// A person's own display name, on the page they land on (design note
// m4-u11b, rules N1, N3 and N4). Somebody with no name is asked for one
// and may leave it; somebody with one can change it. The API decides
// what a name may be: the page sends what was typed and shows the name
// the API stored. A form like every other (m4-u7, R10): its button is
// disabled until this component's own effect has run.

import { type Answer, changeOwnName, type Session } from "../lib/api.ts";
import { messageFor, NAME_ASKED, NAME_RULE, NAME_SAVED, NAME_SHOWN } from "../lib/messages.ts";
import { describedBy, type useNotice } from "./notice.tsx";
import { UntrustedText } from "./untrusted-text.tsx";
import { empty, typed, useForm } from "./use-form.ts";

export function NameForm({
  session,
  notice,
  onSaved,
  again,
  ended,
}: {
  readonly session: Session;
  /** The page's one notice: this form says what happened in it. */
  readonly notice: ReturnType<typeof useNotice>;
  /** The API's answer to a change: the session with the name as it is stored. */
  readonly onSaved: (session: Session) => void;
  /** Asks the API who is signed in, and shows it. */
  readonly again: () => Promise<void>;
  /** What to do with a 401: gone, to the sign-in page. */
  readonly ended: (answer: Answer) => boolean;
}) {
  const form = useForm();

  const send = async (fields: HTMLFormElement): Promise<void> => {
    // As typed: the API tidies a name, and the page shows what it stored.
    const { answer, session: now } = await changeOwnName(
      session.csrfToken,
      typed(fields, "display_name"),
    );
    if (now !== undefined) {
      empty(fields, ["display_name"]);
      onSaved(now);
      notice.show({ text: NAME_SAVED, links: [] }, "done");
      return;
    }
    if (ended(answer)) {
      return;
    }
    // R8: a 403 means the session is not the one this page knew. And with
    // no answer the name may be stored: either way, show what the API holds.
    if (answer.status === 403 || answer.status === 0) {
      await again();
    }
    notice.show(messageFor("name", answer, true));
  };

  return (
    <section aria-labelledby="your-name">
      <h2 id="your-name">Your name</h2>
      {session.displayName === null ? (
        <p data-fact="no-name">{NAME_ASKED}</p>
      ) : (
        <p data-fact="name">
          {NAME_SHOWN} <UntrustedText text={session.displayName} />.
        </p>
      )}
      <form method="post" noValidate onSubmit={form.onSubmit(send)}>
        <div className="field">
          <label htmlFor="field-display_name">
            {session.displayName === null ? "Your name" : "A new name"}
          </label>
          <input
            id="field-display_name"
            name="display_name"
            type="text"
            autoComplete="name"
            aria-invalid={notice.shown?.message.field === "display_name" ? true : undefined}
            aria-describedby={describedBy(notice.shown, "display_name", "hint-display_name")}
          />
          <p id="hint-display_name" className="hint">
            {NAME_RULE}
          </p>
        </div>
        <button
          type="submit"
          disabled={!form.ready}
          aria-disabled={form.sending ? true : undefined}
        >
          {form.sending ? "Saving…" : "Save name"}
        </button>
      </form>
    </section>
  );
}
