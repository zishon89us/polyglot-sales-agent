-- Degraded mode (US-C15, 6 to 8; state machines, section 8;
-- docs/design/notes/m3-u15b-degraded-mode.md).

-- The state of the whole service: one row, made here. `counted_from` is
-- the time from which failing sessions are counted toward a health
-- check; `operator_hold` keeps the state `degraded` whatever a check
-- says (ADR 0011). `since` is for a person who reads the row.
CREATE TABLE service_state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  state text NOT NULL DEFAULT 'normal' CHECK (state IN ('normal', 'degraded')),
  since timestamptz NOT NULL DEFAULT clock_timestamp(),
  operator_hold boolean NOT NULL DEFAULT false,
  counted_from timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO service_state DEFAULT VALUES;
REVOKE ALL ON service_state FROM PUBLIC;
-- Only the cross-tenant role reads and changes it, and nothing adds or
-- removes the row.
GRANT SELECT, UPDATE ON service_state TO psa_cross;

-- A turn must know whether the service is degraded, and the application
-- role has no privilege on a table without a tenant's policy. So it asks
-- this, which runs with its owner's rights and answers one yes or no.
CREATE FUNCTION service_degraded() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
  RETURN (SELECT state = 'degraded' FROM public.service_state);
REVOKE ALL ON FUNCTION service_degraded() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION service_degraded() TO psa_app, psa_cross;

-- The count of failing sessions, the sessions to try again at recovery
-- and the tenants to tell are read across tenants: five columns, none of
-- which holds anything a customer wrote, and none may be written.
GRANT SELECT (tenant_id, conversation_id, awaiting_retry_since, provider_failed_at, ended_at)
  ON sessions TO psa_cross;
-- Those reads look only at marked sessions, which are few.
CREATE INDEX sessions_awaiting_retry ON sessions (tenant_id)
  WHERE awaiting_retry_since IS NOT NULL;

-- When the tenant was last told that the service is degraded (at most
-- once an hour), and whether it is to be told of the recovery.
ALTER TABLE tenants
  ADD COLUMN degraded_told_at timestamptz,
  ADD COLUMN recovery_owed boolean NOT NULL DEFAULT false;
GRANT SELECT (degraded_told_at, recovery_owed), UPDATE (degraded_told_at, recovery_owed)
  ON tenants TO psa_cross;

-- One health job at a time. It is a job of no tenant: a job of that type
-- that a tenant's role queued does not take its place.
CREATE UNIQUE INDEX jobs_one_provider_health ON jobs (type)
  WHERE type = 'provider-health' AND tenant_id IS NULL AND state IN ('queued', 'running');
