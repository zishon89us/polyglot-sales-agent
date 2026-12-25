"use client";

// The setup page's form for the WhatsApp number's credentials, and the
// one-button form "Check now" (design note m4-u18a, section 5).
//
// The access token (T1): its field is the browser's own. This file reads
// it once, at a submit, into a constant of that one handler, and empties
// the field in the same breath, before anything else is looked at. It is
// never put in state, in a ref or anywhere a later drawing could find it.

import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { type Answer, type Channel, checkChannel, enterCredentials } from "../lib/api.ts";
import { replaceStep } from "../lib/setup-forms.ts";
import {
  CHANNEL_WORDS,
  CHECKED_OK,
  channelSentences,
  checkRefusal,
  EMPTIED_WHEN_REFUSED,
  ENTERED,
  enterRefusal,
  FACT_LABELS,
  REPLACE_QUESTION,
  STILL_SENDING,
  TOKEN_HINT,
} from "../lib/setup-messages.ts";
import { FormNotice, useFormNotice } from "./form-notice.tsx";
import { empty, typed, useForm } from "./use-form.ts";

/** What the two forms need of the page. */
export interface ChannelMeans {
  readonly csrfToken: string;
  /** One request about the channel at a time, entering and checking together. False when one is on its way. */
  readonly take: () => boolean;
  readonly release: () => void;
  /** The API's answer of the status takes the page's place. */
  readonly onChannel: (channel: Channel) => void;
  /** T7: a request was answered or may have been, whatever the answer: the tenant's state is asked for again. */
  readonly onAnswered: () => void;
  /** Told of an answer that was not a 200; true if the page is being left for it. */
  readonly onAnswer: (answer: Answer, refusal: { notAnOwner?: true; signedOut?: true }) => boolean;
}

/** The token's field, by its name in the form (T2: unlike a password's). */
const TOKEN = "channel-access-token";

// Each address is written out where it is made.
const LINKS: Readonly<Record<string, ReactNode>> = {
  phone_number_id: <a href="#field-phone_number_id">{FACT_LABELS.number}</a>,
  business_account_id: <a href="#field-business_account_id">{FACT_LABELS.account}</a>,
  access_token: <a href="#field-access_token">{CHANNEL_WORDS.token}</a>,
};

function Identifier({
  name,
  label,
  value,
  refused,
}: {
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly refused: string | undefined;
}) {
  return (
    <div className="field">
      <label htmlFor={`field-${name}`}>{label}</label>
      <input
        id={`field-${name}`}
        name={name}
        type="text"
        defaultValue={value}
        autoComplete="off"
        inputMode="numeric"
        spellCheck={false}
        aria-invalid={refused === undefined ? undefined : true}
        aria-describedby={refused === undefined ? undefined : `error-${name}`}
      />
      {refused === undefined ? null : (
        <p id={`error-${name}`} className="field-error">
          {refused}
        </p>
      )}
    </div>
  );
}

