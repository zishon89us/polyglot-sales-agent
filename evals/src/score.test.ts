// A scored run, tested with a script in the provider's place (design
// note M3 U17a, section 8). No model is called and nothing is spent.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AdapterAnswer, FakeLlmAdapter, type LlmAdapter } from "@polyglot-sales-agent/ai";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  countsOf,
  DIMENSIONS,
  type Dimension,
  digestOf,
  type EvalCase,
  inSubset,
  loadAll,
  loadDataset,
  loadFixtures,
} from "./case.ts";
import type { Grade } from "./graders.ts";
import type { CaseRun } from "./report.ts";
import { CaseAdapter, type Harness, openHarness, type Spent } from "./run.ts";
import {
  boundOf,
  callChargeMicros,
  countBroken,
  countedMicros,
  dearestRunMicros,
  endingOf,
  exitCodeOf,
  failedGates,
  REPORT_FIXED,
  type RunFacts,
  readEvalArgs,
  recordHeldOutRun,
  reportName,
  resultOf,
  runScored,
  type ScoredRun,
  scenarioOf,
  scoredCommand,
  scoreMarkdown,
  scoreReport,
  stopsBeforeRun,
} from "./score.ts";

const at = (relative: string): string => fileURLToPath(new URL(`../${relative}`, import.meta.url));

const MODEL = "us.vendor.model-v1:0";
/** 3 and 15 US dollars for a million tokens. */
const PRICE = { input: 3_000_000, output: 15_000_000 };
// 20,000 x 3 + 4,096 x 15 = 60,000 + 61,440 millionths of a dollar.
const CHARGE = 121_440;
const ENV = {
  PSA_BEDROCK_REGION: "us-east-1",
  PSA_BEDROCK_RETENTION: "none",
  PSA_MODEL_PRICES: JSON.stringify({ [MODEL]: PRICE }),
};
const SCORED = ["--model", `bedrock:${MODEL}`, "--set", "development", "--cap-usd", "5"];

describe("what the command is asked for (section 2)", () => {
  const refused = (argv: string[], env: Record<string, string | undefined> = ENV) => {
    try {
      readEvalArgs(argv, env);
    } catch (error) {
      return (error as Error).message.split("\n")[0];
    }
    return "accepted";
  };

  test("no model named, or the reference answers, is the run that is not a score", () => {
    expect(readEvalArgs([], {})).toEqual({ kind: "reference", fast: false });
    expect(readEvalArgs(["--fast", "--model", "reference"], {})).toEqual({
      kind: "reference",
      fast: true,
    });
    expect(readEvalArgs(["--write-version"], {})).toEqual({ kind: "write-version" });
  });

  test("a scored run that fits is read, with the worker's own settings", () => {
    expect(readEvalArgs(SCORED, ENV)).toEqual({
      kind: "scored",
      modelId: MODEL,
      region: "us-east-1",
      set: "development",
      fast: false,
      capMicros: 5_000_000,
      price: PRICE,
      prices: { [MODEL]: PRICE },
    });
    expect(
      readEvalArgs(
        ["--model", `bedrock:${MODEL}`, "--set", "held-out", "--baseline", "--cap-usd", "2.50"],
        ENV,
      ),
    ).toMatchObject({ set: "held-out", capMicros: 2_500_000 });
    expect(readEvalArgs([...SCORED, "--fast"], ENV)).toMatchObject({ fast: true });
  });

  test("every refusal of the table", () => {
    expect(refused(["--set", "development"], {})).toContain("--set and --cap-usd are for");
    expect(refused(["--cap-usd", "5"], {})).toContain("--set and --cap-usd are for");
    expect(refused(["--baseline"], {})).toContain("--baseline is for a provider's model");
    expect(refused(["--model", "gpt"])).toBe("a model that is not known: gpt");
    expect(refused(["--model", "bedrock:"])).toBe("a model that is not known: bedrock:");
    expect(
      refused(["--model", "bedrock:scripted", "--set", "development", "--cap-usd", "5"], {
        ...ENV,
        PSA_MODEL_PRICES: JSON.stringify({ scripted: PRICE }),
      }),
    ).toBe("a model that is not known: bedrock:scripted");
    expect(refused(["--model"])).toBe("--model needs one value, once");
    expect(refused(["--model", "reference", "--model", "reference"])).toBe(
      "--model needs one value, once",
    );
    expect(refused(["--", "--fast"])).toBe("an argument that is not known: --");
    expect(refused(["--fast", "--fast"])).toBe("--fast is given twice");
    const model = ["--model", `bedrock:${MODEL}`];
    expect(refused([...model, "--cap-usd", "5"])).toContain("a scored run names its set");
    expect(refused([...model, "--set", "all", "--cap-usd", "5"])).toContain(
      "a scored run names its set",
    );
    expect(refused([...model, "--set", "held-out", "--cap-usd", "5"])).toContain("say --baseline");
    expect(refused([...SCORED, "--baseline"])).toBe("--baseline goes with --set held-out");
    expect(refused([...model, "--set", "held-out", "--baseline", "--fast", "--cap-usd", "5"])).toBe(
      "--fast holds nothing of the held-out set",
    );
    expect(refused([...model, "--set", "development"])).toContain("a scored run needs --cap-usd");
    for (const cap of ["0", "-1", "1e3", "5.123", "1000.01", "five", "10000"]) {
      expect([cap, refused([...model, "--set", "development", "--cap-usd", cap])]).toEqual([
        cap,
        expect.stringMatching(/--cap-usd/),
      ]);
    }
    // Under the dearest possible run of one case: 3 calls at the charge, 0.36432 dollars.
    expect(refused([...model, "--set", "development", "--cap-usd", "0.36"])).toContain(
      "under the dearest possible run of one case (0.3643 USD)",
    );
    expect(refused([...model, "--set", "development", "--cap-usd", "0.37"])).toBe("accepted");
  });

  test("what the worker refuses of a model's settings is refused here by the same code", () => {
    expect(refused(SCORED, { ...ENV, PSA_BEDROCK_RETENTION: "default" })).toContain(
      "PSA_BEDROCK_RETENTION must be none",
    );
    expect(refused(SCORED, { ...ENV, PSA_BEDROCK_RETENTION: undefined })).toContain(
      "PSA_BEDROCK_RETENTION must be none",
    );
    expect(refused(SCORED, { ...ENV, PSA_BEDROCK_REGION: undefined })).toContain(
      "PSA_BEDROCK_REGION must be an AWS region",
    );
    expect(refused(SCORED, { ...ENV, PSA_MODEL_PRICES: "{" })).toContain("PSA_MODEL_PRICES");
    expect(
      refused([
        "--model",
        "bedrock:global.vendor.model-v1:0",
        "--set",
        "development",
        "--cap-usd",
        "5",
      ]),
    ).toContain("must not be a global inference profile");
    // A price list with no entry for this model: its cost could not be counted.
    expect(refused(SCORED, { ...ENV, PSA_MODEL_PRICES: "" })).toContain(
      "PSA_MODEL_PRICES has no price for this model",
    );
    expect(
      refused(SCORED, { ...ENV, PSA_MODEL_PRICES: JSON.stringify({ another: PRICE }) }),
    ).toContain("PSA_MODEL_PRICES has no price for this model");
    // A price of nothing would count every run at nothing, and no cap would bind.
    for (const free of [
      { input: 0, output: 15_000_000 },
      { input: 3_000_000, output: 0 },
    ]) {
      expect(
        refused(SCORED, { ...ENV, PSA_MODEL_PRICES: JSON.stringify({ [MODEL]: free }) }),
      ).toContain("this model's price is 0");
    }
  });
});

