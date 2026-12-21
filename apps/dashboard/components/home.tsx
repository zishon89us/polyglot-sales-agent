"use client";

// The page somebody lands on once signed in (design note m4-u7, section
// 4). It says who is signed in and nothing else: the first screen of the
// product is not built yet.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { signOut } from "../lib/api.ts";
import { memory } from "../lib/memory.ts";
import { GENERIC, messageFor, STILL_SIGNED_IN } from "../lib/messages.ts";
import { Notice, useNotice } from "./notice.tsx";
import { UntrustedText } from "./untrusted-text.tsx";
import { useSession } from "./use-session.ts";

export function Home() {
  const router = useRouter();
  const { who, ask, ended } = useSession();
  const notice = useNotice();
  const [leaving, setLeaving] = useState(false);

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

  const leave = async (): Promise<void> => {
    if (leaving) {
      return;
    }
    setLeaving(true);
    const answer = await signOut(who.session.csrfToken);
    setLeaving(false);
    if (answer.status === 204) {
      memory.forget();
      memory.moving();
      router.replace("/sign-in");
      return;
    }
    if (ended(answer)) {
      return;
    }
    const message = messageFor("session", answer, true);
    if (answer.status === 403) {
      // R8: the session is not the one this page knew. Show who is signed in now.
      await ask();
      notice.show(message);
      return;
    }
    notice.show({ text: STILL_SIGNED_IN, links: [] });
  };

  return (
    <div data-state="in">
      <Notice shown={notice.shown} noticeRef={notice.ref} />
      <p>
        Signed in as <UntrustedText text={who.session.email} /> (
        <UntrustedText text={who.session.role} />
        ).
      </p>
      <p>The screens of the product are not built yet.</p>
      <p>
        <Link href="/password">Change your password</Link>
      </p>
      <button type="button" onClick={() => void leave()} aria-disabled={leaving ? true : undefined}>
        {leaving ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}
