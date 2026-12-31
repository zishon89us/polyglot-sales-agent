"use client";

// The page somebody lands on once signed in (design note m4-u7, section
// 4). It says who is signed in, and holds the form for the person's own
// name (m4-u11b): the first screen of the product is not built yet.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { signOut } from "../lib/api.ts";
import { memory } from "../lib/memory.ts";
import { messageFor, SIGN_OUT_UNSURE } from "../lib/messages.ts";
import { NameForm } from "./name-form.tsx";
import { Notice, useNotice } from "./notice.tsx";
import { Unknown } from "./unknown.tsx";
import { UntrustedText } from "./untrusted-text.tsx";
import { useSession } from "./use-session.ts";

export function Home() {
  const router = useRouter();
  const { who, asks, ask, put, ended } = useSession();
  const notice = useNotice();
  const [leaving, setLeaving] = useState(false);

  if (who.state === "asking") {
    return <p data-state="asking">Loading.</p>;
  }
  if (who.state === "unknown") {
    return <Unknown asks={asks} onAgain={ask} />;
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
    // Too many requests, or the service busy: it did not act, and says when to try.
    if (answer.status === 429 || (answer.status === 503 && answer.code === "busy")) {
      notice.show(message);
      return;
    }
    // Anything else, no answer included: the page cannot know whether the API acted.
    notice.show({ text: SIGN_OUT_UNSURE, links: [] });
  };

  return (
    <div data-state="in">
      <Notice shown={notice.shown} noticeRef={notice.ref} />
      <p>
        Signed in as <UntrustedText text={who.session.email} /> (
        <UntrustedText text={who.session.role} />
        ).
      </p>
      <NameForm session={who.session} notice={notice} onSaved={put} again={ask} ended={ended} />
      <p>
        <Link href="/setup">Set up your business</Link>
      </p>
      {/* An owner's page (m4-u18b, W3). The role is as this page last knew it. */}
      {who.session.role === "owner" ? (
        <p>
          <Link href="/users">Users</Link>
        </p>
      ) : null}
      <p>The other screens of the product are not built yet.</p>
      <p>
        <Link href="/password">Change your password</Link>
      </p>
      <button type="button" onClick={() => void leave()} aria-disabled={leaving ? true : undefined}>
        {leaving ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}
