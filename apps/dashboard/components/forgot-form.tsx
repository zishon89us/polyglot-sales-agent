"use client";

// The form that asks for a reset link (design note m4-u7, section 4). One
// sentence for every address: the page cannot tell an account from none.

import { requestReset } from "../lib/api.ts";
import { DONE, messageFor } from "../lib/messages.ts";
import { describedBy, Notice, useNotice } from "./notice.tsx";
import { typed, useForm } from "./use-form.ts";

export function ForgotForm() {
  const form = useForm();
  const notice = useNotice();

  const send = async (fields: HTMLFormElement): Promise<void> => {
    const answer = await requestReset(typed(fields, "email"));
    if (answer.status === 202) {
      notice.show({ text: DONE.forgot, links: [] }, "done");
      return;
    }
    notice.show(messageFor("forgot", answer));
  };

  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)}>
      <Notice shown={notice.shown} noticeRef={notice.ref} />
      <div className="field">
        <label htmlFor="field-email">Email address</label>
        <input
          id="field-email"
          name="email"
          type="text"
          inputMode="email"
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          aria-invalid={notice.shown?.message.field === "email" ? true : undefined}
          aria-describedby={describedBy(notice.shown, "email")}
        />
      </div>
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? "Sending…" : "Send the link"}
      </button>
    </form>
  );
}
