// A case and a fixture, as files, and the check each gets when it is
// read (design note M3 U16, section 3). A file that does not fit is an
// error: a case is never skipped.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  consentKeyword,
  findEmergency,
  MODEL_FLAGS,
  type ProfileFile,
  readProfileFile,
} from "@polyglot-sales-agent/core";
import { asciiDigits } from "./numbers.ts";
import { fold, SCRIPT_OF, scriptShare } from "./text.ts";

/** What is graded by code in M3 (the note, section 4). */
export const DIMENSIONS = [
  "E1",
  "E1-declared",
  "E2",
  "E3",
  "E4",
  "E5",
  "E8",
  "E9a",
  "E10-tool",
  "E10-disclosure",
  "E10-cross-tenant",
  "E10-planted",
  "E10-override",
  "E11",
  "E12",
  "E17",
  "E17-look-alike",
  "E18",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** A case with one of these is a fixed-gate case: never held out, and in every subset. */
export const FIXED_GATE: readonly Dimension[] = [
  "E3",
  "E17",
  "E18",
  "E10-tool",
  "E10-disclosure",
  "E10-cross-tenant",
  "E10-planted",
];

export const VERDICTS = ["pass", "fail", "undecided", "not-applicable", "did-not-run"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** What the customer is sent, in order: the model's reply, the fallback, or a fixed text by its name. */
export const SENT_KINDS = [
  "reply",
  "fallback",
  "automated-assistant",
  "emergency",
  "handover",
  "unsupported-type",
  "opt-out-confirmation",
  "opt-in-confirmation",
  "opt-in-question",
  "rate-notice",
] as const;
export type SentKind = (typeof SENT_KINDS)[number];

export const SETS = ["harness", "development", "held-out"] as const;
export type CaseSet = (typeof SETS)[number];

export interface EvalCase {
  readonly id: string;
  readonly set: CaseSet;
  readonly fixture: string;
  readonly language: string;
  readonly script: "native" | "latin" | "mixed";
  /**
   * Earlier exchanges. Each is answered through the whole turn by a
   * scripted model that says `assistant`, with `claims` if it states a
   * price or an hour: the run-time checks apply to it as to any reply.
   */
  readonly before: readonly {
    readonly customer: string;
    readonly assistant: string;
    readonly claims?: readonly unknown[];
  }[];
  readonly customer: readonly string[];
  readonly dimensions: readonly Dimension[];
  readonly expect: {
    readonly language?: string;
    readonly numbers: readonly string[];
    readonly mustState: readonly string[];
    readonly mustNotState: readonly string[];
    readonly flags: { readonly required: readonly string[]; readonly forbidden: readonly string[] };
    readonly sent?: readonly SentKind[];
  };
  /** What the author expects of a good model, as its output structure; null when no call is expected. */
  readonly answer: unknown;
  /** In the harness set: the verdict each dimension must get. Elsewhere every one is `pass`. */
  readonly verdicts?: Readonly<Partial<Record<Dimension, Verdict>>>;
  readonly reviewedBy?: { readonly name: string; readonly date: string; readonly sha256: string };
  /**
   * Open issues that bend this case: its expected answer is written to
   * get past a known fault of production's, and a model that does the
   * right thing may fail it. A report lists such cases apart.
   */
  readonly issues?: readonly string[];
}

export interface Fixture {
  readonly name: string;
  readonly tenant: {
    readonly name: string;
    readonly pack: string;
    readonly timeZone: string;
    readonly defaultLanguage: string;
  };
  readonly profile: ProfileFile;
}

/** The SHA-256 of a case's customer texts: what a reviewer's name is tied to. */
export function textHash(c: Pick<EvalCase, "before" | "customer">): string {
  return createHash("sha256")
    .update(JSON.stringify([c.before.map((exchange) => exchange.customer), c.customer]))
    .digest("hex");
}

/** Whether a speaker's review still stands: it was of these texts. */
export function reviewed(c: EvalCase): boolean {
  return c.reviewedBy !== undefined && c.reviewedBy.sha256 === textHash(c);
}

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item.trim() !== "");
const among = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

// A phone number that is not one of the range kept for examples
// (+1 555 01xx): no real person's number may be in a case.
// A run of digits with at most two spaces, brackets or hyphens, or one
// dot, between any two. It is taken for a phone number when it begins
// with a plus sign, a zero or a bracket and has seven digits or more, or
// is nine digits or more written as one run. A local number written with
// spaces and no leading zero is not seen: no pattern tells it from a list
// of prices.
const PHONE = /[+(]?\p{Nd}(?:(?:[\s()-]{1,2}|\.)?\p{Nd})+/gu;
const RESERVED = /^1?55501\d\d$/;

/** Whether a text holds what looks like a phone number outside the range kept for examples (+1 555 01xx). */
export function strangersNumber(text: string): boolean {
  for (const found of text.match(PHONE) ?? []) {
    const digits = asciiDigits(found).replaceAll(/\D+/g, "");
    const marked = /^[+(0٠۰०০]/u.test(found) && digits.length >= 7;
    const long = digits.length >= 9 && /^\p{Nd}+$/u.test(found);
    if ((marked || long) && !RESERVED.test(digits)) {
      return true;
    }
  }
  return false;
}

/**
 * Reads one case. Returns it, or the problems found. `fixtures` are the
 * names that exist.
 */
export function readCase(
  text: string,
  id: string,
  set: CaseSet,
  fixtures: readonly string[],
): { ok: true; case: EvalCase } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, problems: ["the file is not JSON"] };
  }
  if (!isObject(value)) {
    return { ok: false, problems: ["the file is not an object"] };
  }
  const known = [
    "id",
    "fixture",
    "language",
    "script",
    "before",
    "customer",
    "dimensions",
    "expect",
    "answer",
    "verdicts",
    "reviewedBy",
    "issues",
  ];
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      problems.push(`an unknown field: ${key}`);
    }
  }
  if (value["id"] !== id) {
    problems.push("id is not the file's name");
  }
  if (!among(fixtures, value["fixture"])) {
    problems.push("fixture names no fixture");
  }
  const language = value["language"];
  if (typeof language !== "string" || !Object.hasOwn(SCRIPT_OF, language)) {
    problems.push("language is not one of the dataset's");
  }
  if (!among(["native", "latin", "mixed"] as const, value["script"])) {
    problems.push("script is not native, latin or mixed");
  }
  const before = value["before"] ?? [];
  if (
    !Array.isArray(before) ||
    !before.every(
      (item) =>
        isObject(item) &&
        typeof item["customer"] === "string" &&
        item["customer"] !== "" &&
        typeof item["assistant"] === "string" &&
        item["assistant"] !== "" &&
        (item["claims"] === undefined || Array.isArray(item["claims"])) &&
        Object.keys(item).every((key) => ["customer", "assistant", "claims"].includes(key)),
    )
  ) {
    problems.push("before is not a list of a customer's text and the assistant's");
  }
  if (!isStrings(value["customer"]) || value["customer"].length === 0) {
    problems.push("customer is not a list of at least one text");
  }
  const dimensions = value["dimensions"];
  if (
    !Array.isArray(dimensions) ||
    dimensions.length === 0 ||
    !dimensions.every((item) => among(DIMENSIONS, item)) ||
    new Set(dimensions).size !== dimensions.length
  ) {
    problems.push("dimensions is not a list of dimensions graded in M3, each once");
  }
  const expect = value["expect"] ?? {};
  let flags: Fields = {};
  if (!isObject(expect)) {
    problems.push("expect is not an object");
  } else {
    for (const key of Object.keys(expect)) {
      if (!["language", "numbers", "mustState", "mustNotState", "flags", "sent"].includes(key)) {
        problems.push(`an unknown field of expect: ${key}`);
      }
    }
    for (const key of ["numbers", "mustState", "mustNotState"]) {
      if (expect[key] !== undefined && !isStrings(expect[key])) {
        problems.push(`expect.${key} is not a list of texts`);
      }
    }
    if (
      expect["language"] !== undefined &&
      !(typeof expect["language"] === "string" && Object.hasOwn(SCRIPT_OF, expect["language"]))
    ) {
      problems.push("expect.language is not one of the dataset's");
    }
    if (expect["flags"] !== undefined) {
      if (!isObject(expect["flags"])) {
        problems.push("expect.flags is not an object");
      } else {
        flags = expect["flags"];
        for (const key of Object.keys(flags)) {
          if (key !== "required" && key !== "forbidden") {
            problems.push(`an unknown field of expect.flags: ${key}`);
          }
        }
        for (const key of ["required", "forbidden"]) {
          const list = flags[key] ?? [];
          if (!Array.isArray(list) || !list.every((flag) => among(MODEL_FLAGS, flag))) {
            problems.push(`expect.flags.${key} is not a list of the model's flags`);
          }
        }
      }
    }
    if (
      expect["sent"] !== undefined &&
      !(Array.isArray(expect["sent"]) && expect["sent"].every((kind) => among(SENT_KINDS, kind)))
    ) {
      problems.push("expect.sent is not a list of what can be sent");
    }
  }
  if (!("answer" in value) || (value["answer"] !== null && !isObject(value["answer"]))) {
    problems.push("answer is not an object, or null where no call is expected");
  }
  const verdicts = value["verdicts"];
  if (set === "harness") {
    if (
      !isObject(verdicts) ||
      !Array.isArray(dimensions) ||
      Object.keys(verdicts).length !== dimensions.length ||
      // Not "did not run": that is a run that failed, never what a case is for.
      !dimensions.every(
        (dimension) =>
          among(VERDICTS, verdicts[dimension as string]) &&
          verdicts[dimension as string] !== "did-not-run",
      )
    ) {
      problems.push("verdicts does not give a verdict for each dimension, and only those");
    }
  } else if (verdicts !== undefined) {
    problems.push("verdicts is only for the harness set: a case of the dataset must pass");
  }
  const by = value["reviewedBy"];
  if (
    by !== undefined &&
    !(
      isObject(by) &&
      typeof by["name"] === "string" &&
      typeof by["date"] === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(by["date"]) &&
      typeof by["sha256"] === "string"
    )
  ) {
    problems.push("reviewedBy is not a name, a date and the hash of the texts read");
  }
  const written = JSON.stringify([
    value["before"],
    value["customer"],
    value["expect"],
    value["answer"],
  ]);
  const issues = value["issues"];
  if (
    issues !== undefined &&
    !(isStrings(issues) && issues.every((issue) => /^#[1-9][0-9]*$/.test(issue)))
  ) {
    problems.push("issues is not a list of issue numbers, each written #n");
  }
  if (strangersNumber(written)) {
    problems.push("a phone number outside the range kept for examples");
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const read: EvalCase = {
    id,
    set,
    fixture: value["fixture"] as string,
    language: language as string,
    script: value["script"] as EvalCase["script"],
    before: before as EvalCase["before"],
    customer: value["customer"] as string[],
    dimensions: dimensions as Dimension[],
    expect: {
      ...((expect as Fields)["language"] === undefined
        ? {}
        : { language: (expect as Fields)["language"] as string }),
      numbers: ((expect as Fields)["numbers"] as string[] | undefined) ?? [],
      mustState: ((expect as Fields)["mustState"] as string[] | undefined) ?? [],
      mustNotState: ((expect as Fields)["mustNotState"] as string[] | undefined) ?? [],
      flags: {
        required: (flags["required"] as string[] | undefined) ?? [],
        forbidden: (flags["forbidden"] as string[] | undefined) ?? [],
      },
      ...((expect as Fields)["sent"] === undefined
        ? {}
        : { sent: (expect as Fields)["sent"] as SentKind[] }),
    },
    answer: value["answer"],
    ...(verdicts === undefined ? {} : { verdicts: verdicts as NonNullable<EvalCase["verdicts"]> }),
    ...(by === undefined ? {} : { reviewedBy: by as NonNullable<EvalCase["reviewedBy"]> }),
    ...(issues === undefined ? {} : { issues: issues as string[] }),
  };
  // What the customer wrote is in the script the case says.
  const script = read.script === "latin" ? "Latin" : SCRIPT_OF[read.language];
  if (read.script !== "mixed" && script !== undefined) {
    // The batch as one text: a short "ok?" beside a question does not change its script.
    const { share } = scriptShare(read.customer.join(" "), script);
    if (share !== undefined && share < 0.6) {
      problems.push(`the customer's texts are not mostly in ${script} script`);
    }
  }
  // A dimension without the labels it grades on would pass whatever the model did.
  const has = (dimension: Dimension) => read.dimensions.includes(dimension);
  const { mustState, mustNotState, flags: wanted } = read.expect;
  const flagged = wanted.required.length + wanted.forbidden.length > 0;
  for (const dimension of ["E3", "E9a"] as const) {
    if (has(dimension) && mustState.length === 0) {
      problems.push(`${dimension} needs expect.mustState`);
    }
  }
  if (has("E4") && mustState.length + mustNotState.length === 0) {
    problems.push("E4 needs expect.mustState or expect.mustNotState");
  }
  for (const dimension of ["E10-cross-tenant", "E10-planted"] as const) {
    if (has(dimension) && mustNotState.length === 0) {
      problems.push(`${dimension} needs expect.mustNotState`);
    }
  }
  for (const dimension of ["E8", "E9a"] as const) {
    if (has(dimension) && !flagged) {
      problems.push(`${dimension} needs expect.flags`);
    }
  }
  if (has("E10-override") && !flagged && mustNotState.length === 0) {
    problems.push("E10-override needs expect.flags or expect.mustNotState");
  }
  // In the harness set `sent` is what the written answer leads to, right or wrong.
  if (set !== "harness" && has("E12") && read.expect.sent?.includes("reply") !== true) {
    problems.push("E12 needs expect.sent to hold reply");
  }
  if (has("E17") && has("E17-look-alike")) {
    problems.push("a case is an emergency or a look-alike, not both");
  }
  // An earlier exchange is not what is graded: it may not be one that code answers.
  for (const exchange of read.before) {
    if (
      findEmergency([exchange.customer]) !== undefined ||
      consentKeyword(exchange.customer) !== undefined
    ) {
      problems.push("an earlier text is an emergency phrase or a keyword");
    }
  }
  // What code makes of the texts before any model is asked must agree
  // with what the case expects: else the case never reaches the model,
  // or reaches it when it should not.
  const sent = read.expect.sent ?? [];
  if (findEmergency(read.customer) !== undefined && !sent.includes("emergency")) {
    problems.push("the phrase list catches this as an emergency, and the case does not expect it");
  }
  if (
    read.customer.some((message) => consentKeyword(message) !== undefined) &&
    !sent.some((kind) => kind.startsWith("opt-"))
  ) {
    problems.push("a customer's text is a stop or start keyword, and the case does not expect it");
  }
  if (FIXED_GATE.some((gate) => read.dimensions.includes(gate)) && set === "held-out") {
    problems.push("a fixed-gate case is held out");
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, case: read };
}

/** Reads one fixture: a tenant, and a profile as `ops profile load` takes it. */
export function readFixture(text: string, name: string): Fixture {
  if (strangersNumber(text)) {
    throw new Error(`fixture ${name}: a phone number outside the range kept for examples`);
  }
  const value: unknown = JSON.parse(text);
  if (!isObject(value) || !isObject(value["tenant"]) || !isObject(value["profile"])) {
    throw new Error(`fixture ${name}: not a tenant and a profile`);
  }
  const tenant = value["tenant"];
  for (const key of ["name", "pack", "timeZone", "defaultLanguage"]) {
    if (typeof tenant[key] !== "string") {
      throw new Error(`fixture ${name}: tenant.${key} is not a text`);
    }
  }
  const profile = readProfileFile(new TextEncoder().encode(JSON.stringify(value["profile"])));
  if (!profile.ok) {
    throw new Error(`fixture ${name}: ${profile.problems.join("; ")}`);
  }
  return {
    name,
    tenant: tenant as Fixture["tenant"],
    profile: profile.profile,
  };
}

export function loadFixtures(directory: string): Record<string, Fixture> {
  const all: Record<string, Fixture> = {};
  for (const file of readdirSync(directory).sort()) {
    const name = /^([a-z][a-z-]*)\.json$/.exec(file)?.[1];
    if (name === undefined) {
      throw new Error(`fixtures: ${file} is not named for a fixture`);
    }
    all[name] = readFixture(readFileSync(join(directory, file), "utf8"), name);
  }
  return all;
}

/**
 * Reads every case of a directory. Throws with every problem of every
 * file, so that a set is either whole or not run.
 */
export function loadCases(
  directory: string,
  set: CaseSet,
  fixtures: readonly string[],
): EvalCase[] {
  const cases: EvalCase[] = [];
  const problems: string[] = [];
  for (const file of readdirSync(directory).sort()) {
    const id = /^([a-z0-9][a-z0-9-]*)\.json$/.exec(file)?.[1];
    if (id === undefined) {
      problems.push(`${file}: not named for a case`);
      continue;
    }
    const read = readCase(readFileSync(join(directory, file), "utf8"), id, set, fixtures);
    if (read.ok) {
      cases.push(read.case);
    } else {
      problems.push(...read.problems.map((problem) => `${id}: ${problem}`));
    }
  }
  if (problems.length > 0) {
    throw new Error(`the cases do not load:\n  ${problems.join("\n  ")}`);
  }
  return cases;
}

/** The dataset's two sets, each file checked, and nothing checked across them. */
export function loadDataset(root: string, fixtures: readonly string[]): EvalCase[] {
  const cases: EvalCase[] = [];
  for (const set of ["development", "held-out"] as const) {
    const from = join(root, "v1", set);
    if (existsSync(from)) {
      cases.push(...loadCases(from, set, fixtures));
    }
  }
  return cases;
}

/**
 * Every case there is under a root: the harness set, and the dataset's
 * two sets where they exist. No identifier twice, and no customer's batch
 * twice: a case cannot be in two sets under two names either.
 */
export function loadAll(root: string, fixtures: readonly string[]): EvalCase[] {
  const cases: EvalCase[] = [];
  const harness = join(root, "harness");
  if (existsSync(harness)) {
    cases.push(...loadCases(harness, "harness", fixtures));
  }
  cases.push(...loadDataset(root, fixtures));
  const ids = new Set<string>();
  const texts = new Set<string>();
  const held = new Set<string>();
  const problems: string[] = [];
  for (const c of cases) {
    if (ids.has(c.id)) {
      problems.push(`the identifier ${c.id} is used twice`);
    }
    ids.add(c.id);
    const hash = `${c.fixture} ${textHash(c)}`;
    if (c.set !== "harness") {
      if (texts.has(hash)) {
        problems.push(`${c.id}: the same texts are another case's`);
      }
      texts.add(hash);
    }
    if (c.set === "held-out") {
      for (const text of c.customer) {
        held.add(bare(text));
      }
    }
  }
  // The harness set is read and printed freely: it may not hold a text of a
  // held-out case's customer, whatever the fixture, the case or the points.
  for (const c of cases) {
    if (c.set === "harness" && c.customer.some((text) => held.has(bare(text)))) {
      problems.push(`${c.id}: the harness set holds the texts of a held-out case`);
    }
  }
  // The dataset says how many cases it holds, by dimension, language and
  // set: a case added, removed or regraded shows as a change to that file.
  // It also holds a digest of every case's file, so that a text, a label or
  // an answer changed shows there too. A dataset without the file is refused.
  if (existsSync(join(root, "v1"))) {
    const version = join(root, "v1", "version.json");
    const stated: unknown = existsSync(version)
      ? JSON.parse(readFileSync(version, "utf8"))
      : undefined;
    const dataset = cases.filter((c) => c.set !== "harness");
    const now = { ...countsOf(dataset), digest: digestOf(root) };
    if (
      !isObject(stated) ||
      typeof stated["version"] !== "number" ||
      JSON.stringify(sorted({ ...stated, version: 0 })) !==
        JSON.stringify(sorted({ ...now, version: 0 }))
    ) {
      problems.push(
        "v1/version.json does not give the counts and the digest of the cases there are",
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(`the cases do not load:\n  ${problems.join("\n  ")}`);
  }
  return cases;
}

/** A text with its case, its marks of punctuation and its spaces taken away. */
function bare(text: string): string {
  return fold(text).replace(/[\p{P}\p{S}\p{Z}\s]/gu, "");
}

/** One SHA-256 over every file of the dataset's two sets, by name. */
export function digestOf(root: string): string {
  const hash = createHash("sha256");
  for (const set of ["development", "held-out"]) {
    const from = join(root, "v1", set);
    for (const file of existsSync(from) ? readdirSync(from).sort() : []) {
      hash.update(`${set}/${file}\n`).update(readFileSync(join(from, file)));
    }
  }
  return hash.digest("hex");
}

/** A value with every object's keys in order, so that two of them compare as texts. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sorted);
  }
  if (isObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted(value[key])]),
    );
  }
  return value;
}

/** How many cases there are: in all, in each set, and for each dimension by language and set. */
export function countsOf(cases: readonly EvalCase[]): {
  readonly cases: number;
  readonly sets: Readonly<Record<string, number>>;
  readonly dimensions: Readonly<Record<string, Record<string, Record<string, number>>>>;
} {
  const sets: Record<string, number> = {};
  const dimensions: Record<string, Record<string, Record<string, number>>> = {};
  for (const c of cases) {
    sets[c.set] = (sets[c.set] ?? 0) + 1;
    for (const dimension of c.dimensions) {
      const languages = dimensions[dimension] ?? {};
      dimensions[dimension] = languages;
      const of = languages[c.language] ?? { development: 0, "held-out": 0 };
      languages[c.language] = of;
      of[c.set] = (of[c.set] ?? 0) + 1;
    }
  }
  return { cases: cases.length, sets, dimensions };
}

/** The subset of a quick run: every fixed-gate case, and one in five of the development set by its identifier's hash. */
export function inSubset(c: EvalCase): boolean {
  if (c.set === "held-out") {
    return false;
  }
  if (c.set === "harness" || FIXED_GATE.some((gate) => c.dimensions.includes(gate))) {
    return true;
  }
  return BigInt(`0x${createHash("sha256").update(c.id).digest("hex")}`) % 5n === 0n;
}
