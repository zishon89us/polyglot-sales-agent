// The worker's settings, read from the environment once, at start.
// Everything that is wrong is reported together, by name and never by value.

import { BEDROCK, STAND_IN_ECHO, STAND_IN_SCRIPT } from "@polyglot-sales-agent/ai";
import {
  type DeploymentFacts,
  type Environment,
  type ModelPrices,
  productionProblems,
  productionReasons,
  readEnvironment,
  readModelPrices,
  startFailure,
} from "@polyglot-sales-agent/core";
import {
  CREDENTIAL_KEYS_SETTING,
  type CredentialKeys,
  readCredentialKeys,
} from "@polyglot-sales-agent/db";
import { EMAIL_LOG, type EmailSettings, readEmailSettings } from "./email.ts";

export interface WorkerConfig {
  readonly environment: Environment;
  /** How email leaves, and where an operator's alert goes (ADR 0015). */
  readonly email: EmailSettings;
  readonly appDatabaseUrl: string;
  readonly crossDatabaseUrl: string;
  /** The channel cannot be made without it. The worker verifies no webhook with it. */
  readonly whatsappAppSecrets: readonly string[];
  readonly whatsappBaseUrl: string;
  readonly whatsappApiVersion: string;
  /**
   * The keys a tenant's channel token is encrypted under (design note
   * m4-u9, K3): the worker opens each tenant's own token with them. The
   * API and `ops` must be given the same list.
   */
  readonly credentialKeys: CredentialKeys;
  /**
   * What each model costs, by its exact name; empty until one is chosen.
   * A model with no price here has no cost on its traces, never zero.
   */
  readonly modelPrices: ModelPrices;
  /**
   * Which adapter the turn calls: a stand-in that calls nothing, for
   * development, which production refuses; or Amazon Bedrock.
   */
  readonly modelAdapter: typeof STAND_IN_ECHO | typeof STAND_IN_SCRIPT | typeof BEDROCK;
  /** For the scripted stand-in only: the file its rules are read from. */
  readonly modelScript?: string;
  /** Where Bedrock is called and which model is asked for; set exactly when the adapter is Bedrock. */
  readonly bedrock?: { readonly region: string; readonly modelId: string };
  /** The text the prompt carries so that a reply that repeats it can be stopped. */
  readonly promptCanary: string;
  /**
   * How many tokens a tenant's calls may spend in its day before its
   * sessions are handed over; one number for every tenant. Not set: no
   * budget (open question OQ-7 has no measured number yet).
   */
  readonly dailyTokenBudget?: number;
}

