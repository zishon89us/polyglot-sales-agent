// `make eval` and `make eval-fast`: runs the cases on the answers their
// author wrote, through the same code as production, and writes a
// report. No model is called: that is M3 unit U17's. Needs the test
// database's server (`make db-up`), like the tests.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type EvalCase, inSubset, loadCases, loadFixtures } from "./case.ts";
import { grade, sentAsExpected } from "./graders.ts";
import { type CaseRun, referenceMarkdown, referenceReport } from "./report.ts";
import { openHarness } from "./run.ts";

const root = new URL("../", import.meta.url);
const path = (relative: string): string => fileURLToPath(new URL(relative, root));

async function main(argv: readonly string[]): Promise<number> {
  const fast = argv.includes("--fast");
  const repeats = fast ? 1 : 3;
  const fixtures = loadFixtures(path("fixtures/"));
  const names = Object.keys(fixtures);
  const cases: EvalCase[] = loadCases(path("datasets/harness/"), "harness", names);
  // The dataset arrives with the second part of the unit.
  for (const set of ["development", "held-out"] as const) {
    const directory = path(`datasets/v1/${set}/`);
    if (existsSync(directory)) {
      cases.push(...loadCases(directory, set, names));
    }
  }
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) {
      throw new Error(`the identifier ${c.id} is used twice`);
    }
    ids.add(c.id);
  }
  const chosen = fast ? cases.filter(inSubset) : cases;
  const began = Date.now();
  const harness = await openHarness(fixtures);
  const runs: CaseRun[] = [];
  try {
    for (const c of chosen) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        try {
          const observed = await harness.run(c, { name: "reference" });
          const problems: string[] = [];
          const sent = sentAsExpected(c, observed);
          if (sent !== undefined) {
            problems.push(sent);
          }
          if (observed.traces !== observed.asked) {
            problems.push(`${observed.asked} calls left ${observed.traces} traces`);
          }
          runs.push({ case: c, repeat, grades: grade(c, observed), problems });
        } catch (error) {
          runs.push({
            case: c,
            repeat,
            grades: {},
            problems: [`could not run: ${error instanceof Error ? error.message : "a fault"}`],
          });
        }
      }
    }
  } finally {
    await harness.close();
  }
  const report = referenceReport(runs, {
    date: new Date(),
    prompt: `${harness.prompt.name} ${harness.prompt.version}`,
    durationMs: Date.now() - began,
  });
  const markdown = referenceMarkdown(report);
  mkdirSync(path("reports/"), { recursive: true });
  const stamp = report.date.replaceAll(/[:.]/g, "-");
  writeFileSync(path(`reports/${stamp}-reference.md`), markdown);
  writeFileSync(path(`reports/${stamp}-reference.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(markdown);
  return report.differences.length === 0 ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  },
);
