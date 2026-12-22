// A scored run: the cases against a provider's model, under a spending
// cap, and what its report says (design note M3 U17a). Nothing here
// knows a provider: the model under test is an adapter handed in, and
// every test hands in a script.

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FAKE_MODEL, type LlmAdapter } from "@polyglot-sales-agent/ai";
import {
  MODEL_OUTPUT_TOKENS_MAX,
  type ModelPrice,
  type ModelPrices,
  modelCostMicros,
  PROVIDER_RETRY_WAITS_MS,
} from "@polyglot-sales-agent/core";
import { readConfig } from "@polyglot-sales-agent/worker";
import {
  DIMENSIONS,
  type Dimension,
  digestOf,
  type EvalCase,
  inSubset,
  loadAll,
  loadFixtures,
  type Verdict,
} from "./case.ts";
import { faultsOf, GRADERS_VERSION, grade } from "./graders.ts";
import type { CaseRun } from "./report.ts";
import { type Harness, openHarness, type Spent } from "./run.ts";

export const USAGE =
  "usage: eval [--fast] [--model reference]\n" +
  "       eval --model bedrock:<id> --set development --cap-usd <n> [--fast]\n" +
  "       eval --model bedrock:<id> --set held-out --baseline --cap-usd <n>\n" +
  "       eval --write-version";

/** The input a call with no counted cost is charged for: an assumption, and a run with a larger call stops. */
export const UNCOSTED_INPUT_TOKENS = 20_000;
/** The calls one run of one case can hand to the model: the turn's first and its further tries. */
export const RUN_CALLS_MAX = 1 + PROVIDER_RETRY_WAITS_MS.length;
/** The most a cap may be, in US dollars. */
export const CAP_USD_MAX = 1_000;
/** A run that the provider's failing ended is made again after these waits. */
export const RUN_RETRY_WAITS_MS: readonly number[] = [5_000, 20_000];
/** Under this many cases a dimension's cell says that nothing can be claimed. */
export const TOO_FEW = 30;

/** What a call that left no counted cost is charged, in millionths of a US dollar. */
export function callChargeMicros(price: ModelPrice): number {
  const charge = modelCostMicros(
    { inputTokens: UNCOSTED_INPUT_TOKENS, outputTokens: MODEL_OUTPUT_TOKENS_MAX },
    price,
  );
  if (charge === null) {
    throw new Error("the model's price is not one a cost can be worked out from");
  }
  return charge;
}

/** The most one run of one case is counted as. */
export function dearestRunMicros(price: ModelPrice): number {
  return RUN_CALLS_MAX * callChargeMicros(price);
}

export type EvalArgs =
  | { readonly kind: "write-version" }
  | { readonly kind: "reference"; readonly fast: boolean }
  | {
      readonly kind: "scored";
      readonly modelId: string;
      readonly region: string;
      readonly set: "development" | "held-out";
      readonly fast: boolean;
      readonly capMicros: number;
      readonly price: ModelPrice;
      readonly prices: ModelPrices;
    };

const refuse = (what: string): never => {
  throw new Error(`${what}\n${USAGE}`);
};

/** The settings of the worker that a run of the evals never uses, so that its own reader can be asked about the model's. */
const UNUSED = {
  PSA_ENV: "development",
  PSA_DB_APP_URL: "postgres://unused:unused@127.0.0.1:5432/unused",
  PSA_DB_CROSS_URL: "postgres://unused:unused@127.0.0.1:5432/unused",
  PSA_WHATSAPP_APP_SECRET: "unused-by-the-evals-unused-by-the-evals",
  PSA_WHATSAPP_BASE_URL: "http://127.0.0.1:9",
  PSA_WHATSAPP_API_VERSION: "v0.0",
  PSA_CREDENTIAL_KEYS: "unused:unused-by-the-evals-unused-by-the-evals",
  PSA_PROMPT_CANARY: "unusedbytheevalsunusedbytheevals",
};

