// Starts the worker: `node --env-file-if-exists=.env apps/worker/src/main.ts`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  bounded,
  type LlmAdapter,
  type LoadedPrompt,
  loadPrompt,
  readStandInScript,
  standInEcho,
  standInScript,
} from "@polyglot-sales-agent/ai";
import {
  createWhatsAppChannel,
  DEFAULT_SEND_TIMEOUT_MS,
} from "@polyglot-sales-agent/channel-whatsapp";
import {
  CHANNEL_CHECK_JOB,
  errorCode,
  FIXED_TEXTS_VERSION,
  logTo,
  settingsNamed,
  startFailure,
  startReasons,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  closeDatabase,
  databaseReady,
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  openDatabase,
  queueMissingChecks,
  queueMissingHandoverTimers,
} from "@polyglot-sales-agent/db";
import { PACKS } from "@polyglot-sales-agent/packs-registry";
import { channelCheckHandler } from "./channel-check.ts";
import { readConfig } from "./config.ts";
import { emailHandlers, senderOf } from "./email.ts";
import { createHandlers } from "./handlers.ts";
import { handoverTimerHandlers, repeatedly } from "./handover-timers.ts";
import { loadFixedTexts } from "./texts.ts";
import { traceRecorder } from "./traces.ts";
import { REPLY_PROMPT } from "./turn.ts";
import { jobName, runWorker } from "./worker.ts";

