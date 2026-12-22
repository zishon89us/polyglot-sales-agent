"use client";

// What a page that needs somebody signed in shows when the API did not
// say who is (design note m4-u7, rule R7): the generic sentence and a way
// to ask again. Nothing of a person is shown.

import { useEffect, useRef } from "react";
import { GENERIC } from "../lib/messages.ts";

export function Unknown({
  asks,
  onAgain,
}: {
  /** How many answers this page has had since it was mounted: more than one means this is not its first. */
  readonly asks: number;
  readonly onAgain: () => Promise<void>;
}) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // Not the page's first answer: "Try again" failed again, or a page shown
    // again or told its session was out of date could not learn who is signed
    // in. Whatever had focus is gone, so focus goes to the sentence.
    if (asks > 1) {
      ref.current?.focus();
    }
  }, [asks]);
  return (
    <div data-state="unknown">
      <p ref={ref} tabIndex={-1} className="notice notice-refused" data-kind="refused">
        {GENERIC}
      </p>
      <button type="button" onClick={() => void onAgain()}>
        Try again
      </button>
    </div>
  );
}