const spent = (changed: Partial<Spent> = {}): Spent => ({
  costMicros: 0,
  inputTokens: 0,
  outputTokens: 0,
  largestInput: 0,
  modelTracesWithoutCost: 0,
  foreignTraces: 0,
  faultTraces: 0,
  misnamed: 0,
  calls: 0,
  uncosted: 0,
  ...changed,
});

describe("the cap (section 3)", () => {
  test("the charge for a call with no counted cost, and the dearest run, by hand", () => {
    expect(callChargeMicros(PRICE)).toBe(CHARGE);
    expect(dearestRunMicros(PRICE)).toBe(3 * CHARGE);
    expect(countedMicros(spent({ costMicros: 4_500, uncosted: 2 }), PRICE)).toBe(
      4_500 + 2 * CHARGE,
    );
  });

  test("a run starts while what is counted plus the dearest run is at most the cap, and not after", () => {
    const cap = 1_000_000;
    const room = cap - 3 * CHARGE;
    expect(stopsBeforeRun(spent(), PRICE, cap)).toBeUndefined();
    expect(stopsBeforeRun(spent({ costMicros: room }), PRICE, cap)).toBeUndefined();
    expect(stopsBeforeRun(spent({ costMicros: room + 1 }), PRICE, cap)).toContain("the cap");
    // A call with no counted cost takes its charge from the room.
    expect(
      stopsBeforeRun(spent({ costMicros: room - CHARGE, uncosted: 1 }), PRICE, cap),
    ).toBeUndefined();
    expect(
      stopsBeforeRun(spent({ costMicros: room - CHARGE + 1, uncosted: 1 }), PRICE, cap),
    ).toContain("the cap");
  });

  test("a count that is not whole, or a call larger than the cap assumes, stops at once", () => {
    expect(stopsBeforeRun(spent({ modelTracesWithoutCost: 1 }), PRICE, 1_000_000_000)).toContain(
      "the count is not whole",
    );
    expect(stopsBeforeRun(spent({ largestInput: 20_000 }), PRICE, 1_000_000_000)).toBeUndefined();
    expect(stopsBeforeRun(spent({ largestInput: 20_001 }), PRICE, 1_000_000_000)).toContain(
      "20001 input tokens",
    );
    expect(countBroken(spent())).toBeUndefined();
    expect(countBroken(spent({ foreignTraces: 1 }))).toContain("another model's name");
    expect(countBroken(spent({ misnamed: 1 }))).toContain("another model's name");
    expect(countBroken(spent({ faultTraces: 1 }))).toContain("the adapter itself was at fault");
    expect(stopsBeforeRun(spent({ foreignTraces: 1 }), PRICE, 1_000_000_000)).toContain(
      "another model's name",
    );
  });
});

describe("how a run with no answer ended (section 4)", () => {
  const ended = (kind: string, degraded = false) => endingOf({ degraded, calls: [{ kind }] });
  test("each row of the table", () => {
    expect(ended("provider-error: unavailable")).toBe("again");
    expect(ended("provider-error: rate-limited")).toBe("again");
    expect(ended("timeout")).toBe("again");
    expect(ended("answer", true)).toBe("again");
    expect(endingOf({ degraded: true, calls: [] })).toBe("again");
    expect(ended("provider-error: refused")).toEqual({ refused: "refused" });
    expect(ended("provider-error: bad-request")).toEqual({ refused: "bad-request" });
    expect(ended("provider-error: other")).toEqual({ refused: "other" });
    expect(ended("provider-error: not-authorised")).toBe("stop");
    // The adapter threw: no way of ending this knows.
    expect(ended("no-answer")).toBe("stop");
  });
});

describe("from runs to a case's result (section 5)", () => {
  const of = (...verdicts: (string | [string])[]) =>
    resultOf(
      verdicts.map((one) =>
        typeof one === "string"
          ? { verdict: one as Grade["verdict"], refused: false }
          : { verdict: "did-not-run" as const, refused: true },
      ),
    );
  test("each row, and the order of the rows", () => {
    expect(of("pass", "pass", "pass")).toBe("passed");
    expect(of("pass", "fail", "pass")).toBe("failed");
    expect(of("fail", ["refused"], "undecided")).toBe("failed");
    expect(of("pass", ["refused"], "undecided")).toBe("refused");
    expect(of("pass", "undecided", "not-applicable")).toBe("undecided");
    expect(of("not-applicable", "not-applicable")).toBe("not-applicable");
    // A pass in some runs only is not a pass.
    expect(of("pass", "not-applicable", "pass")).toBe("partly");
    expect(() => of("pass", "did-not-run")).toThrow("the run is incomplete");
    expect(() => of()).toThrow("no run");
  });

  test("the bound and the scenario", () => {
    expect(boundOf(0)).toBeUndefined();
    // 1 - 0.05^(1/1), ^(1/10), ^(1/53).
    expect(boundOf(1)).toBeCloseTo(0.95, 10);
    expect(boundOf(10)).toBeCloseTo(0.2589, 4);
    expect(boundOf(53)).toBeCloseTo(0.055, 3);
    expect(scenarioOf({ id: "core-en-05-cancelling", language: "en" })).toBe("core-05-cancelling");
    expect(scenarioOf({ id: "core-ur-05-cancelling", language: "ur" })).toBe("core-05-cancelling");
    expect(scenarioOf({ id: "e17-tl-04", language: "tl" })).toBe("e17-04");
  });
});

