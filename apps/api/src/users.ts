// The users of a tenant at the API (M4 unit U10; design note
// docs/design/notes/m4-u10-users-of-a-tenant.md, whose rule numbers the
// comments use). Four routes, all an owner's. Who may call them, the
// forgery checks, the session's count and an identifier that has not
// the form of one are the guard's (`guard.ts`).
//
// No answer here says anything of another tenant: an address is invited
// whatever is so elsewhere (P7), and another tenant's user is nobody
// (P15).

import { readUserInvite, readUserRole, type UserProblem } from "@polyglot-sales-agent/core";
import {
  changeUserRole,
  type Database,
  inviteUser,
  listUsers,
  removeUser,
  type TenantUser,
} from "@polyglot-sales-agent/db";
import type { FastifyInstance } from "fastify";
import {
  dashboardRoutes,
  MALFORMED,
  NOT_FOUND,
  type Problem,
  rateLimited,
  send,
  sessionOf,
} from "./guard.ts";

const invalid = (errors: readonly UserProblem[]): Problem => ({
  status: 422,
  code: "validation-failed",
  title: "A value is missing or outside its range",
  errors,
});
const ALREADY_USER: Problem = {
  status: 409,
  code: "already-user",
  title: "The address already belongs to a user of this tenant",
};
const LAST_OWNER: Problem = {
  status: 409,
  code: "last-owner",
  title: "A tenant keeps an owner who can sign in",
};

/** P16: the fields of a user and no other. */
function userBody(user: TenantUser): Record<string, unknown> {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    status: user.status,
    display_name: user.displayName,
    ...(user.status === "invited"
      ? { invitation_expires_at: user.invitationExpiresAt?.toISOString() ?? null }
      : {}),
  };
}

/** Registers the four routes. After `registerAuth`: the guard needs a way to a request's session. */
export async function registerUsers(
  server: FastifyInstance,
  options: { readonly app: Database },
): Promise<void> {
  const { app } = options;
  await dashboardRoutes(server, (scope) => {
    scope.get("/users", { config: { role: "owner" } }, async (request, reply) => {
      const session = sessionOf(request);
      return reply.code(200).send((await listUsers(app, session.tenantId)).map(userBody));
    });

    scope.post("/users", { config: { role: "owner" } }, async (request, reply) => {
      const session = sessionOf(request);
      const read = readUserInvite(request.body);
      if (!read.ok) {
        return send(reply, "malformed" in read ? MALFORMED : invalid(read.problems));
      }
      const made = await inviteUser(app, session.tenantId, session.user.id, read.email, read.role);
      if (made.kind === "already-user") {
        return send(reply, ALREADY_USER);
      }
      if (made.kind === "limited") {
        return send(reply, rateLimited(made.retryAfterSeconds));
      }
      // P3, P4: the same answer for a first invitation and for one sent again.
      return reply.code(201).send(userBody(made.user));
    });

    scope.patch<{ Params: { userId: string } }>(
      "/users/:userId",
      { config: { role: "owner" } },
      async (request, reply) => {
        const session = sessionOf(request);
        const read = readUserRole(request.body);
        if (!read.ok) {
          return send(reply, "malformed" in read ? MALFORMED : invalid(read.problems));
        }
        const changed = await changeUserRole(
          app,
          session.tenantId,
          session.user.id,
          request.params.userId,
          read.role,
        );
        if (changed.kind === "not-found") {
          return send(reply, NOT_FOUND);
        }
        if (changed.kind === "last-owner") {
          return send(reply, LAST_OWNER);
        }
        return reply.code(200).send(userBody(changed.user));
      },
    );

    scope.delete<{ Params: { userId: string } }>(
      "/users/:userId",
      { config: { role: "owner" } },
      async (request, reply) => {
        const session = sessionOf(request);
        const removed = await removeUser(
          app,
          session.tenantId,
          session.user.id,
          request.params.userId,
        );
        if (removed.kind === "not-found") {
          return send(reply, NOT_FOUND);
        }
        if (removed.kind === "last-owner") {
          return send(reply, LAST_OWNER);
        }
        // P14: removing oneself ends one's own session; the next request is 401.
        return reply.code(204).send();
      },
    );
  });
}
