// The dashboard as a process of its own, for the tests that need the
// built app: the framework, the console rule and the settings are then the
// real ones, and the test runner's environment does not reach them.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

export const APP = join(import.meta.dirname, "..");

function newest(path: string): number {
  const stat = statSync(path);
  if (!stat.isDirectory()) {
    return stat.mtimeMs;
  }
  return Math.max(
    0,
    ...readdirSync(path)
      // A test is not built into the app.
      .filter((name) => !/\.test\.tsx?$/.test(name))
      .map((name) => newest(join(path, name))),
  );
}

/** Fails, saying to build, if there is no build or a file of the app is newer than it. Never passes on a stale one. */
export function requireBuild(): void {
  const built = join(APP, ".next", "BUILD_ID");
  const sources = ["app", "components", "lib", "next.config.ts", "package.json"].map((name) =>
    newest(join(APP, name)),
  );
  if (!existsSync(built) || statSync(built).mtimeMs < Math.max(...sources)) {
    throw new Error("the dashboard is not built, or its build is stale: run `pnpm run build`");
  }
}

/**
 * A child's whole environment. The framework's types say `NODE_ENV` is
 * always set; a test of what happens when it is not must be able to leave
 * it out.
 */
export const environment = (values: Record<string, string>): NodeJS.ProcessEnv =>
  values as unknown as NodeJS.ProcessEnv;

export const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

export interface Running {
  readonly port: number;
  /** Everything the process wrote, both streams, in the order it came. */
  readonly output: () => string;
  readonly stop: () => Promise<void>;
}

/** Starts `server.ts` with these settings and waits until it listens. */
export async function start(settings: Record<string, string>): Promise<Running> {
  requireBuild();
  const port = Number(settings["PSA_DASHBOARD_PORT"] ?? (await freePort()));
  let output = "";
  const child: ChildProcess = spawn(process.execPath, ["server.ts"], {
    cwd: APP,
    // Nothing of the test runner's environment but what finds Node.
    env: environment({
      PATH: process.env["PATH"] ?? "",
      NODE_ENV: "production",
      PSA_DASHBOARD_PORT: String(port),
      ...settings,
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<void>((done) => child.on("exit", () => done()));
  await new Promise<void>((done, failed) => {
    const read = (chunk: Buffer): void => {
      output += chunk.toString("utf8");
      if (output.includes('"event":"listening"')) {
        done();
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    void exited.then(() => failed(new Error(`the dashboard did not start: ${output}`)));
  });
  return {
    port,
    output: () => output,
    stop: async () => {
      child.kill("SIGTERM");
      await exited;
    },
  };
}

/** Runs `server.ts` with settings that should stop it, and gives what it wrote and its exit code. */
export function refusedStart(
  settings: Record<string, string>,
): Promise<{ output: string; code: number | null }> {
  return new Promise((done) => {
    let output = "";
    const child = spawn(process.execPath, ["server.ts"], {
      cwd: APP,
      env: environment({ PATH: process.env["PATH"] ?? "", ...settings }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    child.on("exit", (code) => done({ output, code }));
  });
}