export function CredentialsForm({
  channel,
  means,
}: {
  readonly channel: Channel;
  readonly means: ChannelMeans;
}) {
  const notice = useFormNotice();
  const [ready, setReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<Readonly<Record<string, string>>>({});
  // Goes up when the API has accepted an entering: the identifiers are then drawn anew from its answer.
  const [drawn, setDrawn] = useState(0);
  // T4: the identifier a replacement was asked about, and the status it was asked under.
  // A status read again is another object, so the question is then asked anew.
  const [asked, setAsked] = useState<{ readonly id: string; readonly under: Channel } | undefined>(
    undefined,
  );
  const confirmed = asked !== undefined && asked.under === channel ? asked.id : undefined;
  useEffect(() => {
    setReady(true);
  }, []);

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    // First, and on every path: the browser never submits a form itself.
    event.preventDefault();
    const form = event.currentTarget;
    // T1: read once and emptied here, at every submit, before the lock is looked at.
    const accessToken = typed(form, TOKEN);
    empty(form, [TOKEN]);
    const phoneNumberId = typed(form, "phone_number_id").trim();
    const businessAccountId = typed(form, "business_account_id").trim();
    if (replaceStep(channel, confirmed, phoneNumberId) === "ask") {
      // T4: nothing is sent. The token is gone from the field, and is pasted again to go on.
      setAsked({ id: phoneNumberId, under: channel });
      setRefused({});
      notice.show({ text: REPLACE_QUESTION, kind: "refused" });
      return;
    }
    // The confirmation was for this submit only.
    setAsked(undefined);
    if (!means.take()) {
      notice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    setSending(true);
    void (async () => {
      try {
        const { answer, value } = await enterCredentials(means.csrfToken, {
          phoneNumberId,
          businessAccountId,
          accessToken,
        });
        if (value !== undefined) {
          setRefused({});
          setDrawn((count) => count + 1);
          means.onChannel(value);
          means.onAnswered();
          notice.show({ text: ENTERED, kind: "done" });
          return;
        }
        const refusal = enterRefusal(answer);
        if (means.onAnswer(answer, refusal)) {
          return;
        }
        // Also when nothing was understood of the answer: the API may have acted all the same.
        means.onAnswered();
        // Whatever was being asked about, an answer has come since: the question is asked anew.
        setAsked(undefined);
        // T5a: a refused identifier may be a token pasted into the wrong field. It does not stay on the screen.
        empty(
          form,
          EMPTIED_WHEN_REFUSED.filter((name) => Object.hasOwn(refusal.fields, name)),
        );
        setRefused(refusal.fields);
        notice.show({
          text: refusal.text,
          kind: "refused",
          fields: Object.keys(refusal.fields),
        });
      } finally {
        means.release();
        setSending(false);
      }
    })();
  };

  const tokenRefused = refused["access_token"];
  return (
    <form method="post" noValidate onSubmit={onSubmit} data-form="credentials">
      <h3>{CHANNEL_WORDS.enter}</h3>
      <FormNotice id="credentials-notice" shown={notice.shown} links={LINKS} />
      <div key={drawn}>
        <Identifier
          name="phone_number_id"
          label={FACT_LABELS.number}
          value={channel.connected ? channel.phoneNumberId : ""}
          refused={refused["phone_number_id"]}
        />
        <Identifier
          name="business_account_id"
          label={FACT_LABELS.account}
          value={channel.connected ? (channel.businessAccountId ?? "") : ""}
          refused={refused["business_account_id"]}
        />
      </div>
      <div className="field">
        <label htmlFor="field-access_token">{CHANNEL_WORDS.token}</label>
        {/* T2, T3: drawn empty, with no value of the page's; each attribute asks a browser or a manager to leave it alone. */}
        <input
          id="field-access_token"
          name={TOKEN}
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          data-1p-ignore=""
          data-lpignore="true"
          data-bwignore=""
          aria-invalid={tokenRefused === undefined ? undefined : true}
          aria-describedby={
            tokenRefused === undefined ? "token-hint" : "token-hint error-access_token"
          }
        />
        <p id="token-hint">{TOKEN_HINT}</p>
        {tokenRefused === undefined ? null : (
          <p id="error-access_token" className="field-error">
            {tokenRefused}
          </p>
        )}
      </div>
      <button type="submit" disabled={!ready} aria-disabled={sending ? true : undefined}>
        {sending
          ? CHANNEL_WORDS.connecting
          : confirmed === undefined
            ? CHANNEL_WORDS.connect
            : CHANNEL_WORDS.replace}
      </button>
    </form>
  );
}

/** T6: "Check now", a form of one button, apart from the credentials' and never touching their fields. */
export function CheckForm({ means }: { readonly means: ChannelMeans }) {
  const form = useForm();
  const notice = useFormNotice();

  const send = async (): Promise<void> => {
    if (!means.take()) {
      notice.show({ text: STILL_SENDING, kind: "refused" });
      return;
    }
    try {
      const { answer, value } = await checkChannel(means.csrfToken);
      if (value !== undefined) {
        means.onChannel(value);
        means.onAnswered();
        if (value.connected && value.lastCheckResult === "ok") {
          notice.show({ text: CHECKED_OK, kind: "done" });
          return;
        }
        // Any other result: the status's own sentences, as they now stand above.
        const sentences = channelSentences(value);
        notice.show({ text: sentences.second ?? sentences.main, kind: "refused" });
        return;
      }
      const refusal = checkRefusal(answer);
      if (means.onAnswer(answer, refusal)) {
        return;
      }
      means.onAnswered();
      notice.show({ text: refusal.text, kind: "refused" });
    } finally {
      means.release();
    }
  };

  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)} data-form="check">
      <FormNotice id="check-notice" shown={notice.shown} />
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? CHANNEL_WORDS.checking : CHANNEL_WORDS.check}
      </button>
    </form>
  );
}
