// The dashboard's settings, read once at the start (design note m4-u6,
// section 6). A wrong one is named by its setting, never by its value.

import { type Environment, readEnvironment } from "@polyglot-sales-agent/core";

export interface DashboardConfig {
  readonly environment: Environment;
  /** Where `apps/api` is: an origin and nothing more. */
  readonly api: { readonly secure: boolean; readonly hostname: string; readonly port: number };
  readonly host: string;
  readonly port: number;
}

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3001;

function port(text: string): number | undefined {
  const value = /^[0-9]{1,5}$/.test(text) ? Number(text) : Number.NaN;
  return value >= 1 && value <= 65_535 ? value : undefined;
}

/** Reads the settings, or throws an error whose words name every setting that is wrong. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): DashboardConfig {
  const problems: string[] = [];
  let environment: Environment = "development";
  try {
    environment = readEnvironment(env);
  } catch (error) {
    problems.push((error as Error).message);
  }
  // The framework and React read it; anything else is a mode nothing here tests.
  if (env["NODE_ENV"] !== "production") {
    problems.push("NODE_ENV must be production: the dashboard serves a built app only");
  }

  let api: DashboardConfig["api"] = { secure: false, hostname: "", port: 0 };
  const text = env["PSA_API_URL"];
  let url: URL | undefined;
  try {
    url = text === undefined ? undefined : new URL(text);
  } catch {
    url = undefined;
  }
  // An origin: nothing after the host and port but one slash.
  const origin = url !== undefined && (text === url.origin || text === `${url.origin}/`);
  if (url === undefined || !origin || (url.protocol !== "http:" && url.protocol !== "https:")) {
    problems.push("PSA_API_URL must be the API's origin: http or https, a host, perhaps a port");
  } else {
    const secure = url.protocol === "https:";
    api = {
      secure,
      // An IPv6 address comes in brackets, which a connection does not take.
      hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
      port: url.port === "" ? (secure ? 443 : 80) : Number(url.port),
    };
  }

  // Set to nothing, Node would listen on every interface.
  const host = env["PSA_DASHBOARD_HOST"] ?? DEFAULT_HOST;
  if (host.trim() === "" || host !== host.trim()) {
    problems.push("PSA_DASHBOARD_HOST must be an address to listen on, or not set");
  }
  const listen = port(env["PSA_DASHBOARD_PORT"] ?? String(DEFAULT_PORT));
  if (listen === undefined) {
    problems.push("PSA_DASHBOARD_PORT must be a port number, or not set");
  }
  if (problems.length > 0) {
    throw new Error(problems.join("; "));
  }
  return { environment, api, host, port: listen ?? DEFAULT_PORT };
}
