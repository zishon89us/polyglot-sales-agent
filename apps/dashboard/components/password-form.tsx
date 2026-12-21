"use client";

// The form that changes a password (design note m4-u7, section 4). It
// needs somebody signed in, and shows their address as a read-only field
// so that a password manager knows whose password it is saving (R9).

import Link from "next/link";
import { useState } from "react";
import { changePassword } from "../lib/api.ts";
import { DONE, GENERIC, messageFor, PASSWORD_RULE } from "../lib/messages.ts";
import { describedBy, Notice, useNotice } from "./notice.tsx";
import { PasswordField, ShowPassword } from "./password-field.tsx";
import { empty, typed, useForm } from "./use-form.ts";
import { useSession } from "./use-session.ts";

export function PasswordForm() {
  const { who, ask, ended } = useSession();
  const form = useForm();
  const notice = useNotice();
  const [shown, setShown] = useState(false);

  if (who.state === "asking") {
    return <p data-state="asking">Loading.</p>;
  }
  if (who.state === "unknown") {
    return (
      <div data-state="unknown">
        <p className="notice notice-refused" data-kind="refused">
          {GENERIC}
        </p>
        <button type="button" onClick={() => void ask()}>
          Try again
        </button>
      </div>
    );
  }

  const send = async (fields: HTMLFormElement): Promise<void> => {
    setShown(false);
    const answer = await changePassword(
      who.session.csrfToken,
      typed(fields, "current_password"),
      typed(fields, "new_password"),
    );
    // Neither password is kept, whatever the answer (R5).
    empty(fields, ["current_password", "new_password"]);
    if (answer.status === 204) {
      notice.show({ text: DONE.password, links: [] }, "done");
      return;
    }
    if (ended(answer)) {
      return;
    }
    if (answer.status === 403) {
      // R8: the session is not the one this page knew.
      await ask();
    }
    notice.show(messageFor("password", answer, true));
  };

  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)} data-state="in">
      <Notice shown={notice.shown} noticeRef={notice.ref} />
      <div className="field">
        <label htmlFor="field-email">Email address</label>
        <input
          id="field-email"
          name="email"
          type="text"
          autoComplete="username"
          readOnly
          value={who.session.email}
        />
      </div>
      <PasswordField
        name="current_password"
        label="Current password"
        autoComplete="current-password"
        invalid={notice.shown?.message.field === "current_password"}
        describedBy={describedBy(notice.shown, "current_password")}
        shown={shown}
      />
      <PasswordField
        name="new_password"
        label="New password"
        autoComplete="new-password"
        hint={PASSWORD_RULE}
        invalid={notice.shown?.message.field === "new_password"}
        describedBy={describedBy(notice.shown, "new_password", "hint-new_password")}
        shown={shown}
      />
      <ShowPassword shown={shown} onShown={setShown} many />
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? "Saving…" : "Change the password"}
      </button>
      <p>
        <Link href="/">Back</Link>
      </p>
    </form>
  );
}
