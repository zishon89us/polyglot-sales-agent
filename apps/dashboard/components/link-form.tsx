"use client";

// The page a link in an email opens: a reset, or an invitation (design
// note m4-u7, sections 4 and 5). The token is the address's fragment. It
// is read once, taken out of the address bar as soon as the script runs,
// held in a variable of this component, sent only in the body of this
// page's one call, and let go once it has been spent.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { acceptInvitation, confirmReset } from "../lib/api.ts";
import {
  DONE,
  messageFor,
  NAME_RULE,
  NOT_COMPLETE,
  PASSWORD_RULE,
  tokenOf,
} from "../lib/messages.ts";
import { describedBy, Notice, useNotice } from "./notice.tsx";
import { PasswordField, ShowPassword } from "./password-field.tsx";
import { typed, useForm } from "./use-form.ts";

export function LinkForm({ kind }: { readonly kind: "reset" | "invitation" }) {
  const form = useForm();
  const notice = useNotice();
  const [shown, setShown] = useState(false);
  // "waiting": the script has not read the address yet. Then whether it held a token.
  const [link, setLink] = useState<"waiting" | "held" | "none">("waiting");
  const token = useRef<string | undefined>(undefined);
  const [done, setDone] = useState(false);
  const [dead, setDead] = useState(false);

  const { clear } = notice;
  useEffect(() => {
    const read = (): void => {
      token.current = tokenOf(window.location.hash);
      setLink(token.current === undefined ? "none" : "held");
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
    const held = token.current;
    if (held === undefined) {
      return;
    }
    // R12: the field is a password field again before anything is sent.
    flushSync(() => setShown(false));
    const password = typed(fields, "password");
    const answer =
      kind === "reset"
        ? await confirmReset(held, password)
        : // The API decides what a name may be; the page sends what was typed.
          await acceptInvitation(held, password, typed(fields, "display_name"));
    if (answer.status === 204) {
      // Spent: nothing of it is kept.
      token.current = undefined;
      setDone(true);
      notice.show({ text: DONE[kind], links: ["sign-in"] }, "done");
      return;
    }
    const message = messageFor(kind, answer);
    if (message.noForm === true) {
      token.current = undefined;
      setDead(true);
    }
    notice.show(message);
  };

  if (link === "none") {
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
      {kind === "invitation" ? (
        <div className="field">
          <label htmlFor="field-display_name">Your name</label>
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
      ) : null}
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
        disabled={!form.ready || link === "waiting"}
        aria-disabled={form.sending ? true : undefined}
      >
        {form.sending ? "Saving…" : "Set the password"}
      </button>
    </form>
  );
}
