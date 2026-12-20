// The dashboard's process (M4 unit U6; design note
// docs/design/notes/m4-u6-dashboard-skeleton.md). It serves a built
// Next.js app and forwards every request under /api/ to `apps/api`. Build
// first: `pnpm --filter @polyglot-sales-agent/dashboard run build`.

import { errorCode, logTo } from "@polyglot-sales-agent/core";
import { ConfigError, readConfig } from "./server/config.ts";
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
  // A port that is taken, or a host that is not this machine's, comes as an
  // event and not as something thrown. Without this the framework's own
  // listener for uncaught errors prints it and the process ends as if well.
  server.on("error", (error) => {
    log({ level: "error", event: "could-not-start", code: errorCode(error) });
    process.exit(1);
  });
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
  log({ level: "error", event: "could-not-start", code: errorCode(error) });
  // A wrong setting is named by its setting, never by its value. Any other
  // error's words are the framework's, and can hold a path: the code alone.
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
  }
  process.exit(1);
}
