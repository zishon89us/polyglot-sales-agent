"use client";

// The setup page's form for seven of the eight settings (design note
// m4-u18a, rule P6 and section 4); the hours are a form of their own.
// The fields are the browser's own: nothing typed is kept in the page's
// state, and a save sends only what differs from what was last read.

import { type ReactNode, useEffect, useState } from "react";
import { type Answer, type Saved, type Settings, saveSettings } from "../lib/api.ts";
import { type SettingsTyped, settingsChange } from "../lib/setup-forms.ts";
import {
  FORM_WORDS,
  LANGUAGES,
  NOTHING_CHANGED,
  SAVED,
  SETTING_LABELS,
  STILL_SENDING,
  saveRefusal,
  TEMPLATE_LANGUAGES,
  warningSentences,
} from "../lib/setup-messages.ts";
import { FormNotice, type FormNoticeShown, useFormNotice } from "./form-notice.tsx";
import { typed, useForm } from "./use-form.ts";

/** What a form of the setup page is given to work with. */
export interface FormMeans {
  readonly csrfToken: string;
  /** One save of the tenant's settings at a time, whichever form sends it (P4a). False: another is on its way. */
  readonly take: () => boolean;
  readonly release: () => void;
  /** A save was answered 200. */
  readonly onSaved: (saved: Saved) => void;
  /** An answer the page deals with as a whole: a session that ended, or an owner who is one no longer (P5). True: dealt with. */
  readonly onAnswer: (answer: Answer, refusal: { notAnOwner?: true; signedOut?: true }) => boolean;
}

// Each link's address is written out here, where the link is made.
const LINKS: Readonly<Record<string, ReactNode>> = {
  name: <a href="#field-name">{SETTING_LABELS["name"]}</a>,
  time_zone: <a href="#field-time_zone">{SETTING_LABELS["time_zone"]}</a>,
  default_language: <a href="#field-default_language">{SETTING_LABELS["default_language"]}</a>,
  template_languages: (
    <a href="#field-template_languages-ar">{SETTING_LABELS["template_languages"]}</a>
  ),
  currency: <a href="#field-currency">{SETTING_LABELS["currency"]}</a>,
  support_contact: <a href="#field-support_contact">{SETTING_LABELS["support_contact"]}</a>,
  notification_email: (
    <a href="#field-notification_email">{SETTING_LABELS["notification_email"]}</a>
  ),
};

/** What the form's fields hold now. */
function read(form: HTMLFormElement): SettingsTyped {
  const language = form.elements.namedItem("default_language");
  return {
    name: typed(form, "name"),
    time_zone: typed(form, "time_zone"),
    default_language: language instanceof HTMLSelectElement ? language.value : "",
    template_languages: TEMPLATE_LANGUAGES.filter((tag) => {
      const box = form.elements.namedItem(`template_languages-${tag}`);
      return box instanceof HTMLInputElement && box.checked;
    }),
    currency: typed(form, "currency"),
    support_contact: typed(form, "support_contact"),
    notification_email: typed(form, "notification_email"),
  };
}

function Field({
  name,
  value,
  refused,
  children,
  ...input
}: {
  readonly name: string;
  readonly value: string | undefined;
  readonly refused: string | undefined;
  readonly children?: ReactNode;
  readonly inputMode?: "email" | "text";
  readonly list?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={`field-${name}`}>{SETTING_LABELS[name]}</label>
      <input
        id={`field-${name}`}
        name={name}
        type="text"
        defaultValue={value ?? ""}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        aria-invalid={refused === undefined ? undefined : true}
        aria-describedby={refused === undefined ? undefined : `error-${name}`}
        inputMode={input.inputMode}
        list={input.list}
      />
      {children}
      {refused === undefined ? null : (
        <p id={`error-${name}`} className="field-error">
          {refused}
        </p>
      )}
    </div>
  );
}