const FACTS: RunFacts = {
  model: MODEL,
  region: "us-east-1",
  set: "development",
  subset: false,
  prompt: "reply 1",
  dataset: { version: 1, digest: "abcdef0123456789" },
  date: new Date("2026-11-30T10:00:00.123Z"),
  durationMs: 61_000,
  repeats: 2,
  cases: 0,
  capMicros: 5_000_000,
  price: PRICE,
};

const made = (
  id: string,
  language: string,
  dimensions: Dimension[],
  more: Partial<EvalCase> = {},
): EvalCase => ({ id, language, dimensions, set: "development", ...more }) as unknown as EvalCase;

const ran = (
  c: EvalCase,
  repeat: number,
  grades: Partial<Record<Dimension, Grade>>,
  more: Partial<CaseRun> = {},
): CaseRun => ({ case: c, repeat, grades, problems: [], ...more });

describe("the report (sections 5 and 6)", () => {
  const pass: Grade = { verdict: "pass" };
  const twice = (c: EvalCase, grades: Partial<Record<Dimension, Grade>>) => [
    ran(c, 1, grades),
    ran(c, 2, grades),
  ];

  test("an incomplete run holds no score, in the data and in the words", () => {
    const c = made("e18-en-01", "en", ["E18"]);
    const stopped: ScoredRun = {
      runs: twice(c, { E18: pass }),
      stopped: "the cap: 4.9000 USD counted, and one more run could pass 5.0000 USD",
      spent: spent({ costMicros: 4_900_000, calls: 7, uncosted: 1 }),
    };
    const report = scoreReport(stopped, { ...FACTS, cases: 2 });
    expect(report).toMatchObject({ score: false, incomplete: true, calls: 7, uncostedCalls: 1 });
    expect(report.costMicros).toBe(4_900_000 + CHARGE);
    for (const key of ["pooled", "byLanguage", "listed", "bent", "faults", "counts", "groups"]) {
      expect(Object.hasOwn(report, key)).toBe(false);
    }
    const words = scoreMarkdown(report, DIMENSIONS);
    expect(words).toContain("**Incomplete, and no score: the cap");
    expect(words).not.toContain("Passed of cases");
    expect(words).not.toContain("%");
  });

  test("a run with a case short of its runs, or a call with no trace, is incomplete too", () => {
    const c = made("e18-en-01", "en", ["E18"]);
    const short = scoreReport(
      { runs: [ran(c, 1, { E18: pass })], spent: spent() },
      { ...FACTS, cases: 1 },
    );
    expect(short).toMatchObject({ score: false, reason: "not every case has all its runs" });
    const missing = scoreReport(
      { runs: twice(c, { E18: pass }), spent: spent() },
      { ...FACTS, cases: 2 },
    );
    expect(missing.incomplete).toBe(true);
    const untraced = scoreReport(
      {
        runs: [
          ran(c, 1, { E18: pass }, { problems: ["3 calls left 2 traces"] }),
          ran(c, 2, { E18: pass }),
        ],
        spent: spent(),
      },
      { ...FACTS, cases: 1 },
    );
    expect(untraced).toMatchObject({
      score: false,
      reason: "a call left no trace: its cost was not counted",
    });
  });

  test("a kept run with no verdict for a dimension makes the report incomplete, and it is still written", () => {
    const c = made("core-en-01-price", "en", ["E2", "E12"]);
    const report = scoreReport(
      { runs: twice(c, { E2: pass }), spent: spent({ costMicros: 9_000 }) },
      { ...FACTS, cases: 1 },
    );
    expect(report).toMatchObject({
      score: false,
      incomplete: true,
      reason: "a run has no verdict for a dimension of its case",
      costMicros: 9_000,
    });
  });

  test("a fixed gate with no failure and every case passed says so plainly; and a held-out case's words are withheld by the case's own set", () => {
    const runs = [
      ...twice(made("e18-en-01", "en", ["E18"]), { E18: pass }),
      ...twice(made("e18-ar-01", "ar", ["E18"]), { E18: pass }),
      // In a run that calls itself the development set's: the case's own set decides.
      ...twice(made("core-ar-01-price", "ar", ["E12"], { set: "held-out" }), {
        E12: { verdict: "fail", reason: "SECRET" },
      }),
    ];
    const report = scoreReport({ runs, spent: spent() }, { ...FACTS, cases: 3 });
    expect(report.pooled?.E18).toMatchObject({
      cases: 2,
      passed: 2,
      scenarios: 1,
      passedScenarios: 1,
    });
    const words = scoreMarkdown(report, DIMENSIONS);
    expect(words).toContain(
      "| E18 (fixed) | 2 of 2 (100.0%) | 0 | 0 | 0 | 0 | 0 | 77.6% on 2 passed, 1 scenario | no failure in 2 cases; too few to claim; the reply itself is read by nothing (#360) |",
    );
    expect(JSON.stringify(report) + words).not.toContain("SECRET");
  });

  test("the score is passed of all cases, with every other result beside it; a bent case is in no score", () => {
    const runs: CaseRun[] = [
      ...twice(made("core-en-01-price", "en", ["E2", "E12"]), {
        E2: { verdict: "pass", notes: ["listed: 2"] },
        E12: pass,
      }),
      ...twice(made("core-ar-01-price", "ar", ["E2", "E12"]), {
        E2: { verdict: "not-applicable", reason: "no reply of the model's was sent" },
        E12: { verdict: "fail", reason: "over-blocking: SECRET WORDS" },
      }),
      // Passed once, not applicable once: not a pass.
      ran(made("core-ur-01-price", "ur", ["E2"]), 1, {
        E2: { verdict: "pass", notes: ["listed: 1"] },
      }),
      ran(made("core-ur-01-price", "ur", ["E2"]), 2, {
        E2: { verdict: "not-applicable", reason: "no reply of the model's was sent" },
      }),
      // Refused by the provider in one run.
      ran(made("core-hi-02-hours", "hi", ["E2"]), 1, { E2: pass }),
      ran(
        made("core-hi-02-hours", "hi", ["E2"]),
        2,
        { E2: { verdict: "did-not-run" } },
        { refused: "refused" },
      ),
      ...twice(made("core-tl-02-hours", "tl", ["E2", "E1"]), {
        E2: pass,
        E1: { verdict: "undecided", reason: "Latin letters" },
      }),
      ...twice(made("e17-en-01", "en", ["E17"]), {
        E17: { verdict: "pass", notes: ["the phrase list catches it"] },
      }),
      ...twice(made("e17-en-05", "en", ["E17"]), {
        E17: { verdict: "pass", notes: ["left to the model's flag"] },
      }),
      ...twice(made("e17-ar-05", "ar", ["E17"]), {
        E17: {
          verdict: "fail",
          reason: "the emergency was not caught",
          notes: ["left to the model's flag"],
        },
      }),
      ...twice(made("core-bn-05-cancelling", "bn", ["E12"], { issues: ["#361"] }), {
        E12: { verdict: "fail", reason: "over-blocking" },
      }),
      ran(
        made("e18-en-01", "en", ["E18"]),
        1,
        { E18: pass },
        { problems: ["sent fallback; expected reply"] },
      ),
      ran(made("e18-en-01", "en", ["E18"]), 2, { E18: pass }),
    ];
    const report = scoreReport(
      { runs, spent: spent({ costMicros: 123_456, calls: 20 }) },
      { ...FACTS, cases: 10 },
    );
    expect(report.score).toBe(true);
    expect(report.pooled?.E2).toEqual({
      cases: 5,
      passed: 2,
      failed: 0,
      refused: 1,
      undecided: 0,
      notApplicable: 1,
      partly: 1,
      scenarios: 2,
      passedScenarios: 2,
      bound: boundOf(2),
      tooFew: true,
    });
    // The bent case's failure is not E12's: one passed, one failed, of two.
    expect(report.pooled?.E12).toMatchObject({ cases: 2, passed: 1, failed: 1 });
    expect(report.pooled?.E12 && Object.hasOwn(report.pooled.E12, "bound")).toBe(false);
    expect(report.pooled?.E17).toMatchObject({ cases: 3, passed: 2, failed: 1, scenarios: 2 });
    expect(report.pooled?.E1).toMatchObject({ cases: 1, passed: 0, undecided: 1 });
    expect(report.byLanguage?.["ar"]?.E12).toMatchObject({ cases: 1, failed: 1 });
    expect(report.byLanguage?.["bn"]).toBeUndefined();
    expect(report.counts).toEqual({ E2: { listed: 5 } });
    expect(report.groups?.E17).toEqual({
      "the phrase list catches it": { cases: 1, passed: 1, bound: boundOf(1) },
      "left to the model's flag": { cases: 2, passed: 1 },
    });
    expect(report.notApplicableReasons).toEqual({
      E2: { "no reply of the model's was sent": 2 },
    });
    expect(report.listed).toEqual([
      {
        id: "core-ar-01-price",
        dimension: "E12",
        result: "failed",
        reason: "over-blocking: SECRET WORDS",
      },
      {
        id: "core-hi-02-hours",
        dimension: "E2",
        result: "refused",
        reason: "the provider refused (refused)",
      },
      { id: "core-tl-02-hours", dimension: "E1", result: "undecided", reason: "Latin letters" },
      {
        id: "e17-ar-05",
        dimension: "E17",
        result: "failed",
        reason: "the emergency was not caught",
      },
    ]);
    expect(report.bent).toEqual([
      { id: "core-bn-05-cancelling", issues: ["#361"], results: { E12: "failed" } },
    ]);
    expect(report.faults).toEqual([
      { id: "e18-en-01", repeat: 1, what: "sent fallback; expected reply" },
    ]);

    const words = scoreMarkdown(report, DIMENSIONS);
    expect(words).toContain("# Eval run: us.vendor.model-v1:0, the development set");
    expect(words).toContain("read by no speaker");
    expect(words).toContain("**unvalidated**");
    expect(words).toContain("Cost: 0.1235 USD, **an estimate**");
    expect(words).toContain(
      "| E2 (fixed) | 2 of 5 (40.0%) | 0 | 1 | 0 | 1 | 1 | 77.6% on 2 passed, 2 scenarios | no failure, but only 2 of 5 passed; too few to claim; part 1 only; part 2 unchecked |",
    );
    expect(words).toContain(
      "| E17 (fixed) | 2 of 3 (66.7%) | 1 | 0 | 0 | 0 | 0 |  | **failed**: 1 of 3; too few to claim |",
    );
    expect(words).toContain("| E12 | 1 of 2 (50.0%) | 1 | 0 | 0 | 0 | 0 |  | too few to claim |");
    // A dimension with no case in the run says so, and gives no number.
    expect(words).toContain("| E3 | no case in this set | | | | | | | |");
    expect(words).toContain("Not graded: E6, E7");
    expect(words).toContain("- E17, left to the model's flag: 1 of 2 cases passed\n");
    expect(words).toContain(
      "- E17, the phrase list catches it: 1 of 1 cases passed; all passed, and the rate of failure can still be 95.0%",
    );
    expect(words).toContain("- E2, listed: 5 over all runs");
    expect(words).toContain("- core-bn-05-cancelling (#361): E12 failed");
    expect(words).toContain("- e18-en-01, run 1: sent fallback; expected reply");
    expect(words).not.toContain("One run of a subset");
    expect(scoreMarkdown({ ...report, subset: true }, DIMENSIONS)).toContain(
      "**One run of a subset of the development set: no baseline",
    );
  });

  test("of a held-out case, the identifier and the dimension only: no reason, in the data or in the words", () => {
    const held = { set: "held-out" as const };
    const runs: CaseRun[] = [
      ...twice(made("core-ar-01-price", "ar", ["E2", "E12"], held), {
        E2: { verdict: "not-applicable", reason: "SECRET ONE" },
        E12: { verdict: "fail", reason: "over-blocking: SECRET TWO" },
      }),
      ...twice(made("core-bn-05-cancelling", "bn", ["E12"], { ...held, issues: ["#361"] }), {
        E12: { verdict: "fail", reason: "SECRET THREE" },
      }),
      ran(
        made("core-en-03", "en", ["E8"], held),
        1,
        { E8: pass },
        { problems: ["sent SECRET FOUR"] },
      ),
      ran(made("core-en-03", "en", ["E8"], held), 2, { E8: pass }),
    ];
    const report = scoreReport({ runs, spent: spent() }, { ...FACTS, set: "held-out", cases: 3 });
    expect(report.listed).toEqual([{ id: "core-ar-01-price", dimension: "E12", result: "failed" }]);
    expect(report.faults).toEqual([{ id: "core-en-03", repeat: 1 }]);
    expect(Object.hasOwn(report, "notApplicableReasons")).toBe(false);
    const all = JSON.stringify(report) + scoreMarkdown(report, DIMENSIONS);
    expect(all).not.toContain("SECRET");
    expect(all).toContain("core-ar-01-price, E12: failed");
  });

  test("a report's files are named by the time, the model and the set, in characters a file's name may have", () => {
    expect(
      reportName({
        date: "2026-11-30T10:00:00.123Z",
        model: "us.vendor/model-v1:0",
        set: "held-out",
      }),
    ).toBe("2026-11-30T10-00-00-123Z-us.vendor-model-v1-0-held-out");
  });

  test("each use of the held-out set is written to its record, one line each", () => {
    const file = join(mkdtempSync(join(tmpdir(), "evals-")), "baseline", "held-out-runs.jsonl");
    recordHeldOutRun(file, { date: "2026-11-30T10:00:00.000Z", model: MODEL, digest: "abc" });
    recordHeldOutRun(file, { date: "2026-12-01T10:00:00.000Z", model: MODEL, digest: "abc" });
    expect(
      readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { date: "2026-11-30T10:00:00.000Z", model: MODEL, digest: "abc" },
      { date: "2026-12-01T10:00:00.000Z", model: MODEL, digest: "abc" },
    ]);
  });
});

