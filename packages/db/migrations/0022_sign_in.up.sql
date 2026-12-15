-- Signing in (M4 unit U4; design/notes/m4-u4-signing-in.md, sections 3
-- and 4): the three reads made before a tenant is known, a user's failed
-- sign-ins and lock, and the attempts counted for a source.

-- Before a tenant is known, a request names an address, a session or a
-- link. The cross-tenant role may find whose tenant that is, and nothing
-- else: not a password's hash, a forgery token, whose a session is, or
-- whether a link was used. The tables force row-level security with a
-- policy for the application's role only, so each needs a policy of its
-- own for these reads beside the column grants. `FOR SELECT`: this role
-- writes none of the three.
CREATE POLICY cross_lookup ON users FOR SELECT TO psa_cross USING (true);
GRANT SELECT (id, tenant_id, email, removed_at) ON users TO psa_cross;
CREATE POLICY cross_lookup ON user_sessions FOR SELECT TO psa_cross USING (true);
GRANT SELECT (id, tenant_id, session_id_hash) ON user_sessions TO psa_cross;
CREATE POLICY cross_lookup ON auth_tokens FOR SELECT TO psa_cross USING (true);
GRANT SELECT (id, tenant_id, token_hash) ON auth_tokens TO psa_cross;

-- A user's failed sign-ins within the last fifteen minutes, and the lock
-- that the fifth sets (US-D1, 3; NFR-S6). One row for a user, made at
-- their first failure. The figures are the code's (`packages/core`); the
-- table holds only that there are never more than five times kept.
CREATE TABLE sign_in_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid NOT NULL UNIQUE,
  -- Oldest first.
  failures timestamptz[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(failures) <= 5 AND array_position(failures, NULL) IS NULL),
  locked_until timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
ALTER TABLE sign_in_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE sign_in_state FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sign_in_state FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
-- A row's identifier and its time are the database's to give, and whose
-- it is does not change.
GRANT SELECT, DELETE ON sign_in_state TO psa_app;
GRANT INSERT (tenant_id, user_id, failures, locked_until) ON sign_in_state TO psa_app;
GRANT UPDATE (failures, locked_until) ON sign_in_state TO psa_app;

-- A sign-in deletes its tenant's ended sessions: found by tenant.
CREATE INDEX user_sessions_tenant ON user_sessions (tenant_id);

-- Removing a user also ends what was counted against them: a person
-- invited again to the same address starts with nothing. The function is
-- 0021's with one statement more.
CREATE OR REPLACE FUNCTION users_removal_ends_sessions() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL)
     OR (OLD.password_hash IS NOT NULL AND NEW.password_hash IS NULL) THEN
    PERFORM users_rules_need_read_committed();
    DELETE FROM user_sessions WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id;
  END IF;
  IF OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL THEN
    DELETE FROM auth_tokens
     WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id AND used_at IS NULL;
    DELETE FROM sign_in_state WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

-- The attempts counted for one source: sign-ins, and requests for a
-- reset (ADR 0008, "Limits"). Outside any tenant, since a tenant is not
-- known when they are counted. `source` is the SHA-256 of the client's
-- address as the API works it out: personal data all the same, since an
-- IPv4 address can be found by trying each. A row is deleted once its
-- newest time is older than its window.
CREATE TABLE source_limits (
  kind text NOT NULL CHECK (kind IN ('sign-in', 'reset-request')),
  source bytea NOT NULL CHECK (octet_length(source) = 32),
  -- Oldest first; never more than the largest limit.
  recent timestamptz[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(recent) <= 20 AND array_position(recent, NULL) IS NULL),
  -- The last of `recent`, kept beside it so that the rows that are over
  -- can be found by an index and not by reading every source.
  newest timestamptz,
  PRIMARY KEY (kind, source),
  CONSTRAINT source_limits_newest_is_the_last
    CHECK (newest IS NOT DISTINCT FROM recent[cardinality(recent)])
);
CREATE INDEX source_limits_over ON source_limits (kind, newest);
GRANT SELECT, INSERT, UPDATE, DELETE ON source_limits TO psa_cross;
