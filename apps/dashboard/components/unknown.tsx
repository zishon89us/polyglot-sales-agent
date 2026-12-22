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
  /** How many answers this showing of the page has had: more than one means "Try again" failed again. */
  readonly asks: number;
  readonly onAgain: () => Promise<void>;
}) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // After "Try again" the button was gone while the question was out, and
    // focus with it: it goes to the sentence, which says it failed again.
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