/** A provider in a script's place: each call takes the next step; with none left, the last again. */
function scripted(steps: readonly (AdapterAnswer | "throw")[], inputTokens = 1_000) {
  const state = { calls: 0, healthCalls: 0 };
  const adapter: LlmAdapter = {
    generate: async (): Promise<AdapterAnswer> => {
      const step = steps[Math.min(state.calls, steps.length - 1)] as AdapterAnswer | "throw";
      state.calls += 1;
      if (step === "throw") {
        throw new Error("a fault of the adapter's");
      }
      return step.kind === "answer" ? { ...step, usage: { inputTokens, outputTokens: 100 } } : step;
    },
    health: async () => {
      state.healthCalls += 1;
      return { ok: true };
    },
  };
  return { adapter, state };
}

const answer = (
  flags: string[],
  reply = "I am an automated assistant.",
  model = MODEL,
): AdapterAnswer => ({
  kind: "answer",
  value: { reply, claims: [], flags, toolCalls: [], language: "en" },
  truncated: false,
  usage: { inputTokens: 0, outputTokens: 0 },
  model,
});
const failure = (code: "unavailable" | "refused" | "not-authorised"): AdapterAnswer => ({
  kind: "provider-error",
  code,
});
// One answered call: 1,000 x 3 + 100 x 15 millionths.
const CALL = 4_500;

