// `make eval` and `make eval-fast`: runs the cases on the answers their
// author wrote, through the same code as production, and writes a
// report. No model is called: that is M3 unit U17's. Needs the test
// database's server (`make db-up`), like the tests.

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  countsOf,
  digestOf,
  type EvalCase,
  inSubset,
  loadAll,
  loadDataset,
  loadFixtures,
} from "./case.ts";
import { faultsOf, grade } from "./graders.ts";
import { type CaseRun, referenceMarkdown, referenceReport } from "./report.ts";
import { openHarness } from "./run.ts";

const root = new URL("../", import.meta.url);
const path = (relative: string): string => fileURLToPath(new URL(relative, root));

const USAGE = "usage: eval [--fast] [--model reference] | eval --write-version";

async function main(argv: readonly string[]): Promise<number> {
  const args = [...argv];
  if (args.length === 1 && args[0] === "--write-version") {
    // After a case is added, changed or removed: the dataset's own file is
    // written again, and the change to it is seen in the pull request.
    const root = path("datasets/");
    const loaded = loadDataset(root, Object.keys(loadFixtures(path("fixtures/"))));
    const written = { version: 1, ...countsOf(loaded), digest: digestOf(root) };
    writeFileSync(path("datasets/v1/version.json"), `${JSON.stringify(written, null, 2)}\n`);
    console.log(`v1/version.json: ${written.cases} cases`);
    return 0;
  }
  const fast = args.includes("--fast");
  const named = args.indexOf("--model");
  const model = named === -1 ? "reference" : args[named + 1];
  const rest = args.filter(
    (arg, index) => arg !== "--fast" && index !== named && (named === -1 || index !== named + 1),
  );
  if (rest.length > 0) {
    throw new Error(`an argument that is not known: ${rest[0]}\n${USAGE}`);
  }
  // The one model this unit knows: the answers the author of the cases wrote.
  if (model !== "reference") {
    throw new Error(`a model that is not known: ${model ?? "none named"}\n${USAGE}`);
  }
  const repeats = fast ? 1 : 3;
  const fixtures = loadFixtures(path("fixtures/"));
  const cases: EvalCase[] = loadAll(path("datasets/"), Object.keys(fixtures));
  const chosen = fast ? cases.filter(inSubset) : cases;
  if (chosen.length === 0) {
    throw new Error("there is no case to run");
  }
  const began = Date.now();
  const harness = await openHarness(fixtures);
  const runs: CaseRun[] = [];
  try {
    for (const c of chosen) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        try {
          const observed = await harness.run(c, { name: "reference" });
          const grades = grade(c, observed);
          runs.push({ case: c, repeat, grades, problems: faultsOf(c, observed, grades) });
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
  return report.differences.length === 0 && !report.incomplete ? 0 : 1;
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
