// The three database roles (ADR 0003, issue #162). Their names are fixed
// because the migrations grant privileges to them by name.

/** Owns the schema and runs migrations. Row-level security applies to it too; it has no policy. */
export const MIGRATE_ROLE = "psa_migrate";
/** What the application connects as. Sees only the rows of the transaction's tenant. */
export const APP_ROLE = "psa_app";
/** For the few lookups and jobs that cross tenants by design. */
export const CROSS_ROLE = "psa_cross";

export const ROLES = [MIGRATE_ROLE, APP_ROLE, CROSS_ROLE] as const;
export type Role = (typeof ROLES)[number];

/** Tables in the public schema that deliberately have no tenant policy, each with the reason. */
export const UNSCOPED_TABLES: Readonly<Record<string, string>> = {
  channel_routes: "read to find the tenant of a webhook, before a tenant is known",
  operator_log: "what the operator did through ops; belongs to no tenant; insert-only",
  schema_migrations: "the migration runner's own record",
  service_state: "one row, the state of the whole service; belongs to no tenant",
  source_limits:
    "the attempts counted for one source, before a tenant is known; a hash of an address and times",
  unparsed_events: "a webhook that could not be read has no tenant; metadata only",
  unroutable_events: "an event for a receiving number no tenant has; metadata only",
  worker_heartbeats: "one row per worker process; belongs to no tenant",
};

/**
 * Tables with a policy set of their own, each with the reason. What the
 * application role may do on each is spelled out in `policy-check.ts`.
 */
export const SPECIAL_TABLES: Readonly<Record<string, string>> = {
  jobs: "a worker claims a job before the tenant is known; the application role may add a job for its tenant, see which exist and cancel a queued one, and may not read what they hold",
};

/**
 * Functions that run with their owner's rights, by signature, each with the reason. Such a
 * function is not subject to the caller's privileges, so each one is a
 * deliberate exception.
 */
export const DEFINER_FUNCTIONS: Readonly<Record<string, string>> = {
  "channel_routes_sync()": "the trigger that keeps channel_routes equal to channel_accounts",
  "service_degraded()":
    "whether the service is degraded, for a turn: the application role may not read service_state",
};
