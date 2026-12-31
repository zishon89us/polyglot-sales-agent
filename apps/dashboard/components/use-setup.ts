"use client";

// What the setup page has read of the tenant and of its channel (design
// note m4-u18a, rules P2, P4 and P4a). Each is asked for once when the
// component that uses this is mounted, which is only while somebody is
// known to be signed in, and again when the person asks. The two are
// apart: one that fails leaves the other as it is.

import { useCallback, useEffect, useRef, useState } from "react";
import { type Answer, type Channel, readChannel, readTenant, type Tenant } from "../lib/api.ts";
import { type Turns, turns } from "../lib/turns.ts";
import { first } from "./first.tsx";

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
  /** A save's answer takes the tenant's place. A reading still on its way is older, and is dropped (P4a). */
  readonly putTenant: (tenant: Tenant) => void;
  /** Told of an answer met elsewhere on the page, a save's: true if it was the session's end, as for a reading. */
  readonly ended: (answer: Answer) => boolean;
  /** The same for the channel: the answer to an entering or a check is its status. */
  readonly putChannel: (channel: Channel) => void;
  /**
   * T7: asks for the tenant again without taking away what is shown
   * meanwhile, so that a form somebody is typing in stays. What is shown
   * is still the API's last answer (P4); the new one takes its place, and
   * if there is none the part has failed like any other.
   */
  readonly askTenantQuietly: () => Promise<void>;
}

const ASKING = { state: "asking" } as const;

/**
 * One part's reading. An answer to an older question is dropped (P4a),
 * and so is one that comes after the page has gone: leaving takes a turn.
 * `over` is told of every answer that counts and says whether it was the
 * session's end, after which nothing is kept.
 */
function usePart<T>(
  read: () => Promise<{ readonly answer: Answer; readonly value: T | undefined }>,
  over: (answer: Answer) => boolean,
  given?: T | undefined,
): readonly [Part<T>, (quietly?: boolean) => Promise<void>, (value: T) => void] {
  const [part, setPart] = useState<Part<T>>(
    given === undefined ? ASKING : { state: "here", value: given },
  );
  const asked = useRef<Turns | null>(null);
  asked.current ??= turns();
  const ask = useCallback(
    async (quietly?: boolean): Promise<void> => {
      const mine = (asked.current as Turns).take();
      if (quietly !== true) {
        setPart(ASKING);
      }
      const { answer, value } = await read();
      if (!(asked.current as Turns).newest(mine) || over(answer)) {
        return;
      }
      setPart(value === undefined ? { state: "failed" } : { state: "here", value });
    },
    [read, over],
  );
  useEffect(
    () => () => {
      // Gone from the page: an answer still on its way is nobody's.
      (asked.current as Turns).take();
    },
    [],
  );
  const put = useCallback((value: T): void => {
    (asked.current as Turns).take();
    setPart({ state: "here", value });
  }, []);
  return [part, ask, put];
}

/**
 * Asks for both parts when it is first used. `ended` is the session's:
 * it sends the person to the sign-in page for a 401. Once it has said
 * so, neither part is given out again: nothing of the tenant is drawn
 * while the page is being left.
 */
export function useSetup(ended: (answer: Answer) => boolean): SetupParts {
  const latest = useRef(ended);
  useEffect(() => {
    latest.current = ended;
  });
  const [gone, setGone] = useState(false);
  const over = useCallback((answer: Answer): boolean => {
    if (!latest.current(answer)) {
      return false;
    }
    setGone(true);
    return true;
  }, []);
  const [tenant, readTenantAgain, putTenant] = usePart(readTenant, over, first()?.tenant);
  const [channel, readChannelAgain, putChannel] = usePart(readChannel, over, first()?.channel);
  const askTenant = useCallback(() => readTenantAgain(), [readTenantAgain]);
  const askChannel = useCallback(() => readChannelAgain(), [readChannelAgain]);
  const askTenantQuietly = useCallback(() => readTenantAgain(true), [readTenantAgain]);
  const more = { askTenant, askChannel, putTenant, putChannel, askTenantQuietly, ended: over };
  useEffect(() => {
    void readTenantAgain(first()?.tenant !== undefined);
    void readChannelAgain(first()?.channel !== undefined);
  }, [readTenantAgain, readChannelAgain]);
  return gone ? { tenant: ASKING, channel: ASKING, ...more } : { tenant, channel, ...more };
}
