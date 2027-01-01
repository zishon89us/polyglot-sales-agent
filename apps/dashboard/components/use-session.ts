"use client";

// Who is signed in, for a page that needs somebody to be (design note
// m4-u7, rules R6 to R8). The page asks the API each time it is shown;
// nothing of a person is shown before the API has answered for this
// showing. Anybody not signed in is sent to the sign-in page.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Answer, readSession, type Session } from "../lib/api.ts";
import { dropEarly } from "../lib/early.ts";
import { memory } from "../lib/memory.ts";

export type Who =
  | { readonly state: "asking" }
  | { readonly state: "in"; readonly session: Session }
  /** The API did not say: neither signed in nor not (R7). */
  | { readonly state: "unknown" };

export function useSession(): {
  readonly who: Who;
  /** How many times this showing of the page has asked and been answered. */
  readonly asks: number;
  /** Asks again. */
  readonly ask: () => Promise<void>;
  /** Takes a session the API has just answered a change with: it is who is signed in now. */
  readonly put: (session: Session) => void;
  /** What to do with a 401 from a call that needed the session: gone, to the sign-in page. */
  readonly ended: (answer: Answer) => boolean;
} {
  const router = useRouter();
  const [who, setWho] = useState<Who>({ state: "asking" });

  const leave = useCallback(
    (because?: "ended") => {
      memory.forget(because);
      router.replace("/sign-in");
    },
    [router],
  );

  const [asks, setAsks] = useState(0);
  // The turn of the newest question: an answer to an older one is dropped,
  // so that the last asked decides, not the last to answer.
  const turn = useRef(0);

  const ask = useCallback(async (): Promise<void> => {
    turn.current += 1;
    const mine = turn.current;
    // Shown as asking while the question is out: a second press finds no button.
    setWho((was) => (was.state === "unknown" ? { state: "asking" } : was));
    const { answer, session } = await readSession();
    if (mine !== turn.current) {
      return;
    }
    setAsks((count) => count + 1);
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
        // m4-u18d, Q7: nothing asked for when the document was first read is used now.
        dropEarly();
        setWho({ state: "asking" });
        void ask();
      }
    };
    window.addEventListener("pageshow", shownAgain);
    return () => window.removeEventListener("pageshow", shownAgain);
  }, [ask]);

  const put = useCallback((session: Session): void => {
    // An answer still on its way to an older question is older than this one.
    turn.current += 1;
    // m4-u18d, Q7: who is signed in is now known from a later answer than the document's script asked for.
    dropEarly();
    memory.keep(session);
    setWho({ state: "in", session });
  }, []);

  return {
    who,
    asks,
    ask,
    put,
    ended: (answer) => {
      if (answer.status !== 401) {
        return false;
      }
      leave("ended");
      return true;
    },
  };
}
