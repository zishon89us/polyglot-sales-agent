-- The business's own people (M4 unit U2; data model, "Tenant and access";
-- ADR 0008 and its amendment of 2026-12-08; ADR 0015). Three tables and
-- one column: who may sign in, the sessions of those who have, the
-- invitations and resets that are on their way, and who did what in the
-- audit log. Nothing signs anyone in yet: the routes are M4 unit U4's.
-- Only the application's role is admitted here. What must be read before
-- a tenant is known (a session, an address, a token) is granted to the
-- cross-tenant role by the unit that builds each lookup.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A person's address, in lower case. Emptied some time after a removal
  -- by a job that is not built (the data model's retention table).
  -- Printable ASCII only in this version: the database cannot be relied on
  -- to fold other letters to lower case, or to tell two spellings of one
  -- accented letter apart.
  email text CHECK (email = lower(email) AND email ~ '^[!-?A-~]+@[!-?A-~]+$'
                    AND octet_length(email) <= 254),
  -- One string that names its algorithm and parameters (ADR 0008). Null
  -- until an invitation is accepted, and again once the user is removed.
  password_hash text CHECK (password_hash ~ '^\$[a-z0-9-]+\$[!-~]{20,}$'
                            AND octet_length(password_hash) <= 255),
  role text NOT NULL CHECK (role IN ('owner', 'agent')),
  -- A removed user is kept, so that what they did keeps its actor.
  removed_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT users_present_has_an_address CHECK (email IS NOT NULL OR removed_at IS NOT NULL),
  CONSTRAINT users_removed_has_no_password CHECK (removed_at IS NULL OR password_hash IS NULL)
);
-- One address, one user, across every tenant, among those not removed: a
-- removed person's address may be invited again, as a new user.
CREATE UNIQUE INDEX users_one_address ON users (email) WHERE removed_at IS NULL;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
-- A row's identifier and its time are the database's to give.
GRANT SELECT ON users TO psa_app;
GRANT INSERT (tenant_id, email, password_hash, role) ON users TO psa_app;
GRANT UPDATE (email, password_hash, role, removed_at) ON users TO psa_app;

-- The rules below count or end rows after waiting for a lock, and so must
-- see what was committed while they waited. That holds only at READ
-- COMMITTED, which is what the application uses. A transaction at any
-- other level is refused where a rule would decide, not let through on a
-- stale view.
CREATE FUNCTION users_rules_need_read_committed() RETURNS void
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  -- READ UNCOMMITTED is run by PostgreSQL as READ COMMITTED.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'the rules of the users'' tables hold only at READ COMMITTED'
      USING ERRCODE = '0A000';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION users_rules_need_read_committed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION users_rules_need_read_committed() TO psa_app, psa_cross;

-- A tenant keeps an owner (US-D7): the last owner who is not removed can
-- be neither removed nor made an agent. Two owners who demote each other
-- at one moment are told apart by the lock: the second waits, then counts
-- what the first left. And a removed user stays removed: the address may
-- be invited again, as a new user.
CREATE FUNCTION users_keep_an_owner() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a removed user stays removed'
      USING ERRCODE = '23514', CONSTRAINT = 'users_removed_stays_removed';
  END IF;
  IF OLD.role = 'owner' AND OLD.removed_at IS NULL
     AND (NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL) THEN
    PERFORM users_rules_need_read_committed();
    PERFORM pg_advisory_xact_lock(hashtextextended('users-owner:' || OLD.tenant_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM users
                   WHERE tenant_id = OLD.tenant_id AND role = 'owner'
                     AND removed_at IS NULL AND id <> OLD.id) THEN
      RAISE EXCEPTION 'a tenant keeps at least one owner'
        USING ERRCODE = '23514', CONSTRAINT = 'users_keep_an_owner';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION users_keep_an_owner() FROM PUBLIC;
CREATE TRIGGER users_keep_an_owner AFTER UPDATE OF role, removed_at ON users
  FOR EACH ROW EXECUTE FUNCTION users_keep_an_owner();

CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  -- SHA-256 of the identifier the browser holds; the identifier itself is
  -- never stored.
  session_id_hash bytea NOT NULL UNIQUE CHECK (octet_length(session_id_hash) = 32),
  -- Returned to the signed-in page and sent back with each change (ADR
  -- 0008, "Forgery protection"). Useless without the session's cookie.
  csrf_token bytea NOT NULL CHECK (octet_length(csrf_token) = 32),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  CONSTRAINT user_sessions_used_after_made CHECK (last_used_at >= created_at)
);
CREATE INDEX user_sessions_user ON user_sessions (user_id);

ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_sessions FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
-- Both of a session's times start as the database's clock.
GRANT SELECT, DELETE ON user_sessions TO psa_app;
GRANT INSERT (tenant_id, user_id, session_id_hash, csrf_token) ON user_sessions TO psa_app;
GRANT UPDATE (last_used_at) ON user_sessions TO psa_app;