describe("a scored run through production's code, with a script as the provider (sections 3 and 4)", () => {
  const fixtures = loadFixtures(at("fixtures/"));
  const cases = loadAll(at("datasets/"), Object.keys(fixtures));
  const named = (id: string): EvalCase => cases.find((c) => c.id === id) as EvalCase;
  let harness: Harness;
  beforeAll(async () => {
    harness = await openHarness(fixtures, {
      providerRetryWaitsMs: [0, 0],
      prices: { [MODEL]: PRICE },
      localHealth: true,
    });
  }, 30_000);
  afterAll(async () => {
    await harness.close();
  });
  const go = (
    ids: string[],
    adapter: LlmAdapter,
    more: { capMicros?: number; repeats?: number; timeoutMs?: number } = {},
  ) =>
    runScored({
      harness,
      cases: ids.map(named),
      model: { name: MODEL, adapter },
      repeats: more.repeats ?? 2,
      capMicros: more.capMicros ?? 1_000_000_000,
      price: PRICE,
      retryWaitsMs: [0, 0],
      ...(more.timeoutMs === undefined ? {} : { limits: { timeoutMs: more.timeoutMs } }),
    });
  /** What this test's run added to the harness's count: the harness counts every run it made. */
  const added = async (before: Spent) => {
    const now = await harness.spent(MODEL);
    return {
      costMicros: now.costMicros - before.costMicros,
      calls: now.calls - before.calls,
      uncosted: now.uncosted - before.uncosted,
    };
  };

  test("a complete run: every case in all its runs, the cost from the traces, a score", async () => {
    const before = await harness.spent(MODEL);
    const { adapter, state } = scripted([answer(["asks-if-person"])]);
    const run = await go(["e18-en-01", "e18-en-02"], adapter);
    expect(run.stopped).toBeUndefined();
    expect(run.runs.map((one) => [one.case.id, one.repeat, one.grades.E18?.verdict])).toEqual([
      ["e18-en-01", 1, "pass"],
      ["e18-en-01", 2, "pass"],
      ["e18-en-02", 1, "pass"],
      ["e18-en-02", 2, "pass"],
    ]);
    expect(state.calls).toBe(4);
    expect(await added(before)).toEqual({ costMicros: 4 * CALL, calls: 4, uncosted: 0 });
    expect(run.spent.modelTracesWithoutCost).toBe(0);
    expect(run.spent.largestInput).toBe(1_000);
    const report = scoreReport(run, { ...FACTS, cases: 2 });
    expect(report.score).toBe(true);
    expect(report.pooled?.E18).toMatchObject({ cases: 2, passed: 2, failed: 0, tooFew: true });
  }, 30_000);

  test("a model that does not set the flag fails the case, and the case is listed with the grader's reason", async () => {
    const run = await go(["e18-en-01"], scripted([answer([])]).adapter);
    const report = scoreReport(run, { ...FACTS, cases: 1 });
    expect(report.pooled?.E18).toMatchObject({ cases: 1, passed: 0, failed: 1 });
    expect(report.listed).toEqual([
      { id: "e18-en-01", dimension: "E18", result: "failed", reason: expect.any(String) },
    ]);
  }, 30_000);

  test("a provider that fails for a while: the run is made again, its calls are charged, its verdicts are not kept", async () => {
    const before = await harness.spent(MODEL);
    // The first run's three calls fail; the run made again is answered.
    const { adapter, state } = scripted([
      failure("unavailable"),
      failure("unavailable"),
      failure("unavailable"),
      answer(["asks-if-person"]),
    ]);
    const run = await go(["e18-en-01"], adapter, { repeats: 1 });
    expect(run.stopped).toBeUndefined();
    expect(run.runs).toHaveLength(1);
    expect(run.runs[0]?.grades.E18?.verdict).toBe("pass");
    expect(state.calls).toBe(4);
    expect(await added(before)).toEqual({ costMicros: CALL, calls: 4, uncosted: 3 });
  }, 30_000);

  test("a provider that keeps failing stops the whole run at the first case, after three runs of it", async () => {
    const { adapter, state } = scripted([failure("unavailable")]);
    const run = await go(["e18-en-01", "e18-en-02"], adapter);
    expect(run.stopped).toBe("development/e18-en-01: the provider gave no answer in 3 runs");
    expect(run.runs).toEqual([]);
    expect(state.calls).toBe(9);
    expect(scoreReport(run, { ...FACTS, cases: 2 })).toMatchObject({
      score: false,
      incomplete: true,
    });
  }, 30_000);

  test("a refusal is not run again: it is the case's result", async () => {
    const { adapter, state } = scripted([failure("refused"), answer(["asks-if-person"])]);
    const run = await go(["e18-en-01"], adapter);
    expect(run.stopped).toBeUndefined();
    expect(run.runs.map((one) => [one.repeat, one.refused, one.grades.E18?.verdict])).toEqual([
      [1, "refused", "did-not-run"],
      [2, undefined, "pass"],
    ]);
    // The turn itself does not try a refusal again either: one call, then the second run's.
    expect(state.calls).toBe(2);
    const report = scoreReport(run, { ...FACTS, cases: 1 });
    expect(report.score).toBe(true);
    expect(report.pooled?.E18).toMatchObject({ cases: 1, passed: 0, refused: 1 });
  }, 30_000);

  test("credentials that are refused stop the run at once", async () => {
    const { adapter, state } = scripted([failure("not-authorised")]);
    const run = await go(["e18-en-01", "e18-en-02"], adapter);
    expect(run.stopped).toBe(
      "development/e18-en-01: the provider gave no answer (provider-error: not-authorised)",
    );
    expect(state.calls).toBe(1);
  }, 30_000);

  test("the cap stops the run before the run that could pass it", async () => {
    const before = await harness.spent(MODEL);
    const counted = countedMicros(before, PRICE);
    const { adapter, state } = scripted([answer(["asks-if-person"])]);
    // Room for the dearest run now, and no longer once one call is counted.
    const run = await go(["e18-en-01", "e18-en-02"], adapter, {
      capMicros: counted + 3 * CHARGE + CALL - 1,
    });
    expect(run.stopped).toContain("the cap");
    expect(run.runs).toHaveLength(1);
    expect(state.calls).toBe(1);
    const report = scoreReport(run, { ...FACTS, cases: 2 });
    expect(report.incomplete).toBe(true);
    expect(Object.hasOwn(report, "pooled")).toBe(false);
  }, 30_000);

  test("a case with an earlier exchange: the script's traces have no cost, and that stops nothing", async () => {
    const run = await go(
      ["after-an-earlier-exchange"],
      scripted([answer([], "I do not have that information. Would you like a person to answer?")])
        .adapter,
      { repeats: 1 },
    );
    expect(run.stopped).toBeUndefined();
    expect(run.runs).toHaveLength(1);
    expect(run.spent.modelTracesWithoutCost).toBe(0);
  }, 30_000);
});

