"use client";

// The page a link in an email opens: a reset, or an invitation (design
// note m4-u7, sections 4 and 5). The token is the address's fragment. It
// is read once, taken out of the address bar as soon as the script runs, held in this
// component's state and sent only in the body of this page's one call.

import Link from "next/link";
import { useEffect, useState } from "react";
import { acceptInvitation, confirmReset } from "../lib/api.ts";
import { DONE, messageFor, NOT_COMPLETE, PASSWORD_RULE, tokenOf } from "../lib/messages.ts";
import { describedBy, Notice, useNotice } from "./notice.tsx";
import { PasswordField, ShowPassword } from "./password-field.tsx";
import { typed, useForm } from "./use-form.ts";

export function LinkForm({ kind }: { readonly kind: "reset" | "invitation" }) {
  const form = useForm();
  const notice = useNotice();
  const [shown, setShown] = useState(false);
  // "waiting": the script has not read the address yet. Then the token, or none.
  const [token, setToken] = useState<string | "waiting" | undefined>("waiting");
  const [done, setDone] = useState(false);
  const [dead, setDead] = useState(false);

  const { clear } = notice;
  useEffect(() => {
    const read = (): void => {
      setToken(tokenOf(window.location.hash));
      // K3: out of the tab's history entry, to a path written out here.
      // The entry's state is the framework's and stays: without it Back
      // changes the address and not the page.
      if (kind === "reset") {
        window.history.replaceState(window.history.state, "", "/reset");
      } else {
        window.history.replaceState(window.history.state, "", "/invitation");
      }
    };
    read();
    // A link opened in a tab that already shows this page changes only the
    // fragment: the page is not loaded again, and must read it all the same.
    const opened = (): void => {
      if (window.location.hash !== "") {
        setDone(false);
        setDead(false);
        clear();
        read();
      }
    };
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, [kind, clear]);

  const send = async (fields: HTMLFormElement): Promise<void> => {
    if (token === undefined || token === "waiting") {
      return;
    }
    setShown(false);
    const password = typed(fields, "password");
    const answer =
      kind === "reset"
        ? await confirmReset(token, password)
        : await acceptInvitation(token, password);
    if (answer.status === 204) {
      setDone(true);
      notice.show({ text: DONE[kind], links: ["sign-in"] }, "done");
      return;
    }
    const message = messageFor(kind, answer);
    if (message.noForm === true) {
      setDead(true);
    }
    notice.show(message);
  };

  if (token === undefined) {
    return (
      <p className="notice notice-refused" data-kind="refused">
        {NOT_COMPLETE}
        {kind === "reset" ? (
          <>
            {" "}
            <Link href="/forgot">Ask for a new link</Link>
          </>
        ) : null}
      </p>
    );
  }
  if (done || dead) {
    return <Notice shown={notice.shown} noticeRef={notice.ref} />;
  }
  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)}>
      <Notice shown={notice.shown} noticeRef={notice.ref} />
      <PasswordField
        name="password"
        label="New password"
        autoComplete="new-password"
        hint={PASSWORD_RULE}
        invalid={notice.shown?.message.field === "password"}
        describedBy={describedBy(notice.shown, "password", "hint-password")}
        shown={shown}
      />
      <ShowPassword shown={shown} onShown={setShown} />
      <button
        type="submit"
        disabled={!form.ready || token === "waiting"}
        aria-disabled={form.sending ? true : undefined}
      >
        {form.sending ? "Saving…" : "Set the password"}
      </button>
    </form>
  );
}