-- A session is made only for a user who is not removed and has a
-- password. The user's row is held while it is made, so that a removal at
-- the same moment either sees the session and ends it, or comes first and
-- the session is refused. A user this transaction cannot see is left to
-- the foreign key and the policy to refuse.
CREATE FUNCTION user_sessions_for_a_present_user() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  who users%ROWTYPE;
BEGIN
  SELECT * INTO who FROM users
   WHERE tenant_id = NEW.tenant_id AND id = NEW.user_id FOR SHARE;
  IF FOUND AND (who.removed_at IS NOT NULL OR who.password_hash IS NULL) THEN
    RAISE EXCEPTION 'a session needs a user who is not removed and has a password'
      USING ERRCODE = '23514', CONSTRAINT = 'user_sessions_for_a_present_user';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION user_sessions_for_a_present_user() FROM PUBLIC;
CREATE TRIGGER user_sessions_for_a_present_user BEFORE INSERT ON user_sessions
  FOR EACH ROW EXECUTE FUNCTION user_sessions_for_a_present_user();

-- An invitation or a password reset on its way to a person (ADR 0015).
-- The request writes the row with no token; the email's job makes the
-- token, stores its hash here and sends the link. Only a hash is ever
-- here: the table has no place for the token itself.
CREATE TABLE auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('invitation', 'reset')),
  token_hash bytea UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz,
  used_at timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  CONSTRAINT auth_tokens_hash_with_its_expiry CHECK ((token_hash IS NULL) = (expires_at IS NULL)),
  CONSTRAINT auth_tokens_used_had_a_hash CHECK (used_at IS NULL OR token_hash IS NOT NULL),
  CONSTRAINT auth_tokens_times_in_order
    CHECK (expires_at > created_at AND used_at >= created_at)
);
CREATE INDEX auth_tokens_user ON auth_tokens (user_id);

ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON auth_tokens FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
-- A row is written with no token (ADR 0015): the application cannot insert
-- a hash, only fill one in. It may delete a row that was not used, as a
-- removal does; a used one stays.
GRANT SELECT, DELETE ON auth_tokens TO psa_app;
GRANT INSERT (tenant_id, user_id, kind) ON auth_tokens TO psa_app;
GRANT UPDATE (token_hash, expires_at, used_at) ON auth_tokens TO psa_app;

-- An invitation or a reset is written only for a user who is not removed,
-- held as a session's user is.
CREATE FUNCTION auth_tokens_for_a_present_user() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
DECLARE
  who users%ROWTYPE;
BEGIN
  SELECT * INTO who FROM users
   WHERE tenant_id = NEW.tenant_id AND id = NEW.user_id FOR SHARE;
  IF FOUND AND who.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'no invitation or reset for a removed user'
      USING ERRCODE = '23514', CONSTRAINT = 'auth_tokens_for_a_present_user';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION auth_tokens_for_a_present_user() FROM PUBLIC;
CREATE TRIGGER auth_tokens_for_a_present_user BEFORE INSERT ON auth_tokens
  FOR EACH ROW EXECUTE FUNCTION auth_tokens_for_a_present_user();

-- Used once: a row that was used is never changed again, nor deleted.
CREATE FUNCTION auth_tokens_used_is_final() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'a used invitation or reset is not changed'
      USING ERRCODE = '23514', CONSTRAINT = 'auth_tokens_used_is_final';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION auth_tokens_used_is_final() FROM PUBLIC;
CREATE TRIGGER auth_tokens_used_is_final BEFORE UPDATE OR DELETE ON auth_tokens
  FOR EACH ROW EXECUTE FUNCTION auth_tokens_used_is_final();

-- Removing a user ends their sessions, and their invitations and resets
-- that were not used, in the statement that removes them (ADR 0008;
-- US-D7, 3). A password taken away ends the sessions too.
CREATE FUNCTION users_removal_ends_sessions() RETURNS trigger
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
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION users_removal_ends_sessions() FROM PUBLIC;
CREATE TRIGGER users_removal_ends_sessions AFTER UPDATE OF removed_at, password_hash ON users
  FOR EACH ROW EXECUTE FUNCTION users_removal_ends_sessions();

-- Who did it. Null for what the system does by itself.
ALTER TABLE audit_log
  ADD COLUMN actor_user_id uuid,
  ADD CONSTRAINT audit_log_actor FOREIGN KEY (tenant_id, actor_user_id)
    REFERENCES users (tenant_id, id);
