// The API's settings, read from the environment once, at start. Everything
// that is wrong is reported together, by name and never by value.

import {
  type DeploymentFacts,
  dashboardOrigin,
  type Environment,
  productionProblems,
  productionReasons,
  readEnvironment,
  startFailure,
} from "@polyglot-sales-agent/core";
import {
  CREDENTIAL_KEYS_SETTING,
  type CredentialKeys,
  readCredentialKeys,
} from "@polyglot-sales-agent/db";

export interface ApiConfig {
  readonly environment: Environment;
  readonly host: string;
  readonly port: number;
  readonly appDatabaseUrl: string;
  readonly crossDatabaseUrl: string;
  readonly whatsappAppSecrets: readonly string[];
  readonly whatsappVerifyToken: string;
  readonly whatsappBaseUrl: string;
  readonly whatsappApiVersion: string;
  readonly trustedProxies: false | readonly string[];
  /**
   * The dashboard's origin (ADR 0008): what a request's `Origin` must
   * equal, and whether the session cookie is the `__Host-` one. Not set:
   * the API starts and nobody can sign in.
   */
  readonly dashboardOrigin?: string;
  /**
   * The keys a tenant's channel token is encrypted under (design note
   * m4-u9, K3). The worker and `ops` must be given the same list. It
   * shows its ids and nothing else.
   */
  readonly credentialKeys: CredentialKeys;
}

export function readConfig(env: Readonly<Record<string, string | undefined>>): ApiConfig {
  const missing: string[] = [];
  const need = (name: string): string => {
    const value = env[name];
    if (value === undefined || value.trim() === "") {
      missing.push(name);
      return "";
    }
    return value;
  };
  const list = (value: string): string[] =>
    value
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");

  const portText = env["PSA_API_PORT"] ?? "3000";
  const port = /^[0-9]{1,5}$/.test(portText) ? Number(portText) : Number.NaN;
  const proxies = list(env["PSA_TRUSTED_PROXIES"] ?? "");
  let environment: Environment = "development";
  let environmentProblem: string | undefined;
  try {
    environment = readEnvironment(env);
  } catch (error) {
    environmentProblem = (error as Error).message;
  }
  const dashboardText = (env["PSA_DASHBOARD_URL"] ?? "").trim();
  const dashboard = dashboardText === "" ? undefined : dashboardOrigin(dashboardText);
  // Read apart from `need`: what is wrong with the list is said by the module that knows its form.
  let credentialKeys: CredentialKeys | undefined;
  let keysProblem: string | undefined;
  try {
    credentialKeys = readCredentialKeys(env);
  } catch (error) {
    keysProblem = (error as Error).message;
  }
  const config: Omit<ApiConfig, "credentialKeys"> = {
    environment,
    // A blank host would make Node listen on every interface.
    host: (env["PSA_API_HOST"] ?? "").trim() || "127.0.0.1",
    port,
    appDatabaseUrl: need("PSA_DB_APP_URL"),
    crossDatabaseUrl: need("PSA_DB_CROSS_URL"),
    // More than one while the app secret is being replaced.
    whatsappAppSecrets: list(need("PSA_WHATSAPP_APP_SECRET")),
    whatsappVerifyToken: need("PSA_WHATSAPP_VERIFY_TOKEN"),
    whatsappBaseUrl: need("PSA_WHATSAPP_BASE_URL"),
    whatsappApiVersion: need("PSA_WHATSAPP_API_VERSION"),
    trustedProxies: proxies.length === 0 ? false : proxies,
    ...(dashboard === undefined ? {} : { dashboardOrigin: dashboard }),
  };
  const problems = missing.map((name) => `${name} is not set`);
  if (environmentProblem !== undefined) {
    problems.unshift(environmentProblem);
  }
  if (dashboardText !== "" && dashboard === undefined) {
    problems.push(
      "PSA_DASHBOARD_URL must be the dashboard's address, http or https, with nothing after the host and port",
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    problems.push("PSA_API_PORT is not a port number");
  }
  if (keysProblem !== undefined) {
    problems.push(keysProblem);
  }
  if (problems.length > 0 || credentialKeys === undefined) {
    throw startFailure(`api: ${problems.join("; ")}`, "settings");
  }
  // Development components and placeholder secrets have no place in production (#165).
  const facts: DeploymentFacts = {
    whatsappBaseUrl: config.whatsappBaseUrl,
    // The session cookie is `Secure` only for an https dashboard (ADR 0008).
    noDashboardAddress: config.dashboardOrigin?.startsWith("https://") !== true,
    secrets: {
      PSA_DB_APP_URL: config.appDatabaseUrl,
      PSA_DB_CROSS_URL: config.crossDatabaseUrl,
      PSA_WHATSAPP_APP_SECRET: config.whatsappAppSecrets.join(","),
      PSA_WHATSAPP_VERIFY_TOKEN: config.whatsappVerifyToken,
      // The whole list: one placeholder secret among good ones still refuses (K3).
      [CREDENTIAL_KEYS_SETTING]: env[CREDENTIAL_KEYS_SETTING] ?? "",
    },
  };
  const refused = productionProblems(environment, facts);
  if (refused.length > 0) {
    throw startFailure(
      `api: will not start in production: ${refused.join("; ")}`,
      "not-for-production",
      productionReasons(environment, facts),
    );
  }
  return { ...config, credentialKeys };
}
