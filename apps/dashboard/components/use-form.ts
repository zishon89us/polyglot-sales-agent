"use client";

// What every form of the dashboard shares (design note m4-u7, rules R4 and
// R10): a submit button that is disabled until this component's own effect
// has run, so that it is never enabled before its handler works; one
// request at a time; and the browser's own submit stopped on every path.

import { type FormEvent, useEffect, useRef, useState } from "react";

export interface FormState {
  /** The script has run: the button may be enabled. */
  readonly ready: boolean;
  /** A request is on its way. */
  readonly sending: boolean;
  /**
   * The form's `onSubmit`. `send` is given the form, whose fields hold
   * what was typed, by whomever and whenever (R10, e).
   */
  readonly onSubmit: (
    send: (form: HTMLFormElement) => Promise<void>,
  ) => (event: FormEvent<HTMLFormElement>) => void;
}

export function useForm(): FormState {
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    setReady(true);
  }, []);
  return {
    ready,
    sending,
    onSubmit: (send) => (event) => {
      // First, and on every path: the browser never submits a form itself.
      event.preventDefault();
      if (busy.current) {
        return;
      }
      busy.current = true;
      setSending(true);
      void send(event.currentTarget).finally(() => {
        busy.current = false;
        setSending(false);
      });
    },
  };
}

/** What a field of a form holds, as text. */
export const typed = (form: HTMLFormElement, name: string): string => {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value : "";
};

/** Empties fields of a form (R5). */
export const empty = (form: HTMLFormElement, names: readonly string[]): void => {
  for (const name of names) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) {
      field.value = "";
    }
  }
};
