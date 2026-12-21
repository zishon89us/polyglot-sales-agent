"use client";

// Who is signed in, for a page that needs somebody to be (design note
// m4-u7, rules R6 to R8). The page asks the API each time it is shown;
// nothing of a person is shown before the API has answered for this
// showing. Anybody not signed in is sent to the sign-in page.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { type Answer, readSession, type Session } from "../lib/api.ts";
import { memory } from "../lib/memory.ts";

export type Who =
  | { readonly state: "asking" }
  | { readonly state: "in"; readonly session: Session }
  /** The API did not say: neither signed in nor not (R7). */
  | { readonly state: "unknown" };

export function useSession(): {
  readonly who: Who;
  /** Asks again. */
  readonly ask: () => Promise<void>;
  /** What to do with a 401 from a call that needed the session: gone, to the sign-in page. */
  readonly ended: (answer: Answer) => boolean;
} {
  const router = useRouter();
  const [who, setWho] = useState<Who>({ state: "asking" });

  const leave = useCallback(
    (because?: "ended") => {
      memory.forget(because);
      memory.moving();
      router.replace("/sign-in");
    },
    [router],
  );

  const ask = useCallback(async (): Promise<void> => {
    const { answer, session } = await readSession();
    if (session !== undefined) {
      memory.keep(session);
      setWho({ state: "in", session });
    } else if (answer.status === 401) {
      // Somebody this page knew to be signed in has been signed out; anybody else just is not.
      leave(memory.session() === undefined ? undefined : "ended");
    } else {
      setWho({ state: "unknown" });
    }
  }, [leave]);

  useEffect(() => {
    void ask();
    // A page shown again from the browser's own keep of it asks again.
    const shownAgain = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        setWho({ state: "asking" });
        void ask();
      }
    };
    window.addEventListener("pageshow", shownAgain);
    return () => window.removeEventListener("pageshow", shownAgain);
  }, [ask]);

  return {
    who,
    ask,
    ended: (answer) => {
      if (answer.status !== 401) {
        return false;
      }
      leave("ended");
      return true;
    },
  };
}