// Each line to standard output, or to standard error for an error.
const log = logTo("worker", (line, level) => {
  (level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
});

try {
  const config = readConfig(process.env);
  const app = openDatabase(APP_ROLE, config.appDatabaseUrl);
  const cross = openDatabase(CROSS_ROLE, config.crossDatabaseUrl, { max: 4 });
  // Wrong addresses, passwords or roles are found now, not at the first job.
  if (!(await databaseReady(app))) {
    throw startFailure(
      `worker: PSA_DB_APP_URL does not reach the database as ${APP_ROLE}`,
      "database-unreachable",
    );
  }
  if (!(await databaseReady(cross))) {
    throw startFailure(
      `worker: PSA_DB_CROSS_URL does not reach the database as ${CROSS_ROLE}`,
      "database-unreachable",
    );
  }
  const whatsapp = createWhatsAppChannel({
    appSecrets: config.whatsappAppSecrets,
    baseUrl: config.whatsappBaseUrl,
    apiVersion: config.whatsappApiVersion,
    timeoutMs: DEFAULT_SEND_TIMEOUT_MS,
  });
  // Every line in the one shape (NFR-O2): no key of it can hold a sentence.
  const report = (
    event:
      | "loop-error"
      | "turn-skipped"
      | "send-failed"
      | "reply-blocked"
      | "handed-over"
      | "opted-out"
      | "opted-in"
      | "staff-notice-not-sent"
      | "limit-reached"
      | "provider-failed"
      | "degraded-entered"
      | "degraded-ended",
    code: string,
  ): void =>
    // A reply that was held back is a warning: one is expected now and then, many are not.
    log({
      level:
        event === "turn-skipped" || event === "opted-out" || event === "opted-in"
          ? "info"
          : event === "reply-blocked" ||
              event === "handed-over" ||
              event === "staff-notice-not-sent" ||
              event === "limit-reached" ||
              event === "degraded-ended"
            ? "warn"
            : "error",
      event,
      code,
    });
  const stop = new AbortController();
  // Finish the job in hand, then let go of the database.
  process.once("SIGTERM", () => stop.abort());
  process.once("SIGINT", () => stop.abort());
  log({ level: "info", event: "running" });
  // K3: which keys of channel tokens this process holds, by id. The API and `ops` must hold the same.
  log({ level: "info", event: "credential-keys", names: config.credentialKeys.ids });
  // The prompts are files beside the code; a worker that cannot load them does not start.
  const prompts = fileURLToPath(new URL("../../../prompts/", import.meta.url));
  const fragments: Record<string, LoadedPrompt> = {};
  for (const pack of Object.values(PACKS)) {
    if (pack.promptFragment !== undefined) {
      fragments[pack.name] = loadPrompt(
        prompts,
        pack.promptFragment.name,
        pack.promptFragment.version,
      );
    }
  }
  // The fixed texts likewise: a worker that cannot read them does not start.
  const texts = loadFixedTexts(
    fileURLToPath(new URL("../../../texts/", import.meta.url)),
    FIXED_TEXTS_VERSION,
  );
  // A stand-in that calls nothing (the settings refuse it in production),
  // or Amazon Bedrock, whose library is loaded only when it is the one set.
  let adapter: LlmAdapter;
  if (config.bedrock !== undefined) {
    adapter = (await import("@polyglot-sales-agent/ai/bedrock")).bedrockAdapter(config.bedrock);
  } else if (config.modelScript !== undefined) {
    // The scripted stand-in: a worker that cannot read its script does not start.
    let text: string;
    try {
      text = readFileSync(config.modelScript, "utf8");
    } catch {
      throw startFailure(
        "worker: PSA_MODEL_SCRIPT names a file that could not be read",
        "settings",
      );
    }
    const script = readStandInScript(text);
    if (!script.ok) {
      throw startFailure(`worker: PSA_MODEL_SCRIPT ${script.problem}`, "settings");
    }
    adapter = standInScript(script.rules);
  } else {
    adapter = standInEcho();
  }
  // The log writer's line (development only; production refuses it): a
  // whole email, which no line of `log` may hold, so it is written beside it.
  const emails = emailHandlers({
    app,
    cross,
    sender: senderOf(config.email, (line) => process.stdout.write(`${line}\n`)),
    ...(config.email.operatorAddress === undefined
      ? {}
      : { operatorAddress: config.email.operatorAddress }),
    ...(config.email.dashboardUrl === undefined ? {} : { dashboardUrl: config.email.dashboardUrl }),
  });
  const handlers = createHandlers({
    app,
    cross,
    texts,
    channels: { [whatsapp.name]: whatsapp },
    keys: config.credentialKeys,
    report,
    model: {
      client: bounded(adapter, {
        record: traceRecorder(app),
        prices: config.modelPrices,
      }),
      prompt: loadPrompt(prompts, REPLY_PROMPT.name, REPLY_PROMPT.version),
      fragments,
      canary: config.promptCanary,
      ...(config.dailyTokenBudget === undefined
        ? {}
        : { dailyTokenBudget: config.dailyTokenBudget }),
      packs: PACKS,
      texts,
    },
  });
  // One record of every job the worker runs, for the queue and for the log's names.
  const all = {
    ...handlers,
    ...emails,
    [CHANNEL_CHECK_JOB]: channelCheckHandler({
      app,
      cross,
      channels: { [whatsapp.name]: whatsapp },
      keys: config.credentialKeys,
    }),
    ...handoverTimerHandlers(app),
  };
  // K26: an account whose credentials were stored before the daily check existed, or whose check ended dead, gets its job.
  // If it cannot (a held row, a database that falters), the worker runs all the same: every other job
  // matters more than this, and the next start tries again.
  await queueMissingChecks(cross, app).catch((error: unknown) =>
    log({ level: "warn", event: "loop-error", code: errorCode(error), names: [CHANNEL_CHECK_JOB] }),
  );
  // M4 U12, L9: a handover with no timer gets one, now and every hour: one made before the
  // timers existed, or by a process of an older build, or whose job ended dead. The worker does
  // not wait for the first pass: jobs run meanwhile.
  const timersSettled = repeatedly(
    () => queueMissingHandoverTimers(cross, app),
    (error) =>
      log({
        level: "warn",
        event: "loop-error",
        code: errorCode(error),
        names: [END_HANDED_OVER_SESSION_JOB, EXPIRE_HANDOVER_JOB],
      }),
    stop.signal,
  );
  await runWorker({
    cross,
    handlers: all,
    signal: stop.signal,
    report,
    ran: (job) =>
      log({
        level: job.result === "dead" ? "error" : job.result === "retry" ? "warn" : "info",
        event: "job",
        code: job.result,
        jobId: job.jobId,
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        names: [jobName(all, job.type)],
        n: { durationMs: job.durationMs, attempts: job.attempts },
      }),
  });
  // A pass still running ends before the database it uses is closed.
  await timersSettled();
  await Promise.all([closeDatabase(app), closeDatabase(cross)]);
  log({ level: "info", event: "stopped" });
} catch (error) {
  // The settings the failure names and a code, never its message: an error
  // can carry a connection string.
  log({
    level: "error",
    event: "could-not-start",
    code: errorCode(error),
    names: [
      ...settingsNamed(error instanceof Error ? error.message : undefined),
      ...startReasons(error),
    ],
  });
  process.exit(1);
}
