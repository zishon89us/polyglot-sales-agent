"use client";

// The sign-in page's form (design note m4-u7, section 4).

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { signIn } from "../lib/api.ts";
import { memory } from "../lib/memory.ts";
import { messageFor, SIGNED_OUT } from "../lib/messages.ts";
import { describedBy, Notice, useNotice } from "./notice.tsx";
import { PasswordField, ShowPassword } from "./password-field.tsx";
import { empty, typed, useForm } from "./use-form.ts";

export function SignInForm() {
  const router = useRouter();
  const form = useForm();
  const notice = useNotice();
  const [shown, setShown] = useState(false);
  const { show } = notice;
  useEffect(() => {
    // Sent here because a session ended (R7): said from memory, never from the address.
    if (memory.takeSignedOut()) {
      show({ text: SIGNED_OUT, links: [] });
    }
  }, [show]);

  const send = async (fields: HTMLFormElement): Promise<void> => {
    // R12: the field is a password field again before anything is sent.
    flushSync(() => setShown(false));
    const { answer, session } = await signIn(typed(fields, "email"), typed(fields, "password"));
    if (session !== undefined) {
      memory.keep(session);
      router.replace("/");
      return;
    }
    // The password is not kept after a refusal; the address is (R5).
    empty(fields, ["password"]);
    notice.show(messageFor("sign-in", answer));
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
      <PasswordField
        name="password"
        label="Password"
        autoComplete="current-password"
        invalid={false}
        shown={shown}
      />
      <ShowPassword shown={shown} onShown={setShown} />
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
