"use client";

// A sentence for an answer, and where focus goes when it appears (design
// note m4-u7, section 6). A message about a field puts focus on the field,
// which is described by the message; any other message is itself focused.
// Focus is what makes a screen reader say it, once. One case has no move
// of focus to rely on: the message names the field the person is already
// in (they typed and pressed Enter). Only then is the message an alert.

import Link from "next/link";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Message } from "../lib/messages.ts";

export interface Shown {
  readonly message: Message;
  readonly kind: "refused" | "done";
  /** Goes up each time a message is shown, the same one again included. */
  readonly turn: number;
  /** The field it names had focus already when it was shown. */
  readonly alert: boolean;
}

export const NOTICE_ID = "notice";
export const fieldId = (field: string): string => `field-${field}`;

/** Holds the message a form shows, and moves focus when one is shown. */
export function useNotice(): {
  readonly shown: Shown | undefined;
  readonly ref: RefObject<HTMLParagraphElement | null>;
  readonly show: (message: Message, kind?: Shown["kind"]) => void;
  readonly clear: () => void;
} {
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const turn = useRef(0);
  const ref = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (shown === undefined) {
      return;
    }
    const field =
      shown.message.field === undefined
        ? null
        : document.getElementById(fieldId(shown.message.field));
    (field ?? ref.current)?.focus();
  }, [shown]);
  const show = useCallback((message: Message, kind: Shown["kind"] = "refused") => {
    turn.current += 1;
    const alert =
      message.field !== undefined && document.activeElement?.id === fieldId(message.field);
    setShown({ message, kind, turn: turn.current, alert });
  }, []);
  const clear = useCallback(() => setShown(undefined), []);
  return { shown, ref, show, clear };
}

export function Notice({
  shown,
  noticeRef,
}: {
  readonly shown: Shown | undefined;
  readonly noticeRef: RefObject<HTMLParagraphElement | null>;
}) {
  if (shown === undefined) {
    return null;
  }
  const { message, kind } = shown;
  return (
    <p
      id={NOTICE_ID}
      ref={noticeRef}
      tabIndex={-1}
      role={shown.alert ? "alert" : undefined}
      className={kind === "done" ? "notice notice-done" : "notice notice-refused"}
      data-kind={kind}
    >
      {message.text}
      {message.links.includes("sign-in") ? (
        <>
          {" "}
          <Link href="/sign-in">Sign in</Link>
        </>
      ) : null}
      {message.links.includes("forgot") ? (
        <>
          {" "}
          <Link href="/forgot">Reset your password</Link>
        </>
      ) : null}
    </p>
  );
}

/** What a field that a message names says of itself. */
export function describedBy(
  shown: Shown | undefined,
  field: string,
  hint?: string,
): string | undefined {
  const ids = [
    ...(hint === undefined ? [] : [hint]),
    ...(shown?.message.field === field ? [NOTICE_ID] : []),
  ];
  return ids.length === 0 ? undefined : ids.join(" ");
}
