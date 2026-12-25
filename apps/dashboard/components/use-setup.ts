"use client";

// What the setup page has read of the tenant and of its channel (design
// note m4-u18a, rules P2, P4 and P4a). Each is asked for once when the
// page knows who is signed in, and again when the person asks. The two
// are apart: one that fails leaves the other as it is.

import { useCallback, useEffect, useRef, useState } from "react";
import { type Answer, type Channel, readChannel, readTenant, type Tenant } from "../lib/api.ts";

/** One part of the page: not answered yet, answered, or not answered as hoped. */
export type Part<T> =
  | { readonly state: "asking" }
  | { readonly state: "here"; readonly value: T }
  /** Any answer but a 200 of the right shape. Nothing older is shown in its place (P4). */
  | { readonly state: "failed" };

export interface SetupParts {
  readonly tenant: Part<Tenant>;
  readonly channel: Part<Channel>;
  readonly askTenant: () => Promise<void>;
  readonly askChannel: () => Promise<void>;
}

/**
 * One part's reading. An answer to an older question is dropped, so that
 * the last asked decides and not the last to answer (P4a). A 401 is the
 * session's end and the caller's `ended` deals with it.
 */
function usePart<T>(
  read: () => Promise<{ readonly answer: Answer; readonly value: T | undefined }>,
  ended: (answer: Answer) => boolean,
): readonly [Part<T>, () => Promise<void>] {
  const [part, setPart] = useState<Part<T>>({ state: "asking" });
  const turn = useRef(0);
  const ask = useCallback(async (): Promise<void> => {
    turn.current += 1;
    const mine = turn.current;
    setPart({ state: "asking" });
    const { answer, value } = await read();
    if (mine !== turn.current || ended(answer)) {
      return;
    }
    setPart(value === undefined ? { state: "failed" } : { state: "here", value });
  }, [read, ended]);
  return [part, ask];
}

/** `signedIn`: nothing is asked for before the page knows somebody is signed in (P2). */
export function useSetup(signedIn: boolean, ended: (answer: Answer) => boolean): SetupParts {
  // Kept the same from one drawing to the next, so that the effect below runs once.
  const over = useRef(ended);
  over.current = ended;
  const isOver = useCallback((answer: Answer) => over.current(answer), []);
  const [tenant, askTenant] = usePart(readTenant, isOver);
  const [channel, askChannel] = usePart(readChannel, isOver);
  useEffect(() => {
    if (signedIn) {
      void askTenant();
      void askChannel();
    }
  }, [signedIn, askTenant, askChannel]);
  return { tenant, channel, askTenant, askChannel };
}
