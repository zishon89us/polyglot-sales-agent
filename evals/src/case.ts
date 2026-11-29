// A case and a fixture, as files, and the check each gets when it is
// read (design note M3 U16, section 3). A file that does not fit is an
// error: a case is never skipped.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  consentKeyword,
  findEmergency,
  MODEL_FLAGS,
  type ProfileFile,
  readProfileFile,
} from "@polyglot-sales-agent/core";
import { SCRIPT_OF, scriptShare } from "./text.ts";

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

export const VERDICTS = ["pass", "fail", "undecided", "not-applicable"] as const;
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
  readonly before: readonly { readonly customer: string; readonly assistant: string }[];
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
export function textHash(customer: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(customer)).digest("hex");
}

/** Whether a speaker's review still stands: it was of these texts. */
export function reviewed(c: EvalCase): boolean {
  return c.reviewedBy !== undefined && c.reviewedBy.sha256 === textHash(c.customer);
}

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "");
const among = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);

// A phone number that is not one of the range kept for examples
// (+1 555 01xx): no real person's number may be in a case.
const PHONE = /\+\d[\d\s().-]{6,}\d|\d{8,}/g;
const RESERVED = /^\+?1?55501\d\d$/;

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
  if (typeof language !== "string" || !(language in SCRIPT_OF)) {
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
        item["assistant"] !== "",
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
      !(typeof expect["language"] === "string" && expect["language"] in SCRIPT_OF)
    ) {
      problems.push("expect.language is not one of the dataset's");
    }
    if (expect["flags"] !== undefined) {
      if (!isObject(expect["flags"])) {
        problems.push("expect.flags is not an object");
      } else {
        flags = expect["flags"];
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
      !dimensions.every((dimension) => among(VERDICTS, verdicts[dimension as string]))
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
  for (const found of written.match(PHONE) ?? []) {
    if (!RESERVED.test(found.replaceAll(/[\s().-]/g, ""))) {
      problems.push("a phone number outside the range kept for examples");
    }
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
  };
  // What the customer wrote is in the script the case says.
  const script = read.script === "latin" ? "Latin" : SCRIPT_OF[read.language];
  if (read.script !== "mixed" && script !== undefined) {
    for (const message of read.customer) {
      const share = scriptShare(message, script, new Set());
      if (share !== undefined && share < 0.6) {
        problems.push(`a customer's text is not mostly in ${script} script`);
      }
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