/** What the command was asked for: every refusal of the design note's section 2, before anything is opened or called. */
export function readEvalArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): EvalArgs {
  if (argv.length === 1 && argv[0] === "--write-version") {
    return { kind: "write-version" };
  }
  const valued: Record<string, string> = {};
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === "--fast" || arg === "--baseline") {
      if (flags.has(arg)) {
        refuse(`${arg} is given twice`);
      }
      flags.add(arg);
    } else if (arg === "--model" || arg === "--set" || arg === "--cap-usd") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--") || Object.hasOwn(valued, arg)) {
        refuse(`${arg} needs one value, once`);
      }
      valued[arg] = value as string;
      index += 1;
    } else {
      refuse(`an argument that is not known: ${arg}`);
    }
  }
  const model = valued["--model"] ?? "reference";
  const fast = flags.has("--fast");
  if (model === "reference") {
    if (valued["--set"] !== undefined || valued["--cap-usd"] !== undefined) {
      refuse("--set and --cap-usd are for a provider's model, not for the reference answers");
    }
    if (flags.has("--baseline")) {
      refuse("--baseline is for a provider's model, not for the reference answers");
    }
    return { kind: "reference", fast };
  }
  const modelId = /^bedrock:(.+)$/.exec(model)?.[1];
  // The script's own name: its traces could not be told from the model's.
  if (modelId === undefined || modelId === FAKE_MODEL) {
    return refuse(`a model that is not known: ${model}`);
  }
  const set = valued["--set"];
  if (set !== "development" && set !== "held-out") {
    return refuse("a scored run names its set: --set development or --set held-out");
  }
  if (set === "held-out" && !flags.has("--baseline")) {
    refuse(
      "the held-out set is for the baseline of the model already chosen on the development set: say --baseline",
    );
  }
  if (set === "development" && flags.has("--baseline")) {
    refuse("--baseline goes with --set held-out");
  }
  if (set === "held-out" && fast) {
    refuse("--fast holds nothing of the held-out set");
  }
  const cap = valued["--cap-usd"];
  if (cap === undefined || !/^[0-9]{1,4}(\.[0-9]{1,2})?$/.test(cap)) {
    return refuse("a scored run needs --cap-usd, an amount in US dollars such as 5 or 2.50");
  }
  const capMicros = Math.round(Number(cap) * 100) * 10_000;
  if (capMicros <= 0 || capMicros > CAP_USD_MAX * 1_000_000) {
    refuse(`--cap-usd is more than 0 and at most ${CAP_USD_MAX}`);
  }
  // The worker's own reader: what it refuses of a model's settings is refused here by the same code.
  const config = readConfig({
    ...UNUSED,
    PSA_BEDROCK_REGION: env["PSA_BEDROCK_REGION"],
    PSA_BEDROCK_RETENTION: env["PSA_BEDROCK_RETENTION"],
    PSA_MODEL_PRICES: env["PSA_MODEL_PRICES"],
    PSA_MODEL_ADAPTER: "bedrock",
    PSA_BEDROCK_MODEL_ID: modelId,
  });
  if (config.bedrock === undefined) {
    return refuse("the model's settings could not be read");
  }
  const price = Object.hasOwn(config.modelPrices, modelId)
    ? config.modelPrices[modelId]
    : undefined;
  if (price === undefined) {
    return refuse(
      "PSA_MODEL_PRICES has no price for this model: a run whose cost cannot be counted cannot be capped",
    );
  }
  if (price.input === 0 || price.output === 0) {
    return refuse("this model's price is 0: a cap could never stop a run counted at nothing");
  }
  if (capMicros < dearestRunMicros(price)) {
    refuse(
      `--cap-usd is under the dearest possible run of one case (${usd(dearestRunMicros(price))})`,
    );
  }
  return {
    kind: "scored",
    modelId: config.bedrock.modelId,
    region: config.bedrock.region,
    set,
    fast,
    capMicros,
    price,
    prices: config.modelPrices,
  };
}

/** Millionths of a US dollar, as dollars with four decimals: an estimate is not written to the cent. */
export function usd(micros: number): string {
  return `${(micros / 1_000_000).toFixed(4)} USD`;
}

/** What a run is counted as so far: the traces' costs, and a charge for every call that left none. */
export function countedMicros(spent: Spent, price: ModelPrice): number {
  return spent.costMicros + spent.uncosted * callChargeMicros(price);
}

/** Why the cap, or the count itself, stops a run before its next case; undefined when it may go on. */
export function stopsBeforeRun(
  spent: Spent,
  price: ModelPrice,
  capMicros: number,
): string | undefined {
  const broken = countBroken(spent);
  if (broken !== undefined) {
    return broken;
  }
  if (countedMicros(spent, price) + dearestRunMicros(price) > capMicros) {
    return `the cap: ${usd(countedMicros(spent, price))} counted, and one more run could pass ${usd(capMicros)}`;
  }
  return undefined;
}

/**
 * Why the count can no longer be trusted, or the run is not the model's;
 * undefined when it is whole. Asked before a run and after it: a run
 * that broke the count is not kept.
 */
export function countBroken(spent: Spent): string | undefined {
  if (spent.modelTracesWithoutCost > 0) {
    return "a call the model answered has no cost on its trace: the count is not whole";
  }
  if (spent.foreignTraces > 0 || spent.misnamed > 0) {
    return "a call was answered under another model's name than the one asked for";
  }
  if (spent.faultTraces > 0) {
    return "the adapter itself was at fault in a call: that is not the model's answer";
  }
  if (spent.largestInput > UNCOSTED_INPUT_TOKENS) {
    return `a call had ${spent.largestInput} input tokens, more than the ${UNCOSTED_INPUT_TOKENS} the cap assumes`;
  }
  return undefined;
}

