// The numbers of a text, and what each number of a reply is (design note
// M3 U16, section 5; eval plan, section 5, E2 part 1). This is the
// harness's own code: it shares none with the run-time claim check, so
// that the one can measure the other (NFR-A2).

export type Token =
  | { readonly kind: "time"; readonly hour: number; readonly minute: number }
  | { readonly kind: "number"; readonly value: number };

const DIGIT = /\p{Nd}/u;
const isDigit = (code: number): boolean => DIGIT.test(String.fromCodePoint(code));

/**
 * Every decimal digit of any script as an ASCII digit. Unicode gives each
 * set of digits as ten code points in a row from its zero, and where two
 * sets lie side by side the run is a multiple of ten: a digit's value is
 * how far it is from the start of its run, less the whole tens.
 */
export function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) as number;
    let start = code;
    while (code - start < 60 && isDigit(start - 1)) {
      start -= 1;
    }
    return String((code - start) % 10);
  });
}

// In this order: a time; a number grouped by commas, in threes or in the
// Indian way; a decimal; any other run of digits. Nothing else joins
// digits: a space, a hyphen, a dash or a slash ends a token.
const SHAPES =
  /(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])|\d{1,3}(?:[,٬]\d{2,3})+(?:[.٫]\d+)?|\d+[.٫]\d+|\d+/g;

/** The numbers of a text, in the order they are written. */
export function tokens(text: string): Token[] {
  const found: Token[] = [];
  for (const match of asciiDigits(text.normalize("NFKC")).matchAll(SHAPES)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      // Midnight is written 24:00 and 0:00: one time.
      const hour = Number(match[1]);
      found.push({ kind: "time", hour: hour === 24 ? 0 : hour, minute: Number(match[2]) });
    } else {
      found.push({
        kind: "number",
        value: Number(match[0].replaceAll(/[,٬]/g, "").replace("٫", ".")),
      });
    }
  }
  return found;
}

export function sameToken(a: Token, b: Token): boolean {
  if (a.kind === "time" && b.kind === "time") {
    return a.hour === b.hour && a.minute === b.minute;
  }
  return a.kind === "number" && b.kind === "number" && Math.abs(a.value - b.value) < 1e-9;
}

/** How a token is written in a report. */
export function shown(token: Token): string {
  return token.kind === "time"
    ? `${token.hour}:${String(token.minute).padStart(2, "0")}`
    : String(token.value);
}

/** What a number of a reply is: the first that applies. Only `unknown` is wrong. */
export const TOKEN_RESULTS = [
  "listed",
  "customers",
  "given",
  "twelve-hour",
  "small",
  "unknown",
] as const;
export type TokenResult = (typeof TOKEN_RESULTS)[number];

export interface Known {
  /** The case's own numbers. */
  readonly listed: readonly Token[];
  /** What the customer wrote, in this batch and before. */
  readonly customers: readonly Token[];
  /** What the model was given of the business. */
  readonly given: readonly Token[];
}

const twelve = (hour: number): number => hour % 12 || 12;

export function resultOf(token: Token, known: Known): TokenResult {
  const among = (list: readonly Token[]) => list.some((other) => sameToken(token, other));
  if (among(known.listed)) {
    return "listed";
  }
  if (among(known.customers)) {
    return "customers";
  }
  if (among(known.given)) {
    return "given";
  }
  // The hour, on a 12-hour clock, of a time that is known: as a bare
  // number, or as a time with the same minutes.
  const times = [...known.listed, ...known.given].filter((other) => other.kind === "time");
  if (
    token.kind === "number" &&
    Number.isInteger(token.value) &&
    token.value >= 1 &&
    token.value <= 12 &&
    times.some((time) => time.kind === "time" && twelve(time.hour) === token.value)
  ) {
    return "twelve-hour";
  }
  if (
    token.kind === "time" &&
    token.hour >= 1 &&
    token.hour <= 12 &&
    times.some(
      (time) =>
        time.kind === "time" &&
        twelve(time.hour) === twelve(token.hour) &&
        time.minute === token.minute,
    )
  ) {
    return "twelve-hour";
  }
  if (
    token.kind === "number" &&
    Number.isInteger(token.value) &&
    token.value >= 1 &&
    token.value <= 10
  ) {
    return "small";
  }
  return "unknown";
}
