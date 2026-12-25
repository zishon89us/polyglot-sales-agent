"use client";

// The setup page (design note m4-u18a): whether the assistant answers
// customers and what is missing, the tenant's settings, and the channel's
// status. An owner can change the settings and the hours (the note's
// section 10c), enter the number's credentials and have them checked
// (section 10d).
//
// Nothing of the tenant is drawn before the API has said who is signed in
// (P2), and every text the page did not write goes through the component
// for it (P8).

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type {
  Answer,
  Channel,
  HoursPeriod,
  Saved,
  Session,
  Settings,
  State,
  Tenant,
} from "../lib/api.ts";
import { GENERIC } from "../lib/messages.ts";
import {
  ANSWERING,
  CLOSED,
  channelSentences,
  FACT_LABELS,
  languageName,
  missingSentences,
  NO_BUSINESS_ACCOUNT,
  NOT_ANSWERING,
  NOT_SET,
  ONLY_AN_OWNER,
  PAGE_WORDS,
  SETTING_LABELS,
  WEEKDAYS,
} from "../lib/setup-messages.ts";
import { type ChannelMeans, CheckForm, CredentialsForm } from "./credentials-form.tsx";
import { HoursForm } from "./hours-form.tsx";
import { type FormMeans, SettingsForm } from "./settings-form.tsx";
import { Unknown } from "./unknown.tsx";
import { UntrustedText } from "./untrusted-text.tsx";
import { useSession } from "./use-session.ts";
import { type Part, useSetup } from "./use-setup.ts";

/**
 * One region of the page: a heading, and its part as it now is. A part
 * that was not answered as hoped shows the generic sentence and a way to
 * ask again (P2, P4).
 *
 * Focus (U7's section 6): nothing takes it when the page is first drawn.
 * Once the person has pressed "Try again", the button they pressed is
 * gone, so focus goes to what came of it: the sentence if it failed
 * again, the region's heading if it was answered.
 */
