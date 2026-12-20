// The dashboard's process (M4 unit U6; design note
// docs/design/notes/m4-u6-dashboard-skeleton.md). It serves a built
// Next.js app and forwards every request under /api/ to `apps/api`. Build
// first: `pnpm --filter @polyglot-sales-agent/dashboard run build`.

import { errorCode, logTo } from "@polyglot-sales-agent/core";
import { readConfig } from "./server/config.ts";
import { takeConsole } from "./server/console.ts";
import { createDashboardServer } from "./server/serve.ts";

const log = logTo("dashboard", (line, level) => {
  (level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
});

try {
  const config = readConfig(process.env);
  // Before the framework is loaded: what it prints is not the project's log.
  takeConsole(config.environment, log);
  const { default: next } = await import("next");
  const app = next({ dev: false, dir: import.meta.dirname });
  await app.prepare();
  const server = createDashboardServer({ config, log, framework: app.getRequestHandler() });
  server.listen(config.port, config.host, () => {
    log({ level: "info", event: "listening", n: { port: config.port } });
  });
  const stop = (): void => {
    server.close(() => {
      log({ level: "info", event: "stopped" });
      process.exit(0);
    });
    server.closeAllConnections();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
} catch (error) {
  // A wrong setting is named by its setting, never by its value.
  log({ level: "error", event: "could-not-start", code: errorCode(error) });
  process.stderr.write(`${error instanceof Error ? error.message : "could not start"}\n`);
  process.exit(1);
}