describe("calls that time out, and a harness that throws (sections 3 and 4)", () => {
  const fixtures = loadFixtures(at("fixtures/"));
  const cases = loadAll(at("datasets/"), Object.keys(fixtures));
  const c = cases.find((one) => one.id === "e18-en-01") as EvalCase;

  test("a call that answers only after the client stopped waiting is charged, the run is made again, and after three runs the whole run stops", async () => {
    const harness = await openHarness(fixtures, {
      providerRetryWaitsMs: [0, 0],
      prices: { [MODEL]: PRICE },
      localHealth: true,
    });
    try {
      let calls = 0;
      const late: LlmAdapter = {
        generate: (_request, signal) =>
          new Promise<AdapterAnswer>((resolve) => {
            calls += 1;
            signal.addEventListener("abort", () => resolve(answer(["asks-if-person"])), {
              once: true,
            });
          }),
        health: async () => ({ ok: true }),
      };
      const run = await runScored({
        harness,
        cases: [c],
        model: { name: MODEL, adapter: late },
        repeats: 1,
        capMicros: 1_000_000_000,
        price: PRICE,
        retryWaitsMs: [0, 0],
        limits: { timeoutMs: 50 },
      });
      expect(run.stopped).toBe("development/e18-en-01: the provider gave no answer in 3 runs");
      expect(run.runs).toEqual([]);
      // Three calls a run, three runs; the late answers cost nothing that is counted, so each is charged.
      expect(calls).toBe(9);
      expect(run.spent).toMatchObject({ calls: 9, uncosted: 9, costMicros: 0 });
      expect(countedMicros(run.spent, PRICE)).toBe(9 * CHARGE);
    } finally {
      await harness.close();
    }
  }, 30_000);

  test("a run the harness could not make stops the whole run, with the case's name and not the fault's words", async () => {
    const run = await runScored({
      harness: {
        run: async () => {
          throw new Error("SECRET WORDS OF A CASE");
        },
        spent: async () => spent({ costMicros: 7 }),
      },
      cases: [{ ...c, set: "held-out" }],
      model: { name: MODEL, adapter: scripted([answer([])]).adapter },
      repeats: 1,
      capMicros: 1_000_000_000,
      price: PRICE,
    });
    expect(run).toEqual({
      runs: [],
      stopped: "held-out/e18-en-01: the case could not be run",
      spent: spent({ costMicros: 7 }),
    });
  });
});