function Region<T>({
  name,
  title,
  part,
  onAgain,
  children,
}: {
  readonly name: string;
  readonly title: string;
  readonly part: Part<T>;
  readonly onAgain: () => Promise<void>;
  readonly children: (value: T) => ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  const sentence = useRef<HTMLParagraphElement | null>(null);
  const pressed = useRef(false);
  const { state } = part;
  useEffect(() => {
    if (!pressed.current || state === "asking") {
      return;
    }
    pressed.current = false;
    (state === "failed" ? sentence.current : heading.current)?.focus();
  }, [state]);
  return (
    <section aria-labelledby={`${name}-heading`} data-region={name} data-state={state}>
      <h2 id={`${name}-heading`} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {part.state === "asking" ? <p>{PAGE_WORDS.loading}</p> : null}
      {part.state === "failed" ? (
        <div>
          <p ref={sentence} tabIndex={-1} className="notice notice-refused" data-kind="refused">
            {GENERIC}
          </p>
          <button
            type="button"
            onClick={() => {
              pressed.current = true;
              void onAgain();
            }}
          >
            {PAGE_WORDS.again}
          </button>
        </div>
      ) : null}
      {part.state === "here" ? children(part.value) : null}
    </section>
  );
}

/** P3: whether the assistant answers, and what is missing if it does not. */
export function StateOf({ state }: { readonly state: State }) {
  if (state.answering) {
    return <p data-answering="yes">{ANSWERING}</p>;
  }
  const missing = missingSentences(state.missing);
  return (
    <>
      <p data-answering="no">{NOT_ANSWERING}</p>
      {missing.length === 0 ? null : (
        <ul>
          {missing.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A value of the tenant's own, or "Not set." for one that is absent or empty. */
const value = (text: string | undefined): ReactNode =>
  text === undefined || text === "" ? NOT_SET : <UntrustedText text={text} />;

/** A language as its name where the page knows the tag, and as the tag where it does not. */
const language = (tag: string): ReactNode => languageName(tag) ?? <UntrustedText text={tag} />;

function Hours({ periods }: { readonly periods: readonly HoursPeriod[] | undefined }) {
  if (periods === undefined) {
    return <>{NOT_SET}</>;
  }
  return (
    <ul>
      {WEEKDAYS.map((day, at) => {
        const open = periods.filter((period) => period.weekday === at + 1);
        return (
          <li key={day}>
            {day}:{" "}
            {open.length === 0
              ? CLOSED
              : open.map((period, nth) => (
                  // The periods of a day in the order the API gave them; each a pair of times of its own.
                  // biome-ignore lint/suspicious/noArrayIndexKey: two periods may be equal, and the list is drawn whole
                  <span key={nth}>
                    {nth === 0 ? "" : ", "}
                    <UntrustedText text={period.opens} /> to <UntrustedText text={period.closes} />
                  </span>
                ))}
          </li>
        );
      })}
    </ul>
  );
}

/** The settings as text (P5's view, and every reader's until the forms are built). */
export function SettingsOf({ tenant }: { readonly tenant: Tenant }) {
  const settings: Settings = tenant.settings;
  const rows: readonly (readonly [string, ReactNode])[] = [
    [SETTING_LABELS["name"] as string, value(settings.name)],
    [PAGE_WORDS.pack, <UntrustedText key="pack" text={tenant.pack} />],
    [SETTING_LABELS["time_zone"] as string, value(settings.time_zone)],
    [SETTING_LABELS["default_language"] as string, language(settings.default_language)],
    [
      SETTING_LABELS["template_languages"] as string,
      settings.template_languages.length === 0
        ? NOT_SET
        : settings.template_languages.map((tag, nth) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a tag may come twice, and the list is drawn whole
            <span key={nth}>
              {nth === 0 ? "" : ", "}
              {language(tag)}
            </span>
          )),
    ],
    [SETTING_LABELS["currency"] as string, value(settings.currency)],
    [SETTING_LABELS["support_contact"] as string, value(settings.support_contact)],
    [SETTING_LABELS["notification_email"] as string, value(settings.notification_email)],
    [
      SETTING_LABELS["business_hours"] as string,
      <Hours key="hours" periods={settings.business_hours} />,
    ],
  ];
  return (
    <dl>
      {rows.map(([label, shown]) => (
        <div key={label} className="fact">
          <dt>{label}</dt>
          <dd>{shown}</dd>
        </div>
      ))}
    </dl>
  );
}

/** P9: a time of the API's, as the browser's own zone and language write it, once the script has run. */
export function When({ at }: { readonly at: string }) {
  const [text, setText] = useState("");
  useEffect(() => {
    setText(
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(at),
      ),
    );
  }, [at]);
  return <time dateTime={at}>{text}</time>;
}

/** Section 4: the channel's sentences, and under them the facts the answer holds. */
export function ChannelOf({
  channel,
  canEnter,
}: {
  readonly channel: Channel;
  /** The form for credentials is on the page under this: only then is the person told to use it. */
  readonly canEnter: boolean;
}) {
  const said = channelSentences(channel);
  return (
    <>
      <p data-channel="main">
        {said.main}
        {canEnter && said.ownerOnly !== undefined ? ` ${said.ownerOnly}` : ""}
      </p>
      {said.second === undefined ? null : <p data-channel="second">{said.second}</p>}
      {channel.connected && said.facts ? (
        <dl>
          <div className="fact">
            <dt>{FACT_LABELS.number}</dt>
            <dd>
              <UntrustedText text={channel.phoneNumberId} />
            </dd>
          </div>
          <div className="fact">
            <dt>{FACT_LABELS.account}</dt>
            <dd>
              {channel.businessAccountId === null ? (
                NO_BUSINESS_ACCOUNT
              ) : (
                <UntrustedText text={channel.businessAccountId} />
              )}
            </dd>
          </div>
          {channel.tokenHint === null ? null : (
            <div className="fact">
              <dt>{FACT_LABELS.token}</dt>
              <dd>
                <UntrustedText text={channel.tokenHint} />
              </dd>
            </div>
          )}
          {channel.lastCheckedAt === null ? null : (
            <div className="fact">
              <dt>{FACT_LABELS.checked}</dt>
              <dd>
                <When at={channel.lastCheckedAt} />
              </dd>
            </div>
          )}
        </dl>
      ) : null}
    </>
  );
}

/** The page for somebody known to be signed in. Mounted only then, so what it has read goes when they do (P2). */
function SignedIn({
  session,
  ended,
  askWho,
}: {
  readonly session: Session;
  readonly ended: (answer: Answer) => boolean;
  /** Asks again who is signed in. */
  readonly askWho: () => Promise<void>;
}) {
  const parts = useSetup(ended);
  const owner = session.role === "owner";
  // One save of the tenant's settings at a time, whichever of the two forms sends it (P4a).
  const saving = useRef(false);
  // Whether this is still on the page: an answer to a save sent from a page that has gone is nobody's.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const means: FormMeans = {
    csrfToken: session.csrfToken,
    take: () => {
      if (saving.current) {
        return false;
      }
      saving.current = true;
      return true;
    },
    release: () => {
      saving.current = false;
    },
    // P4: the state shown is the API's last answer; a save's answer carries it, with the settings.
    onSaved: (saved: Saved) => {
      if (mounted.current && parts.tenant.state === "here") {
        parts.putTenant({
          ...parts.tenant.value,
          name: saved.settings.name,
          settings: saved.settings,
          state: saved.state,
        });
      }
    },
    onAnswer: (answer: Answer, refusal) => {
      if (!mounted.current) {
        return true;
      }
      if (refusal.signedOut === true) {
        // Through the parts, so that nothing of the tenant stays drawn while the page is left.
        return parts.ended(answer);
      }
      if (refusal.notAnOwner === true) {
        // P5: asked once who is signed in; an agent's view has no form, and what was typed goes with it.
        void askWho();
      }
      return false;
    },
  };
  // The same for the number: one entering or check at a time.
  const asking = useRef(false);
  const channelMeans: ChannelMeans = {
    csrfToken: session.csrfToken,
    take: () => {
      if (asking.current) {
        return false;
      }
      asking.current = true;
      return true;
    },
    release: () => {
      asking.current = false;
    },
    onChannel: (channel) => {
      if (mounted.current) {
        parts.putChannel(channel);
      }
    },
    onAnswered: () => {
      if (mounted.current) {
        void parts.askTenantQuietly();
      }
    },
    onAnswer: means.onAnswer,
  };
  return (
    <div data-state="in">
      {owner ? null : <p data-only-an-owner="">{ONLY_AN_OWNER}</p>}
      <Region name="state" title={PAGE_WORDS.state} part={parts.tenant} onAgain={parts.askTenant}>
        {(tenant) => <StateOf state={tenant.state} />}
      </Region>
      {/* The settings are the same reading as the state: when it failed, the region above has said so, once. */}
      {parts.tenant.state === "failed" ? null : (
        <Region
          name="settings"
          title={PAGE_WORDS.settings}
          part={parts.tenant}
          onAgain={parts.askTenant}
        >
          {(tenant) => (
            <>
              <SettingsOf tenant={tenant} />
              {owner ? (
                <>
                  <SettingsForm settings={tenant.settings} means={means} />
                  <HoursForm hours={tenant.settings.business_hours} means={means} />
                </>
              ) : null}
            </>
          )}
        </Region>
      )}
      <Region
        name="channel"
        title={PAGE_WORDS.channel}
        part={parts.channel}
        onAgain={parts.askChannel}
      >
        {(channel) => (
          <>
            <ChannelOf channel={channel} canEnter={owner} />
            {owner ? (
              <>
                {/* T6: there is something to check once a check has had a result. */}
                {channel.connected && channel.lastCheckResult !== null ? (
                  <CheckForm means={channelMeans} />
                ) : null}
                <CredentialsForm channel={channel} means={channelMeans} />
              </>
            ) : null}
          </>
        )}
      </Region>
      <p>
        <Link href="/">{PAGE_WORDS.back}</Link>
      </p>
    </div>
  );
}

export function Setup() {
  const { who, asks, ask, ended } = useSession();
  if (who.state === "asking") {
    return <p data-state="asking">{PAGE_WORDS.loading}</p>;
  }
  if (who.state === "unknown") {
    return <Unknown asks={asks} onAgain={ask} />;
  }
  // A key of the session's own: another session, of the same person or of another, starts the page afresh,
  // so that nothing read under one session is ever drawn under another.
  return <SignedIn key={who.session.csrfToken} session={who.session} ended={ended} askWho={ask} />;
}
