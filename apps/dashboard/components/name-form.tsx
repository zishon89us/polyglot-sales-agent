"use client";

// A person's own display name, on the page they land on (design note
// m4-u11b, rules N1, N3 and N4). Somebody with no name is asked for one
// and may leave it; somebody with one can change it. The API decides
// what a name may be: the page sends what was typed and shows the name
// the API stored.

import { useState } from "react";
import { type Answer, changeOwnName, type Session } from "../lib/api.ts";
import {
  messageFor,
  NAME_ASKED,
  NAME_REFUSED,
  NAME_RULE,
  NAME_SAVED,
  NAME_TOO_OFTEN,
} from "../lib/messages.ts";
import { describedBy, type useNotice } from "./notice.tsx";
import { UntrustedText } from "./untrusted-text.tsx";

export function NameForm({
  session,
  notice,
  onSaved,
  ended,
}: {
  readonly session: Session;
  /** The page's one notice: this form says what happened in it. */
  readonly notice: ReturnType<typeof useNotice>;
  /** The name was stored: the page asks who is signed in again, and shows it. */
  readonly onSaved: () => Promise<void>;
  /** What to do with a 401: gone, to the sign-in page. */
  readonly ended: (answer: Answer) => boolean;
}) {
  const [saving, setSaving] = useState(false);

  const save = async (form: HTMLFormElement): Promise<void> => {
    if (saving) {
      return;
    }
    const typed = new FormData(form).get("display_name");
    setSaving(true);
    const { answer, session: now } = await changeOwnName(
      session.csrfToken,
      typeof typed === "string" ? typed : "",
    );
    if (now !== undefined) {
      form.reset();
      await onSaved();
      setSaving(false);
      notice.show({ text: NAME_SAVED, links: [] }, "done");
      return;
    }
    setSaving(false);
    if (ended(answer)) {
      return;
    }
    if (answer.status === 422) {
      notice.show({ text: NAME_REFUSED, field: "display_name", links: [] });
      return;
    }
    if (answer.status === 429 && answer.code === "rate-limited") {
      notice.show({ text: NAME_TOO_OFTEN, links: [] });
      return;
    }
    // The service busy, a session that is not this page's, or no answer.
    notice.show(messageFor("session", answer, true));
  };

  return (
    <section aria-labelledby="your-name">
      <h2 id="your-name">Your name</h2>
      {session.displayName === null ? (
        <p data-fact="no-name">{NAME_ASKED}</p>
      ) : (
        <p data-fact="name">
          Your colleagues here see you as <UntrustedText text={session.displayName} />.
        </p>
      )}
      <form
        method="post"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save(event.currentTarget);
        }}
      >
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
        <button type="submit" aria-disabled={saving ? true : undefined}>
          {saving ? "Saving…" : "Save name"}
        </button>
      </form>
    </section>
  );
}
