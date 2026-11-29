// Runs the mock for development: `node apps/mock-whatsapp/src/main.ts`.
// It listens on this machine only, unless PSA_MOCK_HOST says every
// interface, which is for a container whose port is published to this
// machine alone. It refuses to start in production (#165): its page sends
// messages as any customer.

import { readEnvironment, refuseInProduction } from "@polyglot-sales-agent/core";
import { createMockWhatsApp, MOCK_HOST } from "./server.ts";

try {
  refuseInProduction("mock-whatsapp", readEnvironment(process.env), { developmentOnly: true });
} catch (error) {
  console.error(error instanceof Error ? error.message : "mock-whatsapp: could not start");
  process.exit(1);
}
const host = (process.env["PSA_MOCK_HOST"] ?? "").trim() || MOCK_HOST;
if (host !== MOCK_HOST && host !== "0.0.0.0") {
  console.error("mock-whatsapp: PSA_MOCK_HOST is 127.0.0.1 or 0.0.0.0");
  process.exit(1);
}

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set`);
  }
  return value;
}

const port = Number(process.env["PSA_MOCK_PORT"] ?? 4010);
const webhookUrl = process.env["PSA_MOCK_WEBHOOK_URL"];
// How long after it accepts a message the mock reports it delivered, in
// milliseconds; "off" for no report, to see the product's own ten seconds.
const delivered = (process.env["PSA_MOCK_DELIVERED_AFTER_MS"] ?? "").trim();
if (delivered !== "" && delivered !== "off" && !/^[0-9]{1,6}$/.test(delivered)) {
  throw new Error("PSA_MOCK_DELIVERED_AFTER_MS must be a number of milliseconds, or off");
}
const deliveredAfterMs =
  delivered === "" ? undefined : delivered === "off" ? null : Number(delivered);
const app = createMockWhatsApp({
  appSecret: env("PSA_WHATSAPP_APP_SECRET"),
  accessToken: env("PSA_MOCK_ACCESS_TOKEN"),
  ...(webhookUrl === undefined || webhookUrl === "" ? {} : { webhookUrl }),
  ...(deliveredAfterMs === undefined ? {} : { deliveredAfterMs }),
});
const address = await app.listen({
  host,
  port,
});
// The address as it was asked for: on every interface, the framework names only one of them.
console.log(
  host === MOCK_HOST
    ? `mock-whatsapp: listening on ${address}`
    : `mock-whatsapp: listening on EVERY interface of this machine or container, port ${port}`,
);