/** The fields, drawn from what was last read. Drawn anew, under a new key, after each save (P10). */
function Fields({
  settings,
  refused,
}: {
  readonly settings: Settings;
  readonly refused: Readonly<Record<string, string>>;
}) {
  // The zones the browser knows, offered once the script has run. Any text may still be typed: the API decides.
  const [zones, setZones] = useState<readonly string[]>([]);
  useEffect(() => {
    setZones(Intl.supportedValuesOf("timeZone"));
  }, []);
  const known = LANGUAGES.some(([tag]) => tag === settings.default_language);
  return (
    <>
      <Field name="name" value={settings.name} refused={refused["name"]} />
      <Field
        name="time_zone"
        value={settings.time_zone}
        refused={refused["time_zone"]}
        list="time-zones"
      >
        <datalist id="time-zones">
          {zones.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </Field>
      <div className="field">
        <label htmlFor="field-default_language">{SETTING_LABELS["default_language"]}</label>
        <select
          id="field-default_language"
          name="default_language"
          defaultValue={settings.default_language}
          aria-invalid={refused["default_language"] === undefined ? undefined : true}
          aria-describedby={
            refused["default_language"] === undefined ? undefined : "error-default_language"
          }
        >
          {/* A language the API holds and the page does not know stays what is chosen until another is. */}
          {known ? null : (
            <option value={settings.default_language}>{settings.default_language}</option>
          )}
          {LANGUAGES.map(([tag, name]) => (
            <option key={tag} value={tag}>
              {name}
            </option>
          ))}
        </select>
        {refused["default_language"] === undefined ? null : (
          <p id="error-default_language" className="field-error">
            {refused["default_language"]}
          </p>
        )}
      </div>
      <fieldset
        aria-describedby={
          refused["template_languages"] === undefined ? undefined : "error-template_languages"
        }
      >
        <legend>{SETTING_LABELS["template_languages"]}</legend>
        {LANGUAGES.filter(([tag]) => (TEMPLATE_LANGUAGES as readonly string[]).includes(tag)).map(
          ([tag, name]) => (
            <div key={tag} className="choice">
              <input
                id={`field-template_languages-${tag}`}
                name={`template_languages-${tag}`}
                type="checkbox"
                defaultChecked={settings.template_languages.includes(tag)}
                aria-invalid={refused["template_languages"] === undefined ? undefined : true}
                aria-describedby={
                  refused["template_languages"] === undefined
                    ? undefined
                    : "error-template_languages"
                }
              />
              <label htmlFor={`field-template_languages-${tag}`}>{name}</label>
            </div>
          ),
        )}
        {refused["template_languages"] === undefined ? null : (
          <p id="error-template_languages" className="field-error">
            {refused["template_languages"]}
          </p>
        )}
      </fieldset>
      <Field name="currency" value={settings.currency} refused={refused["currency"]} />
      <Field
        name="support_contact"
        value={settings.support_contact}
        refused={refused["support_contact"]}
      />
      <Field
        name="notification_email"
        value={settings.notification_email}
        refused={refused["notification_email"]}
        inputMode="email"
      />
    </>
  );
}

export function SettingsForm({
  settings,
  means,
}: {
  readonly settings: Settings;
  readonly means: FormMeans;
}) {
  const form = useForm();
  const notice = useFormNotice();
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({});
  // What the fields were last drawn from, and how many times they were: at each save of this form
  // they are drawn anew from the answer. What is sent is what differs from this, not from a newer
  // reading the other form's save brought, which these fields do not show.
  const [base, setBase] = useState({ settings, drawn: 0 });

  const send = async (fields: HTMLFormElement): Promise<void> => {
    const change = settingsChange(read(fields), base.settings);
    if (Object.keys(change).length === 0) {
      setRefused({});
      notice.show({ text: NOTHING_CHANGED, kind: "done" });
      return;
    }
    if (!means.take()) {
      notice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    try {
      const { answer, value } = await saveSettings(means.csrfToken, change);
      if (value !== undefined) {
        setRefused({});
        setBase((was) => ({ settings: value.settings, drawn: was.drawn + 1 }));
        means.onSaved(value);
        notice.show({ text: SAVED, kind: "done", more: warningSentences(value.warnings) });
        return;
      }
      const refusal = saveRefusal(answer);
      if (means.onAnswer(answer, refusal)) {
        return;
      }
      // What was typed stays: only what the API says of it is added.
      setRefused(refusal.fields);
      const shown: Omit<FormNoticeShown, "turn"> = {
        text: refusal.text,
        kind: "refused",
        fields: Object.keys(refusal.fields),
      };
      notice.show(shown);
    } finally {
      means.release();
    }
  };

  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)} data-form="settings">
      <h3>{FORM_WORDS.changeSettings}</h3>
      <FormNotice id="settings-notice" shown={notice.shown} links={LINKS} />
      <Fields key={base.drawn} settings={base.settings} refused={refused} />
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? FORM_WORDS.saving : FORM_WORDS.save}
      </button>
    </form>
  );
}
