"use client";

// The setup page's form for the business's hours (design note m4-u18a,
// rule P6a and section 4). A group for each weekday; in it a row for each
// period, of an opening and a closing time; up to four rows a day. How
// many rows a day has is the page's state; what a row's fields hold is
// the browser's own.

import { useRef, useState } from "react";
import { type HoursPeriod, saveSettings } from "../lib/api.ts";
import { type HoursRow, hoursChange, PERIODS_A_DAY } from "../lib/setup-forms.ts";
import {
  CLOSED,
  EMPTY_WEEK,
  FORM_WORDS,
  HOURS_HINT,
  hoursRefusal,
  NOTHING_CHANGED,
  PERIOD_WORDS,
  SAVED,
  STILL_SENDING,
  WEEKDAYS,
} from "../lib/setup-messages.ts";
import { FormNotice, useFormNotice } from "./form-notice.tsx";
import type { FormMeans } from "./settings-form.tsx";
import { typed, useForm } from "./use-form.ts";

/** A row as the page holds it: which day, a number of its own, and what its fields held when it was made. */
interface Row {
  readonly id: number;
  readonly weekday: number;
  readonly opens: string;
  readonly closes: string;
}

/** Rows for periods, numbered from `first` on. */
const rowsOf = (periods: readonly HoursPeriod[] | undefined, first: number): Row[] =>
  (periods ?? []).map((period, at) => ({
    id: first + at,
    weekday: period.weekday,
    opens: period.opens,
    closes: period.closes,
  }));

export function HoursForm({
  hours,
  means,
}: {
  readonly hours: readonly HoursPeriod[] | undefined;
  readonly means: FormMeans;
}) {
  const form = useForm();
  const notice = useFormNotice();
  // The hours the rows were last drawn from: what is sent is what differs from these, not from a
  // newer reading the other form's save brought, which these rows do not show.
  const [base, setBase] = useState(hours);
  const [rows, setRows] = useState<readonly Row[]>(() => rowsOf(hours, 1));
  // The number the next row takes; used by handlers only.
  const count = useRef((hours ?? []).length);
  const next = (): number => {
    count.current += 1;
    return count.current;
  };

  const send = async (fields: HTMLFormElement): Promise<void> => {
    const filled: HoursRow[] = rows.map((row) => ({
      weekday: row.weekday,
      opens: typed(fields, `opens-${row.id}`),
      closes: typed(fields, `closes-${row.id}`),
    }));
    const change = hoursChange(filled, base);
    if (change === undefined) {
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
        // The rows are made anew from what the API now holds, in its order.
        const now = value.settings.business_hours;
        setRows(rowsOf(now, count.current + 1));
        count.current += (now ?? []).length;
        setBase(now);
        means.onSaved(value);
        notice.show({ text: SAVED, kind: "done" });
        return;
      }
      const refusal = hoursRefusal(answer);
      if (means.onAnswer(answer, refusal)) {
        return;
      }
      notice.show({ text: refusal.text, kind: "refused" });
    } finally {
      means.release();
    }
  };

  return (
    <form method="post" noValidate onSubmit={form.onSubmit(send)} data-form="hours">
      <h3>{FORM_WORDS.changeHours}</h3>
      <FormNotice id="hours-notice" shown={notice.shown} />
      <p id="hours-hint">{HOURS_HINT}</p>
      {WEEKDAYS.map((day, at) => {
        const weekday = at + 1;
        const ofDay = rows.filter((row) => row.weekday === weekday);
        return (
          <fieldset key={day} data-weekday={weekday}>
            <legend>{day}</legend>
            {ofDay.length === 0 ? <p>{CLOSED}</p> : null}
            {ofDay.map((row, nth) => (
              <div key={row.id} className="period">
                <div className="field">
                  <label htmlFor={`field-opens-${row.id}`}>
                    {FORM_WORDS.opens}
                    <span className="unseen">{PERIOD_WORDS.ofPeriod(day, nth + 1)}</span>
                  </label>
                  <input
                    id={`field-opens-${row.id}`}
                    name={`opens-${row.id}`}
                    type="text"
                    defaultValue={row.opens}
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="hours-hint"
                  />
                </div>
                <div className="field">
                  <label htmlFor={`field-closes-${row.id}`}>
                    {FORM_WORDS.closes}
                    <span className="unseen">{PERIOD_WORDS.ofPeriod(day, nth + 1)}</span>
                  </label>
                  <input
                    id={`field-closes-${row.id}`}
                    name={`closes-${row.id}`}
                    type="text"
                    defaultValue={row.closes}
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="hours-hint"
                  />
                </div>
                <button
                  type="button"
                  disabled={form.sending}
                  onClick={() => setRows((was) => was.filter((one) => one.id !== row.id))}
                >
                  {FORM_WORDS.remove}
                  <span className="unseen">{PERIOD_WORDS.thePeriod(day, nth + 1)}</span>
                </button>
              </div>
            ))}
            {ofDay.length >= PERIODS_A_DAY ? null : (
              <button
                type="button"
                disabled={form.sending}
                onClick={() => {
                  const id = next();
                  setRows((was) => [...was, { id, weekday, opens: "", closes: "" }]);
                }}
              >
                {FORM_WORDS.addPeriod}
                <span className="unseen">{PERIOD_WORDS.toDay(day)}</span>
              </button>
            )}
          </fieldset>
        );
      })}
      <button type="submit" disabled={!form.ready} aria-disabled={form.sending ? true : undefined}>
        {form.sending ? FORM_WORDS.saving : FORM_WORDS.saveHours}
      </button>
      <p>{EMPTY_WEEK}</p>
    </form>
  );
}
