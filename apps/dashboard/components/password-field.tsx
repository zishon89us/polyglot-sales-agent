"use client";

// A password field, and the box that shows what was typed (design note
// m4-u7, rules R9 and R12): never spell-checked, capitalised or corrected,
// shown or not. "Show password" is a checkbox, which cannot submit a form.
// A field holds its own text: no value is kept anywhere else (R5).

import { useId } from "react";

export function PasswordField({
  name,
  label,
  autoComplete,
  hint,
  describedBy,
  invalid,
  shown,
}: {
  readonly name: string;
  readonly label: string;
  readonly autoComplete: "current-password" | "new-password";
  /** The rule, shown under the field from the start. */
  readonly hint?: string;
  readonly describedBy?: string | undefined;
  readonly invalid: boolean;
  /** Whether the text is shown; the form hides it again before it sends. */
  readonly shown: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={`field-${name}`}>{label}</label>
      <input
        id={`field-${name}`}
        name={name}
        type={shown ? "text" : "password"}
        autoComplete={autoComplete}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
      />
      {hint === undefined ? null : (
        <p id={`hint-${name}`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function ShowPassword({
  shown,
  onShown,
  many,
}: {
  readonly shown: boolean;
  readonly onShown: (shown: boolean) => void;
  readonly many?: boolean;
}) {
  const id = useId();
  return (
    <p className="show">
      <input
        id={id}
        type="checkbox"
        checked={shown}
        onChange={(event) => onShown(event.currentTarget.checked)}
      />
      <label htmlFor={id}>{many === true ? "Show passwords" : "Show password"}</label>
    </p>
  );
}