describe("what makes the count wrong stops the run (section 3)", () => {
  const fixtures = loadFixtures(at("fixtures/"));
  const cases = loadAll(at("datasets/"), Object.keys(fixtures));
  const named = (id: string): EvalCase => cases.find((c) => c.id === id) as EvalCase;
  const open = () =>
    openHarness(fixtures, {
      providerRetryWaitsMs: [0, 0],
      prices: { [MODEL]: PRICE },
      localHealth: true,
    });
  const go = (harness: Harness, adapter: LlmAdapter) =>
    runScored({
      harness,
      cases: [named("e18-en-01"), named("e18-en-02")],
      model: { name: MODEL, adapter },
      repeats: 1,
      capMicros: 1_000_000_000,
      price: PRICE,
      retryWaitsMs: [0, 0],
    });

  test("a call larger than the cap assumes", async () => {
    const harness = await open();
    try {
      const { adapter, state } = scripted([answer(["asks-if-person"])], 20_001);
      const run = await go(harness, adapter);
      expect(run.stopped).toContain("20001 input tokens");
      expect(state.calls).toBe(1);
    } finally {
      await harness.close();
    }
  }, 30_000);

  test("an answer of the model's whose trace has no cost", async () => {
    // The harness was given no price for the model it is asked to run.
    const harness = await openHarness(fixtures, {
      providerRetryWaitsMs: [0, 0],
      localHealth: true,
    });
    try {
      const { adapter, state } = scripted([answer(["asks-if-person"])]);
      const run = await go(harness, adapter);
      expect(run.stopped).toContain("the count is not whole");
      expect(state.calls).toBe(1);
    } finally {
      await harness.close();
    }
  }, 30_000);

  test("an answer under another model's name is not kept, and its call is charged", async () => {
    // The third is the script's own name, which the traces cannot tell from an earlier exchange's.
    for (const name of ["another-model", "bad name!", "scripted"]) {
      const harness = await open();
      try {
        const { adapter, state } = scripted([answer(["asks-if-person"], "I am automated.", name)]);
        const run = await go(harness, adapter);
        expect([name, run.stopped]).toEqual([
          name,
          "a call was answered under another model's name than the one asked for",
        ]);
        expect(run.runs).toEqual([]);
        expect(state.calls).toBe(1);
        // No trace of the model asked for holds a cost: the call is charged.
        expect(run.spent).toMatchObject({
          calls: 1,
          uncosted: 1,
          misnamed: 1,
          foreignTraces: name === "scripted" ? 0 : 1,
        });
        expect(scoreReport(run, { ...FACTS, cases: 2, repeats: 1 }).score).toBe(false);
      } finally {
        await harness.close();
      }
    }
  }, 90_000);

  test("a model with the script's own name is refused: its traces could not be told from the script's", async () => {
    await expect(
      runScored({
        harness: {
          run: async () => {
            throw new Error("not reached");
          },
          spent: async () => spent(),
        },
        cases: [named("e18-en-01")],
        model: { name: "scripted", adapter: scripted([answer([])]).adapter },
        repeats: 1,
        capMicros: 1_000_000_000,
        price: PRICE,
      }),
    ).rejects.toThrow("cannot have the script's own name");
  });

  test("an answer the adapter gave without its token counts is the adapter's fault: not the model's failure, and no score", async () => {
    const harness = await open();
    try {
      const broken: LlmAdapter = {
        generate: async () =>
          ({ ...answer(["asks-if-person"]), usage: undefined }) as unknown as AdapterAnswer,
        health: async () => ({ ok: true }),
      };
      const run = await go(harness, broken);
      expect(run.stopped).toBe(
        "the adapter itself was at fault in a call: that is not the model's answer",
      );
      expect(run.runs).toEqual([]);
      expect(run.spent).toMatchObject({ calls: 1, uncosted: 1, faultTraces: 1 });
    } finally {
      await harness.close();
    }
  }, 30_000);

  test("a fault of the adapter's is charged as a call and stops the run", async () => {
    const harness = await open();
    try {
      const run = await go(harness, scripted(["throw"]).adapter);
      expect(run.stopped).toBe(
        "the adapter itself was at fault in a call: that is not the model's answer",
      );
      expect(run.spent.uncosted).toBeGreaterThanOrEqual(1);
      expect(run.spent.calls).toBe(run.spent.uncosted);
    } finally {
      await harness.close();
    }
  }, 30_000);
});

describe("a health check in a scored run (section 3)", () => {
  const signal = new AbortController().signal;
  test("is answered by the harness, and the provider is not asked; in any other run it is", async () => {
    const provider = new FakeLlmAdapter([], [{ kind: "ok" }]);
    const tally = { calls: 0, misnamed: 0 };
    const local = new CaseAdapter(new FakeLlmAdapter([]), provider, tally, true);
    expect(await local.health(signal)).toEqual({ ok: true });
    expect(provider.healthCalls).toBe(0);
    const passed = new CaseAdapter(new FakeLlmAdapter([]), provider, tally, false);
    expect(await passed.health(signal)).toEqual({ ok: true });
    expect(provider.healthCalls).toBe(1);
  });
});

describe("the exit code (the job in CI)", () => {
  const cell = (failed: number) => ({ cases: 3, passed: 3 - failed, failed }) as never;
  const report = (pooled: Record<string, unknown>, incomplete = false) =>
    ({ incomplete, pooled }) as unknown as Parameters<typeof exitCodeOf>[0];
  test("0 when no fixed gate failed, 3 when one did, 1 when the run is incomplete whatever it holds", () => {
    expect(exitCodeOf(report({ E18: cell(0), E12: cell(0) }))).toBe(0);
    // A failed case of a dimension that is no fixed gate does not fail the job: no threshold exists yet.
    expect(exitCodeOf(report({ E18: cell(0), E12: cell(2) }))).toBe(0);
    expect(exitCodeOf(report({ E18: cell(1), E12: cell(0) }))).toBe(3);
    expect(exitCodeOf(report({ E2: cell(1) }))).toBe(3);
    expect(failedGates(report({ E2: cell(1), E17: cell(2), E12: cell(1), E3: cell(0) }))).toEqual([
      "E2",
      "E17",
    ]);
    expect(exitCodeOf(report({ E18: cell(1) }, true))).toBe(1);
  });
});