export function readConfig(env: Readonly<Record<string, string | undefined>>): WorkerConfig {
  const missing: string[] = [];
  const need = (name: string): string => {
    const value = env[name];
    if (value === undefined || value.trim() === "") {
      missing.push(name);
      return "";
    }
    return value.trim();
  };
  let environment: Environment = "development";
  let environmentProblem: string | undefined;
  try {
    environment = readEnvironment(env);
  } catch (error) {
    environmentProblem = (error as Error).message;
  }
  const prices = readModelPrices(env["PSA_MODEL_PRICES"]);
  const email = readEmailSettings(env);
  // Optional: not set, or set to nothing, is no budget. Anything else but
  // a whole number above zero is refused, so that a mistyped budget does
  // not start as none.
  const budgetText = env["PSA_DAILY_TOKEN_BUDGET"]?.trim() ?? "";
  const budgetValid = /^[1-9][0-9]{0,14}$/.test(budgetText);
  const budget = budgetText === "" || !budgetValid ? undefined : Number(budgetText);
  // Read apart from `need`: what is wrong with the list is said by the module that knows its form.
  let credentialKeys: CredentialKeys | undefined;
  let keysProblem: string | undefined;
  try {
    credentialKeys = readCredentialKeys(env);
  } catch (error) {
    keysProblem = (error as Error).message;
  }
  const read: Omit<WorkerConfig, "credentialKeys"> = {
    environment,
    appDatabaseUrl: need("PSA_DB_APP_URL"),
    crossDatabaseUrl: need("PSA_DB_CROSS_URL"),
    whatsappAppSecrets: need("PSA_WHATSAPP_APP_SECRET")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== ""),
    whatsappBaseUrl: need("PSA_WHATSAPP_BASE_URL"),
    whatsappApiVersion: need("PSA_WHATSAPP_API_VERSION"),
    modelPrices: prices.ok ? prices.prices : {},
    modelAdapter: STAND_IN_ECHO,
    promptCanary: need("PSA_PROMPT_CANARY"),
    ...(budget === undefined ? {} : { dailyTokenBudget: budget }),
    email: email.settings,
  };
  const adapter = need("PSA_MODEL_ADAPTER");
  let bedrock: WorkerConfig["bedrock"];
  const problems = [...missing.map((name) => `${name} is not set`), ...email.problems];
  const script = (env["PSA_MODEL_SCRIPT"] ?? "").trim();
  if (
    adapter !== "" &&
    adapter !== STAND_IN_ECHO &&
    adapter !== STAND_IN_SCRIPT &&
    adapter !== BEDROCK
  ) {
    problems.push(
      `PSA_MODEL_ADAPTER must be set to ${STAND_IN_ECHO}, ${STAND_IN_SCRIPT} or ${BEDROCK}`,
    );
  }
  if (adapter === STAND_IN_SCRIPT && script === "") {
    problems.push("PSA_MODEL_SCRIPT must be set to the file the scripted stand-in reads");
  }
  if (adapter === BEDROCK) {
    const region = (env["PSA_BEDROCK_REGION"] ?? "").trim();
    const modelId = (env["PSA_BEDROCK_MODEL_ID"] ?? "").trim();
    const retention = (env["PSA_BEDROCK_RETENTION"] ?? "").trim();
    if (!/^[a-z]{2}(-[a-z]+){1,3}-[0-9]$/.test(region)) {
      problems.push("PSA_BEDROCK_REGION must be an AWS region, for example us-east-1");
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9.:/_-]{0,199}$/.test(modelId)) {
      problems.push("PSA_BEDROCK_MODEL_ID must be a model's or an inference profile's identifier");
    } else if (/(^|\/)global\./i.test(modelId)) {
      // ADR 0010: a call stays in one geography.
      problems.push(
        "PSA_BEDROCK_MODEL_ID must not be a global inference profile, which may route a call anywhere",
      );
    }
    if (/application-inference-profile\//i.test(modelId)) {
      // What such a profile was copied from cannot be seen in its name: it may be a global one.
      problems.push(
        "PSA_BEDROCK_MODEL_ID must not be an application inference profile: where it routes a call cannot be read from its name",
      );
    }
    if (retention !== "none") {
      // The mode is the AWS account's, set there for the region. This says
      // what the operator has set; nothing here sets or reads it.
      problems.push(
        "PSA_BEDROCK_RETENTION must be none: the data retention mode set on the AWS account, which this program does not set or check",
      );
    }
    bedrock = { region, modelId };
  }
  const config: Omit<WorkerConfig, "credentialKeys"> =
    bedrock !== undefined
      ? { ...read, modelAdapter: BEDROCK, bedrock }
      : adapter === STAND_IN_SCRIPT
        ? { ...read, modelAdapter: STAND_IN_SCRIPT, modelScript: script }
        : read;
  if (config.promptCanary !== "" && !/^[A-Za-z0-9]{16,64}$/.test(config.promptCanary)) {
    problems.push("PSA_PROMPT_CANARY must be 16 to 64 letters and digits");
  }
  if (budgetText !== "" && !budgetValid) {
    problems.push("PSA_DAILY_TOKEN_BUDGET must be a whole number above zero, or not set");
  }
  if (!prices.ok) {
    // A wrong price is worse than no price: the worker does not start.
    problems.push(`PSA_MODEL_PRICES ${prices.problem}`);
  }
  if (keysProblem !== undefined) {
    problems.push(keysProblem);
  }
  if (environmentProblem !== undefined) {
    problems.unshift(environmentProblem);
  }
  if (problems.length > 0 || credentialKeys === undefined) {
    throw startFailure(`worker: ${problems.join("; ")}`, "settings");
  }
  // Development components and placeholder secrets have no place in production (#165).
  const facts: DeploymentFacts = {
    whatsappBaseUrl: config.whatsappBaseUrl,
    secrets: {
      PSA_DB_APP_URL: config.appDatabaseUrl,
      PSA_DB_CROSS_URL: config.crossDatabaseUrl,
      PSA_WHATSAPP_APP_SECRET: config.whatsappAppSecrets.join(","),
      // The whole list: one placeholder secret among good ones still refuses (K3).
      [CREDENTIAL_KEYS_SETTING]: env[CREDENTIAL_KEYS_SETTING] ?? "",
      PSA_PROMPT_CANARY: config.promptCanary,
      // A password that carries the placeholders' mark is refused like the others.
      ...(config.email.smtp?.password === undefined
        ? {}
        : { PSA_SMTP_PASSWORD: config.email.smtp.password }),
    },
    // A stand-in must never answer a customer. This refusal stands on its
    // own: it does not depend on the one below.
    standInModel: config.modelAdapter !== BEDROCK,
    // The only writer of notices to staff writes the log (M4 sends email).
    loggingNoticeWriter: true,
    // The log writer sends nothing (ADR 0015).
    loggingEmailSender: config.email.adapter === EMAIL_LOG,
    noOperatorAddress: config.email.operatorAddress === undefined,
    noDashboardAddress: config.email.dashboardUrl?.startsWith("https://") !== true,
  };
  const refused = productionProblems(environment, facts);
  if (refused.length > 0) {
    throw startFailure(
      `worker: will not start in production: ${refused.join("; ")}`,
      "not-for-production",
      productionReasons(environment, facts),
    );
  }
  return { ...config, credentialKeys };
}
