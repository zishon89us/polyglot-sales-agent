// The tenant's setup at the API (M4 unit U8; design note
// docs/design/notes/m4-u8-tenant-setup.md, whose rule numbers the
// comments use). Two routes: anybody signed in reads the tenant, its
// settings and what it still lacks to answer; an owner changes settings.
// Who may call them, the forgery checks and the session's count are the
// guard's (`guard.ts`), as for every route under `/api/v1`.

import {
  readSettingsChange,
  type SettingProblem,
  settingsWarnings,
} from "@polyglot-sales-agent/core";
import {
  type Database,
  readTenantSetup,
  type StoredSettings,
  saveSettings,
  type TenantSetup,
} from "@polyglot-sales-agent/db";
import type { FastifyInstance } from "fastify";
import { dashboardRoutes, MALFORMED, type Problem, send, sessionOf } from "./guard.ts";

const invalid = (errors: readonly SettingProblem[]): Problem => ({
  status: 422,
  code: "validation-failed",
  title: "A value is missing or outside its range",
  errors,
});

/** The settings as the API gives them: one that is not set is left out (S1). */
function settingsBody(settings: StoredSettings): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== null));
}

function tenantBody(setup: TenantSetup): Record<string, unknown> {
  return {
    id: setup.id,
    name: setup.settings.name,
    pack: setup.pack,
    answering: setup.missing.length === 0,
    missing: setup.missing,
    settings: settingsBody(setup.settings),
  };
}

/** Registers the two routes. After `registerAuth`: the guard needs a way to a request's session. */
export async function registerTenant(
  server: FastifyInstance,
  options: { readonly app: Database },
): Promise<void> {
  const { app } = options;
  await dashboardRoutes(server, (scope) => {
    scope.get("/tenant", { config: { role: "agent" } }, async (request, reply) => {
      const session = sessionOf(request);
      return reply.code(200).send(tenantBody(await readTenantSetup(app, session.tenantId)));
    });

    scope.patch("/tenant/settings", { config: { role: "owner" } }, async (request, reply) => {
      const session = sessionOf(request);
      const read = readSettingsChange(request.body);
      if (!read.ok) {
        // S2: with any problem nothing is saved.
        return send(reply, "malformed" in read ? MALFORMED : invalid(read.problems));
      }
      const saved = await saveSettings(app, session.tenantId, session.user.id, read.change);
      return reply.code(200).send({
        settings: settingsBody(saved.settings),
        warnings: settingsWarnings(saved.settings),
        answering: saved.missing.length === 0,
        missing: saved.missing,
      });
    });
  });
}
