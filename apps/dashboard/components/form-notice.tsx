"use client";

// The notice of one of the setup page's forms (design note m4-u18a, P6;
// section 6): a sentence, and for a refusal that names fields a link to
// each. It takes focus when it is shown, which is what makes a screen
// reader say it; with several fields named there is no one field to move
// to, which is where this differs from the sign-in pages' notice.

import { type ReactNode, useEffect, useRef, useState } from "react";

export interface FormNoticeShown {
  readonly text: string;
  readonly kind: "refused" | "done";
  /** More sentences under the first: a save's warnings. */
  readonly more?: readonly string[];
  /** The fields a refusal names, for the links. */
  readonly fields?: readonly string[];
  /** Goes up each time one is shown, the same again included. */
  readonly turn: number;
}

export function useFormNotice(): {
  readonly shown: FormNoticeShown | undefined;
  readonly show: (notice: Omit<FormNoticeShown, "turn">) => void;
} {
  const [shown, setShown] = useState<FormNoticeShown | undefined>(undefined);
  const turn = useRef(0);
  return {
    shown,
    show: (notice) => {
      turn.current += 1;
      setShown({ ...notice, turn: turn.current });
    },
  };
}

export function FormNotice({
  id,
  shown,
  links,
}: {
  readonly id: string;
  readonly shown: FormNoticeShown | undefined;
  /** The link to each field the form has, by the field's name: each address written out where it is made. */
  readonly links?: Readonly<Record<string, ReactNode>>;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const turn = shown?.turn;
  useEffect(() => {
    if (turn !== undefined) {
      ref.current?.focus();
    }
  }, [turn]);
  if (shown === undefined) {
    return null;
  }
  const named = (shown.fields ?? []).filter((field) => links?.[field] !== undefined);
  return (
    <div
      id={id}
      ref={ref}
      tabIndex={-1}
      className={shown.kind === "done" ? "notice notice-done" : "notice notice-refused"}
      data-kind={shown.kind}
    >
      <p>{shown.text}</p>
      {(shown.more ?? []).map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
      {named.length === 0 ? null : (
        <ul>
          {named.map((field) => (
            <li key={field}>{links?.[field]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