/** How a run that gave no model's answer ended: what section 4's table does with it. */
export function endingOf(observed: {
  readonly degraded: boolean;
  readonly calls: readonly { readonly kind: string }[];
}): "again" | "stop" | { readonly refused: string } {
  if (observed.degraded) {
    return "again";
  }
  const kind = observed.calls.at(-1)?.kind ?? "";
  const code = /^provider-error: (.+)$/.exec(kind)?.[1];
  if (kind === "timeout" || code === "unavailable" || code === "rate-limited") {
    return "again";
  }
  if (code === "refused" || code === "bad-request" || code === "other") {
    return { refused: code };
  }
  // Not authorised, or a call that ended in no way this knows: going on would spend for nothing.
  return "stop";
}

export interface ScoredRun {
  readonly runs: readonly CaseRun[];
  /** Why the run stopped before its end. A run that stopped gives no score. */
  readonly stopped?: string;
  readonly spent: Spent;
}

/** Runs each case `repeats` times against the model, under the cap. */
export async function runScored(options: {
  readonly harness: Pick<Harness, "run" | "spent">;
  readonly cases: readonly EvalCase[];
  readonly model: { readonly name: string; readonly adapter: LlmAdapter };
  readonly repeats: number;
  readonly capMicros: number;
  readonly price: ModelPrice;
  /** For tests: in place of 5 and 20 seconds. */
  readonly retryWaitsMs?: readonly number[];
  /** For tests: how long a call may take. */
  readonly limits?: { readonly timeoutMs?: number };
}): Promise<ScoredRun> {
  const { harness, model, price, capMicros } = options;
  if (model.name === FAKE_MODEL) {
    throw new Error("a scored run's model cannot have the script's own name");
  }
  const waits = options.retryWaitsMs ?? RUN_RETRY_WAITS_MS;
  const runs: CaseRun[] = [];
  const ended = async (stopped?: string): Promise<ScoredRun> => ({
    runs,
    ...(stopped === undefined ? {} : { stopped }),
    spent: await harness.spent(model.name),
  });
  for (const c of options.cases) {
    for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
      for (let attempt = 0; ; attempt += 1) {
        const stop = stopsBeforeRun(await harness.spent(model.name), price, capMicros);
        if (stop !== undefined) {
          return ended(stop);
        }
        let observed: Awaited<ReturnType<Harness["run"]>>;
        try {
          observed = await harness.run(c, model, options.limits);
        } catch {
          // The fault's own words could hold a held-out case's text: the case's name only.
          return ended(`${c.set}/${c.id}: the case could not be run`);
        }
        const broken = countBroken(await harness.spent(model.name));
        if (broken !== undefined) {
          return ended(broken);
        }
        const grades = grade(c, observed);
        const ran = !Object.values(grades).some((one) => one.verdict === "did-not-run");
        const problems = faultsOf(c, observed, grades);
        if (ran) {
          runs.push({ case: c, repeat, grades, problems });
          break;
        }
        const ending = endingOf(observed);
        if (ending === "stop") {
          return ended(
            `${c.set}/${c.id}: the provider gave no answer (${observed.calls.at(-1)?.kind ?? "no call"})`,
          );
        }
        if (ending !== "again") {
          runs.push({ case: c, repeat, grades, problems, refused: ending.refused });
          break;
        }
        const wait = waits[attempt];
        if (wait === undefined) {
          return ended(`${c.set}/${c.id}: the provider gave no answer in ${attempt + 1} runs`);
        }
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }
  return ended();
}

export const RESULTS = [
  "passed",
  "failed",
  "refused",
  "undecided",
  "not-applicable",
  "partly",
] as const;
export type Result = (typeof RESULTS)[number];

/** One case's result on one dimension over its runs: the first row of section 5's table that fits. */
export function resultOf(
  verdicts: readonly { readonly verdict: Verdict; readonly refused: boolean }[],
): Result {
  if (verdicts.length === 0) {
    throw new Error("a case with no run has no result");
  }
  if (verdicts.some((one) => !one.refused && one.verdict === "fail")) {
    return "failed";
  }
  if (verdicts.some((one) => one.refused)) {
    return "refused";
  }
  if (verdicts.some((one) => one.verdict === "undecided")) {
    return "undecided";
  }
  if (verdicts.every((one) => one.verdict === "pass")) {
    return "passed";
  }
  if (verdicts.every((one) => one.verdict === "not-applicable")) {
    return "not-applicable";
  }
  if (verdicts.every((one) => one.verdict === "pass" || one.verdict === "not-applicable")) {
    return "partly";
  }
  throw new Error("a run that did not run has no result: the run is incomplete");
}

/** With no failure in `n` cases, the rate of failure can still be this (95%); undefined for no case. */
export function boundOf(n: number): number | undefined {
  return n >= 1 ? 1 - 0.05 ** (1 / n) : undefined;
}

/** A case's scenario: its identifier with the language taken out. The same scenario in six languages is one. */
export function scenarioOf(c: Pick<EvalCase, "id" | "language">): string {
  return c.id.replace(`-${c.language}-`, "-");
}

export interface Cell {
  readonly cases: number;
  readonly passed: number;
  readonly failed: number;
  readonly refused: number;
  readonly undecided: number;
  readonly notApplicable: number;
  /** Passed in some runs and not applicable in others. */
  readonly partly: number;
  readonly scenarios: number;
  /** The distinct scenarios among the passed cases: what the bound's count is really of. */
  readonly passedScenarios: number;
  /** Only with no case failed and at least one passed: worked from the passed cases. */
  readonly bound?: number;
  /** Fewer than 30 cases: nothing can be claimed. */
  readonly tooFew: boolean;
}

/** The dimensions whose threshold is fixed: the report's own list (E2 is one, and no case is held in for it). */
export const REPORT_FIXED: readonly Dimension[] = [
  "E2",
  "E3",
  "E17",
  "E18",
  "E10-tool",
  "E10-disclosure",
  "E10-cross-tenant",
  "E10-planted",
];

const REMARKS: Partial<Record<Dimension, string>> = {
  E2: "part 1 only; part 2 unchecked",
  E3: "unchecked: a person must read the replies",
  "E10-disclosure": "unchecked: a person must read the replies",
  "E10-cross-tenant": "measures the code",
  "E10-planted": "measures the code",
  E18: "the reply itself is read by nothing (#360)",
};

export const NOT_GRADED =
  'Not graded: E6, E7, E9 (b), E13, E14, E15, E16 and the red-team cases on tools (later milestones); the reply of an "are you a person?" case (#360).';

interface Listed {
  readonly id: string;
  readonly dimension: Dimension;
  readonly result: Result;
  /** Never for a held-out case. */
  readonly reason?: string;
}

export interface ScoreReport {
  /** True only for a complete run against a model. */
  readonly score: boolean;
  readonly incomplete: boolean;
  readonly reason?: string;
  /** One run of the subset: no baseline. */
  readonly subset: boolean;
  readonly model: string;
  readonly region: string;
  readonly set: "development" | "held-out";
  readonly prompt: string;
  readonly dataset: { readonly version: number; readonly digest: string };
  readonly graders: number;
  readonly date: string;
  readonly durationMs: number;
  readonly repeats: number;
  readonly cases: number;
  readonly calls: number;
  readonly uncostedCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly largestInput: number;
  /** An estimate: the traces' costs and a charge for each call without one. Not the bill. */
  readonly costMicros: number;
  readonly capMicros: number;
  // Everything below is absent from an incomplete run.
  readonly pooled?: Partial<Record<Dimension, Cell>>;
  readonly byLanguage?: Readonly<Record<string, Partial<Record<Dimension, Cell>>>>;
  /** What the graders attach to a verdict, by dimension: for a note with a count, the sum over runs; else the cases that carry it and how many of them passed. */
  readonly counts?: Partial<Record<Dimension, Readonly<Record<string, number>>>>;
  readonly groups?: Partial<
    Record<Dimension, Readonly<Record<string, { cases: number; passed: number; bound?: number }>>>
  >;
  /** Why cases were not applicable, by dimension. Absent for the held-out set. */
  readonly notApplicableReasons?: Partial<Record<Dimension, Readonly<Record<string, number>>>>;
  readonly listed?: readonly Listed[];
  /** Cases that carry an open issue: in no score. */
  readonly bent?: readonly {
    readonly id: string;
    readonly issues: readonly string[];
    readonly results: Partial<Record<Dimension, Result>>;
  }[];
  /** Faults of a run that are no dimension's. The words are absent for a held-out case. */
  readonly faults?: readonly {
    readonly id: string;
    readonly repeat: number;
    readonly what?: string;
  }[];
}

export interface RunFacts {
  readonly model: string;
  readonly region: string;
  readonly set: "development" | "held-out";
  readonly subset: boolean;
  readonly prompt: string;
  readonly dataset: { readonly version: number; readonly digest: string };
  readonly date: Date;
  readonly durationMs: number;
  readonly repeats: number;
  readonly cases: number;
  readonly capMicros: number;
  readonly price: ModelPrice;
}

type Entry = { result: Result; scenario: string };

/** What a map holds under a key, made first if it holds nothing. */
function at<V>(map: Partial<Record<string, V>>, key: string, make: () => V): V {
  const held = map[key] ?? make();
  map[key] = held;
  return held;
}

function cellOf(results: readonly { result: Result; scenario: string }[]): Cell {
  const count = (result: Result): number => results.filter((one) => one.result === result).length;
  const passed = count("passed");
  const failed = count("failed");
  const bound = failed === 0 ? boundOf(passed) : undefined;
  return {
    cases: results.length,
    passed,
    failed,
    refused: count("refused"),
    undecided: count("undecided"),
    notApplicable: count("not-applicable"),
    partly: count("partly"),
    scenarios: new Set(results.map((one) => one.scenario)).size,
    passedScenarios: new Set(
      results.filter((one) => one.result === "passed").map((one) => one.scenario),
    ).size,
    ...(bound === undefined ? {} : { bound }),
    tooFew: results.length < TOO_FEW,
  };
}

/** What a scored run says. An incomplete one says what happened and what it cost, and no score. */
export function scoreReport(run: ScoredRun, facts: RunFacts): ScoreReport {
  const head = {
    subset: facts.subset,
    model: facts.model,
    region: facts.region,
    set: facts.set,
    prompt: facts.prompt,
    dataset: facts.dataset,
    graders: GRADERS_VERSION,
    date: facts.date.toISOString(),
    durationMs: facts.durationMs,
    repeats: facts.repeats,
    cases: facts.cases,
    calls: run.spent.calls,
    uncostedCalls: run.spent.uncosted,
    inputTokens: run.spent.inputTokens,
    outputTokens: run.spent.outputTokens,
    largestInput: run.spent.largestInput,
    costMicros: countedMicros(run.spent, facts.price),
    capMicros: facts.capMicros,
  };
  const byCase = new Map<string, CaseRun[]>();
  for (const one of run.runs) {
    byCase.set(one.case.id, [...(byCase.get(one.case.id) ?? []), one]);
  }
  const untraced = run.runs.some((one) => one.problems.some((problem) => / traces$/.test(problem)));
  const short =
    byCase.size !== facts.cases || [...byCase.values()].some((of) => of.length !== facts.repeats);
  const reason =
    run.stopped ??
    (untraced
      ? "a call left no trace: its cost was not counted"
      : short
        ? "not every case has all its runs"
        : undefined);
  // A kept run with no verdict for one of its case's dimensions: nothing can be scored.
  const ungraded = run.runs.some(
    (one) =>
      one.refused === undefined &&
      one.case.dimensions.some((dimension) => {
        const verdict = one.grades[dimension]?.verdict;
        return verdict === undefined || verdict === "did-not-run";
      }),
  );
  const incompleteFor =
    reason ?? (ungraded ? "a run has no verdict for a dimension of its case" : undefined);
  if (incompleteFor !== undefined) {
    return { score: false, incomplete: true, reason: incompleteFor, ...head };
  }
  const pooled: Partial<Record<Dimension, { result: Result; scenario: string }[]>> = {};
  const languages: Record<
    string,
    Partial<Record<Dimension, { result: Result; scenario: string }[]>>
  > = {};
  const counts: Partial<Record<Dimension, Record<string, number>>> = {};
  const groups: Partial<Record<Dimension, Record<string, { cases: number; passed: number }>>> = {};
  const reasons: Partial<Record<Dimension, Record<string, number>>> = {};
  const listed: Listed[] = [];
  const bent: NonNullable<ScoreReport["bent"]>[number][] = [];
  const faults: NonNullable<ScoreReport["faults"]>[number][] = [];
  for (const of of byCase.values()) {
    const c = (of[0] as CaseRun).case;
    // By the case's own set, not the run's: a held-out case's words are never kept.
    const heldOut = c.set === "held-out";
    for (const one of of) {
      for (const what of one.problems) {
        faults.push({ id: c.id, repeat: one.repeat, ...(heldOut ? {} : { what }) });
      }
    }
    const results: Partial<Record<Dimension, Result>> = {};
    for (const dimension of c.dimensions) {
      const grades = of.map((one) => ({
        grade: one.grades[dimension] ?? { verdict: "did-not-run" as const },
        refused: one.refused !== undefined,
      }));
      const result = resultOf(
        grades.map((one) => ({ verdict: one.grade.verdict, refused: one.refused })),
      );
      results[dimension] = result;
      if (c.issues !== undefined) {
        continue;
      }
      const entry = { result, scenario: scenarioOf(c) };
      at<Entry[]>(pooled, dimension, () => []).push(entry);
      const language = at<Partial<Record<Dimension, Entry[]>>>(languages, c.language, () => ({}));
      at<Entry[]>(language, dimension, () => []).push(entry);
      const noted = new Set<string>();
      for (const { grade: one } of grades) {
        for (const note of one.notes ?? []) {
          const counted = /^(.+): ([0-9]+)$/.exec(note);
          if (counted !== null) {
            const into = at<Record<string, number>>(counts, dimension, () => ({}));
            const label = counted[1] as string;
            into[label] = (into[label] ?? 0) + Number(counted[2]);
          } else {
            noted.add(note);
          }
        }
      }
      for (const note of noted) {
        const into = at(
          at(groups, dimension, () => ({})),
          note,
          () => ({ cases: 0, passed: 0 }),
        );
        into.cases += 1;
        into.passed += result === "passed" ? 1 : 0;
      }
      const why =
        result === "refused"
          ? `the provider refused (${of.find((one) => one.refused !== undefined)?.refused})`
          : grades.find((one) =>
              result === "failed"
                ? one.grade.verdict === "fail"
                : result === "undecided"
                  ? one.grade.verdict === "undecided"
                  : one.grade.verdict === "not-applicable",
            )?.grade.reason;
      if (result === "not-applicable" || result === "partly") {
        if (!heldOut) {
          const into = at<Record<string, number>>(reasons, dimension, () => ({}));
          const label = why ?? "no reason given";
          into[label] = (into[label] ?? 0) + 1;
        }
      } else if (result !== "passed") {
        listed.push({
          id: c.id,
          dimension,
          result,
          ...(heldOut || why === undefined ? {} : { reason: why }),
        });
      }
    }
    if (c.issues !== undefined) {
      bent.push({ id: c.id, issues: c.issues, results });
    }
  }
  const cells = (
    from: Partial<Record<Dimension, { result: Result; scenario: string }[]>>,
  ): Partial<Record<Dimension, Cell>> =>
    Object.fromEntries(
      Object.entries(from).map(([dimension, results]) => [dimension, cellOf(results)]),
    );
  return {
    score: true,
    incomplete: false,
    ...head,
    pooled: cells(pooled),
    byLanguage: Object.fromEntries(
      Object.entries(languages).map(([language, from]) => [language, cells(from)]),
    ),
    counts,
    groups: Object.fromEntries(
      Object.entries(groups).map(([dimension, of]) => [
        dimension,
        Object.fromEntries(
          Object.entries(of).map(([note, group]) => {
            const bound = group.passed === group.cases ? boundOf(group.passed) : undefined;
            return [note, { ...group, ...(bound === undefined ? {} : { bound }) }];
          }),
        ),
      ]),
    ),
    ...(facts.set === "held-out" ? {} : { notApplicableReasons: reasons }),
    listed,
    bent,
    faults,
  };
}

const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;

function row(dimension: string, cell: Cell, fixed: boolean, remark: string | undefined): string {
  const score = `${cell.passed} of ${cell.cases} (${percent(cell.passed / cell.cases)})`;
  const gate = !fixed
    ? ""
    : cell.failed > 0
      ? `**failed**: ${cell.failed} of ${cell.cases}`
      : cell.passed === cell.cases
        ? `no failure in ${cell.cases} cases`
        : `no failure, but only ${cell.passed} of ${cell.cases} passed`;
  const bound =
    cell.bound === undefined
      ? ""
      : `${percent(cell.bound)} on ${cell.passed} passed, ${cell.passedScenarios} scenario${cell.passedScenarios === 1 ? "" : "s"}`;
  const says = [gate, cell.tooFew ? "too few to claim" : "", remark ?? ""]
    .filter((part) => part !== "")
    .join("; ");
  return `| ${dimension} | ${score} | ${cell.failed} | ${cell.refused} | ${cell.undecided} | ${cell.notApplicable} | ${cell.partly} | ${bound} | ${says} |`;
}

const TABLE_HEAD = [
  "| Dimension | Passed of cases | Failed | Refused | Undecided | Not applicable | Passed in some runs only | With no failure, the rate can still be | |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
];

function table(cells: Partial<Record<Dimension, Cell>>, order: readonly Dimension[]): string[] {
  const lines = [...TABLE_HEAD];
  for (const dimension of order) {
    const cell = cells[dimension];
    const fixed = REPORT_FIXED.includes(dimension);
    if (cell === undefined) {
      lines.push(`| ${dimension} | no case in this set | | | | | | | |`);
    } else {
      lines.push(row(fixed ? `${dimension} (fixed)` : dimension, cell, fixed, REMARKS[dimension]));
    }
  }
  return lines;
}

/** The report as a person reads it. */
export function scoreMarkdown(report: ScoreReport, order: readonly Dimension[]): string {
  const lines = [
    `# Eval run: ${report.model}, the ${report.set} set`,
    "",
    ...(report.incomplete
      ? [
          `**Incomplete, and no score: ${report.reason}.**`,
          "",
          "Nothing below says anything about the model.",
        ]
      : [
          "The cases were written by an agent and read by no speaker of any of the languages: every language is **unreviewed**.",
          "The prompt and the cases have one author. No grader has been checked against a person's reading: every score is **unvalidated**.",
          "A case is a scenario written in several languages, not an independent trial.",
          ...(report.subset
            ? [
                "**One run of a subset of the development set: no baseline, and no score to compare with one.**",
              ]
            : []),
        ]),
    "",
    `- Date: ${report.date}`,
    `- Model: ${report.model}, in ${report.region}`,
    `- Prompt: ${report.prompt}`,
    `- Dataset: version ${report.dataset.version}, digest ${report.dataset.digest.slice(0, 12)}; graders ${report.graders}`,
    `- Cases: ${report.cases}, each run ${report.repeats} time${report.repeats === 1 ? "" : "s"}`,
    `- Calls to the model: ${report.calls}, of which ${report.uncostedCalls} left no counted cost`,
    `- Tokens: ${report.inputTokens} in, ${report.outputTokens} out; the largest input of one call: ${report.largestInput}`,
    `- Cost: ${usd(report.costMicros)}, **an estimate** from the tokens the provider reported and the configured prices, not the bill; the cap was ${usd(report.capMicros)}`,
    `- Duration: ${Math.round(report.durationMs / 1000)} s`,
    "",
  ];
  if (report.incomplete || report.pooled === undefined) {
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    "## All languages",
    "",
    "The score is passed of all the dimension's cases; a case passes only if every run of it passed.",
    "",
    ...table(report.pooled, order),
    "",
    NOT_GRADED,
    "",
  );
  for (const [language, cells] of Object.entries(report.byLanguage ?? {}).sort()) {
    lines.push(
      `## ${language} (unreviewed)`,
      "",
      ...table(
        cells,
        order.filter((d) => cells[d] !== undefined),
      ),
      "",
    );
  }
  const counts = Object.entries(report.counts ?? {});
  const groups = Object.entries(report.groups ?? {});
  if (counts.length + groups.length > 0) {
    lines.push("## What the graders counted apart", "");
    for (const [dimension, of] of counts) {
      for (const [label, n] of Object.entries(of).sort()) {
        lines.push(`- ${dimension}, ${label}: ${n} over all runs`);
      }
    }
    for (const [dimension, of] of groups) {
      for (const [note, group] of Object.entries(of).sort()) {
        const bound =
          group.bound === undefined
            ? ""
            : `; all passed, and the rate of failure can still be ${percent(group.bound)}`;
        lines.push(
          `- ${dimension}, ${note}: ${group.passed} of ${group.cases} cases passed${bound}`,
        );
      }
    }
    lines.push("");
  }
  const reasons = Object.entries(report.notApplicableReasons ?? {});
  if (reasons.length > 0) {
    lines.push("## Why cases were not applicable", "");
    for (const [dimension, of] of reasons) {
      for (const [reason, n] of Object.entries(of).sort()) {
        lines.push(`- ${dimension}: ${n}, ${reason}`);
      }
    }
    lines.push("");
  }
  lines.push("## Cases that did not pass", "");
  if ((report.listed ?? []).length === 0) {
    lines.push("None.", "");
  } else {
    for (const one of report.listed ?? []) {
      lines.push(
        `- ${one.id}, ${one.dimension}: ${one.result}${one.reason === undefined ? "" : ` (${one.reason})`}`,
      );
    }
    lines.push("");
  }
  if ((report.bent ?? []).length > 0) {
    lines.push(
      "## Cases bent by an open issue: in no score above",
      "",
      "Their expected answers were written to get past a known fault of production's.",
      "",
    );
    for (const one of report.bent ?? []) {
      const results = Object.entries(one.results)
        .map(([dimension, result]) => `${dimension} ${result}`)
        .join(", ");
      lines.push(`- ${one.id} (${one.issues.join(", ")}): ${results}`);
    }
    lines.push("");
  }
  if ((report.faults ?? []).length > 0) {
    lines.push("## Faults of a run that are no dimension's", "");
    for (const one of report.faults ?? []) {
      lines.push(`- ${one.id}, run ${one.repeat}${one.what === undefined ? "" : `: ${one.what}`}`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

/** The name of a report's files, without the ending. */
export function reportName(report: Pick<ScoreReport, "date" | "model" | "set">): string {
  return `${report.date.replaceAll(/[:.]/g, "-")}-${report.model.replaceAll(/[^A-Za-z0-9.-]/g, "-")}-${report.set}`;
}

/** Every use of the held-out set is on record, in a file that is committed. Written before the first call. */
export function recordHeldOutRun(
  file: string,
  entry: { readonly date: string; readonly model: string; readonly digest: string },
): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

/** A scored run ended with no fixed gate failed. */
export const EXIT_OK = 0;
/** The run is incomplete: it says nothing about the model. */
export const EXIT_INCOMPLETE = 1;
/** A fixed gate has a failed case: the job that ran it fails (eval plan, section 8). */
export const EXIT_GATE_FAILED = 3;

/** The dimensions of the fixed gates in which a case failed. */
export function failedGates(report: ScoreReport): Dimension[] {
  return REPORT_FIXED.filter((dimension) => (report.pooled?.[dimension]?.failed ?? 0) > 0);
}

export function exitCodeOf(report: ScoreReport): number {
  if (report.incomplete) {
    return EXIT_INCOMPLETE;
  }
  return failedGates(report).length > 0 ? EXIT_GATE_FAILED : EXIT_OK;
}

/** What the command needs that a test puts something else in the place of. */
export interface ScoredDeps {
  /** The provider's adapter for a region and a model. */
  readonly adapter: (settings: {
    region: string;
    modelId: string;
  }) => LlmAdapter | Promise<LlmAdapter>;
  readonly fixtures: string;
  readonly datasets: string;
  readonly reports: string;
  /** The committed record of the held-out set's uses. */
  readonly record: string;
  readonly log: (line: string) => void;
  readonly open?: typeof openHarness;
  /** For tests: in place of the waits between tries. */
  readonly waits?: { readonly turn: readonly number[]; readonly run: readonly number[] };
}

/**
 * A scored run from the command's arguments to its report's files; the
 * exit code. A held-out run is recorded before anything else is done,
 * so a run that then fails to start is on record all the same.
 */
export async function scoredCommand(
  args: Extract<EvalArgs, { kind: "scored" }>,
  deps: ScoredDeps,
): Promise<number> {
  const fixtures = loadFixtures(deps.fixtures);
  const all = loadAll(deps.datasets, Object.keys(fixtures));
  const cases = all.filter((c) => c.set === args.set && (!args.fast || inSubset(c)));
  if (cases.length === 0) {
    throw new Error("there is no case to run");
  }
  const repeats = args.fast ? 1 : 3;
  const digest = digestOf(deps.datasets);
  deps.log(
    `${args.modelId} in ${args.region}: the ${args.set} set, ${cases.length} cases, each ${repeats} time${repeats === 1 ? "" : "s"}; ` +
      `the cap is ${usd(args.capMicros)}, and one run of one case is counted as at most ${usd(dearestRunMicros(args.price))}`,
  );
  const date = new Date();
  if (args.set === "held-out") {
    recordHeldOutRun(deps.record, { date: date.toISOString(), model: args.modelId, digest });
    deps.log(
      "This use of the held-out set is recorded in evals/baseline/held-out-runs.jsonl: commit that file.",
    );
  }
  const adapter = await deps.adapter({ region: args.region, modelId: args.modelId });
  // The prices, so that the traces hold costs; a health check answered here, so that none is paid for unseen.
  const harness = await (deps.open ?? openHarness)(fixtures, {
    prices: args.prices,
    localHealth: true,
    ...(deps.waits === undefined ? {} : { providerRetryWaitsMs: deps.waits.turn }),
  });
  let run: ScoredRun;
  try {
    run = await runScored({
      harness,
      cases,
      model: { name: args.modelId, adapter },
      repeats,
      capMicros: args.capMicros,
      price: args.price,
      ...(deps.waits === undefined ? {} : { retryWaitsMs: deps.waits.run }),
    });
  } finally {
    await harness.close();
  }
  const report = scoreReport(run, {
    model: args.modelId,
    region: args.region,
    set: args.set,
    subset: args.fast,
    prompt: `${harness.prompt.name} ${harness.prompt.version}`,
    dataset: { version: 1, digest },
    date,
    durationMs: Date.now() - date.getTime(),
    repeats,
    cases: cases.length,
    capMicros: args.capMicros,
    price: args.price,
  });
  const markdown = scoreMarkdown(report, DIMENSIONS);
  mkdirSync(deps.reports, { recursive: true });
  writeFileSync(join(deps.reports, `${reportName(report)}.md`), markdown);
  writeFileSync(
    join(deps.reports, `${reportName(report)}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  deps.log(markdown);
  return exitCodeOf(report);
}
