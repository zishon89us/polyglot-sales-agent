import { defineConfig } from "vitest/config";

// The browser cases, apart from `make check`: they need a browser
// (`make browser`; design note m4-u6, section 7).
export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["*.browser.test.ts"],
    allowOnly: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
