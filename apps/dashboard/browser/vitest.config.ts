import { defineConfig } from "vitest/config";

// The browser cases, apart from `make check`: they need a browser
// (`make browser`; design note m4-u6, section 7).
export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["*.browser.test.ts"],
    allowOnly: false,
    // One file at a time. Three of the files start the whole product, and one of them measures
    // how fast a page paints on a slowed processor, which is not to be measured beside the load
    // of the others.
    fileParallelism: false,
    testTimeout: 30_000,
    // A poll waits on a browser, and in the journeys on the API, the worker and a database
    // behind it: the runner's own second is too short on a loaded machine.
    expect: { poll: { timeout: 10_000 } },
    hookTimeout: 60_000,
  },
});
