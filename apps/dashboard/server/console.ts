// What the framework prints (design note m4-u6, section 4). Next.js writes
// to the console in its own words, some of them the request's: a header's
// value, a path. The project's log is one JSON line with no text of a
// request, so the console's methods are replaced before the framework is
// loaded.

import { format } from "node:util";
import type { Environment, Log } from "@polyglot-sales-agent/core";

/**
 * In production what is printed is dropped, and one line is logged for it
 * with the level and nothing of the text. In development the text goes to
 * standard error as it is, for whoever is developing.
 */
export function takeConsole(environment: Environment, log: Log): void {
  const target = console as unknown as Record<string, unknown>;
  // Every method there is, not a list of the ones the framework is known to use.
  for (const method of Object.keys(target)) {
    if (typeof target[method] !== "function") {
      continue;
    }
    const level =
      method === "error" || method === "trace" || method === "assert"
        ? "error"
        : method === "warn"
          ? "warn"
          : "info";
    target[method] = (...values: unknown[]): void => {
      if (environment === "production") {
        log({ level, event: "framework-output" });
        return;
      }
      try {
        process.stderr.write(`${format(...values)}\n`);
      } catch {
        // Dropped: a line that cannot be written takes nothing down.
      }
    };
  }
}