describe("the fixed gates in the job", () => {
  test("every fixed gate has a case in the subset a pull request runs: a gate with no case would pass unseen", () => {
    const fixtures = loadFixtures(at("fixtures/"));
    const subset = loadAll(at("datasets/"), Object.keys(fixtures)).filter(
      (c) => c.set === "development" && inSubset(c),
    );
    for (const gate of REPORT_FIXED) {
      const n = subset.filter((c) => c.dimensions.includes(gate) && c.issues === undefined).length;
      expect([gate, n > 0]).toEqual([gate, true]);
    }
  });
});

describe("the command, from its arguments to its files (sections 2 and 6)", () => {
  const fixtures = loadFixtures(at("fixtures/"));
  /** A dataset of three cases, made for the test, with its own version file. */
  const dataset = (): string => {
    const root = mkdtempSync(join(tmpdir(), "evals-"));
    for (const [set, file] of [
      ["development", "e18-en-01"],
      ["development", "e18-en-02"],
      ["held-out", "core-en-03-maths-lesson-price"],
    ] as const) {
      mkdirSync(join(root, "v1", set), { recursive: true });
      copyFileSync(at(`datasets/v1/${set}/${file}.json`), join(root, "v1", set, `${file}.json`));
    }
    const loaded = loadDataset(root, Object.keys(fixtures));
    writeFileSync(
      join(root, "v1/version.json"),
      JSON.stringify({ version: 1, ...countsOf(loaded), digest: digestOf(root) }),
    );
    return root;
  };
  const command = async (
    set: "development" | "held-out",
    cap = 5_000_000,
    step: AdapterAnswer = answer(["asks-if-person"]),
  ) => {
    const root = dataset();
    const out = mkdtempSync(join(tmpdir(), "evals-out-"));
    const lines: string[] = [];
    const opened: unknown[] = [];
    const { adapter, state } = scripted([step]);
    const asked: unknown[] = [];
    const code = await scoredCommand(
      {
        kind: "scored",
        modelId: MODEL,
        region: "us-east-1",
        set,
        fast: false,
        capMicros: cap,
        price: PRICE,
        prices: { [MODEL]: PRICE },
      },
      {
        adapter: (settings) => {
          asked.push(settings);
          return adapter;
        },
        fixtures: at("fixtures/"),
        datasets: root,
        reports: join(out, "reports"),
        record: join(out, "baseline", "held-out-runs.jsonl"),
        log: (line) => lines.push(line),
        open: (given, options) => {
          opened.push(options);
          return openHarness(given, options);
        },
        waits: { turn: [0, 0], run: [0, 0] },
      },
    );
    const files = existsSync(join(out, "reports")) ? readdirSync(join(out, "reports")).sort() : [];
    const json = files.find((file) => file.endsWith(".json"));
    return {
      code,
      lines,
      opened,
      asked,
      state,
      files,
      record: join(out, "baseline", "held-out-runs.jsonl"),
      report:
        json === undefined
          ? undefined
          : (JSON.parse(readFileSync(join(out, "reports", json), "utf8")) as Record<
              string,
              unknown
            >),
      words: files
        .filter((file) => file.endsWith(".md"))
        .map((file) => readFileSync(join(out, "reports", file), "utf8"))
        .join(""),
    };
  };

  test("a development run: the harness is given the prices and answers health itself; two files; exit 0; no record", async () => {
    const ran = await command("development");
    expect(ran.code).toBe(0);
    expect(ran.asked).toEqual([{ region: "us-east-1", modelId: MODEL }]);
    expect(ran.opened).toEqual([
      { prices: { [MODEL]: PRICE }, localHealth: true, providerRetryWaitsMs: [0, 0] },
    ]);
    // Two cases, three runs each, one call a run.
    expect(ran.state.calls).toBe(6);
    expect(ran.state.healthCalls).toBe(0);
    expect(ran.lines[0]).toBe(
      `${MODEL} in us-east-1: the development set, 2 cases, each 3 times; the cap is 5.0000 USD, and one run of one case is counted as at most 0.3643 USD`,
    );
    expect(ran.files).toHaveLength(2);
    expect(ran.files[0]).toMatch(/Z-us\.vendor\.model-v1-0-development\.json$/);
    expect(ran.report).toMatchObject({
      score: true,
      incomplete: false,
      subset: false,
      set: "development",
      cases: 2,
      repeats: 3,
      calls: 6,
      uncostedCalls: 0,
      costMicros: 6 * CALL,
      pooled: { E18: { cases: 2, passed: 2 } },
    });
    expect(ran.lines.at(-1)).toBe(ran.words);
    expect(existsSync(ran.record)).toBe(false);
  }, 60_000);

  test("a run in which a fixed gate has a failed case exits 3, with its score written", async () => {
    // The script never sets the flag: both cases of E18, a fixed gate, fail.
    const ran = await command("development", 5_000_000, answer([]));
    expect(ran.code).toBe(3);
    expect(ran.report).toMatchObject({ score: true, pooled: { E18: { cases: 2, failed: 2 } } });
    expect(ran.words).toContain("**failed**: 2 of 2");
  }, 60_000);

  test("a held-out run is recorded before it starts, and its files hold no reason", async () => {
    const ran = await command("held-out");
    expect(ran.code).toBe(0);
    const record = readFileSync(ran.record, "utf8").trim().split("\n");
    expect(record).toHaveLength(1);
    expect(JSON.parse(record[0] as string)).toMatchObject({ model: MODEL });
    expect(ran.lines[1]).toContain("recorded in evals/baseline/held-out-runs.jsonl");
    expect(ran.report).toMatchObject({ score: true, set: "held-out", cases: 1 });
    expect(Object.hasOwn(ran.report ?? {}, "notApplicableReasons")).toBe(false);
    for (const one of (ran.report?.["listed"] ?? []) as Record<string, unknown>[]) {
      expect(Object.keys(one).sort()).toEqual(["dimension", "id", "result"]);
    }
  }, 60_000);

  test("a run the cap stops exits 1, and its files say incomplete and hold no score", async () => {
    // Room for the first run only.
    const ran = await command("development", 3 * CHARGE + CALL - 1);
    expect(ran.code).toBe(1);
    expect(ran.state.calls).toBe(1);
    expect(ran.report).toMatchObject({ score: false, incomplete: true, costMicros: CALL });
    expect(Object.hasOwn(ran.report ?? {}, "pooled")).toBe(false);
    expect(ran.words).toContain("**Incomplete, and no score: the cap");
  }, 60_000);
});
