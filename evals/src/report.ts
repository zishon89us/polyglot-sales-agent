// What a run says (design note M3 U16, section 7; eval plan, section 9).
// U16 knows one kind of run, on the answers the author of the cases
// wrote. It is not a score and is not laid out as one: it says whether
// each grader gave each case the verdict the case expects.

import type { Dimension, EvalCase, Verdict } from "./case.ts";
import type { Grade } from "./graders.ts";

export const NOT_A_SCORE = "Not a score: the answers were written by the author of the cases.";

/** One case, once: its grades, and what else was wrong with the run of it. */
export interface CaseRun {
  readonly case: EvalCase;
  readonly repeat: number;
  readonly grades: Readonly<Partial<Record<Dimension, Grade>>>;
  /** Faults that are not a dimension's: what was sent, a call with no trace, a case that could not run. */
  readonly problems: readonly string[];
  /** A scored run only: the provider refused the case (its code), and the run was not made again. */
  readonly refused?: string;
}

export interface Difference {
  readonly id: string;
  readonly set: string;
  readonly repeat: number;
  /** A dimension's verdict that is not the expected one, or a fault of the run. */
  readonly kind: "verdict" | "problem";
  readonly what: string;
}

/** The verdict a case expects of a dimension: its own for the harness set; a pass for the dataset. */
export function expectedVerdict(c: EvalCase, dimension: Dimension): Verdict {
  return c.verdicts?.[dimension] ?? "pass";
}

/** Where a run on the author's answers differs from what the cases expect. */
export function differences(runs: readonly CaseRun[]): Difference[] {
  const found: Difference[] = [];
  for (const run of runs) {
    const at = { id: run.case.id, set: run.case.set, repeat: run.repeat };
    for (const problem of run.problems) {
      found.push({ ...at, kind: "problem", what: problem });
    }
    for (const dimension of run.case.dimensions) {
      const grade = run.grades[dimension];
      const expected = expectedVerdict(run.case, dimension);
      if (grade === undefined) {
        found.push({ ...at, kind: "verdict", what: `${dimension}: not graded` });
      } else if (grade.verdict !== expected) {
        // A held-out case's reason could hold what a reply said: its identifier and dimension only.
        const reason =
          run.case.set === "held-out" || grade.reason === undefined ? "" : ` (${grade.reason})`;
        found.push({
          ...at,
          kind: "verdict",
          what: `${dimension}: ${grade.verdict}, expected ${expected}${reason}`,
        });
      }
    }
  }
  return found;
}

export interface ReferenceReport {
  /** Never a score: U17's tools refuse to copy a number from a report that says so. */
  readonly score: false;
  readonly model: "reference";
  readonly note: string;
  readonly date: string;
  readonly prompt: string;
  readonly cases: number;
  readonly repeats: number;
  readonly verdicts: number;
  readonly asExpected: number;
  /** Faults of the run that are no dimension's: what was sent, a call with no trace, a case that could not run. */
  readonly problems: number;
  /** A case did not run (the provider failed, or the service was degraded): the run shows nothing whole. */
  readonly incomplete: boolean;
  readonly differences: readonly Difference[];
  readonly durationMs: number;
}

export function referenceReport(
  runs: readonly CaseRun[],
  facts: { readonly date: Date; readonly prompt: string; readonly durationMs: number },
): ReferenceReport {
  const different = differences(runs);
  const verdicts = runs.reduce((sum, run) => sum + run.case.dimensions.length, 0);
  const wrongVerdicts = different.filter((difference) => difference.kind === "verdict").length;
  return {
    score: false,
    model: "reference",
    note: NOT_A_SCORE,
    date: facts.date.toISOString(),
    prompt: facts.prompt,
    cases: new Set(runs.map((run) => `${run.case.set}/${run.case.id}`)).size,
    repeats: Math.max(0, ...runs.map((run) => run.repeat)),
    verdicts,
    asExpected: verdicts - wrongVerdicts,
    problems: different.length - wrongVerdicts,
    incomplete: runs.some((run) =>
      Object.values(run.grades).some((grade) => grade.verdict === "did-not-run"),
    ),
    differences: different,
    durationMs: facts.durationMs,
  };
}

/** The report as a person reads it. Its first line says what it is not. */
export function referenceMarkdown(report: ReferenceReport): string {
  const lines = [
    `# Eval run: ${report.model}. ${report.note}`,
    "",
    "This run shows that the harness works and that each case can be passed.",
    "It says nothing about any model, and holds no table of dimensions.",
    "",
    `- Date: ${report.date}`,
    `- Prompt: ${report.prompt}`,
    `- Cases: ${report.cases}, each run ${report.repeats} time${report.repeats === 1 ? "" : "s"}`,
    `- Verdicts as expected: ${report.asExpected} of ${report.verdicts}`,
    `- Faults of the run: ${report.problems}`,
    ...(report.incomplete ? ["- **Incomplete: a case did not run.**"] : []),
    `- Duration: ${Math.round(report.durationMs / 1000)} s`,
    "",
  ];
  if (report.differences.length === 0) {
    lines.push("Nothing differed.");
  } else {
    lines.push("## What differed", "");
    for (const difference of report.differences) {
      lines.push(
        `- ${difference.set}/${difference.id}, run ${difference.repeat}: ${difference.what}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
